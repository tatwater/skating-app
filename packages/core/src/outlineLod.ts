/**
 * **An outline's coarse level of detail** (B01-3x, D382) — what the skater map draws below
 * `FULL_OUTLINE_MIN_ZOOM`, and what the side list's silhouettes are cut from.
 *
 * Ramer–Douglas–Peucker per ring, with three promises a property test holds it to, because a map that
 * drops a lake's island or draws a bowtie is a wrong map:
 *
 * - **Never more crossings than the source.** Plain RDP can pull a stretch of shore across an island
 *   near it, or across a narrow inlet's far side. Wherever the answer has two rings (or two stretches
 *   of one) crossing more often than the source did, each simplified edge in those crossings gets back
 *   the source point farthest from it, and the check runs again — so the shore is refined only where
 *   it met something, and a great lake keeps its simplification everywhere else. It ends: an edge
 *   with no source point left inside it is a source edge, and source edges cross only as the source
 *   did.
 * - **Every ring kept.** An island, a hole, a part of a multipolygon: each comes out as a ring, never
 *   dropped, so a lake's islands stay where they are.
 * - **No ring emptied.** A ring of four or more positions comes out with at least four (three corners
 *   and the closing repeat), even when the whole ring is smaller than the tolerance.
 *
 * Every point in the answer is a source point, in source order. Pure and deterministic, so the
 * server's writer and a test give the same answer.
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import { segmentsIntersect } from './geometry';

type Geom = Polygon | MultiPolygon;
type Pt = [number, number];

/** A ring's least positions: three corners and the repeat that closes it. */
const MIN_RING = 4;
/** Meters in a degree of latitude, for the local projection RDP measures in. */
const M_PER_DEG = 111_320;

/** A ring's points projected to local meters around its first point (flat at a lake's scale). */
function project(ring: readonly Position[]): Pt[] {
  const lat0 = (ring[0]?.[1] as number) ?? 0;
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  return ring.map((p) => [(p[0] as number) * kx, (p[1] as number) * M_PER_DEG]);
}

/** Distance from `p` to segment `a–b`, in the projected plane. */
function segmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t =
    len === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** The source index strictly inside `from…to` farthest from their chord, or `-1` with none. */
function farthest(xy: readonly Pt[], from: number, to: number): { at: number; d: number } {
  let at = -1;
  let d = -1;
  for (let i = from + 1; i < to; i++) {
    const di = segmentDistance(xy[i] as Pt, xy[from] as Pt, xy[to] as Pt);
    if (di > d) {
      d = di;
      at = i;
    }
  }
  return { at, d };
}

/**
 * The indices RDP keeps of a closed ring at `toleranceM`, sorted, first and last (the closing repeat)
 * included, never fewer than {@link MIN_RING} when the ring has that many.
 */
export function keptIndices(ring: readonly Position[], toleranceM: number): number[] {
  const n = ring.length;
  if (n <= MIN_RING) return Array.from({ length: n }, (_, i) => i);
  const xy = project(ring);
  const keep = new Array<boolean>(n).fill(false);
  keep[0] = true;
  keep[n - 1] = true;
  // Explicit stack: a shoreline can be thousands of points, and RDP's worst depth is its length.
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop() as [number, number];
    const { at, d } = farthest(xy, from, to);
    if (at === -1 || d <= toleranceM) continue;
    keep[at] = true;
    stack.push([from, at], [at, to]);
  }
  const kept = keep.flatMap((k, i) => (k ? [i] : []));
  if (kept.length >= MIN_RING) return kept;
  // Narrower than the tolerance: three corners that enclose the most of it — the start, the point
  // farthest from it, and the point farthest off that line — so it still encloses something where the
  // source did (three corners picked by position alone could all sit on one straight bank and enclose
  // nothing). A ring with no area anywhere is kept as it is.
  const open = n - 1;
  const origin = xy[0] as Pt;
  let far = -1;
  let farD = 0;
  for (let i = 1; i < open; i++) {
    const p = xy[i] as Pt;
    const d = Math.hypot(p[0] - origin[0], p[1] - origin[1]);
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  let third = -1;
  let area = 0;
  if (far !== -1) {
    const f = xy[far] as Pt;
    for (let i = 1; i < open; i++) {
      if (i === far) continue;
      const p = xy[i] as Pt;
      const a = Math.abs(
        (f[0] - origin[0]) * (p[1] - origin[1]) - (f[1] - origin[1]) * (p[0] - origin[0]),
      );
      if (a > area) {
        area = a;
        third = i;
      }
    }
  }
  if (third === -1) return Array.from({ length: n }, (_, i) => i);
  return [0, Math.min(far, third), Math.max(far, third), n - 1];
}

/** One closed ring simplified to `toleranceM` (its kept points, see {@link keptIndices}). */
export function coarseRing(ring: readonly Position[], toleranceM: number): Pt[] {
  return keptIndices(ring, toleranceM).map((i) => [ring[i]?.[0] as number, ring[i]?.[1] as number]);
}

/** Every ring of an outline, in order: each part's rings, outer first. */
function ringsOf(geom: Geom): Position[][] {
  if (geom.type === 'Polygon') return geom.coordinates;
  if (geom.type === 'MultiPolygon') return geom.coordinates.flat();
  return [];
}

