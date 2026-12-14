# PostgreSQL roles in Hireex

The [Lite entrypoint](../deploy/lite/entrypoint.sh) provisions the database
before the app starts. The [application](../app/main.py) runs Alembic migrations
using the configured connection and switches roles for runtime transactions.

| PostgreSQL role in Lite | Responsibility |
|---|---|
| `postgres` | Initializes the embedded cluster, provisions roles and the database, and installs the vector extension. |
| `hireex` | Login and database owner in Lite. Runs migrations and can switch to `hireex_app`. |
| `hireex_app` | Non-login runtime role. Migrations grant access to specific tables, sequences and functions. |

## Provisioning and readiness

The migration chain starts with [0001_identity](../migrations/versions/0001_identity.py).
[0005_jobs](../migrations/versions/0005_jobs.py) creates `hireex_app` if needed,
checks its attributes and grants membership to the migration user if missing.
An existing role with `LOGIN`, `SUPERUSER` or `BYPASSRLS` is rejected.

For an external PostgreSQL setup, provision the group role and membership
in advance or give the migration user the rights to create and grant them.
The connection must be able to switch to the runtime role. A failed migration
or database startup check leaves `GET /api/healthz` unready.

## Data access

[Runtime sessions](../app/db.py) use `SET LOCAL ROLE hireex_app`.
For user-scoped work, `session_scope(user_id=...)` sets `app.current_user_id`
for that transaction. PostgreSQL row-level policies use this identity for
records such as settings and job actions. [Authentication and admin policies](../migrations/versions/0013_auth.py)
also cover session lookup and authorized management operations.

The application role can read shared `job_postings` and `job_duplicate_links`.
It writes them through the [ingestion functions](../migrations/versions/0006_ingest.py)
`upsert_job_posting` and `link_job_duplicate`. See
[shared and private data](multi-tenancy.md) and the
[PostgreSQL tests](../tests/test_job_persistence.py).
