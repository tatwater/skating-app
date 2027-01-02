/**
 * The pure half of `SkaterMap`: turning the rows the queries return into what the map draws — the
 * label models, the hazard marks, the bay names' angles, and what a click landed on. No map library
 * and no React, so every rule here has a test.
 */

import {
  type BBox,
  bboxIntersects,
  clipFootprintToBody,
  type HazardShape,
  type HazardToTell,
  type HazardType,
  healingBadge,
  isPassageMarker,
  type MapRow,
  polygonBBox,
  representativePoint,
  type Units,
  walkDistance,
} from '@skating/core';
import type { MapKeyKind } from '@/components/kit/map-key';
import type { HazardTone } from '@/components/kit/map-marks';
import {
  LABEL_DOT_RADIUS,
  type LabelPlacement,
  labelPriority,
  labelSlug,
  MAX_LAKE_LABELS,
  type Point,
  type RecentCount,
} from '@/lib/lakeLabelLayout';
import { type MappableSubArea, subAreasToFeatureCollection } from '@/lib/waterMap';
import type { HazardStory } from '../panels/panelTime';

export interface LatLngLike {
  lat: number;
  lng: number;
}

/** The fields of a map row the labels read (B01-3x: rows, not bodies). */
export type LabelableBody = Pick<MapRow, 'id' | 'name' | 'standing' | 'anchor' | 'surfaceAreaSqM'>;

/** A stored body as the focused-lake read returns it: no map row, its own points. */
export interface AnchorableBody {
  interiorPoint?: LatLngLike;
  representativePoint?: LatLngLike;
  centroid: LatLngLike;
}

/**
 * Where a body's label dot goes: a map row's `anchor`, which the server cut by the rule a stored body
 * is read by here — its interior point (the spot on the water farthest from any shore), never
 * `centroid`, which is Turf's `pointOnFeature` and lands on the shoreline of a curved lake.
 *
 * Takes the stored body too, because the focused lake's put-in names are placed against it and it is
 * a `waterBodies.get` read, not a row: one rule, whichever shape asks.
 */
export function labelAnchor(body: Pick<LabelableBody, 'anchor'> | AnchorableBody): LatLngLike {
  if ('anchor' in body) return body.anchor;
  return body.interiorPoint ?? body.representativePoint ?? body.centroid;
}

/** Open bounties per body, from `bounties.listOpen`'s rows (each person's ask is its own row). */
export function bountyCountsByBody(
  bounties: readonly { waterBodyId: string }[] | undefined,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const b of bounties ?? []) counts.set(b.waterBodyId, (counts.get(b.waterBodyId) ?? 0) + 1);
  return counts;
}

/**
 * Each asked body's recent-report count, from `reports.recentCountsForBodies`. Every asked id gets an
 * entry, so a missing one means "not read yet" and its label holds its slug back rather than claiming
 * "No recent reports" before it knows. Viewer-free by design: a block never hides a report, so it
 * never changes a count (D13).
 */
export function reportCountsByBody(
  counts: Readonly<Record<string, RecentCount>> | undefined,
  askedIds: readonly string[],
): ReadonlyMap<string, RecentCount> | undefined {
  if (counts === undefined) return undefined;
  return new Map(askedIds.map((id) => [id, counts[id] ?? { count: 0, capped: false }]));
}

/**
 * The hazards the map draws: the open lake's from its own read, every other lake's from the
 * viewport read, so the region is never silently hazard-free (D3). While the open lake's read is
 * loading, its viewport rows stand in, so a lake never blinks to empty. `focusIds` names the open
 * lake both ways (the id it was opened by and its survivor's), so one hazard is never drawn twice.
 * A capped viewport read (`truncated`) still draws every row it has — and nothing reads the map's
 * hazard-free stretches as clear ice.
 */
export function mergeHazards<H extends { waterBodyId: string }>(
  focused: readonly H[] | undefined,
  inViewport: readonly H[] | undefined,
  focusIds: ReadonlySet<string>,
): H[] {
  const around = inViewport ?? [];
  const isFocus = (h: H) => focusIds.has(h.waterBodyId);
  const own = focusIds.size === 0 ? [] : (focused ?? around.filter(isFocus));
  return [...own, ...around.filter((h) => !isFocus(h))];
}

/**
 * The walk's label, "0.3 mi on foot" (board 1.5), rounded as the sentence on the lake's page is.
 * `undefined` for a walk with no length to state.
 */
export function walkLabel(meters: number | undefined, units: Units = 'us'): string | undefined {
  if (meters === undefined || !Number.isFinite(meters) || meters <= 0) return undefined;
  return `${walkDistance(meters, units)} on foot`;
}

