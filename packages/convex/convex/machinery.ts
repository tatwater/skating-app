/**
 * The Overview's Machinery card (B01 §5.1): the jobs that need a look first, then a few that don't.
 *
 * **Only what a record can tell.** A job is listed when something records how its last run went:
 * the live imagery's poll, pump and index (their heartbeats, read through core's `cronLiveness`
 * exactly as Machinery's cron cards read them, `machineryCrons.cronJobViews`), the 6-hourly metric
 * rollup and the weekly coverage sweep (the `metricSnapshots` rows they stamp), the seven weather
 * crons Machinery › Weather draws (their heartbeats and open runs, by core's combining rule, the
 * Weather lane's facts: B01-8c-2), and the newest
 * corpus run Machinery lists (`importRuns`, D341) — running, late or stalled by core's
 * `runLiveness`, the same verdict Machinery's sidebar draws (`machineryRuns.corpusTail`). Every
 * other cron is counted in `more` and never called ok (`moreAllOk` is true only when nothing left
 * out is unknown) until Health (B01-8e) reads every cron from the backbone.
 *
 * Admin only, as Machinery is (`machinery.read`): a moderator's read is `null`, which the card draws
 * as *Not recorded yet*.
 */

import type { RunLiveness } from '@skating/core';
import { callerNow } from '@skating/core';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type QueryCtx, query } from './_generated/server';
import crons from './crons';
import { hasCapability, requireCapability } from './lib/auth';
import { cronJobAt, cronJobState, JOB_STATES, type JobState } from './lib/cronJobState';
import { latestMetric } from './lib/metricReads';
import { cronJobViews } from './machineryCrons';
import { corpusTail } from './machineryRuns';
import { laneInput, weatherLaneCrons } from './machineryWeather';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type JobRow = {
  id: string;
  name: string;
  state: JobState;
  /** When its last run finished (or started, for a late one); `null` if it never ran. */
  at: number | null;
  /** The import row's run, which the card's row opens in Machinery; absent on every other job. */
  runId?: Id<'importRuns'>;
};

/**
 * A listed run's card state, from the verdict Machinery draws: a stall held by *Wait 30 minutes*
 * reads late (someone is on it, and it isn't fine), as does a running row with no heartbeat (it
 * needs a look, and nothing says it died); a finished one is failed — a mark included — or ok.
 */
export function importJobState(
  run: Pick<Doc<'importRuns'>, 'status' | 'markedFailed'>,
  liveness: RunLiveness,
): JobState {
  switch (liveness.state) {
    case 'finished':
      return run.status === 'failed' || run.markedFailed !== undefined ? 'failed' : 'ok';
    case 'waiting':
    case 'notRecorded':
      return 'late';
    default:
      return liveness.state;
  }
}

/** How many rows the card shows: everything that needs a look, then ok rows up to this many. */
export const CARD_ROWS = 5;

/** The cron entries a tracked job stands for, so the rest are counted as untracked. */
const TRACKED_CRONS = [
  'roll up operator metrics',
  'sweep water-body coverage',
  'poll for new satellite imagery',
  'pump live satellite imagery',
  'rebuild the live imagery index',
  'refresh nws alerts',
  'refresh hazard weather',
  'append daily weather archive',
  'append daily bay weather archive',
  'repair weather archive gaps',
  'reconcile weather cell registry',
  'watch for the imagery season to open',
] as const;

/** A job is late once its record is older than two of its intervals. */
const lateAfter = (intervalMs: number) => 2 * intervalMs;

/** A record's age against its interval: ok inside, late past it, never with no record. */
function byAge(at: number | null, intervalMs: number, now: number): JobState {
  if (at === null) return 'never';
  return now - at > lateAfter(intervalMs) ? 'late' : 'ok';
}

/** The imagery crons the card lists, by their registry names. */
export const IMAGERY_CARD_JOBS = [
  { job: 'poll for new satellite imagery', id: 'imagery-poll', name: 'Imagery poll' },
  { job: 'pump live satellite imagery', id: 'imagery-pump', name: 'Imagery pump' },
  { job: 'rebuild the live imagery index', id: 'imagery-index', name: 'Imagery index' },
] as const;

/**
 * The weather crons the card lists (Machinery › Weather's seven, `WEATHER_PAGE_JOBS`, in its
 * registry order), by their registry names: each read by core's combining rule with its open run, as the Weather page, its
 * lane and `runNow`'s busy read judge it at the same `now` — a quiet chain is late though its
 * heartbeat says ok.
 */
export const WEATHER_CARD_JOBS = [
  { job: 'refresh hazard weather', id: 'weather-hazards', name: 'Hazard weather' },
  { job: 'reconcile weather cell registry', id: 'weather-registry', name: 'Weather cell registry' },
  { job: 'append daily weather archive', id: 'weather-append', name: 'Weather archive' },
  { job: 'append daily bay weather archive', id: 'weather-bays', name: 'Bay weather archive' },
  { job: 'repair weather archive gaps', id: 'weather-repair', name: 'Weather gap repair' },
  { job: 'watch for the imagery season to open', id: 'season-watch', name: 'Season watch' },
  { job: 'refresh nws alerts', id: 'weather-nws', name: 'NWS alerts' },
] as const;

