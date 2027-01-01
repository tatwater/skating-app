/**
 * Named landmarks — the points skaters steer by (D202).
 *
 * A landmark is a **labeled point on one water body**: an island, a point of land, a beach, a bay
 * named as a reference rather than skated as a destination, a narrows, a river's mouth, a bridge, a
 * marina, a lighthouse, a dam, the town on the shore, the camp or resort that owns a stretch of it.
 * It has no page, no favorite, no reports and no feed — that is what a sub-area is, and the founder's
 * rule draws the line (a place skaters *skate* is a sub-area; a place they *steer by* is a landmark).
 * What a landmark does have is a name a report can use: "a wind hole off Apple Island" becomes a
 * `where` that points at Apple Island rather than at a tap near the word "lake" on a screenshot.
 *
 * Everything here is vocabulary and arithmetic shared by the ETL, the server and both maps. Nothing
 * here is a safety claim (D3): a label says what a place is called, never what the ice there is like.
 */

import type { FeatureCollection, MultiPolygon, Point, Polygon } from 'geojson';
import { landmarkNameKey } from './corpusRequests';
import {
  type BBox,
  distanceToShorelineMeters,
  expandBBox,
  haversineMeters,
  type LatLng,
  pointInPolygon,
} from './geometry';
import { outerRingsOnly } from './imageryMask';
import type { SubAreaCandidate } from './subArea';
import { MAX_LANDMARK_NAME_LENGTH } from './textCaps';

/**
 * What kind of place a landmark is. The kind decides the label's weight and, in the ETL, how close
 * to the water a candidate must be to belong to a body.
 *
 * - `point` covers capes, peninsulas, heads and necks — the land that sticks out.
 * - `bay` is a bay **named as a reference**, never a sub-area: a bay node with no polygon, or a bay
 *   the corpus mentions but does not skate (D202's skated test).
 * - `narrows` is a channel, a gut or a strait — water between two shores.
 * - `waterway` is where a named river or stream meets the body: an inlet, an outlet, or a river
 *   passing through.
 * - `settlement` is a town, village or hamlet on the shore.
 * - `establishment` is a named camp, campground, resort, hotel, or a restaurant that stands alone.
 */
export const LANDMARK_KINDS = [
  'island',
  'point',
  'beach',
  'bay',
  'narrows',
  'waterway',
  'bridge',
  'marina',
  'lighthouse',
  'dam',
  'settlement',
  'establishment',
  'other',
] as const;
export type LandmarkKind = (typeof LANDMARK_KINDS)[number];

/** Display labels, for the moderator's kind picker and the sheet's grouping. */
export const LANDMARK_KIND_LABELS: Record<LandmarkKind, string> = {
  island: 'Island',
  point: 'Point',
  beach: 'Beach',
  bay: 'Bay',
  narrows: 'Narrows',
  waterway: 'River or stream',
  bridge: 'Bridge',
  marina: 'Marina',
  lighthouse: 'Lighthouse',
  dam: 'Dam',
  settlement: 'Town',
  establishment: 'Camp, resort or business',
  other: 'Other',
};

/**
 * Where a landmark row came from. `osm` and `gnis` are the ETL; `corpus` is a name the community's
 * emails supplied that no catalog had; `moderator` is a point a moderator dropped on the lake editor;
 * `proposal` is a skater's ask a moderator approved.
 */
export const LANDMARK_SOURCES = ['osm', 'gnis', 'corpus', 'moderator', 'proposal'] as const;
export type LandmarkSource = (typeof LANDMARK_SOURCES)[number];

/** How many aliases one landmark keeps. The corpus's worst case is five spellings of one bay. */
export const MAX_LANDMARK_ALIASES = 12;

/**
 * The most landmarks one body holds, **bounded at the write** (the A07b lens): the ETL refuses a row
 * past it and a moderator is told, so `listForBody` can `take` this many and know it has them all.
 * Champlain's GNIS box alone holds ~400 island, cape and bay points; this leaves room for the OSM
 * streams, bridges and shore establishments on top of them.
 */
