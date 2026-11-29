# Runbooks

One page per alert. Each alert links to its page through its `runbook_url` annotation.

| Alert | Severity | Runbook |
|---|---|---|
| `ServiceDown` | critical | [service-down.md](service-down.md) |
| `NotReady` | critical | [not-ready.md](not-ready.md) |
| `HighErrorRate` | critical | [high-error-rate.md](high-error-rate.md) |
| `OrderErrorBudgetBurn` | critical | [order-error-budget-burn.md](order-error-budget-burn.md) |
| `SlowResponses` | warning | [slow-responses.md](slow-responses.md) |
| `CashMismatch` | warning | [cash-mismatch.md](cash-mismatch.md) |

## Before you start

Alerts are evaluated by the Prometheus in the local stack, at http://localhost:9090/alerts. On AWS, the same checks are made through the stable address and the AWS CLI. Commands run from the repo root.

~~~bash
# AWS
export AWS_PROFILE=cod-to-card
APP_URL=$(terraform -chdir=infra/aws output -raw app_url)

# a Prometheus query from the command line
promq() { curl -s localhost:9090/api/v1/query --data-urlencode "query=$1" | jq -r '.data.result[] | "\(.metric) \(.value[1])"'; }
~~~

Write down when the problem started and ended. Every incident counts against the error budget in [slos.md](../slos.md).
