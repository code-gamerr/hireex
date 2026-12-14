"""Offline ASGI checks for the signed company-file opt-in."""

from collections.abc import Callable
from types import SimpleNamespace
from uuid import UUID, uuid4

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import FastAPI

from app.auth import identity
from app.demo import is_blocked
from app.routes.company_packs import router
from app.settings_store import UserSettings
from domain.packs.format import MAX_BYTES, PackError, build_pack, canonical, read_pack_bytes
from domain.packs.sources import import_sources

URL = "/api/settings/company-pack/"
HEADERS = {"Content-Type": "application/json"}
SCOPE = {"region": "Global", "role_family": "Synthetic", "language": "en"}


class Memory:
    def __init__(self) -> None:
        self.user_id = uuid4()
        self.settings = UserSettings()
        self.writes = 0

    async def get(self, user: UUID) -> UserSettings:
        assert user == self.user_id
        return self.settings

    async def mutate(
        self, user: UUID, mutate: Callable[[UserSettings], UserSettings], *, skip_unchanged: bool
    ) -> None:
        assert user == self.user_id and skip_unchanged
        update = mutate(self.settings)
        if update != self.settings:
            self.settings = update
            self.writes += 1


def fixture(store: Memory, *, demo: bool = False) -> httpx.AsyncClient:
    app = FastAPI()
    app.include_router(router)
    app.state.settings = SimpleNamespace(demo_mode=demo)
    app.state.settings_store = store
    app.dependency_overrides[identity] = lambda: SimpleNamespace(id=store.user_id)
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test", headers=HEADERS
    )


def example() -> bytes:
    return canonical(
        build_pack(
            Ed25519PrivateKey.generate(),
            SCOPE,
            [
                {"kind": "source", "adapter": a, "slug": s}
                for a, s in (
                    ("greenhouse", "test-one"),
                    ("lever", "test-two"),
                    ("lever", "test-two"),
                    ("unsupported", "ignored"),
                )
            ],
        )
    )


async def test_preview_selection_and_repeat_preserve_disabled_sources() -> None:
    store = Memory()
    body = example()
    async with fixture(store) as client:
        checked = await client.post(URL + "preview", content=body)
        assert checked.status_code == 200
        assert checked.headers["cache-control"] == "no-store"
        review = checked.json()
        preview = review["preview"]
        assert preview["skipped"] == 2
        assert [b["slug"] for b in preview["boards"]] == ["test-one", "test-two"]
        assert store.writes == 0
        headers = {
            "X-Hireex-Preview": review["fingerprint"],
            "X-Hireex-Publisher": preview["publisher"],
            "X-Hireex-Boards": "1",
        }
        for payload, changed, code in (
            (body, {"X-Hireex-Publisher": "a" * 64}, 409),
            (body + b" ", {}, 409),
            (body, {"X-Hireex-Boards": "0,3"}, 422),
            (body, {"X-Hireex-Boards": ""}, 422),
        ):
            result = await client.post(URL + "import", content=payload, headers=headers | changed)
            assert result.status_code == code
            assert store.writes == 0
        added = await client.post(URL + "import", content=body, headers=headers)
        assert added.json() == {"added": 1, "already_present": 0, "over_limit": 0}
        stale = await client.post(URL + "import", content=body, headers=headers)
        assert stale.status_code == 409
        fresh = await client.post(URL + "preview", content=body)
        headers["X-Hireex-Preview"] = fresh.json()["fingerprint"]
        repeat = await client.post(URL + "import", content=body, headers=headers)
        assert repeat.json()["already_present"] == 1
        assert store.writes == 1
        assert store.settings.source_boards.lever == ["test-two"]
        assert store.settings.sources.lever and not store.settings.sources.greenhouse


@pytest.mark.parametrize("action", ["preview", "import"])
async def test_invalid_and_demo_files_do_not_write(action: str) -> None:
    store = Memory()
    body = example()
    async with fixture(store) as client:
        for payload, code in (
            (b"{}", 422),
            (body.replace(b"test-one", b"test-tampered"), 422),
            (b"x" * (MAX_BYTES + 1), 413),
        ):
            assert (await client.post(URL + action, content=payload)).status_code == code
    async with fixture(store, demo=True) as client:
        assert is_blocked("POST", URL + action)
        assert (await client.post(URL + action, content=body)).status_code == 403
    assert store.writes == 0


async def test_signed_mixed_file_does_not_trigger_job_fetch() -> None:
    store = Memory()
    body = canonical(
        build_pack(
            Ed25519PrivateKey.generate(),
            SCOPE,
            [
                {"kind": "source", "adapter": "lever", "slug": "synthetic"},
                {
                    "kind": "job",
                    "url": "https://boards.greenhouse.io/synthetic/jobs/101",
                    "adapter": "greenhouse",
                    "company": "Synthetic Employer",
                    "title": "Example",
                    "location": "Synthetic City",
                    "remote": True,
                    "first_seen": "2026-12-01",
                    "last_seen": "2026-12-11",
                    "content_hash": "a" * 64,
                },
            ],
        )
    )
    async with fixture(store) as client:
        for action in ("preview", "import"):
            result = await client.post(URL + action, content=body)
            assert result.status_code == 422
            assert "company boards file only" in result.json()["detail"]
    assert store.writes == 0


