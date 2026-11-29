#!/usr/bin/env bash
# Restores the AWS database from its automatic backups into a scratch instance,
# compares the row count of every table with the live database, reports the
# recovery time and how much recent data a restore would miss, then deletes the
# scratch instance.
#
#   scripts/restore-test.sh
#
# Run from the repo root with AWS_PROFILE signed in. Needs docker and the session
# manager plugin. Nothing secret is printed. Takes about half an hour.
set -euo pipefail

CLUSTER=cod-to-card
SERVICE=cod-to-card
SOURCE=cod-to-card
SCRATCH="cod-to-card-restore-$(date +%Y%m%d%H%M)"
REGION=eu-north-1
LOCAL_PORT=15433
PG_IMAGE=postgres:17-alpine

WORK=$(mktemp -d)
TUNNEL_PID=""
SCRATCH_CREATED=""
DB_URL=""

log() { printf '%s  %s\n' "$(date +%H:%M:%S)" "$*"; }

close_tunnel() {
  if [ -n "$TUNNEL_PID" ]; then
    pkill -P "$TUNNEL_PID" 2>/dev/null || true
    kill "$TUNNEL_PID" 2>/dev/null || true
    TUNNEL_PID=""
  fi
}

cleanup() {
  close_tunnel
  if [ -n "$SCRATCH_CREATED" ]; then
    log "deleting the scratch instance"
    aws rds delete-db-instance --db-instance-identifier "$SCRATCH" --skip-final-snapshot \
      --delete-automated-backups --query DBInstance.DBInstanceStatus --output text > /dev/null || true
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

# a tunnel through the running task to a private database
open_tunnel() {
  local task runtime i
  task=$(aws ecs list-tasks --cluster "$CLUSTER" --service-name "$SERVICE" --desired-status RUNNING --query 'taskArns[0]' --output text)
  runtime=$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$task" --query 'tasks[0].containers[?name==`app`].runtimeId | [0]' --output text)
  aws ssm start-session --target "ecs:${CLUSTER}_${task##*/}_${runtime}" \
    --document-name AWS-StartPortForwardingSessionToRemoteHost \
    --parameters "{\"host\":[\"$1\"],\"portNumber\":[\"5432\"],\"localPortNumber\":[\"$LOCAL_PORT\"]}" \
    > "$WORK/tunnel.log" 2>&1 &
  TUNNEL_PID=$!
  disown "$TUNNEL_PID"
  for i in $(seq 1 60); do
    grep -q "Waiting for connections" "$WORK/tunnel.log" && break
    sleep 1
  done
  grep -q "Waiting for connections" "$WORK/tunnel.log" || { echo "the tunnel did not open"; exit 1; }
}

# row count of every table, as "table count" lines
counts() {
  PGURL="$DB_URL" docker run --rm -e PGURL -v "$WORK:/certs:ro" "$PG_IMAGE" \
    sh -c 'psql "$PGURL" -X -q -v ON_ERROR_STOP=1 -tA -F " " -c "$0"' \
    "select table_name, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I', table_name), false, true, '')))[1]::text
     from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name"
}

host_of() {
  aws rds describe-db-instances --db-instance-identifier "$1" --query 'DBInstances[0].Endpoint.Address' --output text
}

aws sts get-caller-identity > /dev/null 2>&1 || { echo "aws is not signed in: run aws sso login"; exit 1; }

# the restored instance keeps the same user, password and database name. through the
# tunnel the certificate chain is checked against the rds authority.
DB_URL=$(aws secretsmanager get-secret-value --secret-id cod-to-card/database-url --query SecretString --output text \
  | sed -E 's#@[^/]+/#@host.docker.internal:'"$LOCAL_PORT"'/#; s#[?].*$#?sslmode=verify-ca\&sslrootcert=/certs/rds.pem#')
curl -fsS "https://truststore.pki.rds.amazonaws.com/$REGION/$REGION-bundle.pem" -o "$WORK/rds.pem"

SG=$(aws rds describe-db-instances --db-instance-identifier "$SOURCE" --query 'DBInstances[0].VpcSecurityGroups[0].VpcSecurityGroupId' --output text)
SUBNETS=$(aws rds describe-db-instances --db-instance-identifier "$SOURCE" --query 'DBInstances[0].DBSubnetGroup.DBSubnetGroupName' --output text)

log "counting rows in the live database"
open_tunnel "$(host_of "$SOURCE")"
counts > "$WORK/live.txt"
close_tunnel
sed 's/^/    /' "$WORK/live.txt"

latest=$(aws rds describe-db-instances --db-instance-identifier "$SOURCE" --query 'DBInstances[0].LatestRestorableTime' --output text)
t_start=$(date +%s)
t_latest=$(TZ=UTC date -j -f "%Y-%m-%dT%H:%M:%S" "${latest:0:19}" +%s)

log "restoring the newest restore point into a scratch instance"
aws rds restore-db-instance-to-point-in-time --source-db-instance-identifier "$SOURCE" \
  --target-db-instance-identifier "$SCRATCH" --use-latest-restorable-time \
  --db-instance-class db.t4g.micro --storage-type gp3 --db-subnet-group-name "$SUBNETS" \
  --vpc-security-group-ids "$SG" --no-publicly-accessible --no-multi-az \
  --tags Key=project,Value=cod-to-card Key=purpose,Value=restore-test \
  --query DBInstance.DBInstanceStatus --output text > /dev/null
SCRATCH_CREATED=1

log "waiting for the scratch instance, usually 10 to 20 minutes"
aws rds wait db-instance-available --db-instance-identifier "$SCRATCH" \
  || aws rds wait db-instance-available --db-instance-identifier "$SCRATCH"
t_available=$(date +%s)

log "counting rows in the restored database"
open_tunnel "$(host_of "$SCRATCH")"
counts > "$WORK/restored.txt"
close_tunnel
t_answered=$(date +%s)
sed 's/^/    /' "$WORK/restored.txt"

if diff -q "$WORK/live.txt" "$WORK/restored.txt" > /dev/null; then
  log "every table matches"
  result=0
else
  log "the counts differ:"
  diff "$WORK/live.txt" "$WORK/restored.txt" | sed 's/^/    /' || true
  result=1
fi

printf '\n  restore point behind live   %5ss   (data a restore would miss at most)\n' $((t_start - t_latest))
printf '  restore until available     %5ss\n' $((t_available - t_start))
printf '  restore until answering     %5ss   (recovery time)\n\n' $((t_answered - t_start))

log "deleting the scratch instance and waiting until it is gone"
aws rds delete-db-instance --db-instance-identifier "$SCRATCH" --skip-final-snapshot \
  --delete-automated-backups --query DBInstance.DBInstanceStatus --output text > /dev/null
SCRATCH_CREATED=""
aws rds wait db-instance-deleted --db-instance-identifier "$SCRATCH" \
  || aws rds wait db-instance-deleted --db-instance-identifier "$SCRATCH"
log "scratch instance removed"
exit "$result"
