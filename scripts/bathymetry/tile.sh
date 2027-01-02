#!/usr/bin/env bash
#
# Tile the built contour set — and, when built, the filled depth bands — into one `.pmtiles` overlay
# and (optionally) upload it (A06b; bands B03 §2, see BANDS.md).
#
#   scripts/bathymetry/tile.sh                      # tile only
#   scripts/bathymetry/tile.sh --upload dev/bathymetry-20260801.pmtiles
#   scripts/bathymetry/tile.sh --onto live.pmtiles  # new wide tiles on an archive's own z9-z14
#
# Input is `.scratch/build/contours.geojsonl`, written by `pnpm --filter @skating/bathymetry
# build-contours`, plus `.scratch/build/bands.geojsonl` from `build-bands` when it exists. Output is
# `.scratch/build/bathymetry.pmtiles`: layer `bathymetry` (lines) and, with bands, `bathymetry_bands`.
#
# ## The tiling parameters, and why each one is what it is
#
# * `--maximum-zoom=14` — **contours are detail-view furniture (D81)**, so the only zoom that has to
#   look right is the one a drawer opens at. Tiling past 14 multiplies the artifact for detail nobody
#   requests; z14 is ~9 m/px at our latitude, finer than the 25 m grid the surfaces were solved on, so
#   there is no resolution left to serve anyway.
# * `--minimum-zoom=9` — where every lake's tiles start. A few lakes open wider than that, and they alone are
#   in the wide tiles below it (next section). A whole state's isobaths at z6 is a lot of tile for a picture
#   that draws one lake.
# * `--drop-densest-as-needed` — NOT `--drop-fraction-as-needed`. Both keep tiles under the limit, but
#   this one drops whole features from the densest tiles rather than thinning everywhere, so a sparse
#   lake keeps every line it has. The alternative degrades the lakes that need help least.
# * **Simplification is left ON below max zoom.** An earlier version disabled it outright, on the
#   argument that "at the zoom the drawer uses, the line we drew is the line we mean." That argument
#   only holds at z14 — which tippecanoe already exempts from simplification by default — and below it
#   the flag was retaining detail nobody can see, on 19.9 M vertices. It also over-claimed: the traced
#   line carries a vertex per grid-cell crossing, and one Champlain contour arrives with **164,325** of
#   them. That is raster stair-step at the solve resolution, not bathymetry. At z14 a pixel is ~9 m and
#   the grid the surfaces were solved on is 25–145 m, so nothing below a cell was ever meaningful.
# * `--layer=bathymetry` — the client adds this source on drawer-open and filters it by `bodyId`.
#
# ## The bands layer, and why its flags differ from the lines'
#
# * `--layer=bathymetry_bands` — a second layer in the SAME archive, so a client that already mounts
#   the contour source adds a fill against a second `source-layer` and needs no second URL.
# * `--detect-shared-borders` — adjacent bands share an edge, and simplifying each polygon on its own
#   moves that edge two different ways, opening slivers of nothing between bands at low zoom.
# * **Nothing is dropped**: no `--drop-*-as-needed`, and `--no-tile-size-limit`. A dropped line is a
#   missing ring; a dropped band is a hole in the lake that reads as a different depth. The bands are
#   one feature per band per lake, so the tiles stay small without it (sizes measured in BANDS.md).
# * `tile-join -pk` merges the two, again without its own size-limit dropping.
#
# ## The wide tiles, z6–z8 (D790)
#
# * **Only the lakes that open there** (`src/wide.ts`, run here as `pick-wide`): Champlain in any window, and ten
#   more on a small phone. Sizes measured both ways are in BANDS.md.
# * **Nothing is dropped, lines included**: no `--drop-*-as-needed`, and no size limit. What's drawn of them
#   at each zoom is the clients' choice.
# * They share no zoom with the rest, so `tile-join` passes z9–z14 through as it is. `--onto <archive>` takes those
#   from an archive that exists instead of tiling them, for when its lines and bands haven't changed: then `bands.geojsonl`
#   need only hold the wide lakes. It does have to, if that archive has bands: without them the run stops.
#
# Prereqs: tippecanoe + pmtiles (brew install tippecanoe pmtiles).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUILD="$HERE/.scratch/build"
OUT="$BUILD/bathymetry.pmtiles"
NAME="Skating bathymetry (A06b, bands B03)"
ATTRIBUTION="State agency bathymetry — see the lake drawer for the surveying agency"
ONTO=""
KEY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --onto) ONTO="${2:-}"; [ -f "$ONTO" ] || { echo "--onto: no such archive: $ONTO" >&2; exit 1; } ;;
    --upload) KEY="${2:-}"; [ -n "$KEY" ] || { echo "usage: tile.sh --upload <r2-key>" >&2; exit 1; } ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
  shift 2
