/**
 * **The foliage score** (B05 §2.1.4, D319, D354): how much of a frame's vegetation is *not* in
 * autumn color, read from the catalog's 200-px thumbnail, so a September frame already orange, red,
 * brown or bare can be struck by the founder's rule (`foliageReview.ts`).
 *
 * **A score is evidence, never a verdict on its own.** The selection reads only the committed list
 * (core's `NAIP_FOLIAGE_STRIKES`); the score feeds the founder's strike rule, whose output is that
 * list once committed.
 *
 * The measure, per pixel of 8-bit RGB (the analyst's of 2026-11-28, ported exactly):
 *
 * - **nodata** — every band at most 8 (past a frame's edge);
 * - **water** — darker than 30, or blue at least as bright as red and green, or darker than 55 with
 *   blue at least red;
 * - **neutral** — the bands within 12 of each other, or every band at least 175 (roads, roofs, rock,
 *   cloud, bare ground);
 * - **vegetation** — every other valid pixel: colored land;
 * - **turned** — a vegetation pixel that is positively autumn-colored: red brighter than green, and
 *   either an HSV hue from pink round to 50° (orange, red, brown, and the pinkish gray of bare canopy,
 *   where blue passes green) or a saturated yellow-gold (chroma, red minus the lesser of green and blue, at least 25). As integers:
 *   `r > g && (6·(g − b) < 5·(r − b) || r − min(g, b) ≥ 25)`. Red brighter than green on a pixel that
 *   isn't water makes red the brightest band, so `r − min(g, b)` is its chroma and `6·(g − b) <
 *   5·(r − b)` its hue under 50° (6:5 is 50° over 60° of the red-to-yellow sextant).
 *
 * Every other vegetation pixel counts as green: green, olive, khaki, yellow-green, dull yellow. The
 * score is `1 − turned / vegetation`, with no verdict when a thumbnail holds too little vegetation to
 * say (under 200 pixels, or under a quarter of the valid ones: open water, a city). Every comparison
 * is in integers, so the score is exact and the same on every machine for the same decoded pixels.
 *
 * **The score never falls under the first measure's** (2026-11-26: green only when `(G − R) / (G +
 * R) > 0.02`): a turned pixel has `r > g`, which that measure never called green, so the new measure
 * can only pass more frames, never strike more.
 *
 * **Known misses**, stated on the sheet: cities read as not green (pavement and roofs with a few
 * street trees); red-maple speckle in an olive canopy can pass (an area share, not the eye's read);
 * yellow-gold autumn and warm olive summer share a hue, and are told apart only by chroma; tan
 * senesced fields count as turned; dull July frames aren't judged at all, since only frames flown
 * from 1 September are scored.
 */

/**
 * The measure's version, in the score cache's file name (`foliageScoreCacheName`), so a score taken
 * under one measure is never read as another's. 1 was the green–red index (2026-11-26); 2 is turned
 * defined positively (2026-11-28, D354).
 */
export const FOLIAGE_MEASURE_VERSION = 2;

/** The score cache's file name, beside the thumbnails, for this measure. */
export const foliageScoreCacheName = (version: number = FOLIAGE_MEASURE_VERSION) =>
  `foliage-scores-v${version}.json`;

/** A thumbnail's pixel counts: the score is derived from these, never stored rounded. */
export interface FoliageScore {
  /** Pixels that are image (not past the frame's edge). */
  valid: number;
  /** Valid pixels that are vegetation (not water, not neutral). */
  veg: number;
  /** Vegetation pixels that are autumn-colored. */
  turned: number;
}

/** A frame whose score is under this reads as turned (the founder, 2026-11-27 and 2026-11-28: 0.6). */
export const FOLIAGE_TURNED_BELOW = 0.6;

/** A frame from `FOLIAGE_TURNED_BELOW` up to this is borderline: kept, and shown on its own. */
export const FOLIAGE_BORDERLINE_BELOW = 0.7;

