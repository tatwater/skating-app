/**
 * **The console's one place for writing a time or a day.** Pure, every function given its zone
 * (`timeZone`, the viewer's own when it's omitted), so a story or a test pins it. Three kinds of
 * day, kept apart by name so a reader can't mix them up:
 *
 * - **An instant** (a run, a press, a report): read in the viewer's zone — {@link clock},
 *   {@link dayMonth}, {@link weekdayDayMonth}, {@link dayMonthYear}, {@link isoDay}. Each page says
 *   once in its head which zone that is ({@link zoneNote}).
 * - **A calendar day** (a season's *1 July*, a record's `YYYY-MM-DD`): the day it names, in no zone —
 *   `calendar…`. Converting one would show a season starting on the evening of 30 June.
 * - **A stored UTC day** (a per-day count's key, a provider's billing day) and a lake's weather day
 *   (its own date at UTC midnight): `utc…`, which never read the viewer's zone or the runner's. A
 *   chart or tile drawn from them says *UTC days*.
 * - **A wall clock of no known zone** (a photo's capture time, a camera's own clock as its file wrote
 *   it): `wallClock…`, the day and time it names, never converted — read as an instant in the
 *   viewer's zone it would move by however far the camera was from them. Its words say whose clock.
 *
 * A cron registered at a fixed UTC time is written as the viewer's clock at its next occurrence
 * ({@link fixedTimeClock}), so a schedule moves with daylight saving as the clock on the wall does.
 */

import { zoneOrViewer } from '@/lib/viewerZone';

/**
 * The short months, written out rather than asked of `Intl`: ICU's `en-GB` writes September as
 * "Sept" in current releases and "Sep" in older ones, and the console writes it one way.
 */
export const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** The long months, for a named calendar day (*1 July*). */
export const LONG_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const LONG_WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');

// ── An instant, in a zone ────────────────────────────────────────────────────────────────────

/**
 * One formatter a zone: `Intl.DateTimeFormat` is costly to build and a page writes many times. The
 * viewer's own zone is filed under its name as the browser has it now (`viewerZone`), never under
 * "none", so a device that changes zone is written in the new one on the next render.
 */
const PARTS = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(timeZone?: string): Intl.DateTimeFormat {
  const zone = zoneOrViewer(timeZone);
  let f = PARTS.get(zone);
  if (f === undefined) {
    f = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZone: zone,
    });
    PARTS.set(zone, f);
  }
  return f;
}

/** An instant's calendar and clock in `timeZone`; `weekday` is 0 for Sunday. */
export type TimeParts = {
  year: number;
  /** 1–12. */
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
  second: number;
};

