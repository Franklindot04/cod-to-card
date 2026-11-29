#!/usr/bin/env bash
# Sends one read a second and an order every seventh round to the stable address,
# and logs each answer with its time. Writes stay under the order rate limit.
# Stop it with Ctrl-C, then run report.sh on the log.
set -uo pipefail

URL="${1:?usage: scripts/drill/probe.sh <base url> <log file>}"
LOG="${2:?usage: scripts/drill/probe.sh <base url> <log file>}"
ORDER='{"customer_name":"Drill probe","customer_phone":"+40 700 000 000","delivery_address":"Strada Test 1, Bucuresti","items":[{"name":"Probe item","quantity":1,"unit_price_minor":100}],"currency":"EUR","payment_method":"cod"}'

i=0
while true; do
  code=$(curl -s -o /dev/null --max-time 5 -w '%{http_code}' "$URL/ready")
  echo "$(date +%s) read $code" >> "$LOG"
  if [ $((i % 7)) -eq 0 ]; then
    code=$(curl -s -o /dev/null --max-time 5 -w '%{http_code}' -X POST \
      -H 'Content-Type: application/json' -d "$ORDER" "$URL/orders")
    echo "$(date +%s) write $code" >> "$LOG"
  fi
  i=$((i + 1))
  sleep 1
done