/**
 * The turned pixel's hue bound, 50°: HSV hue in the red-to-yellow sextant is linear,
 * `60° · (g − b) / (r − b)`, so 50° is `(g − b) / (r − b) < 5/6`, which `isTurnedPixel` writes in
 * integers as `6·(g − b) < 5·(r − b)`. Stated for the record; the test holds the two together.
 */
export const FOLIAGE_TURNED_HUE_DEGREES = 50;

/** A pixel with red brightest and at least this chroma is a saturated yellow-gold: turned. */
export const FOLIAGE_GOLD_CHROMA = 25;

/**
 * Frames flown on or after this month and day are scored. Earlier ones aren't judged at all — a dull
 * July frame isn't autumn, and a June frame's pale new leaves would read as turned.
 */
export const FOLIAGE_SCORED_FROM = '09-01';

/** Fewer vegetation pixels than this: no verdict. */
export const FOLIAGE_MIN_VEG_PIXELS = 200;

/** Vegetation under this share of the valid pixels: no verdict (water, a city). */
export const FOLIAGE_MIN_VEG_SHARE = 0.25;

/** Is a frame flown on `acquired` (`YYYY-MM-DD`) one the foliage screen judges? */
export function isFoliageScored(acquired: string): boolean {
  return acquired.slice(5) >= FOLIAGE_SCORED_FROM;
}

/** Is one vegetation pixel autumn-colored? (Only meaningful on a vegetation pixel.) */
export function isTurnedPixel(r: number, g: number, b: number): boolean {
  return r > g && (6 * (g - b) < 5 * (r - b) || r - Math.min(g, b) >= FOLIAGE_GOLD_CHROMA);
}

/** Counts a thumbnail's pixels, RGB triples. A trailing partial triple is ignored. */
export function foliagePixels(rgb: Uint8Array): FoliageScore {
  const pixels = Math.floor(rgb.length / 3);
  let valid = 0;
  let veg = 0;
  let turned = 0;
  for (let p = 0; p < pixels * 3; p += 3) {
    const r = rgb[p] as number;
    const g = rgb[p + 1] as number;
    const b = rgb[p + 2] as number;
    const hi = Math.max(r, g, b);
    if (hi <= 8) continue;
    valid++;
    if (hi < 30 || b >= Math.max(r, g) || (hi < 55 && b >= r)) continue; // water
    const lo = Math.min(r, g, b);
    if (hi - lo < 12 || lo >= 175) continue; // neutral
    veg++;
    if (isTurnedPixel(r, g, b)) turned++;
  }
  return { valid, veg, turned };
}

/**
 * The score, 0–1: the share of the vegetation that isn't autumn-colored; `null` when there is too
 * little vegetation to say.
 */
export function greenShare(score: FoliageScore): number | null {
  if (score.veg < FOLIAGE_MIN_VEG_PIXELS) return null;
  if (score.veg < FOLIAGE_MIN_VEG_SHARE * score.valid) return null;
  // `(veg − turned) / veg`, not `1 − turned / veg`: one division, so the share is the analyst's own
  // float to the last bit, and a frame exactly at a threshold reads the same in both.
  return (score.veg - score.turned) / score.veg;
}

/** What the screen says of one scored frame. */
export type FoliageVerdict = 'turned' | 'borderline' | 'green' | 'noVerdict';

/**
 * The screen's reading of a score: under `threshold` turned; under `FOLIAGE_BORDERLINE_BELOW`
 * borderline (kept); green above; `noVerdict` without enough vegetation. `null` (unscored: no
 * thumbnail) is `noVerdict` too — never turned by default.
 */
export function foliageVerdict(
  score: FoliageScore | null | undefined,
  threshold: number = FOLIAGE_TURNED_BELOW,
): FoliageVerdict {
  const share = score == null ? null : greenShare(score);
  if (share === null) return 'noVerdict';
  if (share < threshold) return 'turned';
  if (share < Math.max(threshold, FOLIAGE_BORDERLINE_BELOW)) return 'borderline';
  return 'green';
}
