# Hireex documentation

Start with [your first useful result](getting-started.md) to go from a local
installation to a saved job.

## Choose the task

| Task | Document |
|---|---|
| Install locally, finish setup, recover from a failed run | [Getting started](getting-started.md) |
| Understand the current score and its limits | [Score explained](score-explained.md) |
| Understand the app and website experience decisions | [Product experience](product-experience.md) |
| Review cloud-provider candidates and issue #25's transport decision | [Provider evaluation](provider-evaluation.md) |
| Extend sources, respect API terms, prepare a vetted installer | [Source extension contract](source-extension-contract.md) |
| Operate the Claude plugin | [Plugin setup and acceptance](pro-hx02-plugin.md) |
| Review current release gates and deployment requirements | [Release plan](release-plan.md) |
| Check capabilities, automated coverage and known gaps | [Acceptance checklist](acceptance.md) |

## Engineering references

- [Lite runtime and configuration](lite-mode.md)
- [Job collection](ingestion.md) · [Русский](ru/ingestion.md)
- [Shared postings and private user data](multi-tenancy.md) · [Русский](ru/multi-tenancy.md)
- [Database roles](database-roles.md)
- [Privacy](legal/privacy.md) and [terms](legal/terms.md)
- [Independent implementation manifest](clean-room-manifest.json)

The [Lite build](../Dockerfile) packages `app/`, `domain/` and `mcp/` with a
static Next.js frontend. Older guides that use `api/`, `core/` or `flows/`
describe a different runtime. Check the exact revision you plan to use.

## How to report a problem

Include the page, the action, expected result, actual result, and the candidate
SHA or image digest. Prefer a synthetic reproduction. Share a short error code
or sanitized receipt rather than credentials, a real CV, or full private logs.

Distinguish four results: implemented, tested against fixtures, accepted in a
real client, and deployed. Each can be true or false independently.
