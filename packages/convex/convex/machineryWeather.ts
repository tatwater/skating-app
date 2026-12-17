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
 * **What each read touches, and how often it reruns** (the free plan, ruling 23). `page` reads each
 * cron's heartbeat and last run, a chained cron's newest runs (3, at most 24, as `cronRuns.openRun`
 * reads them), the season's record, the two registry rows, two `weatherDays` probes (the appends'
 * cold start), the alerts (at most 500) and the failing keys (at most 20 a job); it reruns when the
 * open run is patched (once a batch) and at the caller's read clock (ten minutes). **It never reads the meter**: today's
 * row is patched by every Open-Meteo request (about two a second during an append), so only
 * `meterToday`'s one document depends on it, and the meter half of *Run now*'s refusal is combined on
 * the page from the two (core's `meterRunRefusal`, the rule `runNow` enforces). `meterHistory` reads
 * only days that no longer change; pass it the UTC day (`now` within a day of the server's is
 * floored to its UTC day), so its subscription holds all day.
 *
 * The views are the contract: the web derives its types from `api`.
 */

import {
  appendCostBound,
  archiveSeasonAt,
  type ChainLiveness,
  type CronCauseTally,
  type CronLiveness,
  callerNow,
  chainFailStreakOf,
  chainLiveness,
  cronLiveness,
  cronNextDueAt,
  cronOpenRunAt,
  type HealthVerdict,
  KNOWN_STATE_CODES,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
  meterRunRefusal,
  redactSample,
  runNowDueSoonRefusal,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { type MutationCtx, mutation, type QueryCtx, query } from './_generated/server';
import {
  type CronActionJob,
  cronJob,
  cronScheduleOf,
  WEATHER_PAGE_JOBS,
  WEATHER_RUNNABLE,
  type WeatherPageJob,
  type WeatherRunnableJob,
} from './cronJobs';
import { OPEN_RUN_LOOKBACK, OPEN_RUN_SCAN } from './cronRuns';
import { seasonRowFor } from './imageryLive';
import { apiCallDayMs, openMeteoCallWeight } from './lib/apiMeter';
import { composed, writeAudit } from './lib/audit';
import { requireCapability, requireHeld } from './lib/auth';
import { type CronWork, cronHealth, cronWorkOf, workOf, worstHealth } from './lib/cronJobState';
import type { FAILING_JOBS } from './lib/enums';
import { NOT_RUN_HERE, refuseUnlessHere } from './lib/sharedJobs';
import { literals } from './lib/validators';
import {
  type CronJobView,
  type CronRunView,
  cronHeartbeatFactsOf,
  cronLivenessInput,
  cronRunViewOf,
  heartbeatOf,
  type RunChainView,
} from './machineryCrons';
import { HOURLY_VARS, MAX_PAST_DAYS, OPEN_METEO_PROVIDER } from './weather';
import { APPEND_PAST_DAYS, SEASON_OPEN_PAST_DAYS } from './weatherArchive';

// ── Bounds ─────────────────────────────────────────────────────────────────────────────────────

const DAY = 86_400_000;
/**
 * How far the caller's clock may sit from the server's: Machinery's read clock (ten minutes, the
 * floor the page sends: core's `machineryReadClock`) and a minute's skew.
 */
const CLOCK_SLACK_MS = MACHINERY_READ_SLACK_MS;
/**
 * The meter's reads take a day of slack: the page sends them the UTC day it is on (a value that holds
 * all day, so the subscription does too), and each read floors what it is given to its UTC day.
 */
const METER_CLOCK_SLACK_MS = DAY;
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

/**
 * The page's crons whose run continues past its tick (D349): each opens its run before its first
 * batch, so its open run is read as `cronRuns.openRun` reads it.
 */
export const WEATHER_CHAINED = [
  'reconcile weather cell registry',
  'append daily weather archive',
  'append daily bay weather archive',
  'repair weather archive gaps',
] as const satisfies readonly WeatherPageJob[];

/**
 * The runnable crons whose *Run now* is held to the plan trigger (core's `meterRunRefusal`): the
 * Open-Meteo spenders. Not the NWS alerts (no Open-Meteo call), nor the gap repair, whose partial-day
 * refetches are budgeted under 7,000 on the day's meter by the job itself (its hole refetches are
 * not, as before: a hole is never left for a budget).
 */
export const WEATHER_METERED = [
  'refresh hazard weather',
  'append daily weather archive',
  'append daily bay weather archive',
] as const satisfies readonly WeatherRunnableJob[];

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
/**
 * A fixed-time cron pressed within half an hour of its next run (Ma51): core's
 * `runNowDueSoonRefusal`, its sentence core's `RUN_NOW_DUE_SOON`.
 */
export { RUN_NOW_DUE_SOON } from '@skating/core';

// ── The views ──────────────────────────────────────────────────────────────────────────────────

/** A chained run's progress as the page reads it (moved to `machineryCrons`, where the run view is). */
export type { RunChainView };

/**
 * What a chained run adds to a cron run's row (the runs list, a cron's last run, its open run):
 * `machineryCrons.CronRunView` carries exactly these fields (so `runsPage` sends them too), with two
 * rules for an open chain (`chain.open > 0`):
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
export type WeatherRunView = CronRunView;

/**
 * A weather cron as its row and its detail read it. On 8b's `CronJobView` (the heartbeat's verdict
 * and its inputs, so the web re-reads both on its own clock), with:
 *
 * - **`lastRun`**: the heartbeat's `lastRunId` (the newest tick that worked or failed) as a whole
 *   run view — its counts, its causes, its chain. Since 8c-1's merge it may itself be the open run.
 *   For a chained cron, a newer chained run no tick started (the registry walk a corpus load
 *   scheduled, which moves no heartbeat) is its last run instead.
 * - **`openRun`**: the job's newest chained run still open (`chain.open > 0`), at any age — a
 *   `stopped` one stays until the next `openRun` or the daily sweep
 *   (`cronRuns.closeStoppedChains`) closes it `killed`, and core's rule reads it as a run cut off
 *   meanwhile (`settledRunsOf`, Ma93) — or `null`.
 * - **`chainLiveness`**: core's `chainLiveness(openRun.chain, now)` at the read's `now` (`null` with
 *   no open run); the web re-reads it on its clock from `openRun.chain`. **The row's state must take
 *   it** (core's `healthState` reads the open run): the heartbeat's own verdict reads *ok*
 *   on a quiet open chain (its tick ended when the head returned), so a row read from `liveness`
 *   alone would say *ok* while a chain is quiet or stopped.
 * - **`runNowRefusal`**: the sentence `runNow` would throw for this cron at the read's `now` before
 *   it reads the meter — the disabled button's tooltip — or `null`. In order: not in
 *   `WEATHER_RUNNABLE` (the registry walk: {@link WALK_RUNS_ITSELF}; the watch:
 *   {@link WATCH_RUNS_ITSELF}), the season shut ({@link ARCHIVE_SEASON_SHUT}), busy
 *   ({@link RUN_NOW_BUSY}), a fixed time within half an hour (core's `runNowDueSoonRefusal`, Ma51).
 *   Read at the page's ten-minute clock, so this tooltip may lag the press by up to ten minutes; the
 *   press itself is judged at the server's own `Date.now()`, exactly.
 * - **`expectedWeighted`**: what a press is expected to cost in weighted Open-Meteo calls (real, not
 *   ×10), the input of the meter's refusal: **the tooltip is `runNowRefusal ??
 *   meterRunRefusal(meterToday.weighted, expectedWeighted)`** (core), exactly what `runNow` throws
 *   against the meter it reads on the press — held to the repair line, 6,000 (B07-2). `null`: the
 *   cron spends nothing that rule judges (NWS alerts, the two with no *Run now*), or it is already
 *   refused. The gap repair's is 0: its own budget stops at the same line, so its press is refused
 *   only once the meter is past it. An append's is
 *   its registry's cells (the filter tier's `cellCount`, else its last run's `cells`) at one
 *   request's weight for the days it will ask (three, or fourteen on a cold start, plus today); else
 *   its last run's weighted calls; else 0 (refused only once the meter itself is past 6,000).
 */
export type WeatherCronView = Omit<CronJobView, 'job' | 'lastRun'> & {
  job: WeatherPageJob;
  lastRun: WeatherRunView | null;
  openRun: WeatherRunView | null;
  chainLiveness: ChainLiveness | null;
  runNowRefusal: string | null;
  expectedWeighted: number | null;
  /**
   * The failing and parked work the cron owns (`lib/cronJobState`'s `cronWorkOf`, each count to
   * `HEALTH_WORK_CAP`, `capped` past it): what the rule reads, counted as the lane's `health` and
   * Health's `summary` count it. The page's `failing` list (the newest keys, mixed) is for drawing.
   * Optional so a fixture or an older answer without it falls back to counting that list.
   */
  work?: CronWork;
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
 * The NWS alerts: distinct active alerts and the states that have any stored (the `weatherAlerts`
 * rows, at most {@link ALERTS_READ_MAX}), the newest row's `fetchedAt` (a UTC instant), and — from
 * the NWS cron's own record, since a state that answers with no alerts stores no row — when the
 * states were last asked and how many answered:
 *
 * - **`checkedAt`**: the cron's last tick when it ran through (`ok` or `worked`), else the newest
 *   row's `fetchedAt` (a tick that threw asked nothing we can count); `null` when neither exists.
 * - **`statesAnswered`** of **`statesAsked`** (every state the job polls): a quiet tick (`ok`) had
 *   every state answer (a failure makes the tick `worked`); a `worked` tick's run counts them
 *   (`states`, the states refreshed); `null` when it can't be told (no tick, or one that threw).
 */
export type AlertsView = {
  active: number;
  states: string[];
  newestFetchedAt: number | null;
  checkedAt: number | null;
  statesAnswered: number | null;
  statesAsked: number;
};

/** One still-failing key of a weather job (`jobFailures`): keys and error classes only, no content. */
export type FailingWorkView = {
  job: WeatherFailingJob;
  key: string;
  errorClass: string;
  attempts: number;
  firstFailedAt: number;
  lastFailedAt: number;
  /** Its tries are spent (`parkedAt` set): only the daily retry or a person moves it (D356: red). */
  parked: boolean;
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
 * UTC day, its requests and its weighted calls (real, as stored: the unit the server's spending
 * guard `OPEN_METEO_PAID_TRIGGER_PER_DAY` and a typed Open-Meteo limit count in). 0 and 0 before the
 * day's first request.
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

/**
 * Machinery's *Weather* lane tail (`machineryRuns.lanes`): the seven crons as the sidebar re-reads
 * them on its own clock by core's one state rule (`crons`, with `seasonOpen`: a quiet lane reads the
 * season shut), and the rule's worst over them at the read's `now` with the work they own (`health`),
 * which the crons alone don't carry.
 */
export type WeatherLaneTail = {
  seasonOpen: boolean;
  crons: WeatherLaneCron[];
  /**
   * The worst of the seven by core's one state rule (`healthState`, D356) at the read's `now`, each
   * with its open run and the failing work it owns (`lib/cronJobState`'s `cronWorkOf`).
   */
  health: HealthVerdict | null;
};

/** A cron as the lane re-reads it: its card's view, and its open run's chain (core's `cronOpenRunAt`). */
export type WeatherLaneCron = CronJobView & {
  openRun: { id: Id<'cronRuns'>; startedAt: number; chain: RunChainView } | null;
};

// ── What one cron's rows say ───────────────────────────────────────────────────────────────────

type Run = Doc<'cronRuns'>;

/** A cron's name as a title: its registered name, capitalized (as `machineryCrons`). */
const titleOf = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/** The weighted calls a run counted (×10 as stored), as real calls; `null` if it counted none. */
function weightedOf(run: Run | null): number | null {
  const w = run?.counts?.weighted;
  return typeof w === 'number' && Number.isFinite(w) ? w / 10 : null;
}

/**
 * A chained cron's newest runs as `cronRuns.openRun` reads them — its newest
 * {@link OPEN_RUN_LOOKBACK} chained runs among its newest {@link OPEN_RUN_SCAN} — so the page's
 * *busy* and the dispatcher's can't disagree. Three rows first (the usual case: every recent run a
 * chain), the whole scan only when a row among them isn't one.
 */
async function newestRunsOf(ctx: QueryCtx, job: string): Promise<Run[]> {
  const q = () =>
    ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (r) => r.eq('job', job))
      .order('desc');
  const first = await q().take(OPEN_RUN_LOOKBACK);
  if (first.length < OPEN_RUN_LOOKBACK || first.every((r) => r.chain !== undefined)) return first;
  return await q().take(OPEN_RUN_SCAN);
}

/** What the page, the lane and the writes read of one cron, once. */
interface CronFacts {
  job: WeatherPageJob;
  entry: CronActionJob;
  view: CronJobView;
  lastRun: Run | null;
  /** The newest chained run still open, at any age (`null`: none, or not a chained job). */
  openRun: Run | null;
  /** An open chain among the newest that hasn't stopped: `openRun`'s own `busy`. */
  chainBusy: boolean;
  /** The newest closed run that counted weighted calls (the outlook's and the cost's last run). */
  costed: Run | null;
}

async function cronFactsOf(ctx: QueryCtx, job: WeatherPageJob, now: number): Promise<CronFacts> {
  const entry = cronJob(job);
  if (entry === null || entry.kind !== 'action') {
    // Pinned by a test: every page job is an action in the registry.
    throw new Error(`machineryWeather: ${job} is not an action cron in the registry`);
  }
  const hb = await heartbeatOf(ctx, job);
  const schedule = cronScheduleOf(entry.schedule);
  const inputs = await cronLivenessInput(ctx, entry, hb);
  let lastRun = hb?.lastRunId === undefined ? null : await ctx.db.get(hb.lastRunId);
  let openRun: Run | null = null;
  let chainBusy = false;
  let costed: Run | null = null;
  let chainFailStreak: number | undefined;
  let chainNewestAt: number | null | undefined;
  if ((WEATHER_CHAINED as readonly string[]).includes(job)) {
    let chains = 0;
    let newestChain: Run | null = null;
    const seen: Run[] = [];
    for (const run of await newestRunsOf(ctx, job)) {
      const open = run.chain !== undefined && run.chain.open > 0;
      if (costed === null && !open && weightedOf(run) !== null) costed = run;
      if (run.chain === undefined) continue;
      newestChain ??= run;
      if (++chains > OPEN_RUN_LOOKBACK) break;
      seen.push(run);
      if (!open || run.chain === undefined) continue;
      openRun ??= run;
      if (chainLiveness(run.chain, now) !== 'stopped') chainBusy = true;
    }
    // A chained run no tick started (the registry walk a corpus load scheduled) moves no heartbeat,
    // so the heartbeat's run is older than it: the newer of the two is the cron's last run — its
    // counts, its causes, and its outcome once it closes (a ticked head's run is the heartbeat's).
    if (newestChain !== null && (lastRun === null || newestChain.startedAt > lastRun.startedAt)) {
      lastRun = newestChain;
    }
    chainFailStreak = chainFailStreakOf(seen);
    chainNewestAt = newestChain?.startedAt ?? null;
  } else if (weightedOf(lastRun) !== null) {
    costed = lastRun;
  }
  const view: CronJobView = {
    job,
    title: titleOf(job),
    pipeline: entry.pipeline,
    record: entry.record,
    schedule,
    liveness: cronLiveness(inputs, schedule, now),
    inputs,
    facts: {
      ...cronHeartbeatFactsOf(hb),
      ...(chainFailStreak !== undefined && { chainFailStreak }),
      ...(chainNewestAt !== undefined && { chainNewestAt }),
    },
    lastRun:
      lastRun === null
        ? null
        : {
            id: lastRun._id,
            startedAt: lastRun.startedAt,
            outcome: lastRun.outcome,
            counts: lastRun.counts ?? null,
            detail: lastRun.detail ?? null,
          },
  };
  return { job, entry, view, lastRun, openRun, chainBusy, costed };
}

/** A press would find a run going: a live open chain, or an announcing tick inside the limit. */
function isBusy(f: CronFacts): boolean {
  return f.chainBusy || (f.entry.announces && f.view.liveness.state === 'running');
}

/** The archive's season gate, as `weatherArchive.isSweepSeasonOpen` answers it. */
async function gateOf(ctx: QueryCtx, now: number): Promise<WeatherGate> {
  const season = archiveSeasonAt(now);
  const row = await seasonRowFor(ctx, season);
  return {
    open: row?.opensOn !== undefined && row.closesOn === undefined,
    season,
    opensOn: row?.opensOn ?? null,
    closesOn: row?.closesOn ?? null,
  };
}

/** A tier's registry row (`weatherCellSyncs`), one point read. */
async function registryOf(ctx: QueryCtx, tier: 'filter' | 'browse'): Promise<RegistryTierView> {
  const row = await ctx.db
    .query('weatherCellSyncs')
    .withIndex('by_tier', (q) => q.eq('tier', tier))
    .unique();
  return { cells: row?.cellCount ?? null, completedAt: row?.completedAt ?? null };
}

/**
 * Whether an append of `tier` would start cold (no row for yesterday), as the appends' heads decide
 * it (`weatherArchive.tierHasDay`, one `.first()`): for the browse tier, fourteen past days, not
 * three; for the filter tier, its cells are asked cold under the day's cold budget (Ma40).
 */
async function startsCold(ctx: QueryCtx, tier: 'filter' | 'browse', now: number): Promise<boolean> {
  const yesterday = apiCallDayMs(now) - DAY;
  const row = await ctx.db
    .query('weatherDays')
    .withIndex('by_tier_day', (q) => q.eq('tier', tier).eq('dayMs', yesterday))
    .first();
  return row === null;
}

/** One archive request's weight for `pastDays` (plus today): what `fetchLocalHourly` meters. */
export function archiveRequestWeight(pastDays: number): number {
  return openMeteoCallWeight(
    HOURLY_VARS.length,
    Math.min(MAX_PAST_DAYS, Math.max(1, pastDays)) + 1,
  );
}

/**
 * What a press of `f` is expected to cost (real weighted calls), or `null` for a cron the meter's
 * refusal never judges (not {@link WEATHER_METERED}, and not the gap repair, whose is 0). See
 * `WeatherCronView.expectedWeighted`.
 */
async function expectedCostOf(
  ctx: QueryCtx,
  f: CronFacts,
  filterCells: number | null,
  now: number,
): Promise<number | null> {
  // The gap repair budgets its own spend to the same line, so its press is judged at a cost of 0:
  // refused once today's meter is already past the line runs by hand stop at (B07-2).
  if (f.job === REPAIR_GAPS_JOB) return 0;
  if (!(WEATHER_METERED as readonly string[]).includes(f.job)) return null;
  const last = weightedOf(f.costed);
  if (f.job === 'refresh hazard weather') return last ?? 0;
  const tier = f.job === 'append daily weather archive' ? 'filter' : 'browse';
  const lastCells = f.costed?.counts?.cells;
  const cells =
    (tier === 'filter' ? filterCells : null) ??
    (typeof lastCells === 'number' && Number.isFinite(lastCells) ? lastCells : null);
  if (cells === null) return last ?? 0;
  const cold = await startsCold(ctx, tier, now);
  if (tier === 'filter') {
    // Each cell's routine request, and what the cold budget can add while cells may be asked cold:
    // the tier starts cold, its last run left new cells for the next, or the registry has grown
    // past the cells that run saw (a walk's new cells are cold too) (Ma40).
    const deferred = f.costed?.counts?.coldDeferred;
    const waiting = typeof deferred === 'number' && deferred > 0 ? deferred : 0;
    const grew =
      filterCells !== null &&
      typeof lastCells === 'number' &&
      Number.isFinite(lastCells) &&
      filterCells > lastCells + waiting;
    const coldMayRun = cold || waiting > 0 || grew;
    return appendCostBound(cells, archiveRequestWeight(APPEND_PAST_DAYS), coldMayRun);
  }
  return cells * archiveRequestWeight(cold ? SEASON_OPEN_PAST_DAYS : APPEND_PAST_DAYS);
}

/**
 * The refusal a press of `f` at `now` meets before the meter is read, or `null` (see
 * `runNowRefusal`).
 */
function refusalOf(f: CronFacts, gate: WeatherGate, now: number): string | null {
  // Not run on this deployment (B07 §2.3): the press `runNow` refuses first, so the tooltip says so.
  if (f.view.liveness.state === 'notRunHere') return NOT_RUN_HERE;
  if (f.job === 'reconcile weather cell registry') return WALK_RUNS_ITSELF;
  if (!(WEATHER_RUNNABLE as readonly string[]).includes(f.job)) return WATCH_RUNS_ITSELF;
  if ((WEATHER_SEASON_GATED as readonly string[]).includes(f.job) && !gate.open) {
    return ARCHIVE_SEASON_SHUT;
  }
  if (isBusy(f)) return RUN_NOW_BUSY;
  return runNowDueSoonRefusal(f.view.schedule, now);
}

/** Today's Open-Meteo row: one document (`by_provider_day`, `eq`, `eq`). */
async function meterRowOf(ctx: QueryCtx, utcDayMs: number) {
  return await ctx.db
    .query('externalApiCalls')
    .withIndex('by_provider_day', (q) =>
      q.eq('provider', OPEN_METEO_PROVIDER).eq('dayMs', utcDayMs),
    )
    .first();
}

/**
 * The alerts' fold ({@link AlertsView}): distinct alerts not yet ended at `now`, the states with any
 * stored, the newest fetch; and from the NWS cron's heartbeat and last run (`nws`), when the states
 * were last asked and how many answered.
 */
export function alertsViewOf(
  rows: readonly Doc<'weatherAlerts'>[],
  now: number,
  nws?: { inputs: CronJobView['inputs']; lastRun: Pick<Run, 'counts'> | null },
): AlertsView {
  const active = new Set<string>();
  const states = new Set<string>();
  let newest: number | null = null;
  for (const r of rows) {
    states.add(r.state);
    if (r.endsMs === undefined || r.endsMs > now) active.add(r.alertId);
    if (newest === null || r.fetchedAt > newest) newest = r.fetchedAt;
  }
  const statesAsked = KNOWN_STATE_CODES.length;
  const outcome = nws?.inputs.lastOutcome;
  const refreshed = nws?.lastRun?.counts?.states;
  // A tick that asked every state ran through: one that worked, or one that failed because no state
  // answered (core's `weatherRunFailed`; its run counted `states`, 0) — not one that threw first.
  const ranThrough =
    (outcome === 'ok' ||
      outcome === 'worked' ||
      (outcome === 'failed' && typeof refreshed === 'number')) &&
    nws?.inputs.lastTickAt !== undefined;
  const statesAnswered = !ranThrough
    ? null
    : outcome === 'ok'
      ? statesAsked
      : typeof refreshed === 'number' && Number.isFinite(refreshed)
        ? Math.min(statesAsked, Math.max(0, refreshed))
        : null;
  return {
    active: active.size,
    states: [...states].sort(),
    newestFetchedAt: newest,
    checkedAt: ranThrough ? (nws?.inputs.lastTickAt ?? null) : newest,
    statesAnswered,
    statesAsked,
  };
}

/**
 * *About N more from the crons due today* ({@link DueTodayView}): each runnable cron with a fixed
 * time still ahead before the UTC day ends (an interval's phase can't be read, ruling 17), its season
 * open if it is gated, and a last run that counted weighted calls.
 */
export function dueTodayOf(
  crons: readonly { job: WeatherPageJob; facts: CronFacts }[],
  gate: WeatherGate,
  now: number,
): DueTodayView | null {
  const dayEnd = apiCallDayMs(now) + DAY;
  let weighted = 0;
  const jobs: WeatherPageJob[] = [];
  for (const { job, facts } of crons) {
    if (!(WEATHER_RUNNABLE as readonly string[]).includes(job)) continue;
    if ((WEATHER_SEASON_GATED as readonly string[]).includes(job) && !gate.open) continue;
    const next = cronNextDueAt(facts.view.schedule, now);
    if (next === null || next >= dayEnd) continue;
    const cost = weightedOf(facts.costed);
    if (cost === null) continue;
    weighted += cost;
    jobs.push(job);
  }
  return jobs.length === 0 ? null : { weighted, jobs };
}

/** A failing key as the page lists it: keys and error classes only, each redacted again. */
function failingViewOf(row: Doc<'jobFailures'>, job: WeatherFailingJob): FailingWorkView {
  return {
    job,
    key: redactSample(row.key),
    errorClass: redactSample(row.errorClass),
    attempts: row.attempts,
    firstFailedAt: row.firstFailedAt,
    lastFailedAt: row.lastFailedAt,
    parked: (row.parkedAt ?? 0) > 0,
  };
}

/** A run's view, once: the open run and the last run are often the same row. */
async function runViews(
  ctx: QueryCtx,
  f: CronFacts,
): Promise<{ lastRun: WeatherRunView | null; openRun: WeatherRunView | null }> {
  const lastRun = f.lastRun === null ? null : await cronRunViewOf(ctx, f.lastRun);
  const openRun =
    f.openRun === null
      ? null
      : lastRun !== null && lastRun.id === f.openRun._id
        ? lastRun
        : await cronRunViewOf(ctx, f.openRun);
  return { lastRun, openRun };
}

/** The lane's cron: its card view and its open run's chain. */
function laneCronOf(f: CronFacts): WeatherLaneCron {
  return {
    ...f.view,
    openRun:
      f.openRun === null || f.openRun.chain === undefined
        ? null
        : {
            id: f.openRun._id,
            startedAt: f.openRun.startedAt,
            chain: {
              open: f.openRun.chain.open,
              steps: f.openRun.chain.steps,
              progressAt: f.openRun.chain.progressAt,
              lines: f.openRun.chain.lines,
              linesDropped: f.openRun.chain.linesDropped ?? 0,
            },
          },
  };
}

/** The lane's cron as core's rule reads it at `now`. */
export function laneInput(c: WeatherLaneCron, now: number) {
  return {
    liveness: cronLiveness(c.inputs, c.schedule, now) as CronLiveness,
    lastRun: c.lastRun,
    open: cronOpenRunAt(c.openRun, now),
  };
}

/**
 * The seven crons as the lane reads them: each one's card view and its open run (`cronFactsOf`, the page's own facts). Bounded: per cron a heartbeat and its
 * last run, and for the four chained ones their newest runs (3, at most 24).
 */
export async function weatherLaneCrons(ctx: QueryCtx, now: number): Promise<WeatherLaneCron[]> {
  const crons: WeatherLaneCron[] = [];
  for (const job of WEATHER_PAGE_JOBS) crons.push(laneCronOf(await cronFactsOf(ctx, job, now)));
  return crons;
}

/** Machinery's *Weather* lane ({@link WeatherLaneTail}): the seven crons, the gate, the rule. */
export async function weatherLaneTailOf(ctx: QueryCtx, now: number): Promise<WeatherLaneTail> {
  const gate = await gateOf(ctx, now);
  const crons = await weatherLaneCrons(ctx, now);
  const work = await cronWorkOf(ctx, WEATHER_PAGE_JOBS);
  const health = worstHealth(
    crons.map((c) => {
      const { liveness, lastRun, open } = laneInput(c, now);
      return cronHealth(
        now,
        liveness,
        lastRun === null ? null : { startedAt: lastRun.startedAt, outcome: lastRun.outcome },
        open,
        c.facts,
        workOf(work, c.job),
      );
    }),
  );
  return { seasonOpen: gate.open, crons, health };
}

// ── The reads ──────────────────────────────────────────────────────────────────────────────────

/** The page: the seven crons, the gate, the registry, the alerts, the failing work, the outlook. */
export const page = query({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<WeatherPageView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), CLOCK_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    const gate = await gateOf(ctx, now);
    const registry = {
      filter: await registryOf(ctx, 'filter'),
      browse: await registryOf(ctx, 'browse'),
    };
    const facts: { job: WeatherPageJob; facts: CronFacts }[] = [];
    for (const job of WEATHER_PAGE_JOBS)
      facts.push({ job, facts: await cronFactsOf(ctx, job, now) });
    // The work each cron owns, counted as the lane's `health` and Health's `summary` count it — the
    // parked and the failing apart, and the season watch's too — so a row reads as they do.
    const work = await cronWorkOf(ctx, WEATHER_PAGE_JOBS);
    const crons: WeatherCronView[] = [];
    for (const { facts: f } of facts) {
      const { lastRun, openRun } = await runViews(ctx, f);
      const runNowRefusal = refusalOf(f, gate, now);
      crons.push({
        ...f.view,
        job: f.job,
        lastRun,
        openRun,
        chainLiveness: f.openRun?.chain === undefined ? null : chainLiveness(f.openRun.chain, now),
        runNowRefusal,
        expectedWeighted:
          runNowRefusal === null ? await expectedCostOf(ctx, f, registry.filter.cells, now) : null,
        work: workOf(work, f.job),
      });
    }
    const alertRows = await ctx.db.query('weatherAlerts').take(ALERTS_READ_MAX);
    const failing: FailingWorkView[] = [];
    for (const job of WEATHER_FAILING_JOBS) {
      const rows = await ctx.db
        .query('jobFailures')
        .withIndex('by_job_last_failed', (q) => q.eq('job', job))
        .order('desc')
        .take(FAILING_PER_JOB);
      for (const row of rows) failing.push(failingViewOf(row, job));
    }
    failing.sort((a, b) => b.lastFailedAt - a.lastFailedAt);
    const nwsFacts = facts.find((x) => x.job === 'refresh nws alerts')?.facts;
    return {
      crons,
      gate,
      registry,
      alerts: alertsViewOf(
        alertRows,
        now,
        nwsFacts && { inputs: nwsFacts.view.inputs, lastRun: nwsFacts.lastRun },
      ),
      failing,
      dueToday: dueTodayOf(facts, gate, now),
    };
  },
});

/** A meter read's UTC day: the caller's `now` (within a day of the server's), floored. */
const meterDayOf = (asked: number | undefined) =>
  apiCallDayMs(callerNow(asked, Date.now(), METER_CLOCK_SLACK_MS));

/** Today's Open-Meteo meter: exactly one document, the read that reruns at the provider's pace. */
export const meterToday = query({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<MeterTodayView> => {
    await requireCapability(ctx, 'machinery.read');
    const utcDayMs = meterDayOf(args.now);
    const row = await meterRowOf(ctx, utcDayMs);
    return { utcDayMs, calls: row?.calls ?? 0, weighted: row?.weightedCalls ?? 0 };
  },
});

/** The meter's history: the 30 UTC days before today, today left out. */
export const meterHistory = query({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<MeterHistoryView> => {
    await requireCapability(ctx, 'machinery.read');
    const today = meterDayOf(args.now);
    const rows = await ctx.db
      .query('externalApiCalls')
      .withIndex('by_provider_day', (q) =>
        q
          .eq('provider', OPEN_METEO_PROVIDER)
          .gte('dayMs', today - METER_HISTORY_DAYS * DAY)
          .lt('dayMs', today),
      )
      .take(METER_HISTORY_DAYS);
    const days = rows
      .map((r) => ({ utcDayMs: r.dayMs, weighted: r.weightedCalls }))
      .sort((a, b) => a.utcDayMs - b.utcDayMs);
    const yesterday = days.find((d) => d.utcDayMs === today - DAY)?.weighted ?? null;
    const week = days.filter((d) => d.utcDayMs >= today - METER_PEAK_DAYS * DAY);
    const peak7 = week.length === 0 ? null : Math.max(...week.map((d) => d.weighted));
    return { yesterday, peak7, days };
  },
});

// ── The writes ─────────────────────────────────────────────────────────────────────────────────

/**
 * *Run now* for `job`, the press's one path (`runNow` and `repairGapsNow`): the refusals in order —
 * the season, busy, a fixed time within half an hour, then the meter (core's `meterRunRefusal` against today's row, read now) — then one
 * audit row and the dispatcher, `trigger: 'manual'` with the presser. The meter half is the same rule
 * the page's tooltip reads.
 */
export async function runNowImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  job: WeatherRunnableJob,
): Promise<WeatherReceipt> {
  // A production-only job where this deployment doesn't write shared data (B07 §2.3): refused first.
  refuseUnlessHere(job);
  const now = Date.now();
  const gate = await gateOf(ctx, now);
  const f = await cronFactsOf(ctx, job, now);
  const refusal = refusalOf(f, gate, now);
  if (refusal !== null) throw new ConvexError(refusal);
  const filterCells =
    job === 'append daily weather archive' ? (await registryOf(ctx, 'filter')).cells : null;
  const expected = await expectedCostOf(ctx, f, filterCells, now);
  const meter = (await meterRowOf(ctx, apiCallDayMs(now)))?.weightedCalls ?? 0;
  const overMeter = meterRunRefusal(meter, expected);
  if (overMeter !== null) throw new ConvexError(overMeter);
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'run_cron',
    targetType: 'cronJob',
    targetId: job,
    reason: composed`Ran ${titleOf(job)} now`,
    metadata: {
      job,
      trigger: 'manual',
      meterWeighted: meter,
      ...(expected !== null ? { expectedWeighted: expected } : {}),
    },
    createdAt: now,
  });
  // Through the cron dispatcher (D347): the press is a recorded run of the cron, with who pressed it.
  await ctx.scheduler.runAfter(0, internal.cronRuns.tickAction, {
    job,
    trigger: 'manual',
    byUserId: actor._id,
  });
  return { actionId };
}

