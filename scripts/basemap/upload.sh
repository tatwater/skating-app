#!/usr/bin/env bash
# Upload a self-built `.pmtiles` basemap to Convex file storage and print the serving URL to
# wire into VITE_PMTILES_URL. Thin glue over the Convex CLI + curl — see this dir's README.
#
#   scripts/basemap/upload.sh <file.pmtiles> [--prod]
#
# Dev-first (same rule as the ETL loader): targets the dev deployment unless --prod is passed,
# so the normal command can't touch production by accident. Before its first call it asks the
# deployment it reaches what it is and who (`confirm-target`, run-log): without --prod that must
# answer dev, with it production, and a deployment that states no DEPLOYMENT_TIER is refused. Every
# call after goes through run-log's `call`, which proves the deployment again and is held to the
# tier and name the first proof gave (`RUN_TARGET_TIER`, `RUN_TARGET_NAME`, set for this script
# alone), so the URL is minted and resolved on the deployment the file was meant for (D473).
set -euo pipefail

FILE=""
PROD=""
for arg in "$@"; do
  case "$arg" in
    --prod) PROD="--prod" ;;
    -*) echo "unknown flag: $arg" >&2; exit 1 ;;
    *) FILE="$arg" ;;
  esac
done

if [[ -z "$FILE" ]]; then
  echo "usage: scripts/basemap/upload.sh <file.pmtiles> [--prod]" >&2
  exit 1
fi
if [[ ! -f "$FILE" ]]; then
  echo "no such file: $FILE" >&2
  exit 1
fi

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

# The target, proven before anything is minted; the refusal (on stderr) says what is wrong. It
# answers the tier and the name (`-` for none given) on one line.
CONFIRMED="$(cd "$REPO_ROOT" && pnpm --silent --filter @skating/run-log confirm-target ${PROD:+$PROD})" || {
  echo "[basemap] refused: nothing was uploaded" >&2
  exit 1
}
# Only `dev <name>`, `dev -` (a dev that gave no name: a local or older backend, held to its tier
# alone) or `production <name>` is an answer (`confirm-target`'s `CONFIRMED_ANSWER`). Empty output, a
# tier alone or anything else is refused before anything is exported: a launcher can exit 0 with
# nothing printed (an interrupt), and an empty tier would turn the campaign's hold off.
CONFIRMED_ANSWER='^(dev ([a-z]+(-[a-z]+)*-[0-9]+|-)|production [a-z]+(-[a-z]+)*-[0-9]+)$'
if [[ ! "$CONFIRMED" =~ $CONFIRMED_ANSWER ]]; then
  echo "[basemap] refused: confirm-target answered no tier and name to hold the upload to; nothing was uploaded" >&2
  exit 1
fi
RUN_TARGET_TIER="${CONFIRMED%% *}"
RUN_TARGET_NAME="${CONFIRMED#* }"
[[ "$RUN_TARGET_NAME" == "-" ]] && RUN_TARGET_NAME=""
export RUN_TARGET_TIER RUN_TARGET_NAME
TARGET="$RUN_TARGET_TIER${RUN_TARGET_NAME:+ ($RUN_TARGET_NAME)}"

# Each call through run-log, proven again and held to the deployment proven above; its result is
# printed as JSON.
run_convex() {
  (cd "$REPO_ROOT" && pnpm --silent --filter @skating/run-log call ${PROD:+$PROD} "$@")
}

echo "[basemap] target: $TARGET · file: $FILE ($(du -h "$FILE" | cut -f1))"

echo "[basemap] minting upload URL…"
UPLOAD_URL="$(run_convex basemap:generateUploadUrl | tr -d '"')" || {
  echo "[basemap] no upload URL (said above): nothing was uploaded" >&2
  exit 1
}
if [[ -z "$UPLOAD_URL" ]]; then echo "[basemap] failed to get upload URL" >&2; exit 1; fi

echo "[basemap] uploading (this can take a minute for a ~280 MB file)…"
RESP="$(curl -s -X POST -H 'Content-Type: application/octet-stream' --data-binary @"$FILE" "$UPLOAD_URL")"
STORAGE_ID="$(printf '%s' "$RESP" | sed -n 's/.*"storageId":"\([^"]*\)".*/\1/p')"
if [[ -z "$STORAGE_ID" ]]; then echo "[basemap] upload failed: $RESP" >&2; exit 1; fi
echo "[basemap] stored: $STORAGE_ID"

SERVING_URL="$(run_convex basemap:getServingUrl "{\"storageId\":\"$STORAGE_ID\"}" | tr -d '"')" || SERVING_URL=""
# getServingUrl returns null if the id can't be resolved; never print VITE_PMTILES_URL=null.
if [[ -z "$SERVING_URL" || "$SERVING_URL" == "null" ]]; then
  echo "[basemap] failed to resolve serving URL for: $STORAGE_ID" >&2
  exit 1
fi
echo ""
echo "[basemap] done. Set this ($TARGET) in VITE_PMTILES_URL:"
echo ""
echo "  VITE_PMTILES_URL=$SERVING_URL"
echo ""
