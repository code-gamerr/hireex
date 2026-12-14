# Remote review integration boundary

**Unmounted component for synthetic tests.** Hireex has no hosted account
connector here. The [local review process](job-review.md) stays on the user's
machine. Keep loopback MCP and the local app private. The public demo continues to
serve its separate set of synthetic tools.

## Component contract

`mcp.remote_review.create_review_app` builds an independent ASGI router. The
tests use an in-process transport, synthetic grants and two synthetic users.
No Hireex app, CLI, plugin manifest or deployment starts this router.

- The resource is a configured HTTPS origin plus `/mcp/review`. Its public
  metadata at `/.well-known/oauth-protected-resource/mcp/review` identifies
  the resource, issuer and `jobs:review` scope. Only same-origin or absent
  Origin headers are accepted. Cookies and MCP session IDs confer no access.
- Each POST carries one JSON-RPC request of at most 64 KiB. The adapter
  checks version, method and applicable name headers against the body.
  It uses the single JSON response option of
  [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http).
  [Version negotiation](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning)
  uses per-request metadata and optional discovery. HTTP supports
  `2026-07-28` only. Legacy initialization stays on the existing local path.
- The only tool is `find_jobs_to_review`. It reads the first 50 open jobs
  at most and returns up to three [review cards](job-review.md) with a next
  check. The server cannot save jobs, initiate contact, run a search, read a
  profile or process a CV. Job details, including stored scores, can leave
  the workspace through a connected assistant. Keep search text free of
  personal data and treat posting text as untrusted.

## Before connecting any accounts

1. Supply a trusted [OAuth resource-server verifier](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
   It must validate the access token against the configured issuer and exact
   resource, resolve an active account and check the live client grant,
   expiry, revocation and explicit job-sharing consent on every request.
   Only that verifier creates `VerifiedGrant`. Populate `review_consent_for`
   from current server-side consent for this user, client and grant. A
   client-supplied flag or a browser login proves none of these. CV sharing
   requires a separate consent design and remains unavailable.
2. Supply a scoped reader. Enforce the verified user in storage, apply that
   user's blocked companies and authorized job set before filtering, ordering,
   counting and paging. Return `ReviewPage` with the same verified owner.
   Test isolation against a disposable database, including two accounts with
   different visibility. The synthetic tests exercise the interface only.
3. Enforce host-side [tool rate limits](https://modelcontextprotocol.io/specification/2026-07-28/server/tools).
   Review TLS termination, request limits and telemetry. The adapter emits
   no application logs. Ensure proxies, access logs, tracing and dependencies
   omit credentials, query strings, job details, identifiers and bodies.
   Exercise revocation and withdrawal end to end with synthetic data before
   any account pilot. Keep credentials outside
   [Agent Plugins 1.0 manifests](https://agent-plugins.org/specification).

## Reproduce the synthetic checks

Use the project's [development test environment](../README.md) and run
`python -m pytest -q tests/test_mcp_http.py -k remote_review`. These checks
cover the ASGI protocol, projection, authorization decisions and absence of
routes on the existing apps. A hosted client installation, OAuth flow and
successful cloud tool call each need separate evidence.