/** The walk lines with their labels, for the approach source's symbol layer. */
export function withWalkLabels(
  fc: GeoJSON.FeatureCollection,
  units: Units = 'us',
): GeoJSON.FeatureCollection {
  return {
    ...fc,
    features: fc.features.map((f) => {
      const label = walkLabel(f.properties?.meters as number | undefined, units);
      return label ? { ...f, properties: { ...f.properties, walkLabel: label } } : f;
    }),
  };
}

export interface LakeLabelModel {
  id: string;
  name: string;
  anchor: LatLngLike;
  /** `null` while the counts load. */
  slug: string | null;
  favorite: boolean;
  openBounties: number;
  inactive: boolean;
  /** Receded: a body the weather filter didn't match, or one this viewer flagged (D166, A06f). */
  dim: boolean;
  priority: number;
}

export interface LabelInputs {
  favoriteIds: ReadonlySet<string>;
  bountyCounts: ReadonlyMap<string, number>;
  /** Recent-report counts per body; a body with no entry hasn't been read yet. */
  reportCounts: ReadonlyMap<string, RecentCount> | undefined;
  dimmedIds: ReadonlySet<string>;
  /** The focused lake: it *is* the view, so it carries no label (mock `mascomaOverlay`). */
  focusId: string | null;
  /** Whether the favorites layer is on: off, a star isn't drawn and doesn't lift a label's rank. */
  showFavorites: boolean;
  now: number;
  timeZone?: string;
  limit?: number;
}

/**
 * The labeled set, highest priority first and capped: unnamed water has no label to draw, and the
 * cap is also what bounds the report-count read to a handful of bodies per view.
 */
export function buildLakeLabels(
  bodies: readonly LabelableBody[],
  inputs: LabelInputs,
): LakeLabelModel[] {
  const {
    favoriteIds,
    bountyCounts,
    reportCounts,
    dimmedIds,
    focusId,
    showFavorites,
    now,
    timeZone,
  } = inputs;
  const models = bodies
    .filter((body) => body.name.length > 0 && body.id !== focusId)
    .map((body) => {
      const inactive = body.standing !== 'active';
      const favorite = showFavorites && favoriteIds.has(body.id);
      const openBounties = bountyCounts.get(body.id) ?? 0;
      const recent = reportCounts?.get(body.id);
      return {
        id: body.id,
        name: body.name,
        anchor: labelAnchor(body),
        slug: labelSlug({ inactive, recent, now, timeZone }),
        favorite,
        openBounties,
        inactive,
        dim: dimmedIds.has(body.id),
        priority: labelPriority({
          favorite,
          openBounties,
          recentReports: recent?.count ?? 0,
          inactive,
          surfaceAreaSqM: body.surfaceAreaSqM,
        }),
      };
    });
  models.sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : 1));
  return models.slice(0, inputs.limit ?? MAX_LAKE_LABELS);
}

/** Which bodies' report counts to read: the labeled set before counts arrive, sorted so the key is stable. */
export function labelCountIds(
  bodies: readonly LabelableBody[],
  inputs: Omit<LabelInputs, 'reportCounts' | 'now'>,
): string[] {
  return buildLakeLabels(bodies, { ...inputs, reportCounts: undefined, now: 0 })
    .map((label) => label.id)
    .sort();
}

// ── Hazard marks ──────────────────────────────────────────────────────────────────────────────

/** A hazard mark's face, as the kit's marks draw it. */
export type { HazardTone };

export interface HazardMarkModel {
  id: string;
  hazardType: string;
  lng: number;
  lat: number;
  tone: HazardTone;
  provisional: boolean;
  /** What the last answer about a crossing said of it, in the words of its page: it's gotten worse, or closed. */
  answered?: string;
  /** Every pin folded into this one hazard, when there are more than its own. */
  memberIds?: readonly string[];
  /** The lake it's on, the kind of shape it was drawn as and when it was seen: what tells two apart. */
  bodyId?: string;
  geometryKind?: string;
  seen?: HazardStory;
  /** Where it is and what was drawn, for a list to tell it from another of its kind. */
  tell?: Omit<HazardToTell, 'id' | 'type'>;
}

/**
 * The face a hazard wears on every map: by its kind, and by what was last said of it. A crossing somebody
 * has since called dicey or closed never looks like one nobody has.
 */
export function hazardTone({
  passage,
  healing,
  dicey,
  disputed,
}: {
  passage: boolean;
  healing: boolean;
  dicey: boolean;
  disputed: boolean;
}): HazardTone {
  if (passage) return dicey || disputed ? 'dicey' : 'passage';
  return healing ? 'healing' : 'danger';
}

