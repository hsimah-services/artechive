#!/bin/sh
# Tests scripts/install-extensions.sh: what it installs, and everything it refuses.
#
#   sh test/install-extensions.test.sh
#
# Checks the output folder, not an image, because the CI runner has no Docker.

set -u
cd "$(dirname "$0")/.." || exit 2

FIXTURE=test/fixtures/extensions/hello
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
passes=0
failures=0

pass() { echo "ok      $1"; passes=$((passes + 1)); }
fail() { echo "FAILED  $1"; sed 's/^/          /' "$WORK/log"; failures=$((failures + 1)); }
expect() { description=$1; shift; if "$@"; then pass "$description"; else fail "$description"; fi; }

# A fresh checkout with the fixture as extensions/hello, listed in artechive.json.
start_case() {
  rm -rf "$WORK/checkout" "$WORK/output"
  mkdir -p "$WORK/checkout/extensions"
  cp -R "$FIXTURE" "$WORK/checkout/extensions/hello"
  write_config '{"extensions": [{"path": "extensions/hello"}]}'
}
write_config() { printf '%s\n' "$1" > "$WORK/checkout/artechive.json"; }
edit_manifest() {
  jq "$2" "$FIXTURE/extension.json" > "$WORK/checkout/extensions/$1/extension.json"
}
add_second_extension() {
  cp -R "$FIXTURE" "$WORK/checkout/extensions/second"
  edit_manifest second "$1"
  write_config '{"extensions": [{"path": "extensions/hello"}, {"path": "extensions/second"}]}'
}
install() {
  sh scripts/install-extensions.sh -c "$WORK/checkout/artechive.json" -s site -o "$WORK/output" > "$WORK/log" 2>&1
}
installs() { description=$1; if install; then pass "$description"; else fail "$description"; fi; }
refuses() {
  description="refuses $1"
  install
  status=$?
  if [ "$status" -eq 1 ] && grep -Fq -e "$2" "$WORK/log" && [ ! -e "$WORK/output" ]; then
    pass "$description"
  else
    echo "exit $status; wanted exit 1, no output folder, and: $2" >> "$WORK/log"
    fail "$description"
  fi
}
published() { jq -e "$1" "$WORK/output/extensions.json" > /dev/null; }

# Installing
start_case
installs "installs at the manifest's defaultMount"
expect "copies every file" diff -r "$FIXTURE" "$WORK/output/hello"
expect "publishes only the public fields" published '. == [{
  name: "hello", version: "0.1.0", title: "Hello", mount: "/hello",
  description: "A tiny extension for testing Artechive'"\\u0027"'s installer."}]'

start_case
write_config '{"extensions": [{"path": "extensions/hello/", "mount": "/greetings"}]}'
installs "installs at the mount artechive.json chooses"
expect "the chosen mount has the page" test -f "$WORK/output/greetings/index.html"
expect "the default mount is not used" test ! -e "$WORK/output/hello"
expect "publishes the chosen mount" published '.[0].mount == "/greetings"'

start_case
add_second_extension '.name = "second" | .defaultMount = "/second" | .source = {repository: "https://example.com/second", commit: "abc"}'
installs "installs two extensions"
expect "publishes both in the order listed" published 'map(.name) == ["hello", "second"]'

start_case
edit_manifest hello '.defaultMount = "/agents"'
write_config '{"extensions": [{"path": "extensions/hello", "mount": "/hello"}]}'
installs "a chosen mount rescues a reserved defaultMount"

start_case
write_config '{"extensions": []}'
installs "accepts an empty list"
expect "publishes an empty list" published '. == []'
expect "installs nothing else" test "$(ls -A "$WORK/output")" = extensions.json

start_case
cp artechive.json "$WORK/checkout/artechive.json"
installs "accepts the committed artechive.json"

