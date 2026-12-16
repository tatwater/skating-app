/**
 * **When a resolved support conversation is cleared** (B06, D434): at the July switchover, every ticket
 * resolved before 1 June of the year the season starts in goes, with everything on it; a ticket
 * resolved on or after 1 June goes the July after. So a conversation lives one to thirteen months
 * after it goes quiet. The daily sweep reads this cutoff, so between one July and the next it only
 * takes what a lifted appeal hold has let go, from before the same cutoff. All in UTC, at D63's
 * season boundary (`seasonOf`).
 */

import { type Season, seasonOf, seasonStartMs } from './season';

/** The month before the season's first: a ticket resolved before its first day goes this July. */
const CLEAR_CUTOFF_MONTH_INDEX = 5; // June

/** The first instant of 1 June of `season`'s start year, UTC: the cutoff that season's sweep uses. */
export function supportClearCutoffOf(season: Season): number {
  return Date.UTC(season, CLEAR_CUTOFF_MONTH_INDEX, 1);
}

/**
 * **The cutoff at `now`**: a resolved ticket whose `resolvedAt` is before it may be cleared. It moves
 * once a year, at 1 July 00:00 UTC, from 1 June of the year before to 1 June of this one.
 */
export function supportClearCutoff(now: number): number {
  return supportClearCutoffOf(seasonOf(now));
}

/**
 * The first instant a ticket resolved at `resolvedAt` may be cleared: the 1 July after its resolution,
 * or the one after that when it was resolved on or after 1 June. The sweep never reads this; it states
 * the promise the cutoff keeps, and the tests hold the two to each other.
 */
export function supportClearsFrom(resolvedAt: number): number {
  const year = new Date(resolvedAt).getUTCFullYear();
  const season = resolvedAt < supportClearCutoffOf(year) ? year : year + 1;
  return seasonStartMs(season);
}