export const MAX_LANDMARKS_PER_BODY = 1_500;

/** One catalog source's candidate count on a run — `vt.osm`, `ny.gnis`. */
export interface LandmarkSourceCount {
  source: string;
  count: number;
}

/**
 * How far a source's count may fall below the deployment's last accepted load and still vouch. A
 * month of real catalog edits moves a state's named landmarks by well under this; a truncated extract
 * loses far more. Tight on purpose — a false alarm costs the operator `--accept-source-drop`, a miss
 * costs the lake its labels.
 */
export const MAX_LANDMARK_SOURCE_SHRINK = 0.03;

/** What a run's sources say against the deployment's bar, split by what an operator may excuse. */
export interface LandmarkSourceCheck {
  /**
   * What no word excuses: no bar yet (the first complete load only sets it), no counts from the run,
   * a source that read nothing. Each is a run that cannot know what it is missing.
   */
  blocking: string[];
  /**
   * A source more than {@link MAX_LANDMARK_SOURCE_SHRINK} under the bar, or one the bar has that the
   * run did not read (a state left out, a key renamed) — `--accept-source-drop` excuses these, and
   * only these sources' bars then move down.
   */
  shrinks: { source: string; reason: string }[];
}

/**
 * Can a run's sources vouch that its list is complete (D202)? A run retires the catalog rows it no
 * longer places, so a truncated or empty extract (an osmium run cut short, a half-downloaded GNIS
 * file) must never read as removals. Measured against the **bar this deployment accepted**
 * (`nextLandmarkSourceBar`), never against a transform that was not loaded.
 */
export function landmarkSourceCheck(
  sources: readonly LandmarkSourceCount[] | undefined,
  baseline: readonly LandmarkSourceCount[] | undefined,
): LandmarkSourceCheck {
  const blocking: string[] = [];
  const shrinks: LandmarkSourceCheck['shrinks'] = [];
  if (!sources || sources.length === 0) {
    return { blocking: ['the run did not say what its sources read'], shrinks };
  }
  if (!baseline) blocking.push('no complete load has been accepted on this deployment yet');
  for (const { source, count } of sources) {
    if (count === 0) blocking.push(`${source}: no candidates`);
  }
  const read = new Map(sources.map((s) => [s.source, s.count]));
  for (const { source, count: bar } of baseline ?? []) {
    const now = read.get(source);
    if (now === undefined) shrinks.push({ source, reason: `${source}: not read this run` });
    else if (now > 0 && now < bar * (1 - MAX_LANDMARK_SOURCE_SHRINK)) {
      const pct = Math.round((1 - now / bar) * 100);
      shrinks.push({
        source,
        reason: `${source}: ${now} candidates, ${pct}% under the accepted ${bar}`,
      });
    }
  }
  return { blocking, shrinks };
}

/** Every reason a check gives, blocks first — what the loader prints. */
export function landmarkSourceReasons(check: LandmarkSourceCheck): string[] {
  return [...check.blocking, ...check.shrinks.map((s) => s.reason)];
}

/** May a complete load retire? Nothing blocking, and any shrink excused by the operator. */
export function landmarkSourcesVouch(check: LandmarkSourceCheck, acceptShrink: boolean): boolean {
  return check.blocking.length === 0 && (check.shrinks.length === 0 || acceptShrink);
}

/**
 * The bar after an accepted load: each source's **highest** accepted count, so the bar never drifts
 * down in steps each under the margin — a slow real decline surfaces as a shrink once it passes the
 * margin. Only a shrink the operator excused (`acceptShrink`) moves down, to what the run read, and
 * an excused unread source leaves the bar; every other source keeps its highest count.
 */
