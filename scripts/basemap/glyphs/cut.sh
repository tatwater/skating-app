#!/usr/bin/env bash
# Cut the website map's lettering: Saira's three faces as MapLibre glyph stacks, each with Noto
# behind it for the letters Saira lacks, plus Protomaps' Devanagari stack unchanged. Writes a
# folder ready to upload and prints each stack's digest for `apps/web/src/lib/mapFonts.ts`.
# Nothing is uploaded. See this dir's README section in ../README.md ("4. Lettering").
#
#   FONT_MAKER=/path/to/font-maker scripts/basemap/glyphs/cut.sh <yyyymmdd>
#
# Needs `uv` (for fontTools, run in a throwaway environment), `curl`, `python3` and a font-maker
# binary built as the README says. Everything lands in scripts/basemap/glyphs/.scratch/<yyyymmdd>/,
# which git ignores, or under $GLYPHS_WORK if it is set.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
FOLDER="${1:-}"
[[ "$FOLDER" =~ ^[0-9]{8}$ ]] || { echo "usage: cut.sh <yyyymmdd>, the upload day's date" >&2; exit 1; }
[[ -x "${FONT_MAKER:-}" ]] || { echo "set FONT_MAKER to a font-maker binary (README)" >&2; exit 1; }
command -v uv >/dev/null || { echo "uv not installed (brew install uv)" >&2; exit 1; }

WORK="${GLYPHS_WORK:-$DIR/.scratch}/$FOLDER"
OUT="$WORK/$FOLDER"
[[ -e "$WORK" ]] && { echo "$WORK exists; move it aside first" >&2; exit 1; }
mkdir -p "$WORK/src" "$WORK/static" "$WORK/noto" "$WORK/saira" "$OUT"

# Saira 1.101 from Google Fonts, the release `@fontsource-variable/saira` 5.3.x ships (its files'
# own version string says so). The variable fonts' default instance is Thin, so each face is cut
# from an instance at its weight, the width axis at 100 (the app's), overlaps removed.
SAIRA="https://raw.githubusercontent.com/google/fonts/c4f54db1cad05927243e8d9a8893bb7246ec9be2/ofl/saira"
SAIRA_SHA256="9d050fc5a01c85f74c4257c207d50b55d1e40c37308c642f974a2c5003231dde  Saira[wdth,wght].ttf
965972c2543b72948aedb55fae36e23175661d0f9d2d8d7f14a1009e466912f8  Saira-Italic[wdth,wght].ttf"
# The Noto stacks already hosted (Protomaps' `basemaps-assets` at 028c18f, copied unchanged).
NOTO="https://tiles.gliapp.co/fonts/20261220"
enc() { python3 -I -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "$1"; }

echo "[glyphs] Saira from Google Fonts"
for f in 'Saira[wdth,wght].ttf' 'Saira-Italic[wdth,wght].ttf' OFL.txt; do
  curl -sSfL -o "$WORK/src/$f" "$SAIRA/$(enc "$f")"
done
(cd "$WORK/src" && shasum -a 256 -c --quiet <<<"$SAIRA_SHA256") || { echo "Saira's files aren't the recorded ones" >&2; exit 1; }
instance() {
  uv run --no-project --quiet --python 3.12 --with fonttools==4.69.1 --with skia-pathops==0.9.2 \
    python -I -m fontTools.varLib.instancer "$WORK/src/$1" "wght=$2" wdth=100 \
    --remove-overlaps --update-name-table -o "$WORK/static/$3" >/dev/null
}
instance 'Saira[wdth,wght].ttf' 400 Saira-Regular.ttf
instance 'Saira[wdth,wght].ttf' 500 Saira-Medium.ttf
instance 'Saira-Italic[wdth,wght].ttf' 400 Saira-Italic.ttf

echo "[glyphs] cutting Saira with font-maker"
for face in Regular Medium Italic; do
  "$FONT_MAKER" --name "Saira $face" "$WORK/saira/$face" "$WORK/static/Saira-$face.ttf" >/dev/null
done

echo "[glyphs] the hosted Noto stacks"
: >"$WORK/noto.curl"
for stack in "Noto Sans Regular" "Noto Sans Medium" "Noto Sans Italic" "Noto Sans Devanagari Regular v1"; do
  mkdir -p "$WORK/noto/$stack"
  for ((s = 0; s < 65536; s += 256)); do
    printf 'url = "%s/%s/%d-%d.pbf"\noutput = "%s/%d-%d.pbf"\n' \
      "$NOTO" "$(enc "$stack")" "$s" $((s + 255)) "$WORK/noto/$stack" "$s" $((s + 255)) >>"$WORK/noto.curl"
  done
done
curl -sS --fail --parallel --parallel-max 16 -K "$WORK/noto.curl"
curl -sSfL -o "$WORK/noto/OFL.txt" "$NOTO/OFL.txt"

echo "[glyphs] compositing"
# Each face, then Noto at the same weight, then Noto Regular, which covers the most scripts.
python3 -I "$DIR/composite.py" "$OUT/Saira Regular" "Saira Regular" \
  "$WORK/saira/Regular/Saira Regular" "$WORK/noto/Noto Sans Regular"
for face in Medium Italic; do
  python3 -I "$DIR/composite.py" "$OUT/Saira $face" "Saira $face" \
    "$WORK/saira/$face/Saira $face" "$WORK/noto/Noto Sans $face" "$WORK/noto/Noto Sans Regular"
done
cp -R "$WORK/noto/Noto Sans Devanagari Regular v1" "$OUT/"
cp "$WORK/src/OFL.txt" "$OUT/Saira-OFL.txt"
cp "$WORK/noto/OFL.txt" "$OUT/Noto-OFL.txt"

echo "[glyphs] digests for HOSTED_GLYPH_STACKS (apps/web/src/lib/mapFonts.ts):"
for stack in "Saira Regular" "Saira Medium" "Saira Italic" "Noto Sans Devanagari Regular v1"; do
  digest=$(for ((s = 0; s < 65536; s += 256)); do cat "$OUT/$stack/$s-$((s + 255)).pbf"; done | shasum -a 256 | cut -d' ' -f1)
  echo "  '$stack': '$digest',"
done
echo "[glyphs] ready to upload: $OUT"
