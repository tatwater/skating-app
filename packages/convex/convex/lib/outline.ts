/**
 * **What an outline is, in the few numbers the geometry facts read off it** — its size, its stamp and
 * its kept ring. Pure, and importing nothing of the database's, so both the facts (`lib/bodyGeo.ts`)
 * and the cell index's shape rows (`lib/bodyShapes.ts`) derive them from one copy.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc } from '../_generated/dataModel';

type Geom = Polygon | MultiPolygon;

/** Points a stored neighbor outline keeps — enough to draw at the console's scale. */
export const NEIGHBOR_RING_POINTS = 48;

/** The outer rings of an outline. */
export function outerRings(geom: Geom): number[][][] {
  if (geom.type === 'Polygon') return [geom.coordinates[0] ?? []];
  if (geom.type === 'MultiPolygon') return geom.coordinates.map((p) => p[0] ?? []);
  return [];
}

/** How many positions an outline holds, every ring counted. */
export function vertexCount(geom: Geom): number {
  const polys =
    geom.type === 'Polygon'
      ? [geom.coordinates]
      : geom.type === 'MultiPolygon'
        ? geom.coordinates
        : [];
  return polys.reduce((n, p) => n + p.reduce((m, r) => m + r.length, 0), 0);
}

/** One scratch view for {@link coordinateHash}: a double's two 32-bit words. */
const HASH_VIEW = new DataView(new ArrayBuffer(8));

/**
 * A 32-bit FNV-1a hash over every coordinate of an outline, ring boundaries included — so a
 * shoreline redrawn at the same vertex count inside the same box still moves the stamp.
 */
function coordinateHash(coordinates: unknown): string {
  let h = 0x811c9dc5;
  const visit = (v: unknown) => {
    if (Array.isArray(v)) {
      h = Math.imul(h ^ (0x9e3779b9 + v.length), 0x01000193);
      for (const x of v) visit(x);
    } else if (typeof v === 'number') {
      HASH_VIEW.setFloat64(0, v);
      h = Math.imul(h ^ HASH_VIEW.getUint32(0), 0x01000193);
      h = Math.imul(h ^ HASH_VIEW.getUint32(4), 0x01000193);
    }
  };
  visit(coordinates);
  return (h >>> 0).toString(36);
}

/**
 * What an outline's facts were computed for: its size, its box and a hash of its coordinates. Moves
 * when the outline does — a reshape at the same vertex count inside the same box included, which a
 * size-and-box stamp alone missed (the holders of its outline were never fanned out to).
 */
export function outlineStamp(body: Pick<Doc<'waterBodies'>, 'polygon' | 'bbox'>): string {
  const b = body.bbox;
  const geom = body.polygon as unknown as Geom;
  return `${vertexCount(geom)}:${b.minLng},${b.minLat},${b.maxLng},${b.maxLat}:${coordinateHash(geom.coordinates)}`;
}

/** The largest outer ring of an outline, kept to at most `max` points and closed. */
export function simplifiedRing(geom: Geom, max = NEIGHBOR_RING_POINTS): [number, number][] {
  // The largest ring by area, not by vertex count: a town's detailed island would otherwise stand in
  // for its mainland (Greptile on #122).
  const ring = outerRings(geom).sort((a, b) => ringArea(b) - ringArea(a))[0] ?? [];
  const open = ring.length > 1 ? ring.slice(0, -1) : ring;
  const step = Math.max(1, open.length / max);
  const out: [number, number][] = [];
  for (let i = 0; i < open.length && out.length < max; i += step) {
    const p = open[Math.floor(i)];
    if (p !== undefined && p.length >= 2) out.push([p[0] as number, p[1] as number]);
  }
  const first = out[0];
  if (first !== undefined) out.push([first[0], first[1]]);
  return out;
}

/** A ring's planar area in square degrees (shoelace) — enough to tell its parts apart by size. */
function ringArea(ring: readonly number[][]): number {
  let sum = 0;
  for (let i = 0; i + 1 < ring.length; i++) {
    const a = ring[i] as number[];
    const b = ring[i + 1] as number[];
    sum += (a[0] as number) * (b[1] as number) - (b[0] as number) * (a[1] as number);
  }
  return Math.abs(sum) / 2;
}
