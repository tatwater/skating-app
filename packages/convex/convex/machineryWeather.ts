/**
 * **Machinery › Weather's reads and writes** (D349, D350, B01-8c-2): the weather crons as board 6.5
 * draws them — each cron's last run and its open chain, the archive's season gate, the cell registry,
 * the NWS alerts, the still-failing work, and the Open-Meteo meter (moved here from
 * `/admin/ice-calibration`) — and the two writes in its floating bar, *Run now* and *Repair gaps now*.
 *
 * Reads are gated `machinery.read`, each taking the caller's `now` through `callerNow`; writes
 * `machinery.weather`, each one audit row (verb `run_cron`, target `cronJob`, its id the registry
 * name), refusals thrown as sentences (`ConvexError`; toasts on the web).
 *
 * **Times.** Every field named `…At` is a true UTC instant (epoch ms), formatted in the viewer's zone.
 * Every field named `utcDayMs` is the UTC midnight of a UTC (billing) day: drawn in `UTC`, never in
 * the viewer's zone. **No weather row's `startMs` reaches this module's views** (it is local-shifted:
 * `unix + offset`), and no Open-Meteo label either (they carry one fixed offset a fetch, no DST). A
 * run's counts `oldestOpenDay` and `oldestPartialDay` are a lake `dayMs` (UTC midnight of the lake's
 * local date): drawn from the date (formatted in `UTC`), never in the viewer's zone.
 *
 * ⚠ **PLACEHOLDER (X4's seams).** Every read answers empty and every write passes its gate, then
 * refuses; S6 builds them to the views below (*B01-8c — The design*, the reads and the writes). The
 * views are the contract: the web derives its types from `api`.
 */

import { type ChainLiveness, type ChainState, type CronCauseTally, callerNow } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { WEATHER_RUNNABLE, type WeatherPageJob, type WeatherRunnableJob } from './cronJobs';
import { requireCapability } from './lib/auth';
import type { FAILING_JOBS } from './lib/enums';
import { literals } from './lib/validators';
import type { CronJobView, CronRunView } from './machineryCrons';

// ── Bounds ─────────────────────────────────────────────────────────────────────────────────────

const MINUTE = 60_000;
/** How far the caller's clock may sit from the server's: one minute, the rounding it sends. */
const CLOCK_SLACK_MS = MINUTE;
/** The UTC days `meterHistory` reads before today. */
export const METER_HISTORY_DAYS = 30;
/** The days `meterHistory`'s peak is taken over (yesterday and the six before it). */
export const METER_PEAK_DAYS = 7;
/** The `weatherAlerts` rows `page` reads (`take`, as `listAll`). */
export const ALERTS_READ_MAX = 500;
/** The still-failing keys `page` reads per job, newest first (`by_job_last_failed`). */
export const FAILING_PER_JOB = 20;

/** The `jobFailures` jobs the page lists: the weather jobs' per-item failure memory. */
export const WEATHER_FAILING_JOBS = [
  'weatherGaps',
  'nwsAlerts',
  'hazardWeather',
  'weatherCells',
] as const satisfies readonly (typeof FAILING_JOBS)[number][];
export type WeatherFailingJob = (typeof WEATHER_FAILING_JOBS)[number];

/** The runnable crons the archive's season gate shuts (the appends and the gap repair). */
export const WEATHER_SEASON_GATED = [
  'append daily weather archive',
  'append daily bay weather archive',
  'repair weather archive gaps',
] as const satisfies readonly WeatherRunnableJob[];

/** *Repair gaps now* is the gap repair's *Run now*. */
export const REPAIR_GAPS_JOB = 'repair weather archive gaps' satisfies WeatherRunnableJob;

// ── The refusals (thrown by `runNow` and `repairGapsNow`; the page's disabled tooltips) ────────

/**
 * A press while the job's chain is live (an open chain whose `chainLiveness` isn't `stopped`, or an
 * announcing job's `runningSince` inside the action limit). **Thrown**, not answered: the web's toast
 * path is uniform, and no busy run row is written for a refused press (a busy row, *A run of this job
 * is already going*, is then only a race's: two presses inside one tick).
 */
export const RUN_NOW_BUSY = 'A run of this job is already going.';
/** A season-gated cron pressed while the archive's season isn't open. */
export const ARCHIVE_SEASON_SHUT = 'The archive starts when the watch opens the season.';
/** The registry walk has no *Run now* (fork 1 (a)): its row's tooltip. */
export const WALK_RUNS_ITSELF = 'It runs on Sundays and after each corpus load.';
/** The season watch has no *Run now* here: its row's tooltip. */
export const WATCH_RUNS_ITSELF = 'The season watch runs on its own each morning.';

/** PLACEHOLDER: what every write throws until S6 builds it. */
const NOT_BUILT = 'Running the weather crons from here isn’t ready yet.';

