#!/bin/sh
# Test the source_url that sync.sh puts in status.json, from the artefacts
# repo's artechive.json. Needs: sh with pipefail, jq, coreutils.
#
#   sh test/sync-source-url.test.sh

set -u
here=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
passed=0
failed=0

# check NAME EXPECTED ARTECHIVE_JSON [BRANCH]; ARTECHIVE_JSON "-" means no file.
check() {
  dir=$(mktemp -d "$tmp/case.XXXXXX")
  mkdir "$dir/repo"
  cp -R "$here/examples" "$dir/repo/artefacts"
  [ "$3" = - ] || printf '%s' "$3" > "$dir/repo/artechive.json"
  VOYAGR_REPO="$dir/repo" VOYAGR_BRANCH="${4:-main}" SYNC_ONCE=1 SYNC_DATA="$dir/data" SYNC_SCRIPTS="$here/scripts" \
    sh "$here/sync/sync.sh" > "$dir/log" 2>&1
  got=$(jq -r '"\(.artefacts) \(.source_url)"' "$dir/data/current/status.json" 2>&1)
  if [ "$got" = "2 $2" ]; then
    passed=$((passed + 1)); echo "ok      $1"
  else
    failed=$((failed + 1)); echo "FAILED  $1: wanted '2 $2', got '$got'"; cat "$dir/log"
  fi
}

forge=https://forge.example/o/voyagr
check "Forgejo repo"           "$forge/src/branch/main/artefacts" "{\"repo_uri\": \"$forge\"}"
check "slash, .git, branch"    "$forge/src/branch/a/b/artefacts" "{\"repo_uri\": \"$forge.git/\"}" a/b
check "GitHub repo"            "https://github.com/o/v/tree/main/artefacts" '{"repo_uri": "https://github.com/o/v"}'
check "other keys are ignored" "$forge/src/branch/main/artefacts" "{\"repo_uri\": \"$forge\", \"name\": \"x\"}"
check "no artechive.json"      null -
check "no repo_uri"            null '{}'
# Bad values still publish, without a link.
check "javascript: URL"        null '{"repo_uri": "javascript:alert(1)"}'
check "credentials"            null '{"repo_uri": "https://u:t@forge.example/o/v"}'
check "SSH address"            null '{"repo_uri": "git@forge.example:o/v.git"}'
check "not a string"           null '{"repo_uri": 7}'
check "broken JSON"            null '{'
check "not an object"          null '[]'

echo "sync source_url tests: $passed passed, $failed failed"
[ "$failed" -eq 0 ]
