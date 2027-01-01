/**
 * The parts of a lake people name (A10 / D193, D532): "the south end", "the west side", "the
 * middle", as water on a real outline.
 *
 * ## Why these aren't slices of a pie
 *
 * They were: eight 45° wedges from one point near the middle. On a round pond that's fair. On a long
 * lake the north wedge takes nearly everything above the center and the west wedge is a sliver; on a
 * bent one the wedge named "south end" can miss the south end altogether, because the far end isn't
 * south *of the center*. A person means the lake's own ends and sides, so the words are cut from the
 * lake's own shape:
 *
 * - **An end** is the last third of the lake that way, right to its farthest point.
 * - **A side**, on a lake clearly longer than it is wide, is the half along that shore, split down
 *   the lake's midline so it follows the bends.
 * - **A corner** of such a lake ("northwest") is that end's share of that side.
 * - **The middle** is a circle about the lake's balance point, a third of its length across.
 *
 * They overlap, as the words do: the northwest is in the north *and* the west.
 *
 * Everything works on the outline's edges alone, by scan line and even-odd, so the full polygon and a
 * card's simplified rings give the same answer. Straight cuts in a plane scaled by cos(latitude) are
 * straight in longitude and latitude, so each part is a small plain polygon to clip.
 *
 * It says where somebody looked, never what the ice there is like (D3).
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import type { LatLng } from './geometry';
import { COMPASS_SECTORS, type CompassSector } from './types';

/** The parts a word can name: the eight compass words and the middle. */
export type PartitionSector = CompassSector | 'middle';
export const PARTITION_SECTORS = [
  ...COMPASS_SECTORS,
  'middle',
] as const satisfies readonly PartitionSector[];

/**
 * How a lake lies, as its parts' names need it: the bearing of its long way (`LakeParts.axisDeg`),
 * `null` for one about as wide as it is long, `undefined` where nobody knows.
 */
export type LakeAxis = number | null | undefined;

const isDiagonal = (bearing: number): boolean => bearing % 90 !== 0;
/** How far a bearing turns from the lake's long way, 0 to 135. */
const offAxisDeg = (bearing: number, axisDeg: number): number =>
  (((bearing - axisDeg) % 180) + 180) % 180;

/**
 * What a compass word's water is on this lake, so the word can say so: the northwest of a lake that
 * runs northeast is its long side, and the northwest of one that runs north is a corner.
 *
 * With no lake to go by, north and south are ends and east and west are sides, as most say them, and
 * the four between are only a part, which is true whichever way the lake lies.
 */
export function partNoun(sector: CompassSector, axisDeg?: LakeAxis): string {
  const bearing = COMPASS_SECTORS.indexOf(sector) * 45;
  const spoken = bearing % 180 === 0 ? 'end' : 'side';
  if (axisDeg === undefined) return isDiagonal(bearing) ? 'part' : spoken;
  if (axisDeg === null) return spoken;
  const off = offAxisDeg(bearing, axisDeg);
  if (off === 0) return 'end';
  if (off === 90) return 'side';
  return isDiagonal(axisDeg) ? spoken : 'corner';
}

/** How much of the lake's reach an "end" takes. */
export const END_FRACTION = 1 / 3;
/** The middle's radius over the lake's length, so it is as long as an end is. */
export const MIDDLE_RADIUS_OF_LENGTH = 1 / 6;
/** Longer than wide by this much, and a lake has sides as well as ends. */
export const ELONGATED_RATIO = 1.5;
/** A part is offered when this much of its water is in one piece. */
export const OFFERED_MIN_SHARE = 0.6;
/** Past this much of its own radius from any water, a lake's balance point isn't a middle anyone means. */
export const MIDDLE_MAX_OFF_WATER = 0.5;

/**
 * Farther across than this, a lake or a bay isn't offered its ends, sides and middle: nobody means six
 * miles of shore by "the east side", and open water there would be a hazard over all of it. They name a
 * bay, an island or a town instead. About twelve miles.
 */
export const PARTS_MAX_LENGTH_M = 20_000;

const METERS_PER_DEG_LAT = 111_320;
/** Scan lines for the balance, the midline and the pieces. */
const ROWS = 64;
const STATIONS = 33;
/** Stations either side averaged into the midline, so one narrow arm doesn't kink it. */
const MIDLINE_SMOOTHING = 2;
/** How far past the lake a part's outer edges sit, as a share of its length. */
const OVERREACH = 0.05;

