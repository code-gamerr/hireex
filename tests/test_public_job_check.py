"""Synthetic contract tests; no DB, provider, credentials or real network."""
import asyncio
import json
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest

from domain.public_job_check import PublicJobClient

FIXTURE = Path(__file__).parents[1] / "docs/examples/catalog-check.json"
KEY = json.loads(FIXTURE.read_text())["fingerprint"]


def replay(document, at, *options):
    return subprocess.check_output(
        [sys.executable, "-m", "domain.job_card", str(document), "--at", at, *options],
        cwd=FIXTURE.parents[2], text=True,
    )


def test_expired_text_card_preserves_last_check_and_quotes():
    document = FIXTURE.with_name("job-check.json")
    output = replay(document, "2026-12-13T00:00:00Z", "--text")
    assert "Status: unknown" in output
    assert "Last checked: 2026-12-10T09:00:00+00:00" in output
    assert "Evaluated at: 2026-12-13T00:00:00+00:00" in output
    sources = [line for line in output.splitlines() if "[expired]" in line]
    assert len(sources) == len(json.loads(document.read_text())["observations"])
    assert any("board-a.example.com" in line and "Remote worldwide" in line for line in sources)
    assert any("careers.example.com" in line and "US only" in line for line in sources)
    assert "Conflict hiring_region" not in output


def test_text_card_distinguishes_missing_future_and_superseded_checks(tmp_path):
    url = "https://careers.example.com/jobs/1"
    document = tmp_path / "job.json"
    document.write_text(json.dumps({"canonical_url": url}))
    at = "2026-12-10T12:00:00Z"
    assert "Last checked: unknown" in replay(document, at, "--text")
    observations = [
        {"source": url, "kind": "employer", "field": "status", "value": value,
         "quote": value, "observed_at": f"2026-12-10T{hour}:00:00Z"}
        for hour, value in (("09", "open"), ("11", "closed"), ("13", "open"))
    ]
    document.write_text(json.dumps({"canonical_url": url, "observations": observations}))
    output = replay(document, at, "--text")
    assert "Status: closed" in output
    assert "Last checked: 2026-12-10T11:00:00+00:00" in output
    for label, hour in (("superseded", "09"), ("current", "11"), ("future", "13")):
        assert any(f"[{label}]" in line and f"T{hour}:" in line for line in output.splitlines())


def test_offline_claim_lookup_reports_the_field_and_only_matching_sources():
    document = FIXTURE.with_name("job-check.json")
    at = "2026-12-10T12:00:00Z"
    card = json.loads(replay(document, at))
    key = next(row["claim_fingerprint"] for row in card["sources"]
               if row["kind"] == "employer" and row["field"] == "hiring_region")
    assert key == "claim_99a6cead2daeeb6b14ac4f3836855a0615a8efe8a43807e19ebe50c7253b6eff"
    found = json.loads(replay(document, at, "--claim", key))
    assert found["recognized"] and found["fingerprint"] == card["fingerprint"]
    assert found["resolved_value"] == "US" and found["conflicts"] == card["conflicts"]
    assert [row["quote"] for row in found["sources"]] == ["US only"]
    assert found["last_checked"] == "2026-12-10T09:00:00+00:00"
    expired = json.loads(replay(document, "2026-12-13T00:00:00Z", "--claim", key))
    assert expired["recognized"] and expired["sources"][0]["freshness"] == "expired"
    assert expired["resolved_value"] is None and expired["conflicts"] == {}
    assert expired["last_checked"] == found["last_checked"]


