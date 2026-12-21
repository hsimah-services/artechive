#!/bin/sh
# Check artefacts against the rules in docs/artefact-rules.md.
#
#   sh scripts/validate.sh -d examples                     # every artefact in a folder
#   sh scripts/validate.sh -d ../voyagr/artefacts fiddle   # named artefacts only
#   sh scripts/validate.sh -d DIR -r retired.json          # also check retired slugs
#
# -d DIR   folder holding one sub-folder per artefact (default: ./artefacts)
# -r FILE  retired.json: slugs that were deleted and may never be reused
#          (default: DIR/../retired.json when it exists)
#
# Errors fail the run (exit 1). Warnings are printed but do not fail.
# Needs: POSIX sh, find, grep, du, jq.

set -u

ROOT=artefacts
RETIRED=
MAX_KB=1024
errors=0
warnings=0

while getopts 'd:r:' opt; do
  case $opt in
    d) ROOT=$OPTARG ;;
    r) RETIRED=$OPTARG ;;
    *) echo "usage: validate.sh [-d DIR] [-r retired.json] [slug ...]" >&2; exit 2 ;;
  esac
done
shift $((OPTIND - 1))
ROOT=${ROOT%/}
[ -n "$RETIRED" ] || { [ -f "$ROOT/../retired.json" ] && RETIRED="$ROOT/../retired.json"; }

err()  { printf 'ERROR  %s: %s\n' "$1" "$2"; errors=$((errors + 1)); }
warn() { printf 'warn   %s: %s\n' "$1" "$2"; warnings=$((warnings + 1)); }

command -v jq >/dev/null 2>&1 || { echo "validate.sh needs jq" >&2; exit 2; }
[ -d "$ROOT" ] || { echo "no $ROOT/ directory" >&2; exit 2; }

SLUG_RE='^[a-z0-9]+(-[a-z0-9]+)*$'

# retired.json: [{slug, deleted, by, reason}]. Retired slugs can never come back.
retired_slugs=
if [ -n "$RETIRED" ]; then
  if ! jq -e --arg re "$SLUG_RE" '
      type == "array" and all(.[];
        type == "object"
        and (.slug | type == "string" and test($re))
        and (.deleted | type == "string" and test("^[0-9]{4}-[0-9]{2}-[0-9]{2}$"))
        and (.by | type == "string" and length > 0)
        and (.reason | type == "string" and length > 0))' "$RETIRED" >/dev/null 2>&1; then
    err "retired.json" "must be an array of {slug, deleted (YYYY-MM-DD), by, reason}"
  else
    retired_slugs=$(jq -r '.[].slug' "$RETIRED")
  fi
fi

