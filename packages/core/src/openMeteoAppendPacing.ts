/**
 * **The weather archive's append, paced** (Ma40, Ma47): how fast the daily filter append may ask
 * Open-Meteo, and how a cold start — the first append of a season, prod's first init among them —
 * is spread over days so no day and no hour passes Open-Meteo's free limits.
 *
 * ## The numbers this exists for
 *
 * Open-Meteo's free plan allows **600 calls a minute, 5,000 an hour and 10,000 a day** (its terms
 * and pricing pages, read 2026-12-10), counted in *weighted* calls: a request for more than 10
 * variables or more than 14 days counts as more than one. The archive asks 12 variables (×1.2), so
 * a routine append (3 past days and today, 4 days) weighs 1.2 a cell and a cold start's 14 past days
 * and today (15 days, two units) weighs 2.4. Over the ~3,043 filter cells of the corpus that was
 * ~3,650 weighted a normal day and **~7,300 for a cold start, asked back to back in under an
 * hour** — over the 5,000 an hour, and over our own 7,000 a day (D158) before anything else ran.
 *
 * ## What is paced, and what is not given up
 *
 * - **The rate** ({@link APPEND_WEIGHTED_PER_HOUR}): each batch's next starts no sooner than its
 *   own weight at that rate after it started ({@link appendPauseMs}). Any window of time then sees
 *   at most the rate's share of it plus two batches' weight ({@link appendWindowBound}).
 * - **The cold cells** ({@link COLD_START_WEIGHTED_PER_RUN}): a cell holding nothing recent asks
 *   for a cold reach only while the run's cold budget lasts; the rest are not asked at all today and
 *   come first tomorrow.
 * - **Nothing is lost by waiting** ({@link coldReachDays}): a cold cell reaches back to the oldest
 *   day its tier holds, not a fixed fortnight from its own first fetch — so a cell asked on the
 *   third day of a cold start ends up holding the same days as one asked on the first. Both reach
 *   lengths cost the same two units, up to {@link MAX_COLD_PAST_DAYS}.
 *
 * Every weight here is in **real** weighted calls (`externalApiCalls.weightedCalls`' unit).
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * The most weighted Open-Meteo calls the filter append asks in an hour: 60 % of the free plan's
 * 5,000, so the bay append, the hazard refresh and people's drawer opens in the same hour still fit.
 * A routine append (~3,650) takes ~75 minutes at this rate, ending well before the 10:00 UTC gap
 * repair that reads what it wrote.
 */
export const APPEND_WEIGHTED_PER_HOUR = 3_000;

/**
 * The most a run of the filter append spends on **cold** requests (a cell with no recent row, asked
 * a cold reach at 2.4 each): ~1,250 cells a day. With the routine appends of the cells already
 * warm, a cold start's heaviest day is about 4,500 weighted — under D158's 7,000 with the day's
 * other ~1,000 on top, and far under the provider's 10,000.
 */
export const COLD_START_WEIGHTED_PER_RUN = 3_000;

/** Open-Meteo's billed days per request unit. */
export const OPEN_METEO_DAYS_PER_UNIT = 14;

/**
 * The longest reach a cold cell asks: 27 past days and today, 28 days — still two units, so a cell
 * reached late costs what one reached first does. Past it the reach is cut, never billed more.
 */
export const MAX_COLD_PAST_DAYS = 2 * OPEN_METEO_DAYS_PER_UNIT - 1;

/**
 * **The pause before an append's next batch**, in ms: the batch started at `startedAt` and asked
 * `weighted` calls; the next starts no sooner than `weighted ÷ ratePerHour` hours after it began.
 * A batch that took that long already goes on at once. Never negative; a bad input pauses nothing.
 */
export function appendPauseMs(
  startedAt: number,
  weighted: number,
  now: number,
  ratePerHour: number = APPEND_WEIGHTED_PER_HOUR,
): number {
  if (!Number.isFinite(startedAt) || !Number.isFinite(now)) return 0;
  if (!Number.isFinite(weighted) || weighted <= 0) return 0;
  if (!Number.isFinite(ratePerHour) || ratePerHour <= 0) return 0;
  const due = startedAt + (weighted / ratePerHour) * HOUR_MS;
  return Math.max(0, Math.ceil(due - now));
}

/**
 * The most weighted calls a paced append can ask inside any window of `windowMs`: the rate's share
 * of the window plus two of its heaviest batch — one that began before the window and runs into it,
 * and the last to start inside it. What the property test holds {@link appendPauseMs} to.
 */
export function appendWindowBound(
  windowMs: number,
  heaviestBatch: number,
  ratePerHour: number = APPEND_WEIGHTED_PER_HOUR,
): number {
  return (Math.max(0, windowMs) / HOUR_MS) * ratePerHour + 2 * Math.max(0, heaviestBatch);
}

/**
 * **How many past days a cold cell asks** (plus today): back to `oldestTierDayMs` — the oldest day
 * its tier holds within the last {@link MAX_COLD_PAST_DAYS}, or `null` when it holds none — so a
 * cell asked later in a cold start holds what one asked first does. Never less than `minPastDays`
 * (a season's first fortnight) and never more than {@link MAX_COLD_PAST_DAYS}. Day keys are UTC
 * midnights, as `weatherDays.dayMs` stores them.
 */
export function coldReachDays(
  todayDayMs: number,
  oldestTierDayMs: number | null,
  minPastDays: number,
): number {
  const floor = Math.max(1, Math.min(MAX_COLD_PAST_DAYS, Math.round(minPastDays)));
  if (oldestTierDayMs === null || !Number.isFinite(oldestTierDayMs)) return floor;
  if (!Number.isFinite(todayDayMs)) return floor;
  const back = Math.ceil((todayDayMs - oldestTierDayMs) / DAY_MS);
  return Math.max(floor, Math.min(MAX_COLD_PAST_DAYS, back));
}

/**
 * Whether a cold request of `weight` fits what is left of the run's cold budget after `spent`
 * (both real weighted calls). Exactly reaching the budget fits.
 */
export function coldFits(
  spent: number,
  weight: number,
  budget: number = COLD_START_WEIGHTED_PER_RUN,
): boolean {
  return spent + weight <= budget + 1e-9;
}

/**
 * **What a press of the filter append is expected to cost** (real weighted calls), for *Run now*'s
 * refusal (D158): every cell's routine request, plus — when cold cells may be asked — the most the
 * cold budget can add over that (a cold request weighs twice a routine one, so it adds half its
 * weight; a cold cell the budget leaves for tomorrow costs nothing today, less than routine). Not a
 * ceiling: a request that fails is asked once more (Ma35), and its retry is not in the figure.
 */
export function appendCostBound(
  cells: number,
  routineWeight: number,
  coldMayRun: boolean,
  coldBudget: number = COLD_START_WEIGHTED_PER_RUN,
): number {
  const n = Number.isFinite(cells) ? Math.max(0, cells) : 0;
  const w = Number.isFinite(routineWeight) ? Math.max(0, routineWeight) : 0;
  return n * w + (coldMayRun ? Math.min(n * w, Math.max(0, coldBudget) / 2) : 0);
}
