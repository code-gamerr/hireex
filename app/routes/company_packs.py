"""One-off, user-selected board imports. Never fetch publishers or individual jobs."""

from __future__ import annotations

from hashlib import sha256

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel

from app.auth import identity
from app.demo import require_not_demo
from app.settings_store import MAX_BOARD_TOKENS, UserSettings
from app.tables.identity import User
from domain.packs.format import MAX_BYTES, PackError, Scope, SourceEntry, read_pack_bytes
from domain.packs.sources import (
    ImportCounts,
    Selection,
    UnsupportedBoardRegion,
    import_sources,
    inspect_sources,
)

router = APIRouter(prefix="/api/settings/company-pack")
NO_STORE = {"Cache-Control": "no-store"}


class Board(BaseModel):
    adapter: str
    slug: str


class SourceState(BaseModel):
    enabled: bool
    retained: list[str]
    remaining: int


class Preview(BaseModel):
    publisher: str
    digest: str
    scope: Scope
    boards: list[Board]
    skipped: int
    limit: int
    sources: dict[str, SourceState] = {}

    def for_user(self, settings: UserSettings) -> Preview:
        boards = settings.source_boards.model_dump()
        flags = settings.sources.model_dump()
        sources = {}
        for name in sorted({board.adapter for board in self.boards}):
            retained = boards.get(name, [])
            sources[name] = SourceState(
                enabled=flags.get(name, False),
                retained=retained,
                remaining=self.limit - len(retained),
            )
        return self.model_copy(update={"sources": sources})

    def fingerprint(self) -> str:
        return sha256(self.model_dump_json().encode()).hexdigest()


class FileReview(BaseModel):
    preview: Preview
    fingerprint: str


async def _validated(request: Request) -> tuple[Preview, list[SourceEntry]]:
    require_not_demo(request)
    if request.headers.get("content-type", "").split(";")[0].strip() != "application/json":
        raise HTTPException(415, "Expected a signed JSON file.", headers=NO_STORE)
    payload = bytearray()
    async for chunk in request.stream():
        if len(payload) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "Pack exceeds 1 MB.", headers=NO_STORE)
        payload.extend(chunk)
    try:
        pack = read_pack_bytes(bytes(payload))
    except PackError as error:
        raise HTTPException(422, str(error), headers=NO_STORE) from error
    if not all(isinstance(item, SourceEntry) for item in pack.entries):
        raise HTTPException(422, "Use a company boards file only.", headers=NO_STORE)
    try:
        _, valid = inspect_sources(pack, Selection())
    except UnsupportedBoardRegion as error:
        raise HTTPException(
            422, {"reason": "unsupported_board_region"}, headers=NO_STORE
        ) from error
    unique = {(item.adapter, item.slug): item for item in valid}
    boards = [Board(adapter=a, slug=s) for a, s in unique]
    preview = Preview(
        publisher=pack.publisher.public_key,
        digest=sha256(payload).hexdigest(),
        scope=pack.scope,
        boards=boards,
        skipped=len(pack.entries) - len(boards),
        limit=MAX_BOARD_TOKENS,
    )
    return preview, list(unique.values())


@router.post("/preview")
async def preview_company_pack(
    request: Request, response: Response, user: User = Depends(identity)
) -> FileReview:
    response.headers.update(NO_STORE)
    preview, _ = await _validated(request)
    preview = preview.for_user(await request.app.state.settings_store.get(user.id))
    return FileReview(preview=preview, fingerprint=preview.fingerprint())


@router.post("/import")
async def import_company_pack(
    request: Request, response: Response, user: User = Depends(identity)
) -> ImportCounts:
    response.headers.update(NO_STORE)
    preview, entries = await _validated(request)
    if request.headers.get("x-hireex-publisher") != preview.publisher:
        raise HTTPException(409, "Review the publisher again.", headers=NO_STORE)
    selected = request.headers.get("x-hireex-boards", "").split(",")
    if any(
        not i.isascii() or not i.isdecimal() or len(i) > 3 or int(i) >= len(entries)
        for i in selected
    ):
        raise HTTPException(422, "Select valid boards.", headers=NO_STORE)
    chosen = [entries[i] for i in dict.fromkeys(map(int, selected))]

    def verify_selection(current: UserSettings) -> None:
        snapshot = preview.for_user(current)
        if request.headers.get("x-hireex-preview") != snapshot.fingerprint():
            raise HTTPException(409, "Review the file and saved boards again.", headers=NO_STORE)

        additions: dict[str, list[str]] = {}
        for entry in chosen:
            state = snapshot.sources[entry.adapter]
            if entry.slug not in state.retained:
                additions.setdefault(entry.adapter, []).append(entry.slug)
        full = [
            name
            for name, items in additions.items()
            if len(items) > snapshot.sources[name].remaining
        ]
        if full:
            raise HTTPException(
                409,
                {"reason": "capacity", "full": full, "rejected": additions},
                headers=NO_STORE,
            )
        reactivated = {
            name: state.retained
            for name, state in snapshot.sources.items()
            if name in additions and not state.enabled and state.retained
        }
        if reactivated and request.headers.get("x-hireex-reactivate") != "yes":
            raise HTTPException(
                409,
                {"reason": "reactivation", "boards": reactivated},
                headers=NO_STORE,
            )

    return await import_sources(
        request.app.state.settings_store, user.id, chosen, before_merge=verify_selection
    )
