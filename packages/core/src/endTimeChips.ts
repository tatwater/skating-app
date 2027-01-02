/**
 * *When did you get off?* — the end-time chip row (A10 / D192) and the freshness window (D199).
 *
 * 96% of the corpus never says when the skater left the ice, so the one field the whole freshness
 * model sorts by has no muscle memory from email and must be nearly free. The row is: the **minute
 * the sheet was opened** ("04:12 PM"), pinned — most reports are written within an hour of leaving,
 * and a draft resumed later keeps the minute it was opened at, not the minute it was resumed — then
 * **half-hour steps backward**, then the date picker. `skateEndPrecision` is stamped from which chip
 * was taken (`minute` / `half_hour`); a track fills the time exactly and stamps `gps` upstream.
 *
 * **Solar gating.** The pinned minute is preselected only when the sheet was opened in plausible
 * daylight for the body — between sunrise and a margin past sunset — because after dark the honest
 * default is "sometime before it got dark", not "just now". After dark the pinned minute stays
 * offered (a full-moon skate ends at 9 pm and the skater should be able to say so) but nothing is
 * preselected, and the ladder starts at sunset rather than at the open time. By then most skates ended
 * hours ago and at any hour, so the row also comes as three times across the day (`overTheDay`).
 *
 * **The freshness window (D199).** A Report's end time may be at most seven days before now and never
 * in the future beyond the clock-skew tolerance. The picker cannot offer an older date, and the same
 * predicate refuses a saved draft, a queued item or an imported track at flush, so a phone that comes
 * back online after a week does not post a stale report. Editing an existing Report is never gated
 * here. `reportTime − skateEndTime` is reviewed after a season before the window is tightened.
 *
 * Nothing here is a safety claim (D3): the time is when the author looked, and its precision is
 * shown so a reader knows how much to trust it.
 */

import { SKATE_TIME_FUTURE_TOLERANCE_MS } from './report';
import type { SunTimes } from './solar';
import type { SkateEndPrecision } from './types';
import { zonedInstantOnDayOf, zonedMinuteOfDay } from './zonedTime';

const MINUTE_MS = 60_000;
const HALF_HOUR_MS = 30 * MINUTE_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** D199: the oldest end time a new Report may carry, relative to now. */
export const FRESHNESS_WINDOW_MS = 7 * DAY_MS;

/** How many half-hour chips follow the pinned minute — three hours, which covers most skates' end. */
export const END_TIME_LADDER_STEPS = 6;

/** Daylight, for the preselect: up to this long after civil sunset still counts as "just got off". */
export const DUSK_MARGIN_MS = 30 * MINUTE_MS;

export interface EndTimeChip {
  /** Epoch ms of the chip's instant. */
  ms: number;
  precision: Exclude<SkateEndPrecision, 'gps'>;
  /** The pinned open-time chip. Kept at the same instant when a draft is resumed. */
  pinned: boolean;
}

export interface EndTimeRow {
  chips: EndTimeChip[];
  /**
   * Opened once the sun had set: the day's own times instead of its last three hours, latest first — the
   * last half hour of light, late morning, and one between. A morning skate written up in the evening is
   * then a tap like any other. Absent at any other hour.
   */
  overTheDay?: EndTimeChip[];
  /** Index into `chips` of the preselected chip, or `undefined` when nothing is (after dark). */
  preselected?: number;
  /** The date picker's bounds — the D199 window, closed at `now` (the validator adds the skew tolerance). */
  pickerMinMs: number;
  pickerMaxMs: number;
  /**
   * Why the row looks the way it does, for its helper line. `expired` ⇒ the sheet was opened more
   * than a week ago and no chip is offered: the draft is refused with a plain message (D199).
   */
  reason: 'daylight' | 'after_dark' | 'no_sun' | 'expired';
}

export interface EndTimeRowInput {
  /** The minute the sheet was first opened for this draft — persisted with the draft. */
  openedAtMs: number;
  /** Now. Injected, so the row is pure. */
  nowMs: number;
  /** The body's time zone — half-hour boundaries are local, and a DST day has 23 or 25 of them. */
  timeZone: string;
  /** Civil sunrise/sunset for the open day at the body, or `null` when unknown (no solar day, no coord). */
  sun: SunTimes | null;
}

/** Floor an instant to the minute — the pinned chip shows "04:12 PM", never seconds. */
export function floorToMinute(ms: number): number {
  return Math.floor(ms / MINUTE_MS) * MINUTE_MS;
}

/**
 * The most recent local half-hour boundary at or before `ms` in `timeZone`. Computed on the local
 * wall clock rather than by epoch arithmetic so a zone whose offset is not a whole number of
 * half-hours from UTC (they exist) still lands on :00 / :30 — and a DST transition, where the wall
 * clock repeats or skips an hour, still yields a boundary on the clock a skater looked at.
 */
