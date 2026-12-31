/**
 * The part of a day something was seen in: for what's told closer than its day and looser than its hour.
 */

import { dayKeyIn, yearIfOld } from './zonedTime';

export const PARTS_OF_DAY = ['morning', 'afternoon', 'evening', 'night'] as const;
export type PartOfDay = (typeof PARTS_OF_DAY)[number];

/** `morning` up to noon, `afternoon` to five, `evening` to nine, then `night`, by the clock of `timeZone`. */
export function partOfDay(ms: number, timeZone: string): PartOfDay {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(ms),
  );
  // After midnight is that day's morning: *Saturday night* for 3 AM on Saturday would name the wrong night.
  return hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night';
}

const DAY_MS = 86_400_000;

/**
 * The day and the part of it, mid-sentence: `this morning`, `Tue morning`, `Dec 20 in the morning`. By the
 * clock of the place it's about, wherever it's read. `ms` is any moment of the day, since the part comes with
 * it: whoever says this may have been told no hour.
 */
export function dayAndPart(ms: number, part: PartOfDay, timeZone: string, now: number): string {
  const keyOf = dayKeyIn(timeZone);
  const days = Math.round((keyOf(now) - keyOf(ms)) / DAY_MS);
  if (days === 0) return part === 'night' ? 'tonight' : `this ${part}`;
  const say = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-US', { timeZone, ...options }).format(ms);
  if (days > 0 && days < 6) return `${say({ weekday: 'short' })} ${part}`;
  const date = say({ month: 'short', day: 'numeric', ...yearIfOld(ms, now, timeZone) });
  return `${date} ${part === 'night' ? 'at night' : `in the ${part}`}`;
}
