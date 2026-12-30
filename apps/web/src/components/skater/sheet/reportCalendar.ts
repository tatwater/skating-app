/**
 * The report calendar (Review 4, D199): **two rows** — last week and this one, Sunday to Saturday,
 * in the lake's zone — with only the days an end time can still post on live.
 *
 * The rule is the server's, not a second one: a day is live exactly when some instant on it passes
 * `freshnessRefusal` at `now`. The accepted end times form one interval (seven days back to now), so
 * a day is live when it overlaps that interval, which is what `dayIsLive` asks; the property test
 * holds the drawn rows to the predicate at every `now` and zone.
 *
 * Picking a day keeps the end time's clock and moves its date (`endOnDay`), and the start's with it
 * (`startWithEnd`), so "Thursday, about when I got off" is one click; the ladder's chips move with it
 * (`ladderOnDay`). The oldest day is only partly inside the week, so it offers the times on it that
 * are, and `earliestEndOn` says from when.
 */

import {
  type EndTimeChip,
  FRESHNESS_WINDOW_MS,
  floorToLocalHalfHour,
  freshnessRefusal,
  instantForClockAtOrBefore,
  WHEN_CHIP_COUNT,
  zonedInstantOnDayOf,
  zonedMinuteOfDay,
  zonedParts,
} from '@skating/core';

/**
 * The End chips as the web offers them (founder, 2026-11-07): the pinned "9:25 AM · now" minute
 * only under a finger — nobody brings their laptop to the lake, so on a desk "now" is not when
 * anyone got off — and at most `WHEN_CHIP_COUNT`, so the row never wraps. One list for the chip
 * row and the ruler's tappable ticks, so the two never disagree about what the ladder is.
 */
export function offeredEndChips(
  chips: readonly EndTimeChip[],
  coarsePointer: boolean,
): EndTimeChip[] {
  return chips.filter((c) => coarsePointer || !c.pinned).slice(0, WHEN_CHIP_COUNT);
}

export interface CalendarDay {
  /** The day's first instant (local midnight) and the first instant of the next day. */
  startMs: number;
  endMs: number;
  /** The date's number, for the cell. */
  dayOfMonth: number;
  /** An end time on this day could still post (D199). */
  live: boolean;
  today: boolean;
  /** After today: drawn to close the row, never live. */
  future: boolean;
}

/** Sunday-first weekday index of the local calendar day containing `ms`. */
function weekday(ms: number, timeZone: string): number {
  const p = zonedParts(ms, timeZone);
  return new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Is any end time on `[startMs, endMs)` inside the D199 window at `now`? */
export function dayIsLive(startMs: number, endMs: number, nowMs: number): boolean {
  if (startMs > nowMs) return false;
  // The day's latest time that is not in the future, the one most likely to pass. Its last minute and
  // not its last instant: an end time is a whole minute, so past 11:59 there is none left to give.
  const latest = Math.min(endMs - MINUTE_MS, nowMs);
  return freshnessRefusal(latest, nowMs) === null;
}

/** The fourteen cells: last week's row, then this week's, Sunday to Saturday. */
export function calendarDays(nowMs: number, timeZone: string): CalendarDay[] {
  const offset = weekday(nowMs, timeZone) + 7; // days back to last week's Sunday
  const todayStart = zonedInstantOnDayOf(nowMs, 0, timeZone);
  const days: CalendarDay[] = [];
  for (let i = 0; i < 14; i++) {
    const delta = i - offset;
    const startMs = zonedInstantOnDayOf(nowMs, 0, timeZone, delta);
    const endMs = zonedInstantOnDayOf(nowMs, 0, timeZone, delta + 1);
    days.push({
      startMs,
      endMs,
      dayOfMonth: zonedParts(startMs + 12 * 3600_000, timeZone).day,
      live: dayIsLive(startMs, endMs, nowMs),
      today: startMs === todayStart,
      future: startMs > nowMs,
    });
  }
  return days;
}

/** The calendar's caption: the month (or months) its two rows span. */
export function calendarCaption(days: readonly CalendarDay[], timeZone: string): string {
  const format = (ms: number) =>
    new Intl.DateTimeFormat('en-US', { timeZone, month: 'long', year: 'numeric' }).format(ms);
  const first = days[0];
  const last = days[days.length - 1];
  if (first === undefined || last === undefined) return '';
  const a = format(first.startMs + 12 * 3600_000);
  const b = format(last.startMs + 12 * 3600_000);
  return a === b ? a : `${a.split(' ')[0]} – ${b}`;
}

/** The day `ms` falls on, as a calendar cell's start (local midnight). */
export function dayStartOf(ms: number, timeZone: string): number {
  return zonedInstantOnDayOf(ms, 0, timeZone);
}

/** Whole local days from the day containing `fromMs` to the day containing `toMs`. */
function dayDelta(fromMs: number, toMs: number, timeZone: string): number {
  const a = zonedParts(fromMs, timeZone);
  const b = zonedParts(toMs, timeZone);
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000,
  );
}

const HALF_HOUR_MS = 30 * MINUTE_MS;

/**
 * How far inside the week a time the sheet fills in or offers stays. One on the very edge would be too
 * old by the time the rest was filled in; one the author gives is theirs, up to the last minute.
 */