export function nextLandmarkSourceBar(
  sources: readonly LandmarkSourceCount[],
  baseline: readonly LandmarkSourceCount[] | undefined,
  check: LandmarkSourceCheck,
  acceptShrink: boolean,
): LandmarkSourceCount[] {
  const excused = new Set(acceptShrink ? check.shrinks.map((s) => s.source) : []);
  const read = new Map(sources.map((s) => [s.source, s.count]));
  const bar = new Map((baseline ?? []).map((s) => [s.source, s.count]));
  const next = sources.map(({ source, count }) => ({
    source,
    count: excused.has(source) ? count : Math.max(count, bar.get(source) ?? 0),
  }));
  for (const [source, count] of bar) {
    if (!read.has(source) && !excused.has(source)) next.push({ source, count });
  }
  return next;
}

/**
 * The per-lake brake on a complete load's drops (D202): a body about to lose more than half its live
 * catalog rows, and more than {@link DROP_BRAKE_MIN} of them, holds them instead. Whatever the cause —
 * an extract that read short in one corner, a shore redrawn so the matcher places its landmarks
 * elsewhere — a lake does not lose most of its labels in one run without an operator saying so.
 */
export const DROP_BRAKE_MIN = 10;

export function landmarkDropsHeld(dropping: number, catalogLive: number): boolean {
  return dropping > DROP_BRAKE_MIN && dropping * 2 > catalogLive;
}

/**
 * How far apart two sightings of one place, by name, may be — per kind, because a place's size is.
 * An island's GNIS point and its OSM interior sit within a kilometer; a passage's GNIS point and its
 * OSM line's middle can be five apart, a bay's head and its node two, a delta's mouths two. One table
 * for every path that asks "is this the same place?" — the ETL's merge, the import's upsert and a
 * moderator's duplicate check — so the three cannot answer it three ways.
 */
export const LANDMARK_SAME_PLACE_RADIUS_M: Readonly<Record<LandmarkKind, number>> = {
  island: 1_000,
  point: 1_000,
  beach: 1_000,
  bay: 2_000,
  narrows: 5_000,
  waterway: 2_000,
  bridge: 1_000,
  marina: 1_000,
  lighthouse: 1_000,
  dam: 1_000,
  settlement: 1_000,
  establishment: 500,
  other: 1_000,
};

/** A landmark as the same-place rule sees it: what it is, where, and every name it answers to. */
export interface LandmarkIdentity {
  kind: LandmarkKind;
  point: LatLng;
  names: readonly string[];
}

/**
 * Are these two the same place? Kinds that agree (`other` agrees with anything — a GNIS "Bar" and
 * an OSM rock are often one shoal), any name of one folding to any name of the other, and within the
 * larger of their kinds' {@link LANDMARK_SAME_PLACE_RADIUS_M}. Two Cedar Islands at opposite ends of
 * Champlain are two places; a village and a point both called Long Point are two kinds of place.
 */
export function landmarksAreSamePlace(a: LandmarkIdentity, b: LandmarkIdentity): boolean {
  if (a.kind !== b.kind && a.kind !== 'other' && b.kind !== 'other') return false;
  // The distance before the names: it is the cheap test, and the queue asks this of every ask
  // against every landmark on a lake — most of them far away.
  const radius = Math.max(
    LANDMARK_SAME_PLACE_RADIUS_M[a.kind],
    LANDMARK_SAME_PLACE_RADIUS_M[b.kind],
  );
  const near = haversineMeters(a.point, b.point) <= radius;
  if (!near) return false;
  const keys = new Set(a.names.map(landmarkNameKey));
  return b.names.some((n) => keys.has(landmarkNameKey(n)));
}

/** A skater's ask for a landmark (D202, `name_landmark`): the names it goes by, and the spot marked. */
export interface LandmarkAsk {
  names: readonly string[];
  coord: LatLng;
}

/** An ask as the same-place rule sees it — it has no kind, so it agrees with any (`other`'s radius). */
function askIdentity(ask: LandmarkAsk): LandmarkIdentity {
  return { kind: 'other', point: ask.coord, names: ask.names };
}

