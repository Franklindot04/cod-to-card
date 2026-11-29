# HighErrorRate

**Fires when** more than 5 percent of responses are server errors over 5 minutes, for 2 minutes. Scrapes of `/metrics` are not counted.

**Impact:** customers see failures. Orders that fail are not stored.

## Check

Which routes fail, and with which status:

~~~bash
promq 'sum by (route, status) (rate(http_requests_total{status=~"5.."}[5m]))'
docker compose logs app --since 10m | grep -i error | tail -n 10
~~~

On AWS, use `aws logs tail /ecs/cod-to-card --since 10m --filter-pattern error`. Every error log line carries the request id, which the caller also received in a response header.

## Fix

| What you see | What to do |
|---|---|
| every route fails and `NotReady` fires too | the database is down, follow [not-ready.md](not-ready.md) |
| writes fail, reads work | the database is read-only, for example the old side after a move between clouds. `scripts/drill/move.sh check` shows `writes frozen`. If this side should take traffic, `scripts/drill/move.sh open <side>` |
| `POST /orders/` answers `502` | Stripe refused to start a checkout for card orders. Check the logs and Stripe's status page. Cash on delivery and bank transfer keep working |
| it started right after a deploy | roll back to the previous image, below |

Rolling back on AWS:

~~~bash
gh run list --workflow ci.yml --branch main --status success --limit 2 --json headSha --jq '.[1].headSha'
gh workflow run deploy.yml -f target=aws -f image_tag=<that sha>
~~~

## Confirm

- The 5xx query above returns nothing, or values close to 0.
- `HighErrorRate` clears once the 5 minute window has passed.

## Afterwards

Note the start and end time, and check how much error budget the incident used with the query in [slos.md](../slos.md).