type XY = readonly [number, number];
/** An edge as x0, y0, x1, y1 in meters. */
type Edge = readonly [number, number, number, number];
type Ring = readonly (readonly number[])[];

export interface LakeParts {
  /** Compass bearing of the lake's long axis, 0–135 by 45s; `null` when it isn't clearly longer one way. */
  axisDeg: number | null;
  middle: {
    center: LatLng;
    radiusM: number;
    /** How far the balance point itself is from the water: a horseshoe balances in its hollow. */
    offWaterM: number;
    /** The balance point, on the water or not: what "toward the east" is east of. */
    balance: LatLng;
  };
  /** Each part before it is clipped to the water. */
  shapes: Record<PartitionSector, Polygon>;
}

function ringsOf(geom: Polygon | MultiPolygon): Ring[] {
  return geom.type === 'Polygon' ? geom.coordinates : geom.coordinates.flat(1);
}

/** Every edge of the rings, closing any whose last point doesn't repeat its first. */
function edgesOf(rings: readonly Ring[], toXY: (p: readonly number[]) => XY): Edge[] {
  const out: Edge[] = [];
  for (const ring of rings) {
    if (ring.length < 3) continue;
    let [px, py] = toXY(ring[ring.length - 1] as readonly number[]);
    for (const point of ring) {
      const [x, y] = toXY(point);
      if (x !== px || y !== py) out.push([px, py, x, y]);
      px = x;
      py = y;
    }
  }
  return out;
}

/** Where the outline crosses a horizontal line, left to right. */
function crossings(edges: readonly Edge[], y: number): number[] {
  const xs: number[] = [];
  for (const [x0, y0, x1, y1] of edges) {
    if (y0 > y !== y1 > y) xs.push(x0 + ((y - y0) / (y1 - y0)) * (x1 - x0));
  }
  return xs.sort((a, b) => a - b);
}

/** The stretches inside the outline on one line. */
function spansAt(edges: readonly Edge[], y: number): [number, number][] {
  const xs = crossings(edges, y);
  const spans: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    const from = xs[i] as number;
    const to = xs[i + 1] as number;
    if (to > from) spans.push([from, to]);
  }
  return spans;
}

/** The outline's reach along a bearing. */
function reach(edges: readonly Edge[], dir: XY): [number, number] {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const [x, y] of edges) {
    const along = x * dir[0] + y * dir[1];
    if (along < min) min = along;
    if (along > max) max = along;
  }
  return [min, max];
}

const unit = (bearingDeg: number): XY => {
  const rad = (bearingDeg * Math.PI) / 180;
  return [Math.sin(rad), Math.cos(rad)];
};

/** Bearings tried for the farthest reach: a degree apart, it's under by less than a part in 20,000. */
const REACH_BEARINGS = 180;

/**
 * How far a lake reaches from one shore to its farthest other, whichever way that lies. Not the length its
 * parts are cut by, which keeps to a compass line: a lake lying between two of those measures a tenth
 * short of itself by that one.
 */
export function reachOfRings(rings: readonly Ring[]): number {
  let south = Number.POSITIVE_INFINITY;
  let north = Number.NEGATIVE_INFINITY;
  for (const ring of rings) {
    for (const p of ring) {
      south = Math.min(south, p[1] as number);
      north = Math.max(north, p[1] as number);
    }
  }
  const mPerLng = METERS_PER_DEG_LAT * Math.cos((((south + north) / 2) * Math.PI) / 180);
  // An edge's far end is the next edge's near one, so its near ends are every corner.
  const corners = edgesOf(rings, (p) => [
    (p[0] as number) * mPerLng,
    (p[1] as number) * METERS_PER_DEG_LAT,
  ]);
  if (corners.length === 0) return 0;
  let farthest = 0;
  for (let i = 0; i < REACH_BEARINGS; i++) {
    farthest = Math.max(farthest, span(reach(corners, unit((i * 180) / REACH_BEARINGS))));
  }
  return farthest;
}

const reaches = new WeakMap<Polygon | MultiPolygon, number>();

