import type { CronSchedule } from '@skating/core';
import { zoneOrViewer } from '@/lib/viewerZone';

import {
  clock,
  dayMonth,
  dayNumber,
  fixedTimeClock,
  fixedTimeWords,
  isWeekday,
  nextOccurrence,
  sixHourlyClocks,
  type TimeParts,
  timeParts,
  weekdayDayMonth,
} from '../../shell/timeWords';

/**
 * **How the cron pieces write a time, a day, a duration and a schedule** — pure, with the zone
 * passed in (the viewer's own when it isn't), so a story or a test pins it. Times are the viewer's
 * local clock, as the console writes them elsewhere. A fixed-time schedule is registered in UTC and
 * written as the viewer's clock at its next run, with the zone's short name (*Daily at 04:50 EST*),
 * so it moves with daylight saving as the wall clock does.
 */

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = [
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

/** The calendar parts of an instant in `timeZone`, as the lists write them. */
function partsOf(at: number, timeZone?: string) {
  const p: TimeParts = timeParts(at, timeZone);
  return {
    year: p.year,
    month: MONTHS[p.month - 1] ?? '',
    day: String(p.day),
    weekday: SHORT_WEEKDAYS[p.weekday] ?? '',
  };
}

const sameDay = (a: ReturnType<typeof partsOf>, b: ReturnType<typeof partsOf>) =>
  a.year === b.year && a.month === b.month && a.day === b.day;

/**
 * A run's time in a list, as the boards write it: "Today 12:40", "Tue 13 18:40", and with its month
 * once it is from another month or year than now ("Tue 13 Oct 18:40").
 */
export function dayClock(at: number, now: number, timeZone?: string): string {
  return `${dayWords(at, now, timeZone)} ${clock(at, timeZone)}`;
}

/**
 * A run's day alone, for a list that sets its time in a column of its own (board 6.5's *Day* and
 * *Started*): "Today", "Mon 13", and with its month once it is from another month or year than now
 * ("Tue 13 Oct").
 */
export function dayWords(at: number, now: number, timeZone?: string): string {
  const p = partsOf(at, timeZone);
  const n = partsOf(now, timeZone);
  if (sameDay(p, n)) return 'Today';
  const month = p.month !== n.month || p.year !== n.year ? ` ${p.month}` : '';
  return `${p.weekday} ${p.day}${month}`;
}

/** A short clock beside a name: the time alone today, else its day too ("Tue 13 12:40"). */
export function shortWhen(at: number, now: number, timeZone?: string): string {
  const p = partsOf(at, timeZone);
  return sameDay(p, partsOf(now, timeZone)) ? clock(at, timeZone) : dayClock(at, now, timeZone);
}

/** A day on the strip's axis: "Fri 9 Oct" (the strip sets it in caps). */
export const axisDay = weekdayDayMonth;

/** A tick's when on its hover plate: "Tue 13 Oct · 18:40", or "Today · 14:05". */
export function plateWhen(at: number, now: number, timeZone?: string): string {
  const p = partsOf(at, timeZone);
  const day = sameDay(p, partsOf(now, timeZone)) ? 'Today' : `${p.weekday} ${p.day} ${p.month}`;
  return `${day} · ${clock(at, timeZone)}`;
}

/** How long a tick or a run took: "12 ms", "8.2 s", "41 s", "6 m 12", "1 h 48 m". */
export function tookWords(ms: number): string {
  const t = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  if (t < SECOND) return `${Math.round(t)} ms`;
  if (t < 10 * SECOND) return `${(Math.floor(t / 100) / 10).toFixed(1)} s`;
  if (t < MINUTE) return `${Math.floor(t / SECOND)} s`;
  if (t < HOUR) {
    return `${Math.floor(t / MINUTE)} m ${String(Math.floor((t % MINUTE) / SECOND)).padStart(2, '0')}`;
  }
  return `${Math.floor(t / HOUR)} h ${Math.floor((t % HOUR) / MINUTE)} m`;
}

/** An interval in words, for "Every …": "minute", "3 minutes", "hour", "6 hours", "90 seconds". */
export function intervalWords(ms: number): string {
  const unit = (n: number, one: string) => (n === 1 ? one : `${n} ${one}s`);
  if (ms % DAY === 0) return unit(ms / DAY, 'day');
  if (ms % HOUR === 0) return unit(ms / HOUR, 'hour');
  if (ms % MINUTE === 0) return unit(ms / MINUTE, 'minute');
  return unit(Math.round(ms / SECOND), 'second');
}

/**
 * A schedule in words, capitalized, its fixed times the viewer's clock at the next run with the
 * zone's short name: "Every 6 hours", "Every minute", "Daily at 04:50 EST", "Every 6 hours from
 * 03:05 EST" (the earliest of the four in the viewer's day), "Saturdays at 22:12 EST" (a weekly
 * cron's day is the viewer's day of its next run, which can be the day before its UTC one).
 */
export function scheduleWords(schedule: CronSchedule, now: number, timeZone?: string): string {
  if ('every' in schedule) return `Every ${intervalWords(schedule.every)}`;
  // The words change only when the next run does: a page re-reads every cron's line each second,
  // so the zone's formatting is done once per next run, not per render.
  // The viewer's zone by its name now, so a device that changes zone is written in the new one.
  const key = `${JSON.stringify(schedule)}|${zoneOrViewer(timeZone)}|${nextRunOf(schedule, now)}`;
  const held = SCHEDULE_WORDS.get(key);
  if (held !== undefined) return held;
  const words = fixedScheduleWords(schedule, now, timeZone);
  if (SCHEDULE_WORDS.size >= 500) SCHEDULE_WORDS.clear();
  SCHEDULE_WORDS.set(key, words);
  return words;
}

/** {@link scheduleWords}' answers, by schedule, zone and next run. */
const SCHEDULE_WORDS = new Map<string, string>();

/** A fixed-time schedule's next run after `now` (a six-hourly one's soonest of its four). */
function nextRunOf(schedule: Exclude<CronSchedule, { every: number }>, now: number): number {
  if ('daily' in schedule) return nextOccurrence(schedule.daily, now);
  if ('weekly' in schedule) return nextOccurrence(schedule.weekly, now);
  const { hourUTC, minuteUTC } = schedule.sixHourly;
  return Math.min(
    ...[0, 6, 12, 18].map((h) => nextOccurrence({ hourUTC: (hourUTC % 6) + h, minuteUTC }, now)),
  );
}

function fixedScheduleWords(
  schedule: Exclude<CronSchedule, { every: number }>,
  now: number,
  timeZone?: string,
): string {
  if ('sixHourly' in schedule) {
    const { times, zone } = sixHourlyClocks(schedule.sixHourly, now, timeZone);
    return `Every 6 hours from ${times[0] ?? ''} ${zone}`;
  }
  if ('daily' in schedule) return `Daily at ${fixedTimeWords(schedule.daily, now, timeZone)}`;
  const w = schedule.weekly;
  if (!isWeekday(w.dayOfWeek)) {
    return `Weekly at ${fixedTimeWords({ hourUTC: w.hourUTC, minuteUTC: w.minuteUTC }, now, timeZone)}`;
  }
  const l = fixedTimeClock(w, now, timeZone);
  return `${l.weekday}s at ${l.clock} ${l.zone}`;
}

/** Whether a schedule is a fixed time (daily or weekly), whose next run can be named. */
export const isFixedTime = (schedule: CronSchedule) => !('every' in schedule);

/**
 * A fixed-time cron's next run, said beside its schedule's words without repeating them: a daily or
 * weekly cron's clock is already in *Daily at 05:50 EDT*, so its next run is its day alone (*today*,
 * *tomorrow*, *15 Oct*); a six-hourly one's four clocks aren't, so its next is its clock (*09:05*,
 * *Tue 13 09:05*). `null` for an interval, and for a weekly cron whose registered weekday isn't one —
 * its next day would be made up.
 */
export function nextRunWords(
  schedule: CronSchedule,
  nextAt: number,
  now: number,
  timeZone?: string,
): string | null {
  if ('every' in schedule) return null;
  if ('sixHourly' in schedule) return shortWhen(nextAt, now, timeZone);
  if ('weekly' in schedule && !isWeekday(schedule.weekly.dayOfWeek)) return null;
  const days = dayNumber(nextAt, timeZone) - dayNumber(now, timeZone);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return dayMonth(nextAt, timeZone);
}