export function floorToLocalHalfHour(ms: number, timeZone: string): number {
  const minuteOfDay = zonedMinuteOfDay(ms, timeZone);
  const overshoot = minuteOfDay % 30;
  const seconds = ms % MINUTE_MS;
  return ms - seconds - overshoot * MINUTE_MS;
}

/** Was the sheet opened in plausible daylight for the body? Unknown sun ⇒ treated as daylight. */
export function openedInDaylight(openedAtMs: number, sun: SunTimes | null): boolean {
  if (sun === null) return true;
  return openedAtMs >= sun.sunriseMs && openedAtMs <= sun.sunsetMs + DUSK_MARGIN_MS;
}

/** How long before the middle of its daylight a day's late morning is: about 10:30 in January. */
const LATE_MORNING_MS = 60 * MINUTE_MS;

/**
 * The day's own times, each on a local half hour, latest first: what the row has once that day is over,
 * in its evening (`EndTimeRow.overTheDay`) or on any day after.
 */
export function endTimesOverTheDay(sun: SunTimes, timeZone: string): EndTimeChip[] {
  const dusk = floorToLocalHalfHour(sun.sunsetMs, timeZone);
  const morning = floorToLocalHalfHour(
    (sun.sunriseMs + sun.sunsetMs) / 2 - LATE_MORNING_MS,
    timeZone,
  );
  const between = floorToLocalHalfHour((dusk + morning) / 2, timeZone);
  return [dusk, between, morning].map((ms) => ({ ms, precision: 'half_hour', pinned: false }));
}

/**
 * Build the row. Chips are strictly decreasing in time, every ladder chip sits on a local half-hour
 * boundary, and nothing falls outside the D199 window or after `now`.
 */
export function endTimeRow(input: EndTimeRowInput): EndTimeRow {
  const { openedAtMs, nowMs, timeZone, sun } = input;
  const pickerMinMs = nowMs - FRESHNESS_WINDOW_MS;
  const pickerMaxMs = nowMs;

  // The pinned minute can never be in the future of `now` (a resumed draft is older, never newer)
  // but a skewed clock could put it there; clamp rather than offer a chip the validator refuses.
  const pinnedMs = Math.min(floorToMinute(openedAtMs), floorToMinute(nowMs));
  if (pinnedMs < pickerMinMs) {
    // Opened more than a week ago: every chip the row could offer is outside the window.
    return { chips: [], pickerMinMs, pickerMaxMs, reason: 'expired' };
  }
  const daylight = openedInDaylight(openedAtMs, sun);

  // The ladder starts at the last half hour strictly before the pinned minute — or, after dark, at
  // the last half hour before sunset, so "sometime before it got dark" is the first thing on offer.
  let ladderTop =
    daylight || sun === null
      ? floorToLocalHalfHour(pinnedMs, timeZone)
      : floorToLocalHalfHour(Math.min(sun.sunsetMs, pinnedMs), timeZone);
  if (ladderTop >= pinnedMs) ladderTop -= HALF_HOUR_MS; // the pinned minute *is* a half hour

  const chips: EndTimeChip[] = [{ ms: pinnedMs, precision: 'minute', pinned: true }];
  for (let i = 0; i < END_TIME_LADDER_STEPS; i++) {
    const ms = ladderTop - i * HALF_HOUR_MS;
    if (ms < pickerMinMs) break;
    chips.push({ ms, precision: 'half_hour', pinned: false });
  }

  const evening = sun !== null && !daylight && openedAtMs > sun.sunsetMs;
  const overTheDay = evening
    ? endTimesOverTheDay(sun, timeZone).filter((c) => c.ms >= pickerMinMs)
    : [];

  return {
    chips,
    ...(overTheDay.length > 0 ? { overTheDay } : {}),
    ...(daylight ? { preselected: 0 } : {}),
    pickerMinMs,
    pickerMaxMs,
    reason: sun === null ? 'no_sun' : daylight ? 'daylight' : 'after_dark',
  };
}

/**
 * How many quick time chips a *When* row offers at once. The full ladder (`END_TIME_LADDER_STEPS`)
 * wrapped onto a second line; a row the eye takes in whole is this many, with "Another time", the
 * calendar and the ruler's drag covering everything else (founder, 2026-11-07).
 */
export const WHEN_CHIP_COUNT = 3;

/**
 * The *Started* row's quick picks: the last `count` local half-hour boundaries strictly before
 * `endMs`, newest first — the end row's ladder, mirrored for the other caret. Same boundary rule
 * as `endTimeRow`: the top chip is the floor of `endMs`, stepped once when `endMs` is itself a
 * boundary, then whole half-hours back.
 */
export function startTimeChips(endMs: number, timeZone: string, count = WHEN_CHIP_COUNT): number[] {
  let top = floorToLocalHalfHour(endMs, timeZone);
  if (top >= endMs) top -= HALF_HOUR_MS;
  const chips: number[] = [];
  for (let i = 0; i < count; i++) {
    const ms = top - i * HALF_HOUR_MS;
    if (ms <= 0) break;
    chips.push(ms);
  }
  return chips;
}

