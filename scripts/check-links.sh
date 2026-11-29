#!/usr/bin/env bash
# Checks that every relative link in the markdown files points at a file or folder
# that exists. With --external, also checks that web links answer.
set -euo pipefail

external=false
[ "${1:-}" = "--external" ] && external=true
failed=0

while IFS= read -r file; do
  dir=$(dirname "$file")
  while IFS= read -r link; do
    case "$link" in
      http://*|https://*)
        if $external; then
          code=$(curl -s -o /dev/null -L --max-time 15 -w '%{http_code}' "$link" || true)
          case "$code" in 2*|3*) ;; *) echo "$file: $link answers $code"; failed=1 ;; esac
        fi
        continue ;;
      mailto:*|"#"*) continue ;;
    esac
    target=${link%%#*}
    [ -z "$target" ] && continue
    if [ ! -e "$dir/$target" ]; then
      echo "$file: $link does not exist"
      failed=1
    fi
  done < <(grep -oE '\]\([^) ]+\)' "$file" | sed -E 's/^\]\((.*)\)$/\1/' || true)
done < <(git ls-files '*.md')

[ "$failed" -eq 0 ] && echo "all links work"
exit "$failed"