// ── The views ──────────────────────────────────────────────────────────────────────────────────

/**
 * A chained run's progress as the page reads it (D349): the stored `cronRuns.chain` with
 * `linesDropped` read as 0 when absent, so it is a `ChainState` core's `chainLiveness` takes. `open`
 * is the branches still running (0 = closed); `progressAt` the last step's end (a UTC instant).
 */
export type RunChainView = ChainState & { linesDropped: number };

/**
 * What a chained run adds to a cron run's row (the runs list, a cron's last run, its open run).
 * **S6 widens `machineryCrons.CronRunView` with exactly these fields** (so `runsPage` sends them too;
 * the file wins on where the type then lives), and with two rules for an open chain (`chain.open > 0`):
 *
 * - **`durationMs` is `null`**, never the stored 0 (an open chain's `finishedAt` is its `startedAt`);
 * - **`finishedAt` is not an end**: the web draws none while the chain is open.
 *
 * `chain` is `null` for a run that isn't chained: every row before 8c-1, a busy row (*A run of this
 * job is already going*), a cron tick beside a live chain (Ma49), and every non-chained job's run.
 * `causes` is the run's failures by cause (core's `mergeCauseTallies` order: at most one entry per
 * cause, a count, a redacted sample with its key and its UTC instant), `[]` when none.
 */
export type ChainedRunFields = { chain: RunChainView | null; causes: CronCauseTally[] };

/** One run of a weather cron: a runs-list row with its chain and causes. */
export type WeatherRunView = CronRunView & ChainedRunFields;

/**
 * A weather cron as its row and its detail read it. On 8b's `CronJobView` (the heartbeat's verdict
 * and its inputs, so the web re-reads both on its own clock), with:
 *
 * - **`lastRun`**: the heartbeat's `lastRunId` (the newest tick that worked or failed) as a whole
 *   run view — its counts, its causes, its chain. Since 8c-1's merge it may itself be the open run.
 * - **`openRun`**: the job's newest chained run still open (`chain.open > 0`), at any age — a
 *   `stopped` one stays until the next `openRun` closes it `killed` — or `null`.
 * - **`chainLiveness`**: core's `chainLiveness(openRun.chain, now)` at the read's `now` (`null` with
 *   no open run); the web re-reads it on its clock from `openRun.chain`. **The row's state must take
 *   it** (S6 widens core's `cronCardState` with the open run): the heartbeat's own verdict reads *ok*
 *   on a quiet open chain (its tick ended when the head returned), so a row read from `liveness`
 *   alone would say *ok* while a chain is quiet or stopped.
 * - **`runNowRefusal`**: the sentence `runNow` would throw for this cron at the read's `now` — the
 *   disabled button's tooltip — or `null` when it may run. The one rule for both: not in
 *   `WEATHER_RUNNABLE` (the registry walk: {@link WALK_RUNS_ITSELF}; the watch:
 *   {@link WATCH_RUNS_ITSELF}), the season shut ({@link ARCHIVE_SEASON_SHUT}), or busy
 *   ({@link RUN_NOW_BUSY}).
 */
export type WeatherCronView = Omit<CronJobView, 'job' | 'lastRun'> & {
  job: WeatherPageJob;
  lastRun: WeatherRunView | null;
  openRun: WeatherRunView | null;
  chainLiveness: ChainLiveness | null;
  runNowRefusal: string | null;
};

/**
 * The archive's season gate (`weatherArchive.isSweepSeasonOpen`'s answer): open while the season's
 * record has `opensOn` and no `closesOn`. `opensOn` and `closesOn` are lake dates (`YYYY-MM-DD`),
 * drawn as dates, never as instants.
 */
export type WeatherGate = {
  open: boolean;
  season: string;
  opensOn: string | null;
  closesOn: string | null;
};

/**
 * A tier of the cell registry (`weatherCellSyncs`): its cells after the last complete walk's prune
 * (`cellCount`, `null` until a walk stamps it), and when that walk completed (a UTC instant).
 */
export type RegistryTierView = { cells: number | null; completedAt: number | null };

/**
 * The NWS alerts (the `weatherAlerts` rows, at most {@link ALERTS_READ_MAX}): distinct active
 * alerts, the state codes they were fetched for, and the newest `fetchedAt` (a UTC instant).
 */
export type AlertsView = { active: number; states: string[]; newestFetchedAt: number | null };

/** One still-failing key of a weather job (`jobFailures`): keys and error classes only, no content. */
export type FailingWorkView = {
  job: WeatherFailingJob;
  key: string;
  errorClass: string;
  attempts: number;
  firstFailedAt: number;
  lastFailedAt: number;
};