/**
 * Is this ask for this landmark — a name of one folding to a name of the other, *and* the same place
 * by {@link landmarksAreSamePlace}? A name alone is not enough: Champlain has two Long Points, and
 * a landmark at one answers nobody who marked the other (Greptile P1 on #84).
 */
export function landmarkAnswersAsk(
  landmark: { kind: LandmarkKind; point: LatLng; name: string; aliases: readonly string[] },
  ask: LandmarkAsk,
): boolean {
  return landmarksAreSamePlace(
    { kind: landmark.kind, point: landmark.point, names: [landmark.name, ...landmark.aliases] },
    askIdentity(ask),
  );
}

/** Are two asks for one place — one name, marked within the same-place radius of each other? */
export function landmarkAsksAreSamePlace(a: LandmarkAsk, b: LandmarkAsk): boolean {
  return landmarksAreSamePlace(askIdentity(a), askIdentity(b));
}

/**
 * The asks as places, for the lake editor's proposals: each ask, oldest first, joins the oldest
 * place whose **first** ask it is the same place as, else starts one. The first ask stands for its
 * place — its spot is where the editor flies, its id what a decision is made on — and a decision
 * closes every open ask that is the same place as it (`openSiblings`). An ask within reach of two
 * places' first asks is listed under the older and answered by whichever is decided first: by the
 * rule it is the same place as either.
 */
export function groupLandmarkAsks<T extends LandmarkAsk>(asks: readonly T[]): T[][] {
  const places: T[][] = [];
  for (const ask of asks) {
    const place = places.find((p) => landmarkAsksAreSamePlace(p[0] as T, ask));
    if (place) place.push(ask);
    else places.push([ask]);
  }
  return places;
}

/** The keys a list of names folds to (`landmarkNameKey`), a name that folds to nothing dropped. */
function landmarkNameKeys(names: readonly string[]): Set<string> {
  return new Set(names.map(landmarkNameKey).filter((k) => k.length > 0));
}

/**
 * Do two lists of names share a landmark's spelling — any name of one folding (`landmarkNameKey`) to
 * any name of the other? The one name rule a proposal's filing, its possible duplicates and a
 * moderator's answer to it all ask, so they cannot disagree about whether two spellings meet.
 */
export function landmarkNamesMeet(a: readonly string[], b: readonly string[]): boolean {
  const keys = landmarkNameKeys(a);
  return b.some((n) => keys.has(landmarkNameKey(n)));
}

/** One lookalike: the thing, and how far it is from the ask. */
export interface LandmarkLookalike<T> {
  item: T;
  meters: number;
}

/**
 * What a proposal looks like without being (D202): the nearest landmark, and the nearest other
 * place's ask, that share one of its names but are **not** the same place by the same-place rule.
 * Either is a possible duplicate a moderator should see before adding: a skater who typed "Grand
 * Isle" 3 km from its label may mean the island, and two skaters' Long Points may be one point
 * marked far apart — or Champlain's two. Never a verdict; the moderator decides, on the map.
 */
export function landmarkAskLookalikes<
  L extends { kind: LandmarkKind; point: LatLng; name: string; aliases: readonly string[] },
  A extends LandmarkAsk,
>(
  ask: LandmarkAsk,
  landmarks: readonly L[],
  otherAsks: readonly A[],
): { landmark?: LandmarkLookalike<L>; ask?: LandmarkLookalike<A> } {
  // Folded once, not per item: the names come before the distance here (a lookalike is far by
  // definition), so every landmark on the lake is name-tested — for every row a queue holds.
  const askKeys = landmarkNameKeys(ask.names);
  const nearest = <T>(
    items: readonly T[],
    pointOf: (t: T) => LatLng,
    namesOf: (t: T) => readonly string[],
    samePlace: (t: T) => boolean,
  ): LandmarkLookalike<T> | undefined => {
    let best: LandmarkLookalike<T> | undefined;
    for (const item of items) {
      if (!namesOf(item).some((n) => askKeys.has(landmarkNameKey(n))) || samePlace(item)) continue;
      const meters = haversineMeters(ask.coord, pointOf(item));
      if (!best || meters < best.meters) best = { item, meters };
    }
    return best;
  };
  const landmark = nearest(
    landmarks,
    (l) => l.point,
    (l) => [l.name, ...l.aliases],
    (l) => landmarkAnswersAsk(l, ask),
  );
  const other = nearest(
    otherAsks,
    (a) => a.coord,
    (a) => a.names,
    (a) => landmarkAsksAreSamePlace(a, ask),
  );
  return { ...(landmark ? { landmark } : {}), ...(other ? { ask: other } : {}) };
}

