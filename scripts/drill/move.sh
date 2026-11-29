#!/usr/bin/env bash
# Moves the live service between Azure and AWS behind the stable CloudFront address.
#
#   scripts/drill/move.sh check             reach both databases and show their state
#   scripts/drill/move.sh point <side>      send the stable address to azure or aws, no data moved
#   scripts/drill/move.sh move <from> <to>  freeze <from>, copy it to <to>, compare, open <to>, switch
#   scripts/drill/move.sh open <side>       accept writes again on one side
#
# Run from the repo root, signed in to az and to aws (AWS_PROFILE). Needs docker and
# the session manager plugin. Nothing secret is printed.
set -euo pipefail

AZ_RG=rg-cod-to-card
AZ_PG=psql-cod-to-card-3kc29h
AZ_VAULT=kv-codtocard-3kc29h
AZ_APP_URL=https://ca-cod-to-card.agreeablemoss-08695937.northeurope.azurecontainerapps.io
REGION=eu-north-1
CLUSTER=cod-to-card
SERVICE=cod-to-card
RDS_ID=cod-to-card
LOCAL_PORT=15432
PG_IMAGE=postgres:17-alpine
RULE="drill-$(date +%s)"

WORK=$(mktemp -d)
TUNNEL_PID=""
RULE_CREATED=""
AZURE_URL=""
AWS_URL=""

log() { printf '%s  %s\n' "$(date +%H:%M:%S)" "$*"; }

cleanup() {
  if [ -n "$TUNNEL_PID" ]; then
    pkill -P "$TUNNEL_PID" 2>/dev/null || true
    kill "$TUNNEL_PID" 2>/dev/null || true
  fi
  if [ -n "$RULE_CREATED" ]; then
    az postgres flexible-server firewall-rule delete -g "$AZ_RG" --server-name "$AZ_PG" --name "$RULE" --yes -o none --only-show-errors || true
    log "removed the temporary azure firewall rule"
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

url_for() {
  case "$1" in
    azure) printf %s "$AZURE_URL" ;;
    aws) printf %s "$AWS_URL" ;;
    *) echo "unknown side: $1" >&2; return 1 ;;
  esac
}

# runs one statement. the session itself ignores a frozen database, so the drill can still write.
sql() {
  PGURL=$(url_for "$1") docker run --rm -e PGURL -e PGOPTIONS="-c default_transaction_read_only=off" \
    -v "$WORK:/certs:ro" "$PG_IMAGE" sh -c 'psql "$PGURL" -X -q -v ON_ERROR_STOP=1 -tA -c "$0"' "$2"
}

totals() { sql "$1" "select count(*) || ' orders, ' || coalesce(sum(amount_minor), 0) || ' cents' from orders"; }

state() {
  sql "$1" "select case when exists (
      select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
      where d.datname = current_database() and s.setrole = 0
        and 'default_transaction_read_only=on' = any(s.setconfig)) then 'frozen' else 'open' end"
}

# freezes or opens writes for the whole database, then closes the app's connections
# so the change reaches them too. the app reconnects by itself.
writes() {
  local side=$1 change
  case "$2" in
    frozen) change="set default_transaction_read_only = on" ;;
    open) change="reset default_transaction_read_only" ;;
  esac
  sql "$side" "do \$\$ begin execute format('alter database %I $change', current_database()); end \$\$;
    select count(pg_terminate_backend(pid)) from pg_stat_activity
    where datname = current_database() and pid <> pg_backend_pid() and usename = current_user" > /dev/null
}

copy() {
  SRC=$(url_for "$1") DST=$(url_for "$2") docker run --rm -e SRC -e DST \
    -e PGOPTIONS="-c default_transaction_read_only=off" -v "$WORK:/certs:ro" "$PG_IMAGE" sh -c '
      set -o pipefail
      pg_dump --format=custom --no-owner --no-privileges "$SRC" \
        | pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction --exit-on-error -d "$DST"'
}

point() {
  log "sending the stable address to $1"
  terraform -chdir=infra/aws apply -auto-approve -no-color -var "live_origin=$1" > "$WORK/switch.log" 2>&1 || {
    sed -E 's/[0-9]{12}/XXXXXXXXXXXX/g' "$WORK/switch.log" | tail -n 20
    return 1
  }
  log "the stable address now goes to $1"
}

