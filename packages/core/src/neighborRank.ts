/**
 * **Which candidates a neighbor search tests** — the pure half of the geo search (`bodyGeo.ts`
 * `computeFacts` once the geo index is read, and the census beside it, `geoCensus.ts`): the bodies the
 * geo index returned, narrowed to the ones that can touch, nearest first.
 *
 * 1. *Candidates*: every body but the searching one whose box meets the searching body's padded box.
 * 2. *Survivors*: the candidates whose box comes within `TOUCH_METERS` (and the prune's floating-point
 *    slack) of the body's outline — `geoIndex.ts`' exact prune, which never drops a body the touching
 *    test could find (property-tested there and, at the touching test itself, in `geoSearch.test.ts`).
 * 3. *Tested*: the first `tested` survivors, ordered by that distance and then by id. Nothing about a
 *    body's score, standing, boost or zoom is an input (the founder's ruling F2), so none of those
 *    changing can move a search's answer.
 *
 * `capped` is `survivors > tested`: more bodies came within reach than the search tests whole. It is
 * a statement about the read, never about the ice.
 */

import type { MultiPolygon, Polygon } from 'geojson';
import { NEIGHBOR_TESTED, PRUNE_SLACK_METERS, rectOutlineMeters } from './geoIndex';
import { type BBox, bboxIntersects, TOUCH_METERS } from './geometry';

/** A body as the geo index returns it: its id and its box (the box is on the index row). */
export interface GeoCandidate {
  id: string;
  bbox: BBox;
}

/** What {@link rankNeighbors} decided, with the counts the census reports. */
export interface NeighborRank<C extends GeoCandidate> {
  /** The survivors tested, nearest first, ties by id: at most `tested` of them. */
  tested: C[];
  /** Bodies whose box meets the padded box (the searching body and repeats not counted). */
  candidates: number;
  /** Candidates the prune kept. */
  survivors: number;
  /** More survivors than the search tests. */
  capped: boolean;
}

/**
 * **Rank a search's candidates** — see the module comment. `found` may hold a body more than once (a
 * body filed under several cells); the first is kept. `self` is the searching body's id, never its own
 * candidate. `padded` is its padded box (`lib/bodyGeo`'s `paddedBox`), `outline` its outline.
 */
export function rankNeighbors<C extends GeoCandidate>(
  found: Iterable<C>,
  self: string,
  padded: BBox,
  outline: Polygon | MultiPolygon,
  tested: number = NEIGHBOR_TESTED,
): NeighborRank<C> {
  const seen = new Set<string>([self]);
  let candidates = 0;
  const kept: { c: C; d: number }[] = [];
  for (const c of found) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    if (!bboxIntersects(c.bbox, padded)) continue;
    candidates++;
    // `rectNearOutline`'s own rule, with the distance kept for the order.
    const d = rectOutlineMeters(c.bbox, outline);
    if (d <= TOUCH_METERS + PRUNE_SLACK_METERS) kept.push({ c, d });
  }
  kept.sort((a, b) => a.d - b.d || (a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0));
  return {
    tested: kept.slice(0, tested).map((k) => k.c),
    candidates,
    survivors: kept.length,
    capped: kept.length > tested,
  };
}
