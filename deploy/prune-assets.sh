#!/usr/bin/env bash
# Runs on the VPS after deploy.sh copied the new bundles into <dir>/dist/assets (without --delete) and the list of this
# release's asset files to <dir>/assets.new. Usage: prune-assets.sh <dir>
#
# Keeps the files of this release and of the previous one: a tab, or a browser without a service worker, that is one
# deploy behind still loads its chunks. Everything older goes. The lists hold paths relative to dist/assets, one per line.
#   assets.new      -> becomes assets.current
#   assets.current  -> becomes assets.previous (only when the release changed: deploying the same build twice keeps the
#                      real previous release)
set -euo pipefail
dir=${1:?usage: prune-assets.sh <dir>}
cd "$dir"
assets=dist/assets

# A missing or empty list would keep only the previous release and delete this one: refuse and touch nothing.
if [[ ! -s assets.new ]]; then
  echo "prune-assets: no asset list (assets.new) - nothing removed" >&2
  exit 1
fi
# Every listed file of this release must be there, else the copy did not finish: refuse and touch nothing.
while IFS= read -r f; do
  if [[ ! -f "$assets/$f" ]]; then
    echo "prune-assets: $assets/$f is listed but missing - nothing removed" >&2
    exit 1
  fi
done < assets.new

LC_ALL=C sort -u assets.new -o assets.new
[[ -f assets.current ]] && LC_ALL=C sort -u assets.current -o assets.current
if [[ -f assets.current ]] && ! cmp -s assets.new assets.current; then
  mv assets.current assets.previous
fi
mv assets.new assets.current
[[ -f assets.previous ]] || : > assets.previous

keep=$(mktemp)
have=$(mktemp)
trap 'rm -f "$keep" "$have"' EXIT
LC_ALL=C sort -u assets.current assets.previous > "$keep"
(cd "$assets" && find . -type f | sed 's|^\./||' | LC_ALL=C sort) > "$have"
removed=0
while IFS= read -r f; do
  rm -f -- "$assets/$f"
  removed=$((removed + 1))
done < <(LC_ALL=C comm -23 "$have" "$keep")
find "$assets" -mindepth 1 -type d -empty -delete
echo "prune-assets: kept $(wc -l < assets.current | tr -d ' ') current, $(wc -l < assets.previous | tr -d ' ') previous, removed $removed" >&2
