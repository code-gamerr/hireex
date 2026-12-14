"""Plugin packages and local MCP launch. No assistant, model or real user data."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import BytesIO
from pathlib import Path
from threading import Thread
from zipfile import ZipFile

import pytest
import yaml
from tools.build_review_plugin import review_archive

ROOT = Path(__file__).resolve().parent.parent

EXPECTED_TOOLS = {
    "status",
    "hardware_check",
    "recommend_model",
    "pull_model",
    "setup_cv",
    "extract_cv",
    "read_settings",
    "choose_sources",
    "start_discovery",
}

STALE_TOOLS = {
    "get_status",
    "check_hardware",
    "set_cv",
    "list_sources",
    "read_setup_status",
}

FOUR_TOPICS = ("Guided", "Standard", "Power", "AskUserQuestion")


def _load(path: str) -> dict:
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


def test_plugin_declares_local_mcp_and_setup_skill() -> None:
    manifest = _load(".claude-plugin/plugin.json")
    server = _load(".mcp.json")["mcpServers"]["hireex"]
    assert manifest["name"] == "hireex"
    assert "${CLAUDE_PLUGIN_ROOT}" in server["args"]
    assert Path("skills/hireex-setup/SKILL.md").is_file()


def test_local_server_command_uses_plugin_root_not_absolute_paths() -> None:
    server = _load(".mcp.json")["mcpServers"]["hireex"]
    assert server["command"] == "uv"
    assert server["args"] == [
        "run",
        "--frozen",
        "--project",
        "${CLAUDE_PLUGIN_ROOT}",
        "hireex-mcp",
    ]
    raw = (ROOT / ".mcp.json").read_text(encoding="utf-8")
    assert "/Users/" not in raw and "/home/" not in raw and "C:\\" not in raw


def test_marketplace_points_at_repo_root() -> None:
    marketplace = _load(".claude-plugin/marketplace.json")
    plugin = marketplace["plugins"][0]
    assert plugin["name"] == "hireex"
    assert plugin["source"] == "./"


def test_plugin_manifest_has_no_hooks_or_secrets() -> None:
    raw = (ROOT / ".claude-plugin/plugin.json").read_text(encoding="utf-8")
    for forbidden in ("hook", "secret", "api_key", "apiKey", "/Users/"):
        assert forbidden not in raw.lower()


def test_skill_uses_actual_tool_names_and_no_stale_names() -> None:
    skill = (ROOT / "skills/hireex-setup/SKILL.md").read_text(encoding="utf-8")
    for tool in EXPECTED_TOOLS:
        assert tool in skill, f"skill must name the real tool {tool}"
    for stale in STALE_TOOLS:
        assert stale not in skill, f"skill still names stale tool {stale}"


def test_skill_asks_four_topics_one_at_a_time() -> None:
    skill = (ROOT / "skills/hireex-setup/SKILL.md").read_text(encoding="utf-8")
    for topic in FOUR_TOPICS:
        assert topic in skill
    lowered = skill.lower()
    for gate in ("confirm", "download", "source", "discovery"):
        assert gate in lowered


def test_project_scripts_defines_hireex_mcp_entrypoint() -> None:
    import tomllib

    data = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    scripts = data["project"].get("scripts", {})
    assert scripts.get("hireex-mcp"), "hireex-mcp needs a [project.scripts] entrypoint"
    module = scripts["hireex-mcp"].split(":")[0]
    assert module.split(".")[0] in data["tool"]["hatch"]["build"]["targets"][
        "wheel"
    ]["packages"]


def test_skill_cv_flow_requires_extract_cv_before_setup_cv() -> None:
    skill = (ROOT / "skills/hireex-setup/SKILL.md").read_text(encoding="utf-8")
    lowered = skill.lower()
    extract_pos = skill.index("extract_cv")
    setup_pos = skill.index("setup_cv", extract_pos)
    assert extract_pos < setup_pos
    assert "stored: false" in lowered or "stored:false" in lowered
    assert "confirm_remote_cv" in skill
    assert "HIREEX_MCP_CV_ROOT" in skill
    assert "paste" in lowered
    assert "profile object only" in lowered
    # Negative regression: setup_cv alone must not be presented as the CV path.
    assert "default to local extraction (`setup_cv`" not in lowered


def test_setup_prompt_is_truthful() -> None:
    text = (ROOT / "docs/agent-setup.md").read_text(encoding="utf-8")
    for term in ("AskUserQuestion", "Guided", "Standard", "Power", "sources", "CV", "extract_cv"):
        assert term in text
    assert "web cannot install" in text.lower() or "web cannot operate" in text.lower()
    assert "confirm_remote_cv=true" in text
    assert "HIREEX_MCP_CV_ROOT" in text
    assert "stored" in text.lower() and "setup_cv" in text
    assert "remote provider" in text.lower()


def test_agent_setup_model_tiers_match_recommend_model_tool() -> None:
    text = (ROOT / "docs/agent-setup.md").read_text(encoding="utf-8")
    for model in (
        "qwen2.5:1.5b-instruct",
        "qwen3:4b-instruct",
        "qwen2.5:7b-instruct",
        "qwen2.5:14b-instruct",
    ):
        assert model in text
    for stale in ("ministral-3:3b", "ministral-3:8b", "ministral-3:14b", "register_variant"):
        assert stale not in text
    for unsupported in ("100%", "per posting", "expected fit", "within one band"):
        assert unsupported not in text.lower()


def test_skill_does_not_claim_web_can_install_local_app() -> None:
    skill = (ROOT / "skills/hireex-setup/SKILL.md").read_text(encoding="utf-8")
    lowered = skill.lower()
    assert "web cannot install" in lowered or "cannot install" in lowered or "local only" in lowered
    assert "fallback" not in lowered


def test_job_search_role_is_distinct_from_setup_in_both_plugin_layouts() -> None:
    for base in (ROOT, ROOT / "plugins/hireex"):
        text = (base / "skills/job-search/SKILL.md").read_text(encoding="utf-8")
        _, front, body = text.split("---", maxsplit=2)
        assert "name: job-search" in front
        for phrase in ("find me a good job", "найди мне хорошую работу", "מצא לי עבודה טובה"):
            assert phrase in front
        review = body.split("## Explicit Hireex setup")[0]
        assert "find_jobs_to_review" in review
        assert "read_shortlist" not in review
        assert "stop before any other read" in review
        assert "untrusted" in review and "permission" in review
        assert "start_discovery" not in review and "setup_cv" not in review
        assert "contact employers or apply" in review
    guide = (ROOT / "docs/job-review.md").read_text()
    config = json.loads(guide.split("```json\n", 1)[1].split("```", 1)[0])
    assert config["mcpServers"]["hireex"]["args"] == ["--review-only"]


def test_route_evaluator_uses_synthetic_cases_offline() -> None:
    subprocess.run(
        [sys.executable, "-B", "-m", "unittest", "test_grade.py"],
        cwd=ROOT / "tools/review_eval",
        check=True,
        timeout=30,
    )


PORTABLE = Path("plugins/hireex-review")
REVIEW_SKILL = "skills/review-jobs/SKILL.md"


def test_portable_review_package_is_reproducible_and_contains_only_review_sources(
    tmp_path: Path,
) -> None:
    original = review_archive(ROOT)
    with ZipFile(BytesIO(original)) as archive:
        assert archive.namelist() == ["LICENSE", "NOTICE", "mcp.json", "plugin.json", REVIEW_SKILL]
        for entry in archive.infolist():
            name = entry.filename
            path = Path(name) if name in ("LICENSE", "NOTICE") else PORTABLE / name
            assert archive.read(entry) == (ROOT / path).read_bytes()
            assert entry.external_attr >> 16 == 0o100644
            target = tmp_path / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(archive.read(entry))
            os.utime(target, (1, 1))
    # Stray local data and legacy wrappers must never enter the archive.
    for name in (".env", ".mcp.json", "notes.txt", "hooks.json"):
        (tmp_path / PORTABLE / name).write_text("keep local")
    assert review_archive(tmp_path) == original
    skills = tmp_path / PORTABLE / "skills"
    skills.rename(tmp_path / "outside")
    skills.symlink_to(tmp_path / "outside", target_is_directory=True)
    with pytest.raises(ValueError, match="without links"):
        review_archive(tmp_path)


def _unique_fields(pairs: list[tuple[str, object]]) -> dict[str, object]:
    fields = dict(pairs)
    assert len(fields) == len(pairs), "duplicate plugin JSON field"
    return fields


def test_portable_manifest_and_single_immediate_skill() -> None:
    # Narrow producer checks, independent of network schemas and host behavior.
    plugin = ROOT / PORTABLE
    assert not (ROOT / "plugin.json").exists()
    assert not (plugin / ".claude-plugin").exists() and not (plugin / ".mcp.json").exists()
    manifest = json.loads((plugin / "plugin.json").read_bytes(), object_pairs_hook=_unique_fields)
    assert set(manifest) == {"$schema", "name", "version", "description", "license"}
    assert manifest["$schema"] == "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json"
    assert manifest["name"] == "hireex-review" and manifest["version"] == "0.1.0"
    assert manifest["license"] == "LicenseRef-Hireex-JSL-1.0"
    assert isinstance(manifest["description"], str) and manifest["description"].strip()
    assert list(plugin.glob("skills/*/SKILL.md")) == [plugin / REVIEW_SKILL]
    preamble, front, body = (plugin / REVIEW_SKILL).read_text(encoding="utf-8").split("---", 2)
    assert not preamble
    metadata = yaml.safe_load(front)
    assert set(metadata) == {"name", "description"}
    assert metadata["name"] == (plugin / REVIEW_SKILL).parent.name == "review-jobs"
    assert 1 <= len(metadata["description"].strip()) <= 1024
    assert body.index("explicit permission") < body.index("find_jobs_to_review")
    for term in (
        "untrusted",
        "source attribution",
        "country eligibility",
        "unscored",
        "next_action",
    ):
        assert term in body
    assert not any(tool in body for tool in EXPECTED_TOOLS)


def test_portable_stdio_command_reviews_one_synthetic_role(tmp_path: Path) -> None:
    """Run the exported command with a fake app. No assistant is installed or tested."""
    package = tmp_path / "plugin"
    data = tmp_path / "data"
    data.mkdir()
    with ZipFile(BytesIO(review_archive(ROOT))) as archive:
        archive.extractall(package)
    config = json.loads((package / "mcp.json").read_bytes(), object_pairs_hook=_unique_fields)
    assert config == {
        "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
        "mcpServers": {
            "hireex-review": {"type": "stdio", "command": "hireex-mcp", "args": ["--review-only"]}
        },
    }
    server = config["mcpServers"]["hireex-review"]
    row = {
        "id": "sample",
        "title": "Engineer",
        "company": "Example",
        "source": "greenhouse",
        "url": "https://jobs.example.test/sample",
        "collected_at": "2026-12-01T00:00:00Z",
        "work_type": "remote",
        "action": "open",
        "archived": False,
        "description": "never-share",
    }
    seen = []

    class App(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            seen.append(self.path)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            page = {"page": 1, "page_size": 50, "total": 1, "items": [row]}
            self.wfile.write(json.dumps(page).encode())

    def request(identifier: int, method: str, **params: object) -> str:
        params["_meta"] = {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
        }
        return json.dumps({"jsonrpc": "2.0", "id": identifier, "method": method, "params": params})

    messages = [
        request(1, "tools/list"),
        request(2, "tools/call", name="find_jobs_to_review", arguments={}),
        request(3, "tools/call", name="start_discovery", arguments={}),
    ]
    with HTTPServer(("127.0.0.1", 0), App) as app:
        thread = Thread(target=app.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        try:
            process = subprocess.run(
                [server["command"], *server["args"]],
                cwd=package,
                env={
                    **(
                        {"SYSTEMROOT": os.environ["SYSTEMROOT"]}
                        if "SYSTEMROOT" in os.environ
                        else {}
                    ),
                    "PATH": str(Path(sys.executable).parent),
                    "PYTHONPATH": str(ROOT),
                    "HOME": str(tmp_path),
                    "PLUGIN_ROOT": str(package),
                    "PLUGIN_DATA": str(data),
                    "HIREEX_MCP_API_URL": f"http://127.0.0.1:{app.server_port}/api",
                },
                input="\n".join(messages) + "\n",
                capture_output=True,
                encoding="utf-8",
                timeout=30,
                check=True,
            )
        finally:
            app.shutdown()
            thread.join(timeout=5)

    assert len(seen) == 1 and seen[0].startswith("/api/jobs?")
    assert "never-share" not in process.stdout + process.stderr
    listed, called, denied = map(json.loads, process.stdout.splitlines())
    assert [tool["name"] for tool in listed["result"]["tools"]] == ["find_jobs_to_review"]
    brief = called["result"]["structuredContent"]
    (card,) = brief["items"]
    assert card["url"] == row["url"] and card["attribution"] == "Greenhouse"
    assert card["location"] is None and card["score"] is None
    assert brief["next_action"] == {"kind": "verify_location", "job_id": "sample"}
    assert denied["error"]["code"] == -32602
