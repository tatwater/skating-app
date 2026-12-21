/**
 * The community tracks layer: where posted skates went in the last ten days, drawn as a fixed
 * lattice of small marks on the water (D486, amends D58, D59 and D63).
 *
 * The layer used to draw every published path of the season as its own line, faded by its report's
 * freshness. The founder's rulings (2026-12-21): only the last ten days count, the newest strongest,
 * since an older path is "basically useless"; and the layer draws as marks on a fixed lattice
 * whose size carries strength in three hard steps — no lines, no blur.
 *
 * **The D3 rule this layer keeps:** it says where someone went, and nothing about the ice beyond
 * that. A mark lights only where a posted skate passed close to it, so one skate never paints a
 * band wider than about 16 m (the founder's 50 feet: everything within 25 feet of a skater is
 * plain to see on the ice, and a wider band would suggest a stability nobody saw). The finest
 * lattice holds that on the ground (`TRACK_BAND_HALF_WIDTH_M`, tested); the coarser ones only draw
 * zoomed out, where their marks are a single row on screen. An empty lake means no posted skate
 * with a path in the window, never "all clear".
 *
 * Everything here is shared by the server (the window it reads, the weight old phone builds draw as
 * line opacity), the web map and the phone map, so they cannot disagree about how old is too old.
 * The knobs are one settings block, `TRACK_LAYER`.
 *
 * ## The seam
 *
 * `trackMarks` turns the query's tracks into GeoJSON points, one per lit lattice point, each with
 * its lattice `level` and its `step`; `trackMarkLevels` and `trackMarkPaint` are the layer specs,
 * one circle layer per level, the same on both maps. A different mark (a small hexagon sprite, say)
 * changes only the paint and the layer type; the lattice and its steps stay as they are.
 */

import type { LineString, MultiPolygon, Polygon } from 'geojson';
import { SKATE_TIME_FUTURE_TOLERANCE_MS } from './report';
import { PUT_IN_CLIP_M } from './track';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Every knob of the layer, in one place. Starting values, to be tuned once real skates are on it.
 */
export const TRACK_LAYER = {
  // ── Which skates count, and how much ──────────────────────────────────────────────────────────
  /** How far back a skate counts, by its own start time. Older skates are not read at all. */
  windowDays: 10,
  /** A skate counts in full for this long after it started. */
  fullStrengthHours: 48,
  /**
   * What a skate counts for at the very end of the window. `0` fades it to nothing by the cutoff,
   * so nothing pops off the map the moment it turns ten days old.
   */
  endWeight: 0,
  /** The fade's shape between full strength and the cutoff: 1 is linear, above 1 drops off sooner. */
  fadeExponent: 1,
  /**
   * How often a map re-weighs the skates as they age, in minutes, and the step a skate's start is
   * given out to. Hourly is far finer than a ten-day fade can show.
   */
  clockMinutes: 60,

  // ── The lattice ─────────────────────────────────────────────────────────────────────────────
  /** `'hex'`: each row offset by half a step, so the marks sit evenly. `'square'`: a plain grid. */
  latticeShape: 'hex' as 'hex' | 'square',
  /**
   * The lattices' spacings on the ground at `referenceLatitude`, in meters, finest first, each
   * twice the last. The finest is the one that holds the 16 m band; each coarser one takes over as
   * the map zooms out, so the marks stay `minMarkSpacingPx` to twice that apart on screen.
   */
  latticeSpacingsMeters: [8, 16, 32, 64, 128, 256] as readonly number[],
  /**
   * How close a skate must pass to light a lattice point, as a share of the lattice's spacing.
   * Above 1/√3 (0.577) on the hex lattice, so a path never runs through a gap that lights nothing.
   */
  captureRatio: 0.625,
  /** The closest the marks get on screen, in pixels, before the next finer lattice takes over. */
  minMarkSpacingPx: 8,
  /** The farthest apart the finest lattice's marks get on screen before they stop growing. */
  maxMarkSpacingPx: 16,
  /**
   * The latitude the lattices' ground spacings are set at, and the southernmost the band rule
   * holds for: the lattice is fixed on the map's own grid, so its spacing on the ground shrinks
   * further north. South of any lake the app has.
   */
  referenceLatitude: 38,

  // ── The marks ───────────────────────────────────────────────────────────────────────────────
  /**
   * The score a lattice point needs for each of the three steps: the sum, over the distinct skates
   * that passed it, of each skate's recency weight. The first step is any skate at all, so a lake
   * with one recent skate always shows it; a fresh skate alone reaches the second.
   */
  stepThresholds: [0, 0.75, 2] as readonly number[],
  /**
   * Each step's mark radius as a share of the lattice spacing on screen. The largest stays under
   * half, so marks never touch, and under 3/8, which keeps the band rule (`trackLayer.test.ts`).
   */
  markRadiusFractions: [0.16, 0.26, 0.375] as readonly number[],
  /** The marks' opacity. */
  opacity: 0.9,
};

