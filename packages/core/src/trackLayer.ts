/**
 * The community tracks layer: where posted skates went in the last ten days, drawn as small
 * hexagons on a lattice fixed to the ground (D488, amends D58, D59 and D63).
 *
 * The layer used to draw every published path of the season as its own line, faded by its report's
 * freshness. The founder's rulings (2026-12-21): only the last ten days count, the newest strongest,
 * since an older path is "basically useless"; and the layer is a lattice of pointy-top hexagons
 * whose size carries strength in three hard steps — a hairline ring, a small filled hexagon, a
 * larger one. No lines, no blur.
 *
 * **The D3 rule this layer keeps:** it says where someone went, and nothing about the ice beyond
 * that. A mark lights only for a cell a posted skate's path passed through, and the finest lattice's
 * points are at most 16 m apart, its marks at most 14.4 m across (the founder's 50 feet: everything
 * within 25 feet of a skater is plain to see on the ice, and a wider band would suggest a stability
 * nobody saw), so at the finest step a skate lights a chain of marks about one mark wide. The chain
 * zigzags as the path crosses cells: a lit mark's center is within a cell's reach of the path (16 m
 * / √3, about 9.2 m), and its ink at most about 16.4 m from it (`trackPaintReachMeters`). An empty
 * lake means no posted skate with a path in the window, never "all clear".
 *
 * Everything here is shared by the server (the window it reads, the weight old phone builds draw as
 * line opacity), the web map and the phone map, so they cannot disagree about how old is too old.
 * The knobs are one settings block, `TRACK_LAYER`.
 *
 * ## The seam
 *
 * `trackMarks` turns the query's tracks into GeoJSON hexagons, one per lit lattice point that sits
 * wholly on the open lake's water, each with its lattice `level` and its `step`; `trackMarkLayers`
 * is the layer specs, a fill layer and a ring layer per lattice, the same on both maps.
 *
 * Why polygons on the ground rather than a hexagon sprite: fill and line layers draw the same in
 * MapLibre GL and MapLibre Native with nothing to register (a sprite needs an image added on each),
 * a mark's drawn size is its size on the ground, so "wholly on the water" is tested against exactly
 * what is drawn, and the edges stay crisp at any zoom. The ring's hairline is the one part sized in
 * screen pixels, as a line width.
 */

import type { LineString, MultiPolygon, Polygon } from 'geojson';
import { SKATE_TIME_FUTURE_TOLERANCE_MS } from './report';
import { clipPathEnds, PUT_IN_CLIP_M } from './track';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Every knob of the layer, in one place: the values the founder's pick (study E) was drawn to,
 * to be tuned once real skates are on it.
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
  /**
   * The lattices' steps on the ground at `referenceLatitude`, in meters, finest first, each twice
   * the last, so each coarser lattice is a subset of the finer ones and no mark jumps as the map
   * zooms. The finest is the founder's 16 m; each coarser one takes over as the map zooms out.
   */
  latticeStepsMeters: [16, 32, 64, 128, 256] as readonly number[],
  /**
   * The closest the marks get on screen, in pixels: each lattice draws from the zoom where its
   * points are this far apart until the next finer one's are, so marks sit 8 to 16 px apart; the
   * finest draws on in, its marks growing with the ground, and the coarsest draws on out, its marks
   * shrinking, so a lake with tracks shows them at any zoom the layer is on.
   */
  minMarkSpacingPx: 8,
  /** How far apart a path is sampled when finding the cells it passes through, as a share of the step. */
  sampleShare: 1 / 6,
  /**
   * The most samples one path may take on one lattice: about 100 km of skating on the finest, far
   * past any real skate, so a published path with long jumps in it can't freeze the map of
   * everyone who opens that lake. Sampling also stops at the lake's own box (`trackMarks`).
   */
  maxSamplesPerPath: 40_000,
  /**
   * The most samples all of a lake's paths may take together on the finest lattice, and half that
   * on each coarser one, whose step is twice as long: room for some 200 skates of 5 km each, so no
   * batch of published paths, however crafted, can freeze the map either. When the paths ask for
   * more, they share it fairly: each gets what it needs up to an even share of what is left, so the
   * shorter, ordinary skates draw whole and only the longest are cut short.
   */
  maxSamplesPerLattice: 500_000,
  /**
   * The latitude the steps are set at. The lattice is fixed to the map's own grid, so its step on
   * the ground shrinks further north: set at the southern edge of where the app could have lakes,
   * the finest step is 16 m there and less everywhere else (about 14.7 m at 43.6°N).
   */
  referenceLatitude: 38,

  // ── The marks ───────────────────────────────────────────────────────────────────────────────
  /**
   * The count a cell needs for each step: the sum of the recency weights of the distinct skates
   * whose paths passed through it. The first is any skate at all, so a lake with one recent skate
   * always shows it. Skaters follow each other's tracks, so the top step waits for a real corridor.
   */
  stepThresholds: [0, 2, 5] as readonly number[],
  /** Each step's hexagon, center to corner, as a share of the step: never wider than the step. */
  markRadiusShares: [0.27, 0.32, 0.45] as readonly number[],
  /** The lowest step's ring, in screen pixels, drawn inside the hexagon's edge. */
  ringWidthPx: 1.2,
  /** The opacity of each step: the ring's line, then the two fills. */
  stepOpacities: [1, 0.9, 1] as readonly number[],
};

