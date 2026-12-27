#!/bin/sh
# Test what validate.sh says about paths in an artefact's files, and about
# template and from_template in artefact.json.
# Needs: sh, jq.
#
#   sh test/validate.test.sh

set -u
here=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
passed=0
failed=0
plain='p{}'

# check NAME EXPECTED KEYS [HEAD [CSS]]: EXPECTED is "ok" or text the errors must
# contain; KEYS is JSON merged into a valid artefact.json next to index.html, which
# has HEAD in it, and part.css, which holds CSS.
check() {
  dir=$(mktemp -d "$tmp/case.XXXXXX")
  mkdir "$dir/thing"
  printf '%s\n' "<!DOCTYPE html><title>t</title>${4-}" > "$dir/thing/index.html"
  printf '%s\n' "${5-$plain}" > "$dir/thing/part.css"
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

check 'links the theme'            ok '{}' '<link rel="stylesheet" href="/theme.css">'
check 'links it without quotes'    ok '{}' '<link rel=stylesheet href=/theme.css>'
check 'imports the theme'          ok '{}' '' '@import url(/theme.css);'
check 'imports it, quoted'         ok '{}' '' '@import url("/theme.css");'
check 'links home'                 ok '{}' '<a href="/">Library</a>'
check 'relative paths'             ok '{}' '<link rel="stylesheet" href="./part.css">' 'p{background:url(img/a.png)}'

A='uses root-absolute paths'
check 'another root path'          "$A" '{}' '<script src="/bar.js"></script>'
check 'another stylesheet'         "$A" '{}' '<link rel="stylesheet" href="/style.css">'
check "another artefact's theme"   "$A" '{}' '<link rel="stylesheet" href="/a/x/theme.css">'
check 'a longer name'              "$A" '{}' '<link rel="stylesheet" href="/theme.css.js">'
check 'the theme as a script'      "$A" '{}' '<script src="/theme.css"></script>'
check 'the theme, then another'    'src="/x.js"' '{}' '<link rel="stylesheet" href="/theme.css"><script src="/x.js"></script>'
check 'another, then the theme'    "$A" '{}' '' 'p{background:url(/x.png)} q{background:url(/theme.css)}'
check "another host's theme"       'loads from another host' '{}' '<link rel="stylesheet" href="//cdn.example.com/theme.css">'

echo "validate: $passed passed, $failed failed"
[ "$failed" -eq 0 ]
