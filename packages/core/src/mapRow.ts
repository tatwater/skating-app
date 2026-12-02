/**
 * **A body as the skater map draws it** (B01-3x, D390) — the row `waterBodies.mapTile` returns, one a
 * listed body, and everything either client's map, labels, weather dim, side list and offline cache
 * read of a body, cut from it by one rule ({@link mapRowFieldsOf}) the server's writer and its audit
 * share. The outline is not here: it is fetched apart, once per `(id, stamp, lod)`, and kept on the
 * device (`waterBodies.mapOutlines`, `waterBodies.outline`).
 *
 * **What a signed-out visitor may see, and no more** (the queries need no sign-in): a listed body's
 * name, class, where to put its label, its size, depth and states, its outline's stamp, and whether
 * it is active, dormant or removed — never who removed it or why, a moderator's note, a dormancy's reason, review state,
 * duplicate suspicion, or any person's id. `access` is the public-access verdict alone (the body page
 * shows it to anyone), which the side list sorts by.
 */

import type { BBox, LatLng } from './geometry';
import type { PublicAccessVerdict } from './publicAccess';
import { type StandingInput, standingOf } from './standing';
import type { WaterBodyClass } from './types';

/** A listed body's standing, as the map tells them apart. */
export const MAP_STANDINGS = ['active', 'dormant', 'removed'] as const;
export type MapStanding = (typeof MAP_STANDINGS)[number];

/** The fields of a map row, as stored and as served (the server adds the body's id). */
export interface MapRowFields {
  name: string;
  type: WaterBodyClass;
  /**
   * `standingOf(body).standing` — `active`, or dimmed as `dormant` or `removed` (D48, A07b); never the
   * reason. A favorite is pinned at every zoom unless `removed` (A07b). `unlisted` has no row.
   */
  standing: MapStanding;
  /** The public-access verdict, when one was ruled. */
  access?: PublicAccessVerdict;
  /** Where its label and weather sample sit: `interiorPoint ?? representativePoint ?? centroid`. */
  anchor: LatLng;
  /** The drive-time band's point (`bandForCoord`) and the offline cache's. */
  centroid: LatLng;
  surfaceAreaSqM?: number;
  maxDepthM?: number;
  states?: string[];
  bbox: BBox;
  /** `outlineStamp` of the outline: a new stamp means fetch the outline again. */
  stamp: string;
  /** Positions in the coarse and the full outline — whether a tile's outlines carry them. */
  coarseVertices: number;
  fullVertices: number;
}

/** A map row as a client holds it. */
export interface MapRow extends MapRowFields {
  id: string;
}

/** The body fields a map row is cut from. */
export type MapRowSource = StandingInput & {
  name: string;
  type: WaterBodyClass;
  centroid: LatLng;
  interiorPoint?: LatLng | undefined;
  representativePoint?: LatLng | undefined;
  surfaceAreaSqM?: number | undefined;
  maxDepthM?: number | undefined;
  states?: string[] | undefined;
  bbox: BBox;
};

const point = (p: LatLng): LatLng => ({ lat: p.lat, lng: p.lng });

/**
 * **The one rule** a map row is cut by: the body's fields as the map draws them, its outline's stamp
 * and vertex counts handed in (they are the server's to compute). Absent optional fields stay absent,
 * so two cuts of one body compare equal field by field.
 */
export function mapRowFieldsOf(
  body: MapRowSource,
  outline: { stamp: string; coarseVertices: number; fullVertices: number },
): MapRowFields {
  const access = body.publicAccess?.verdict;
  const standing = standingOf(body).standing;
  return {
    name: body.name,
    type: body.type,
    // An unlisted body has no row; were one cut, it would read as removed, never as active.
    standing: standing === 'unlisted' ? 'removed' : standing,
    ...(access !== undefined ? { access } : {}),
    anchor: point(body.interiorPoint ?? body.representativePoint ?? body.centroid),
    centroid: point(body.centroid),
    ...(body.surfaceAreaSqM !== undefined ? { surfaceAreaSqM: body.surfaceAreaSqM } : {}),
    ...(body.maxDepthM !== undefined ? { maxDepthM: body.maxDepthM } : {}),
    ...(body.states !== undefined ? { states: [...body.states] } : {}),
    bbox: {
      minLat: body.bbox.minLat,
      minLng: body.bbox.minLng,
      maxLat: body.bbox.maxLat,
      maxLng: body.bbox.maxLng,
    },
    stamp: outline.stamp,
    coarseVertices: outline.coarseVertices,
    fullVertices: outline.fullVertices,
  };
}

/** Whether two cuts say the same thing, field by field (a stored object's keys come back reordered). */
export function sameMapRow(a: MapRowFields, b: MapRowFields): boolean {
  const pt = (p: LatLng, q: LatLng) => p.lat === q.lat && p.lng === q.lng;
  const states = (p?: string[], q?: string[]) =>
    p === undefined || q === undefined
      ? p === q
      : p.length === q.length && p.every((s, i) => s === q[i]);
  return (
    a.name === b.name &&
    a.type === b.type &&
    a.standing === b.standing &&
    a.access === b.access &&
    pt(a.anchor, b.anchor) &&
    pt(a.centroid, b.centroid) &&
    a.surfaceAreaSqM === b.surfaceAreaSqM &&
    a.maxDepthM === b.maxDepthM &&
    states(a.states, b.states) &&
    a.bbox.minLat === b.bbox.minLat &&
    a.bbox.minLng === b.bbox.minLng &&
    a.bbox.maxLat === b.bbox.maxLat &&
    a.bbox.maxLng === b.bbox.maxLng &&
    a.stamp === b.stamp &&
    a.coarseVertices === b.coarseVertices &&
    a.fullVertices === b.fullVertices
  );
}
