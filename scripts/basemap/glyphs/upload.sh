#!/usr/bin/env bash
# Upload a folder cut by cut.sh to `skating-basemap` under fonts/<yyyymmdd>/, with the `cf` CLI
# (signed in as someone who can write the bucket). It only adds: if anything already exists under
# that folder it uploads nothing, so a folder is never written over and a cached file is never a
# stale one. It changes no bucket setting. See ../README.md, "4. Lettering".
#
#   scripts/basemap/glyphs/upload.sh <the cut folder, named yyyymmdd>
set -euo pipefail

SRC="${1:-}"
SRC="${SRC%/}"
FOLDER="$(basename "$SRC")"
[[ -d "$SRC" && "$FOLDER" =~ ^[0-9]{8}$ ]] || { echo "usage: upload.sh <cut folder named yyyymmdd>" >&2; exit 1; }
command -v cf >/dev/null || { echo "the cf CLI isn't installed" >&2; exit 1; }
BUCKET="skating-basemap"
PREFIX="fonts/$FOLDER/"

# Listed into a variable first, so a listing that fails stops the script (set -e) rather than
# reading as an empty folder.
existing=$(cf r2 objects list --bucket-name "$BUCKET" --prefix "$PREFIX" --per-page 1 2>/dev/null)
[[ "$existing" == *"["* ]] || { echo "couldn't list $BUCKET/$PREFIX; nothing uploaded" >&2; exit 1; }
if [[ "$existing" == *'"key"'* ]]; then
  echo "$PREFIX already has objects in $BUCKET; nothing uploaded. Cut a new folder instead." >&2
  exit 1
fi

count=$(cd "$SRC" && find . -type f \( -name '*.pbf' -o -name '*.txt' \) | wc -l | tr -d ' ')
echo "[glyphs] uploading $count files to $BUCKET/$PREFIX"
# One `cf r2 objects put` per file, eight at a time. Keys keep their spaces as they are; the CLI
# encodes them. Glyph files go up as `application/x-protobuf`, the licenses as `text/plain`.
(cd "$SRC" && find . -type f \( -name '*.pbf' -o -name '*.txt' \) -print0) |
  BUCKET="$BUCKET" PREFIX="$PREFIX" SRC="$SRC" xargs -0 -n 1 -P 8 bash -c '
    rel="${1#./}"
    case "$rel" in *.pbf) type=application/x-protobuf ;; *) type=text/plain ;; esac
    cf r2 objects put "$PREFIX$rel" --bucket-name "$BUCKET" --file "$SRC/$rel" \
      --content-type "$type" --quiet >/dev/null || { echo "failed: $rel" >&2; exit 255; }
  ' _

listed=0
cursor=""
while :; do
  # The page's `result_info` (its cursor) comes on stderr, the objects on stdout.
  page=$(cf r2 objects list --bucket-name "$BUCKET" --prefix "$PREFIX" --per-page 1000 ${cursor:+--cursor "$cursor"} 2>&1)
  listed=$((listed + $(grep -c '"key"' <<<"$page" || true)))
  cursor=$(sed -n 's/.*"cursor":"\([^"]*\)".*"is_truncated":true.*/\1/p' <<<"$page" | head -1)
  [[ -n "$cursor" ]] || break
done
echo "[glyphs] $listed objects under $PREFIX (expected $count)"
[[ "$listed" == "$count" ]] || exit 1
echo "[glyphs] now: node scripts/basemap/glyphs/check.mjs"