def test_claim_rechecks_keep_identity_and_other_jobs_or_deleted_claims_do_not_match():
    from domain.job_card import Observation, resolve

    at = datetime(2026, 12, 10, 12, tzinfo=UTC)
    job = "https://careers.example.com/jobs/1"
    old = Observation(field="status", value="closed", quote="closed", source=job,
                      kind="employer", observed_at=at - timedelta(hours=2))
    recent = old.model_copy(update={"observed_at": at - timedelta(hours=1), "ttl_seconds": 3600})
    reopened = old.model_copy(update={"value": "open", "quote": "open", "observed_at": at})
    key = resolve(job, [old], at=at)["sources"][0]["claim_fingerprint"]
    history = [reopened, recent, old]
    current = resolve(job + "?utm_source=example", history, at=at, claim_fingerprint=key)
    assert current["recognized"] and current["resolved_value"] == "open"
    assert [r["freshness"] for r in current["sources"]] == ["superseded", "expired"]
    assert {r["claim_fingerprint"] for r in current["sources"]} == {key}
    assert current["last_checked"] == recent.observed_at.isoformat()
    for url, rows in ((job + "2", history), (job, [reopened]), (job, [])):
        missing = resolve(url, rows, at=at, claim_fingerprint=key)
        assert not missing["recognized"] and missing["sources"] == []
        assert missing["last_checked"] is None and missing["resolved_value"] is None
        assert missing["conflicts"] == {}
    with pytest.raises(ValueError):
        resolve(job, history, at=at, claim_fingerprint="invalid")


def _board_posting(description, *, location="Remote", mode="remote", title="Analyst"):
    from unittest.mock import Mock

    from app.services.ingest import IngestRun, _normalize
    from domain.sources.ats import GreenhouseAdapter
    from domain.sources.base import SourceRuntime

    now = datetime(2026, 12, 10, 12, tzinfo=UTC)
    raw = GreenhouseAdapter(Mock(spec=SourceRuntime))._posting({
        "id": 42, "title": title, "location": {"name": location}, "workplace_type": mode,
        "absolute_url": "https://job-boards.eu.greenhouse.io/example/jobs/42",
        "content": description,
    }, "example", now)
    assert raw
    return _normalize(raw, IngestRun(now))


@pytest.mark.parametrize("label", ["Remote", "REMOTE", "Удалённо", "удаленно", "מרחוק"])
def test_remote_label_stays_in_the_audit_without_competing_with_a_country(label):
    from domain.job_card import listing_observations, resolve

    item = _board_posting("US only. Work authorization required.", location=label)
    now = item.collected_at
    rows = listing_observations(item, from_adapter=True)
    card = resolve(item.url, rows, at=now)
    assert card["fields"]["hiring_region"] == "US only"
    assert card["fields"]["work_authorization"] == "Work authorization required."
    assert not card["conflicts"]
    source = next(r for r in card["sources"]
                  if r["field"] == "hiring_region" and r["kind"] == "listing")
    assert source["quote"] == label and source["fresh"]
    lookup = resolve(item.url, rows, at=now, claim_fingerprint=source["claim_fingerprint"])
    assert lookup["sources"] == [source] and not lookup["conflicts"]
    # A newer bare label on file must not resurrect a superseded country.
    newer = next(r for r in rows if r.value == label and r.field == "hiring_region")
    later = now + timedelta(minutes=5)
    history = [*rows, newer.model_copy(update={"observed_at": later, "kind": "employer"})]
    checked = resolve(item.url, history, at=later)
    assert "hiring_region" not in checked["fields"]
    old = next(r for r in checked["sources"] if r["value"] == "US only")
    assert old["freshness"] == "superseded"


def test_residence_is_a_literal_employer_restriction_and_expires():
    from domain.job_card import listing_observations, resolve

    statement = "Applicants must reside in the United States."
    item = _board_posting(f"<p>{statement}</p><p>Visa sponsorship is unavailable.</p>")
    rows = listing_observations(item, from_adapter=True)
    card = resolve(item.url, rows, at=item.collected_at)
    assert card["fields"]["hiring_region"] == statement and not card["conflicts"]
    assert card["fields"]["work_authorization"] == "Visa sponsorship is unavailable."
    assert any(r.quote == statement and r.kind == "employer" for r in rows)
    fallback = listing_observations(item)
    assert "hiring_region" not in resolve(item.url, fallback, at=item.collected_at)["fields"]
    expired = resolve(item.url, rows, at=item.collected_at + timedelta(days=1))
    assert not expired["fields"] and not expired["conflicts"]