// The job states and a cron's card state live in `lib/cronJobState.ts`, so Machinery › Imagery's
// lane reads the same rule without an import cycle through `machineryRuns.ts`.
export { cronJobAt, cronJobState, JOB_STATES, type JobState } from './lib/cronJobState';

/** Every job a record can tell, worst first. */
async function trackedJobs(ctx: QueryCtx, now: number): Promise<JobRow[]> {
  const rows: JobRow[] = [];

  // The imagery crons, by their heartbeats: the verdict Machinery's cron cards draw.
  const views = await cronJobViews(
    ctx,
    IMAGERY_CARD_JOBS.map((j) => j.job),
    now,
  );
  for (const [i, view] of views.entries()) {
    // The views come back in the order asked, every name a registry entry (pinned by a test).
    const card = IMAGERY_CARD_JOBS[i] as (typeof IMAGERY_CARD_JOBS)[number];
    const state = cronJobState(view.liveness, view.lastRun);
    rows.push({
      id: card.id,
      name: card.name,
      state,
      at: cronJobAt(view.liveness, view.lastRun, state),
    });
  }

  // The rollup stamps `flag_queue_depth` on every tick; the sweep stamps `zoom_band_distribution`.
  for (const job of [
    { id: 'metrics-rollup', name: 'Metrics rollup', metric: 'flag_queue_depth', every: 6 * HOUR },
    {
      id: 'coverage-sweep',
      name: 'Coverage sweep',
      metric: 'zoom_band_distribution',
      every: 7 * DAY,
    },
  ] as const) {
    const at = (await latestMetric(ctx, job.metric))?.updatedAt ?? null;
    rows.push({ id: job.id, name: job.name, state: byAge(at, job.every, now), at });
  }

  // The newest corpus run Machinery lists, whatever its status. Until the listing backfill has run
  // on a deployment nothing older than it is listed, so the card falls back to the last import that
  // finished, as it read before.
  const tail = await corpusTail(ctx, now);
  if (tail !== null) {
    const { run, liveness } = tail;
    rows.push({
      id: 'import',
      name: run.label,
      state: importJobState(run, liveness),
      at:
        liveness.state === 'finished'
          ? (run.finishedAt ?? run.startedAt)
          : (run.progressAt ?? run.startedAt),
      runId: run._id,
    });
  } else {
    const imports = await ctx.db.query('importRuns').withIndex('by_started').order('desc').take(10);
    const lastImport = imports.find((r) => r.status !== 'running');
    if (lastImport !== undefined) {
      rows.push({
        id: 'import',
        name: lastImport.label,
        state: lastImport.status === 'failed' ? 'failed' : 'ok',
        at: lastImport.finishedAt ?? lastImport.startedAt,
        runId: lastImport._id,
      });
    }
  }

  // The weather crons, by their heartbeats and open runs (the Weather lane's facts), after
  // the rest, so among equals they list last.
  for (const cron of await weatherLaneCrons(ctx, now)) {
    const card = WEATHER_CARD_JOBS.find((j) => j.job === cron.job);
    if (card === undefined) continue; // Pinned by a test: the card lists every page job.
    const { liveness, lastRun, open } = laneInput(cron, now);
    const state = cronJobState(liveness, lastRun, open);
    rows.push({
      id: card.id,
      name: card.name,
      state,
      at: cronJobAt(liveness, lastRun, state, open),
    });
  }

  return rows.sort((a, b) => JOB_STATES.indexOf(a.state) - JOB_STATES.indexOf(b.state));
}

/**
 * The card's rows: every job that needs a look (stalled, failed, late, retried), then ok and never
 * rows up to {@link CARD_ROWS}. `more` counts what is left out, the untracked crons among it; it is
 * `all ok` only when every job left out is tracked and ok.
 */
export function cardRows(
  jobs: readonly JobRow[],
  untracked: number,
): { jobs: JobRow[]; more: number; moreAllOk: boolean } {
  const needsLook = jobs.filter((j) => j.state !== 'ok' && j.state !== 'never');
  const quiet = jobs.filter((j) => j.state === 'ok' || j.state === 'never');
  const shown = [...needsLook, ...quiet.slice(0, Math.max(0, CARD_ROWS - needsLook.length))];
  const left = jobs.filter((j) => !shown.includes(j));
  return {
    jobs: shown,
    more: left.length + untracked,
    moreAllOk: untracked === 0 && left.every((j) => j.state === 'ok'),
  };
}

/** How far the caller's clock may sit from the server's: one minute, the rounding it sends. */
const CLOCK_SLACK_MS = MINUTE;

export const overviewJobs = query({
  /**
   * `now` is the caller's clock, rounded to the minute. A query is cached on the rows it reads, and
   * a job falling late is a change in the clock, not in any row — precisely the case where nothing
   * writes — so without it a stalled job would read ok until some other row moved. Clamped to the
   * server's clock, so a skewed client can't move a job in or out of late.
   */
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const viewer = await requireCapability(ctx, 'inbox.read');
    if (!hasCapability(viewer, 'machinery.read')) return null;
    const now = callerNow(args.now, Date.now(), CLOCK_SLACK_MS);
    const untracked = Object.keys(crons.crons).filter(
      (name) => !(TRACKED_CRONS as readonly string[]).includes(name),
    ).length;
    return { ...cardRows(await trackedJobs(ctx, now), untracked), untracked };
  },
});
