# Moving between clouds

The service runs on Azure and on AWS from the same image. This runbook moves the live service from one to the other with its data, and back again if needed. It was rehearsed three times, including a rollback, and the measurements are below.

## The stable address

Users reach the service at one CloudFront address. CloudFront has two origins, the AWS load balancer and the Azure container app, and the Terraform variable `live_origin` picks which one gets traffic. Switching it does the job a DNS change would do with a domain: the address never changes, and edge locations pick up the new origin within a minute or so. There is no TTL to lower beforehand.

Outside a move, `live_origin` stays at its default, `aws`. A plain `terraform apply` in `infra/aws` sends traffic back to that default.

## What a move does

`scripts/drill/move.sh move <from> <to>` runs these steps and stops at the first problem:

1. **Reach both databases.** Azure gets a firewall rule for the operator's address for the length of the run. RDS stays private and is reached through an ECS Exec tunnel via the running task. The script stops if either database does not answer.
2. **Wake the target.** Azure scales to zero when idle, so a move towards Azure waits until it answers `/ready`. ECS always keeps a task running.
3. **Freeze writes on the old side.** The database is set to read-only and the app's connections are closed, so they reconnect read-only. Reads keep working, new orders fail.
4. **Copy.** `pg_dump` from the old side, `pg_restore --clean` into the new side, in one transaction.
5. **Compare.** Order count and total amount must match on both sides. If they do not, the old side is opened again and nothing switches.
6. **Open the new side**, in case it was frozen by an earlier move.
7. **Switch** `live_origin` to the new side.

The old side stays frozen and unchanged. It is the rollback: running the move in the other direction brings the service back, with every order taken in the meantime.

## Running it

Two terminals, from the repo root, signed in to `az` and to AWS with `AWS_PROFILE` set. Docker and the AWS session manager plugin are needed.

~~~bash
# terminal 2: one read a second and an order about every 8 seconds, logged with times
scripts/drill/probe.sh https://<cloudfront address> /tmp/move.log

# terminal 1, after about a minute of probing
scripts/drill/move.sh move azure aws

# about two minutes after the move, stop the probe, then
scripts/drill/report.sh /tmp/move.log
scripts/drill/move.sh check
~~~

`move.sh check` shows both sides' order totals and whether each one accepts writes, without changing anything. `move.sh open <side>` accepts writes on one side again.

## Measured

| Run | Direction | Freeze, copy, compare | Write downtime | Read impact |
|---|---|---|---|---|
| 1 | Azure → AWS | 35 s | about 60 s | none |
| 2 | AWS → Azure, rollback | 32 s | about 108 s | 50 s |
| 3a | Azure → AWS | stopped before freezing | none | none |
| 3 | Azure → AWS | 50 s | about 78 s | none |

Write downtime is the longest gap between two successful orders in the probe log, less the normal spacing of about 8 seconds. Every run compared equal totals after the freeze: 108 orders, then 162, then 243.

## What the rehearsals showed

- **A cold target adds a minute.** In run 2, Azure had scaled to zero and needed close to a minute to start, so reads failed too. The script now wakes Azure before freezing anything.
- **Edges switch before Terraform reports done.** Orders reached the new side about 30 seconds after the switch started, while the apply was still waiting for CloudFront to finish rolling out.
- **Nothing is frozen until both databases answer.** In run 3a, the tunnel to RDS was slow to start, so the script stopped before the freeze and users saw nothing. The wait for the tunnel is now 60 seconds.
- **Compare after the freeze, not before.** In run 1 one order landed between the first count and the freeze. Counts taken before the freeze cannot be trusted.
- **ECS Exec needs a task role on the running revision.** The service refuses to turn exec on while its current task definition has no task role. Because the pipeline owns the revisions, the order is: add the role in Terraform, let the deploy role pass it, roll out a revision that has it, then turn exec on.
- **A frozen side must still be able to start.** After the final move, a deploy to the frozen Azure side failed. The app ran its migration step on start, and even with nothing to apply that step writes, which a read-only database refuses. No new container could start, so a rollback would have stopped at the warm-up. When the database is read-only, the migration step now only checks that the schema is complete, and the app starts if nothing is missing.

## Known limits

- During a move, card payment confirmations from Stripe can fail their signature check on the side that does not hold the signing secret of the endpoint at the stable address. Stripe retries them later.
- On Azure, behind CloudFront, the order rate limit counts CloudFront's edge addresses rather than the customer's, because Azure trusts one proxy hop and the path then has two.
- Most of the copy time is setting up the connections and the tools, not moving data. With much more data, the copy grows with it, and so does the downtime.