@pytest.mark.parametrize(("label", "statement"), [
    ("US only", "Applicants must reside in the United States."),
    ("Canada only", "Candidates must reside in Canada."),
])
def test_same_country_keeps_both_quotes_without_a_false_dispute(label, statement):
    from domain.job_card import listing_observations, resolve

    item = _board_posting(statement, location=label)
    rows = listing_observations(item, from_adapter=True)
    card = resolve(item.url, rows, at=item.collected_at)
    assert card["fields"]["hiring_region"] == statement and not card["conflicts"]
    assert {r.quote for r in rows if r.field == "hiring_region"} == {statement, label}


@pytest.mark.parametrize("description", [
    "Work with a team based in the United States.",
    "Applicants must not reside in the United States.",
    "Applicants must reside in the United States or Canada.",
    "Applicants must reside in the United States\nor Canada.",
    "If you need a visa,\napplicants must reside in the United States.",
    "Applicants must reside in the United States unless granted an exception.",
    "Applicants must reside in the United States?",
    "Non-U.S. applicants must reside in Canada.",
    "U.S. applicants must reside in the United States. Canadian applicants must reside in Canada.",
    "U.S. Applicants must reside in Canada.",
    "U.K. candidates must reside in Canada.",
    "US only\nor Canada.",
    "US only\nunless granted an exception.",
    "Remote worldwide\nexcept Canada.",
])
def test_no_scope_from_a_title_board_region_or_partial_statement(description):
    from domain.job_card import listing_observations, resolve

    item = _board_posting(description, title="US only", location="US Remote")
    rows = listing_observations(item, from_adapter=True)
    assert "hiring_region" not in resolve(item.url, rows, at=item.collected_at)["fields"]
    assert not any(r.field == "work_authorization" for r in rows)


@pytest.mark.parametrize(("field", "first_claim", "other", "quote", "mirror"), [
    ("work_mode", "Fully remote", "Not remote.", "Not remote.", False),
    ("work_mode", "100% remote", "No remote work allowed.", "No remote work allowed.", False),
    ("work_mode", "Remote worldwide", "Not remote.", "Not remote.", True),
    ("work_mode", "This role is not remote.", "Remote worldwide", "Remote worldwide", True),
    ("work_mode", "Flexible", "Not remote.", "Not remote.", False),
    ("hiring_region", "US only", "Remote", "Remote worldwide", True),
    ("hiring_region", "US only", "Remote", "Remote (Canada only)", True),
])
def test_qualified_pasted_claims_keep_real_disagreements(field, first_claim, other, quote, mirror):
    from domain.job_card import JobCheck, resolve

    url = "https://careers.example.org/jobs/42"
    now = datetime(2026, 12, 10, 12, tzinfo=UTC)
    first = dict(field=field, source=url, value=first_claim, quote=first_claim, kind="employer",
                 observed_at=now)
    second = {**first, "value": other, "quote": quote}
    if mirror:
        second.update(source="https://mirror.example.org/jobs/42", kind="listing")
    check = JobCheck.model_validate({"canonical_url": url, "observations": [first, second]})
    card = resolve(url, check.observations, at=now)
    assert card["conflicts"][field] == sorted([first_claim, quote])
    assert {r["quote"] for r in card["sources"]} == {first_claim, quote}
    if not mirror:
        assert field not in card["fields"]


@pytest.mark.parametrize("restriction", ["US only", "Applicants must reside in the United States."])
def test_explicit_country_disagreement_survives_a_bare_remote_label(restriction):
    from domain.job_card import listing_observations, resolve

    item = _board_posting("Canada only. " + restriction)
    card = resolve(item.url, listing_observations(item, from_adapter=True), at=item.collected_at)
    assert card["conflicts"]["hiring_region"] == sorted(["Canada only", restriction])
    assert "hiring_region" not in card["fields"]