/**
 * *Run now*: one of `WEATHER_RUNNABLE` (the validator takes no other: the registry walk and the
 * season watch have none here) through its dispatcher, `cronRuns.tickAction` with `trigger: 'manual'`
 * and the presser. One audit row (`run_cron` on `cronJob`, its id the job). Refused, thrown: a
 * season-gated cron while the season is shut ({@link ARCHIVE_SEASON_SHUT}); a run of the job still
 * going ({@link RUN_NOW_BUSY}); a fixed-time cron within half an hour of its next run, which would
 * then run twice ({@link RUN_NOW_DUE_SOON}, Ma51); a run whose expected cost would take today's meter
 * past the line runs by hand stop at, the plan trigger less the room left for people's own weather
 * (core's `meterRunRefusal`, B07-2). The crons' own ticks are never judged by it. No inverse.
 */
export const runNow = mutation({
  args: { job: literals(WEATHER_RUNNABLE) },
  handler: async (ctx, args): Promise<WeatherReceipt> => {
    const actor = await requireCapability(ctx, 'machinery.weather');
    // *Run now* on the gap repair is *Repair gaps now* by another door: the same grant (D426).
    if (args.job === REPAIR_GAPS_JOB) requireHeld(actor, 'machinery.expensive');
    return await runNowImpl(ctx, actor, args.job);
  },
});

/**
 * *Repair gaps now*: `runNow` for the gap repair ({@link REPAIR_GAPS_JOB}), its refusals the same
 * (within half an hour of the repair's own fixed time, too). The meter's refusal judges it at a cost
 * of 0: the repair's partial-day refetches are budgeted by the job itself, never past the repair line
 * (6,000) on the day's meter, so a press is refused only once the meter is already past that line.
 */
export const repairGapsNow = mutation({
  args: {},
  handler: async (ctx): Promise<WeatherReceipt> => {
    const actor = await requireCapability(ctx, 'machinery.weather');
    // Refetching the archive's gaps spends Open-Meteo calls: the expensive-runs grant too (D426). Its
    // own cron runs it without this press; *Run now* on any other cron stays under the meter's guard.
    requireHeld(actor, 'machinery.expensive');
    return await runNowImpl(ctx, actor, REPAIR_GAPS_JOB);
  },
});
