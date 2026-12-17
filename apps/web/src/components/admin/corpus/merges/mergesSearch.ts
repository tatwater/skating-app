import { isBrowsableSeason, type Season } from '@skating/core';

import { ID_SHAPE } from '../../reads/readArgs';

/**
 * **The Hazard merges lane's place in the URL** (Co2) — `?lane=hazard-merges`, then its own three:
 *
 * - **`season`**: a past winter by the year it starts (`2025` is *Winter 2025–26*); absent is this
 *   one. A year the server wouldn't browse, or one after this winter, is dropped.
 * - **`tab`**: `merged` (*Still merged*) or `unmerged`; absent is *All*.
 * - **`item`**: the merge in the inspector, its audit row's id; anything else is dropped.
 *
 * Validated, never trusted (`bodiesSearch`' `validateBodiesSearch` reads it): a stale or hand-edited
 * link lands on this winter's whole list rather than an error.
 */

/** The lane's id in the URL and the sidebar. */
export const HAZARD_MERGES_LANE = 'hazard-merges';

/** The tabs after *All*: the server's state filter, by its own names. */
export const MERGE_TABS = ['merged', 'unmerged'] as const;
export type MergeTab = (typeof MERGE_TABS)[number];

/** Where the lane is, as the page reads it. */
export interface MergesQuery {
  /** The winter on screen; `null` is this one. */
  season: Season | null;
  /** The tab; `null` is *All*. */
  tab: MergeTab | null;
  /** The merge open in the inspector, if any. */
  item: string | null;
}

/** What the lane's place is written as (a slice of the route's search). */
export type MergesSearch = { lane: string; season?: number; tab?: string; item?: string };

const asNumber = (raw: unknown): number | null =>
  typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : null;

/** The winter `raw` names, or `null` (this one) for none, junk, or one after `current`. */
export function mergeSeasonOf(raw: unknown, current: Season): Season | null {
  const year = asNumber(raw);
  if (year === null || !isBrowsableSeason(year) || year >= current) return null;
  return year;
}

/** The lane's place, or `null` when the search names another lane. */
export function mergesQueryOf(
  search: { lane?: unknown; season?: unknown; tab?: unknown; item?: unknown },
  current: Season,
): MergesQuery | null {
  if (search.lane !== HAZARD_MERGES_LANE) return null;
  const tab = MERGE_TABS.find((t) => t === search.tab) ?? null;
  const item = typeof search.item === 'string' && ID_SHAPE.test(search.item) ? search.item : null;
  return { season: mergeSeasonOf(search.season, current), tab, item };
}

/** The search that puts the lane at `query` — defaults left out, so equal places are equal URLs. */
export function mergesSearchFor(query: MergesQuery): MergesSearch {
  return {
    lane: HAZARD_MERGES_LANE,
    ...(query.season !== null && { season: query.season }),
    ...(query.tab !== null && { tab: query.tab }),
    ...(query.item !== null && { item: query.item }),
  };
}

/** A key for "this list, as it stands" — the winter and the tab, not the open merge. */
export function mergesListKey(query: MergesQuery, current: Season): string {
  return JSON.stringify([query.season ?? current, query.tab]);
}
