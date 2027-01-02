/**
 * How bathymetric contours are drawn, and what the drawer says about them (A06b).
 *
 * Shared by web and mobile for the same reason `hazardLayer` is: *what gets drawn* is decided once,
 * and only the colors are per-app. But the reason is different here, and it is worth naming, because
 * these are the app's least important lines and its most easily misread ones.
 *
 * ## D81 — visibility is derived, never managed
 *
 * > *"I actually don't want the contour lines to be manually toggleable! I want them always visible
 * > when the water body detail is open, unless the satellite imagery is turned on."*
 *
 * Contours are a property of the detail view. There is no toggle, no persisted preference, no settings
 * row — the layer's visibility is a function of something the app already knows, which body is
 * selected. So the client's whole job is: on drawer-open, add the source and filter it to one
 * `bodyId`; on close, remove it. `contourFilter` is that filter.
 *
 * ## D82 — the palette must not be mistakable for the hazard palette
 *
 * > *"Depth's safety role stays inside the math. The contour layer makes no safety claim, because it
 * > makes no claim at all."*
 *
 * The one styling rule that carries real weight. A blue-to-navy depth ramp a skater could read as a
 * severity scale would reintroduce **through color** exactly the claim we declined to make in words,
 * and it would do it silently. So the ramp is a single hue varying only in lightness, hazards render
 * above contours, and if the two ever compete for legibility the contour is the one that loses.
 *
 * ## D89 — the interval is a fixed ladder
 *
 * Every lake is drawn every 5 ft (or a whole multiple, where depth or thin data forced the ladder
 * coarser). That is what lets the drawer say *"5 ft contours"* from a feature property rather than
 * re-deriving it from geometry, and it is why ring count is worth reading as depth.
 */

import { feetToMeters, formatDepth, type Units } from './units';

/** The MapLibre source and layer ids, so both clients name them the same thing. */
export const CONTOUR_SOURCE_ID = 'bathymetry';
export const CONTOUR_LAYER_ID = 'bathymetry-contours';
/** The `layer` name inside the PMTiles archive — set by `tile.sh`. */
export const CONTOUR_SOURCE_LAYER = 'bathymetry';

/**
 * The filled depth-band `layer` inside the same PMTiles archive — set by `tile.sh` (B03 §2).
 *
 * One archive, two layers: the isobath lines stay on `bathymetry`, and the band polygons built from
 * them sit beside them here, so a client that already mounts the contour source only adds a fill
 * layer against a second `source-layer` and needs no second URL.
 */
export const BAND_SOURCE_LAYER = 'bathymetry_bands';

/**
 * The seven depth bands' lower edges, in feet (the founder's ramp, B03 board 3.16).
 *
 * Band `i` covers `[edge[i], edge[i + 1])`; the last band is open-ended. The ETL stamps `bandIndex`
 * from these and the client colors by them, so they live here once.
 *
 * **A band edge is drawn only where a surveyed or drawn contour exists.** A lake's band boundary sits
 * on the shallowest contour at or below each edge, never on a line we invented, so a lake contoured
 * every 10 ft has no 5–10 ft band: its shore band runs to the 10 ft line and says so in `maxDepthFt`.
 */
export const DEPTH_BAND_EDGES_FT = [0, 5, 10, 20, 30, 45, 70] as const;

/** Which of the seven bands a depth falls in. Shallower than 0 clamps to the first. */
export function depthBandIndex(depthFt: number): number {
  let index = 0;
  for (const [i, edge] of DEPTH_BAND_EDGES_FT.entries()) {
    if (depthFt >= edge) index = i;
  }
  return index;
}

/**
 * One filled band, as a client reads it back off the tile.
 *
 * `minDepthFt`/`maxDepthFt` are the contour depths that actually bound this band on this lake, which
 * can be wider than the ramp's edges (see `DEPTH_BAND_EDGES_FT`). `maxDepthFt` is absent on the
 * deepest band, which nothing measured bounds from below.
 */
export interface BandFeatureProperties {
  bodyId: string;
  bandIndex: number;
  minDepthFt: number;
  maxDepthFt?: number;
  lane: 'surveyed' | 'interpolated';
}

/**
 * The vector source, from the archive URL.
 *
 * The `pmtiles://` prefix lives here rather than at two call sites because it is the difference
 * between a source that range-reads an archive and one that asks a static host for a TileJSON
 * document it does not have — and the failure is a lake that renders flat, which looks exactly like
 * a lake no agency ever surveyed.
 */
export function contourSourceSpec(archiveUrl: string): {
  type: 'vector';
  url: string;
} {
  return { type: 'vector', url: `pmtiles://${archiveUrl}` };
}

