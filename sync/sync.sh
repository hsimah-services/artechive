#!/bin/sh
# artechive-sync: publish the artefacts repo (voyagr) for nginx.
#
# Every SYNC_INTERVAL seconds: fetch VOYAGR_REPO, and when its main branch has
# moved, check the new commit with validate.sh, build catalog.json, and swap it
# in atomically. A commit that fails validation is never published; the last
# good one keeps being served.
#
# Layout under $DATA (a volume nginx mounts read-only):
#   current -> releases/<id>     what nginx serves
#   releases/<id>/a/<slug>/...   artefacts
#   releases/<id>/catalog.json   gallery catalog
#   releases/<id>/retired/<slug> one empty file per retired slug (nginx answers 410)
#   releases/<id>/status.json    commit, publish time, count, and source_url: the
#                                web page of artefacts/, from repo_uri in the
#                                repo's artechive.json (null without one)
#   repo.git                     bare clone (git mode only)
#
# Environment:
#   VOYAGR_REPO     git URL (ssh://...) or a local folder laid out like the repo
#                   (artefacts/, optional retired.json and artechive.json), for local runs
#   VOYAGR_BRANCH   branch to publish (default main)
#   SYNC_INTERVAL   seconds between checks (default 300)
#   SYNC_ONCE       set to 1 to run one check and exit
#   SSH_KEY         deploy key (default /run/secrets/deploy_key)
#   SSH_KNOWN_HOSTS known_hosts holding the git host's key (default /run/secrets/known_hosts)
#   ALLOW_EMPTY     set to 1 to publish a commit with no artefacts over one that has some

set -eu
# A failed `git archive` or `tar` in a pipe must fail the step, not look like success.
set -o pipefail

: "${VOYAGR_REPO:?set VOYAGR_REPO}"
BRANCH=${VOYAGR_BRANCH:-main}
INTERVAL=${SYNC_INTERVAL:-300}
DATA=${SYNC_DATA:-/srv/voyagr}
SCRIPTS=${SYNC_SCRIPTS:-/opt/artechive/scripts}
SSH_KEY=${SSH_KEY:-/run/secrets/deploy_key}
SSH_KNOWN_HOSTS=${SSH_KNOWN_HOSTS:-/run/secrets/known_hosts}
KEEP=3

export HOME="${TMPDIR:-/tmp}"
export GIT_SSH_COMMAND="ssh -i $SSH_KEY -o IdentitiesOnly=yes -o UserKnownHostsFile=$SSH_KNOWN_HOSTS -o StrictHostKeyChecking=yes -o BatchMode=yes"

