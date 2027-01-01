/**
 * **The part of a lake's outline a small shape can meet** (B07) — so a clip against an outline of
 * 20,000 points does the work of the few dozen near the shape, and gives the answer the whole
 * outline would.
 *
 * A clip asks one thing of the outline: which points of the shape are on the water. Inside a box
 * that holds the shape, only the outline's own edges there can change that answer, and outside the
 * box only *which way round the box* the rest of each ring goes. So every edge that reaches the box
 * is kept exactly as stored — same points, so the clipper meets the same edges and computes the
 * same crossings — and each run of edges that stays clear of it is replaced by a short detour round
 * a rectangle outside the box, going the same way round. Points of the box are then inside the
 * cropped outline exactly when they are inside the real one.
 *
 * Whenever a ring cannot be cropped so — a run that winds round the box more than once, or a
 * detour that would cross a kept edge — it is tried again with more room round the box, and then the
 * whole outline is returned, and the clip is today's.
 * `outlineCrop.test.ts` holds the clip's answer equal to the whole outline's, byte for byte.
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';

/** An axis-aligned box in lng/lat. */
export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type ShoreNear =
  /** No edge of the outline reaches the box, and the box is off the water. */
  | { kind: 'off' }
  /**
   * A smaller outline that agrees with the real one everywhere in the box. `allWater` when no shore
   * reaches the box at all, so a shape in it is on the water whole and there's nothing to clip.
   */
  | { kind: 'cropped'; outline: Polygon | MultiPolygon; allWater?: true }
  /** Could not be cropped safely: use the whole outline. */
  | { kind: 'whole' };

/** The box of a geometry's points, grown by 5% of its size and at least `minPad` degrees. */
export function paddedBoxOf(geom: Polygon | MultiPolygon, minPad = 1e-6): Box {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const parts = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const rings of parts)
    for (const ring of rings)
      for (const [x, y] of ring as [number, number][]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
  const padX = Math.max((maxX - minX) * 0.05, minPad);
  const padY = Math.max((maxY - minY) * 0.05, minPad);
  return { minX: minX - padX, minY: minY - padY, maxX: maxX + padX, maxY: maxY + padY };
}

type Pt = [number, number];

function inBox([x, y]: Pt, b: Box): boolean {
  return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
}

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/** Do segments pq and rs meet (touching counts)? */
function segmentsMeet(p: Pt, q: Pt, r: Pt, s: Pt): boolean {
  if (
    Math.max(p[0], q[0]) < Math.min(r[0], s[0]) ||
    Math.max(r[0], s[0]) < Math.min(p[0], q[0]) ||
    Math.max(p[1], q[1]) < Math.min(r[1], s[1]) ||
    Math.max(r[1], s[1]) < Math.min(p[1], q[1])
  )
    return false;
  const d1 = cross(r, s, p);
  const d2 = cross(r, s, q);
  const d3 = cross(p, q, r);
  const d4 = cross(p, q, s);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)))
    return true;
  // Collinear or touching: any endpoint on the other segment.
  const on = (a: Pt, b: Pt, c: Pt) =>
    cross(a, b, c) === 0 &&
    Math.min(a[0], b[0]) <= c[0] &&
    c[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= c[1] &&
    c[1] <= Math.max(a[1], b[1]);
  return on(r, s, p) || on(r, s, q) || on(p, q, r) || on(p, q, s);
}

/** Does segment pq reach the box (an endpoint in it, or crossing one of its sides)? */
function segmentReachesBox(p: Pt, q: Pt, b: Box): boolean {
  if (inBox(p, b) || inBox(q, b)) return true;
  if (
    Math.max(p[0], q[0]) < b.minX ||
    Math.min(p[0], q[0]) > b.maxX ||
    Math.max(p[1], q[1]) < b.minY ||
    Math.min(p[1], q[1]) > b.maxY
  )
    return false;
  const c: Pt[] = [
    [b.minX, b.minY],
    [b.maxX, b.minY],
    [b.maxX, b.maxY],
    [b.minX, b.maxY],
  ];
  for (let i = 0; i < 4; i++) if (segmentsMeet(p, q, c[i] as Pt, c[(i + 1) % 4] as Pt)) return true;
  return false;
}

/** The angle a path turns through round `c`, in radians. */
function turning(path: readonly Pt[], c: Pt): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1] as Pt;
    const b = path[i] as Pt;
    const ax = a[0] - c[0];
    const ay = a[1] - c[1];
    const bx = b[0] - c[0];
    const by = b[1] - c[1];
    total += Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
  }
  return total;
}