export type TrackLayerSettings = Readonly<typeof TRACK_LAYER>;

/**
 * The founder's band, as a half-width: one skate alone never paints further than this either side
 * of where it went, on the finest lattice (about 50 feet across).
 */
export const TRACK_BAND_HALF_WIDTH_M = 8;

// ── The window ────────────────────────────────────────────────────────────────────────────────

/** `now`, held to the start of its `clockMinutes` step: the clock a map weighs the marks at. */
export function trackLayerClock(now: number, settings: TrackLayerSettings = TRACK_LAYER): number {
  const step = Math.max(1, settings.clockMinutes) * 60_000;
  return Math.floor(now / step) * step;
}

/** The window as a duration. */
export function trackWindowMs(settings: TrackLayerSettings = TRACK_LAYER): number {
  return settings.windowDays * DAY_MS;
}

/** The first instant a skate may start and still count, at `now`. */
export function trackWindowStartMs(
  now: number,
  settings: TrackLayerSettings = TRACK_LAYER,
): number {
  return now - trackWindowMs(settings);
}

/**
 * The last instant a skate may start and count, at `now`: the hour of clock skew a report's skate
 * time is allowed (`SKATE_TIME_FUTURE_TOLERANCE_MS`), and no more. A start further out is a wrong
 * clock or a made-up file; read, it would count in full until ten days past that date and take the
 * top of the newest-first scan.
 */
export function trackWindowEndMs(now: number): number {
  return now + SKATE_TIME_FUTURE_TOLERANCE_MS;
}

/**
 * A skate's start as the tracks layer gives it out: held to the start of its hour (`clockMinutes`).
 * The layer is a public read, and a map only weighs skates by the hour, so the minute someone set
 * out is not the layer's to publish; their report shows it to people signed in.
 */
export function trackPublishedStart(
  startTime: number,
  settings: TrackLayerSettings = TRACK_LAYER,
): number {
  return trackLayerClock(startTime, settings);
}

/**
 * The layer menu's line under "Tracks", with the window's length taken from the settings so the
 * words and the query cannot drift apart.
 */
