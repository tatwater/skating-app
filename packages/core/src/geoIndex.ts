/**
 * **The neighbor search's own index** — the pure half of `waterBodyGeoCells` (the Convex table that
 * files each listed body by its box alone) and the exact prune the search runs before it tests a
 * candidate's outline.
 *
 * ## Why an index of its own
 *
 * The geometry facts' neighbor search used to read the map's index (`waterBodyCells`), which files a
 * body at the coarser of its size rung and its zoom rung (`indexLevelFor`). Every prominent lake
 * therefore sat in a coarse cell, a pond's search read those cells first, ranked by zoom, and a
 * per-cell take of fourteen cut it short: 83% of dev's searches were capped and real neighbors were
 * dropped. And because a search depended on rank, any score change had to mark every capped search
 * near it. This index files a body at its **size rung only** ({@link geoCellsFor}), so a rung holds
 * bodies of comparable size and nothing about a body's score, standing or zoom reaches it.
 *
 * ## The two facts it rests on (both property-tested)
 *
 * 1. *Completeness* — a body C whose box meets a query box P shares a cell with P at C's own rung
 *    (`spatialCells`' theorem 1), so reading every rung's cells covering P ({@link geoColumns}) finds
 *    every listed body whose box meets P, with no take and no truncation.
 * 2. *The prune never drops a touch* — {@link rectNearOutline} is a lower bound of every distance the
 *    touching test (`TOUCH_METERS`, sampled both ways in `lib/bodyGeo`'s `touches`) can measure between
 *    a point of C's box and a body's outline. A candidate it rejects cannot be found touching.
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import { type BBox, pointInPolygon, TOUCH_METERS } from './geometry';
import {
  bboxExtentDeg,
  type CellLadder,
  cellRangeCovering,
  cellsCovering,
  fitLevel,
  type GridCell,
} from './spatialCells';

/**
 * The geo index's rungs: z6 (5.6° cells) to z16 (0.0055°, about 600 m). Finer than the map's ladder
 * (z14) so the small ponds that would pile into one z14 cell spread over z15 and z16; each rung costs
 * a search one more index range per column of its box.
 */
export const GEO_LADDER: CellLadder = { minZ: 6, maxZ: 16 };

/**
 * **T: how many candidates one search tests whole** (the founder's ruling F1: 32, confirmed by the
 * census on dev before the switch; kept at 12 if the census shows fewer than about 1% of bodies would
 * be capped at 12). The survivors of the prune are tested nearest first; a body with more than T
 * survivors reads `neighborsCapped`. One constant: the search, the census and the store's bounds all
 * read it.
 */
export const NEIGHBOR_TESTED = 32;

/** The rung a body's box is filed at in the geo index: its size rung, nothing else. */
export function geoLevel(bbox: BBox): number {
  return fitLevel(bboxExtentDeg(bbox), GEO_LADDER);
}

/**
 * **The cells a listed body is filed under** — every cell its box covers at its own size rung
 * ({@link geoLevel}). At most four (theorem 2), except for a body wider than the coarsest rung's cell,
 * which is clamped to z6 and covers what it covers (none in the corpus).
 */
export function geoCellsFor(bbox: BBox): GridCell[] {
  return cellsCovering(bbox, geoLevel(bbox));
}

/** One index range of a geo read: rung `z`, column `x`, rows `minY` to `maxY` inclusive. */
export interface GeoColumn {
  z: number;
  x: number;
  minY: number;
  maxY: number;
}

/**
 * **The column plan for a box**: for every rung of `ladder`, coarsest first, one range per column of
 * the cells covering `box` — `eq(z).eq(x).gte(y, minY).lte(y, maxY)` on `by_cell`. Reading every
 * range finds every body filed in the ladder whose box meets `box` (theorem 1), and nothing else needs
 * to be read. Champlain's padded box (about 1.6° × 0.4°) is about 150 ranges across z6–z16.
 */
export function geoColumns(box: BBox, ladder: CellLadder = GEO_LADDER): GeoColumn[] {
  const out: GeoColumn[] = [];
  for (let z = ladder.minZ; z <= ladder.maxZ; z++) {
    const r = cellRangeCovering(box, z);
    for (let x = r.minX; x <= r.maxX; x++) out.push({ z, x, minY: r.minY, maxY: r.maxY });
  }
  return out;
}

/** How many ranges {@link geoColumns} would plan, without building them. */
export function geoColumnCount(box: BBox, ladder: CellLadder = GEO_LADDER): number {
  let n = 0;
  for (let z = ladder.minZ; z <= ladder.maxZ; z++) {
    const r = cellRangeCovering(box, z);
    n += r.maxX - r.minX + 1;
  }
  return n;
}

// ── The exact prune ─────────────────────────────────────────────────────────────────────────

/** Mean Earth radius, as `geometry.ts`'s local projection uses it. */
const EARTH_RADIUS_M = 6_371_008.8;
const DEG = Math.PI / 180;
/** Meters of latitude in one degree, in that projection. */
const LAT_METERS = DEG * EARTH_RADIUS_M;

