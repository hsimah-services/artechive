#!/bin/sh
# Print catalog.json for the gallery: one entry per artefact folder, newest first.
# Run validate.sh first; this script assumes every artefact.json is valid.
#
#   sh scripts/catalog.sh > catalog.json

set -eu
cd "$(dirname "$0")/.."

for dir in artefacts/*/; do
  [ -f "$dir/artefact.json" ] || continue
  slug=$(basename "$dir")
  if [ -f "$dir/index.md" ]; then kind=md; else kind=html; fi
  jq --arg slug "$slug" --arg kind "$kind" \
    '{slug: $slug, kind: $kind, url: "/a/\($slug)/"} + {tags: []} + .' "$dir/artefact.json"
done | jq -s 'sort_by(.created, .slug) | reverse'
