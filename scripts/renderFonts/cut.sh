#!/usr/bin/env bash
# Cut the lettering the server draws into map images (the device credit on an emailed map): Saira at
# the weight the boards use, and Noto Sans at the same weight behind it for the letters Saira lacks.
# Writes the two fonts to packages/convex/fonts/, the module the renderer loads them from
# (packages/convex/fonts/renderFontData.ts) and the advance widths core lays the credit out with
# (packages/core/src/mapLettering.ts). Nothing is uploaded.
#
#   scripts/renderFonts/cut.sh
#
# Needs `uv` (fontTools runs in a throwaway environment), `curl` and `python3`. Its downloads land in
# $RENDER_FONTS_WORK, or a fresh temporary folder.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../.." && pwd)"
command -v uv >/dev/null || { echo "uv not installed (brew install uv)" >&2; exit 1; }

WORK="${RENDER_FONTS_WORK:-$(mktemp -d)}"
mkdir -p "$WORK/src" "$WORK/static"

# The same pinned Google Fonts commit the website's map lettering is cut from
# (scripts/basemap/glyphs/cut.sh): Saira 1.101, and Noto Sans from the same tree.
FONTS="https://raw.githubusercontent.com/google/fonts/c4f54db1cad05927243e8d9a8893bb7246ec9be2/ofl"
SHA256="9d050fc5a01c85f74c4257c207d50b55d1e40c37308c642f974a2c5003231dde  Saira[wdth,wght].ttf
bfb7bb691513f12e734dc346c03a03f784912432d7e3fa8e56efcf906fe86b3d  NotoSans[wdth,wght].ttf"
enc() { python3 -I -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "$1"; }

echo "[render fonts] downloading"
curl -sSfL -o "$WORK/src/Saira[wdth,wght].ttf" "$FONTS/saira/$(enc 'Saira[wdth,wght].ttf')"
curl -sSfL -o "$WORK/src/Saira-OFL.txt" "$FONTS/saira/OFL.txt"
curl -sSfL -o "$WORK/src/NotoSans[wdth,wght].ttf" "$FONTS/notosans/$(enc 'NotoSans[wdth,wght].ttf')"
curl -sSfL -o "$WORK/src/Noto-OFL.txt" "$FONTS/notosans/OFL.txt"
(cd "$WORK/src" && shasum -a 256 -c --quiet <<<"$SHA256") || { echo "the fonts aren't the recorded ones" >&2; exit 1; }

FT=(uv run --no-project --quiet --python 3.12 --with fonttools==4.69.1 --with skia-pathops==0.9.2)

# Weight 600 (the boards' credit), width 100 (the app's), overlaps removed: a static instance each.
echo "[render fonts] instancing at weight 600"
"${FT[@]}" python -I -m fontTools.varLib.instancer "$WORK/src/Saira[wdth,wght].ttf" wght=600 wdth=100 \
  --remove-overlaps --update-name-table -o "$WORK/static/Saira-SemiBold.ttf" >/dev/null
"${FT[@]}" python -I -m fontTools.varLib.instancer "$WORK/src/NotoSans[wdth,wght].ttf" wght=600 wdth=100 \
  --remove-overlaps --update-name-table -o "$WORK/static/NotoSans-SemiBold.ttf" >/dev/null

# What a device's name is written in: Latin with its extensions and accents, Greek and Cyrillic, and
# the punctuation and symbols a model name carries. Noto takes whatever Saira lacks.
LATIN="U+0020-007E,U+00A0-024F,U+0259,U+02B0-02FF,U+0300-036F,U+1E00-1EFF,U+2000-206F,U+20A0-20CF,U+2100-214F"
OUT="$ROOT/packages/convex/fonts"
mkdir -p "$OUT"
echo "[render fonts] subsetting"
"${FT[@]}" python -I -m fontTools.subset "$WORK/static/Saira-SemiBold.ttf" --unicodes="$LATIN" \
  --layout-features='ccmp,locl,mark,mkmk' --no-hinting --desubroutinize --output-file="$OUT/Saira-SemiBold.ttf"
"${FT[@]}" python -I -m fontTools.subset "$WORK/static/NotoSans-SemiBold.ttf" \
  --unicodes="$LATIN,U+0370-03FF,U+0400-052F,U+1F00-1FFF" \
  --layout-features='ccmp,locl,mark,mkmk' --no-hinting --desubroutinize --output-file="$OUT/NotoSans-SemiBold.ttf"
cp "$WORK/src/Saira-OFL.txt" "$OUT/Saira-OFL.txt"
cp "$WORK/src/Noto-OFL.txt" "$OUT/Noto-OFL.txt"

echo "[render fonts] writing the modules"
"${FT[@]}" python -I "$DIR/modules.py" "$OUT" \
  "$ROOT/packages/convex/fonts/renderFontData.ts" "$ROOT/packages/core/src/mapLettering.ts"
ls -l "$OUT"