/** The same, from a row. */
export const hazardRowTone = (h: { type: HazardType; healingState?: string }): HazardTone => {
  const unsafe = h.healingState === 'healing_unsafe';
  const disputed = h.healingState === 'disputed';
  return hazardTone({
    passage: isPassageMarker(h.type),
    healing: unsafe,
    dicey: unsafe,
    disputed,
  });
};

/** What a mark takes from its hazard's row that the drawn shape doesn't carry. */
export interface HazardMarkRow extends HazardStory {
  _id: string;
  waterBodyId: string;
  geometryKind: string;
  subAreaName?: string;
  bbox?: BBox;
  geometry?: unknown;
  /** What the lake left of it: how a stretch of shore is known for one, wherever its size is said. */
  clippedFootprint?: unknown;
  radiusMeters?: number;
}

/** Whether any of `marks` can be seen in `view`: its mark, or some of the ice it was drawn over. */
export function hazardsInView(
  marks: readonly Pick<HazardMarkModel, 'id' | 'lng' | 'lat'>[],
  shapes: GeoJSON.FeatureCollection,
  view: BBox,
): boolean {
  if (marks.some(({ lng, lat }) => bboxIntersects(boxAt(lng, lat), view))) return true;
  const ids = new Set(marks.map(({ id }) => id));
  const pane: GeoJSON.Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [view.minLng, view.minLat],
        [view.maxLng, view.minLat],
        [view.maxLng, view.maxLat],
        [view.minLng, view.maxLat],
        [view.minLng, view.minLat],
      ],
    ],
  };
  return shapes.features.some(({ geometry, properties }) => {
    if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') return false;
    if (!ids.has(String(properties?.hazardId))) return false;
    // With none of it in, as with all of it, there's no cut: and all of it in has its mark in too.
    return (
      bboxIntersects(polygonBBox(geometry), view) && clipFootprintToBody(geometry, pane) !== null
    );
  });
}

const boxAt = (lng: number, lat: number): BBox => ({
  minLng: lng,
  maxLng: lng,
  minLat: lat,
  maxLat: lat,
});

/**
 * One mark per drawn footprint, at a point on it — so a cluster of duplicates (D80) gets one mark,
 * as it gets one outline. A degenerate footprint has no point to stand on and draws no mark; its
 * outline still draws, so it isn't lost.
 */
export function hazardMarksFrom(
  fc: GeoJSON.FeatureCollection,
  rows: readonly HazardMarkRow[] = [],
): HazardMarkModel[] {
  const byId = new Map(rows.map((row) => [row._id, row]));
  const marks: HazardMarkModel[] = [];
  for (const feature of fc.features) {
    const props = feature.properties ?? {};
    const geometry = feature.geometry;
    if (geometry?.type !== 'Polygon' && geometry?.type !== 'MultiPolygon') continue;
    let at: LatLngLike;
    try {
      at = representativePoint(geometry);
    } catch {
      continue;
    }
    const row = byId.get(String(props.hazardId));
    marks.push({
      id: String(props.hazardId),
      hazardType: String(props.hazardType ?? ''),
      lng: at.lng,
      lat: at.lat,
      tone: hazardTone({
        passage: props.passage === true,
        healing: props.healing === true,
        dicey: props.dicey === true,
        disputed: props.disputed === true,
      }),
      provisional: props.provisional === true,
      ...(props.disputed || props.dicey
        ? { answered: props.disputed ? 'Disputed' : healingBadge(props.hazardType as HazardType) }
        : {}),
      ...(Array.isArray(props.memberIds) ? { memberIds: props.memberIds.map(String) } : {}),
      ...(row
        ? {
            bodyId: row.waterBodyId,
            geometryKind: row.geometryKind,
            seen: row,
            tell: {
              subAreaName: row.subAreaName,
              bbox: row.bbox,
              ...(row.geometry ? { shape: row as unknown as HazardShape } : {}),
              clippedFootprint: row.clippedFootprint,
            },
          }
        : {}),
    });
  }
  return marks;
}

/** The space a hazard mark takes, halo and selection brackets included — what a label must keep off. */
export const HAZARD_MARK_EXTENT = 16;

/** A mark's box in map px, for the label layout's obstacles. */
export function markObstacle(x: number, y: number, half = HAZARD_MARK_EXTENT) {
  return { left: x - half, top: y - half, right: x + half, bottom: y + half };
}

/** The dot's radius, re-exported for the label component so the two can't disagree. */
export { LABEL_DOT_RADIUS };

