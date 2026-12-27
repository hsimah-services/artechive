#!/bin/sh
# Check the extensions listed in artechive.json and copy them into a web root.
# The rules are in docs/extensions.md. deploy/web.Dockerfile runs this.
#
#   sh scripts/install-extensions.sh -c artechive.json -s site -o OUTPUT_DIRECTORY
#
# -c FILE  the installer's choice of extensions; paths in it are relative to it
# -s DIR   Artechive's own site: an extension can't mount over anything in it
# -o DIR   gets <mount>/ per extension and extensions.json; must be new or empty
#
# Reports every problem it finds. If there are any, nothing is written (exit 1).
# Needs: POSIX sh, find, jq.

set -u

CONFIG=artechive.json
SITE=site
OUTPUT=
RESERVED_MOUNTS='/a /api /mcp /preview /skills /healthz'
errors=0

usage() { echo "usage: install-extensions.sh [-c artechive.json] [-s site] -o OUTPUT_DIRECTORY" >&2; exit 2; }

while getopts 'c:s:o:' opt; do
  case $opt in
    c) CONFIG=$OPTARG ;;
    s) SITE=$OPTARG ;;
    o) OUTPUT=$OPTARG ;;
    *) usage ;;
  esac
done
shift $((OPTIND - 1))
[ $# -eq 0 ] && [ -n "$OUTPUT" ] || usage

command -v jq >/dev/null 2>&1 || { echo "install-extensions.sh needs jq" >&2; exit 2; }
[ -d "$SITE" ] || { echo "no $SITE/ directory" >&2; exit 2; }
if [ -e "$OUTPUT" ] && { [ ! -d "$OUTPUT" ] || [ -n "$(ls -A "$OUTPUT")" ]; }; then
  echo "$OUTPUT must be a new or empty directory" >&2; exit 2
fi

err() { printf 'ERROR  %s: %s\n' "$1" "$2"; errors=$((errors + 1)); }

report_each_line() {
  [ -n "$2" ] || return 0
  while IFS= read -r problem; do err "$1" "$problem"; done <<LINES
$2
LINES
}

finish_if_errors() {
  [ "$errors" -eq 0 ] || { echo "install-extensions: $errors error(s), nothing installed"; exit 1; }
}

is_one_json_object() { jq -es 'length == 1 and (.[0] | type) == "object"' "$1" >/dev/null 2>&1; }

list_contains() { printf '%s\n' "$1" | grep -Fqx -e "$2"; }

# \A and \z, because jq's ^ and $ also match around a newline inside the string.
JQ_RULES='
  def text: type == "string" and test("\\S");
  def mount: type == "string" and test("\\A/[a-z0-9]+(-[a-z0-9]+)*\\z");
  def unknown_fields($known; $where): (keys - $known)[] | "unknown field \(tojson) in \($where)";
'
MOUNT_RULE='must be one path segment: / plus lowercase kebab-case, such as /my-extension'

if [ ! -f "$CONFIG" ]; then
  err "$CONFIG" "no such file"
elif ! is_one_json_object "$CONFIG"; then
  err "$CONFIG" "is not a JSON object"
else
  report_each_line "$CONFIG" "$(jq -r --arg mount_rule "$MOUNT_RULE" "$JQ_RULES"'
    unknown_fields(["extensions"]; "artechive.json"),
    if (.extensions | type) != "array" then "extensions must be an array (use [] for none)"
    else .extensions | to_entries[] | "extensions[\(.key)]" as $where | .value
      | if type != "object" then "\($where) must be an object with a path"
        else
          unknown_fields(["path", "mount"]; $where),
          (if (.path | text | not) then "\($where).path must be a non-empty string"
           elif (.path | startswith("/")) then "\($where).path must be relative to artechive.json"
           else empty end),
          (if has("mount") and (.mount | mount | not) then "\($where).mount \($mount_rule)" else empty end)
        end
    end' "$CONFIG")"
fi
finish_if_errors

config_directory=$(dirname "$CONFIG")
extension_count=$(jq '.extensions | length' "$CONFIG")
seen_names=
seen_mounts=

extension_path()  { jq -r --argjson i "$1" '.extensions[$i].path | sub("/+$"; "")' "$CONFIG"; }
extension_mount() {
  jq -r --argjson i "$1" --slurpfile manifest "$2" '.extensions[$i].mount // $manifest[0].defaultMount' "$CONFIG"
}

index=0
while [ "$index" -lt "$extension_count" ]; do
  path=$(extension_path "$index")
  directory="$config_directory/$path"
  manifest="$directory/extension.json"
  current=$index
  index=$((index + 1))

  if [ ! -d "$directory" ]; then err "$path" "no such folder (looked in $directory)"; continue; fi

  symlinks=$(find "$directory" -type l)
  if [ -n "$symlinks" ]; then
    # shellcheck disable=SC2086
    err "$path" "symlinks are not allowed: $(echo $symlinks)"
  fi
  [ -f "$directory/index.html" ] || err "$path" "needs an index.html"

  if [ ! -f "$manifest" ]; then err "$path" "missing extension.json"; continue; fi
  if ! is_one_json_object "$manifest"; then err "$path" "extension.json is not a JSON object"; continue; fi

  manifest_problems=$(jq -r --arg mount_rule "$MOUNT_RULE" "$JQ_RULES"'
    unknown_fields(["manifestVersion", "name", "version", "title", "description", "defaultMount", "source"]; "extension.json"),
    (if .manifestVersion == 1 then empty else "manifestVersion must be the number 1" end),
    (if (.name | type == "string" and test("\\A[a-z0-9]+(-[a-z0-9]+)*\\z")) then empty else "name must be lowercase kebab-case" end),
    (if (.version | type == "string" and test("\\A[0-9]+\\.[0-9]+\\.[0-9]+\\z")) then empty else "version must be MAJOR.MINOR.PATCH" end),
    (if (.title | text) then empty else "title must be a non-empty string" end),
    (if (.description | text) then empty else "description must be a non-empty string" end),
    (if (.defaultMount | mount) then empty else "defaultMount \($mount_rule)" end),
    (if has("source") | not then empty
     elif (.source | type) != "object" then "source must be an object with repository and commit"
     else .source
       | unknown_fields(["repository", "commit"]; "source"),
         (("repository", "commit") as $field | if (.[$field] | text) then empty else "source.\($field) must be a non-empty string" end)
     end)' "$manifest")
  if [ -n "$manifest_problems" ]; then report_each_line "$path" "$manifest_problems"; continue; fi

  name=$(jq -r '.name' "$manifest")
  if list_contains "$seen_names" "$name"; then err "$path" "another installed extension is already named \"$name\""; fi
  seen_names="$seen_names
$name"

  mount=$(extension_mount "$current" "$manifest")
  if list_contains "$seen_mounts" "$mount"; then err "$path" "another installed extension is already mounted at $mount"; fi
  seen_mounts="$seen_mounts
$mount"

  case " $RESERVED_MOUNTS " in
    *" $mount "*) err "$path" "$mount is reserved by Artechive; choose another mount in artechive.json" ;;
    *) [ ! -e "$SITE$mount" ] || err "$path" "$mount is already part of Artechive's site; choose another mount in artechive.json" ;;
  esac
done
finish_if_errors

set -e
mkdir -p "$OUTPUT"
published='[]'
index=0
while [ "$index" -lt "$extension_count" ]; do
  directory="$config_directory/$(extension_path "$index")"
  mount=$(extension_mount "$index" "$directory/extension.json")
  cp -R "$directory" "$OUTPUT$mount"
  published=$(jq -n --argjson published "$published" --arg mount "$mount" --slurpfile manifest "$directory/extension.json" \
    '$published + [$manifest[0] | {name, version, title, description, mount: $mount}]')
  echo "installed $(jq -r '"\(.name) \(.version)"' "$directory/extension.json") at $mount/"
  index=$((index + 1))
done
printf '%s\n' "$published" > "$OUTPUT/extensions.json"
# nginx runs as another user, so a private umask at build time must not lock it out.
chmod -R a+rX "$OUTPUT"
echo "install-extensions: $extension_count extension(s)"
