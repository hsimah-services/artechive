#!/bin/sh
# Tests scripts/fill-instance.sh on the real files the web image serves.
#
#   sh test/fill-instance.test.sh

set -u
cd "$(dirname "$0")/.." || exit 2

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
passes=0
failures=0

pass() { echo "ok      $1"; passes=$((passes + 1)); }
fail() { echo "FAILED  $1"; sed 's/^/          /' "$WORK/log"; failures=$((failures + 1)); }
expect() { description=$1; shift; if "$@"; then pass "$description"; else fail "$description"; fi; }

# The same files as the site stage of deploy/web.Dockerfile.
start_case() {
  rm -rf "$WORK/html"
  cp -R site "$WORK/html"
  mkdir -p "$WORK/html/skills/artefact-intake"
  cp .llms/skills/artefact-intake/SKILL.md "$WORK/html/skills/artefact-intake/"
  cp scripts/artechive "$WORK/html/skills/artechive"
}
fill() { PUBLIC_URL=$1 FORGEJO_URL=$2 VOYAGR_REPO_NAME=$3 sh scripts/fill-instance.sh "$WORK/html" > "$WORK/log" 2>&1; }
contains() { grep -Fq -e "$2" "$WORK/html/$1"; }
no_examples_left() { ! grep -rnE 'artefacts\.example\.com|git\.example\.com|example-org' "$WORK/html" > "$WORK/log"; }
refuses() {
  start_case
  description="refuses $1"
  if fill "$2" "$3" "$4"; then fail "$description"; return; fi
  expect "$description" cmp -s site/llms.txt "$WORK/html/llms.txt"
}

start_case
expect "fills the site in" fill https://pages.test/ https://forge.test:3000 team/keep
expect "leaves no example address behind" no_examples_left
expect "names the instance in llms.txt" contains llms.txt 'https://pages.test/mcp'
expect "names the git host on /agents/" contains agents/index.html 'https://forge.test:3000'
expect "names the artefacts repo on /agents/" contains agents/index.html 'team/keep'
expect "names the instance in the skill" contains skills/artefact-intake/SKILL.md 'https://pages.test/theme.css'
expect "sets the CLI's default address" contains skills/artechive 'DEFAULT_URL=https://pages.test'
expect "leaves a CLI that parses" sh -n "$WORK/html/skills/artechive"
expect "keeps the CLI executable" test -x "$WORK/html/skills/artechive"
expect "leaves images alone" cmp -s site/favicon.ico "$WORK/html/favicon.ico"

refuses "a missing PUBLIC_URL" '' https://forge.test team/keep
refuses "a PUBLIC_URL that isn't http(s)" 'pages.test' https://forge.test team/keep
refuses "characters that could break a page" 'https://pages.test/"><script>' https://forge.test team/keep
refuses "a repo without an owner" https://pages.test https://forge.test keep

# The CLI from git has no address, and must not guess one: it sends a token.
ARTECHIVE_URL='' ARTECHIVE_TOKEN=t sh scripts/artechive list > "$WORK/log" 2>&1
expect "the CLI from git stops without ARTECHIVE_URL" grep -q 'set ARTECHIVE_URL' "$WORK/log"

echo "fill-instance tests: $passes passed, $failures failed"
[ "$failures" -eq 0 ]
