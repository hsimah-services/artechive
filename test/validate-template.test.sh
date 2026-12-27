#!/bin/sh
# Test what validate.sh says about template and from_template in artefact.json.
# Needs: sh, jq.
#
#   sh test/validate-template.test.sh

set -u
here=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
passed=0
failed=0

# check NAME EXPECTED KEYS: EXPECTED is "ok" or text the errors must contain;
# KEYS is JSON merged into a valid artefact.json next to index.html and part.css.
check() {
  dir=$(mktemp -d "$tmp/case.XXXXXX")
  mkdir "$dir/thing"
  echo '<!DOCTYPE html><title>t</title>' > "$dir/thing/index.html"
  echo 'p{}' > "$dir/thing/part.css"
  printf '%s' "$3" | jq '{title: "T", description: "D.", created: "2026-01-02"} + .' > "$dir/thing/artefact.json"
  output=$(sh "$here/scripts/validate.sh" -d "$dir" 2>&1)
  status=$?
  if [ "$2" = ok ]; then
    [ "$status" -eq 0 ]
  else
    [ "$status" -eq 1 ] && printf '%s' "$output" | grep -Fq -e "$2"
  fi && { passed=$((passed + 1)); return; }
  failed=$((failed + 1))
  printf 'FAIL  %s (exit %s, expected: %s)\n%s\n' "$1" "$status" "$2" "$output"
}

T='"use_for": "Things."'
check 'a template'                   ok '{"template": {'"$T"', "files": {"part.css": "The styles."}}}'
check 'the entry file can be a part' ok '{"template": {'"$T"', "files": {"index.html": "The page."}}}'
check 'made from a template'         ok '{"from_template": "code-snippet"}'

check 'template: true'        'template must be an object' '{"template": true}'
check 'template: null'        'template must be an object' '{"template": null}'
check 'no use_for'            'template.use_for must be' '{"template": {"files": {"part.css": "x"}}}'
check 'no files'              'template.files must name' '{"template": {'"$T"'}}'
check 'empty files'           'template.files must name' '{"template": {'"$T"', "files": {}}}'
check 'files as a list'       'template.files must name' '{"template": {'"$T"', "files": ["part.css"]}}'
check 'a file without a note' 'template.files must name' '{"template": {'"$T"', "files": {"part.css": ""}}}'
check 'unknown key'           'unknown key "tags" in template' '{"template": {'"$T"', "files": {"part.css": "x"}, "tags": []}}'
check 'a file it lacks'       "doesn't have: other.js" '{"template": {'"$T"', "files": {"part.css": "x", "other.js": "x"}}}'
check 'a file outside'        "doesn't have: ../thing/part.css" '{"template": {'"$T"', "files": {"../thing/part.css": "x"}}}'
check 'the manifest itself'   "doesn't have: artefact.json" '{"template": {'"$T"', "files": {"artefact.json": "x"}}}'
check 'from_template a path'  'from_template must be' '{"from_template": "../x"}'
check 'from_template not text' 'from_template must be' '{"from_template": true}'
check 'both at once'          'not both' '{"from_template": "x", "template": {'"$T"', "files": {"part.css": "x"}}}'

echo "validate template: $passed passed, $failed failed"
[ "$failed" -eq 0 ]