export type TrackLayerSettings = Readonly<typeof TRACK_LAYER>;

/**
 * The founder's 50 feet: the finest lattice's step on the ground is never more than this, so its
 * cells are this wide flat to flat and its marks narrower still (`markRadiusShares`).
 */
export const TRACK_BAND_METERS = 16;

// ── The window ────────────────────────────────────────────────────────────────────────────────

/** `now`, held to the start of its `clockMinutes` step: the clock a map weighs the marks at. */
export function trackLayerClock(now: number, settings: TrackLayerSettings = TRACK_LAYER): number {
  const step = Math.max(1, settings.clockMinutes) * 60_000;
  return Math.floor(now / step) * step;
}

/** How long from `now` until the layer's clock next moves on, in milliseconds: always above 0. */
export function trackLayerClockWaitMs(
  now: number,
  settings: TrackLayerSettings = TRACK_LAYER,
): number {
  const step = Math.max(1, settings.clockMinutes) * 60_000;
  return trackLayerClock(now, settings) + step - now;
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
/** Where the finest lattice's layers stop; past it MapLibre draws nothing of them. */
export const TRACK_LAYER_MAX_ZOOM = 24;
const ROW_SHARE = Math.sqrt(3) / 2;

function toMercator(lng: number, lat: number): [number, number] {
  return [
    MERCATOR_RADIUS * lng * DEG,
    MERCATOR_RADIUS * Math.log(Math.tan(Math.PI / 4 + (lat * DEG) / 2)),
  ];
}

const toCentimeter = (degrees: number) => Math.round(degrees * 1e7) / 1e7;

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

/** A lattice's step in Mercator meters: its ground step at the reference latitude. */
function mercatorStep(level: number, settings: TrackLayerSettings): number {
  const ground = settings.latticeStepsMeters[level] ?? Number.NaN;
  return ground / Math.cos(settings.referenceLatitude * DEG);
}

/** A lattice's step on the ground at a latitude, in meters. */
export function latticeStepMetersAt(
  level: number,
  latitude: number,
  settings: TrackLayerSettings = TRACK_LAYER,
): number {
  return mercatorStep(level, settings) * Math.cos(latitude * DEG);
}

/**
 * A lattice point, in Mercator meters: rows a step × √3/2 apart, points a step apart along a row,
 * odd rows shifted half a step, one origin for every lake and zoom. A coarser lattice's row `r` is
 * the finer one's row `2r`, which is always even, so every coarser point is a finer one.
 */
function latticePoint(row: number, col: number, step: number): [number, number] {
  const odd = ((row % 2) + 2) % 2 === 1;
  return [(col + (odd ? 0.5 : 0)) * step, row * step * ROW_SHARE];
}

/** A lattice point on the ground, `[lng, lat]`. */
export function trackLatticePoint(
  level: number,
  row: number,
  col: number,
  settings: TrackLayerSettings = TRACK_LAYER,
): [number, number] {
  const [x, y] = latticePoint(row, col, mercatorStep(level, settings));
  return fromMercator(x, y);
}

/** The lattice point nearest a spot, which is the point whose hexagonal cell the spot is in. */
function nearestPoint(x: number, y: number, step: number): [number, number] {
  const rowHeight = step * ROW_SHARE;
  const r0 = Math.round(y / rowHeight);
  let best: [number, number] = [r0, 0];
  let bestD = Number.POSITIVE_INFINITY;
  for (let row = r0 - 1; row <= r0 + 1; row++) {
    const odd = ((row % 2) + 2) % 2 === 1;
    const c0 = Math.round(x / step - (odd ? 0.5 : 0));
    for (let col = c0 - 1; col <= c0 + 1; col++) {
      const [px, py] = latticePoint(row, col, step);
      const d = (px - x) ** 2 + (py - y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = [row, col];
      }
    }
  }
  return best;
}

/** One path from the server, as the layer reads it. */
export interface TrackMarkInput {
  path: LineString;
  /**
   * When the skate started. Absent from servers older than D488; `opacity` then stands in for the
   * weight.
   */
  startTime?: number;
  /** The server's weight for the skate at the moment it answered: the fallback. */
  opacity: number;
  /**
   * Whether the server cut the path's ends because its report withheld the put-in (D58). A clipped
   * path is trimmed further on the coarser lattices, whose marks reach farther (`trackClipTrimMeters`).
   * Absent counts as clipped: the safe way to be wrong.
   */
  clipped?: boolean;
}

export interface TrackMarkProperties {
  /** Which lattice the mark is on: an index into `latticeStepsMeters`, 0 the finest. */
  level: number;
  /** How strong the mark is: 1 (the ring), 2 or 3 (`stepThresholds`). */
  step: number;
}

export interface TrackMarkOptions {
  /**
   * The open lake. A mark is drawn only where its whole hexagon is on the water. `null` is a lake
   * whose outline isn't known (not loaded yet, or not found), which draws no marks at all rather
   * than marks over the shore; leaving it out skips the test, for tests and tools only.
   */
  water?: Polygon | MultiPolygon | null;
  settings?: TrackLayerSettings;
}

/** A count's step, 0 for none. */
export function trackMarkStep(count: number, settings: TrackLayerSettings = TRACK_LAYER): number {
  let step = 0;
  settings.stepThresholds.forEach((threshold, i) => {
    if (i === 0 ? count > threshold : count >= threshold) step = i + 1;
  });
  return step;
}

/** Half the span a row or column index can take, as a power of two: the world is ~2M steps wide. */
const CELL_HALF = 2 ** 21;

/** A cell as one number, so the sets and counts behind a busy lake stay cheap. */
export function cellKey(row: number, col: number): number {
  return (row + CELL_HALF) * 2 * CELL_HALF + (col + CELL_HALF);
}

/** The row and column back from a `cellKey`. */
export function cellOfKey(key: number): [number, number] {
  const span = 2 * CELL_HALF;
  return [Math.floor(key / span) - CELL_HALF, (key % span) - CELL_HALF];
}

/** A box in Mercator meters: west, south, east, north. */
export type MercatorBox = readonly [number, number, number, number];

/** The part of a segment inside a box (Liang–Barsky), or null if none of it is. */
function clipSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  [w, s, e, n]: MercatorBox,
): [number, number, number, number] | null {
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [
    [-dx, ax - w],
    [dx, e - ax],
    [-dy, ay - s],
    [dy, n - ay],
  ] as const) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return [ax + t0 * dx, ay + t0 * dy, ax + t1 * dx, ay + t1 * dy];
}