/**
 * The id a contour line is stamped with, and the id the client filters on.
 *
 * **The body's `externalId` (an OSM, NHD or 3DHP id — the catalog isn't part of the key, D371),
 * falling back to the Convex `_id`.** `_id` changes if a row is ever
 * recreated, and re-tiling five states because a re-import churned ids is not a thing we should be
 * one accident away from; `externalId` is what `importCanonical` upserts on, so it survives a
 * re-import by construction. The fallback exists so a body somehow lacking an `externalId` still
 * renders rather than silently vanishing.
 *
 * Shared with the ETL (`scripts/bathymetry`'s `stampBodyId` delegates here) because the two sides
 * agreeing is the whole contract: a stamp and a filter that disagree draw nothing, with no error.
 */
export function contourBodyKey(externalId: string | undefined, fallbackId: string): string {
  return externalId?.trim() || fallbackId;
}

/**
 * The floor below which contours are not drawn, however open the drawer is: the archive's own
 * (`tile.sh`'s lowest `--minimum-zoom`), since there is nothing to draw below it (D781, D790).
 *
 * **A guard rail, not the mechanism.** D81 keeps contours off the browse map entirely, so there is
 * nothing here to fight `displayScore` for prominence. It was 11 and then 9, and Lake Champlain opens
 * wider than either: it looked as if nobody had ever surveyed it.
 */
export const CONTOUR_MIN_ZOOM = 6;

/**
 * Where every lake's contours are in the archive. Between `CONTOUR_MIN_ZOOM` and here only the lakes that open
 * that wide are (`scripts/bathymetry`'s `wide.ts`), so a lake with none there may well have some closer in.
 */
export const CONTOUR_EVERY_LAKE_ZOOM = 9;

/** Per-app colors. One hue; only lightness varies. See D82 above for why that is not a preference. */
export interface ContourPalette {
  /** The shallowest contour. */
  shallow: string;
  /** The deepest contour. */
  deep: string;
}

/** One contour, as a client reads it back off the tile. */
export interface ContourFeatureProperties {
  bodyId: string;
  depthFt: number;
  lane: 'surveyed' | 'interpolated';
  agency: string;
  state: string;
  intervalFt: number | null;
}

/**
 * Draw only the open lake's contours.
 *
 * The whole of D81 in one expression. `bodyId` is the OSM `externalId` rather than the Convex `_id`,
 * because `_id` changes if a row is ever recreated and re-tiling five states because a re-import
 * churned ids is not a thing we should be one accident away from.
 */
export function contourFilter(bodyId: string | null | undefined): unknown[] {
  // No body selected means no contours — not "all contours". Getting this backwards would put every
  // surveyed lake in the region on the browse map, which is precisely what D81 removed.
  if (!bodyId) return ['==', ['literal', true], ['literal', false]];
  return ['==', ['get', 'bodyId'], bodyId];
}

/**
 * Color by depth, within a single hue.
 *
 * `maxDepthFt` scales the ramp to the lake on screen rather than to the corpus: a 17 ft pond and a
 * 400 ft lake should both read as "shallow at the edge, deep in the middle", and a corpus-wide ramp
 * would render every shallow lake in one flat tint. It is a *relative* reading either way — D82 means
 * the layer makes no claim, so there is nothing for an absolute scale to be faithful to.
 */
export function contourColorExpression(palette: ContourPalette, maxDepthFt: number): unknown[] {
  const top = Math.max(1, maxDepthFt);
  return [
    'interpolate',
    ['linear'],
    ['to-number', ['get', 'depthFt'], 0],
    0,
    palette.shallow,
    top,
    palette.deep,
  ];
}

/** From here in, the lines are at the weight they're drawn to be read at. Wider, they thin. */
export const CONTOUR_FULL_ZOOM = 11;

/** Whether a line's depth is a multiple of `stepFt`. */
function onStep(stepFt: number): unknown[] {
  const depth = ['to-number', ['get', 'depthFt'], 0];
  return ['all', ['>', depth, 0], ['==', ['%', depth, stepFt], 0]];
}

/**
 * The stops of a line-width expression wider than `CONTOUR_EVERY_LAKE_ZOOM`, for lines `width` across there.
 *
 * Thinner isn't enough out here. Champlain drops 375 ft in a few miles and is charted every 25, so all its lines
 * together are a smear over their own depth colors. They come in by the step instead: every 100 ft, then every 50
 * from zoom 7 in, and the rest from zoom 8.
 */
export function contourWideStops(width: number): unknown[] {
  const only = (hundreds: number, fifties: number) => [
    'case',
    onStep(100),
    hundreds,
    onStep(50),
    fifties,
    0,
  ];
  return [CONTOUR_MIN_ZOOM, only(width, 0), 7, only(width, 0), 8, only(width, width / 2)];
}