/** The key two spellings of one landmark share — defined beside `requestNameKey` (`corpusRequests.ts`). */
export { landmarkNameKey } from './corpusRequests';

/**
 * How much a kind weighs when labels compete for the same spot on the map, before the community has
 * said anything. Islands, points, reference bays, narrows and lighthouses are what skaters steer by;
 * a restaurant is a weaker reference even when it stands alone.
 */
const KIND_WEIGHT: Record<LandmarkKind, number> = {
  island: 2,
  point: 2,
  bay: 2,
  narrows: 2,
  lighthouse: 2,
  waterway: 1.5,
  bridge: 1.5,
  marina: 1.5,
  dam: 1.5,
  beach: 1,
  settlement: 1,
  other: 1,
  establishment: 0.5,
};

export interface LandmarkProminenceInput {
  kind: LandmarkKind;
  /** The landmark's own area, for the features OSM draws as polygons (islands, points, beaches). */
  areaSqM?: number;
  /** Messages in the community corpus that name it — the prior. */
  corpusMessages?: number;
  /** Reports whose `where` names it — the evidence that accrues. */
  reportCount?: number;
}

/**
 * A landmark's prominence: a non-negative score where higher wins a crowded spot on the map and a
 * higher place in the sheet's list. The kind is the floor; what the community says and how big the
 * place is raise it. Each term is logarithmic so the fortieth mention is worth less than the second —
 * one very chatty island should not bury every other name on the lake.
 */
export function landmarkProminence(input: LandmarkProminenceInput): number {
  const messages = Math.max(0, input.corpusMessages ?? 0);
  const reports = Math.max(0, input.reportCount ?? 0);
  const area = input.areaSqM ?? 0;
  // Area counts from a hectare up, and stops counting at a square kilometer: past that the label's
  // zoom already comes from the area itself (`landmarkLabelMinZoom`), so the sort need not.
  const areaTerm = area > 10_000 ? Math.min(2, Math.log10(area / 10_000)) : 0;
  return (
    KIND_WEIGHT[input.kind] + 2 * Math.log2(1 + messages) + 2 * Math.log2(1 + reports) + areaTerm
  );
}

/** The zoom band labels live in: never a whole-lake label, never past street detail. */
export const LANDMARK_LABEL_MIN_ZOOM = 11;
export const LANDMARK_LABEL_MAX_ZOOM = 16;

/**
 * How wide, in screen pixels, a place's own footprint must draw before its name earns a label on
 * size alone — about the width of a short word at the label's font size.
 */
const LABEL_FIT_PX = 60;

/** Meters per screen pixel at zoom 0 at the equator, for MapLibre's 512-pixel tiles. */
const METERS_PER_PX_Z0 = 78_271.517;

/**
 * The zoom a landmark's label first appears at: the founder's rule, as arithmetic. A place with a
 * footprint earns its label when it draws big enough to carry one; any place earns it by prominence,
 * one zoom sooner per two points of score. Whichever comes first wins, clamped to the label band.
 *
 * Crowding is the renderer's job, not this function's: labels are symbols with collision on, sorted
 * by prominence, so a lonely name shows at its zoom and a crowded one waits until there is room.
 *
 * **A whole zoom, rounded up.** Both maps hold a label back with a layer `filter`, and MapLibre
 * evaluates a filter's `zoom` at the integer tile zoom — a 12.2 would show at 13, not 12.2. So the
 * threshold is stated as the integer the maps can honor: the first whole zoom at which the place has
 * earned its label, never one before.
 */