/**
 * The cells one path passes through, on one lattice, as `cellKey`s: the path sampled no more
 * than `sampleShare` of a step apart, each sample in the cell of its nearest lattice point. A bad
 * vertex breaks the path there rather than being drawn across.
 *
 * The work is bounded whatever the path: only the stretches inside `within` are sampled (the lake's
 * box, for `trackMarks`), and a path stops lighting cells after `budget` samples, never more than
 * `maxSamplesPerPath` (`cellCounts` shares out `maxSamplesPerLattice` among a lake's paths).
 */
export function cellsOnPath(
  coordinates: readonly (readonly number[])[],
  level: number,
  settings: TrackLayerSettings = TRACK_LAYER,
  within?: MercatorBox,
  budget: number = settings.maxSamplesPerPath,
): Set<number> {
  const step = mercatorStep(level, settings);
  const cells = new Set<number>();
  walkPath(coordinates, level, settings, within, budget, (x, y) => {
    const [row, col] = nearestPoint(x, y, step);
    cells.add(cellKey(row, col));
  });
  return cells;
}

/**
 * Walks a path's samples on one lattice, at most `budget` of them, handing each to `visit`, and
 * says how many it took. Without `visit` it only counts, without touching a sample.
 */
function walkPath(
  coordinates: readonly (readonly number[])[],
  level: number,
  settings: TrackLayerSettings,
  within: MercatorBox | undefined,
  budget: number,
  visit?: (x: number, y: number) => void,
): number {
  const most = mercatorStep(level, settings) * Math.max(settings.sampleShare, 1e-3);
  const limit = Math.min(budget, settings.maxSamplesPerPath);
  let taken = 0;
  let previous: [number, number] | null = null;
  for (const c of coordinates) {
    const lng = c[0];
    const lat = c[1];
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat as number) > 85) {
      previous = null;
      continue;
    }
    const here = toMercator(lng as number, lat as number);
    const [px, py] = previous ?? here;
    previous = here;
    const kept = within ? clipSegment(px, py, here[0], here[1], within) : [px, py, ...here];
    if (!kept) continue;
    const [ax, ay, bx, by] = kept as [number, number, number, number];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / most));
    if (!visit) {
      taken = Math.min(limit, taken + n + 1);
      if (taken >= limit) return taken;
      continue;
    }
    for (let i = 0; i <= n; i++) {
      if (taken >= limit) return taken;
      visit(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n);
      taken++;
    }
  }
  return taken;
}

