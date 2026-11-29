# Service level objectives

These cover order creation, `POST /orders`, because a failed order is a lost sale. A slow admin page matters far less to a customer.

## Objectives

| | Objective | Window | Error budget |
|---|---|---|---|
| availability | 99.5 percent of order requests do not fail with a server error | 30 days | 0.5 percent of order requests, about 3 h 36 min of complete outage |
| speed | 99 percent of order requests finish within 500 ms | 30 days | 1 percent of order requests |

Client errors such as invalid input (`400`) or the order rate limit (`429`) count as successes, because the service did its job.

## How they are measured

Both come from the request metrics in [observability.md](observability.md). Prometheus records them as:

| Record | Meaning |
|---|---|
| `slo:order_errors:ratio_rate5m`, `slo:order_errors:ratio_rate1h` | share of order requests that failed with a 5xx |
| `slo:order_slow:ratio_rate1h` | share of order requests slower than 500 ms |

Over the full window, in the Prometheus query page:

~~~promql
# availability over 30 days
1 - (
  sum(increase(http_requests_total{route="/orders/", method="POST", status=~"5.."}[30d]))
    /
  sum(increase(http_requests_total{route="/orders/", method="POST"}[30d]))
)

# share of the error budget used, 1 means all of it
(
  sum(increase(http_requests_total{route="/orders/", method="POST", status=~"5.."}[30d]))
    /
  sum(increase(http_requests_total{route="/orders/", method="POST"}[30d]))
) / 0.005
~~~

## Alerting on the budget

`OrderErrorBudgetBurn` fires when the order error ratio is above 14.4 times the allowed 0.5 percent over both the last hour and the last 5 minutes. At that rate 2 percent of the monthly budget goes in an hour, and all of it in about two days. The short window lets the alert clear soon after the errors stop. The rule is tested with the other alerts.

## What uses the budget

The migration drill measured the price of a planned move between clouds: orders fail for the 60 to 110 seconds the move takes, which is about 0.5 to 0.9 percent of the monthly budget per move.

## Policy

- More than 25 percent of the budget left: changes go ahead as usual.
- Less than 25 percent left: no planned moves between clouds and no schema changes until the budget recovers. Changes that make the service more reliable still go ahead.
- A single event that uses more than 20 percent of the budget gets a written postmortem.

## Limits

Prometheus runs with the local stack, and `/metrics` is switched off on the clouds, so these objectives are measured locally today. Measuring them in production needs a Prometheus, or a managed equivalent, that scrapes the clouds with the metrics token.