/** A hazard's key entry by its tone. */
export const HAZARD_KEY_KIND: Readonly<Record<HazardTone, MapKeyKind>> = {
  danger: 'hazard',
  healing: 'healing',
  passage: 'passage',
  dicey: 'dicey',
};

/**
 * What the region map's key lists: only the kinds it is drawing right now. The community tracks'
 * marks (`tracks`) and one report's own line (`track`) are different marks, so each keys its own.
 */
export function skaterMapKeyKinds(shown: {
  putIns: boolean;
  cams?: boolean;
  hazards: readonly Pick<HazardMarkModel, 'tone'>[];
  tracks: boolean;
  track?: boolean;
}): MapKeyKind[] {
  const kinds = new Set<MapKeyKind>();
  if (shown.putIns) kinds.add('putIn');
  if (shown.cams) kinds.add('cam');
  for (const h of shown.hazards) kinds.add(HAZARD_KEY_KIND[h.tone]);
  if (shown.tracks) kinds.add('trackMarks');
  if (shown.track) kinds.add('track');
  return [...kinds];
}

// ── Bays ──────────────────────────────────────────────────────────────────────────────────────

/**
 * The angle a bay's name runs at, degrees clockwise from east: the long axis of its outline
 * (principal axis of the vertices, longitude scaled by the latitude's cosine so it's measured on the
 * ground, not in degrees). Folded to ±90° so a name never reads upside down; 0 for a nearly round
 * shape, which has no long axis to follow.
 */
export function bayLabelAngle(polygon: GeoJSON.Geometry): number {
  const rings =
    polygon.type === 'Polygon'
      ? [polygon.coordinates[0] ?? []]
      : polygon.type === 'MultiPolygon'
        ? polygon.coordinates.map((p) => p[0] ?? [])
        : [];
  // The closing vertex repeats the first; counting it twice would tilt a square.
  const pts = rings.flatMap((ring) => {
    const [first, last] = [ring[0], ring[ring.length - 1]];
    const closed = ring.length > 1 && first?.[0] === last?.[0] && first?.[1] === last?.[1];
    return closed ? ring.slice(0, -1) : ring;
  });
  if (pts.length < 3) return 0;
  const meanLat = pts.reduce((s, p) => s + (p[1] ?? 0), 0) / pts.length;
  const k = Math.cos((meanLat * Math.PI) / 180);
  const xs = pts.map((p) => (p[0] ?? 0) * k);
  const ys = pts.map((p) => p[1] ?? 0);
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  xs.forEach((x, i) => {
    const dx = x - mx;
    const dy = (ys[i] as number) - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  });
  // Nearly round (the two axes within 5% of each other) has no long axis to follow.
  const spread = Math.hypot((sxx - syy) / 2, sxy);
  const scale = (sxx + syy) / 2;
  if (scale === 0 || spread / scale < 0.05) return 0;
  // The axis's angle north of east; screen y runs down, so clockwise is its negative.
  const theta = (0.5 * Math.atan2(2 * sxy, sxx - syy) * 180) / Math.PI;
  const screen = -theta;
  const folded = screen > 90 ? screen - 180 : screen < -90 ? screen + 180 : screen;
  return Math.round(folded * 10) / 10 || 0;
}

/** Sub-area features (`subAreasToFeatureCollection`'s) with each label point's angle stamped on it. */
export function withBayAngles(fc: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
  const angles = new Map<string, number>();
  for (const f of fc.features) {
    if (f.properties?.label !== true && f.geometry) {
      angles.set(String(f.properties?._id), bayLabelAngle(f.geometry));
    }
  }
  return {
    type: 'FeatureCollection',
    features: fc.features.map((f) =>
      f.properties?.label === true
        ? {
            ...f,
            properties: { ...f.properties, angle: angles.get(String(f.properties._id)) ?? 0 },
          }
        : f,
    ),
  };
}

/**
 * The bays to draw: those the viewport found, and the one whose page is open whether or not it did,
 * marked `chosen` so its name is the one that shows.
 */
export function bayFeatures(
  inView: readonly MappableSubArea[],
  chosen: Omit<MappableSubArea, 'waterBodyId'> | null,
  waterBodyId: string,
): GeoJSON.FeatureCollection {
  const others = inView.filter((bay) => bay._id !== chosen?._id);
  const fc = subAreasToFeatureCollection(chosen ? [{ ...chosen, waterBodyId }, ...others] : others);
  if (!chosen) return fc;
  return {
    ...fc,
    features: fc.features.map((f) =>
      f.properties?._id === chosen._id
        ? { ...f, properties: { ...f.properties, chosen: true } }
        : f,
    ),
  };
}

