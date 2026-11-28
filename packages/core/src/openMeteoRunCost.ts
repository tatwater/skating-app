/**
 * **Whether a press would spend past the plan trigger** (D158, B01-8c-2): Machinery › Weather's *Run
 * now* refuses a run whose expected Open-Meteo cost, on top of today's meter, would pass
 * {@link OPEN_METEO_PAID_TRIGGER_PER_DAY} — a filter append in season is ~3,650 weighted calls a
 * press, a cold start ~7,300.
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

import { OPEN_METEO_PAID_TRIGGER_PER_DAY } from './openMeteoQuota';

/** A whole number with thousands separators (`4,210`): no `Intl`, the same on every runtime. */
export function formatCalls(n: number): string {
  const whole = Math.round(Math.max(0, Number.isFinite(n) ? n : 0));
  return String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * The refusal for a press at today's meter (`todayWeighted`), or `null` when it may run.
 * `expectedWeighted` is what the run is expected to cost; `null` means the job spends no Open-Meteo
 * calls this rule judges (the NWS alerts, or the gap repair, whose own budget never passes the
 * trigger), so it is never refused here. A cost that can't be estimated is passed as 0: such a press
 * is refused only once the meter itself is past the trigger.
 *
 * Refused when `todayWeighted + expectedWeighted` passes the trigger (strictly: reaching it exactly
 * is not passing it).
 */
export function meterRunRefusal(
  todayWeighted: number,
  expectedWeighted: number | null,
): string | null {
  if (expectedWeighted === null) return null;
  const today = Number.isFinite(todayWeighted) ? Math.max(0, todayWeighted) : 0;
  const cost = Number.isFinite(expectedWeighted) ? Math.max(0, expectedWeighted) : 0;
  if (!(today + cost > OPEN_METEO_PAID_TRIGGER_PER_DAY)) return null;
  const limit = formatCalls(OPEN_METEO_PAID_TRIGGER_PER_DAY);
  if (today > OPEN_METEO_PAID_TRIGGER_PER_DAY) {
    // A meter just past the trigger (7,000.4) reads past it (7,001), never as the trigger itself.
    const counted = formatCalls(Math.max(today, OPEN_METEO_PAID_TRIGGER_PER_DAY + 1));
    return `Open-Meteo has already counted ${counted} weighted calls today, past the ${limit} a day we try to stay under.`;
  }
  return `Open-Meteo has counted ${formatCalls(today)} weighted calls today, and this run would add about ${formatCalls(Math.max(1, cost))}. That would pass the ${limit} a day we try to stay under.`;
}