export function landmarkLabelMinZoom(input: LandmarkProminenceInput & { lat: number }): number {
  const byProminence = 15 - landmarkProminence(input) / 2;
  let zoom = byProminence;
  if (input.areaSqM !== undefined && input.areaSqM > 0) {
    const cosLat = Math.max(0.1, Math.cos((input.lat * Math.PI) / 180));
    const bySize = Math.log2((METERS_PER_PX_Z0 * cosLat * LABEL_FIT_PX) / Math.sqrt(input.areaSqM));
    zoom = Math.min(zoom, bySize);
  }
  return Math.ceil(Math.min(LANDMARK_LABEL_MAX_ZOOM, Math.max(LANDMARK_LABEL_MIN_ZOOM, zoom)));
}

/**
 * A landmark's name and aliases, cleaned for storage: trimmed, bounded, and the aliases de-duplicated
 * by `landmarkNameKey` with any that only re-spell the name dropped. Returns `null` for a name that
 * is empty or too long — the caller says why, in its own voice.
 */
export function normalizeLandmarkNames(
  name: string,
  aliases: readonly string[] = [],
): { name: string; aliases: string[] } | null {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (!trimmed || trimmed.length > MAX_LANDMARK_NAME_LENGTH) return null;
  const seen = new Set([landmarkNameKey(trimmed)]);
  const kept: string[] = [];
  for (const alias of aliases) {
    const clean = alias.trim().replace(/\s+/g, ' ');
    const key = landmarkNameKey(clean);
    if (!clean || clean.length > MAX_LANDMARK_NAME_LENGTH || !key || seen.has(key)) continue;
    seen.add(key);
    kept.push(clean);
    if (kept.length === MAX_LANDMARK_ALIASES) break;
  }
  return { name: trimmed, aliases: kept };
}

/**
 * How far off a bay a shore landmark may sit and still be *that bay's* — a cape's GNIS point is often
 * a hundred meters up the headland, and a beach's is on the sand, not the water.
 */
export const LANDMARK_SUB_AREA_TOLERANCE_M = 150;

/**
 * A polygon with its holes filled: the water *and* the islands in it. An island in a lake is a hole
 * in the lake's polygon, so "is this island in that lake (or bay)" is containment in *this*, never in
 * the polygon itself. Shared by the bay stamp and the ETL's island rule.
 */
export function filledPolygon(polygon: Polygon | MultiPolygon): MultiPolygon {
  return { type: 'MultiPolygon', coordinates: outerRingsOnly(polygon).map((ring) => [ring]) };
}

/**
 * The bay a landmark belongs to (A09's stamp, for a label). Two rules, in order:
 *
 * 1. **Inside a bay's outer ring, smallest wins** — the report rule (Decision 9), except that holes
 *    are filled. An island in a bay is a *hole* in the bay's polygon, so plain containment would put
 *    every island in open water; an island is in the bay whose water surrounds it.
 * 2. Otherwise **the nearest bay within {@link LANDMARK_SUB_AREA_TOLERANCE_M}**, smaller winning a tie
 *    — a point of land, a beach, a marina on the bay's shore.
 *
 * `null` for a landmark on the open lake, and on the bodies with no bays at all.
 */