/**
 * Line width by zoom.
 *
 * Below `CONTOUR_FULL_ZOOM` the same lines are packed ever closer, so they thin as they close up, or a
 * steep shore would be one dark smear over its own depth color.
 *
 * Deliberately thin at every zoom. Under D82 the contour is the layer that loses when anything
 * competes for legibility, and a hairline is how that rule looks in a stylesheet rather than in a
 * document nobody re-reads.
 */
export function contourWidthExpression(): unknown[] {
  return [
    'interpolate',
    ['linear'],
    ['zoom'],
    ...contourWideStops(0.3),
    CONTOUR_EVERY_LAKE_ZOOM,
    0.3,
    CONTOUR_FULL_ZOOM,
    0.5,
    14,
    1.1,
    17,
    1.6,
  ];
}

/** Opacity when fully faded in. Below 1 so the basemap's labels stay readable underneath. */
export const CONTOUR_OPACITY = 0.75;

/**
 * How long the drawer-open fade takes, in ms.
 *
 * *"Fading in on open reads as a detail revealing itself; popping in reads as a bug. This is a small
 * thing that is entirely the feature."*
 */
export const CONTOUR_FADE_MS = 220;

/**
 * The deepest contour among the lines actually drawn.
 *
 * Feeds `contourColorExpression`, which scales the ramp to the lake on screen. Read off the tile
 * rather than from the body's A06a `maxDepthM` on purpose: the ramp has to span *the rings that are
 * drawn*, and the two numbers are from different sources — a lake whose deepest sounding is 42 ft
 * can carry a GLOBathy-derived `maxDepthM` of 60, which would leave every drawn ring in the pale
 * two-thirds of the ramp and flatten exactly the contrast the ramp exists to give.
 */
export function maxContourDepthFt(
  features: readonly Partial<ContourFeatureProperties>[],
): number | undefined {
  let deepest: number | undefined;
  for (const feature of features) {
    const depth = feature.depthFt;
    if (typeof depth !== 'number' || !Number.isFinite(depth)) continue;
    if (deepest === undefined || depth > deepest) deepest = depth;
  }
  return deepest;
}

/**
 * What an agency's own terms require us to render, keyed by the `agency` a tile carries.
 *
 * **The tile carries a short agency label; the license requires particular words.** For four of the
 * five sources those are nearly the same thing, and for the fifth they are not: VCGI's terms name
 * the University of Vermont as the copyright holder, and NOAA asks that attribution neither imply
 * its endorsement nor present modified data as unaltered NOAA data — so *"VCGI / NOAA"*, which is
 * what the tile says, is precisely the credit we may not render (see the phase doc, §The NOAA
 * notice). Hence a registry: the tile stays small and the required wording stays verbatim.
 *
 * **Mirrored from `scripts/bathymetry/src/sources.ts`, and the ETL's test suite asserts they match**
 * — `attribution` → `credit`, `notice` → `notice`, for every source. Duplicating it is deliberate:
 * the app cannot import from `scripts/`, and a client-side lookup table nobody checks against its
 * source is how a credit goes quietly stale after an agency's terms change.
 *
 * The notice is a **separate obligation** from the credit and is stored as its own field rather than
 * folded into the attribution string, because a reader checking one should not have to parse the
 * other to find it.
 */
export interface ContourSourceTerms {
  /** The attribution, exactly as the source's terms require it. Never paraphrased. */
  credit: string;
  /** A notice the terms require alongside the credit. */
  notice?: string;
}

export const CONTOUR_SOURCE_TERMS: Readonly<Record<string, ContourSourceTerms>> = {
  'NH GRANIT': {
    credit: 'NH Department of Environmental Services · NH Fish and Game (NH GRANIT)',
  },
  'VCGI / NOAA': {
    credit: 'Soundings digitised from NOAA nautical charts by University of Vermont and VCGI',
    notice: 'Not for navigation.',
  },
  'VT ANR': { credit: 'Vermont Agency of Natural Resources' },
  'MassGIS / MassWildlife': {
    credit: 'MassGIS · MassWildlife (Massachusetts Division of Fisheries & Wildlife)',
  },
  'Maine DEP / MaineIF&W': {
    credit:
      'Maine Department of Environmental Protection · Maine Dept. of Inland Fisheries & Wildlife',
  },
};

/**
 * The credit line for whatever is on screen, and any notice its source requires.
 *
 * **Scoped to the body, not a standing list of all five states** — which is only possible *because*
 * contours are detail-view-only (D81), so we always know whose data is drawn. §5's finding was that
 * the minimum is smaller than it looks and belongs at the bottom of the drawer, next to the depth
 * provenance A06a already renders and the Open-Meteo credit the weather strip already carries.
 *
 * The lane is carried separately from the agency because they are **different claims**: a state's own
 * isobaths and a surface we fitted through its soundings must never render as the same thing (§Maine
 * step 5, and gate 3 of §6).
 */