/**
 * *About N more from the crons due today*: the weighted calls (real, not ×10) of the last run of
 * each runnable weather cron still due before the UTC day ends that has run before, summed; `jobs`
 * the crons counted. `null` when none is due or none has a run with `weighted` (the line is not
 * drawn). An estimate from what each cron last cost, never a forecast of the app's own share.
 */
export type DueTodayView = { weighted: number; jobs: WeatherPageJob[] };

/** `page`'s answer. `crons` are `WEATHER_PAGE_JOBS`, in registry order; the web orders them. */
export type WeatherPageView = {
  crons: WeatherCronView[];
  gate: WeatherGate;
  registry: { filter: RegistryTierView; browse: RegistryTierView };
  alerts: AlertsView;
  failing: FailingWorkView[];
  dueToday: DueTodayView | null;
};

/**
 * Today's Open-Meteo row (`externalApiCalls`, one document by `by_provider_day`, `eq`, `eq`): the
 * UTC day, its requests and its weighted calls (real, as stored: the unit `OPEN_METEO_FREE_PER_DAY`
 * and `OPEN_METEO_PAID_TRIGGER_PER_DAY` count). 0 and 0 before the day's first request.
 */
export type MeterTodayView = { utcDayMs: number; calls: number; weighted: number };

/**
 * The {@link METER_HISTORY_DAYS} UTC days before today, oldest first (`gte`/`lt` today: rows that no
 * longer change, so this read doesn't rerun while today's row is patched), with `yesterday`'s
 * weighted calls and the peak over {@link METER_PEAK_DAYS} (yesterday and the six before it); each
 * `null` with no row in its span. A day with no row is absent from `days`, never a 0.
 */
export type MeterHistoryView = {
  yesterday: number | null;
  peak7: number | null;
  days: { utcDayMs: number; weighted: number }[];
};

/** A write's receipt: its audit row. The run itself says who pressed it. */
export type WeatherReceipt = { actionId: Id<'moderationActions'> };

// ── The reads ──────────────────────────────────────────────────────────────────────────────────

/** The page: the seven crons, the gate, the registry, the alerts, the failing work, the outlook. */
export const page = query({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<WeatherPageView> => {
    await requireCapability(ctx, 'machinery.read');
    callerNow(args.now, Date.now(), CLOCK_SLACK_MS);
    // PLACEHOLDER: S6 reads the seven crons, the gate, the registry, the alerts and the failures.
    return {
      crons: [],
      gate: { open: false, season: '', opensOn: null, closesOn: null },
      registry: {
        filter: { cells: null, completedAt: null },
        browse: { cells: null, completedAt: null },
      },
      alerts: { active: 0, states: [], newestFetchedAt: null },
      failing: [],
      dueToday: null,
    };
  },
});

/** Today's Open-Meteo meter: exactly one document, the read that reruns at the provider's pace. */
export const meterToday = query({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<MeterTodayView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), CLOCK_SLACK_MS);
    // PLACEHOLDER: S6 reads today's `externalApiCalls` row.
    return { utcDayMs: Math.floor(now / 86_400_000) * 86_400_000, calls: 0, weighted: 0 };
  },
});

/** The meter's history: the 30 UTC days before today, today left out. */
export const meterHistory = query({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<MeterHistoryView> => {
    await requireCapability(ctx, 'machinery.read');
    callerNow(args.now, Date.now(), CLOCK_SLACK_MS);
    // PLACEHOLDER: S6 reads the rows before today.
    return { yesterday: null, peak7: null, days: [] };
  },
});

// ── The writes ─────────────────────────────────────────────────────────────────────────────────

/**
 * *Run now*: one of `WEATHER_RUNNABLE` (the validator takes no other: the registry walk and the
 * season watch have none here) through its dispatcher, `cronRuns.tickAction` with `trigger: 'manual'`
 * and the presser. One audit row (`run_cron` on `cronJob`, its id the job). Refused, thrown: a
 * season-gated cron while the season is shut ({@link ARCHIVE_SEASON_SHUT}); a run of the job still
 * going ({@link RUN_NOW_BUSY}). No inverse.
 */
export const runNow = mutation({
  args: { job: literals(WEATHER_RUNNABLE) },
  handler: async (ctx, _args): Promise<WeatherReceipt> => {
    await requireCapability(ctx, 'machinery.weather');
    // PLACEHOLDER: S6 checks the gate and the chain, audits, and schedules the dispatcher.
    throw new ConvexError(NOT_BUILT);
  },
});

/** *Repair gaps now*: `runNow` for the gap repair ({@link REPAIR_GAPS_JOB}), its refusals the same. */
export const repairGapsNow = mutation({
  args: {},
  handler: async (ctx): Promise<WeatherReceipt> => {
    await requireCapability(ctx, 'machinery.weather');
    // PLACEHOLDER: S6 runs `runNow`'s path for the gap repair.
    throw new ConvexError(NOT_BUILT);
  },
});