export function subAreaForLandmark<T>(
  point: LatLng,
  candidates: readonly (SubAreaCandidate<T> & { bbox?: BBox })[],
): T | null {
  let inside: { ref: T; area: number } | null = null;
  let near: { ref: T; distance: number; area: number } | null = null;
  const probe = { minLat: point.lat, maxLat: point.lat, minLng: point.lng, maxLng: point.lng };
  for (const c of candidates) {
    // A bay whose stored box, grown by the tolerance, misses the point cannot claim it: four
    // comparisons instead of a walk of the bay's outline, for most landmarks × most bays.
    if (c.bbox) {
      const grown = expandBBox(c.bbox, LANDMARK_SUB_AREA_TOLERANCE_M);
      if (
        probe.minLat > grown.maxLat ||
        probe.maxLat < grown.minLat ||
        probe.minLng > grown.maxLng ||
        probe.maxLng < grown.minLng
      ) {
        continue;
      }
    }
    if (pointInPolygon(point, filledPolygon(c.polygon))) {
      if (inside === null || c.surfaceAreaSqM < inside.area) {
        inside = { ref: c.ref, area: c.surfaceAreaSqM };
      }
      continue;
    }
    // Outside the filled outline, the distance to the polygon is the distance to its shore.
    const distance = distanceToShorelineMeters(point, c.polygon);
    if (distance > LANDMARK_SUB_AREA_TOLERANCE_M) continue;
    if (
      near === null ||
      distance < near.distance ||
      (distance === near.distance && c.surfaceAreaSqM < near.area)
    ) {
      near = { ref: c.ref, distance, area: c.surfaceAreaSqM };
    }
  }
  return inside?.ref ?? near?.ref ?? null;
}

/** What a map needs of a landmark to label it — `listForBody`'s view. */
export interface LabelableLandmark {
  name: string;
  kind: LandmarkKind;
  point: LatLng;
  prominence: number;
  minZoom: number;
}

/** How near a put-in that carries a landmark's name must be for the put-in's own label to say it. */
export const LANDMARK_PUT_IN_SAME_PLACE_M = 150;

/**
 * The label layer's features, shared by both maps. A landmark whose name a put-in within
 * {@link LANDMARK_PUT_IN_SAME_PLACE_M} already carries is left out — a town beach that is also the
 * launch is one place on screen, drawn as the launch (A06d owns it), not a marker and a label
 * saying the same words. `sortKey` is the negated prominence, because MapLibre places the lowest
 * key first and the most prominent name should win a crowded spot.
 */
export function landmarkLabelFeatures(
  landmarks: readonly LabelableLandmark[],
  putIns: readonly { coord: LatLng; name?: string }[] = [],
): FeatureCollection<
  Point,
  { name: string; kind: LandmarkKind; minZoom: number; sortKey: number }
> {
  const named = putIns
    .filter((p) => p.name)
    .map((p) => ({ ...p, key: landmarkNameKey(p.name ?? '') }));
  return {
    type: 'FeatureCollection',
    features: landmarks
      .filter((l) => {
        const key = landmarkNameKey(l.name);
        return !named.some(
          (p) => p.key === key && haversineMeters(p.coord, l.point) <= LANDMARK_PUT_IN_SAME_PLACE_M,
        );
      })
      .map((l) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [l.point.lng, l.point.lat] },
        properties: { name: l.name, kind: l.kind, minZoom: l.minZoom, sortKey: -l.prominence },
      })),
  };
}

// ── The corpus's unplaced names (D202) ─────────────────────────────────────────────────────────

/**
 * A name the community's emails use for a place that no landmark answers to — "Apple Island",
 * "Hero's Welcome", "the sea caves" — waiting for a moderator: `open` until it is placed on the map
 * (or filed as another spelling of a landmark that is there), or dismissed with a reason.
 */
export const CORPUS_NAME_STATUSES = ['open', 'placed', 'dismissed'] as const;
export type CorpusNameStatus = (typeof CORPUS_NAME_STATUSES)[number];

/** Why a corpus name is not a landmark — the reasons the triage page offers, most common first. */
export const CORPUS_NAME_DISMISS_REASONS = [
  'not_a_place',
  'a_water_body',
  'outside_region',
  'too_vague',
  'other',
] as const;
export type CorpusNameDismissReason = (typeof CORPUS_NAME_DISMISS_REASONS)[number];