# artechive.json
start_case; rm "$WORK/checkout/artechive.json"
refuses "a missing artechive.json" "no such file"
start_case; write_config '{"extensions": ['
refuses "artechive.json that isn't JSON" "is not a JSON object"
start_case; write_config '[]'
refuses "artechive.json that isn't an object" "is not a JSON object"
start_case; write_config '{}'
refuses "artechive.json without extensions" "extensions must be an array"
start_case; write_config '{"extensions": [], "extention": []}'
refuses "an unknown field in artechive.json" 'unknown field "extention" in artechive.json'
start_case; write_config '{"extensions": [{"path": "extensions/hello", "mout": "/x"}]}'
refuses "an unknown field in an extension's entry" 'unknown field "mout" in extensions[0]'
start_case; write_config '{"extensions": ["extensions/hello"]}'
refuses "an entry that isn't an object" "extensions[0] must be an object"
start_case; write_config '{"extensions": [{"mount": "/hello"}]}'
refuses "an entry without a path" "extensions[0].path must be a non-empty string"
start_case; write_config '{"extensions": [{"path": "/srv/hello"}]}'
refuses "an absolute path" "extensions[0].path must be relative"
start_case; write_config '{"extensions": [{"path": "extensions/absent"}]}'
refuses "a path that doesn't exist" "extensions/absent: no such folder"
for bad_mount in '""' '"/"' '"hello"' '"/hello/"' '"/two/segments"' '"/Hello"' '"/../a"' '"/hello\n"' null 7; do
  start_case; write_config "{\"extensions\": [{\"path\": \"extensions/hello\", \"mount\": $bad_mount}]}"
  refuses "the mount $bad_mount" "extensions[0].mount must be one path segment"
done

# extension.json
start_case; rm "$WORK/checkout/extensions/hello/extension.json"
refuses "a missing extension.json" "missing extension.json"
start_case; echo 'nope' > "$WORK/checkout/extensions/hello/extension.json"
refuses "extension.json that isn't JSON" "extension.json is not a JSON object"
start_case; edit_manifest hello '.titel = "Hello"'
refuses "an unknown field in extension.json" 'unknown field "titel" in extension.json'
start_case; edit_manifest hello '.source = {repository: "r", commit: "c", branch: "b"}'
refuses "an unknown field in source" 'unknown field "branch" in source'
start_case; edit_manifest hello '.source = {repository: "r"}'
refuses "a source without a commit" "source.commit must be a non-empty string"
for field in manifestVersion name version title description defaultMount; do
  start_case; edit_manifest hello "del(.$field)"
  refuses "extension.json without $field" "$field must be"
done
start_case; edit_manifest hello '.manifestVersion = "1"'
refuses "manifestVersion as a string" "manifestVersion must be the number 1"
start_case; edit_manifest hello '.name = "Hello There"'
refuses "a name that isn't kebab-case" "name must be lowercase kebab-case"
start_case; edit_manifest hello '.version = "1.0"'
refuses "a version that isn't MAJOR.MINOR.PATCH" "version must be MAJOR.MINOR.PATCH"
start_case; edit_manifest hello '.title = " "'
refuses "a blank title" "title must be a non-empty string"
start_case; edit_manifest hello '.defaultMount = "/two/segments"'
refuses "a defaultMount of two segments" "defaultMount must be one path segment"

# The folder
start_case; rm "$WORK/checkout/extensions/hello/index.html"
refuses "a folder with no index.html" "needs an index.html"
start_case; ln -s /etc/hostname "$WORK/checkout/extensions/hello/link.txt"
refuses "a folder that contains a symlink" "symlinks are not allowed"
start_case
mv "$WORK/checkout/extensions/hello" "$WORK/checkout/elsewhere"
ln -s ../elsewhere "$WORK/checkout/extensions/hello"
refuses "a folder that is a symlink" "symlinks are not allowed"

# Clashes
start_case; add_second_extension '.defaultMount = "/second"'
refuses "two extensions with the same name" 'already named "hello"'
start_case; add_second_extension '.name = "second"'
refuses "two extensions with the same mount" "already mounted at /hello"

for reserved in a api mcp preview skills healthz; do
  start_case; edit_manifest hello ".defaultMount = \"/$reserved\""
  refuses "the reserved mount /$reserved" "/$reserved is reserved"
done
for site_folder in site/*/; do
  site_mount="/$(basename "$site_folder")"
  start_case; edit_manifest hello ".defaultMount = \"$site_mount\""
  refuses "$site_mount, which is in site/" "$site_mount is already part of Artechive's site"
done

# Reporting and safety
start_case
rm "$WORK/checkout/extensions/hello/index.html"
add_second_extension '.version = "1" | .title = ""'
refuses "several problems at once: the first" "needs an index.html"
expect "reports the problems in the second extension too" \
  test "$(grep -c '^ERROR' "$WORK/log")" -eq 3

start_case
mkdir "$WORK/output"; echo keep > "$WORK/output/existing"
install
expect "won't write into a folder that has files" test $? -eq 2
expect "leaves that folder alone" test "$(ls -A "$WORK/output")" = existing

echo "install-extensions tests: $passes passed, $failures failed"
[ "$failures" -eq 0 ]
