# Observability

## Running it

~~~bash
docker compose up -d --build
~~~

| Tool | Address | Notes |
|---|---|---|
| Grafana | http://localhost:3001 | user `admin`, password `GRAFANA_ADMIN_PASSWORD` from `.env` |
| Prometheus | http://localhost:9090 | targets, alerts and queries |

Both listen on `127.0.0.1` only. The Grafana data source and the dashboard are provisioned from `observability/grafana`, so the dashboard is defined in the repo and cannot be changed in the UI.

## Metrics

`GET /metrics` needs `Authorization: Bearer <METRICS_TOKEN>`, a token separate from the admin key. Without `METRICS_TOKEN` set, the endpoint answers `404`. Prometheus reads the token from a file that compose builds from `.env`, so it is not written into any committed config.

| Metric | What it measures |
|---|---|
| `http_requests_total` | requests by method, route pattern and status |
| `http_request_duration_seconds` | request duration by method and route pattern |
| `cod_to_card_database_up` | 1 when the database answers, 0 when it does not |
| `cod_to_card_orders` | orders by payment method and status |
| `cod_to_card_payments` | payments by method and status |
| `cod_to_card_cod_outstanding_cents` | cash on delivery money not in the shop yet, by stage |
| `cod_to_card_cod_cash_mismatches` | cash collections that differ from the order total |
| `cod_to_card_process_*`, `cod_to_card_nodejs_*` | memory, CPU and event loop of the process |

Routes are recorded as patterns such as `/orders/:id`, never as real paths, so ids stay out of the metrics and the number of series stays fixed. Business numbers are read from the database on each scrape.

## Alerts

| Alert | Fires when | For |
|---|---|---|
| `ServiceDown` | Prometheus cannot scrape the service | 1 minute |
| `NotReady` | the service cannot reach its database | 1 minute |
| `HighErrorRate` | more than 5 percent of responses are 5xx, not counting `/metrics` | 2 minutes |
| `SlowResponses` | the 95th percentile response time is above 500 ms | 5 minutes |
| `CashMismatch` | a courier collected a different amount than the order total | at once |
| `OrderErrorBudgetBurn` | order errors use the error budget 14.4 times faster than allowed, over both 1 hour and 5 minutes | 2 minutes |

The rules are tested with `promtool` in `observability/prometheus/alerts.test.yml`, locally and in CI:

~~~bash
docker run --rm --entrypoint promtool -v "$PWD/observability/prometheus:/rules:ro" -w /rules \
  prom/prometheus:v3.16.0 test rules alerts.test.yml
~~~

## Drill: the database goes down

~~~bash
docker compose stop db
# keep some traffic going, for example list orders once a second with the admin key
docker compose start db
~~~

`NotReady` fires after about a minute, and `HighErrorRate` after about two. When the database is back, `NotReady` clears straight away and `HighErrorRate` clears once its five minute window has passed. Current alerts are listed at `http://localhost:9090/alerts` or with:

~~~bash
curl -s localhost:9090/api/v1/alerts | jq -c '.data.alerts[] | {alert: .labels.alertname, state}'
~~~

## On Azure

No `METRICS_TOKEN` is set on Azure, so `/metrics` is off there. Logs from the service go to Log Analytics.