setup() {
  az account show -o none 2>/dev/null || { echo "az is not signed in: run az login"; exit 1; }
  aws sts get-caller-identity > /dev/null 2>&1 || { echo "aws is not signed in: run aws sso login"; exit 1; }

  AZURE_URL=$(az keyvault secret show --vault-name "$AZ_VAULT" --name database-url --query value -o tsv)
  # through the tunnel the host name no longer matches the rds certificate, so the
  # certificate chain is checked against the rds authority instead
  AWS_URL=$(aws secretsmanager get-secret-value --secret-id cod-to-card/database-url --query SecretString --output text \
    | sed -E 's#@[^/]+/#@host.docker.internal:'"$LOCAL_PORT"'/#; s#[?].*$#?sslmode=verify-ca\&sslrootcert=/certs/rds.pem#')
  curl -fsS "https://truststore.pki.rds.amazonaws.com/$REGION/$REGION-bundle.pem" -o "$WORK/rds.pem"

  local ip
  ip=$(curl -fsS https://checkip.amazonaws.com | tr -d '[:space:]')
  log "letting this machine reach the azure database for the length of the run"
  az postgres flexible-server firewall-rule create -g "$AZ_RG" --server-name "$AZ_PG" --name "$RULE" \
    --start-ip-address "$ip" --end-ip-address "$ip" -o none --only-show-errors
  RULE_CREATED=1

  local task runtime rds_host i
  task=$(aws ecs list-tasks --cluster "$CLUSTER" --service-name "$SERVICE" --desired-status RUNNING --query 'taskArns[0]' --output text)
  runtime=$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$task" --query 'tasks[0].containers[?name==`app`].runtimeId | [0]' --output text)
  rds_host=$(aws rds describe-db-instances --db-instance-identifier "$RDS_ID" --query 'DBInstances[0].Endpoint.Address' --output text)
  log "opening a tunnel to the aws database through the running task"
  aws ssm start-session --target "ecs:${CLUSTER}_${task##*/}_${runtime}" \
    --document-name AWS-StartPortForwardingSessionToRemoteHost \
    --parameters "{\"host\":[\"$rds_host\"],\"portNumber\":[\"5432\"],\"localPortNumber\":[\"$LOCAL_PORT\"]}" \
    > "$WORK/tunnel.log" 2>&1 &
  TUNNEL_PID=$!
  disown "$TUNNEL_PID"
  for i in $(seq 1 60); do
    grep -q "Waiting for connections" "$WORK/tunnel.log" && break
    sleep 1
  done
  grep -q "Waiting for connections" "$WORK/tunnel.log" || {
    echo "the tunnel did not open:"; sed -E 's/[0-9]{12}/XXXXXXXXXXXX/g' "$WORK/tunnel.log"; exit 1
  }

  sql azure "select 1" > /dev/null
  sql aws "select 1" > /dev/null
  log "both databases answer"
}

check() {
  setup
  local side
  for side in azure aws; do
    log "$side: $(totals "$side"), writes $(state "$side"), $(sql "$side" "select 'owner ' || (pg_get_userbyid(datdba) = current_user)::text from pg_database where datname = current_database()"), extensions: $(sql "$side" "select coalesce(string_agg(extname, ' '), 'none') from pg_extension where extname <> 'plpgsql'")"
  done
}

# container apps scales to zero when idle, and a cold start takes close to a minute.
# a move towards azure wakes it before the old side is frozen.
warm() {
  [ "$1" = azure ] || return 0
  local i
  log "waking azure before anything is frozen"
  for i in $(seq 1 24); do
    if curl -fsS -o /dev/null --max-time 10 "$AZ_APP_URL/ready"; then
      log "azure is awake"
      return 0
    fi
    sleep 5
  done
  log "azure did not wake up, nothing was changed"
  exit 1
}

move() {
  local from=$1 to=$2 t0 t1 t2 t3 t4 a b
  [ "$from" != "$to" ] || { echo "from and to must differ"; exit 1; }
  setup
  warm "$to"
  log "before: $from $(totals "$from") ($(state "$from")), $to $(totals "$to") ($(state "$to"))"

  t0=$(date +%s)
  log "freezing writes on $from"
  writes "$from" frozen
  t1=$(date +%s)
  log "copying $from to $to"
  copy "$from" "$to" || { log "the copy failed: opening $from again"; writes "$from" open; exit 1; }
  t2=$(date +%s)
  a=$(totals "$from"); b=$(totals "$to")
  log "compare: $from $a, $to $b"
  if [ "$a" != "$b" ]; then
    log "the totals differ: staying on $from and opening it again"
    writes "$from" open
    exit 1
  fi
  writes "$to" open
  t3=$(date +%s)
  point "$to" || { log "the switch failed: opening $from again"; writes "$from" open; exit 1; }
  t4=$(date +%s)
  log "$from stays frozen and unchanged as the rollback side"
  printf '\n  freeze   %4ss\n  copy     %4ss\n  compare  %4ss\n  switch   %4ss\n  total    %4ss\n\n' \
    $((t1 - t0)) $((t2 - t1)) $((t3 - t2)) $((t4 - t3)) $((t4 - t0))
}

case "${1:-}" in
  check) check ;;
  point) point "${2:?side}" ;;
  move) move "${2:?from}" "${3:?to}" ;;
  open) setup; writes "${2:?side}" open; log "$2 accepts writes again" ;;
  *) sed -n '2,10p' "$0"; exit 1 ;;
esac