/** {@link reachOfRings} of an outline, measured once for each. */
export function outlineReachMeters(outline: Polygon | MultiPolygon): number {
  const had = reaches.get(outline);
  if (had !== undefined) return had;
  const far = reachOfRings(ringsOf(outline));
  reaches.set(outline, far);
  return far;
}

/** Is this lake or bay too long for its parts to be a place? */
export const tooLongForParts = (outline: Polygon | MultiPolygon): boolean =>
  outlineReachMeters(outline) > PARTS_MAX_LENGTH_M;

/** The lake's balance point and how its water spreads about it. */
function balanceOf(edges: readonly Edge[]) {
  const [yMin, yMax] = reach(edges, [0, 1]);
  const rows = Array.from({ length: ROWS }, (_, i) => {
    const y = yMin + ((yMax - yMin) * (i + 0.5)) / ROWS;
    return { y, spans: spansAt(edges, y) };
  });
  let mass = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const { y, spans } of rows) {
    for (const [from, to] of spans) {
      const length = to - from;
      const mid = (from + to) / 2;
      mass += length;
      sx += length * mid;
      sy += length * y;
      sxx += (to ** 3 - from ** 3) / 3;
      sxy += length * mid * y;
      syy += length * y * y;
    }
  }
  if (!(mass > 0)) return null;
  const cx = sx / mass;
  const cy = sy / mass;
  return {
    rows,
    center: [cx, cy] as XY,
    xx: sxx / mass - cx * cx,
    xy: sxy / mass - cx * cy,
    yy: syy / mass - cy * cy,
  };
}

/** The long axis to the nearest 45°, or `null` for a lake about as wide as it is long. */
function longAxis(spread: { xx: number; xy: number; yy: number }): number | null {
  const half = (spread.xx + spread.yy) / 2;
  const swing = Math.hypot((spread.xx - spread.yy) / 2, spread.xy);
  const long = half + swing;
  const short = half - swing;
  if (long < ELONGATED_RATIO ** 2 * Math.max(short, 0)) return null;
  // The spread's angle from east, counterclockwise, as a bearing from north.
  const fromEast = (Math.atan2(2 * spread.xy, spread.xx - spread.yy) / 2) * (180 / Math.PI);
  return (((Math.round((90 - fromEast) / 45) * 45) % 180) + 180) % 180;
}

/**
 * The parts of a lake, from its rings. The rings may come in any order and direction, islands among
 * them. `null` when they hold no water.
 */
