#!/bin/sh
# Fill this instance's addresses into the pages, skill and CLI Artechive serves.
# In git they name an example instance; deploy/web.Dockerfile runs this on a copy.
#
#   PUBLIC_URL=https://... FORGEJO_URL=https://... VOYAGR_REPO_NAME=owner/name \
#     sh scripts/fill-instance.sh DIR
#
# Needs: POSIX sh, find, grep, sed.

set -eu

[ $# -eq 1 ] && [ -d "$1" ] || { echo "usage: PUBLIC_URL=... FORGEJO_URL=... VOYAGR_REPO_NAME=... fill-instance.sh DIR" >&2; exit 2; }
directory=$1

die() { echo "fill-instance: $*" >&2; exit 1; }

# The accepted characters are safe in HTML, in shell and in the sed commands below.
require_url() {
  printf '%s\n' "$2" | grep -Eqx 'https?://[A-Za-z0-9.:-]+(/[A-Za-z0-9._~/-]*)?' || die "$1 must be an http(s) URL, not \"$2\""
}
public_url=${PUBLIC_URL:-}; public_url=${public_url%/}
forgejo_url=${FORGEJO_URL:-}; forgejo_url=${forgejo_url%/}
voyagr_repo=${VOYAGR_REPO_NAME:-}
require_url PUBLIC_URL "$public_url"
require_url FORGEJO_URL "$forgejo_url"
printf '%s\n' "$voyagr_repo" | grep -Eqx '[A-Za-z0-9._-]+/[A-Za-z0-9._-]+' || die "VOYAGR_REPO_NAME must be owner/name, not \"$voyagr_repo\""

EXAMPLES='https://artefacts\.example\.com|https://git\.example\.com|example-org/voyagr|^DEFAULT_URL=$'
filled=$(mktemp)
trap 'rm -f "$filled"' EXIT
find "$directory" -type f -exec grep -lIE "$EXAMPLES" {} + | while IFS= read -r file; do
  sed -e "s|https://artefacts\.example\.com|$public_url|g" \
      -e "s|https://git\.example\.com|$forgejo_url|g" \
      -e "s|example-org/voyagr|$voyagr_repo|g" \
      -e "s|^DEFAULT_URL=\$|DEFAULT_URL=$public_url|" "$file" > "$filled"
  # cat, not mv, so the file keeps its mode.
  cat "$filled" > "$file"
  echo "filled $file"
done
