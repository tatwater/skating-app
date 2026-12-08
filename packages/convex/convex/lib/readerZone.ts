import { isIanaTimeZone } from '@skating/core';
import { ConvexError, v } from 'convex/values';

/**
 * **The reader's zone, for a read that counts by day or week** (the leftovers of D427's time pass):
 * the console's hazard strips and a staffer's weeks are counted from timestamped rows on each read,
 * so they are cut on the reader's own days. The client names its IANA zone; an old client that
 * names none reads UTC days, as before, so the deployed web keeps working through a deploy.
 *
 * Only a named zone is taken — never an offset (`+05:00`), which `Intl` would also accept and which
 * has no daylight saving — and a name the runtime doesn't know is refused, never quietly read as
 * UTC, so the page's labels never name days the server didn't count.
 */
export const readerZoneArg = { timeZone: v.optional(v.string()) };

/** The zone a read counts its days in: the one named, or UTC when none is; refused when not one. */
export function readerZone(timeZone: string | undefined): string {
  if (timeZone === undefined) return 'UTC';
  if (!isIanaTimeZone(timeZone)) throw new ConvexError('That time zone isn’t one we know');
  return timeZone;
}