@pytest.mark.parametrize("location", ["Remote", None])
@pytest.mark.parametrize("denial", [
    "This role is not remote.", "No remote work allowed.", "Remote work is not available.",
])
def test_remote_mode_and_direct_denial_require_review(location, denial):
    from domain.job_card import listing_observations, resolve

    item = _board_posting(f"{denial} Office attendance is mandatory.", location=location)
    rows = listing_observations(item, from_adapter=True)
    card = resolve(item.url, rows, at=item.collected_at)
    assert "work_mode" not in card["fields"]
    assert set(card["conflicts"]["work_mode"]) == {location or "remote", denial}
    assert any(r.field == "work_mode" and r.quote == denial for r in rows)
    if location is None:
        assert any(r.quote == "Structured posting fields: remote" for r in rows)


@pytest.mark.parametrize("description", [
    "This role is not remote support.",
    "This role is not remote\nunless an exception applies.",
    "Remote work is not available on Mondays.",
])
def test_partial_or_qualified_text_is_not_a_categorical_mode_denial(description):
    from domain.job_card import listing_observations, resolve

    item = _board_posting(description)
    card = resolve(item.url, listing_observations(item, from_adapter=True), at=item.collected_at)
    assert card["fields"]["work_mode"] == "Remote" and not card["conflicts"]


@pytest.mark.parametrize("mode", [None, "onsite", "hybrid"])
def test_denial_alone_never_supplies_a_positive_mode_or_disputes_onsite(mode):
    from domain.job_card import listing_observations, resolve
    from domain.posting_fields import extract_fields

    item = _board_posting("This role is not remote.", location=None, mode=mode)
    assert extract_fields(item)["work_type"].value is None
    rows = listing_observations(item, from_adapter=True)
    card = resolve(item.url, rows, at=item.collected_at)
    assert card["fields"].get("work_mode") == mode and not card["conflicts"]
    assert any(r.quote == item.description for r in rows)
    assert all(r.value.casefold() != "remote" for r in rows)