export function lakePartsOfRings(rings: readonly Ring[]): LakeParts | null {
  const first = rings.find((r) => r.length >= 3)?.[0];
  if (!first) return null;
  const [lng0, lat0] = first as [number, number];
  const mPerLng = METERS_PER_DEG_LAT * Math.max(Math.cos((lat0 * Math.PI) / 180), 1e-6);
  const toXY = (p: readonly number[]): XY => [
    ((p[0] as number) - lng0) * mPerLng,
    ((p[1] as number) - lat0) * METERS_PER_DEG_LAT,
  ];
  const toLngLat = ([x, y]: XY): Position => [lng0 + x / mPerLng, lat0 + y / METERS_PER_DEG_LAT];

  const edges = edgesOf(rings, toXY);
  if (edges.length === 0) return null;
  const balance = balanceOf(edges);
  if (!balance) return null;
  const axisDeg = longAxis(balance);

  const compass = COMPASS_SECTORS.map((_, i) => reach(edges, unit(i * 45)));
  const lengthM =
    axisDeg === null
      ? Math.max(...compass.map(([min, max]) => max - min))
      : span(compass[axisDeg / 45] as [number, number]);
  const pad = lengthM * OVERREACH;

  /** A quad or a longer ring given along (u) and out (w) from a part's own bearing. */
  const ringFrom = (bearing: number, points: readonly XY[]): Polygon => {
    const out = unit(bearing);
    const along = unit(bearing + 90);
    const ring = points.map(([u, w]) =>
      toLngLat([u * along[0] + w * out[0], u * along[1] + w * out[1]]),
    );
    ring.push(ring[0] as Position);
    return { type: 'Polygon', coordinates: [ring] };
  };

  /** The last third that way. */
  const end = (bearing: number): Polygon => {
    const [min, max] = reach(edges, unit(bearing));
    const [left, right] = reach(edges, unit(bearing + 90));
    const from = max - (max - min) * END_FRACTION;
    return ringFrom(bearing, [
      [left - pad, from],
      [right + pad, from],
      [right + pad, max + pad],
      [left - pad, max + pad],
    ]);
  };

  /**
   * The half along that shore, from the midline out: all of it, or only the third nearest one end.
   * `u` runs along the lake here, a quarter turn clockwise from the side's own bearing.
   */
  const side = (bearing: number, only?: 'low' | 'high'): Polygon => {
    const out = unit(bearing);
    const along = unit(bearing + 90);
    const turned = edges.map(
      ([x0, y0, x1, y1]): Edge => [
        x0 * out[0] + y0 * out[1],
        x0 * along[0] + y0 * along[1],
        x1 * out[0] + y1 * out[1],
        x1 * along[0] + y1 * along[1],
      ],
    );
    const [uMin, uMax] = reach(turned, [0, 1]);
    const length = uMax - uMin;
    const from = only === 'high' ? uMax - length * END_FRACTION : uMin;
    const to = only === 'low' ? uMin + length * END_FRACTION : uMax;
    // One run of stations for each stretch of water. A gap between two parts of one lake has no width
    // to split, and neither pond's middle has a say in where the other's is.
    const runs: XY[][] = [[]];
    for (let i = 0; i < STATIONS; i++) {
      const u = uMin + (length * (i + 0.5)) / STATIONS;
      const across = crossings(turned, u);
      if (across.length < 2) runs.push([]);
      else
        runs[runs.length - 1]?.push([
          u,
          ((across[0] as number) + (across[across.length - 1] as number)) / 2,
        ]);
    }
    const midline = runs.flatMap((run) =>
      run.map(([u], i): XY => {
        const near = run.slice(Math.max(0, i - MIDLINE_SMOOTHING), i + MIDLINE_SMOOTHING + 1);
        return [u, near.reduce((sum, [, w]) => sum + w, 0) / near.length];
      }),
    );
    const [wMin, wMax] = reach(turned, [1, 0]);
    // Specks of water every station fell between: split at the middle of their reach.
    if (midline.length === 0) midline.push([(from + to) / 2, (wMin + wMax) / 2]);
    const at = (u: number): number => {
      const next = midline.findIndex(([v]) => v >= u);
      if (next === 0) return (midline[0] as XY)[1];
      if (next === -1) return (midline[midline.length - 1] as XY)[1];
      const [u0, w0] = midline[next - 1] as XY;
      const [u1, w1] = midline[next] as XY;
      return w0 + ((u - u0) / (u1 - u0)) * (w1 - w0);
    };
    const low = only === 'high' ? from : from - pad;
    const high = only === 'low' ? to : to + pad;
    return ringFrom(bearing, [
      [low, at(low)],
      ...midline.filter(([u]) => u > low && u < high),
      [high, at(high)],
      [high, wMax + pad],
      [low, wMax + pad],
    ]);
  };

  const shapes = {} as Record<PartitionSector, Polygon>;
  COMPASS_SECTORS.forEach((sector, i) => {
    const bearing = i * 45;
    const offAxis = axisDeg === null ? 0 : offAxisDeg(bearing, axisDeg);
    if (offAxis === 90) shapes[sector] = side(bearing);
    // A corner of a lake that runs along a compass line. On one that runs corner to corner, "north" is
    // simply how far north the lake goes.
    else if (axisDeg !== null && !isDiagonal(axisDeg) && offAxis !== 0) {
      // Its side is the cardinal bearing across the lake; its end, the one along it.
      const across = [bearing - 45, bearing + 45].find(
        (b) => offAxisDeg(b, axisDeg) === 90,
      ) as number;
      shapes[sector] = side(across, across < bearing ? 'high' : 'low');
    } else shapes[sector] = end(bearing);
  });

  const center = nearestWater(balance.rows, balance.center);
  const radiusM = lengthM * MIDDLE_RADIUS_OF_LENGTH;
  const disc = Array.from({ length: 48 }, (_, i): Position => {
    const [dx, dy] = unit((360 * i) / 48);
    return toLngLat([center[0] + dx * radiusM, center[1] + dy * radiusM]);
  });
  disc.push(disc[0] as Position);
  shapes.middle = { type: 'Polygon', coordinates: [disc] };

  const [lng, lat] = toLngLat(center) as [number, number];
  const offWaterM = Math.hypot(center[0] - balance.center[0], center[1] - balance.center[1]);
  const [balanceLng, balanceLat] = toLngLat(balance.center) as [number, number];
  const middle = {
    center: { lat, lng },
    radiusM,
    offWaterM,
    balance: { lat: balanceLat, lng: balanceLng },
  };
  return { axisDeg, middle, shapes };
}