# Stray files directly under the artefacts folder (hidden files such as .gitkeep are fine).
for f in "$ROOT"/*; do
  [ -e "$f" ] || [ -L "$f" ] || continue
  if [ -L "$f" ] || [ ! -d "$f" ]; then err "$f" "only artefact folders belong in $ROOT/"; fi
done

if [ $# -gt 0 ]; then
  slugs="$*"
else
  slugs=$(find "$ROOT" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -exec basename {} \; | sort)
fi

# Patterns that load something from another host. Plain <a href="https://..."> links are allowed.
EXTERNAL='<(script|link|img|iframe|source|video|audio|embed|object)[^>]*(src|href|srcset)=["'"'"']?(https?:)?//|url\(["'"'"']?(https?:)?//|@import[[:space:]]+(url\()?["'"'"']?(https?:)?//|(fetch|EventSource|WebSocket|importScripts)[[:space:]]*\([[:space:]]*["'"'"'`](https?|wss?):|from[[:space:]]+["'"'"'](https?:)?//|import\([[:space:]]*["'"'"'](https?:)?//'
# Root-absolute paths escape the artefact folder (href="/" on its own, back to the gallery, is fine).
ABSOLUTE='(src|href|action)=["'"'"']?/[^/"'"'"' >]|url\(["'"'"']?/[^/]'
SECRETS='sk-ant-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9]{32,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----'

for slug in $slugs; do
  dir="$ROOT/$slug"
  if [ ! -d "$dir" ]; then err "$slug" "no such folder $dir"; continue; fi

  printf '%s\n' "$slug" | grep -Eq "$SLUG_RE" \
    || err "$slug" "slug must be lowercase kebab-case (a-z, 0-9, single hyphens)"

  if [ -n "$retired_slugs" ] && printf '%s\n' "$retired_slugs" | grep -qx "$slug"; then
    err "$slug" "this slug was retired (see retired.json) and can't be reused"
  fi

  # Entry file: exactly one of index.html (page), index.md (document), workflow.json (n8n).
  entries=0
  for e in index.html index.md workflow.json; do [ ! -f "$dir/$e" ] || entries=$((entries + 1)); done
  if [ "$entries" -gt 1 ]; then
    err "$slug" "has more than one of index.html, index.md and workflow.json; keep one entry file"
  elif [ "$entries" -eq 0 ]; then
    err "$slug" "needs an index.html, index.md or workflow.json"
  fi

  # n8n workflows are archived, never imported automatically: they must be
  # inactive, carry no pinned execution data, and reference credentials by name.
  wf="$dir/workflow.json"
  if [ -f "$wf" ]; then
    if ! jq -e 'type == "object"' "$wf" >/dev/null 2>&1; then
      err "$slug" "workflow.json is not a JSON object"
    else
      problems=$(jq -r '
        [ (if (.nodes | type) == "array" and (.nodes | length) > 0 then empty else "workflow.json needs a non-empty nodes array" end),
          (if (.connections | type) == "object" then empty else "workflow.json needs a connections object" end),
          (.nodes // [] | if type == "array" then .[] else empty end
            | select((.name | type) != "string" or (.type | type) != "string")
            | "every node needs a name and a type"),
          (if .active == true then "the workflow must be exported inactive (\"active\": false)" else empty end),
          (if (.pinData // {}) == {} then empty else "remove pinData: pinned executions can hold real data" end),
          (.nodes // [] | if type == "array" then .[] else empty end
            | select(has("credentials")) as $n
            | $n.credentials | to_entries[]
            | select((.value | type) != "object" or ((.value | keys) - ["id","name"] | length) > 0 or ((.value.name | type) != "string"))
            | "node \"\($n.name)\": credential \(.key) must be a reference ({id, name}) only")
        ] | unique | .[]' "$wf")
      if [ -n "$problems" ]; then
        printf '%s\n' "$problems" | while IFS= read -r p; do printf 'ERROR  %s: %s\n' "$slug" "$p"; done
        errors=$((errors + $(printf '%s\n' "$problems" | wc -l)))
      fi
    fi
  fi

  # Metadata.
  meta="$dir/artefact.json"
  if [ ! -f "$meta" ]; then
    err "$slug" "missing artefact.json"
  elif ! jq -e 'type == "object"' "$meta" >/dev/null 2>&1; then
    err "$slug" "artefact.json is not a JSON object"
  else
    problems=$(jq -r '
      def str: type == "string" and length > 0;
      [ (if (.title | str) then empty else "title must be a non-empty string" end),
        (if (.description | str) then empty else "description must be a non-empty string" end),
        (if (.created | type == "string" and test("^[0-9]{4}-[0-9]{2}-[0-9]{2}$")) then empty
         else "created must be a YYYY-MM-DD date" end),
        (if has("tags") and ((.tags | type) != "array" or any(.tags[]; (type != "string") or (test("^[a-z0-9]+(-[a-z0-9]+)*$") | not))) then
         "tags must be an array of lowercase kebab-case strings" else empty end),
        (if has("made_with") and ((.made_with | str) | not) then "made_with must be a non-empty string" else empty end),
        (if has("prompt") and ((.prompt | str) | not) then "prompt must be a non-empty string" else empty end),
        (if has("submitted_by") and ((.submitted_by | str) | not) then "submitted_by must be a non-empty string" else empty end),
        (if has("hide_library_button") and (.hide_library_button | type) != "boolean" then "hide_library_button must be true or false" else empty end),
        (keys - ["title","description","created","tags","made_with","prompt","hide_library_button","submitted_by"] | .[] | "unknown key \"\(.)\" in artefact.json")
      ] | .[]' "$meta")
    if [ -n "$problems" ]; then
      printf '%s\n' "$problems" | while IFS= read -r p; do printf 'ERROR  %s: %s\n' "$slug" "$p"; done
      errors=$((errors + $(printf '%s\n' "$problems" | wc -l)))
    fi
  fi

  # Symlinks could point outside the folder once served.
  links=$(find "$dir" -type l)
  [ -z "$links" ] || err "$slug" "symlinks are not allowed: $(echo $links)"

  # Build-tool leftovers.
  for junk in node_modules package.json package-lock.json .env; do
    [ ! -e "$dir/$junk" ] || err "$slug" "$junk does not belong in an artefact (no build step, no secrets)"
  done

  # Content checks on text files. Third-party code in vendor/ is skipped for the
  # external-host check (libraries often mention URLs in strings); CSP still applies.
  texts=$(find "$dir" -type f \( -name '*.html' -o -name '*.htm' -o -name '*.css' -o -name '*.js' -o -name '*.mjs' -o -name '*.md' -o -name '*.svg' -o -name '*.json' \))
  if [ -n "$texts" ]; then
    # shellcheck disable=SC2086
    # workflow.json runs inside n8n, not the browser: lint checks its hosts instead.
    hits=$(grep -EinH "$EXTERNAL" $texts 2>/dev/null | grep -v -e "^$dir/vendor/" -e "^$dir/workflow.json:" | cut -c1-160)
    [ -z "$hits" ] || err "$slug" "loads from another host (vendor it into the folder instead):
$hits"
    # shellcheck disable=SC2086
    hits=$(grep -EinH "$ABSOLUTE" $texts 2>/dev/null | grep -v "^$dir/workflow.json:" | cut -c1-160)
    [ -z "$hits" ] || err "$slug" "uses root-absolute paths (make them relative):
$hits"
    # shellcheck disable=SC2086
    hits=$(grep -EnH "$SECRETS" $texts 2>/dev/null | cut -c1-120)
    [ -z "$hits" ] || err "$slug" "looks like it contains a secret:
$hits"
  fi

  kb=$(du -sk "$dir" | cut -f1)
  [ "$kb" -le "$MAX_KB" ] || warn "$slug" "is ${kb} KB (guideline is under ${MAX_KB} KB)"
done

echo "validate: $errors error(s), $warnings warning(s)"
[ "$errors" -eq 0 ]