def test_structured_ats_terms_survive_without_prose_or_a_known_pay_period():
    from dataclasses import replace
    from unittest.mock import Mock

    from domain.job_card import listing_observations, resolve
    from domain.sources.ats import LeverAdapter
    from domain.sources.base import SourceRuntime

    now = datetime(2026, 12, 10, 12, tzinfo=UTC)
    url = "https://jobs.lever.co/example/role-42"
    item = LeverAdapter(Mock(spec=SourceRuntime))._posting({
        "id": "role-42", "text": "Platform Engineer", "hostedUrl": url,
        "descriptionPlain": "Build and operate reliable services.", "workplaceType": "hybrid",
        "salaryRange": {"min": 120000, "max": 150000, "currency": "USD",
                        "interval": "per-year-salary"},
    }, "example", now)
    assert item is not None
    observations = listing_observations(item, from_adapter=True)
    mirror = replace(item, source="remoteok", url="https://remoteok.com/jobs/example-42",
                     description="The salary is EUR 100,000 per year.", work_type=None,
                     salary_min=None, salary_max=None, salary_currency=None, salary_period=None)
    card = resolve(url, [*observations, *listing_observations(mirror, from_adapter=True)], at=now)
    salary = "USD 120,000.00–150,000.00 per year"
    assert card["fields"] == {"work_mode": "hybrid", "salary": salary}
    assert set(card["conflicts"]["salary"]) == {salary, "EUR 100,000 per year"}
    for description in (
        "We provide equipment stipends of USD 1,500.",
        "We cover home-office allowances of USD 1,500.",
        "We offer a USD 2,000 signing bonus.",
    ):
        benefit_only = replace(mirror, description=description)
        assert not any(r.field == "salary" for r in listing_observations(benefit_only))
    for description in ("Base salary $120k–$150k/year.", "Base pay USD 120000–150000 annually."):
        equivalent = replace(mirror, description=description)
        rows = listing_observations(equivalent, from_adapter=True)
        assert any(r.field == "salary" and r.value in description for r in rows)
        checked = resolve(url, [*observations, *rows], at=now)
        assert checked["fields"]["salary"] == salary
        assert "salary" not in checked["conflicts"]
    different_period = replace(item, description="Base salary $120k–$150k a month.")
    checked = resolve(url, listing_observations(different_period, from_adapter=True), at=now)
    assert set(checked["conflicts"]["salary"]) == {salary, "$120k–$150k a month"}
    assert "salary" not in checked["fields"]
    for description in (
        "Benefits include a USD 2,000 signing bonus.",
        "Signing bonus: USD 2,000.",
        "A USD 2,000 one-time signing bonus is offered.",
        "Salary USD 120,000–150,000 per year plus USD 2,000 signing bonus.",
        "The training budget is USD 4,000.",
        "Base salary is between USD 120,000 and USD 150,000 per year.",
        "Base salary is between USD 120,000 and 150,000 per year.",
        "Salary budget: USD 120,000–150,000 per year.",
        "Base pay USD 120,000–150,000 per year.",
    ):
        mixed = replace(item, description=description)
        rows = listing_observations(mixed, from_adapter=True)
        checked = resolve(url, rows, at=now)
        assert checked["fields"]["salary"] == salary
        assert "salary" not in checked["conflicts"]
    for description in (
        "Base salary EUR 115,000 per year.",
        "The salary budget for this role is EUR 115,000 per year.",
        "Signing bonus: USD 2,000. Base salary EUR 115,000 per year.",
        "Signing bonus: USD 2,000 and base salary EUR 115,000 per year.",
        "Base salary EUR 115,000 per year, plus a USD 2,000 bonus.",
    ):
        conflicting = replace(item, description=description)
        rows = listing_observations(conflicting, from_adapter=True)
        checked = resolve(url, rows, at=now)
        assert set(checked["conflicts"]["salary"]) == {salary, "EUR 115,000 per year"}
        assert "salary" not in checked["fields"]
    between = "EUR 115,000 and 135,000 per year"
    rows = listing_observations(
        replace(item, description="Salary is between " + between + "."), from_adapter=True,
    )
    assert set(resolve(url, rows, at=now)["conflicts"]["salary"]) == {salary, between}
    for row in observations:
        assert row.kind == "employer" and row.source == url and row.observed_at == now
        assert row.quote.startswith("Structured posting field")
    for low, high, expected in (
        (item.salary_min, None, "from USD 120,000.00"),
        (None, item.salary_max, "up to USD 150,000.00"),
    ):
        sparse = replace(item, salary_min=low, salary_max=high, salary_period=None)
        rows = listing_observations(sparse, from_adapter=True)
        assert resolve(url, rows, at=now)["fields"]["salary"] == expected
        quoted = replace(sparse, description=f"Base pay {expected.replace('.00', '')}.")
        checked = resolve(url, listing_observations(quoted, from_adapter=True), at=now)
        assert checked["fields"]["salary"] == expected and "salary" not in checked["conflicts"]
    assert not listing_observations(item)  # Merged historical fields have no source receipt.