export function tracksLayerLine(settings: TrackLayerSettings = TRACK_LAYER): string {
  return `Where reports from the last ${settings.windowDays} days skated`;
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

/**
 * How much a skate that started at `startTime` counts at `now`, on 0–1: in full for its first
 * `fullStrengthHours`, then fading to `endWeight` at the end of the window, then nothing at all.
 *
 * Never increases with age. A start in the future (a skewed clock) counts in full. A non-finite
 * input counts for nothing, so a bad row draws nothing rather than drawing at full strength.
 */
export function trackRecencyWeight(
  startTime: number,
  now: number,
  settings: TrackLayerSettings = TRACK_LAYER,
): number {
  const age = now - startTime;
  if (!Number.isFinite(age)) return 0;
  const windowMs = trackWindowMs(settings);
  if (age >= windowMs) return 0;
  const fullMs = Math.min(Math.max(settings.fullStrengthHours, 0) * HOUR_MS, windowMs);
  if (age <= fullMs) return 1;
  const t = (age - fullMs) / (windowMs - fullMs);
  const end = clamp01(settings.endWeight);
  const exponent = settings.fadeExponent > 0 ? settings.fadeExponent : 1;
  return clamp01(end + (1 - end) * (1 - t) ** exponent);
}

// ── The lattice ───────────────────────────────────────────────────────────────────────────────

/** Web Mercator's sphere, which both maps draw on. */
const MERCATOR_RADIUS = 6_378_137;
const DEG = Math.PI / 180;
/** The world's width in Mercator meters, over MapLibre's 512-pixel tile at zoom 0. */
const MERCATOR_METERS_PER_PIXEL_Z0 = (2 * Math.PI * MERCATOR_RADIUS) / 512;
/** The highest zoom the layer's stops run to; past it MapLibre holds the last value. */
export const TRACK_LAYER_MAX_ZOOM = 24;

function toMercator(lng: number, lat: number): [number, number] {
  return [
    MERCATOR_RADIUS * lng * DEG,
    MERCATOR_RADIUS * Math.log(Math.tan(Math.PI / 4 + (lat * DEG) / 2)),
  ];
}

function fromMercator(x: number, y: number): [number, number] {
  return [
    x / MERCATOR_RADIUS / DEG,
    (2 * Math.atan(Math.exp(y / MERCATOR_RADIUS)) - Math.PI / 2) / DEG,
  ];
}

/** Ground meters per screen pixel at a zoom and latitude, on MapLibre's 512-pixel tiles. */
export function metersPerPixel(zoom: number, latitude: number): number {
  return (MERCATOR_METERS_PER_PIXEL_Z0 * Math.cos(latitude * DEG)) / 2 ** zoom;
}

/** A lattice's spacing in Mercator meters: its ground spacing at the reference latitude. */
function mercatorSpacing(level: number, settings: TrackLayerSettings): number {
  const ground = settings.latticeSpacingsMeters[level] ?? Number.NaN;
  return ground / Math.cos(settings.referenceLatitude * DEG);
}

/** A lattice's spacing on the ground at a latitude, in meters. */
export function latticeSpacingMetersAt(
  level: number,
  latitude: number,
  settings: TrackLayerSettings = TRACK_LAYER,
): number {
  return mercatorSpacing(level, settings) * Math.cos(latitude * DEG);
}

/** How close a skate must pass a lattice's point to light it, on the ground, in meters. */
export function captureMeters(level: number, settings: TrackLayerSettings = TRACK_LAYER): number {
  return (settings.latticeSpacingsMeters[level] ?? Number.NaN) * settings.captureRatio;
}

/** One path from the server, as the layer reads it. */
export interface TrackMarkInput {
  path: LineString;
  /**
   * When the skate started. Absent from servers older than the lattice; `opacity` then stands in
   * for the weight.
   */
  startTime?: number;
  /** The server's weight for the skate at the moment it answered: the fallback. */
  opacity: number;
}

export interface TrackMarkProperties {
  /** Which lattice the mark is on: an index into `latticeSpacingsMeters`, 0 the finest. */
  level: number;
  /** How strong the mark is: 1, 2 or 3 (`stepThresholds`). */
  step: number;
}

export interface TrackMarkOptions {
  /**
   * The lake the marks are for. A mark whose point is off the water is not drawn; the shore line
   * may still cross the edge of one beside it.
   */
  water?: Polygon | MultiPolygon | null;
  settings?: TrackLayerSettings;
}

/** A score's step, 0 for none. */
export function trackMarkStep(score: number, settings: TrackLayerSettings = TRACK_LAYER): number {
  let step = 0;
  settings.stepThresholds.forEach((threshold, i) => {
    if (i === 0 ? score > threshold : score >= threshold) step = i + 1;
  });
  return step;
}

interface LatticeGeometry {
  spacing: number;
  rowHeight: number;
  rowOffset: (row: number) => number;
}

function latticeGeometry(level: number, settings: TrackLayerSettings): LatticeGeometry {
  const spacing = mercatorSpacing(level, settings);
  if (settings.latticeShape === 'square') {
    return { spacing, rowHeight: spacing, rowOffset: () => 0 };
  }
  return {
    spacing,
    rowHeight: (spacing * Math.sqrt(3)) / 2,
    rowOffset: (row) => (((row % 2) + 2) % 2 === 1 ? spacing / 2 : 0),
  };
}

function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Every lattice point within the capture distance of one path, on one lattice, as `row,column`
 * keys. Distances are measured in Mercator meters scaled to the ground at each segment's middle,
 * which at a lake's size is the ground distance to well under a percent.
 */
function pointsNearPath(
  coordinates: readonly (readonly number[])[],
  lattice: LatticeGeometry,
  captureGround: number,
  out: Set<string>,
): void {
  let previous: [number, number, number] | null = null;
  for (const c of coordinates) {
    const lng = c[0];
    const lat = c[1];
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat as number) > 85) {
      previous = null;
      continue;
    }
    const [x, y] = toMercator(lng as number, lat as number);
    const here: [number, number, number] = [x, y, lat as number];
    const [ax, ay, alat] = previous ?? here;
    previous = here;
    // Ground meters per Mercator meter at the segment's middle.
    const scale = Math.cos(((alat + here[2]) / 2) * DEG);
    const reach = captureGround / scale;
    const firstRow = Math.ceil((Math.min(ay, y) - reach) / lattice.rowHeight);
    const lastRow = Math.floor((Math.max(ay, y) + reach) / lattice.rowHeight);
    for (let row = firstRow; row <= lastRow; row++) {
      const rowY = row * lattice.rowHeight;
      // The stretch of the segment within `reach` of this row's line, widened by `reach`: every
      // point of the row near the segment lies over it.
      let t0 = 0;
      let t1 = 1;
      if (y !== ay) {
        const ta = (rowY - reach - ay) / (y - ay);
        const tb = (rowY + reach - ay) / (y - ay);
        t0 = Math.max(0, Math.min(ta, tb));
        t1 = Math.min(1, Math.max(ta, tb));
        if (t0 > t1) continue;
      }
      const xa = ax + (x - ax) * t0;
      const xb = ax + (x - ax) * t1;
      const offset = lattice.rowOffset(row);
      const firstCol = Math.ceil((Math.min(xa, xb) - reach - offset) / lattice.spacing);
      const lastCol = Math.floor((Math.max(xa, xb) + reach - offset) / lattice.spacing);
      for (let col = firstCol; col <= lastCol; col++) {
        const px = col * lattice.spacing + offset;
        if (distanceToSegment(px, rowY, ax, ay, x, y) <= reach) out.add(`${row},${col}`);
      }
    }
  }
}