/** Is `p` inside the ring (even-odd)? */
function inRing(p: Pt, ring: readonly Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as Pt;
    const [xj, yj] = ring[j] as Pt;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

function signedArea(ring: readonly Position[]): number {
  let s = 0;
  for (let i = 1; i < ring.length; i++) {
    const [x0, y0] = ring[i - 1] as Pt;
    const [x1, y1] = ring[i] as Pt;
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}

/** A position round a rectangle's edge, 0 to 4 counterclockwise from its lower-left corner. */
function perimeterPos([x, y]: Pt, r: Box): number {
  const w = r.maxX - r.minX;
  const h = r.maxY - r.minY;
  if (y === r.minY) return (x - r.minX) / w;
  if (x === r.maxX) return 1 + (y - r.minY) / h;
  if (y === r.maxY) return 2 + (r.maxX - x) / w;
  return 3 + (r.maxY - y) / h;
}

const CORNERS = (r: Box): Pt[] => [
  [r.minX, r.minY],
  [r.maxX, r.minY],
  [r.maxX, r.maxY],
  [r.minX, r.maxY],
];

/** Where the ray from `c` through `a` leaves the rectangle (a is inside it). */
function project(a: Pt, c: Pt, r: Box): Pt {
  const dx = a[0] - c[0];
  const dy = a[1] - c[1];
  const tx =
    dx > 0 ? (r.maxX - c[0]) / dx : dx < 0 ? (r.minX - c[0]) / dx : Number.POSITIVE_INFINITY;
  const ty =
    dy > 0 ? (r.maxY - c[1]) / dy : dy < 0 ? (r.minY - c[1]) / dy : Number.POSITIVE_INFINITY;
  if (tx <= ty) return [dx > 0 ? r.maxX : r.minX, c[1] + tx * dy];
  return [c[0] + ty * dx, dy > 0 ? r.maxY : r.minY];
}

/** The corners passed walking the rectangle from position `from` to `to`, one way round. */
function cornersBetween(from: number, to: number, r: Box, counterclockwise: boolean): Pt[] {
  const corners = CORNERS(r);
  const out: Pt[] = [];
  if (counterclockwise) {
    let end = to;
    while (end <= from) end += 4;
    for (let k = Math.floor(from) + 1; k < end; k++) out.push(corners[k % 4] as Pt);
  } else {
    let end = to;
    while (end >= from) end -= 4;
    for (let k = Math.ceil(from) - 1; k > end; k--) out.push(corners[((k % 4) + 4) % 4] as Pt);
  }
  return out;
}

function grow(r: Box, by: number): Box {
  const w = (r.maxX - r.minX) * by;
  const h = (r.maxY - r.minY) * by;
  return { minX: r.minX - w, minY: r.minY - h, maxX: r.maxX + w, maxY: r.maxY + h };
}

const TURN_EPS = 1e-6;

/** The ring with its first point repeated at the end, if it isn't already. */
function closedRing(ring: Position[]): Position[] {
  const first = ring[0];
  const last = ring.at(-1);
  if (first === undefined || last === undefined) return ring;
  return first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
}

/**
 * The outline as a shape inside `box` meets it. `box` should hold the shape with room to spare
 * (`paddedBoxOf`).
 */
export function shoreNear(outline: Polygon | MultiPolygon, box: Box): ShoreNear {
  const longest = Math.max(box.maxX - box.minX, box.maxY - box.minY);
  let near: ShoreNear = { kind: 'whole' };
  for (const share of ROOM) {
    const room = longest * share;
    near = cropTo(outline, {
      minX: box.minX - room,
      minY: box.minY - room,
      maxX: box.maxX + room,
      maxY: box.maxY + room,
    });
    if (near.kind !== 'whole') break;
  }
  return near;
}

/**
 * How much room round the box the crop is given, as a share of its longer side: none, then more each time
 * it can't be made. A ragged shore along a long thin shape goes in and out of the shape's own box at every
 * tooth, and no detour gets round that. A little farther out it's crossed once at each end. The crop agrees
 * with the outline everywhere in the larger box, so it does in the one asked about.
 */
const ROOM = [0, 0.1, 0.3] as const;

function cropTo(outline: Polygon | MultiPolygon, box: Box): ShoreNear {
  // Every ring taken as closed, as the clipper takes it: the walk below reads edge i as ring[i] to
  // ring[i + 1] and wraps at the last, which a ring whose last point doesn't repeat its first would
  // otherwise lose — its closing edge never asked about, and a wrong edge drawn in its place.
  const parts = (outline.type === 'Polygon' ? [outline.coordinates] : outline.coordinates).map(
    (rings) => rings.map(closedRing),
  );
  const c: Pt = [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2];

  // Which edges reach the box, ring by ring.
  const reach = parts.map((rings) =>
    rings.map((ring) => {
      const flags: boolean[] = [];
      for (let i = 0; i + 1 < ring.length; i++)
        flags.push(segmentReachesBox(ring[i] as Pt, ring[i + 1] as Pt, box));
      return flags;
    }),
  );
  if (!reach.some((rings) => rings.some((flags) => flags.some(Boolean)))) {
    // Nothing reaches the box: it is wholly off the water, or wholly on it — and then a rectangle
    // round it is all of the outline a clip there can meet.
    const inside = parts.some(
      (rings) =>
        rings[0] !== undefined &&
        inRing(c, rings[0]) &&
        !rings.slice(1).some((hole) => inRing(c, hole)),
    );
    if (!inside) return { kind: 'off' };
    const r = grow(box, 0.1);
    return {
      kind: 'cropped',
      allWater: true,
      outline: { type: 'Polygon', coordinates: [[...CORNERS(r), CORNERS(r)[0] as Pt]] },
    };
  }

  // A rectangle outside the box and every kept point, for the detours to run round.
  let frame: Box = { ...box };
  for (const [pi, rings] of parts.entries())
    for (const [ri, ring] of rings.entries()) {
      const flags = reach[pi]?.[ri] as boolean[];
      for (let i = 0; i < flags.length; i++) {
        if (!flags[i]) continue;
        for (const [x, y] of [ring[i], ring[i + 1]] as Pt[]) {
          if (x < frame.minX) frame.minX = x;
          if (x > frame.maxX) frame.maxX = x;
          if (y < frame.minY) frame.minY = y;
          if (y > frame.maxY) frame.maxY = y;
        }
      }
    }
  frame = grow(frame, 0.1);
  let detourCount = 0;
  const nextFrame = () => grow(frame, 0.01 * ++detourCount);

  const kept: [Pt, Pt][] = [];
  const detours: [Pt, Pt][] = [];
  const outParts: Position[][][] = [];
  for (const [pi, rings] of parts.entries()) {
    const outRings: Position[][] = [];
    let dropPart = false;
    for (const [ri, ring] of rings.entries()) {
      const flags = reach[pi]?.[ri] as boolean[];
      const n = flags.length;
      if (n < 3) return { kind: 'whole' };
      if (!flags.some(Boolean)) {
        if (inRing(c, ring)) {
          // Goes round the box without reaching it: any ring round it the same way agrees.
          const r = nextFrame();
          const rect = [...CORNERS(r), CORNERS(r)[0] as Pt];
          if (signedArea(rect) > 0 !== signedArea(ring) > 0) rect.reverse();
          outRings.push(rect);
        } else if (ri === 0) {
          dropPart = true; // an outer ring off to one side: its whole polygon is
          break;
        }
        continue; // a hole off to one side
      }
      if (flags.every(Boolean)) {
        for (let i = 0; i < n; i++) kept.push([ring[i] as Pt, ring[i + 1] as Pt]);
        outRings.push(ring);
        continue;
      }
      // Start where a kept chain begins, and walk every edge once: a kept edge as it is, a dropped
      // run as a detour round the rectangle that goes the same way round the box as the run did.
      let i = 0;
      while (!(flags[i] && !flags[(i + n - 1) % n])) i++;
      const out: Pt[] = [ring[i] as Pt];
      let walked = 0;
      while (walked < n) {
        if (flags[i]) {
          kept.push([ring[i] as Pt, ring[i + 1] as Pt]);
          out.push(ring[i + 1] as Pt);
          i = (i + 1) % n;
          walked++;
          continue;
        }
        const run: Pt[] = [ring[i] as Pt];
        while (!flags[i]) {
          run.push(ring[i + 1] as Pt);
          i = (i + 1) % n;
          walked++;
        }
        const a = run[0] as Pt;
        const b = run.at(-1) as Pt;
        const r = nextFrame();
        const pa = project(a, c, r);
        const pb = project(b, c, r);
        const want = turning(run, c);
        let detour: Pt[] | null = null;
        for (const ccw of [true, false]) {
          const path: Pt[] = [
            a,
            pa,
            ...cornersBetween(perimeterPos(pa, r), perimeterPos(pb, r), r, ccw),
            pb,
            b,
          ];
          if (Math.abs(turning(path, c) - want) < TURN_EPS) {
            detour = path;
            break;
          }
        }
        if (!detour) return { kind: 'whole' };
        for (let k = 1; k < detour.length; k++)
          detours.push([detour[k - 1] as Pt, detour[k] as Pt]);
        out.push(...detour.slice(1));
      }
      outRings.push(out);
    }
    if (!dropPart && outRings.length > 0) outParts.push(outRings);
  }

  // A detour must not cross a kept edge (where it starts and ends is shared, and allowed).
  const same = (p: Pt, q: Pt) => p[0] === q[0] && p[1] === q[1];
  for (const [p, q] of detours)
    for (const [r, s] of kept) {
      if (same(p, r) || same(p, s) || same(q, r) || same(q, s)) continue;
      if (segmentsMeet(p, q, r, s)) return { kind: 'whole' };
    }

  if (outParts.length === 0) return { kind: 'off' };
  return {
    kind: 'cropped',
    outline:
      outParts.length === 1
        ? { type: 'Polygon', coordinates: outParts[0] as Position[][] }
        : { type: 'MultiPolygon', coordinates: outParts },
  };
}