/**
 * Shares `total` among asks fairly (max-min): each gets what it asked up to an even share of what
 * is left, smallest asks first. Equal asks are settled together and get the same share, and a
 * remainder too small to split among them is left unused, so the shares never depend on the order
 * the asks come in.
 */
export function fairShares(asks: readonly number[], total: number): number[] {
  const shares = asks.map(() => 0);
  const order = asks.map((_, i) => i).sort((a, b) => (asks[a] as number) - (asks[b] as number));
  let left = Math.max(0, Math.floor(total));
  let k = 0;
  while (k < order.length) {
    const ask = asks[order[k] as number] as number;
    let end = k;
    while (end < order.length && asks[order[end] as number] === ask) end++;
    const share = Math.min(ask, Math.floor(left / (order.length - k)));
    for (let j = k; j < end; j++) shares[order[j] as number] = share;
    left -= share * (end - k);
    k = end;
  }
  return shares;
}

/**
 * Each lit cell's count on one lattice: the sum, over the distinct skates whose paths passed
 * through it, of each skate's weight. One skate counts once per cell, however often it crossed.
 */
export function cellCounts(
  tracks: readonly { coords: readonly (readonly number[])[]; weight: number }[],
  level: number,
  settings: TrackLayerSettings = TRACK_LAYER,
  within?: MercatorBox,
): Map<number, number> {
  const counts = new Map<number, number>();
  // What every path would take, then the lattice's samples shared out among them, so no batch of
  // paths can take more than the lattice allows (`maxSamplesPerLattice`).
  const asks = tracks.map((t) =>
    t.weight > 0 ? walkPath(t.coords, level, settings, within, settings.maxSamplesPerPath) : 0,
  );
  const shares = fairShares(asks, settings.maxSamplesPerLattice / 2 ** level);
  tracks.forEach((track, i) => {
    if (!(track.weight > 0)) return;
    for (const key of cellsOnPath(track.coords, level, settings, within, shares[i])) {
      counts.set(key, (counts.get(key) ?? 0) + track.weight);
    }
  });
  return counts;
}

