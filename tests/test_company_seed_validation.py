"""Legacy import validation without a legacy database or an external dataset."""

import importlib.util
import json
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from types import ModuleType, SimpleNamespace
from unittest.mock import AsyncMock

import pytest

SPEC = importlib.util.spec_from_file_location(
    "company_seed", Path(__file__).parents[1] / "scripts/import_companies_seed.py"
)
assert SPEC and SPEC.loader
seed = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(seed)


@pytest.mark.parametrize("active", [True, False])
def test_explicit_activity_is_preserved(active):
    row = seed._row_from_json("123", {"name": "Synthetic", "isActive": active})
    assert row["is_active"] is active
    assert row["is_multinational"] is False


@pytest.mark.parametrize(
    "payload",
    [
        {"name": "Synthetic"},
        {"name": "Synthetic", "isActive": "false"},
        {"name": "Synthetic", "isActive": "true"},
        {"name": "Synthetic", "isActive": None},
        {"name": "Synthetic", "isActive": 1},
        {"name": "Synthetic", "isActive": 0},
        {"name": "Synthetic", "isActive": True, "isMultinational": "false"},
        [],
    ],
)
def test_unknown_or_coerced_flags_cannot_activate_a_company(payload):
    with pytest.raises(ValueError):
        seed._row_from_json("123", payload)


@pytest.mark.parametrize("multinational", [True, False])
def test_explicit_multinational_status_is_preserved(multinational):
    row = seed._row_from_json("123", {
        "name": "Synthetic", "isActive": True, "isMultinational": multinational,
    })
    assert row["is_multinational"] is multinational


@pytest.mark.parametrize("bad", ['{"name":"Synthetic","isActive":"false"}', "{", "[]"])
async def test_incomplete_import_never_marks_unseen_rows_removed(tmp_path, monkeypatch, bad):
    (tmp_path / "123.json").write_text(json.dumps({"name": "Valid", "isActive": True}))
    (tmp_path / "456.json").write_text(bad)
    session = AsyncMock()
    session.execute.return_value = SimpleNamespace(rowcount=1)

    @asynccontextmanager
    async def get_session():
        yield session

    engine = ModuleType("core.db.engine")
    engine.get_session = get_session
    monkeypatch.setitem(sys.modules, "core.db.engine", engine)
    assert await seed.import_directory(tmp_path, batch_size=1, mark_removed=True) == 1
    assert session.execute.await_count == 1
    assert "INSERT INTO companies_seed" in str(session.execute.await_args.args[0])
    assert session.execute.await_args.args[1][0]["is_active"] is True


async def test_complete_import_keeps_explicit_removal_marking(tmp_path, monkeypatch):
    for number, active in [("123", True), ("456", False)]:
        (tmp_path / f"{number}.json").write_text(json.dumps({"name": "Valid", "isActive": active}))
    session = AsyncMock()
    session.execute.return_value = SimpleNamespace(rowcount=1)

    @asynccontextmanager
    async def get_session():
        yield session

    engine = ModuleType("core.db.engine")
    engine.get_session = get_session
    monkeypatch.setitem(sys.modules, "core.db.engine", engine)
    assert await seed.import_directory(tmp_path, mark_removed=True) == 2
    assert session.execute.await_count == 2
    assert "UPDATE companies_seed SET is_active = FALSE" in str(session.execute.await_args.args[0])
    assert set(session.execute.await_args.args[1]["seen"]) == {"123", "456"}


@pytest.mark.parametrize(("filename", "body"), [
    ("10000000x.json", b'{"name":"Bad ID","isActive":true}'),
    ("12345678901234567.json", b'{"name":"Long ID","isActive":true}'),
    ("\u0661\u0662\u0663.json", b'{"name":"Unicode ID","isActive":true}'),
    ("456.json", b'{"name":"   ","isActive":true}'),
    ("456.json", b'{"name":5,"isActive":true}'),
    ("456.json", b'{"name":"Duplicate","isActive":false,"isActive":true}'),
    ("456.json", b'{"name":"Nested duplicate","isActive":true,"addresses":{"x":1,"x":2}}'),
    ("456.json", b'{"name":"Nonfinite","isActive":true,"addresses":[NaN]}'),
    ("456.json", b'\xff'),
    ("456.json", b'{"name":"Missing flag"}'),
])
async def test_rejected_input_keeps_valid_batches_without_removal(
    tmp_path, monkeypatch, filename, body,
):
    for number in ("111", "999"):
        (tmp_path / f"{number}.json").write_text(json.dumps({"name": "Valid", "isActive": True}))
    (tmp_path / filename).write_bytes(body)
    session = AsyncMock()
    session.execute.return_value = SimpleNamespace(rowcount=1)

    @asynccontextmanager
    async def get_session():
        yield session

    engine = ModuleType("core.db.engine")
    engine.get_session = get_session
    monkeypatch.setitem(sys.modules, "core.db.engine", engine)
    assert await seed.import_directory(tmp_path, batch_size=1, mark_removed=True) == 2
    assert session.execute.await_count == 2
    assert session.commit.await_count == 2
    calls = session.execute.await_args_list
    assert all("INSERT INTO companies_seed" in str(call.args[0]) for call in calls)
    assert {call.args[1][0]["cp_number"] for call in calls} == {"111", "999"}
