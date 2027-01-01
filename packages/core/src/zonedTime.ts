/**
 * Wall-clock ↔ instant primitives for a named IANA zone.
 *
 * Extracted when `solar.ts` and `postedAccess.ts` (A06e) both needed what `schedule.ts` had already
 * worked out for the notification digest. Three copies of an `Intl.DateTimeFormat` parse is three
 * chances to fix a DST bug in two places, so the primitives live here and `schedule.ts` re-exports
 * `zonedParts` for the callers that already import it from there.
 *
 * All timezone math goes through `Intl` (full ICU in the Convex runtime, Node, and both clients)
 * rather than a fixed offset, so it stays correct across the EST↔EDT shift. Note this is the *other*
 * stance from `season.ts`, which does its calendar arithmetic in UTC on purpose: a season boundary is
 * ours to define, while a posted closing time is a wall clock at a specific lake.
 */

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
  second: number;
}

/** Wall-clock parts of `ms` in `timeZone`, as numbers. */
export function zonedParts(ms: number, timeZone: string): ZonedParts {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const map: Record<string, string> = {};
  for (const part of dtf.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    // `hour12: false` can render midnight as "24"; normalize it to 0.
    hour: Number(map.hour) % 24,
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

/** Signed offset (ms) such that `localWallClock = utc + offset` at instant `ms` in `timeZone`. */
export function zoneOffsetMs(ms: number, timeZone: string): number {
  const p = zonedParts(ms, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
}

/** Minutes since local midnight at instant `ms` in `timeZone`. */
export function zonedMinuteOfDay(ms: number, timeZone: string): number {
  const p = zonedParts(ms, timeZone);
  return p.hour * 60 + p.minute;
}

/**
 * The instant at which the clock in `timeZone` reads `minuteOfDay` on the given calendar date.
 *
 * The offset is resolved by guessing with the offset at the naive UTC reading, then re-reading the
 * offset *at the guess* and correcting once — enough to settle either side of a DST boundary.
 *
 * `minuteOfDay` may exceed 1439; `Date.UTC` normalizes the overflow into the following day, which is
 * what a window that closes after midnight wants.
 */
export function zonedInstant(
  year: number,
  month: number, // 1-12
  day: number,
  minuteOfDay: number,
  timeZone: string,
): number {
  const wallClockAsUtc = Date.UTC(year, month - 1, day, 0, minuteOfDay, 0);
  const guess = wallClockAsUtc - zoneOffsetMs(wallClockAsUtc, timeZone);
  return wallClockAsUtc - zoneOffsetMs(guess, timeZone);
}

/**
 * Whether this runtime knows `timeZone` — `Intl` throws a `RangeError` for anything it doesn't. The
 * runtime's own table is the one authority on what counts as a zone, and every helper in this file
 * would throw on a string it rejects, so a zone that crosses a trust boundary (a client writing
 * `profiles.timezone`, A08 §3) is checked here before it can become the argument that throws later.
 */
export function isKnownTimeZone(timeZone: string): boolean {
  if (timeZone.length === 0 || timeZone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
}

/**
 * The instant `minuteOfDay` reads on the local calendar day containing `atMs`, offset by `dayDelta`
 * calendar days.
 *
 * The offset is calendar arithmetic on the local date, never `dayDelta × 24 h` of elapsed time: a
 * DST shift between the two makes a local day 23 or 25 hours long, so stepping by elapsed time from
 * 00:30 on the Monday after spring-forward lands at 23:30 two days back — the wrong date.
 */
export function zonedInstantOnDayOf(
  atMs: number,
  minuteOfDay: number,
  timeZone: string,
  dayDelta = 0,
): number {
  const p = zonedParts(atMs, timeZone);
  const date = new Date(Date.UTC(p.year, p.month - 1, p.day + dayDelta));
  return zonedInstant(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
    minuteOfDay,
    timeZone,
  );
}

/**
 * Whether `timeZone` is an IANA zone name this runtime knows — `America/New_York`, `UTC`,
 * `Etc/GMT+11` — and never a bare offset. `Intl` also accepts an offset (`+05:00`, ES2024), which is
 * a fixed clock with no daylight saving: a reader's day cut by one would be an hour off half the
 * year, so a zone that crosses a trust boundary to cut days is checked here (B01, D427's leftovers).
 */
export function isIanaTimeZone(timeZone: string): boolean {
  return IANA_NAME.test(timeZone) && isKnownTimeZone(timeZone);
}

/**
 * Whether `timeZone` is a region's IANA zone (`America/New_York`, `Atlantic/Reykjavik`), not a
 * bare clock: `UTC`, `GMT`, an `Etc/` zone or an old alias with no region are refused. Every point
 * on land has a region's zone, so a lake's real zone always passes; a geocoder answering `GMT`
 * has missed (D478).
 */
export function isRegionTimeZone(timeZone: string): boolean {
  return isIanaTimeZone(timeZone) && timeZone.includes('/') && !timeZone.startsWith('Etc/');
}

/** An IANA name's shape: letters first, then letters, digits, `_`, `+`, `-`, in `/`-joined parts. */
const IANA_NAME = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/;

const DAY_MS = 86_400_000;

/**
 * **The calendar day an instant falls on in `timeZone`, as a key**: that date's UTC midnight
 * (`Date.UTC(y, m - 1, d)`), so keys step by exactly a day whatever the day's length — a 23- or
 * 25-hour local day is one key, counted once. Returns a function holding one formatter, for a read
 * that keys many instants; in UTC it is the floor to the day, with no formatter.
 */
export function dayKeyIn(timeZone: string): (ms: number) => number {
  if (timeZone === 'UTC') return (ms) => Math.floor(ms / DAY_MS) * DAY_MS;
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  });
  return (ms) => {
    let year = 0;
    let month = 1;
    let day = 1;
    for (const part of dtf.formatToParts(ms)) {
      if (part.type === 'year') year = Number(part.value);
      else if (part.type === 'month') month = Number(part.value);
      else if (part.type === 'day') day = Number(part.value);
    }
    return Date.UTC(year, month - 1, day);
  };
}

/** Past this many days ago (about six months), a month and a day could be last winter's or this one's. */
export const YEAR_SAID_AFTER_DAYS = 183;

/**
 * **Whether a day says its year**: "Dec 24", but "Dec 24, 2025" once it's more than
 * {@link YEAR_SAID_AFTER_DAYS} calendar days before `now` in `timeZone` (the runtime's, when omitted).
 * Read on Christmas, last winter's "Dec 24" would pass for yesterday's, and a report's age is what a
 * reader weighs it by (D3). Spread into the `Intl` options beside `month` and `day`.
 */
export function yearIfOld(ms: number, now: number, timeZone?: string): { year?: 'numeric' } {
  const keyOf = dayKeyIn(timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone);
  return keyOf(now) - keyOf(ms) > YEAR_SAID_AFTER_DAYS * DAY_MS ? { year: 'numeric' } : {};
}

/**
 * The instant a calendar day's key (`dayKeyIn`'s) begins in `timeZone`: its local midnight, or, in a
 * zone whose clocks skip midnight (Havana and Santiago spring from 00:00 to 01:00), the first instant
 * of the day — the jump itself, never 23:00 the day before.
 */
export function dayKeyStart(key: number, timeZone: string): number {
  if (timeZone === 'UTC') return key;
  const d = new Date(key);
  const at = zonedInstant(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), 0, timeZone);
  const keyOf = dayKeyIn(timeZone);
  if (keyOf(at) === key && keyOf(at - 1) < key) return at;
  // Midnight doesn't exist that day: the day begins at the jump, found between an instant on the
  // day before and one on the day (no zone's jump is longer than a few hours).
  let lo = Math.min(at, key) - 6 * 3_600_000;
  let hi = Math.max(at, key) + 6 * 3_600_000;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (keyOf(mid) < key) lo = mid;
    else hi = mid;
  }
  return hi;
}