log() { printf '%s artechive-sync: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

mkdir -p "$DATA/releases"

# Prints the id of the newest source version and leaves its tree in $1.
# Every step checks for failure itself: sync_once runs in an `||` list, where
# `set -e` does not apply.
fetch_into() {
  out=$1
  if [ -d "$VOYAGR_REPO" ]; then
    # Local folder: the id is a hash of its contents.
    id=$(cd "$VOYAGR_REPO" && find . -type f ! -path './.git/*' -exec sha1sum {} + | sort -k2 | sha1sum | cut -c1-12)
    mkdir -p "$out" || return 1
    (cd "$VOYAGR_REPO" && tar -cf - --exclude=./.git .) | tar -xf - -C "$out" || return 1
  else
    repo="$DATA/repo.git"
    [ -d "$repo" ] || git init -q --bare "$repo" || return 1
    git -C "$repo" fetch -q --prune "$VOYAGR_REPO" "+refs/heads/$BRANCH:refs/heads/$BRANCH" >&2 || return 1
    id=$(git -C "$repo" rev-parse --short=12 "refs/heads/$BRANCH") || return 1
    mkdir -p "$out" || return 1
    git -C "$repo" archive "refs/heads/$BRANCH" | tar -xf - -C "$out" || return 1
  fi
  echo "$id"
}

# Prints the web page of the repo's artefacts/ folder, which the library button
# links to, or nothing. $1 is the repo's artechive.json. It only feeds a link,
# so a bad one is logged and never holds back a publish.
source_url() {
  [ -f "$1" ] || return 0
  if ! jq -er --arg branch "$BRANCH" '
      if type != "object" then error("not an object")
      elif .repo_uri == null then ""
      elif (.repo_uri | type == "string" and test("\\Ahttps?://[^\\s/?#@]+/[^\\s?#]+\\z")) then
        (.repo_uri | sub("/+$"; "") | sub("\\.git$"; ""))
        + (if (.repo_uri | test("\\Ahttps?://(www\\.)?github\\.com/"; "i")) then "/tree/" else "/src/branch/" end)
        + ($branch | split("/") | map(@uri) | join("/")) + "/artefacts"
      else error("bad repo_uri") end' "$1" 2>/dev/null; then
    log "ignoring artechive.json: it must be a JSON object, and repo_uri an http(s) URL of the repo without a username or password" >&2
  fi
}

sync_once() {
  work="$DATA/.work"
  rm -rf "$work"
  if ! id=$(fetch_into "$work/src") || [ -z "$id" ]; then
    log "could not fetch $VOYAGR_REPO; still serving what was there"
    rm -rf "$work"
    return 1
  fi

  current=$(cat "$DATA/current/status.json" 2>/dev/null | jq -r '.id // empty' || true)
  if [ "$id" = "$current" ]; then rm -rf "$work"; return 0; fi
  if [ "$id" = "$(cat "$DATA/failed.id" 2>/dev/null || true)" ]; then rm -rf "$work"; return 0; fi

  src="$work/src"
  [ -d "$src/artefacts" ] || mkdir -p "$src/artefacts"
  retired_args=
  [ -f "$src/retired.json" ] && retired_args="-r $src/retired.json"

  # shellcheck disable=SC2086
  if ! report=$(sh "$SCRIPTS/validate.sh" -d "$src/artefacts" $retired_args 2>&1); then
    log "commit $id failed validation; still serving ${current:-nothing}"
    printf '%s\n' "$report"
    echo "$id" > "$DATA/failed.id"
    rm -rf "$work"
    return 1
  fi

  # An empty tree replacing a populated one is far more likely a broken fetch
  # than a real "delete everything".
  count=$(find "$src/artefacts" -mindepth 1 -maxdepth 1 -type d | wc -l)
  current_count=$(jq -r '.artefacts // 0' "$DATA/current/status.json" 2>/dev/null || echo 0)
  if [ "$count" -eq 0 ] && [ "${current_count:-0}" -gt 0 ] && [ "${ALLOW_EMPTY:-}" != 1 ]; then
    log "commit $id has no artefacts but $current_count are live; not publishing (set ALLOW_EMPTY=1 to allow)"
    echo "$id" > "$DATA/failed.id"
    rm -rf "$work"
    return 1
  fi

  new="$DATA/releases/$id"
  rm -rf "$new"
  mkdir -p "$new/retired" && mv "$src/artefacts" "$new/a" \
    && sh "$SCRIPTS/catalog.sh" "$new/a" > "$new/catalog.json" \
    || { log "could not build release $id"; rm -rf "$new" "$work"; return 1; }
  if [ -f "$src/retired.json" ]; then
    cp "$src/retired.json" "$new/retired.json"
    jq -r '.[].slug' "$src/retired.json" | while IFS= read -r slug; do : > "$new/retired/$slug"; done
  else
    echo '[]' > "$new/retired.json"
  fi
  source=$(source_url "$src/artechive.json")
  jq -n --arg id "$id" --arg source "$source" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --argjson count "$(jq length "$new/catalog.json")" \
    '{id: $id, published_at: $at, artefacts: $count, source_url: (if $source == "" then null else $source end)}' > "$new/status.json"
  chmod -R a+rX "$new"

  # Atomic swap: rename a fresh symlink over the old one.
  ln -sfn "releases/$id" "$DATA/current.next"
  mv -T "$DATA/current.next" "$DATA/current"
  rm -f "$DATA/failed.id"
  rm -rf "$work"
  log "published $id ($(jq length "$new/catalog.json") artefacts)"

  # Keep the newest $KEEP releases, never the one being served.
  ls -1t "$DATA/releases" | tail -n +$((KEEP + 1)) | while IFS= read -r old; do
    [ "$old" = "$id" ] || rm -rf "${DATA:?}/releases/$old"
  done
}

# PID 1 gets no default signal handlers: stop promptly on docker stop.
trap 'log "stopping"; exit 0' TERM INT

log "watching $VOYAGR_REPO ($BRANCH) every ${INTERVAL}s"
while :; do
  sync_once || true
  [ "${SYNC_ONCE:-}" = 1 ] && break
  sleep "$INTERVAL" & wait $!
done
