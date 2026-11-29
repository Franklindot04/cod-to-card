# Backup and restore

## What is backed up

The AWS database uses RDS automated backups: a daily snapshot plus the transaction log, shipped about every 5 minutes. The database can be restored to any second within the retention period, one day in this project, into a new instance. Restoring never touches the running database.

## Measured

`scripts/restore-test.sh` restores the newest restore point into a scratch instance with the same private network and security group as the live database, counts the rows of every table on both sides, and deletes the scratch instance again. The last run:

| | Result |
|---|---|
| row counts | all 7 tables identical, 289 orders |
| data a restore would miss | 177 s, the age of the newest restore point. The log is shipped about every 5 minutes, so up to 5 minutes of the latest orders can be missing |
| recovery time | 16 minutes from the restore request until the restored database answered queries, almost all of it RDS creating the instance |

Run it again at any time. It takes about half an hour, including the deletion of the scratch instance.

~~~bash
export AWS_PROFILE=cod-to-card
scripts/restore-test.sh
~~~

## Recovering for real

**Bad data, for example an order table damaged by a faulty change:**

1. Pick a time just before the damage. Restore it into a new instance, as the script does, with `--restore-time <UTC time>` in place of `--use-latest-restorable-time`.
2. Stop the service from writing: `terraform -chdir=infra/aws apply -var desired_count=0`.
3. Copy the restored data into the live database with `pg_dump` and `pg_restore --clean`, through a tunnel to each instance. These are the same commands `scripts/drill/move.sh` uses to copy between clouds.
4. Compare the order count and total on both sides.
5. Start the service again with `terraform -chdir=infra/aws apply`, then check `/ready` through the stable address.
6. Delete the restored instance.

**The instance itself lost:** `terraform -chdir=infra/aws apply` creates a new, empty instance and the app creates the schema on start. Then restore the latest restore point into a separate instance and copy its data in, as in steps 2 to 6.

Both paths take about 16 minutes for the restore, plus a few minutes for the copy at this size. Orders taken after the restore point are lost.

The restore and the comparison are tested by the script. The copy uses commands tested in the migration drill. The full sequence has not been run end to end against the live database.

## Limits

- One day of retention means damage found later than a day cannot be undone from backups. For real use, raise `backup_retention_period` in `infra/aws/database.tf` to 7 days or more. Backup storage up to the size of the database costs nothing extra.
- The stack is built to be removed completely, so `terraform destroy` keeps no final snapshot. Keep one by hand first if the data matters.
- The Azure database has its own automatic backups, which were not tested here. Azure is the frozen rollback side after the move to AWS.