/**
 * The lake as an even-odd point test in Mercator meters, one row at a time: each lattice row's
 * crossings with every ring are found once and kept, so a busy lake's thousands of marks cost a
 * binary search each rather than a walk around the shore.
 */
function waterScanlines(water: Polygon | MultiPolygon): {
  contains: (x: number, y: number) => boolean;
} {
  const rings = (water.type === 'Polygon' ? [water.coordinates] : water.coordinates).flat();
  const edges: [number, number, number, number][] = [];
  for (const ring of rings) {
    let previous: [number, number] | null = null;
    for (const [lng, lat] of ring) {
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      const here = toMercator(lng as number, lat as number);
      if (previous) edges.push([previous[0], previous[1], here[0], here[1]]);
      previous = here;
    }
  }
  const rows = new Map<number, number[]>();
  return {
    contains(x, y) {
      let crossings = rows.get(y);
      if (!crossings) {
        crossings = [];
        for (const [ax, ay, bx, by] of edges) {
          // Half-open, so a vertex on the row is counted once.
          if (ay > y !== by > y) crossings.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
        }
        crossings.sort((a, b) => a - b);
        rows.set(y, crossings);
      }
      let lo = 0;
      let hi = crossings.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((crossings[mid] as number) < x) lo = mid + 1;
        else hi = mid;
      }
      return lo % 2 === 1;
    },
  };
}

/**
 * The layer's marks: on every lattice, each point that a skate in the window passed within the
 * capture distance of, scored by the sum of the recency weights of the distinct skates that did
 * (one skate passing a point twice counts once), and stepped by `stepThresholds`. Weighed at the
 * viewer's own `now`, so a skate fades and leaves on time even when the server's answer is days
 * old.
 *
 * The points lie on a lattice fixed to the map, not to the paths, so the marks hold still as
 * skates come and go, and every point is one the clipped path passed: nothing reaches past what
 * the server sent.
 */