/** What `at` reads as on a wall clock and calendar in `timeZone`. */
export function timeParts(at: number, timeZone?: string): TimeParts {
  const parts = partsFormatter(timeZone).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const year = get('year');
  const month = get('month');
  const day = get('day');
  return {
    year,
    month,
    day,
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

/** "14:05": the 24-hour clock `at` reads in `timeZone`. */
export function clock(at: number, timeZone?: string): string {
  const p = timeParts(at, timeZone);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** "14:05:09": to the second, for a log line. */
export function clockSeconds(at: number, timeZone?: string): string {
  const p = timeParts(at, timeZone);
  return `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/** "2026-10-14": the calendar day `at` falls on in `timeZone`, as a sortable key. */
export function isoDay(at: number, timeZone?: string): string {
  const p = timeParts(at, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** The calendar day `at` falls on in `timeZone`, as days since the epoch (for "how many days ago"). */
export function dayNumber(at: number, timeZone?: string): number {
  const p = timeParts(at, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day) / DAY_MS;
}

/** Whether two instants fall on one calendar day in `timeZone` (a day may be 23 or 25 hours). */
export const sameDay = (a: number, b: number, timeZone?: string): boolean =>
  dayNumber(a, timeZone) === dayNumber(b, timeZone);

/** "14 Oct". */
export function dayMonth(at: number, timeZone?: string): string {
  const p = timeParts(at, timeZone);
  return `${p.day} ${MONTHS[p.month - 1]}`;
}

/** "Wed 14 Oct". */
export function weekdayDayMonth(at: number, timeZone?: string): string {
  const p = timeParts(at, timeZone);
  return `${WEEKDAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}`;
}

/** "14 Oct 2026": a status date, which carries its year. */
export function dayMonthYear(at: number, timeZone?: string): string {
  const p = timeParts(at, timeZone);
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}`;
}

/** "Wed": the short weekday `at` falls on in `timeZone`. */
export function weekday(at: number, timeZone?: string): string {
  return WEEKDAYS[timeParts(at, timeZone).weekday] ?? '';
}

// ── The zone, said once ──────────────────────────────────────────────────────────────────────

const ZONES = new Map<string, Intl.DateTimeFormat>();

/**
 * The zone's short name at `at`: *EST* in a New York winter, *EDT* in its summer, *GMT+14* where
 * `Intl` has no abbreviation. The instant matters: the name changes with daylight saving.
 */
export function zoneName(at: number, timeZone?: string): string {
  const zone = zoneOrViewer(timeZone);
  let f = ZONES.get(zone);
  if (f === undefined) {
    f = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short', timeZone: zone });
    ZONES.set(zone, f);
  }
  return f.formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'UTC';
}

/** A page head's one zone note: *Times in EST*. */
export const zoneNote = (at: number, timeZone?: string): string =>
  `Times in ${zoneName(at, timeZone)}`;

// ── A calendar day: the day it names, in no zone ─────────────────────────────────────────────

/** A calendar day's parts from its key (`YYYY-MM-DD`); `null` when the key isn't one. */
export function calendarParts(
  key: string,
): { year: number; month: number; day: number; weekday: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (m === null) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const at = Date.UTC(year, month - 1, day);
  const back = new Date(at);
  if (back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return null;
  return { year, month, day, weekday: back.getUTCDay() };
}

/** "3 Oct" for a calendar day's key; the key itself when it isn't one. */
export function calendarDayMonth(key: string): string {
  const p = calendarParts(key);
  return p === null ? key : `${p.day} ${MONTHS[p.month - 1]}`;
}

/** "Sat 3 Oct" for a calendar day's key; the key itself when it isn't one. */
export function calendarWeekdayDayMonth(key: string): string {
  const p = calendarParts(key);
  return p === null ? key : `${WEEKDAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}`;
}

/** "3 Oct 2026" for a calendar day's key; the key itself when it isn't one. */
export function calendarDayMonthYear(key: string): string {
  const p = calendarParts(key);
  return p === null ? key : `${p.day} ${MONTHS[p.month - 1]} ${p.year}`;
}

/**
 * A run of days in one month, named and never converted: *1–14 July*, *1 July* for one day. `month`
 * is 1–12. The season's July windows are written this way.
 */
export function calendarDays(month: number, first: number, last: number): string {
  const name = LONG_MONTHS[month - 1] ?? '';
  return first === last ? `${first} ${name}` : `${first}–${last} ${name}`;
}

// ── A wall clock of no known zone ────────────────────────────────────────────────────────────

/**
 * "3 Dec 2026, 14:14" for a wall clock's reading as stored (`YYYY-MM-DDTHH:MM:SS`, a camera's clock):
 * the day and time it names, never converted to any zone. The reading itself when it isn't one.
 */
export function wallClockWords(local: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):\d{2}$/.exec(local);
  const day = m === null ? null : calendarParts(m[1] as string);
  if (m === null || day === null || Number(m[2]) > 23 || Number(m[3]) > 59) return local;
  return `${day.day} ${MONTHS[day.month - 1]} ${day.year}, ${m[2]}:${m[3]}`;
}

/**
 * "UTC−5", "UTC+5:30", "UTC" for a clock's UTC offset in minutes (east positive), with a true minus
 * sign; `null` when there is none.
 */
export function utcOffsetWords(minutes: number | undefined): string | null {
  if (minutes === undefined || !Number.isInteger(minutes)) return null;
  if (minutes === 0) return 'UTC';
  const m = Math.abs(minutes);
  const hours = Math.floor(m / 60);
  const rest = m % 60;
  return `UTC${minutes < 0 ? '\u2212' : '+'}${hours}${rest === 0 ? '' : `:${pad(rest)}`}`;
}

// ── A stored UTC day, or a lake's own date at UTC midnight ───────────────────────────────────

/** The key of the UTC day `at` falls on (`2026-10-14`): a per-day count's or a billing day's key. */
export const utcDayKey = (at: number): string => isoDay(at, 'UTC');

/** "14 Oct" for the UTC day `at` falls on. */
export const utcDayMonth = (at: number): string => dayMonth(at, 'UTC');

/** "Wed 14 Oct" for the UTC day `at` falls on. */
export const utcWeekdayDayMonth = (at: number): string => weekdayDayMonth(at, 'UTC');

/** "14 Oct 2026" for the UTC day `at` falls on. */
export const utcDayMonthYear = (at: number): string => dayMonthYear(at, 'UTC');

/** "Wed" for the UTC day `at` falls on. */
export const utcWeekday = (at: number): string => weekday(at, 'UTC');

// ── A fixed UTC time, as the viewer's clock ──────────────────────────────────────────────────

/** A cron's registered time: a UTC hour and minute, and for a weekly one its UTC weekday. */
export type FixedTime = { hourUTC: number; minuteUTC: number; dayOfWeek?: number };

/** Whether `day` is a weekday a weekly cron can be registered on: a whole 0 (Sunday) to 6. */
export const isWeekday = (day: number): boolean => Number.isInteger(day) && day >= 0 && day <= 6;

/**
 * The first instant after `now` a fixed UTC time comes round (daily, or weekly with `dayOfWeek`). A
 * weekday that isn't one (`9`, `1.5`) names no day, so the time is read as its next daily
 * occurrence: its clock is still the registered one, and no made-up day is drawn from it.
 */
export function nextOccurrence(t: FixedTime, now: number): number {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  let at = today + (t.hourUTC * 60 + t.minuteUTC) * 60_000;
  if (t.dayOfWeek !== undefined && isWeekday(t.dayOfWeek)) {
    const dow = new Date(today).getUTCDay();
    at += ((((t.dayOfWeek - dow) % 7) + 7) % 7) * DAY_MS;
    if (at <= now) at += 7 * DAY_MS;
  } else if (at <= now) {
    at += DAY_MS;
  }
  return at;
}

/** A fixed UTC time as the viewer's wall clock reads it next. */
export type LocalFixedTime = {
  /** "04:50". */
  clock: string;
  /** The zone's short name at that instant: "EST". */
  zone: string;
  /**
   * The local weekday it falls on, in full ("Saturday"): a weekly cron's day can move. Empty for a
   * weekly time whose registered weekday isn't one — no day is made up for it.
   */
  weekday: string;
  /** The instant itself. */
  at: number;
};

/**
 * A fixed UTC time read as the viewer's clock **at its next occurrence after `now`** — never by a
 * fixed offset, since a UTC-fixed cron's local time moves an hour at daylight saving.
 */
export function fixedTimeClock(t: FixedTime, now: number, timeZone?: string): LocalFixedTime {
  const at = nextOccurrence(t, now);
  const named = t.dayOfWeek === undefined || isWeekday(t.dayOfWeek);
  return {
    clock: clock(at, timeZone),
    zone: zoneName(at, timeZone),
    weekday: named ? (LONG_WEEKDAYS[timeParts(at, timeZone).weekday] ?? '') : '',
    at,
  };
}

/** "04:50 EST": a fixed UTC time as the viewer's clock, with its zone. */
export function fixedTimeWords(t: FixedTime, now: number, timeZone?: string): string {
  const l = fixedTimeClock(t, now, timeZone);
  return `${l.clock} ${l.zone}`;
}

/**
 * A six-hourly cron's four times as the viewer's clocks, earliest in the day first:
 * `{ times: ['03:05', '09:05', '15:05', '21:05'], zone: 'EST' }`.
 */
export function sixHourlyClocks(
  t: { hourUTC: number; minuteUTC: number },
  now: number,
  timeZone?: string,
): { times: string[]; zone: string } {
  const all = [0, 6, 12, 18].map((h) =>
    nextOccurrence({ hourUTC: (t.hourUTC % 6) + h, minuteUTC: t.minuteUTC }, now),
  );
  // All four read at the soonest run's offset, so a daylight-saving change inside the next day
  // never mixes two offsets under one zone name.
  const soonest = Math.min(...all);
  const p = timeParts(soonest, timeZone);
  const offset =
    Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(soonest / 60_000) * 60_000;
  const times = all.map((at) => clock(at + offset, 'UTC')).sort();
  return { times, zone: zoneName(soonest, timeZone) };
}
