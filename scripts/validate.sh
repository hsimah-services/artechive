#!/bin/sh
# Check artefacts against the rules in AGENTS.md.
#
#   sh scripts/validate.sh                 # every artefact
#   sh scripts/validate.sh mirror-teleprompter other-slug
#
# Errors fail the run (exit 1). Warnings are printed but do not fail.
# Needs: POSIX sh, find, grep, du, jq.

set -u
cd "$(dirname "$0")/.." || exit 2

ROOT=artefacts
MAX_KB=1024
errors=0
warnings=0

err()  { printf 'ERROR  %s: %s\n' "$1" "$2"; errors=$((errors + 1)); }
warn() { printf 'warn   %s: %s\n' "$1" "$2"; warnings=$((warnings + 1)); }

command -v jq >/dev/null 2>&1 || { echo "validate.sh needs jq" >&2; exit 2; }
[ -d "$ROOT" ] || { echo "no $ROOT/ directory" >&2; exit 2; }

# Stray files directly under artefacts/ (hidden files such as .gitkeep are fine).
for f in "$ROOT"/*; do
  [ -e "$f" ] || continue
  [ -d "$f" ] || err "$f" "only artefact folders belong in $ROOT/"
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

  printf '%s\n' "$slug" | grep -Eq '^[a-z0-9]+(-[a-z0-9]+)*$' \
    || err "$slug" "slug must be lowercase kebab-case (a-z, 0-9, single hyphens)"

  # Entry file: exactly one of index.html / index.md.
  if [ -f "$dir/index.html" ] && [ -f "$dir/index.md" ]; then
    err "$slug" "has both index.html and index.md; keep one entry file"
  elif [ ! -f "$dir/index.html" ] && [ ! -f "$dir/index.md" ]; then
    err "$slug" "needs an index.html or index.md"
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
        (keys - ["title","description","created","tags","made_with","prompt"] | .[] | "unknown key \"\(.)\" in artefact.json")
      ] | .[]' "$meta")
    if [ -n "$problems" ]; then
      printf '%s\n' "$problems" | while IFS= read -r p; do printf 'ERROR  %s: %s\n' "$slug" "$p"; done
      errors=$((errors + $(printf '%s\n' "$problems" | wc -l)))
    fi
  fi

  # Symlinks could point outside the folder once baked into the image.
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
    hits=$(grep -EinH "$EXTERNAL" $texts 2>/dev/null | grep -v "^$dir/vendor/" | cut -c1-160)
    [ -z "$hits" ] || err "$slug" "loads from another host (vendor it into the folder instead):
$hits"
    # shellcheck disable=SC2086
    hits=$(grep -EinH "$ABSOLUTE" $texts 2>/dev/null | cut -c1-160)
    [ -z "$hits" ] || err "$slug" "uses root-absolute paths (make them relative):
$hits"
    # shellcheck disable=SC2086
    hits=$(grep -EnH "$SECRETS" $texts 2>/dev/null | cut -c1-120)
    [ -z "$hits" ] || err "$slug" "looks like it contains a secret:
$hits"
  fi

  kb=$(du -sk "$dir" | cut -f1)
  [ "$kb" -le "$MAX_KB" ] || warn "$slug" "is ${kb} KB (guideline is under ${MAX_KB} KB; say why in the PR)"
done

echo "validate: $errors error(s), $warnings warning(s)"
[ "$errors" -eq 0 ]
