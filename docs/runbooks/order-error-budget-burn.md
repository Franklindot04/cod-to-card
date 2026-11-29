# OrderErrorBudgetBurn

**Fires when** more than 7.2 percent of order requests fail with a server error over both the last hour and the last 5 minutes. That is 14.4 times the rate the objective allows.

**Impact:** orders are being lost. At this rate the whole monthly error budget is gone in about two days.

## Check

~~~bash
promq 'slo:order_errors:ratio_rate5m'
promq 'slo:order_errors:ratio_rate1h'
promq 'sum by (status) (rate(http_requests_total{route="/orders/", method="POST"}[5m]))'
~~~

`HighErrorRate` usually fires at the same time.

## Fix

The causes are the same as in [high-error-rate.md](high-error-rate.md), seen from order creation: a database that is down or read-only, Stripe refusing card checkouts (`502`), or a bad deploy that needs rolling back.

## Confirm

- `slo:order_errors:ratio_rate5m` falls back to 0, and the alert clears within a few minutes.

## Afterwards

Work out the share of the budget used with the query in [slos.md](../slos.md). Above 20 percent, write a postmortem. Below 25 percent left, follow the change policy in the same page.