/** One edge, with its box and where it sits, for the sweep. */
interface Edge {
  a: Pt;
  b: Pt;
  ring: number;
  index: number;
  last: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** A crossing: the two edges, each as its ring and its index in that ring. */
export type Crossing = [ringA: number, edgeA: number, ringB: number, edgeB: number];

/**
 * The pairs of edges of these closed rings that cross or touch, adjacent edges of one ring aside
 * (they share a vertex by construction) — found up to `cap`, past which it stops. A sweep over the
 * edges sorted by west edge, so an outline of thousands of edges costs about its length times the few
 * edges near each, not its length squared.
 */
export function crossings(
  rings: readonly (readonly Position[])[],
  cap = Number.POSITIVE_INFINITY,
): Crossing[] {
  const edges: Edge[] = [];
  rings.forEach((ring, r) => {
    const last = ring.length - 2;
    for (let i = 0; i + 1 < ring.length; i++) {
      const a = [ring[i]?.[0] as number, ring[i]?.[1] as number] as Pt;
      const b = [ring[i + 1]?.[0] as number, ring[i + 1]?.[1] as number] as Pt;
      edges.push({
        a,
        b,
        ring: r,
        index: i,
        last,
        minX: Math.min(a[0], b[0]),
        maxX: Math.max(a[0], b[0]),
        minY: Math.min(a[1], b[1]),
        maxY: Math.max(a[1], b[1]),
      });
    }
  });
  edges.sort((p, q) => p.minX - q.minX);
  const found: Crossing[] = [];
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i] as Edge;
    for (let j = i + 1; j < edges.length; j++) {
      const f = edges[j] as Edge;
      if (f.minX > e.maxX) break;
      if (f.minY > e.maxY || f.maxY < e.minY) continue;
      if (e.ring === f.ring) {
        const d = Math.abs(e.index - f.index);
        if (d <= 1 || d === e.last) continue;
      }
      if (segmentsIntersect(e.a, e.b, f.a, f.b)) {
        found.push([e.ring, e.index, f.ring, f.index]);
        if (found.length >= cap) return found;
      }
    }
  }
  return found;
}

/** Whether any two edges of these rings cross or touch. */
export function ringsCross(rings: readonly (readonly Position[])[]): boolean {
  return crossings(rings, 1).length > 0;
}

/** Crossings counted by the pair of rings they join (`a/b`, the lower ring first). */
function pairCounts(found: readonly Crossing[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [a, , b] of found) {
    const key = a <= b ? `${a}/${b}` : `${b}/${a}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Positions in an outline, every ring counted. */
export function outlinePositions(geom: Geom): number {
  return ringsOf(geom).reduce((n, r) => n + r.length, 0);
}

/**
 * **The coarse outline**: every ring simplified to `toleranceM`, no pair of rings crossing more often
 * than in the source, every ring kept (see the module). The source's crossings are counted once, and
 * only when the answer has some: real shorelines touch (an island sharing a vertex with the shore),
 * and that touch costs the shore nothing.
 */
export function coarseOutline(geom: Geom, toleranceM: number): Geom {
  // Not areal (a stored point or line, which the schema allows): nothing to simplify.
  if (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon') return geom;
  const src = ringsOf(geom);
  const xy = src.map(project);
  const kept = src.map((r) => keptIndices(r, toleranceM));
  const build = () =>
    kept.map((ks, r) =>
      ks.map((i): Position => [src[r]?.[i]?.[0] as number, src[r]?.[i]?.[1] as number]),
    );
  let out = build();
  let source: Map<string, number> | null = null;
  for (;;) {
    const found = crossings(out);
    if (found.length === 0) break;
    source ??= pairCounts(crossings(src));
    const counts = pairCounts(found);
    // Each simplified edge in a pair of rings crossing more often than the source's: refined.
    const split = new Map<number, Set<number>>();
    for (const [a, ea, b, eb] of found) {
      const key = a <= b ? `${a}/${b}` : `${b}/${a}`;
      if ((counts.get(key) ?? 0) <= (source.get(key) ?? 0)) continue;
      for (const [r, e] of [
        [a, ea],
        [b, eb],
      ] as const) {
        if (!split.has(r)) split.set(r, new Set());
        split.get(r)?.add(e);
      }
    }
    let moved = false;
    for (const [r, edges] of split) {
      const ks = kept[r] as number[];
      const add: number[] = [];
      for (const e of edges) {
        const { at } = farthest(xy[r] as Pt[], ks[e] as number, ks[e + 1] as number);
        if (at !== -1) add.push(at);
      }
      if (add.length === 0) continue;
      moved = true;
      kept[r] = [...new Set([...ks, ...add])].sort((p, q) => p - q);
    }
    // Every edge left in a worse pair is a source edge: those cross as the source did.
    if (!moved) break;
    out = build();
  }
  let next = 0;
  const take = () => out[next++] as Position[];
  if (geom.type === 'Polygon') return { type: 'Polygon', coordinates: geom.coordinates.map(take) };
  return { type: 'MultiPolygon', coordinates: geom.coordinates.map((p) => p.map(take)) };
}
