#!/usr/bin/env bash
# Builds apps/web for production and serves it on http://localhost:4310 against dev.
#
#   scripts/ux-lab/serve.sh            build if the web app changed since the last build, then serve
#   scripts/ux-lab/serve.sh --rebuild  build again whatever changed
#
# Env comes from dev's web env file, loaded into this shell and never printed or copied: UXLAB_WEB_ENV
# names it the first time, and its path is remembered after that (web-env.sh).
set -euo pipefail

PORT=4310
TILES_PORT=4311
LAB="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$LAB/../.." && pwd)"
WEB="$REPO/apps/web"
STAMP="$LAB/.runs/serve/build-stamp"

# shellcheck source=web-env.sh
source "$LAB/web-env.sh"
load_web_env || { echo "ux-lab: $NO_WEB_ENV" >&2; exit 1; }

# Dev only: a test-mode Clerk key, and the dev Convex deployment CLAUDE.md's runbook names.
[[ "${CLERK_SECRET_KEY:-}" == sk_test_* ]] || { echo "ux-lab: the Clerk key is not a development key; stopping" >&2; exit 1; }
[[ "${VITE_CONVEX_URL:-}" == https://agile-bee-397.* ]] || { echo "ux-lab: the Convex URL is not dev's; stopping" >&2; exit 1; }
# It is dev's: `lab` uses the same file from here on.
mkdir -p "$(dirname "$WEB_ENV_NOTE")"
printf '%s\n' "$ENV_FILE" >"$WEB_ENV_NOTE"

# Test sessions report nowhere: a blank DSN and key leave Sentry and PostHog off in the browser and on
# the server. VERCEL_ENV would send Nitro's output to .vercel/output, and an auth token would upload maps.
export VITE_SENTRY_DSN='' VITE_POSTHOG_KEY='' VITE_CLERK_TELEMETRY_DISABLED=1 CLERK_TELEMETRY_DISABLED=1
unset VERCEL VERCEL_ENV SENTRY_AUTH_TOKEN SENTRY_ORG SENTRY_PROJECT NITRO_PRESET
# The map buckets answer only the origins their CORS policy lists, and this port isn't one, so the build
# asks tiles.mjs (same process, next port) for its map files, which passes them through.
TILE_HOSTS=''
for name in VITE_PMTILES_URL VITE_WORLD_PMTILES_URL VITE_BATHYMETRY_PMTILES_URL VITE_IMAGERY_ARCHIVE_URL VITE_NAIP_PMTILES_URL; do
  url="${!name:-}"
  [[ "$url" == https://* ]] || continue
  rest="${url#https://}"
  host="${rest%%/*}"
  [[ " $TILE_HOSTS " == *" $host "* ]] || TILE_HOSTS="$TILE_HOSTS $host"
  export "$name=http://localhost:$TILES_PORT/$rest"
done
# The file's other keys are for things the lab has no use for: only the app's own settings stay.
for name in $(grep -oE '^[A-Z_][A-Z0-9_]*=' "$ENV_FILE" | tr -d '='); do
  case "$name" in VITE_* | CLERK_*) ;; *) unset "$name" ;; esac
done

for port in "$PORT" "$TILES_PORT"; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "ux-lab: port $port is already in use (is the lab already being served?)" >&2
    exit 1
  fi
done

# What the build is made from: the commit, any uncommitted change to the app or its packages, and the
# public settings baked in (hashed, so nothing of them is written down).
fingerprint() {
  cd "$REPO"
  {
    git rev-parse HEAD
    git diff HEAD -- apps/web packages PRIVACY.md pnpm-lock.yaml
    git ls-files -z --others --exclude-standard -- apps/web packages \
      | while IFS= read -r -d '' file; do shasum -a 256 "$file"; done
    env | grep '^VITE_' | sort
    cat "$LAB/serve.sh"
  } | shasum -a 256 | cut -d' ' -f1
}
WANT="$(fingerprint)"

if [[ "${1:-}" == --rebuild || ! -f "$WEB/.output/server/index.mjs" || "$(cat "$STAMP" 2>/dev/null)" != "$WANT" ]]; then
  echo "ux-lab: building apps/web (a minute or so)"
  rm -f "$STAMP"
  rm -rf "$WEB/.output"
  mkdir -p "$(dirname "$STAMP")"
  # The server reads its Clerk keys when it runs; the build is not handed the secret one.
  (cd "$WEB" && env -u CLERK_SECRET_KEY NODE_ENV=production pnpm exec vite build) \
    >"$LAB/.runs/serve/build.log" 2>&1 \
    || { echo "ux-lab: the build failed; see scripts/ux-lab/.runs/serve/build.log" >&2; exit 1; }
  [[ -f "$WEB/.output/server/index.mjs" ]] \
    || { echo "ux-lab: the build wrote no .output/server/index.mjs" >&2; exit 1; }
  # The label fonts' address is a constant in the app, not a setting, and its bucket has the same CORS
  # policy. It is changed in the built files only, to one of the same length: Nitro recorded each
  # file's size when it built, and sends it as the length.
  FONTS='https://tiles.gliapp.co'
  LOCAL="http://localhost:$TILES_PORT/f"
  [[ ${#FONTS} == "${#LOCAL}" ]] || { echo "ux-lab: the fonts' address changed length; fix serve.sh" >&2; exit 1; }
  grep -rqF --include='*.js' "$FONTS" "$WEB/.output/public" \
    || { echo "ux-lab: the build has no $FONTS in it: the fonts' address changed; fix serve.sh" >&2; exit 1; }
  grep -rlF --include='*.js' "$FONTS" "$WEB/.output/public" \
    | while IFS= read -r file; do FONTS="$FONTS" LOCAL="$LOCAL" perl -pi -e 's/\Q$ENV{FONTS}\E/$ENV{LOCAL}/g' "$file"; done
  echo "$WANT" >"$STAMP"
else
  echo "ux-lab: the build is current"
fi

echo "ux-lab: serving on http://localhost:$PORT (Ctrl-C stops it)"
cd "$WEB"
exec env NODE_ENV=production PORT="$PORT" NITRO_PORT="$PORT" HOST=localhost NITRO_HOST=localhost \
  UXLAB_TILES_PORT="$TILES_PORT" UXLAB_TILE_HOSTS="$TILE_HOSTS" \
  node --import "$LAB/tiles.mjs" .output/server/index.mjs
