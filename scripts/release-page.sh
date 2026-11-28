#!/usr/bin/env bash
# Creates the GitHub release page for a version whose image is already tagged.
# Checks that the version and commit tags share one digest first.
# Usage: scripts/release-page.sh v1.2.3
set -euo pipefail

TAG="${1:?usage: scripts/release-page.sh v1.2.3}"
IMAGE="ghcr.io/franklindot04/cod-to-card"

commit=$(git rev-list -n 1 "refs/tags/$TAG")
digest=$(docker buildx imagetools inspect "$IMAGE:$TAG" | awk '/^Digest:/ {print $2; exit}')
commit_digest=$(docker buildx imagetools inspect "$IMAGE:$commit" | awk '/^Digest:/ {print $2; exit}')

if [ -z "$digest" ] || [ "$digest" != "$commit_digest" ]; then
  echo "the image for $TAG is missing or differs from the image built for $commit"
  exit 1
fi

# notes cover the changes since the previous version, or everything for the first one
previous=$(git describe --tags --abbrev=0 "$TAG^" 2>/dev/null || true)
extra=()
if [ -n "$previous" ]; then extra=(--notes-start-tag "$previous"); fi

gh release create "$TAG" --verify-tag --generate-notes --title "$TAG" ${extra[@]+"${extra[@]}"} \
  --notes "Image: \`$IMAGE:$TAG\` (digest \`$digest\`), the same image that was tested and deployed for commit \`$commit\`."