/**
 * **The one instant a wall clock in `timeZone` names, or `null`** (A10-10, D478): a camera's
 * zone-less `2026:03:08 02:30:00`, read at the lake it was taken on.
 *
 * Two readings are tried — with the offset in force a day either side, which brackets any change of
 * a zone's clocks — and each is kept only if the zone's own formatter shows the wall clock back. One
 * survivor is the answer. None is the hour a spring-forward skips (that clock never read there); two
 * is the hour a fall-back repeats, which names two instants an hour apart, and a guess between them
 * is what this exists to refuse. `null` for a zone this runtime doesn't know, too.
 */
export function wallClockInstant(parts: ZonedParts, timeZone: string): number | null {
  if (!isIanaTimeZone(timeZone)) return null;
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const found = new Set<number>();
  for (const near of [asUtc - DAY_MS, asUtc + DAY_MS]) {
    const candidate = asUtc - zoneOffsetMs(near, timeZone);
    const back = zonedParts(candidate, timeZone);
    if (
      back.year === parts.year &&
      back.month === parts.month &&
      back.day === parts.day &&
      back.hour === parts.hour &&
      back.minute === parts.minute &&
      back.second === parts.second
    ) {
      found.add(candidate);
    }
  }
  return found.size === 1 ? ([...found][0] as number) : null;
}

function localMidnight(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * **Calendar days between two instants** (0 = the same day), in the device's zone or the one given: what
 * *Today* and *Yesterday* mean everywhere a reader sees them (D243, D678). Rounded, since a day the clocks
 * change on is 23 or 25 hours.
 */
export function calendarDaysBetween(earlier: number, later: number, timeZone?: string): number {
  const dayAt = (ms: number) => {
    if (timeZone === undefined) return localMidnight(ms);
    const { year, month, day } = zonedParts(ms, timeZone);
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((dayAt(later) - dayAt(earlier)) / DAY_MS);
}

/**
 * **Calendar months between two instants** (0 = the same month of the same year), in the device's zone or the
 * one given: what *this month* and *last month* mean to a reader (D678).
 */
export function calendarMonthsBetween(earlier: number, later: number, timeZone?: string): number {
  const monthAt = (ms: number) => {
    if (timeZone === undefined) {
      const d = new Date(ms);
      return d.getFullYear() * 12 + d.getMonth();
    }
    const { year, month } = zonedParts(ms, timeZone);
    return year * 12 + month - 1;
  };
  return monthAt(later) - monthAt(earlier);
}
