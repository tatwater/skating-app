/**
 * Two hazards folded into one row — layer 4 of D80 (A05c). A moderator's to undo and to do again; the
 * app no longer does it by itself.
 *
 * It once did: a pin whose drawing shared half its area with another's was folded into it as it was
 * posted, with nobody asked. That counted whoever posted it as having seen the other skater's hazard,
 * which they never said, so it stopped. The merges made then stay as they were made, and what follows
 * is what still reads them.
 *
 * **Built on D36's water-body merge pattern**: the loser is tombstoned rather than deleted, the chain is
 * resolved through a hop cap, and a moderator `unmerge` puts both pins back intact.
 *
 * **Confirmations are never re-pointed.** A confirmation is a named person's statement about a
 * *specific* pin (D65 names confirmers publicly), so rewriting its `hazardId` would edit that
 * statement. The chain is read *through* instead — the survivor's consensus counts the whole chain's
 * authors and confirmers, and every one of them stays attached to the pin they actually spoke about.
 *
 * A merge can never shrink the warned footprint (the survivor takes the union) and never pools
 * clearance votes, so a wrong one costs *a confusing pin*, not *unwarned ice*.
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import { pointInPolygon, polygonUnion } from './geometry';
import {
  clipFootprintToBody,
  type HazardShape,
  hazardFootprint,
  meetsBody,
} from './hazardGeometry';
import { CONVEX_ARRAY_LIMIT } from './polygonStorage';

/**
 * How much of two footprints had to be shared, as intersection-over-union, for the app to have folded
 * them together by itself, back when it did. Read by the console, to say what those merges were held to.
 */
export const AUTOMERGE_MIN_FOOTPRINT_IOU = 0.5;

/**
 * The most pins one hazard is drawn from: its own drawing and every one folded into it, at any depth. Past
 * it a merge isn't made, and the pins stay two, each with its own outline: it costs a second mark, never
 * any warned ice. It's also what the console's list of folded pins shows in full.
 */
export const MERGE_GROUP_MAX = 20;

/**
 * The most corners those drawings come to, grown by their margins, before one outline is made of them. The
 * clipper's time goes by it, and a save has a second in all. Twenty ordinary spots come to 1,300, and a ridge
 * of forty points to a few hundred; two of the longest and most detailed lines there can be stay two.
 */
export const MERGE_CORNERS_MAX = 1_500;

/**
 * How many tombstones a survivor lookup will follow before giving up.
 *
 * Mirrors the water-body `resolveSurvivor` cap and exists for the same reason: a cycle written by a
 * bug must degrade into "we couldn't resolve this" rather than into a query that never returns. A
 * report seen earlier that arrives late takes in the one that was there, so a chain grows by a link
 * each time that happens, and it can be as long as a group is big.
 */
export const MERGE_CHAIN_MAX_HOPS = MERGE_GROUP_MAX;

const cornersOf = (outline: Polygon | MultiPolygon): number =>
  outline.type === 'Polygon'
    ? outline.coordinates.reduce((sum, ring) => sum + ring.length, 0)
    : outline.coordinates.flat().reduce((sum, ring) => sum + ring.length, 0);

/**
 * Many outlines as one, joined two and two: what lies inside another is gone after each round, where the
 * clipper given twenty lines over each other at once works out every crossing of every pair. Four times quicker
 * at the most a merge can ask, and the same outline.
 */
function unionInHalves(
  outlines: readonly (Polygon | MultiPolygon)[],
): Polygon | MultiPolygon | null {
  if (outlines.length <= 2) return polygonUnion(outlines);
  const half = outlines.length >> 1;
  const first = unionInHalves(outlines.slice(0, half));
  const second = first && unionInHalves(outlines.slice(half));
  return first && second && polygonUnion([first, second]);
}

/** How many of an outline's corners are tried on the lake before the whole overlap is worked out. */
const CORNERS_TRIED = 16;

/** Is any of this on the lake? A few corners answer for nearly all of them. */
function onLake(footprint: Polygon | MultiPolygon, lake: Polygon | MultiPolygon): boolean {
  const ring = (
    footprint.type === 'Polygon' ? footprint.coordinates[0] : footprint.coordinates[0]?.[0]
  ) as Position[] | undefined;
  const step = Math.max(1, Math.floor((ring?.length ?? 0) / CORNERS_TRIED));
  for (let i = 0; ring !== undefined && i < ring.length; i += step) {
    const [lng = 0, lat = 0] = ring[i] as Position;
    if (pointInPolygon({ lat, lng }, lake)) return true;
  }
  return meetsBody(footprint, lake);
}

/**
 * **The outline of hazards folded into one: everything any of them warns about** (D80). Every drawing grown by
 * its own margin, together, and cut to the lake as one drawn alone is. A drawing that's nowhere on the lake
 * (its outline was put right since) is kept whole, as it would be by itself.
 *
 * `null` when one outline can't be made of them: too many, too detailed to do in the time a save has, more
 * corners than a row can hold, or a clipper that failed. Whoever asked leaves them as they are: two pins that
 * stay two, or an outline that goes on warning about more than it has to. Never a part of them (D3).
 */
export function mergedOutline(
  drawings: readonly HazardShape[],
  lake: Polygon | MultiPolygon | null,
): Polygon | MultiPolygon | null {
  if (drawings.length > MERGE_GROUP_MAX) return null;
  let footprints: (Polygon | MultiPolygon)[];
  try {
    footprints = drawings.map(hazardFootprint);
  } catch {
    return null;
  }
  if (footprints.reduce((sum, each) => sum + cornersOf(each), 0) > MERGE_CORNERS_MAX) return null;
  const all = unionInHalves(footprints);
  const cut = all && lake ? clipFootprintToBody(all, lake) : null;
  if (all === null || lake === null || cut === null) return storable(all);
  const off = footprints.filter((each) => !onLake(each, lake));
  return storable(off.length === 0 ? cut : polygonUnion([cut, ...off]));
}

const storable = (outline: Polygon | MultiPolygon | null) =>
  outline !== null && cornersOf(outline) <= CONVEX_ARRAY_LIMIT ? outline : null;
