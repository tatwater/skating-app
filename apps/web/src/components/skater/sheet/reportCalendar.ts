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
 * (`startWithEnd`), so "Thursday, about when I got off" is one click; the chips are then that day's
 * (`endChips`). The oldest day is only partly inside the week, so it offers the times on it that
 * are, and `earliestEndOn` says from when.
 */

import {
  type EndTimeChip,
  type EndTimeRow,
  endTimeRow,
  endTimesOverTheDay,
  FRESHNESS_WINDOW_MS,
  floorToLocalHalfHour,
  floorToMinute,
  freshnessRefusal,
  type SunTimes,
  WHEN_CHIP_COUNT,
  zonedInstantOnDayOf,
  zonedMinuteOfDay,
  zonedParts,
} from '@skating/core';

/**
 * The End chips as the web offers them (founder, 2026-11-07): the pinned "9:25 AM · now" minute
 * only under a finger — nobody brings their laptop to the lake, so on a desk "now" is not when
 * anyone got off — and at most `WHEN_CHIP_COUNT`, so the row never wraps.
 *
 * In the evening they are times across the day (`overTheDay`): all three of them, or after the pinned
 * minute where there is one its first and its last. "Now" is seldom the answer by then, and mustn't take
 * the morning's place.
 */
export function offeredEndChips(
  { chips, overTheDay }: Pick<EndTimeRow, 'chips' | 'overTheDay'>,
  coarsePointer: boolean,
): EndTimeChip[] {
  const pinned = chips.filter((c) => c.pinned && coarsePointer);
  if (overTheDay !== undefined) {
    const [first, ...rest] = overTheDay;
    const last = rest.at(-1);
    if (pinned.length === 0 || first === undefined || last === undefined)
      return [...pinned, ...overTheDay].slice(0, WHEN_CHIP_COUNT);
    return [...pinned, first, last];
  }
  return [...pinned, ...chips.filter((c) => !c.pinned)].slice(0, WHEN_CHIP_COUNT);
}

/**
 * The row at this minute. What's on offer was settled when they came to the sheet, and holds still under
 * a finger; only the *now* in it says what time it is. While that one is the answer it's their answer
 * and not the time: it stays the minute they gave, and stops being called *now* once it isn't.
 */
export function chipsAt(
  chips: readonly EndTimeChip[],
  nowMs: number,
  chosenMs: number | undefined,
): EndTimeChip[] {
  const minute = floorToMinute(nowMs);
  return chips.map((c) => {
    if (!c.pinned || c.ms >= minute) return c;
    return c.ms === chosenMs ? { ...c, pinned: false } : { ...c, ms: minute };
  });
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
 * keeps "11:30 AM". It's their time, so it's theirs to change: one that day can't have (the week has
 * passed it, or it hasn't come yet) is kept, and *When* says so.
 */
export function endOnDay(endMs: number, dayStartMs: number, timeZone: string): number {
  return zonedInstantOnDayOf(dayStartMs, zonedMinuteOfDay(endMs, timeZone), timeZone);
}

/**
 * The ladder's chips moved to another day: the same clock readings on that date. Today it is the ladder
 * itself; on the oldest day the first half hours still inside the week stand in for the readings it has
 * passed, so there is always one to tap. An edit was posted in its time, and is held to no week.
 */
export function ladderOnDay(
  chips: readonly EndTimeChip[],
  dayStartMs: number,
  nowMs: number,
  timeZone: string,
  editing = false,
): EndTimeChip[] {
  const first = chips[0];
  if (first === undefined) return [];
  const isToday = dayDelta(nowMs, dayStartMs, timeZone) === 0;
  if (isToday && dayDelta(first.ms, dayStartMs, timeZone) === 0) return [...chips];
  const moved = chips.map((chip) =>
    zonedInstantOnDayOf(dayStartMs, zonedMinuteOfDay(chip.ms, timeZone), timeZone),
  );
  const edge = editing ? null : earliestEndOn(dayStartMs, nowMs, timeZone);
  let times = moved;
  if (edge !== null) {
    const inside = moved.filter((ms) => ms >= edge + EDGE_GRACE_MS);
    const first = firstTimesOn(dayStartMs, edge, timeZone, chips.length);
    const more = first.filter((ms) => !inside.includes(ms)).slice(0, chips.length - inside.length);
    times = [...inside, ...more].sort((a, b) => b - a);
  }
  return times
    .filter((ms) => ms <= nowMs && (editing || freshnessRefusal(ms, nowMs) === null))
    .map((ms) => ({ ms, precision: 'half_hour' as const, pinned: false }));
}

/** What *When* and the day's ruler have to press for an end on `dayStartMs`'s day: one answer for both. */
export function endChips({
  arrivedAt,
  now,
  dayStartMs,
  timeZone,
  sunAt,
  coarsePointer,
  chosenMs,
  editing = false,
}: {
  /** When they came to the sheet: today's times are cut from then, and hold still. */
  arrivedAt: number;
  now: number;
  dayStartMs: number;
  timeZone: string;
  sunAt: (ms: number) => SunTimes | null;
  coarsePointer: boolean;
  chosenMs: number | undefined;
  /** The times of a report that's up already, whose day may be any. */
  editing?: boolean;
}): { row: EndTimeRow; chips: EndTimeChip[]; overTheDay: boolean } {
  // A sheet left open past midnight: today isn't the day they came to it on.
  const from = dayDelta(arrivedAt, now, timeZone) === 0 ? arrivedAt : now;
  const row = endTimeRow({ openedAtMs: from, nowMs: now, timeZone, sun: sunAt(from) });
  const opening = offeredEndChips(row, coarsePointer);
  if (dayDelta(now, dayStartMs, timeZone) === 0) {
    // Just past midnight the row has last night's half hours, and they aren't today's: they're a press
    // on yesterday away.
    const chips = chipsAt(opening, now, chosenMs).filter(
      (c) => dayDelta(c.ms, dayStartMs, timeZone) === 0,
    );
    return { row, chips, overTheDay: row.overTheDay !== undefined };
  }
  // A day that's over has its own light to go by. What time it is now says nothing about it.
  const sun = sunAt(dayStartMs + 12 * 60 * MINUTE_MS);
  const own = sun === null ? offeredEndChips(row, false) : endTimesOverTheDay(sun, timeZone);
  return {
    row,
    chips: ladderOnDay(own, dayStartMs, now, timeZone, editing),
    overTheDay: sun !== null,
  };
}