const span = ([min, max]: readonly [number, number]): number => max - min;

/** The balance point, or the water nearest it: a bent lake balances on its shore, or past it. */
function nearestWater(
  rows: readonly { y: number; spans: readonly [number, number][] }[],
  [cx, cy]: XY,
): XY {
  let best: XY = [cx, cy];
  let bestD = Number.POSITIVE_INFINITY;
  for (const { y, spans } of rows) {
    for (const [from, to] of spans) {
      const inset = (to - from) * 0.1;
      const x = Math.min(Math.max(cx, from + inset), to - inset);
      const d = Math.hypot(x - cx, y - cy);
      if (d < bestD) {
        bestD = d;
        best = [x, y];
      }
    }
  }
  return best;
}

export function lakeParts(geom: Polygon | MultiPolygon): LakeParts | null {
  return lakePartsOfRings(ringsOf(geom));
}

/**
 * The share of a part's water that is in one piece, `0` when it holds none. A lake that splits into
 * two arms to the north has no one "north end", and a word for both would mark water nobody meant.
 */
export function biggestPieceShare(rings: readonly Ring[], part: Polygon): number {
  const same = (p: readonly number[]): XY => [p[0] as number, p[1] as number];
  const water = edgesOf(rings, same);
  const inPart = edgesOf(part.coordinates, same);
  const [yMin, yMax] = reach(inPart, [0, 1]);
  const [waterMin, waterMax] = reach(water, [0, 1]);
  const from = Math.max(yMin, waterMin);
  const to = Math.min(yMax, waterMax);
  if (!(to > from)) return 0;
  // Each stretch on a line joins the ones it touches on the line above.
  const parent: number[] = [];
  const size: number[] = [];
  const root = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] as number;
    return r;
  };
  let above: { from: number; to: number; id: number }[] = [];
  for (let row = 0; row < ROWS; row++) {
    const y = from + ((to - from) * (row + 0.5)) / ROWS;
    const here: typeof above = [];
    for (const [a0, a1] of spansAt(water, y)) {
      for (const [b0, b1] of spansAt(inPart, y)) {
        const lo = Math.max(a0, b0);
        const hi = Math.min(a1, b1);
        if (hi <= lo) continue;
        const id = parent.length;
        parent.push(id);
        size.push(hi - lo);
        for (const other of above) {
          if (other.from >= hi || other.to <= lo) continue;
          const [ra, rb] = [root(other.id), root(id)];
          if (ra === rb) continue;
          parent[rb] = ra;
          size[ra] = (size[ra] as number) + (size[rb] as number);
        }
        here.push({ from: lo, to: hi, id });
      }
    }
    above = here;
  }
  let total = 0;
  let biggest = 0;
  parent.forEach((p, i) => {
    if (p !== i) return;
    const s = size[i] as number;
    total += s;
    if (s > biggest) biggest = s;
  });
  return total > 0 ? biggest / total : 0;
}

/** Has this lake a middle anyone means? A horseshoe balances in its hollow, on the land. */
export const hasMiddle = ({ middle }: Pick<LakeParts, 'middle'>): boolean =>
  middle.offWaterM <= middle.radiusM * MIDDLE_MAX_OFF_WATER;

/**
 * The words worth offering for a lake: those whose water is mostly in one place. The rest still draw
 * and still store for a report that already says them.
 */
export function offeredParts(rings: readonly Ring[]): PartitionSector[] {
  const parts = lakePartsOfRings(rings);
  if (!parts) return [];
  return PARTITION_SECTORS.filter(
    (sector) =>
      (sector !== 'middle' || hasMiddle(parts)) &&
      biggestPieceShare(rings, parts.shapes[sector]) >= OFFERED_MIN_SHARE,
  );
}
