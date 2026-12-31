/**
 * Shared pure helpers for the lake search boxes (Phase 02b). Kept in core so both apps gate the
 * `waterBodies.searchByName` query identically and word its rows alike, without a Convex/router
 * harness.
 */

import { INACTIVE_BADGE } from './standing';
import { lakePlace, lakePlaceLine } from './townLabels';
import { waterBodyClassLabel } from './types';
import { lakeAreaWords, type Units } from './units';

export type LakeSearchArgs = { query: string; limit: number; towns?: true };

/**
 * The `waterBodies.searchByName` argument for the current raw input — or the Convex `'skip'`
 * token when the trimmed input is under the 2-char floor (don't issue a pointless index scan on
 * an empty/one-char box). `places` asks for each hit's towns and counties, for {@link lakeHitWords}.
 */
export function searchQueryArg(raw: string, limit = 8, places = false): LakeSearchArgs | 'skip' {
  const query = raw.trim();
  if (query.length < 2) return 'skip';
  return places ? { query, limit, towns: true } : { query, limit };
}

/** What a search row reads of a lake: a `waterBodies.searchByName` hit asked for its places. */
export interface LakeHitFacts {
  type: string;
  states: readonly string[];
  /** Absent on a hit not asked for its places: the row then says its states alone. */
  towns?: readonly string[];
  counties?: readonly string[];
  surfaceAreaSqM?: number;
  inactive?: boolean;
}

/** The words under a lake's name in a search row. */
export interface LakeHitWords {
  /**
   * Where it is and how big, which is what tells two lakes of one name apart (D573): "Lincoln, ME ·
   * 715 acres". A dormant one leads with the badge ("Inactive · …").
   */
  sub: string;
  /** What it is ("Reservoir"), for a row with room after `sub`. Absent when `sub` is all there is. */
  kind?: string;
}

/**
 * **A lake's search row, in both apps** (D573). The place leads because it is what the eye compares
 * down a list of one name: 45% of named waters share theirs with another in the state, and place
 * with size tells 98% of those apart where size alone told 70%. The class is the weakest tell, so it
 * is apart, for the row that has room. A lake with neither place nor size on file says what it is.
 */
export function lakeHitWords(hit: LakeHitFacts, units: Units = 'us'): LakeHitWords {
  const place = lakePlaceLine(lakePlace(hit.towns ?? [], hit.states, hit.counties ?? []));
  const area = hit.surfaceAreaSqM;
  const size =
    area !== undefined && Number.isFinite(area) && area > 0 ? lakeAreaWords(area, units) : '';
  const kind = waterBodyClassLabel(hit.type);
  const facts = [place, size].filter((part) => part !== '');
  const badged = (line: string) => (hit.inactive ? `${INACTIVE_BADGE} · ${line}` : line);
  return facts.length === 0 ? { sub: badged(kind) } : { sub: badged(facts.join(' · ')), kind };
}
