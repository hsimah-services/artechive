#!/bin/sh
# Print catalog.json for the gallery: one entry per artefact folder, newest first.
# Run validate.sh first; this script assumes every artefact.json is valid.
#
#   sh scripts/catalog.sh examples > catalog.json

set -eu
ROOT=${1:-artefacts}
ROOT=${ROOT%/}
[ -d "$ROOT" ] || { echo "no $ROOT/ directory" >&2; exit 2; }

for dir in "$ROOT"/*/; do
  [ -f "$dir/artefact.json" ] || continue
  slug=$(basename "$dir")
  if [ -f "$dir/workflow.json" ]; then kind=n8n; elif [ -f "$dir/index.md" ]; then kind=md; else kind=html; fi
  jq --arg slug "$slug" --arg kind "$kind" \
    '{slug: $slug, kind: $kind, url: "/a/\($slug)/"} + {tags: []} + .' "$dir/artefact.json"
done | jq -s 'sort_by(.created, .slug) | reverse'
