# NotReady

**Fires when** the service cannot run a query against its database for 1 minute (`cod_to_card_database_up == 0`).

**Impact:** orders and every admin page fail. `/health` still answers because it does not use the database, so the service is not restarted for this.

## Check

Local stack:

`ps -a` also lists a stopped container, which plain `ps` leaves out.

~~~bash
curl -s -o /dev/null -w "ready: %{http_code}\n" localhost:3000/ready
docker compose ps -a db
docker compose logs app --since 10m | grep "readiness check failed" | tail -n 3
~~~

AWS:

~~~bash
curl -s -o /dev/null -w "ready: %{http_code}\n" "$APP_URL/ready"
aws rds describe-db-instances --db-instance-identifier cod-to-card --query 'DBInstances[0].DBInstanceStatus' --output text
aws logs tail /ecs/cod-to-card --since 10m --filter-pattern '"readiness check failed"'
~~~

## Fix

The `reason` field of the `readiness check failed` log line names the cause.

| What you see | What to do |
|---|---|
| the `db` container is stopped or exited | `docker compose start db` |
| RDS is `stopped` | `aws rds start-db-instance --db-instance-identifier cod-to-card`, which takes about 5 minutes |
| RDS is `rebooting`, `modifying` or `backing-up` | wait, these finish on their own |
| RDS is `available` but the logs show connection errors | check that the `cod-to-card/database-url` secret still points at the instance, then start fresh tasks: `aws ecs update-service --cluster cod-to-card --service cod-to-card --force-new-deployment` |
| the database is up, but the readiness log says `password authentication failed` | the password in the database and the one the app uses differ, usually after a rotation that only changed one side. Make them match again: change the app's setting to the new password (locally `.env`, then `docker compose up -d app`; on AWS the `cod-to-card/database-url` secret, then `--force-new-deployment`), or set the old password back in the database |

The app reconnects by itself once the database answers. It does not need a restart for that.

## Confirm

- `/ready` answers 200.
- `NotReady` clears within a minute. `HighErrorRate` can stay up to five more minutes while its window clears.

## Afterwards

Orders sent during the outage failed and were not stored, so the database needs no repair. Note the start and end time for the error budget.

## Tested

Followed step by step on the local stack after a 10 minute break. The database was stopped, the alert fired after a minute, the checks pointed at the stopped container, and `/ready` answered 200 straight after `docker compose start db`, with the alert clearing on the next evaluation. Two commands were corrected after the test: `ps` needed `-a` to show a stopped container, and the log search looked for a word the service does not log when the database is unreachable.

A second test changed the database password without telling the app. The alert fired within about a minute and the checks showed a healthy database with failing readiness, but the page had no fix for that case and its log search missed the line that names the cause. Both were added: the search now looks for `readiness check failed`, and the table has a row for a password mismatch.