export interface ContourCredit {
  /** The required wording per agency, resolved through `CONTOUR_SOURCE_TERMS`. */
  agencies: string[];
  /**
   * Whose lines these are. `'mixed'` when the drawn set contains both, which is handled here for
   * the same reason `intervalFt` goes `null` on disagreement: **the honest answer to "two sources
   * drew this lake" is to say so, not to pick one and label the other's lines with it.**
   *
   * A single boolean got this exactly backwards — any fitted line made the whole body read
   * *"interpolated by us"*, over a credit list that included the agency whose own survey was also on
   * screen. That is gate 3 of §6 inverted: the two claims must never render as the same thing, and
   * the same thing they rendered as was ours.
   *
   * The ETL now refuses to build a body from two lanes at all (`preferSurveyedLane`), so this should
   * not arise — but a tile archive outlives the build that made it, and the client is what a stale
   * archive is read by.
   */
  lane: 'surveyed' | 'interpolated' | 'mixed';
  /** `null` when the drawn features disagree, which should not happen within one body. */
  intervalFt: number | null;
  notices: string[];
}

/**
 * Build the drawer credit from the features actually drawn.
 *
 * Derived from the tile rather than from a lookup table keyed by state, because the tile is what is
 * on screen — and a lake can only be credited to the agency whose lines are visible. The tile's
 * short agency label is resolved to the required wording here; an agency with no registry entry
 * falls back to its own label, so a newly-added source credits *someone* rather than nobody.
 */
export function contourCredit(
  features: readonly Partial<ContourFeatureProperties>[],
  terms: Readonly<Record<string, ContourSourceTerms>> = CONTOUR_SOURCE_TERMS,
): ContourCredit | undefined {
  if (features.length === 0) return undefined;

  const agencies: string[] = [];
  const notices: string[] = [];
  const intervals = new Set<number>();
  const seen = new Set<string>();
  const lanes = new Set<string>();

  for (const feature of features) {
    const agency = feature.agency?.trim();
    if (agency && !seen.has(agency)) {
      seen.add(agency);
      const entry = terms[agency];
      const credit = entry?.credit ?? agency;
      if (!agencies.includes(credit)) agencies.push(credit);
      if (entry?.notice && !notices.includes(entry.notice)) notices.push(entry.notice);
    }
    if (feature.lane) lanes.add(feature.lane);
    if (typeof feature.intervalFt === 'number') intervals.add(feature.intervalFt);
  }

  if (agencies.length === 0) return undefined;
  return {
    agencies,
    lane: lanes.size > 1 ? 'mixed' : lanes.has('interpolated') ? 'interpolated' : 'surveyed',
    // One body should carry one interval. Disagreement means two sources overlapped, and the honest
    // answer is to say nothing rather than to pick one and label the other's lines with it.
    intervalFt: intervals.size === 1 ? ([...intervals][0] as number) : null,
    notices,
  };
}

/**
 * The credit as one line of drawer copy.
 *
 * Provenance only. **No interpretation** — D82 means the single sentence that survives is who
 * surveyed this and at what spacing, and nothing about what the depth implies for ice.
 *
 * **The two lanes are two different sentences, and that is the point** (§Maine step 5, gate 3 of §6):
 * a state's own isobaths and a surface we fitted through its soundings must never render as the same
 * claim. The interpolated form also puts the required credit in its *own* sentence rather than
 * inside ours, because at least one source's required wording is itself a sentence about where the
 * soundings came from — *"Soundings digitised from NOAA nautical charts by…"* — and splicing that
 * into "…published by X" produces a line that is both ungrammatical and, worse, an alteration of
 * license text.
 */
export function formatContourCredit(
  credit: ContourCredit | undefined,
  units: Units = 'us',
): string {
  if (!credit) return '';
  const source = credit.agencies.join(' · ');
  const interval = credit.intervalFt
    ? `${formatDepth(feetToMeters(credit.intervalFt), units)} contours`
    : 'depth contours';
  const claim =
    credit.lane === 'surveyed'
      ? `${interval}, surveyed by ${source}.`
      : credit.lane === 'mixed'
        ? // Both claims, named. Neither collapsing to "surveyed" (which would credit the agency with
          // our fit) nor to "interpolated" (which would take credit for the agency's survey) is
          // available here, and dropping the lane entirely would render two different assertions as
          // one unlabelled thing — the exact failure gate 3 of §6 forbids.
          `${interval}, part surveyed and part interpolated by us from published soundings. ${source}.`
        : `${interval}, interpolated by us from published soundings. ${source}.`;
  return credit.notices.length > 0 ? `${claim} ${credit.notices.join(' ')}` : claim;
}
