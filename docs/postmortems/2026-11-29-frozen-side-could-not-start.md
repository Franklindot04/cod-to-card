# The frozen rollback side could not start

**Date:** 29 November 2026. **Severity:** no customer impact, rollback capability lost. **Status:** resolved.

## Summary

After the final move from Azure to AWS, the Azure database stayed read-only as the rollback side. The next deploy to Azure failed: new containers stopped during start because the migration step ran a schema statement, which a read-only database refuses, even when there is nothing to migrate. The automatic rollback to the previous image failed the same way. Customers were not affected, because the stable address sent all traffic to AWS. But a move back to Azure would have failed until the fix was deployed.

## Impact

- No failed customer requests. All traffic was on AWS.
- Azure could not start a single container. That broke deploys and rollbacks to Azure, and also any cold start, since Azure scales to zero when idle. It was very likely unable to start from soon after the move until the fix.
- The pipeline on `main` was red for Azure in that period.

## Timeline (UTC)

| Time | Event |
|---|---|
| 20:15 | final move to AWS done, Azure database frozen read-only |
| 20:37 | the migration drill pull request merged, CI deploys to both clouds |
| 20:50 | the Azure deploy ends failed: the smoke test timed out for 5 minutes, and the rollback to the previous image did not start either |
| later | the failed run is noticed while reviewing pipeline runs. Azure does not answer at all |
| | the cause is traced to the migration step, which always runs `create table if not exists schema_migrations` on start |
| 21:06 | the fix is merged: on a read-only database the migration step only checks that the schema is complete |
| 21:11 | the deploy to the frozen Azure side passes. `/ready` answers, writes are still refused as intended |

## Root cause

The service ran its migrations on every start, and the first statement was a schema change (`create table if not exists`). PostgreSQL refuses any schema statement in a read-only transaction, whether or not the table exists. A read-only database therefore stopped every start.

## Contributing factors

- The drill froze the old side on purpose and tested moving back, but never started a fresh container on a frozen side. The rollback rehearsal ran before Azure had been frozen for long.
- The rollback step redeployed the previous image, which had the same start behaviour, so it could not help.
- Failed pipeline runs raise no notification. The failure was only seen by reading the run list.

## What went well

- The smoke test caught the failed start instead of reporting a deploy that was not serving.
- Traffic was already on AWS, so the problem stayed out of customers' way.
- The fix was small, tested for both cases (complete schema starts, missing migration refuses) and proved by deploying to the frozen side itself.

## Follow-ups

| Action | Status |
|---|---|
| start on a read-only database when the schema is complete, with tests | done |
| after a move, deploy or start one container on the frozen side as part of the runbook | open |
| notify on failed pipeline runs on `main` | open |
| keep one Azure replica running during a rollback window, so a cold start is not the first test | open |
