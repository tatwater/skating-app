/**
 * Shared pure helpers for the lake search boxes (Phase 02b). Kept in core so both apps gate the
 * `waterBodies.searchByName` query identically and word its rows alike, without a Convex/router
 * harness.
 */

import { INACTIVE_BADGE } from './standing';
import { lakePlace } from './townLabels';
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

/** The words under a lake's name in a search row, in the parts a narrow row needs. */
export interface LakeHitWords {
  /**
   * What gives way first on a narrow row: the towns or counties ("Enfield and Lebanon"), a dormant
   * lake's badge before them ("Inactive · …"). The badge alone, or '', where no town or county is
   * said; what the lake is, where nothing else is known.
   */
  where: string;
  /**
   * What is never cut, right after `where`: the states and the size — ", NH · 1,143 acres" after a
   * town, "NY, VT · 271,000 acres" with none to say. '' when there is neither.
   */
  rest: string;
  /** What it is ("Reservoir"), for a row with room after the rest. Absent when `where` says it. */
  kind?: string;
}

/**
 * **A lake's search row, in both apps** (D573). The place leads because it is what the eye compares
 * down a list of one name: 45% of named waters share theirs with another in the state, and place
 * with size tells 98% of those apart where size alone told 70%. The towns may be cut short on a
 * narrow row; the state and the size never are. The class is the weakest tell, so it is apart, for
 * the row that has room. A lake with neither place nor size on file says what it is.
 */
export function lakeHitWords(hit: LakeHitFacts, units: Units = 'us'): LakeHitWords {
  const { where, states } = lakePlace(hit.towns ?? [], hit.states, hit.counties ?? []);
  const area = hit.surfaceAreaSqM;
  const size =
    area !== undefined && Number.isFinite(area) && area > 0 ? lakeAreaWords(area, units) : '';
  const kind = waterBodyClassLabel(hit.type);
  const badged = (line: string) => (hit.inactive ? `${INACTIVE_BADGE} · ${line}` : line);
  if (where !== null) {
    const rest = `${states === '' ? '' : `, ${states}`}${size === '' ? '' : ` · ${size}`}`;
    return { where: badged(where), rest, kind };
  }
  // No town or county to say (none on file, or more counties than a line names, as Lake Champlain):
  // the states and the size are still what tells it apart, so they are still the part kept whole.
  const facts = [states, size].filter((part) => part !== '').join(' · ');
  if (facts === '') return { where: badged(kind), rest: '' };
  return hit.inactive
    ? { where: INACTIVE_BADGE, rest: ` · ${facts}`, kind }
    : { where: '', rest: facts, kind };
}

/** The row's words as one line, for a row that wraps and never cuts: "Lincoln, ME · 715 acres". */
export function lakeHitLine(hit: LakeHitFacts, units: Units = 'us'): string {
  const { where, rest } = lakeHitWords(hit, units);
  return `${where}${rest}`;
}