export const EDGE_GRACE_MS = 15 * MINUTE_MS;

/** The last whole minute of the day starting at `dayStartMs`. */
const lastMinuteOf = (dayStartMs: number, timeZone: string) =>
  zonedInstantOnDayOf(dayStartMs, 0, timeZone, 1) - MINUTE_MS;

/** `now`'s whole minute: the latest an end time can be, and never carrying `now`'s seconds. */
export const latestEnd = (nowMs: number): number => Math.floor(nowMs / MINUTE_MS) * MINUTE_MS;

/**
 * The earliest whole minute on a day that can still post, when the week runs out part way through it;
 * `null` on every other day.
 */
export function earliestEndOn(dayStartMs: number, nowMs: number, timeZone: string): number | null {
  const edge = Math.ceil((nowMs - FRESHNESS_WINDOW_MS) / MINUTE_MS) * MINUTE_MS;
  return edge > dayStartMs && edge <= lastMinuteOf(dayStartMs, timeZone) ? edge : null;
}

/**
 * The first times to offer on the day the week runs out on, earliest first: its half hours from a
 * little inside the edge (`EDGE_GRACE_MS`), or, late in the evening with no half hour left, the one
 * minute there is.
 */
function firstTimesOn(
  dayStartMs: number,
  edgeMs: number,
  timeZone: string,
  count: number,
): number[] {
  const last = lastMinuteOf(dayStartMs, timeZone);
  const from = Math.min(edgeMs + EDGE_GRACE_MS, last);
  let at = floorToLocalHalfHour(from, timeZone);
  if (at < from) at += HALF_HOUR_MS;
  const times: number[] = [];
  for (; at <= last && times.length < count; at += HALF_HOUR_MS) times.push(at);
  return times.length > 0 ? times : [from];
}

/**
 * The end time moved to `dayStartMs`'s date at the same local clock reading — so picking yesterday
 * keeps "11:30 AM". Picking today never lands after now, and on the oldest day a reading the week has
 * already passed gives way to the first one offered there.
 */
export function endOnDay(
  endMs: number,
  dayStartMs: number,
  nowMs: number,
  timeZone: string,
): number {
  const moved = zonedInstantOnDayOf(dayStartMs, zonedMinuteOfDay(endMs, timeZone), timeZone);
  const edge = earliestEndOn(dayStartMs, nowMs, timeZone);
  if (edge !== null && moved < edge + EDGE_GRACE_MS)
    return firstTimesOn(dayStartMs, edge, timeZone, 1)[0] as number;
  return Math.min(moved, latestEnd(nowMs));
}

/**
 * The start that goes with an end moved from `fromEndMs` to `toEndMs`. Moved to another day it goes
 * along: the same clock reading, last night's for a skate that ran past midnight. Where the end could
 * not keep its own reading (the oldest day, or today before that time), the skate keeps its length
 * instead. An end moved within its day leaves the start where the author put it.
 */
export function startWithEnd(
  startMs: number,
  fromEndMs: number | undefined,
  toEndMs: number,
  timeZone: string,
): number {
  const before = (fromEndMs ?? toEndMs) - startMs;
  const aSkate = before > 0 && before < DAY_MS;
  if (fromEndMs === undefined) {
    if (aSkate || dayStartOf(startMs, timeZone) === dayStartOf(toEndMs, timeZone)) return startMs;
  } else {
    if (dayStartOf(fromEndMs, timeZone) === dayStartOf(toEndMs, timeZone)) return startMs;
    const keptClock = zonedMinuteOfDay(fromEndMs, timeZone) === zonedMinuteOfDay(toEndMs, timeZone);
    if (!keptClock && aSkate) return toEndMs - before;
  }
  // Strictly before: a skate of no minutes is none.
  const clock = zonedMinuteOfDay(startMs, timeZone);
  return instantForClockAtOrBefore(toEndMs - MINUTE_MS, clock, timeZone);
}

/**
 * The ladder's chips moved to another day: the same clock readings on that date. On the open day it is
 * the ladder itself; on the oldest day, where the week has passed some of those readings, it is as
 * many of the first half hours still inside it, so there is always one to tap.
 */
export function ladderOnDay(
  chips: readonly EndTimeChip[],
  dayStartMs: number,
  nowMs: number,
  timeZone: string,
): EndTimeChip[] {
  const first = chips[0];
  if (first === undefined) return [];
  if (dayDelta(first.ms, dayStartMs, timeZone) === 0) return [...chips];
  const moved = chips.map((chip) =>
    zonedInstantOnDayOf(dayStartMs, zonedMinuteOfDay(chip.ms, timeZone), timeZone),
  );
  const edge = earliestEndOn(dayStartMs, nowMs, timeZone);
  const times =
    edge !== null && moved.some((ms) => ms < edge + EDGE_GRACE_MS)
      ? firstTimesOn(dayStartMs, edge, timeZone, chips.length).reverse()
      : moved;
  return times
    .filter((ms) => ms <= nowMs && freshnessRefusal(ms, nowMs) === null)
    .map((ms) => ({ ms, precision: 'half_hour' as const, pinned: false }));
}