/**
 * The most recent instant at or before `anchorMs` whose clock in `timeZone` reads `minuteOfDay` —
 * how a time-only input infers its date: "8:00" against an end this morning is this morning,
 * "23:00" is last night. On a DST day the reading is resolved as `zonedInstant` resolves it
 * (a skipped reading lands on the real clock's neighbor).
 */
export function instantForClockAtOrBefore(
  anchorMs: number,
  minuteOfDay: number,
  timeZone: string,
): number {
  const sameDay = zonedInstantOnDayOf(anchorMs, minuteOfDay, timeZone);
  return sameDay <= anchorMs ? sameDay : zonedInstantOnDayOf(anchorMs, minuteOfDay, timeZone, -1);
}

/** Why an end time is refused by the freshness window, or `null` when it is inside it. */
export type FreshnessRefusal = 'too_old' | 'in_future';

/**
 * D199, as one predicate for the picker, the queue flush, the imported track and `posts.create`.
 * Inclusive at the old edge (exactly seven days is still inside); the future edge keeps the
 * validator's clock-skew tolerance so a phone a few minutes fast is not refused twice.
 */
export function freshnessRefusal(skateEndTime: number, nowMs: number): FreshnessRefusal | null {
  if (skateEndTime > nowMs + SKATE_TIME_FUTURE_TOLERANCE_MS) return 'in_future';
  if (skateEndTime < nowMs - FRESHNESS_WINDOW_MS) return 'too_old';
  return null;
}

/** How far ahead of the clock a time somebody gave may be: 4:00, typed at 3:46, is 4:00 as people say it. */
export const END_ROUNDED_UP_MS = 15 * MINUTE_MS;

type GivenEnd = { ms: number; precision?: SkateEndPrecision | undefined } | undefined;

/**
 * Has this end time not come yet, by the clock it was typed on? The hour's tolerance above is for two
 * clocks that disagree, a server's and a phone's, or a watch's: a time given on this device has only
 * this one to go by, so further ahead of it than people round to is a slip.
 */
export function endNotYet(end: GivenEnd, nowMs: number): boolean {
  return end !== undefined && end.precision !== 'gps' && end.ms > nowMs + END_ROUNDED_UP_MS;
}

/** Is it ahead of the clock by no more than that? It posts as it was given, and the sheet says so. */
export function endRoundedUp(end: GivenEnd, nowMs: number): boolean {
  return end !== undefined && end.precision !== 'gps' && end.ms > nowMs && !endNotYet(end, nowMs);
}

/** The precision a chosen instant carries: the chip that produced it, else the picker's half hour. */
export function precisionForChoice(row: EndTimeRow, ms: number): Exclude<SkateEndPrecision, 'gps'> {
  return row.chips.find((chip) => chip.ms === ms)?.precision ?? 'half_hour';
}

/** The day `ms` falls on as its first instant (local midnight). */
export function dayStartOf(ms: number, timeZone: string): number {
  return zonedInstantOnDayOf(ms, 0, timeZone);
}

/**
 * The latest day there has been any daylight on, as its first instant: before the sun is up at the lake,
 * yesterday's. It's the day a sheet with no day or time on it shows, and it's nobody's answer.
 * With no sun to go by it's today.
 */
export function latestDaylightDay(
  nowMs: number,
  timeZone: string,
  sunAt: (ms: number) => SunTimes | null,
): number {
  const today = dayStartOf(nowMs, timeZone);
  const sun = sunAt(nowMs);
  // The instant before midnight, and not a day's hours before: a day the clocks change on isn't 24 long.
  return sun !== null && nowMs < sun.sunriseMs ? dayStartOf(today - 1, timeZone) : today;
}

/** The middle of the day `ms` falls on: a day to be told as a day, whichever hour of it was meant. */
export const noonOf = (ms: number, timeZone: string): number =>
  zonedInstantOnDayOf(ms, 12 * 60, timeZone);

/**
 * The start that goes with an end moved from `fromEndMs` to `toEndMs`. Moved to another day it goes
 * along: the same clock reading, last night's for a skate that ran past midnight. Where the end didn't
 * keep its own reading (another day's time tapped or typed), the skate keeps its length instead. An
 * end moved within its day leaves the start where the author put it, unless that would leave them out for
 * a day or more: nobody typed that, so the start is its own clock reading, the last before the end.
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
  } else if (dayStartOf(fromEndMs, timeZone) === dayStartOf(toEndMs, timeZone)) {
    if (toEndMs - startMs < DAY_MS) return startMs;
  } else {
    const keptClock = zonedMinuteOfDay(fromEndMs, timeZone) === zonedMinuteOfDay(toEndMs, timeZone);
    if (!keptClock && aSkate) return toEndMs - before;
  }
  // Strictly before: a skate of no minutes is none.
  const clock = zonedMinuteOfDay(startMs, timeZone);
  return instantForClockAtOrBefore(toEndMs - MINUTE_MS, clock, timeZone);
}