def test_contract():
    async def scenario():
        now = datetime(2026, 12, 10, 12, tzinfo=UTC)
        calls = []
        answer = json.loads(FIXTURE.read_text())
        failure = False

        def handler(req):
            calls.append(req)
            assert str(req.url) == "http://127.0.0.1:8765/v1/check_job"
            assert json.loads(req.content) == {"lookup": KEY}
            assert "authorization" not in req.headers
            if failure:
                raise httpx.ConnectError("offline", request=req)
            return httpx.Response(200, json=answer)

        client = PublicJobClient(
            clock=lambda: now, transport=httpx.MockTransport(handler)
        )
        assert (await client.check(KEY)).state == "disabled"
        assert not calls
        with pytest.raises(ValueError):
            await client.check("https://example.org/private?token=secret")
        client.enabled = True
        first = await client.check(KEY)
        assert first.state == "checked"
        assert first.job.status == "open"
        first.job.conflicts.clear()
        cached = await client.check(KEY)
        assert cached.job.conflicts and len(calls) == 1
        answer["catalog_revision"] = 3
        assert (await client.check(KEY, refresh=True)).previous_revision == 2
        assert len(calls) == 2
        answer["catalog_revision"] = 2
        assert (await client.check(KEY, refresh=True)).revision_reset
        failure = True
        now += timedelta(seconds=31)
        result = await client.check(KEY)
        assert result.state == "unavailable" and result.job is None
        client.enabled = False
        assert (await client.check(KEY)).state == "disabled"
        assert len(calls) == 4

    asyncio.run(scenario())


def test_expiry_without_revision_and_unknown():
    async def scenario():
        now = datetime(2026, 12, 12, 7, 59, 59, tzinfo=UTC)
        answer = json.loads(FIXTURE.read_text())
        answer["evaluated_at"] = "2026-12-12T07:59:59Z"
        calls = []

        def handler(req):
            calls.append(req)
            return httpx.Response(200, json=answer)

        client = PublicJobClient(
            enabled=True, clock=lambda: now, transport=httpx.MockTransport(handler)
        )
        assert (await client.check(KEY)).job.status == "open"
        now += timedelta(seconds=1)
        answer["evaluated_at"] = "2026-12-12T08:00:00Z"
        answer["sources"][0]["fresh"] = False
        answer["next_expiry"] = "2026-12-12T09:00:00Z"
        result = await client.check(KEY)
        assert result.job.catalog_revision == 2 and len(calls) == 2
        now += timedelta(hours=1)
        answer["evaluated_at"] = "2026-12-12T09:00:00Z"
        for source in answer["sources"]:
            source["fresh"] = False
        answer.update(status="unknown", next_expiry=None, conflicts={})
        answer["provenance"] = {field: [] for field in answer["provenance"]}
        answer["fields"] = dict(hiring_region=None, work_mode=None, title=None)
        assert (await client.check(KEY)).job.status == "unknown"
        answer.update(recognized=False, canonical_url=None, fingerprint=None,
                      job_revision=None, sources=[])
        assert (await client.check(KEY, refresh=True)).state == "unknown"

    asyncio.run(scenario())


@pytest.mark.parametrize(
    "mutation", ["wrong-id", "extra", "expired", "redirect", "oversize", "rate-limit", "bad-proof"]
)
def test_fail_closed(mutation):
    async def scenario():
        answer = json.loads(FIXTURE.read_text())
        if mutation == "wrong-id":
            answer["fingerprint"] = "job_" + "f" * 64
        elif mutation == "extra":
            answer["private_score"] = 100
        elif mutation == "expired":
            answer["next_expiry"] = "2026-12-10T11:00:00Z"

        elif mutation == "bad-proof":
            answer["provenance"]["status"] = [answer["sources"][0]["url"]]

        def handler(req):
            if mutation == "rate-limit":
                return httpx.Response(429)
            if mutation == "redirect":
                return httpx.Response(302, headers={"location": "https://example.com"})
            if mutation == "oversize":
                return httpx.Response(200, content=b"x" * (256 * 1024 + 1))
            return httpx.Response(200, json=answer)

        client = PublicJobClient(
            enabled=True, clock=lambda: datetime(2026, 12, 10, 12, tzinfo=UTC),
            transport=httpx.MockTransport(handler),
        )
        result = await client.check(KEY)
        assert result.state == "unavailable" and result.job is None

    asyncio.run(scenario())
