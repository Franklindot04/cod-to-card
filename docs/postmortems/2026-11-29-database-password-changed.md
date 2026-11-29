# Database password changed without updating the service (planned)

**Date:** 29 November 2026. **Severity:** planned failure on the local stack. **Status:** resolved.

## Summary

To test detection and the runbooks, the database user's password was changed inside the database, and the service's open connections were closed, the way a password rotation goes wrong when only one side is updated. New connections failed, every order failed, and the alerts fired within about two minutes. Recovery took 18 minutes, nearly all of it because the runbook had no path for this case.

## Impact

- 18 min 18 s with every database request failing.
- 147 of 174 order attempts failed, and readiness answered `503` throughout.
- About 8 percent of the monthly order error budget, at the objective in [slos.md](../slos.md).

## Timeline (UTC)

| Time | Event |
|---|---|
| 22:43:35 | password changed in the database, service connections closed |
| 22:43:58 | `HighErrorRate` pending, firing two minutes later |
| 22:44:19 | `OrderErrorBudgetBurn` pending, firing two minutes later |
| about 22:45 | `NotReady` firing |
| about 22:49 | the NotReady runbook is followed: the database is up and healthy, readiness fails, no fix in the table matches, and the log search finds no cause |
| 23:01:53 | the password is set back, readiness answers `200` straight away |
| 23:02:00 | first successful order |
| about 23:07 | the error rate and budget alerts clear once their windows pass |

## Root cause

The password the service uses and the password in the database no longer matched. Planned here, but the same thing happens when a rotation changes the database first and the service's secret later, or never.

## What went well

- Three alerts fired, including the error budget burn alert, which saw its first real failure.
- The readiness log line already named the cause: `password authentication failed`.
- The service needed no restart. It reconnected by itself once the password matched.

## What went wrong

- The runbook's fix table only covered a database that was down or unreachable.
- The runbook's log search looked for `error`, `refused` and `timeout`, and missed the readiness line, which is logged as a warning.

## Follow-ups

| Action | Status |
|---|---|
| runbook: search for `readiness check failed` and read its `reason` | done |
| runbook: a row for a password mismatch | done |
| rotate passwords by updating the service's secret and the database in one documented step | open |
| on AWS, let RDS manage and rotate the password in Secrets Manager, so the two cannot drift | open |
