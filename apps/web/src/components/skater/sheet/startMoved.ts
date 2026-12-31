import { dayStartOf } from '@skating/core';

const HOUR_MS = 3_600_000;

/** "today", "yesterday", "Monday" within the week, "Dec 3" before it. */
function dayWord(ms: number, nowMs: number, timeZone: string): string {
  // Between two midnights, so an hour more or less where the clocks change is no day.
  const days = Math.round(
    (dayStartOf(nowMs, timeZone) - dayStartOf(ms, timeZone)) / (24 * HOUR_MS),
  );
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    ...(days > 1 && days < 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric' }),
  }).format(ms);
}

const clock = (ms: number, timeZone: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(ms);

/**
 * What to say of a start the sheet moved to go with a new end (`startWithEnd`): a start is given as a
 * time alone and its day is worked out, so one that's now on another day, or at another time, is said to
 * be. `null` where it's back to what they gave.
 */
export function startMovedWords(
  fromMs: number,
  toMs: number,
  nowMs: number,
  timeZone: string,
): string | null {
  if (fromMs === toMs) return null;
  const time = clock(toMs, timeZone);
  const day = dayWord(toMs, nowMs, timeZone);
  const said = day === 'today' || day === 'yesterday' ? `${time} ${day}` : `${time} on ${day}`;
  return clock(fromMs, timeZone) === time
    ? `Your start is now ${said}, not ${dayWord(fromMs, nowMs, timeZone)}.`
    : `Your start is now ${said}, so you were out as long as before.`;
}