/** A pointy-top hexagon's corners in Mercator meters, counterclockwise from the upper right (30°). */
function hexCorners(x: number, y: number, radius: number): [number, number][] {
  return Array.from({ length: 6 }, (_, k) => {
    const a = (30 + 60 * k) * DEG;
    return [x + radius * Math.cos(a), y + radius * Math.sin(a)] as [number, number];
  });
}

type Edge = [number, number, number, number];

function segmentsCross(a: Edge, b: Edge): boolean {
  const [ax, ay, bx, by] = a;
  const [cx, cy, dx, dy] = b;
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  return d1 * d2 <= 0 && d3 * d4 <= 0;
}

function insideConvex(px: number, py: number, corners: readonly [number, number][]): boolean {
  for (let k = 0; k < corners.length; k++) {
    const [ax, ay] = corners[k] as [number, number];
    const [bx, by] = corners[(k + 1) % corners.length] as [number, number];
    if ((bx - ax) * (py - ay) - (by - ay) * (px - ax) < 0) return false;
  }
  return true;
}

/**
 * The lake, in Mercator meters, as two tests: whether a point is on the water (even-odd, so islands
 * are holes; each row's shore crossings found once, from the shore at that height, and kept), and whether a hexagon is wholly on
 * it — its center and corners on the water, and no stretch of shore crossing it or inside it. The
 * shore's edges are bucketed on a grid, so a hexagon looks only at the shore near it.
 */