done
command -v tippecanoe >/dev/null || { echo "tippecanoe not found — brew install tippecanoe" >&2; exit 1; }
command -v tile-join >/dev/null || { echo "tile-join not found — brew install tippecanoe" >&2; exit 1; }
command -v sqlite3 >/dev/null || { echo "sqlite3 not found" >&2; exit 1; }
command -v pmtiles >/dev/null || { echo "pmtiles not found — brew install pmtiles" >&2; exit 1; }
[ -f "$BUILD/contours.geojsonl" ] || { echo "no contours.geojsonl — run: pnpm --filter @skating/bathymetry build-contours" >&2; exit 1; }
if [ -n "$ONTO" ]; then
  ONTO="$(cd "$(dirname "$ONTO")" && pwd)/$(basename "$ONTO")"
  [ "$ONTO" != "$OUT" ] || { echo "--onto: that's the file this writes; copy it elsewhere first" >&2; exit 1; }
  HEADER="$(pmtiles show "$ONTO")"
  grep -q '^min zoom: 9$' <<<"$HEADER" \
    || { echo "--onto: that archive doesn't start at zoom 9, so the wide tiles would meet its own" >&2; exit 1; }
fi
cd "$BUILD"
# First, so that a run it stops has tiled nothing and the last archive is still there.
if [ -n "$ONTO" ]; then
  pnpm --dir "$HERE" run pick-wide --onto "$ONTO"
else
  pnpm --dir "$HERE" run pick-wide
fi
rm -f bathymetry.mbtiles bathymetry.{lines,bands,wide-lines,wide-bands}.mbtiles "$OUT"

if [ -n "$ONTO" ]; then
  PARTS=("$ONTO")
else
  echo "[bathymetry] tiling $(wc -l < contours.geojsonl | tr -d ' ') contour lines…"
  tippecanoe \
    --output=bathymetry.lines.mbtiles \
    --layer=bathymetry \
    --minimum-zoom=9 \
    --maximum-zoom=14 \
    --drop-densest-as-needed \
    --no-tiny-polygon-reduction \
    --preserve-input-order \
    --quiet \
    contours.geojsonl
  PARTS=(bathymetry.lines.mbtiles)
  if [ -s bands.geojsonl ]; then
    echo "[bathymetry] tiling $(wc -l < bands.geojsonl | tr -d ' ') depth-band polygons…"
    tippecanoe \
      --output=bathymetry.bands.mbtiles \
      --layer=bathymetry_bands \
      --minimum-zoom=9 \
      --maximum-zoom=14 \
      --detect-shared-borders \
      --no-tile-size-limit \
      --no-tiny-polygon-reduction \
      --quiet \
      bands.geojsonl
    PARTS+=(bathymetry.bands.mbtiles)
  else
    echo "[bathymetry] no bands.geojsonl — lines only (run build-bands for the filled bands)"
  fi
fi

echo "[bathymetry] tiling the wide lakes…"
tippecanoe \
  --output=bathymetry.wide-lines.mbtiles \
  --layer=bathymetry \
  --minimum-zoom=6 \
  --maximum-zoom=8 \
  --no-tile-size-limit \
  --no-feature-limit \
  --no-tiny-polygon-reduction \
  --preserve-input-order \
  --quiet \
  wide-contours.geojsonl
PARTS+=(bathymetry.wide-lines.mbtiles)
if [ -s bands.geojsonl ]; then
  tippecanoe \
    --output=bathymetry.wide-bands.mbtiles \
    --layer=bathymetry_bands \
    --minimum-zoom=6 \
    --maximum-zoom=8 \
    --detect-shared-borders \
    --no-tile-size-limit \
    --no-feature-limit \
    --no-tiny-polygon-reduction \
    --quiet \
    wide-bands.geojsonl
  PARTS+=(bathymetry.wide-bands.mbtiles)
fi

tile-join \
  --output=bathymetry.mbtiles \
  --name="$NAME" \
  --description="Depth contours and bands" \
  --attribution="$ATTRIBUTION" \
  -pk \
  --quiet \
  "${PARTS[@]}"
# The commands it was made by, which name this machine's folders. The file is public.
sqlite3 bathymetry.mbtiles "DELETE FROM metadata WHERE name = 'generator_options'"
pmtiles convert bathymetry.mbtiles "$OUT"
rm -f bathymetry.mbtiles bathymetry.{lines,bands,wide-lines,wide-bands}.mbtiles
echo "[bathymetry] wrote $OUT ($(du -h "$OUT" | cut -f1))"
if [ -n "$KEY" ]; then
  # Reuses the basemap's upload lane deliberately: same bucket, same public base URL, same rclone
  # remote. The contour overlay is served to browsers by range-read exactly like the basemap, so it
  # belongs in the PUBLIC bucket — unlike `.raw/`, which is third-party source data and is mirrored
  # to a private one (see mirror-r2.sh).
  "$HERE/../basemap/upload-r2.sh" "$OUT" "$KEY"
fi