export function trackMarks(
  tracks: readonly TrackMarkInput[],
  now: number,
  options: TrackMarkOptions = {},
): GeoJSON.FeatureCollection<GeoJSON.Point, TrackMarkProperties> {
  const settings = options.settings ?? TRACK_LAYER;
  const weighted = tracks
    .map((t) => ({
      coords: t.path.coordinates,
      weight:
        t.startTime === undefined
          ? clamp01(Number.isFinite(t.opacity) ? t.opacity : 0)
          : trackRecencyWeight(t.startTime, now, settings),
    }))
    .filter((t) => t.weight > 0);
  const features: GeoJSON.Feature<GeoJSON.Point, TrackMarkProperties>[] = [];
  const water = options.water ? waterScanlines(options.water) : null;
  settings.latticeSpacingsMeters.forEach((_, level) => {
    const lattice = latticeGeometry(level, settings);
    const capture = captureMeters(level, settings);
    if (!(lattice.spacing > 0) || !(capture > 0)) return;
    const scores = new Map<string, number>();
    for (const track of weighted) {
      const near = new Set<string>();
      pointsNearPath(track.coords, lattice, capture, near);
      for (const key of near) scores.set(key, (scores.get(key) ?? 0) + track.weight);
    }
    for (const [key, score] of scores) {
      const step = trackMarkStep(score, settings);
      if (step === 0) continue;
      const [row, col] = key.split(',').map(Number) as [number, number];
      const x = col * lattice.spacing + lattice.rowOffset(row);
      const y = row * lattice.rowHeight;
      if (water && !water.contains(x, y)) continue;
      const [lng, lat] = fromMercator(x, y);
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lng, lat] },
        properties: { level, step },
      });
    }
  });
  return { type: 'FeatureCollection', features };
}

// ── Drawing ───────────────────────────────────────────────────────────────────────────────────

/** A lattice's spacing on screen at a zoom, in pixels (the same at every latitude). */
export function latticeSpacingPxAt(
  level: number,
  zoom: number,
  settings: TrackLayerSettings = TRACK_LAYER,
): number {
  return (mercatorSpacing(level, settings) * 2 ** zoom) / MERCATOR_METERS_PER_PIXEL_Z0;
}

function zoomWhereSpacingIs(px: number, level: number, settings: TrackLayerSettings): number {
  return Math.log2((px * MERCATOR_METERS_PER_PIXEL_Z0) / mercatorSpacing(level, settings));
}

/** The id of one lattice's layer. */
export function trackMarkLayerId(level: number): string {
  return `track-marks-${level}`;
}

export interface TrackMarkLevel {
  level: number;
  id: string;
  /** Drawn from this zoom… */
  minzoom: number;
  /** …up to, not including, this one. */
  maxzoom: number;
}

/**
 * The lattices as layers, coarsest first: each draws from the zoom where its marks are
 * `minMarkSpacingPx` apart until the next finer one's are; the finest draws on in.
 */
export function trackMarkLevels(settings: TrackLayerSettings = TRACK_LAYER): TrackMarkLevel[] {
  const levels = settings.latticeSpacingsMeters.map((_, level) => ({
    level,
    id: trackMarkLayerId(level),
    minzoom: zoomWhereSpacingIs(settings.minMarkSpacingPx, level, settings),
    maxzoom:
      level === 0
        ? TRACK_LAYER_MAX_ZOOM
        : zoomWhereSpacingIs(settings.minMarkSpacingPx, level - 1, settings),
  }));
  return levels.reverse();
}

/** A step's mark radius on screen at a zoom: its share of the spacing, the spacing capped. */
export function markRadiusPxAt(
  level: number,
  step: number,
  zoom: number,
  settings: TrackLayerSettings = TRACK_LAYER,
): number {
  const fraction = settings.markRadiusFractions[step - 1] ?? 0;
  return fraction * Math.min(latticeSpacingPxAt(level, zoom, settings), settings.maxMarkSpacingPx);
}