function waterTests(water: Polygon | MultiPolygon, bucket: number) {
  const rings = (water.type === 'Polygon' ? [water.coordinates] : water.coordinates).flat();
  const edges: Edge[] = [];
  for (const ring of rings) {
    let previous: [number, number] | null = null;
    for (const [lng, lat] of ring) {
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      const here = toMercator(lng as number, lat as number);
      if (previous) edges.push([previous[0], previous[1], here[0], here[1]]);
      previous = here;
    }
  }
  // The lake's box, widened by a bucket (the coarsest step): no cell past it can hold a mark wholly
  // on the water, so a path is sampled only inside it.
  let box: MercatorBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [ax, ay, bx, by] of edges) {
    box = [
      Math.min(box[0], ax, bx),
      Math.min(box[1], ay, by),
      Math.max(box[2], ax, bx),
      Math.max(box[3], ay, by),
    ];
  }
  box = [box[0] - bucket, box[1] - bucket, box[2] + bucket, box[3] + bucket];
  const buckets = new Map<string, Edge[]>();
  for (const e of edges) {
    for (
      let bx = Math.floor(Math.min(e[0], e[2]) / bucket);
      bx <= Math.floor(Math.max(e[0], e[2]) / bucket);
      bx++
    ) {
      for (
        let by = Math.floor(Math.min(e[1], e[3]) / bucket);
        by <= Math.floor(Math.max(e[1], e[3]) / bucket);
        by++
      ) {
        const key = `${bx},${by}`;
        const list = buckets.get(key);
        if (list) list.push(e);
        else buckets.set(key, [e]);
      }
    }
  }
  // The edges by horizontal band, so a row's crossings come from the shore at its height only.
  const bands = new Map<number, Edge[]>();
  for (const e of edges) {
    const top = Math.floor(Math.max(e[1], e[3]) / bucket);
    for (let band = Math.floor(Math.min(e[1], e[3]) / bucket); band <= top; band++) {
      const list = bands.get(band);
      if (list) list.push(e);
      else bands.set(band, [e]);
    }
  }
  const rows = new Map<number, number[]>();
  function contains(x: number, y: number): boolean {
    let crossings = rows.get(y);
    if (!crossings) {
      crossings = [];
      for (const [ax, ay, bx, by] of bands.get(Math.floor(y / bucket)) ?? []) {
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
  }
  function holdsHexagon(x: number, y: number, corners: readonly [number, number][]): boolean {
    if (!contains(x, y)) return false;
    for (const [cx, cy] of corners) if (!contains(cx, cy)) return false;
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const seen = new Set<Edge>();
    for (
      let bx = Math.floor(Math.min(...xs) / bucket);
      bx <= Math.floor(Math.max(...xs) / bucket);
      bx++
    ) {
      for (
        let by = Math.floor(Math.min(...ys) / bucket);
        by <= Math.floor(Math.max(...ys) / bucket);
        by++
      ) {
        for (const e of buckets.get(`${bx},${by}`) ?? []) {
          if (seen.has(e)) continue;
          seen.add(e);
          // A shore vertex inside the hexagon (a small island) or a shore edge across a side.
          if (insideConvex(e[0], e[1], corners)) return false;
          for (let k = 0; k < 6; k++) {
            const [ax, ay] = corners[k] as [number, number];
            const [bx2, by2] = corners[(k + 1) % 6] as [number, number];
            if (segmentsCross(e, [ax, ay, bx2, by2])) return false;
          }
        }
      }
    }
    return true;
  }
  return { box, contains, holdsHexagon };
}

/**
 * The layer's marks: on every lattice, a hexagon for each cell a skate in the window passed
 * through, stepped by its count (`cellCounts`, `stepThresholds`) and drawn only where the whole
 * hexagon is on the open lake's water. Weighed at the viewer's own `now`, so a skate fades and
 * leaves on time even when the server's answer is days old. The same tracks always give the same
 * marks, in the same order.
 *
 * Every cell is one a path the server sent passed through, so nothing is lit past what it sent:
 * a clipped path's clipped ends never arrive, and light nothing. On the coarser lattices a clipped
 * path is trimmed further first, so their bigger marks keep the gap the clip made (`marksRespectClip`).
 */
export function trackMarks(
  tracks: readonly TrackMarkInput[],
  now: number,
  options: TrackMarkOptions = {},
): GeoJSON.FeatureCollection<GeoJSON.Polygon, TrackMarkProperties> {
  const settings = options.settings ?? TRACK_LAYER;
  const features: GeoJSON.Feature<GeoJSON.Polygon, TrackMarkProperties>[] = [];
  if (options.water === null) return { type: 'FeatureCollection', features };
  const weighted = tracks.map((t) => ({
    path: t.path,
    clipped: t.clipped !== false,
    latitude: firstLatitude(t.path.coordinates),
    weight:
      t.startTime === undefined
        ? clamp01(Number.isFinite(t.opacity) ? t.opacity : 0)
        : trackRecencyWeight(t.startTime, now, settings),
  }));
  const coarsest = mercatorStep(settings.latticeStepsMeters.length - 1, settings);
  const water = options.water ? waterTests(options.water, coarsest) : null;
  const shares = settings.markRadiusShares;
  settings.latticeStepsMeters.forEach((_, level) => {
    const step = mercatorStep(level, settings);
    if (!(step > 0)) return;
    const onLevel = weighted.map((t) => {
      const trim = t.clipped ? trackClipTrimMeters(level, t.latitude, settings) : 0;
      const path = trim > 0 ? clipPathEnds(t.path, trim) : t.path;
      return { coords: path?.coordinates ?? [], weight: t.weight };
    });
    for (const [key, count] of cellCounts(onLevel, level, settings, water?.box)) {
      const markStep = trackMarkStep(count, settings);
      if (markStep === 0) continue;
      const [row, col] = cellOfKey(key);
      const [x, y] = latticePoint(row, col, step);
      // A step past the last share takes the last, so a longer `stepThresholds` still draws.
      const share = shares[Math.min(markStep, shares.length) - 1] ?? 0;
      if (!(share > 0)) continue;
      const corners = hexCorners(x, y, share * step);
      if (water && !water.holdsHexagon(x, y, corners)) continue;
      // To the centimeter: finer says nothing about a mark meters across, and the phone ships every
      // digit across to its map.
      const ring = corners.map(
        ([cx, cy]) => fromMercator(cx, cy).map(toCentimeter) as [number, number],
      );
      ring.push(ring[0] as [number, number]);
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [ring] },
        properties: { level, step: markStep },
      });
    }
  });
  return { type: 'FeatureCollection', features };
}