@pytest.mark.parametrize(
    "adapter, region",
    [("lever", "eu"), ("lever", "EU"), ("lever", "us"), ("lever", "unknown"), ("greenhouse", "eu")],
)
async def test_unsupported_board_region_stops_preview_and_import(adapter: str, region: str) -> None:
    store = Memory()
    board = {"kind": "source", "adapter": adapter, "slug": "Synthetic-Case"}
    body = canonical(
        build_pack(Ed25519PrivateKey.generate(), SCOPE, [board, board | {"region": region}])
    )
    async with fixture(store) as client:
        for action in ("preview", "import"):
            result = await client.post(URL + action, content=body)
            assert result.status_code == 422
            assert result.json()["detail"]["reason"] == "unsupported_board_region"
        changed = await client.post(URL + "preview", content=body.replace(b"Case", b"case"))
        assert "signature" in changed.json()["detail"]
    with pytest.raises(PackError, match="Unsupported board hosting region"):
        await import_sources(store, store.user_id, read_pack_bytes(body).entries)
    assert store.writes == 0
    assert store.settings == UserSettings()


async def test_full_source_rejects_entire_selection_and_requires_reactivation_consent() -> None:
    store = Memory()
    retained = [f"old-{i}" for i in range(19)]
    store.settings.source_boards.greenhouse = retained
    body = canonical(
        build_pack(
            Ed25519PrivateKey.generate(),
            SCOPE,
            [
                {"kind": "source", "adapter": "greenhouse", "slug": "old-0"},
                {"kind": "source", "adapter": "greenhouse", "slug": "Old-0"},
                {"kind": "source", "adapter": "greenhouse", "slug": "second"},
                {"kind": "source", "adapter": "lever", "slug": "extra"},
            ],
        )
    )
    async with fixture(store) as client:
        review = (await client.post(URL + "preview", content=body)).json()
        assert review["preview"]["sources"]["greenhouse"] == {
            "remaining": 1,
            "enabled": False,
            "retained": retained,
        }
        headers = {
            "X-Hireex-Preview": review["fingerprint"],
            "X-Hireex-Publisher": review["preview"]["publisher"],
            "X-Hireex-Boards": "0,1,2,3",
        }
        rejected = await client.post(URL + "import", content=body, headers=headers)
        assert rejected.status_code == 409
        assert rejected.json()["detail"] == {
            "reason": "capacity",
            "full": ["greenhouse"],
            "rejected": {"greenhouse": ["Old-0", "second"], "lever": ["extra"]},
        }
        assert store.settings.source_boards.lever == []
        assert store.settings.source_boards.greenhouse == retained
        headers["X-Hireex-Boards"] = "0,1,3"
        refused = await client.post(URL + "import", content=body, headers=headers)
        assert refused.status_code == 409
        assert refused.json()["detail"] == {
            "reason": "reactivation",
            "boards": {"greenhouse": retained},
        }
        assert store.writes == 0
        assert not store.settings.sources.greenhouse
        headers["X-Hireex-Reactivate"] = "yes"
        accepted = await client.post(URL + "import", content=body, headers=headers)
        assert accepted.json() == {"added": 2, "already_present": 1, "over_limit": 0}
        assert store.settings.source_boards.greenhouse == [*retained, "Old-0"]
        assert store.settings.source_boards.lever == ["extra"]
        assert store.settings.sources.greenhouse and store.writes == 1


async def test_concurrent_board_edit_invalidates_preview_inside_mutation() -> None:
    class Concurrent(Memory):
        async def mutate(
            self,
            user: UUID,
            mutate: Callable[[UserSettings], UserSettings],
            *,
            skip_unchanged: bool,
        ) -> None:
            self.settings.source_boards.greenhouse = ["unreviewed"]
            await super().mutate(user, mutate, skip_unchanged=skip_unchanged)

    store = Concurrent()
    body = example()
    async with fixture(store) as client:
        review = (await client.post(URL + "preview", content=body)).json()
        result = await client.post(
            URL + "import",
            content=body,
            headers={
                "X-Hireex-Publisher": review["preview"]["publisher"],
                "X-Hireex-Preview": review["fingerprint"],
                "X-Hireex-Boards": "0",
                "X-Hireex-Reactivate": "yes",
            },
        )
        assert result.status_code == 409
        assert store.settings.source_boards.greenhouse == ["unreviewed"]
        assert not store.settings.sources.greenhouse
        assert store.writes == 0
