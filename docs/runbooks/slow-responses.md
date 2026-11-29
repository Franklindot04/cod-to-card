# SlowResponses

**Fires when** the 95th percentile response time is above 500 ms for 5 minutes. Scrapes of `/metrics` are not counted.

**Impact:** pages and orders feel slow. Nothing fails yet, so this is a warning.

## Check

Which routes are slow, and whether the process itself is busy:

~~~bash
promq 'histogram_quantile(0.95, sum by (route, le) (rate(http_request_duration_seconds_bucket{route!="/metrics"}[5m])))'
promq 'cod_to_card_nodejs_eventloop_lag_p99_seconds'
~~~

Queries running for a long time, on the local stack:

~~~bash
docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
select pid, now() - query_start as running, left(query, 80) as query
  from pg_stat_activity
 where state = 'active' and pid <> pg_backend_pid()
 order by running desc;
SQL
~~~

## Fix

| What you see | What to do |
|---|---|
| one route slow, long-running queries | a slow query, or the pool of 5 connections is full and requests wait for one. Find the query and the change that introduced it |
| every route slow, event loop lag high | the process is short of CPU. On AWS the task has 0.25 vCPU. Run a second copy with `terraform -chdir=infra/aws apply -var desired_count=2`, or roll back a recent deploy |
| only card orders slow | Stripe's API is slow. Nothing to fix on our side |

## Confirm

- The 95th percentile query is back under 0.5 for every route, and the alert clears after 5 minutes.

## Afterwards

If it came with a deploy, note which change caused it.
