# Filter jobs in Hireex Lite

[Русский](../ru/guides/prefilter-usage.md)

You can collect and filter jobs without a model. Filters change which postings
you see. They leave the collected postings in place.

1. Configure one source and [run a search](../getting-started.md#3-run-one-search).
2. Open **Jobs**, narrow the list by title or company and choose **Save** on a
   posting you want to revisit.
3. For [personal match scores](../score-explained.md), save a profile and
   [configure a model](../model-keys.md). Clear both score limits to include
   jobs that have not been scored yet.

## Filter a list through the API

Use [`GET /api/jobs`](../../app/routes/jobs.py) with these [filters](../../domain/job_query.py).

| Parameter | Effect |
|---|---|
| `q` | Search the title or company name |
| `role`, `company`, `location` | Match text in the corresponding field |
| `source` | Match an exact source identifier |
| `min_score`, `max_score` | Match your adjusted score within the specified range, endpoints included |

The list also respects the companies you blocked in Settings.

**Historical note.** The ingestion prefilter described here at `4d05509`
belongs to an older pipeline. The [Lite image](../../Dockerfile) excludes it.
