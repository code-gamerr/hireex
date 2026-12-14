# Local database in Hireex Lite

[Русский](../ru/guides/local-db.md)

Lite starts PostgreSQL 17 and Redis inside the container. The supplied
[Compose file](../../compose.lite.yml) mounts the `hireex-lite-data` volume
at `/data` and publishes only the app on `127.0.0.1:8080`.

1. Follow the [Lite setup](../lite-mode.md#build-and-start). The container
   runs database migrations at startup.
2. Check `GET /api/healthz`. If it returns 503, inspect `checks.database`,
   `checks.migrations` and `checks.static`. Keep the volume and logs for diagnosis.
3. Before upgrading, record the image ID, stop Hireex and back up the entire
   volume, including private files and generated secrets. Protect the copy
   and [test a restore in isolation](../lite-mode.md#data-upgrades-and-recovery).
   Switching images alone cannot undo migrations. See [rollback](../release-plan.md#r8--rollback).

**Historical note.** The Supabase procedure in this file at `4d05509` was for
an older deployment. Dropping the schema or deleting the volume can erase data.
