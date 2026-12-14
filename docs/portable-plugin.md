# Review local jobs with the portable Hireex plugin

`hireex-review` 0.1.0 is an unpublished source candidate for
[Agent Plugins 1.0.0](https://agent-plugins.org/specification). It adds the
`review-jobs` skill and one stdio tool, `find_jobs_to_review`. It reads
previously collected open roles and suggests one next check. It cannot
start searches, access a CV, save jobs, apply or contact employers.

The plugin version is independent of the app and the existing Claude
plugins. The repository root and `plugins/hireex/` contain full-access
wrappers. **Load only the extracted review package** for this trial.

## Prepare the host

Use a local client that supports Agent Plugins, skills and stdio. Start the
matching [single-user Hireex app](agent-setup.md#start-hireex) on the same
machine. The default app API is `http://127.0.0.1:8080/api`. Check for any
inherited `HIREEX_MCP_API_URL` override before sharing data. A container-only
install leaves the host without the required `hireex-mcp` command.

From a clean, reviewed Hireex checkout with Python 3.12+ and uv, run these
commands in a POSIX shell. The explicit sync may download dependencies.
The plugin has no installation hook.

```sh
git status --short
git rev-parse HEAD
uv sync --frozen
export PATH="$PWD/.venv/bin:$PATH"
command -v hireex-mcp
hireex-mcp --help
```

Verify the executable comes from that checkout and lists `--review-only`.
The client must resolve that same executable on its own `PATH`. A desktop
launch may use a different environment. If you cannot supply that path,
use the [standalone review connection](job-review.md#limit-this-connection-to-one-tool)
with the absolute executable path. That path connects MCP alone.

## Build and load a local copy

```sh
trial="$(mktemp -d)"
python3 tools/build_review_plugin.py "$trial/hireex-review.zip"
python3 -m zipfile -e "$trial/hireex-review.zip" "$trial/hireex-review"
printf '%s\n' "$trial/hireex-review"
```

Record the printed SHA-256 with the reviewed commit. The builder packages
the current file bytes. For distribution, use only reviewed source from a
clean checkout and compare the digest on rebuild. The ZIP includes only
the [manifest](../plugins/hireex-review/plugin.json),
[MCP configuration](../plugins/hireex-review/mcp.json),
[skill](../plugins/hireex-review/skills/review-jobs/SKILL.md) and the
unchanged [LICENSE](../LICENSE) and [NOTICE](../NOTICE). There is no
server binary, user data or credential in the package.

1. In an isolated client profile, load the printed directory through the
   client's documented local plugin flow. Disable other Hireex connections.
   This flag limits just this process. Other client tools retain their permissions.
2. Check that the client actually imports the skill and lists only
   `find_jobs_to_review` for this server. Stop if anything else appears.
   A client can load the skill even when the command fails.
3. Use a synthetic workspace first. Review the client's data terms and
   require permission for each request. A remote assistant provider may
   receive job details and counts. The skill requests permission. The server
   cannot enforce that conversation, so keep client approval prompts on.
4. Try “Review my collected remote jobs in Hireex.” Check the
   [result](job-review.md#request-and-result-contract) for attribution,
   a returned URL or local ID, unknown country eligibility and one next
   check. Ask for one specific employer next. Confirm the exact filter
   remains in place on empty results or errors.
5. Disable and remove the trial, confirm its process stops, and restore the
   prior client configuration. Preserve the app and its data.

## Evidence limits

With [test prerequisites](../tests/README.md#test-services) and dev dependencies
installed, run `python -m pytest -q tests/test_claude_plugin.py -k portable`.
Offline checks cover the selected [manifest](https://agent-plugins.org/plugin-authors/manifest),
[skill](https://agentskills.io/specification) and
[MCP configuration](https://agent-plugins.org/plugin-authors/mcp-servers)
rules. The schema URLs identify the format. Loading needs no schema download.
The protocol test runs the packaged command against a synthetic loopback
app using the checkout's Python modules. Actual assistant installation,
selection, workflow, cleanup and marketplace distribution remain unverified.