// ── Clicks ────────────────────────────────────────────────────────────────────────────────────

/** A rendered feature as far as a click needs it. */
export interface RenderedHit {
  source?: string;
  sourceLayer?: string;
  layerId?: string;
  properties?: Record<string, unknown> | null;
}

/**
 * Whether a click landed on the basemap's water with none of ours over it: the request-a-lake cue.
 * The request flow resolves the coordinate server-side (a dormant body under it is reachable), so
 * this only has to say "water we don't list".
 */
export function isUnlistedWater(hits: readonly RenderedHit[], ourWaterSource = 'water'): boolean {
  if (hits.some((h) => h.source === ourWaterSource)) return false;
  return hits.some((h) => h.sourceLayer === 'water' || h.layerId === 'water');
}

/** The first hit's string property, or `undefined`. */
export function hitProperty(hits: readonly RenderedHit[], key: string): string | undefined {
  for (const hit of hits) {
    const value = hit.properties?.[key];
    if (typeof value === 'string') return value;
  }
  return undefined;
}

// ── What a finger meant ───────────────────────────────────────────────────────────────────────

/**
 * How far off a target a finger may land and still mean it, px: half a 44 px touch target, so a
 * pond drawn at any size is one.
 */
export const TOUCH_SLOP = 22;

/** The distance from a point to a box, `0` inside it. */
function toRect(p: Point, box: { left: number; top: number; right: number; bottom: number }) {
  return Math.hypot(
    Math.max(box.left - p.x, 0, p.x - box.right),
    Math.max(box.top - p.y, 0, p.y - box.bottom),
  );
}

/**
 * The label whose words are at a point, or the nearest within `slop` of it. A label names a lake, so
 * pressing the name opens it. Its dot isn't asked: the dot is on the water, which answers for
 * itself.
 */
export function labelAt(
  placed: ReadonlyMap<string, LabelPlacement>,
  point: Point,
  slop = 0,
): string | undefined {
  let best: string | undefined;
  let bestDistance = slop;
  for (const [id, { lockup }] of placed) {
    const distance = toRect(point, lockup);
    if (distance > bestDistance || (best !== undefined && distance === bestDistance)) continue;
    best = id;
    bestDistance = distance;
  }
  return best;
}

/** The point on a segment nearest `p`. */
function onSegment(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / length;
  const at = Math.min(Math.max(t, 0), 1);
  return { x: a.x + at * dx, y: a.y + at * dy };
}

/**
 * Of the water drawn around a press, the body whose shore is nearest it, within `slop`, and where
 * on its shore. For a press that landed on none of them: one that landed on a lake is that lake's,
 * whatever is nearby.
 */
export function nearestBody(
  features: readonly {
    properties?: Record<string, unknown> | null;
    geometry: GeoJSON.Geometry;
  }[],
  project: (lngLat: [number, number]) => Point,
  point: Point,
  slop: number = TOUCH_SLOP,
): { id: string; shore: Point } | undefined {
  let best: { id: string; shore: Point } | undefined;
  let bestDistance = slop;
  for (const { properties, geometry } of features) {
    const id = properties?._id;
    if (typeof id !== 'string') continue;
    const polygons =
      geometry.type === 'Polygon'
        ? [geometry.coordinates]
        : geometry.type === 'MultiPolygon'
          ? geometry.coordinates
          : [];
    for (const ring of polygons.flat()) {
      const shore = ring.map(([lng, lat]) => project([lng as number, lat as number]));
      for (let i = 1; i < shore.length; i++) {
        const at = onSegment(point, shore[i - 1] as Point, shore[i] as Point);
        const distance = Math.hypot(point.x - at.x, point.y - at.y);
        if (distance <= bestDistance) {
          best = { id, shore: at };
          bestDistance = distance;
        }
      }
    }
  }
  return best;
}

/** How often the way between a press and a shore is looked at, px. */
const LOOK_EVERY = 4;

/**
 * Whether it's water all the way from a press to a shore: then the water pressed is that lake's, drawn
 * a little wider than ours (the map rounds a pond off at a region's zoom). With land between, it's a
 * lake of its own.
 */
export function waterBetween(press: Point, shore: Point, isWater: (at: Point) => boolean): boolean {
  const steps = Math.ceil(Math.hypot(shore.x - press.x, shore.y - press.y) / LOOK_EVERY);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (!isWater({ x: press.x + t * (shore.x - press.x), y: press.y + t * (shore.y - press.y) })) {
      return false;
    }
  }
  return true;
}