/** A path's first usable latitude, for the trims that depend on it; the reference latitude if none. */
function firstLatitude(coordinates: readonly (readonly number[])[]): number {
  for (const c of coordinates) {
    const lat = c[1];
    if (Number.isFinite(c[0]) && Number.isFinite(lat) && Math.abs(lat as number) <= 85) {
      return lat as number;
    }
  }
  return TRACK_LAYER.referenceLatitude;
}

// ── Drawing ───────────────────────────────────────────────────────────────────────────────────

/** A lattice's step on screen at a zoom, in pixels (the same at every latitude). */
export function latticeStepPxAt(
  level: number,
  zoom: number,
  settings: TrackLayerSettings = TRACK_LAYER,
): number {
  return (mercatorStep(level, settings) * 2 ** zoom) / MERCATOR_METERS_PER_PIXEL_Z0;
}

function zoomWhereStepIs(px: number, level: number, settings: TrackLayerSettings): number {
  return Math.log2((px * MERCATOR_METERS_PER_PIXEL_Z0) / mercatorStep(level, settings));
}

export interface TrackMarkLevel {
  level: number;
  /** Drawn from this zoom… */
  minzoom: number;
  /** …up to, not including, this one. */
  maxzoom: number;
}

/**
 * The lattices by zoom, coarsest first: each draws from the zoom where its points are
 * `minMarkSpacingPx` apart until the next finer one's are; the finest draws on in, and the coarsest
 * on out.
 */
export function trackMarkLevels(settings: TrackLayerSettings = TRACK_LAYER): TrackMarkLevel[] {
  const last = settings.latticeStepsMeters.length - 1;
  const levels = settings.latticeStepsMeters.map((_, level) => ({
    level,
    minzoom:
      level === last
        ? 0
        : Number(zoomWhereStepIs(settings.minMarkSpacingPx, level, settings).toFixed(3)),
    maxzoom:
      level === 0
        ? TRACK_LAYER_MAX_ZOOM
        : Number(zoomWhereStepIs(settings.minMarkSpacingPx, level - 1, settings).toFixed(3)),
  }));
  return levels.reverse();
}

/**
 * The farthest one skate alone can paint from where it went, on the ground, on a lattice at a
 * latitude: a lit cell's point is within a cell's reach of the path (step / √3), and the largest
 * hexagon reaches its radius past that.
 */
export function trackPaintReachMeters(
  level: number,
  latitude: number = TRACK_LAYER.referenceLatitude,
  settings: TrackLayerSettings = TRACK_LAYER,
): number {
  const step = latticeStepMetersAt(level, latitude, settings);
  const largest = Math.max(...settings.markRadiusShares);
  return step / Math.sqrt(3) + largest * step;
}

/**
 * The size on screen below which a clipped stretch says nothing: a put-in mark is 16 px, so a
 * stretch shorter than one cannot point at a door.
 */
export const CLIP_UNRESOLVED_PX = 16;

/** The zoom from which `clipMeters` on the ground is at least `CLIP_UNRESOLVED_PX` on screen. */
function zoomWhereClipResolves(latitude: number, clipMeters: number): number {
  return Math.log2(
    (MERCATOR_METERS_PER_PIXEL_Z0 * Math.cos(latitude * DEG) * CLIP_UNRESOLVED_PX) / clipMeters,
  );
}

/**
 * How much more a clipped path is trimmed at each end on one lattice, in meters of travel, so its
 * marks stay at least `CLIP_UNRESOLVED_PX` short of a withheld put-in wherever that lattice draws
 * and the clip shows on screen (D58, D488). Nothing on the finer lattices, whose marks fall far
 * short of the clip; more on the coarser ones, whose marks reach farther from the path.
 */
