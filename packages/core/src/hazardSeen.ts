/**
 * **When someone says they saw a hazard**, for one posted away from any report: mostly the moment they
 * post it, and otherwise a day they pick, with a time if they know one. A hazard fades from when it was
 * seen, so an answer that isn't exact is always read as the older end of what it could mean: a warning
 * never looks more lately seen than it was.
 */

import { dayStartOf, END_ROUNDED_UP_MS, FRESHNESS_WINDOW_MS } from './endTimeChips';
import { zonedInstantOnDayOf, zonedMinuteOfDay } from './zonedTime';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export interface SeenAnswer {
  at: number;
  /** They gave the time. Without one, `at` is the morning of the day they picked. */
  exact: boolean;
}

/** The hour a day with no time is counted from. Few are on the ice before it. */
const DAY_WITHOUT_A_TIME = 8 * 60;

/** A draft left this long was drawn from what was seen then, not from what's there as it's posted. */
export const SEEN_THEN_MS = HOUR_MS;

/** How many days the picker offers, today among them: each is inside the week. */
export const SEEN_DAYS = 7;

/** Is there an "earlier today" to have seen it in? Not in the first hour of the day. */
export function hasEarlierToday(now: number, timeZone: string): boolean {
  return now - dayStartOf(now, timeZone) >= HOUR_MS;
}

/** Seen on the day `daysAgo` before `now`'s, at `minuteOfDay` when they gave one. */
export function seenOnDay(
  daysAgo: number,
  minuteOfDay: number | null,
  now: number,
  timeZone: string,
): SeenAnswer {
  const at = zonedInstantOnDayOf(now, minuteOfDay ?? DAY_WITHOUT_A_TIME, timeZone, -daysAgo);
  if (minuteOfDay !== null) return { at, exact: true };
  // Early in the morning "today" is before eight: an hour back, and never yesterday.
  const day = zonedInstantOnDayOf(now, 0, timeZone, -daysAgo);
  return { at: Math.max(day, Math.min(at, now - HOUR_MS)), exact: false };
}

/** How many calendar days before `now` the answer is: 0 today, 1 yesterday. */
export function seenDaysAgo(at: number, now: number, timeZone: string): number {
  // Counted from noon to noon, so an hour won or lost to the clocks never makes it a day.
  const noon = (ms: number) => zonedInstantOnDayOf(ms, 12 * 60, timeZone);
  return Math.round((noon(now) - noon(at)) / (24 * HOUR_MS));
}

/** The minute of the day they gave, or `null` when they gave the day alone. */
export function seenMinute(answer: SeenAnswer | undefined, timeZone: string): number | null {
  return answer?.exact ? zonedMinuteOfDay(answer.at, timeZone) : null;
}

/**
 * What goes to the server: their answer, else when they started the hazard if that was a while ago, else
 * nothing, which the server reads as now by its own clock. (So a phone whose clock is wrong is only ever
 * asked about a time somebody chose.)
 */
export function seenAtToSend(
  answer: SeenAnswer | undefined,
  startedAt: number | undefined,
  now: number,
): number | undefined {
  if (answer !== undefined) return answer.at;
  return startedAt !== undefined && now - startedAt >= SEEN_THEN_MS ? startedAt : undefined;
}

/**
 * Why that time can't be posted, before it's sent. Ahead of the clock it goes by the report's own rule
 * (`endNotYet`): a few minutes is how people round, and further than that is a slip.
 */
export function seenRefusal(at: number | undefined, now: number): 'too_old' | 'in_future' | null {
  if (at === undefined) return null;
  if (at > now + END_ROUNDED_UP_MS) return 'in_future';
  return now - at > FRESHNESS_WINDOW_MS ? 'too_old' : null;
}