/**
 * The farthest one skate alone can paint from where it went, on the ground, on a lattice drawn at a
 * zoom: the capture distance, plus the largest mark's radius there.
 */
export function trackPaintReachMetersAt(
  level: number,
  zoom: number,
  latitude: number = TRACK_LAYER.referenceLatitude,
  settings: TrackLayerSettings = TRACK_LAYER,
): number {
  const steps = settings.markRadiusFractions.length;
  const radius = markRadiusPxAt(level, steps, zoom, settings) * metersPerPixel(zoom, latitude);
  return captureMeters(level, settings) + radius;
}

/**
 * The size on screen below which a clipped stretch says nothing: a put-in mark is 16 px, so a
 * stretch shorter than one cannot point at a door.
 */
export const CLIP_UNRESOLVED_PX = 16;

/**
 * Whether a lattice's marks stay inside what the put-in clip allows wherever that lattice draws
 * (D58, D486): either they cannot reach `clipMeters` from where a skate went, or the map is so far
 * out that the whole clipped stretch is smaller on screen than a put-in mark.
 *
 * The clip cuts `clipMeters` of travel, so this is a promise about a straight start: a skater who
 * set out and turned, or came back past where they started, has kept points nearer their put-in,
 * and the marks around them can reach it, as the line they replace could.
 */
export function marksRespectClip(
  level: TrackMarkLevel,
  latitude: number = TRACK_LAYER.referenceLatitude,
  settings: TrackLayerSettings = TRACK_LAYER,
  clipMeters: number = PUT_IN_CLIP_M,
): boolean {
  // Reach grows and the clip's size on screen grows with zoom, so the ends of the range decide it.
  for (const zoom of [level.minzoom, level.maxzoom]) {
    const reach = trackPaintReachMetersAt(level.level, zoom, latitude, settings);
    const unresolved = clipMeters / metersPerPixel(zoom, latitude) < CLIP_UNRESOLVED_PX;
    if (reach >= clipMeters && !unresolved) return false;
  }
  return true;
}

function radiusStops(level: TrackMarkLevel, settings: TrackLayerSettings): unknown[] {
  const cap = zoomWhereSpacingIs(settings.maxMarkSpacingPx, level.level, settings);
  const zooms = [level.minzoom, Math.min(level.maxzoom, cap)];
  if (cap < level.maxzoom) zooms.push(level.maxzoom);
  const stops: unknown[] = [];
  for (const zoom of zooms) {
    const byStep: unknown[] = ['match', ['get', 'step']];
    settings.markRadiusFractions.forEach((_, i) => {
      if (i < settings.markRadiusFractions.length - 1) {
        byStep.push(
          i + 1,
          Number(markRadiusPxAt(level.level, i + 1, zoom, settings).toPrecision(4)),
        );
      }
    });
    const top = settings.markRadiusFractions.length;
    byStep.push(Number(markRadiusPxAt(level.level, top, zoom, settings).toPrecision(4)));
    stops.push(Number(zoom.toFixed(4)), byStep);
  }
  return stops;
}

/**
 * The paint for one lattice's layer, the same on the web and on the phone; `color` is the track
 * color. One color for every step: the size says how much, and nothing reads as a verdict (D3).
 */
export function trackMarkPaint(
  color: string,
  level: TrackMarkLevel,
  settings: TrackLayerSettings = TRACK_LAYER,
): Record<string, unknown> {
  return {
    // Exponential base 2: the spacing on screen doubles each zoom, and the marks with it.
    'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], ...radiusStops(level, settings)],
    'circle-color': color,
    'circle-opacity': settings.opacity,
    'circle-pitch-alignment': 'map',
  };
}

/** The filter that keeps one lattice's marks on its own layer. */
export function trackMarkFilter(level: TrackMarkLevel): unknown[] {
  return ['==', ['get', 'level'], level.level];
}

/**
 * The first marks layer either map adds, which sits on the water, over the depth contours and any
 * imagery, under the shore line and everything after it; the phone anchors its imagery and
 * contours beneath it.
 */
export const TRACK_MARKS_BOTTOM_LAYER_ID = trackMarkLayerId(
  TRACK_LAYER.latticeSpacingsMeters.length - 1,
);
