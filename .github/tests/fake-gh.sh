#!/usr/bin/env bash
# Stand-in for the gh CLI in the workflow tests. Answers from the JSON in $FAKE_GH_STATE
# and appends every call to $FAKE_GH_LOG.
set -euo pipefail
state=$FAKE_GH_STATE
printf '%s\n' "$*" >> "$FAKE_GH_LOG"

if [ "$1" = pr ] && [ "$2" = close ]; then
  exit 0
fi
[ "$1" = api ] || { echo "fake gh: unsupported: $*" >&2; exit 2; }
shift

path="" filter=""
while [ $# -gt 0 ]; do
  case "$1" in
    --paginate) shift ;;
    -H) shift 2 ;;
    --jq) filter=$2; shift 2 ;;
    *) path=$1; shift ;;
  esac
done

answer() { if [ -n "$filter" ]; then jq -r "$filter" <<<"$1"; else printf '%s\n' "$1"; fi; }

case "$path" in
  */pulls/*/files*) answer "$(jq '.files | map({filename: .})' "$state")" ;;
  */pulls/*) answer "$(jq '.pr' "$state")" ;;
  */contents/VERSION*)
    if jq -e 'has("version")' "$state" >/dev/null; then jq -j '.version' "$state"
    else echo 'gh: Not Found (HTTP 404)' >&2; exit 1; fi ;;
  */issues\?*) answer "$(jq '.issues // []' "$state")" ;;
  */issues/*) answer "$(jq '.issue' "$state")" ;;
  *) echo "fake gh: unknown path $path" >&2; exit 2 ;;
esac
