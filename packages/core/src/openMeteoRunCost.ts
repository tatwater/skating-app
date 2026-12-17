/**
 * **Whether a press would spend past the line runs by hand stop at** (D158, B01-8c-2, B07-2):
 * Machinery › Weather's *Run now* refuses a run whose expected Open-Meteo cost, on top of today's
 * meter, would pass {@link OPEN_METEO_REPAIR_LINE} (the plan trigger,
 * {@link OPEN_METEO_PAID_TRIGGER_PER_DAY}, less the room left for people's own weather) — a filter append in season is ~3,650 weighted calls a
 * press, and one while a cold start may be under way is costed at up to ~5,150
 * (`appendCostBound`: the cold budget spreads a cold start's ~7,300 over three days, Ma40).
 *
 * One rule, read in two places: the server's `machineryWeather.runNow`, which enforces it on the
 * press against the meter it reads then, and the page, which draws the button disabled with the same
 * sentence as its tooltip. The page reads today's meter apart from the rest of the page (that one row
 * is patched by every Open-Meteo request, about two a second during an append), so it combines the
 * two here rather than the server folding the meter into the page's own read.
 *
 * Every number is in **weighted** calls (real, not the run counts' ×10), the unit
 * `externalApiCalls.weightedCalls` stores and Open-Meteo counts.
 */

import { CRON_EARLY_TICK_SLACK_MS, type CronSchedule, cronNextDueAt } from './cronLiveness';
import { OPEN_METEO_PAID_TRIGGER_PER_DAY } from './openMeteoQuota';
import { OPEN_METEO_REPAIR_HEADROOM, OPEN_METEO_REPAIR_LINE } from './rateLimits';

/** A whole number with thousands separators (`4,210`): no `Intl`, the same on every runtime. */
export function formatCalls(n: number): string {
  const whole = Math.round(Math.max(0, Number.isFinite(n) ? n : 0));
  return String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * The refusal for a press at today's meter (`todayWeighted`), or `null` when it may run.
 * `expectedWeighted` is what the run is expected to cost; `null` means the job spends no Open-Meteo
 * calls this rule judges (the NWS alerts), so it is never refused here. A cost that can't be
 * estimated is passed as 0 — and so is the gap repair's, whose own budget stops at the same line:
 * such a press is refused only once the meter itself is past it.
 *
 * Refused when `todayWeighted + expectedWeighted` passes {@link OPEN_METEO_REPAIR_LINE} (strictly:
 * reaching it exactly is not passing it). A run by hand stops where the cron's repair does (B07-2):
 * the last `OPEN_METEO_REPAIR_HEADROOM` of the day's trigger is the room people's own weather is
 * read from, refused at the trigger itself. The crons' own appends are not judged here.
 */
export function meterRunRefusal(
  todayWeighted: number,
  expectedWeighted: number | null,
): string | null {
  if (expectedWeighted === null) return null;
  const today = Number.isFinite(todayWeighted) ? Math.max(0, todayWeighted) : 0;
  const cost = Number.isFinite(expectedWeighted) ? Math.max(0, expectedWeighted) : 0;
  if (!(today + cost > OPEN_METEO_REPAIR_LINE)) return null;
  const why = `Runs by hand stop at ${formatCalls(OPEN_METEO_REPAIR_LINE)} of the ${formatCalls(OPEN_METEO_PAID_TRIGGER_PER_DAY)} a day we try to stay under, so the last ${formatCalls(OPEN_METEO_REPAIR_HEADROOM)} is left for people looking up weather.`;
  if (today > OPEN_METEO_REPAIR_LINE) {
    // A meter just past the line (6,000.4) reads past it (6,001), never as the line itself.
    const counted = formatCalls(Math.max(today, OPEN_METEO_REPAIR_LINE + 1));
    return `Open-Meteo has already counted ${counted} weighted calls today. ${why}`;
  }
  return `Open-Meteo has counted ${formatCalls(today)} weighted calls today, and this run would add about ${formatCalls(Math.max(1, cost))}. ${why}`;
}

/**
 * **How close to a job's fixed time a press is refused** (B01-8c-2, Ma51): *Run now* (and *Repair
 * gaps now*, the gap repair's) is refused while the job's next fixed UTC time is this near, or
 * nearer — a press then opens a run the cron's own tick runs again beside it minutes later (a filter
 * append pressed at 06:50 UTC is asked again at 07:00, ~3,650 weighted calls more). An interval job
 * is never refused here: its phase is set at deploy, so its next tick can't be read (ruling 17).
 */
export const RUN_NOW_BEFORE_FIXED_MS = 30 * 60_000;

/**
 * The sentence of a press refused for its fixed time ({@link runNowDueSoonRefusal}). Worded without
 * a clock time, as every refusal the server sends is a whole sentence the page draws as it is: the
 * server never formats a zone, and the row beside the button already says when the job runs next.
 */
export const RUN_NOW_DUE_SOON =
  'It runs on its own within half an hour, so a press now would run it twice.';

/**
 * The refusal for a press of a job on `schedule` at `now`, or `null`: refused when the job's next
 * fixed time is at most {@link RUN_NOW_BEFORE_FIXED_MS} after `now` (exactly half an hour before is
 * refused; a minute more is not). The next fixed time is the first one strictly after `now` —
 * `cronNextDueAt` is asked at `now` less its early-tick slack, so the last minute before the time
 * stays refused, and once the time has come the next one is tomorrow's (the tick then running is the
 * busy refusal's, not this one's). `null` for an interval.
 */
export function runNowDueSoonRefusal(schedule: CronSchedule, now: number): string | null {
  if (!Number.isFinite(now)) return null;
  const next = cronNextDueAt(schedule, now - CRON_EARLY_TICK_SLACK_MS);
  if (next === null) return null;
  return next - now <= RUN_NOW_BEFORE_FIXED_MS ? RUN_NOW_DUE_SOON : null;
}