export const CORPUS_NAME_DISMISS_LABELS: Record<CorpusNameDismissReason, string> = {
  not_a_place: 'Not a place (a phrase, an event, a person)',
  a_water_body: 'A lake, pond or river — not a landmark',
  outside_region: 'Outside the five states',
  too_vague: 'Too vague to place',
  other: 'Other',
};

// ─────────────────────────────────────────────────────────────────────────────────────────────────
// A hazard's place line (B03 §11) — "In the Narrows, by Shaker Bridge"
// ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * How far a named landmark may be from a hazard and still be what the hazard is "by", edge to edge
 * (`hazardPlace`): past it, how far off and which way. Tunable.
 *
 * As near as a tap on the lake takes a landmark's name (`LANDMARK_SNAP_M`), so a report and a hazard at
 * one spot are by the same place. It's room for a pin put down by eye, and less than two minutes' walk:
 * whoever gets to the landmark is where they'd look.
 */
export const HAZARD_LANDMARK_RADIUS_M = 150;

/** The end of a river mouth's id, as the landmark load writes it: `osm:way/1#in@44.0213,-73.1002`. */
const MOUTH_ID = /#(?:in|out)@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/;

/**
 * Each place a river meets its lake, where they're apart, whichever its label stands at. The load keeps
 * one row for a river's ends up to two kilometers apart (`LANDMARK_SAME_PLACE_RADIUS_M`), labeled at one of them,
 * and the others are in its ids alone. Empty for anything that isn't a river, and for a brook with the one mouth,
 * wherever a moderator has moved its label to: they moved it because the mouth on file was wrong.
 */
export function mouthsApartOf(row: {
  kind: LandmarkKind;
  point: LatLng;
  externalIds: readonly string[];
}): LatLng[] {
  if (row.kind !== 'waterway') return [];
  const mouths = row.externalIds.flatMap((id) => {
    const at = MOUTH_ID.exec(id);
    return at === null ? [] : [{ lat: Number(at[1]), lng: Number(at[2]) }];
  });
  return areApart(mouths) ? mouths : [];
}

/** Are any two of these too far apart to be "by" the same place? */
export const areApart = (spots: readonly LatLng[]): boolean =>
  spots.some((a, i) =>
    spots.slice(i + 1).some((b) => haversineMeters(a, b) > HAZARD_LANDMARK_RADIUS_M),
  );

/** The nearest of `landmarks` to `point` within `radiusM`, or `undefined`; ties keep the first. */
export function nearestLandmarkWithin<L extends { point: LatLng }>(
  point: LatLng,
  landmarks: readonly L[],
  radiusM: number,
): L | undefined {
  let best: L | undefined;
  let bestM = Number.POSITIVE_INFINITY;
  for (const l of landmarks) {
    const m = haversineMeters(point, l.point);
    if (m <= radiusM && m < bestM) {
      best = l;
      bestM = m;
    }
  }
  return best;
}

/**
 * "In Mascoma North", "In the Narrows": a bay's name with more to come after it. The name alone, then how far
 * off a landmark is, would say how far off the *bay* is.
 */
export const inBay = (bay: string): string => `In ${bay.replace(/^The\s/, 'the ')}`;

/**
 * Where a hazard is, in the lake's own words, from data that already exists: its bay's name and the
 * nearest named landmark — `"In the Narrows, by Shaker Bridge"`, `"The Narrows"`, `"By Shaker Bridge"`.
 * A landmark that *is* the bay by name is said once. `undefined` when neither exists: no line beats
 * an invented one. A place, never a verdict about the ice there (D3).
 */
export function hazardPlaceLine(parts: {
  subAreaName?: string;
  landmarkName?: string;
}): string | undefined {
  const bay = parts.subAreaName?.trim() || undefined;
  let landmark = parts.landmarkName?.trim() || undefined;
  if (bay && landmark && bay.toLowerCase() === landmark.toLowerCase()) landmark = undefined;
  if (bay && landmark) return `${inBay(bay)}, by ${landmark}`;
  if (bay) return bay;
  if (landmark) return `By ${landmark}`;
  return undefined;
}