/**
 * Meters {@link rectNearOutline} keeps beyond `meters`: floating-point room only. The projection is
 * not approximated (see {@link rectOutlineMeters}), so nothing larger is owed.
 */
export const PRUNE_SLACK_METERS = 0.01;

type Geom = Polygon | MultiPolygon;
type XY = [number, number];

function rings(geom: Geom): Position[][] {
  if (geom.type === 'Polygon') return geom.coordinates;
  return geom.coordinates.flat(1);
}

/** Whether segment a–b meets the closed rectangle (Liang–Barsky). */
function segmentMeetsRect(a: XY, b: XY, x0: number, x1: number, y0: number, y1: number): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy];
  const q = [a[0] - x0, x1 - a[0], a[1] - y0, y1 - a[1]];
  let t0 = 0;
  let t1 = 1;
  for (let k = 0; k < 4; k++) {
    const pk = p[k] as number;
    const qk = q[k] as number;
    if (pk === 0) {
      if (qk < 0) return false;
      continue;
    }
    const r = qk / pk;
    if (pk < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
}

function pointRect(x: number, y: number, x0: number, x1: number, y0: number, y1: number): number {
  const ex = x < x0 ? x0 - x : x > x1 ? x - x1 : 0;
  const ey = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
  return Math.hypot(ex, ey);
}

function pointSegment(x: number, y: number, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len2));
  return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
}

/**
 * **How far a box stands from a body's outline, in meters — never more than the touching test can
 * measure.** `0` when the box meets the outline's region (an edge crosses it, it holds a vertex, or
 * it lies inside the water); otherwise the shortest distance from the box to any ring's edge, islands'
 * shores included, exactly as `distanceToPolygonMeters` honors them.
 *
 * **Why it is a lower bound.** The touching test measures each distance in an equirectangular
 * projection centered on its own point, with longitude scaled by the cosine of that point's latitude.
 * Every such point lies inside the box, or (sampled from the outline, within `reachMeters` of the box)
 * no further than `reachMeters` north or south of it. This measures with the smallest cosine over the
 * box's latitudes widened by `reachMeters`, so every east–west separation comes out no longer than the
 * test's, and north–south is the same in both. Distances past `reachMeters` are still returned (they
 * rank) but promise nothing.
 */
export function rectOutlineMeters(
  rect: BBox,
  geom: Geom,
  reachMeters: number = TOUCH_METERS,
): number {
  const pad = (reachMeters + PRUNE_SLACK_METERS) / LAT_METERS;
  const lo = Math.max(-90, rect.minLat - pad);
  const hi = Math.min(90, rect.maxLat + pad);
  const kx = Math.max(0, Math.min(Math.cos(lo * DEG), Math.cos(hi * DEG)));
  const lat0 = (rect.minLat + rect.maxLat) / 2;
  const lng0 = (rect.minLng + rect.maxLng) / 2;
  const sx = kx * LAT_METERS;
  const toXY = (p: Position): XY => [
    ((p[0] as number) - lng0) * sx,
    ((p[1] as number) - lat0) * LAT_METERS,
  ];
  const x0 = (rect.minLng - lng0) * sx;
  const x1 = (rect.maxLng - lng0) * sx;
  const y0 = (rect.minLat - lat0) * LAT_METERS;
  const y1 = (rect.maxLat - lat0) * LAT_METERS;
  const corners: XY[] = [
    [x0, y0],
    [x0, y1],
    [x1, y0],
    [x1, y1],
  ];
  let min = Number.POSITIVE_INFINITY;
  for (const ring of rings(geom)) {
    const pts = ring.filter((p) => p.length >= 2).map(toXY);
    if (pts.length === 1) {
      const [x, y] = pts[0] as XY;
      min = Math.min(min, pointRect(x, y, x0, x1, y0, y1));
    }
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i] as XY;
      const b = pts[i + 1] as XY;
      if (segmentMeetsRect(a, b, x0, x1, y0, y1)) return 0;
      let d = Math.min(
        pointRect(a[0], a[1], x0, x1, y0, y1),
        pointRect(b[0], b[1], x0, x1, y0, y1),
      );
      for (const [cx, cy] of corners) d = Math.min(d, pointSegment(cx, cy, a, b));
      if (d < min) min = d;
    }
  }
  // No edge meets the box, so the box lies wholly inside the water or wholly outside it: one corner
  // tells which (the boundary counts as inside, as in `distanceToPolygonMeters`).
  if (
    min > 0 &&
    Number.isFinite(min) &&
    pointInPolygon({ lat: rect.minLat, lng: rect.minLng }, geom)
  ) {
    return 0;
  }
  return min;
}

/**
 * **Whether a candidate's box can come within `meters` of a body's outline** — the neighbor search's
 * exact prune. `false` promises that no point of the box is within `meters` of the outline's region
 * as the touching test measures it, so the candidate (whose outline lies inside its box) cannot touch
 * the body either way it is sampled. Property-tested against `distanceToPolygonMeters`.
 */
export function rectNearOutline(rect: BBox, geom: Geom, meters: number = TOUCH_METERS): boolean {
  return rectOutlineMeters(rect, geom, meters) <= meters + PRUNE_SLACK_METERS;
}
