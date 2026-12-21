/**
 * **The map's lettering**: the glyph files every label on the website's map is drawn with, in Saira,
 * the app's own typeface, from our own storage (D483). MapLibre draws a label from
 * signed-distance-field glyphs it fetches 256 codepoints to a file, from `{fontstack}/{range}.pbf`
 * under {@link GLYPHS_URL}, where `{fontstack}` is the `text-font` a layer names, its names joined
 * by commas. So a stack is a folder of files, and every name a layer uses must be one of
 * {@link HOSTED_GLYPH_STACKS} (a test walks every layer for it, and a guard keeps the names in this
 * file).
 *
 * Kept free of imports, so the hand-run check beside the cutting recipe
 * (`scripts/basemap/glyphs/check.mjs`) can read it as it is.
 */

/**
 * The folder the files are in, in the `skating-basemap` bucket behind `tiles.gliapp.co`
 * (`docs/deployment-and-release.md`, step 5.4), named for the day they were uploaded (US Eastern).
 * A new cut goes in a new folder, never over this one, so a cached file is never a stale one.
 *
 * One address for every deployment, not one per deployment like the archives: the files are the
 * same everywhere, and the bucket's allowed origins (the same list for both of its addresses) name
 * production, dev and `localhost:3000`. The website's content policy names its origin
 * (`GLYPHS_ORIGIN` in `securityHeaders.ts`, held to this by a test).
 */
export const GLYPHS_URL = 'https://tiles.gliapp.co/fonts/20261221/{fontstack}/{range}.pbf';

/**
 * What the folder holds: each stack's 256 range files, by the SHA-256 of the files' bytes laid end to
 * end in range order (`0-255.pbf` first). The check script fetches each stack from {@link GLYPHS_URL}
 * and compares; a name not here has no files, and a layer that asked for it would draw its labels
 * in the browser's own fallback face.
 *
 * - **The three Saira stacks** are Saira 1.101 (Google Fonts' `ofl/saira`, the release the app's
 *   Fontsource package ships), its width axis at 100, the app's own, cut with MapLibre's
 *   `font-maker`. Each range file also carries a Noto glyph for every codepoint Saira lacks, from
 *   Protomaps' stacks hosted in `fonts/20261220/`: the matching weight first, then Regular, which
 *   covers the most scripts, so all three draw every letter Noto Sans Regular did (Protomaps'
 *   Italic alone had no Armenian or Georgian, say). MapLibre asks a stack for one file per range
 *   and skips any letter that file lacks, so a fallback has to be inside the file, not a second
 *   name in `text-font`.
 * - **`Noto Sans Devanagari Regular v1`** is Protomaps' stack, copied unchanged: `@protomaps/basemaps`
 *   names it for a label in Devanagari script, which the tiles carry pre-shaped.
 */
export const HOSTED_GLYPH_STACKS = {
  'Saira Regular': '745554b01542cf43e952628bc8cc5d0d4107a28fb9422f9b40d800da092fec9e',
  'Saira Medium': '41eb685cf4f44d457bbe66b4214c4f7776638e5e2067b2ec9edbc7225ff53f2c',
  'Saira Italic': 'e6898e4db710a00b2a9953ead343ed12c4358dedc0210f6e7fcfb5664bd18504',
  'Noto Sans Devanagari Regular v1':
    'd996bed3dd7952ed6b3772e6f5f78147b071022fa813b72a1d01136591e1c257',
} as const;

export type GlyphFontStack = keyof typeof HOSTED_GLYPH_STACKS;

/** The stacks in {@link HOSTED_GLYPH_STACKS}, by name. */
export const GLYPH_FONT_STACKS = Object.keys(HOSTED_GLYPH_STACKS) as GlyphFontStack[];

/**
 * The map's three faces, by role, at the weights the app's own text uses for the same roles: Regular
 * (400) for a place's name, Medium (500) for what the app sets in its emphasized captions (a bay's
 * name in caps, a road's shield, a big city), Italic for water. Every layer names one of these, the
 * basemap's through its flavor (`buildMapStyle`), never a stack by its own string.
 */
export const MAP_FONTS = {
  regular: 'Saira Regular',
  medium: 'Saira Medium',
  italic: 'Saira Italic',
} as const satisfies Record<string, GlyphFontStack>;
