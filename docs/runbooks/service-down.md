# ServiceDown

**Fires when** Prometheus cannot scrape `/metrics` for 1 minute.

**Impact:** either the service is down, or only monitoring is blind. Find out which first.

## Check

Local stack:

~~~bash
curl -s -o /dev/null -w "health: %{http_code}\n" localhost:3000/health
curl -s localhost:9090/api/v1/targets | jq -r '.data.activeTargets[] | "\(.health) \(.lastError)"'
docker compose ps -a app
~~~

AWS has no Prometheus scraping it. The same question is answered by:

~~~bash
curl -s -o /dev/null -w "health: %{http_code}\n" "$APP_URL/health"
aws ecs describe-services --cluster cod-to-card --services cod-to-card \
  --query 'services[0].{running: runningCount, desired: desiredCount, events: events[:3].message}'
~~~

## Fix

| What you see | What to do |
|---|---|
| `/health` fails and the app container is not running | read the reason with `docker compose logs app --tail 50`, then `docker compose up -d app` |
| `/health` works, the last error mentions `401` | Prometheus sends a different token from the app's `METRICS_TOKEN`. After fixing `.env`, recreate both: `docker compose up -d --force-recreate app prometheus` |
| `/health` works, the last error mentions `404` | `METRICS_TOKEN` is not set for the app |
| on AWS, fewer tasks running than desired | the service events say why, usually a failing health check or an image that cannot be pulled. Roll back to the last good image: `gh workflow run deploy.yml -f target=aws -f image_tag=<commit sha>` |

## Confirm

- `/health` answers 200 and the target shows `up`.
- `ServiceDown` clears within a minute.

## Afterwards

If the service itself was down, note the start and end time for the error budget. If only scraping failed, no budget was used.