export function trackClipTrimMeters(
  level: number,
  latitude: number = TRACK_LAYER.referenceLatitude,
  settings: TrackLayerSettings = TRACK_LAYER,
  clipMeters: number = PUT_IN_CLIP_M,
): number {
  const range = trackMarkLevels(settings).find((l) => l.level === level);
  if (!range) return 0;
  // The gap is smallest on screen at the bottom of the zooms where the clip shows at all.
  const zoom = Math.max(range.minzoom, zoomWhereClipResolves(latitude, clipMeters));
  if (zoom >= range.maxzoom) return 0;
  const reach = trackPaintReachMeters(level, latitude, settings);
  return Math.max(0, reach + CLIP_UNRESOLVED_PX * metersPerPixel(zoom, latitude) - clipMeters);
}

/**
 * Whether a lattice's marks keep the put-in clip wherever that lattice draws (D58, D488): at every
 * zoom in its range, either the whole clipped stretch is smaller on screen than a put-in mark, or
 * the nearest a mark can come to the withheld put-in — the clip and the lattice's trim, less how far
 * its ink reaches — is at least that much on screen.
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
  const zoom = Math.max(level.minzoom, zoomWhereClipResolves(latitude, clipMeters));
  if (zoom >= level.maxzoom) return true;
  const gap =
    clipMeters +
    trackClipTrimMeters(level.level, latitude, settings, clipMeters) -
    trackPaintReachMeters(level.level, latitude, settings);
  // A gap's size on screen only grows with the zoom, so the bottom of the range is the test.
  return gap / metersPerPixel(zoom, latitude) >= CLIP_UNRESOLVED_PX - 1e-9;
}

/** One layer of the tracks, for either map to add with the `tracks` source. */
export interface TrackMarkLayerSpec {
  id: string;
  type: 'fill' | 'line';
  minzoom: number;
  maxzoom: number;
  filter: unknown[];
  paint: Record<string, unknown>;
}

/** The id of one lattice's layer for its filled steps, or for its ring. */
export function trackMarkLayerId(level: number, part: 'fill' | 'ring'): string {
  return `track-marks-${level}-${part}`;
}

/**
 * The layers, coarsest lattice first, the same on the web and on the phone; `color` is the track
 * color. Per lattice, a fill layer for the two filled steps and a line layer for the ring, drawn
 * `ringWidthPx` wide and inset half that, so its outer edge is the hexagon's. One color for every
 * step: the size says how much, and nothing reads as a verdict (D3).
 */
export function trackMarkLayers(
  color: string,
  settings: TrackLayerSettings = TRACK_LAYER,
): TrackMarkLayerSpec[] {
  const [ringOpacity = 1, ...fillOpacities] = settings.stepOpacities;
  // A `match` needs a step and a value before its fallback, so one fill opacity or none is a number.
  let fillOpacity: unknown = fillOpacities.at(-1) ?? 1;
  if (fillOpacities.length > 1) {
    const match: unknown[] = ['match', ['get', 'step']];
    fillOpacities.slice(0, -1).forEach((opacity, i) => {
      match.push(i + 2, opacity);
    });
    match.push(fillOpacity);
    fillOpacity = match;
  }
  return trackMarkLevels(settings).flatMap(({ level, minzoom, maxzoom }) => [
    {
      id: trackMarkLayerId(level, 'fill'),
      type: 'fill' as const,
      minzoom,
      maxzoom,
      filter: ['all', ['==', ['get', 'level'], level], ['>=', ['get', 'step'], 2]],
      paint: { 'fill-color': color, 'fill-opacity': fillOpacity, 'fill-antialias': true },
    },
    {
      id: trackMarkLayerId(level, 'ring'),
      type: 'line' as const,
      minzoom,
      maxzoom,
      filter: ['all', ['==', ['get', 'level'], level], ['==', ['get', 'step'], 1]],
      paint: {
        'line-color': color,
        'line-opacity': ringOpacity,
        'line-width': settings.ringWidthPx,
        // The rings run counterclockwise, so the inside is to the left: a negative offset.
        'line-offset': -settings.ringWidthPx / 2,
      },
    },
  ]);
}

/**
 * The first tracks layer either map adds, which sits on the water, over the depth fill, contours
 * and any imagery, under the shore line and everything after it; the phone anchors its imagery and
 * contours beneath it.
 */
export const TRACK_MARKS_BOTTOM_LAYER_ID = trackMarkLayers('#000')[0]?.id ?? '';
