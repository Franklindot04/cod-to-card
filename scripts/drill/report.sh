#!/usr/bin/env bash
# Reads a probe log and prints, for reads and writes, how many succeeded, how many
# failed, and the longest gap between two successes, which is the downtime plus the
# normal spacing between probes.
set -euo pipefail

LOG="${1:?usage: scripts/drill/report.sh <probe log>}"

awk '
  { t = $1; kind = $2 }
  $3 ~ /^2/ {
    if ((kind in last) && t - last[kind] > gap[kind]) { gap[kind] = t - last[kind]; from[kind] = last[kind]; to[kind] = t }
    last[kind] = t; ok[kind]++; next
  }
  { failed[kind]++ }
  END { for (k in ok) print k, ok[k], failed[k] + 0, gap[k] + 0, from[k] + 0, to[k] + 0 }
' "$LOG" | sort | while read -r kind ok failed gap from to; do
  printf '%-6s %5d ok %4d failed   longest gap %4d s' "$kind" "$ok" "$failed" "$gap"
  if [ "$from" -gt 0 ]; then
    printf '   %s to %s' "$(date -r "$from" +%H:%M:%S)" "$(date -r "$to" +%H:%M:%S)"
  fi
  printf '\n'
done
echo "normal spacing is about 1 to 2 s for reads and 8 to 10 s for writes"
