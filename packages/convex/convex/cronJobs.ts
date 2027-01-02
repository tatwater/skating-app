/**
 * **The cron registry** (D343, D347, B01-8b): every scheduled job, one entry each, in the order
 * `crons.ts` registered them before the backbone. `crons.ts` is now a loop over these entries that
 * registers each against one of the two dispatchers in `cronRuns.ts` (`tickMutation` for a mutation
 * job, `tickAction` for an action job) with `{ job: <name> }`; the dispatcher looks the entry up here,
 * runs its function with its arguments, and records the tick.
 *
 * An entry's `name` is the cron's registered name, unchanged from before the move, so Convex keeps
 * its history and its no-overlap rule per name. Its `schedule` is the one it was registered with,
 * byte for byte, except seventeen that moved from an interval to a fixed UTC time (D346: a fixed-time
 * cron's next run can be shown): *watch for the imagery season to open* (11:30 daily, B01-8b), the
 * four weather archive crons (D350, B01-8c) — the registry walk weekly on Sunday at 05:00, the two
 * appends daily at 07:00 and 07:15, the gap repair daily at 10:00 — the two other weekly crons
 * (B01-8e, so Health can show their next run): the coverage sweep on Saturday at 05:00 and the
 * missing-geometry walk on Wednesday at 05:00 — and Retention's five daily sweeps (D379, B01-8g-1,
 * core's `RETENTION_DAILY_TIMES`): last season's notifications at 06:00, departed skaters' photos at
 * 06:10, removed photos at 06:20, orphan photos at 06:30, photo files at 06:40 — and its five
 * six-hourly prunes, four fixed times a day from 02:05 to 02:25 UTC (D379 amended, B01-8g-1a, core's
 * `RETENTION_SIX_HOURLY_TIMES`), each comment saying why. The comment above each entry is the one that sat above its registration, moved whole.
 *
 * A cron added with a bare `crons.interval` (rather than an entry here) fails `cronJobs.test.ts`.
 *
 * Every entry is a data literal: no entry reads the database, the clock or the environment, so the
 * registry is the same at push time and at run time.
 */

import {
  ANALYTICS_DAILY_TIMES,
  type CronSchedule,
  type CronTickContext,
  cronOverdueAt,
  cronQuietFloorMs,
  cronSchedulePeriodMs,
  DELIVERY_INVITE,
  RETENTION_DAILY_TIMES,
  RETENTION_SIX_HOURLY_TIMES,
  ROLLOVER_DAILY_TIMES,
  ROLLOVER_RECURRENCE_JOB,
  ROLLOVER_STANDING_JOB,
  sixHourlyTimes,
} from '@skating/core';
import type { FunctionReference } from 'convex/server';
import type { Value } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import type { ActionCtx } from './_generated/server';
import * as bodyGeo from './bodyGeo';
import * as clerkReconcile from './clerkReconcile';
import * as clerkSignInMethods from './clerkSignInMethods';
import * as hazardWeather from './hazardWeather';
import * as imageryIngest from './imageryIngest';
import * as imageryLive from './imageryLive';
import * as lakeCamsChecker from './lakeCamsChecker';
import { DRIFT_EVERY_MINUTES } from './lib/bodyLibrary';
import { type DeploymentEnv, isProduction } from './lib/deployment';
import * as waterBodies from './waterBodies';
import * as weatherAlerts from './weatherAlerts';
import * as weatherArchive from './weatherArchive';

/**
 * A cron's schedule as `cronJobs()` takes it: an interval (`crons.interval`'s object), a fixed UTC
 * time each day (`crons.daily`) or each week (`crons.weekly`).
 */
export type CronJobSchedule =
  | { every: { seconds: number } | { minutes: number } | { hours: number } }
  | { daily: { hourUTC: number; minuteUTC: number } }
  /** Four fixed UTC times a day, six hours apart from `hourUTC` (0–5): core's `CronSchedule`'s. */
  | { sixHourly: { hourUTC: number; minuteUTC: number } }
  | { weekly: { dayOfWeek: CronDayOfWeek; hourUTC: number; minuteUTC: number } };

/** `crons.weekly`'s day names, Sunday first (so the index is `Date.getUTCDay`'s). */
export const CRON_DAYS_OF_WEEK = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;
export type CronDayOfWeek = (typeof CRON_DAYS_OF_WEEK)[number];

/**
 * What a cron is part of, for Health (B01-8e) and the pipeline pages (8c) to group by. A label, not a
 * permission: nothing gates on it.
 */
export const CRON_PIPELINES = [
  'notifications',
  'bounties',
  'hazards',
  'analytics',
  'hygiene',
  'accounts',
  'erasure',
  'weather',
  'photos',
  'access',
  'rollovers',
  'imagery',
  'bodies',
  'inbox',
  'corpus',
  'people',
  'consent',
  'geometry',
  'lakeCams',
] as const;
export type CronPipeline = (typeof CRON_PIPELINES)[number];

/**
 * How long a cron's records are kept, in days, stamped as `keepUntil` by the recorder and swept by
 * `cronRunJobs.prune`: its tick rows, its run rows, and its runs' log lines.
 */
export interface CronRetention {
  tickDays: number;
  runDays: number;
  lineDays: number;
}

/** Every cron's: ticks 35 days (Health's seven days of failures, with margin), runs and lines 30. */
export const CRON_RETENTION: CronRetention = { tickDays: 35, runDays: 30, lineDays: 30 };
/**
 * The season's jobs': runs kept 200 days, so the runs list covers a whole season — the imagery jobs
 * (the poll's *Since the start* strip) and the four weather archive crons (B01-8c: a season's
 * appends list whole); their lines stay 30.
 */
export const SEASON_CRON_RETENTION: CronRetention = { tickDays: 35, runDays: 200, lineDays: 30 };

/**
 * **How much of a cron's ticks the recorder writes** (B01-8b's fork 1, with the founder).
 *
 * - `every` — every tick is recorded as it happens: the heartbeat patched and the tick appended to
 *   its bucket row, each tick; a tick that worked or failed also gets its run row (and its lines).
 * - `sparse` — a tick that failed or was killed, or that reported work, is recorded as it happens,
 *   exactly as under `every`. A quiet `ok` tick is recorded only when it is the job's first in its
 *   UTC hour: at most one heartbeat write and one tick write per UTC hour for the quiet ticks, the
 *   rest not written at all. The heartbeat's `lastTickAt` then lags a quiet job by up to an hour,
 *   and the tick strip shows one quiet tick an hour; failures and work are never lost.
 *
 * The recorder (`cronRuns.ts`) implements both; the mode is read from the entry. The founder ruled
 * fork 1 (2026-11-27, option c): the app stays well inside Convex's free plan, so the most frequent
 * crons record sparsely ({@link FREQUENT_CRON_RECORD}) and every other cron records every tick.
 */
export type CronRecordMode = 'every' | 'sparse';

/**
 * The three crons that tick every one to four minutes (the notification flush, the bodies library
 * drain and its drift repair: most of the day's ticks). The founder's ruling on fork 1 (2026-11-27)
 * records them sparsely: their failures and work as they happen, their quiet ticks once an hour. The
 * Inbox and Corpus tasks drift repairs were two more until they went hourly (Ma91, D465): every tick
 * of an hourly cron is its hour's first, so they record every tick. The imagery pump (every 3 minutes) is not in it: its quiet
 * ticks are its runs drawer's folded *quiet checks* line.
 */
export const FREQUENT_CRON_RECORD: CronRecordMode = 'sparse';

/**
 * **Where a cron runs** (B07 §2.3, D465), required on every entry so a new cron can't ship without
 * saying:
 *
 * - `production` — it fetches, spends, or writes shared data (the weather archive, imagery, the
 *   corpus walks), so it runs only where this deployment writes shared data (`lib/deployment`'s
 *   `isProduction`: production alone). Elsewhere the dispatcher skips it
 *   unrecorded, a press or a continuation is refused, and Machinery reads it *not run here*;
 * - `both` — it works on this deployment's own rows, and runs everywhere.
 */
export const CRON_RUNS_ON = ['production', 'both'] as const;
export type CronRunsOn = (typeof CRON_RUNS_ON)[number];

interface CronJobBase {
  /** The cron's registered name: the dispatcher's `{ job }`, the heartbeat's key. */
  name: string;
  schedule: CronJobSchedule;
  /** The job's arguments, as it was registered with them. */
  args: Record<string, Value>;
  pipeline: CronPipeline;
  /** Where it runs ({@link CronRunsOn}). */
  runsOn: CronRunsOn;
  retention: CronRetention;
  record: CronRecordMode;
  /**
   * Its run continues past its tick (D349): it opens its run with `cronRuns.openRun`, which refuses
   * a job without this, so the daily sweep of dead chains (`cronRuns.closeStoppedChains`) can't miss
   * one.
   */
  chained?: true;
}

/** A mutation job: run by `cronRuns.tickMutation` as a nested transaction. */
export interface CronMutationJob extends CronJobBase {
  kind: 'mutation';
  fn: FunctionReference<'mutation', 'internal'>;
  /**
   * Hand the job its run's start (B01-8g-2, N4 (b)): `tickMutation` adds `tickAt` (the dispatcher's
   * clock, the run row's `startedAt`) to `args`, so work the tick schedules can find its run exactly
   * (`cronRuns.addToTickRun`'s `exact`). The job's validator must take `tickAt`.
   */
  passesTick?: true;
}

/**
 * An action job: run by `cronRuns.tickAction`. `announces`: a long job whose start is stamped on its
 * heartbeat (`runningSince`) by `begin`, so a tick killed by Convex's action limit or a deploy reads
 * as killed on the next one.
 */
export interface CronActionJob extends CronJobBase {
  kind: 'action';
  fn: FunctionReference<'action', 'internal'>;
  /**
   * The body `fn` is registered with (`internalAction({ args, handler })`), which `tickAction` calls
   * in-process: an action tick costs no second action. `crons.test.ts` holds each one to its `fn`.
   */
  handler: CronActionHandler;
  announces: boolean;
}

/**
 * An action cron's body as the dispatcher calls it. Its arguments are the entry's own `args`, which
 * the registered action's validator accepts (`crons.test.ts` checks each); `never` lets every
 * handler's own argument type be assigned here, and the dispatcher passes `args` through. The third,
 * the tick (core's `CronTickContext`, D349), is for a chained job to open its run with; a handler
 * that takes two arguments ignores it, and one called outside the dispatcher gets none.
 */
export type CronActionHandler = (
  ctx: ActionCtx,
  args: never,
  tick?: CronTickContext,
) => Promise<unknown>;

export type CronJobEntry = CronMutationJob | CronActionJob;

/** The registry's entry for a cron name, or `null` (own entries only). */
export function cronJob(name: string): CronJobEntry | null {
  return CRON_JOBS_BY_NAME.get(name) ?? null;
}

/**
 * **Whether an entry runs on this deployment** (B07 §2.3): a `both` job always; a `production` job
 * only where this deployment writes shared data. `env` is the deployment's variables.
 */
export function cronRunsHere(
  entry: Pick<CronJobEntry, 'runsOn'>,
  env: DeploymentEnv = process.env,
): boolean {
  return entry.runsOn === 'both' || isProduction(env);
}

/**
 * **Whether the named job runs here**; a name the registry doesn't hold does (nothing gates it). For a
 * chain's continuation, or a job's other entry point, to ask before it works.
 */
export function cronJobRunsHere(name: string, env: DeploymentEnv = process.env): boolean {
  const entry = cronJob(name);
  return entry === null || cronRunsHere(entry, env);
}

/** An entry's schedule as core's liveness rule reads it: an interval in ms, or a fixed UTC time. */
export function cronScheduleOf(schedule: CronJobSchedule): CronSchedule {
  if ('every' in schedule) {
    const e = schedule.every;
    const ms =
      'hours' in e ? e.hours * 3_600_000 : 'minutes' in e ? e.minutes * 60_000 : e.seconds * 1_000;
    return { every: ms };
  }
  if ('daily' in schedule) return { daily: { ...schedule.daily } };
  if ('sixHourly' in schedule) return { sixHourly: { ...schedule.sixHourly } };
  const { dayOfWeek, hourUTC, minuteUTC } = schedule.weekly;
  return { weekly: { dayOfWeek: CRON_DAYS_OF_WEEK.indexOf(dayOfWeek), hourUTC, minuteUTC } };
}

/** The registry's schedule for `entry`, as the heartbeat keeps it (D407). */
export function scheduleKeyOf(entry: Pick<CronJobEntry, 'schedule'>): string {
  return JSON.stringify(entry.schedule);
}

const intIn = (n: unknown, lo: number, hi: number): boolean =>
  Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;

/** Whether a schedule core's rule reads is one the registry could hold (a whole UTC time, a positive interval). */
function scheduleIsValid(s: CronSchedule): boolean {
  if ('every' in s) return Number.isFinite(s.every) && s.every > 0;
  const t = 'daily' in s ? s.daily : 'sixHourly' in s ? s.sixHourly : s.weekly;
  const day = 'weekly' in s ? intIn(s.weekly.dayOfWeek, 0, 6) : true;
  return day && intIn(t.hourUTC, 0, 23) && intIn(t.minuteUTC, 0, 59);
}

/** A heartbeat's `scheduleKey` as core's rule reads it, or `null` when it no longer parses as one. */
export function scheduleOfKey(key: string): CronSchedule | null {
  try {
    const schedule = cronScheduleOf(JSON.parse(key) as CronJobSchedule);
    return scheduleIsValid(schedule) ? schedule : null;
  } catch {
    return null;
  }
}

/** One text per schedule as the rule reads it: `{ minutes: 60 }` and `{ hours: 1 }` are one. */
function canonicalOf(s: CronSchedule): string {
  if ('every' in s) return `every ${s.every}`;
  if ('daily' in s) return `daily ${s.daily.hourUTC}:${s.daily.minuteUTC}`;
  if ('sixHourly' in s) return `sixHourly ${s.sixHourly.hourUTC % 6}:${s.sixHourly.minuteUTC}`;
  return `weekly ${s.weekly.dayOfWeek} ${s.weekly.hourUTC}:${s.weekly.minuteUTC}`;
}

/**
 * **Whether a heartbeat's kept schedule is another than the entry's** (D407, Ma250): compared by what
 * the rule reads, never by the key's text, so a key written in another field order or unit is the
 * same schedule. A key that no longer parses is another. No key (a row from before the widen) is
 * never a move: what it ran under is unknown.
 */
export function scheduleMoved(
  entry: Pick<CronJobEntry, 'schedule'>,
  key: string | undefined,
): boolean {
  if (key === undefined) return false;
  const kept = scheduleOfKey(key);
  return kept === null || canonicalOf(kept) !== canonicalOf(cronScheduleOf(entry.schedule));
}

/**
 * The cron whose own tick keeps every heartbeat's schedule (`cronRuns.watchUnrecordedCrons`, run by
 * `cronRunJobs.prune`): its last good tick is the latest instant every heartbeat's key is known to
 * have matched the code then deployed (Ma250).
 */
export const CRON_RECORDS_JOB = 'prune cron records';

/** What the schedule helpers below read of a heartbeat. */
type ScheduleFacts = Pick<
  Doc<'cronHeartbeats'>,
  'lastTickAt' | 'watchedSince' | 'scheduleKey' | 'scheduleChangedAt'
>;

/**
 * **Whether a cron was already overdue under the schedule its heartbeat last saw, at `at`** (Ma250):
 * measured from its last tick (never ticked: when recording began), or from that schedule's own
 * change if later, by core's thresholds. Asked at an instant no later than the new schedule could
 * have landed, so a `true` is a cron that was late before the move: the move earns it nothing. An old
 * key that no longer parses can't be judged, so it reads `true` (the safe side); a row with neither
 * a tick nor a start had nothing to be late from.
 */
export function overdueBeforeChange(
  entry: Pick<CronJobEntry, 'record'>,
  hb: ScheduleFacts,
  at: number,
): boolean {
  const from = Math.max(
    hb.lastTickAt ?? hb.watchedSince ?? Number.NEGATIVE_INFINITY,
    hb.scheduleChangedAt ?? Number.NEGATIVE_INFINITY,
  );
  // Neither ticked nor watched: there is nothing it could have been late from.
  if (!Number.isFinite(from)) return false;
  // A row from before the keys was never seen to move (`scheduleMoved`): nothing to judge.
  if (hb.scheduleKey === undefined) return false;
  const old = scheduleOfKey(hb.scheduleKey);
  if (old === null) return true;
  // The old schedule's quiet floor follows the record mode it ran under, which no heartbeat keeps
  // (the key is the schedule alone, and adding the mode to it would read every kept key as a move):
  // the entry's mode stands in. Only a deploy that changes a cron's mode and its schedule at once
  // can misjudge here: moved to `every` the old schedule is judged more strictly (no forgiveness, the
  // safe side), moved to `sparse` more leniently, by at most its hour's floor.
  return cronOverdueAt(old, cronQuietFloorMs(entry.record), from, at) !== null;
}

/**
 * **The latest instant a schedule change not yet seen is known to have landed after** (Ma250): the
 * cron's last tick (the recorder kept the old key then), its record's start, an earlier change, and
 * the cron records' last good tick (`keptAt`, which kept the old key too) — never later than the
 * deploy that moved it.
 */
export function changeLandedAfter(hb: ScheduleFacts, keptAt: number | undefined): number {
  return Math.max(
    hb.lastTickAt ?? Number.NEGATIVE_INFINITY,
    hb.watchedSince ?? Number.NEGATIVE_INFINITY,
    hb.scheduleChangedAt ?? Number.NEGATIVE_INFINITY,
    keptAt ?? Number.NEGATIVE_INFINITY,
  );
}

/**
 * **When the cron's current schedule began to apply, as core's rule reads it** (`scheduleSince`,
 * Ma250): the heartbeat's `scheduleChangedAt` when its key is the registry's; before a change is seen
 * (the key is another schedule's), the latest instant it is known to have landed after
 * ({@link changeLandedAfter}). Absent when the cron was already overdue under its old schedule by
 * then ({@link overdueBeforeChange}), or when nothing tells: a row from before the keys, or no
 * heartbeat.
 */
export function scheduleSinceOf(
  entry: Pick<CronJobEntry, 'schedule' | 'record'>,
  hb: ScheduleFacts | null,
  keptAt: number | undefined,
): number | undefined {
  if (hb === null) return undefined;
  if (!scheduleMoved(entry, hb.scheduleKey)) return hb.scheduleChangedAt;
  const landed = changeLandedAfter(hb, keptAt);
  if (!Number.isFinite(landed) || overdueBeforeChange(entry, hb, landed)) return undefined;
  return landed;
}

/** A six-hourly schedule as a cron expression (UTC, as `crons.cron` reads it): its minute, at its four hours. */
export function sixHourlyCron(at: { hourUTC: number; minuteUTC: number }): string {
  return `${at.minuteUTC} ${sixHourlyTimes(at)
    .map(([h]) => h)
    .join(',')} * * *`;
}

/** How often an entry ticks, in ms: its interval, six hours, a day, or a week (core's rule). */
export function cronPeriodMs(schedule: CronJobSchedule): number {
  return cronSchedulePeriodMs(cronScheduleOf(schedule));
}

export const CRON_JOBS: readonly CronJobEntry[] = [
  /**
   * The notification-queue flush (Phase 04, decision #4): a single frequent drain that delivers every
   * queued row whose `flushAfter` has passed — favorites/great after their short debounce, and the "all
   * nearby" digest at its next-8pm-ET target. One unified drain keeps delivery simple; the bucket picks
   * the timing when the row is enqueued (see `notifications.ts`).
   */
  {
    name: 'flush notification queue',
    schedule: { every: { minutes: 1 } },
    kind: 'mutation',
    fn: internal.notifications.flushNotificationQueue,
    args: {},
    pipeline: 'notifications',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: FREQUENT_CRON_RECORD,
    // Its delivery batches and their receipts add to its run (B01-8g-2, N4 (b)).
    passesTick: true,
  },

  // Expire bounties past their lifetime (Phase 06, decision 12): flip `open → expired`. Every 6h is ample
  // for a ~30-day default lifetime — expiry is not time-critical, and the sweep reads a dedicated index.
  {
    name: 'expire bounties',
    // Four fixed UTC times a day, a few minutes from the other six-hourly prunes so their chains
    // never start together (D379; was every 6 h from the deploy's phase).
    schedule: { sixHourly: RETENTION_SIX_HOURLY_TIMES['expire bounties'] },
    kind: 'mutation',
    fn: internal.bounties.expireBounties,
    args: {},
    pipeline: 'bounties',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // Refresh weather-adjusted hazard decay (Phase 10 / D56 §6). Fixed hourly base tick; each hazard is
  // actually re-fetched at most every WEATHER_REFRESH_MIN_INTERVAL_HOURS (the effective cadence gate, so
  // the interval is tunable without a redeploy). Sweeps only bodies with an active hazard, not the corpus.
  {
    name: 'refresh hazard weather',
    schedule: { every: { hours: 1 } },
    kind: 'action',
    fn: internal.hazardWeather.refreshHazardWeather,
    handler: hazardWeather.refreshHazardWeatherHandler,
    args: {},
    pipeline: 'hazards',
    runsOn: 'both',
    retention: CRON_RETENTION,
    announces: true,
    record: 'every',
  },

  // Operator analytics (Phase 07-2 / D37). Three cadences, because the three jobs answer to different
  // things — see `analyticsRollup.ts`. The 6-hourly rollup recomputes today *and* yesterday, and its
  // writes replace rather than accumulate, so re-running is idempotent: the dashboard gets near-live
  // numbers without a second read path that scans the corpus, and a missed tick self-heals.
  {
    name: 'roll up operator metrics',
    schedule: { every: { hours: 6 } },
    kind: 'mutation',
    fn: internal.analyticsRollup.runRollup,
    args: {},
    pipeline: 'analytics',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
    // A rollup is a run that owes its links (B01-8h-1, D399): each link reports back to
    // the run its tick wrote, found by the tick's own start.
    passesTick: true,
  },

  // The whole-corpus sweep (bodies per state, bodies per zoom band). Both are properties of the ETL
  // import and operator curation, not of user activity, so a daily full sweep would be waste. It pages
  // through the corpus with a cursor and schedules its own continuation.
  //
  // **Saturday 05:00 UTC** (B01-8e; was every 168 h from the deploy's phase): a fixed time, so Health
  // can show its next run (D346); midnight Eastern in winter, a day apart from Sunday's registry walk
  // so the week's two corpus-wide reads never land on the same night.
  {
    name: 'sweep water-body coverage',
    schedule: { weekly: { dayOfWeek: 'saturday', hourUTC: 5, minuteUTC: 0 } },
    kind: 'mutation',
    fn: internal.analyticsRollup.sweepCorpus,
    args: {},
    pipeline: 'analytics',
    runsOn: 'production',
    retention: CRON_RETENTION,
    record: 'every',
    // Its last page opens the tick's run (B01-8h-1, D400): the head's clock rides the
    // continuation's args.
    passesTick: true,
  },

  // `bountyGateEvents` retention. The one append-per-attempt analytics table, and the one carrying a
  // user id — so the bound is a privacy decision as much as a storage one.
  //
  // Daily at 06:50 UTC (B01-8h-1, D401; was every 24 h from the deploy's phase), after
  // Retention's 06:00–06:40 sweeps and before the 07:00 weather append (core's
  // `ANALYTICS_DAILY_TIMES`); its passes add to its run (D402).
  {
    name: 'prune bounty gate events',
    schedule: { daily: ANALYTICS_DAILY_TIMES['prune bounty gate events'] },
    kind: 'mutation',
    fn: internal.analyticsRollup.pruneGateEvents,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
    passesTick: true,
  },

  // `clientSignalEvents` retention — the client-signal rate-limit bookkeeping is worthless past its window.
  // Daily at 06:55 UTC (B01-8h-1, D401; was every 24 h): it also starts the sign-in days',
  // console presence and text-length events' prunes, whose passes add to its run.
  {
    name: 'prune client signal events',
    schedule: { daily: ANALYTICS_DAILY_TIMES['prune client signal events'] },
    kind: 'mutation',
    fn: internal.analyticsRollup.pruneClientSignals,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
    passesTick: true,
  },

  // Expired OAuth connect nonces (Phase 08). They're single-use and 15-minute-lived, so an abandoned
  // connect flow is the only way one survives — but a nonce that lingers is a credential that lingers,
  // so it gets swept rather than left to sit.
  {
    name: 'prune oauth states',
    // Four fixed UTC times a day, a few minutes from the other six-hourly prunes so their chains
    // never start together (D379; was every 6 h from the deploy's phase).
    schedule: { sixHourly: RETENTION_SIX_HOURLY_TIMES['prune oauth states'] },
    kind: 'mutation',
    fn: internal.strava.pruneOAuthStates,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },
  // A person's limit rows whose window has emptied (B07-2): they decide nothing any more, so they go.
  // Hourly, as the picker sessions' prune: a day's window empties at most an hour late.
  {
    name: 'prune person limits',
    schedule: { every: { hours: 1 } },
    kind: 'mutation',
    fn: internal.limits.pruneExpired,
    args: {},
    pipeline: 'hygiene',
    // Each deployment counts its own people's acts, so each prunes its own rows (D465).
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },
  // A web *From Google Photos* session holds a one-hour token (A10-8, D207). The page deletes its row
  // when it is done; this catches the tab that was closed mid-pick, soon after the hour runs out.
  {
    name: 'prune photo picker sessions',
    schedule: { every: { hours: 1 } },
    kind: 'mutation',
    fn: internal.googlePhotos.pruneSessions,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // ─────────────────────────────────────────────────────────────────────────────
  // Account lifecycle + storage hygiene (A03 / D33 / D62)
  // ─────────────────────────────────────────────────────────────────────────────

  // Finalize accounts whose 30-day grace window has run out. Hourly, not by-the-minute: the window is a
  // month, so an hour of slack is invisible to the user and keeps the sweep cheap. It reads a sparse
  // index bounded by "actually due", then hands each account to its own self-continuing job.
  {
    name: 'finalize account deletions',
    schedule: { every: { hours: 1 } },
    kind: 'mutation',
    fn: internal.accountDeletion.finalizeDueDeletions,
    args: {},
    pipeline: 'accounts',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // Erase what people withdrew, 30 days on unless held (D248). Hourly like the account sweep: the
  // window is a month, and the range it reads holds only rows already due (`erasure.eraseDue`).
  {
    name: 'erase withdrawn content',
    schedule: { every: { hours: 1 } },
    kind: 'mutation',
    fn: internal.erasure.eraseDue,
    args: {},
    pipeline: 'erasure',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // Settle the photos erasures let go of (D248). Each sweep run's end starts this too; its own hourly
  // tick means a debt is picked up even in an hour whose sweep failed, since the debts are rows.
  {
    name: 'settle photos erasure let go of',
    schedule: { every: { hours: 1 } },
    kind: 'mutation',
    fn: internal.erasure.settleOwed,
    args: {},
    pipeline: 'erasure',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // Parked erasure work heals itself (D248): once a day, a few parked settlements and items of each kind
  // are tried again, least recently tried first, so a deployed fix frees them without anyone remembering.
  {
    name: 'retry parked erasure work',
    schedule: { daily: { hourUTC: 9, minuteUTC: 40 } },
    kind: 'mutation',
    fn: internal.erasure.retryParkedDaily,
    args: {},
    pipeline: 'erasure',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // ── D258: one failing item never blocks a recurring job ─────────────────────────────────────────

  // A notification parked after three failed deliveries in a row is tried again hourly — hourly rather
  // than daily because it is only worth sending inside its twelve-hour freshness window; past that the
  // retry expires it instead (`notifications.retryParkedNotifications`).
  {
    name: 'retry parked notifications',
    schedule: { every: { hours: 1 } },
    kind: 'mutation',
    fn: internal.notifications.retryParkedNotifications,
    args: {},
    pipeline: 'notifications',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
    // Its delivery batches and their receipts add to its run (B01-8g-2, N4 (b)).
    passesTick: true,
  },

  // Parked recurring work heals itself: once a day, a few parked skater prompts, map cards and
  // rollover bodies are tried again, least recently tried first (`recurringJobs.retryParkedDaily`).
  {
    name: 'retry parked recurring work',
    schedule: { daily: { hourUTC: 9, minuteUTC: 50 } },
    kind: 'mutation',
    fn: internal.recurringJobs.retryParkedDaily,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // The inbox's season purge (A08 §1.5): every notification created before this season's July 1 goes,
  // read or not. Daily, bounded, and a no-op for eleven months — the day after the boundary is the one
  // that matters, and a bounded pass means it clears over a few ticks rather than one huge transaction.
  // Daily at 06:00 UTC since D379 (was every 24 h from the deploy's phase), so Retention can show its
  // next run: the first of Retention's five sweeps, ten minutes apart (core's `RETENTION_DAILY_TIMES`).
  {
    name: 'purge last season notifications',
    schedule: { daily: RETENTION_DAILY_TIMES['purge last season notifications'] },
    kind: 'mutation',
    fn: internal.storageHygiene.purgeLastSeasonNotifications,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // The `activity_detected` producer (A08 §2.4): skates our recorder captured that sat `pending` past the
  // prompt delay get one "add a report?" notification, after a per-user dedup pass. Hourly is plenty —
  // the delay is hours, and the notification then rides the once-a-minute flush like every other.
  {
    name: 'prompt unreported skates',
    schedule: { every: { hours: 1 } },
    kind: 'mutation',
    fn: internal.gpsActivities.sweepUnpromptedActivities,
    args: {},
    pipeline: 'notifications',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // A watch maker's skates (B09 §5.1): invited about a quarter of an hour after they arrive, reminded
  // once at seven in the lake's evening, and let go at 14 days. Every five minutes so the invitation
  // lands while the skate is still fresh; a quiet tick is three small index reads.
  {
    name: 'invite watch skates',
    schedule: { every: { minutes: DELIVERY_INVITE.sweepEveryMinutes } },
    kind: 'mutation',
    fn: internal.skateInvitations.sweepSkateInvitations,
    args: {},
    pipeline: 'notifications',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: FREQUENT_CRON_RECORD,
    // The expiry's deletions add to its run.
    passesTick: true,
  },

  // `weatherCache` retention. Rows are addressable only during their own hour bucket (the cache key
  // contains it), so yesterday's rows are unreachable rather than merely stale — this is reclaiming
  // dead weight, and A02's per-sample-point weather grid multiplied how fast it accrues.
  {
    name: 'prune weather cache',
    // Four fixed UTC times a day, a few minutes from the other six-hourly prunes so their chains
    // never start together (D379; was every 6 h from the deploy's phase).
    schedule: { sixHourly: RETENTION_SIX_HOURLY_TIMES['prune weather cache'] },
    kind: 'mutation',
    fn: internal.storageHygiene.pruneWeatherCache,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },
  // The forward-forecast cache (A06c §2.5b), same cadence and the same argument: its rows become
  // unaddressable the moment their hour bucket passes, so this is reclaiming space rather than
  // invalidating anything.
  {
    name: 'prune forecast cache',
    // Four fixed UTC times a day, a few minutes from the other six-hourly prunes so their chains
    // never start together (D379; was every 6 h from the deploy's phase).
    schedule: { sixHourly: RETENTION_SIX_HOURLY_TIMES['prune forecast cache'] },
    kind: 'mutation',
    fn: internal.storageHygiene.pruneForecastCache,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // **The weather cell registry safety net (A06h / D152).** `weatherCells` is a projection of the corpus
  // and the Tier-B sweep pages it, so a stale registry means a body is absent from weather discovery
  // and a vacated cell keeps costing Open-Meteo calls.
  //
  // ⚠ **This is the NET, not the mechanism.** The thing that actually invalidates the registry is a
  // corpus import completing, and `importRuns.finish` schedules a reconcile for exactly the run kinds
  // that can move a cell key (`WEATHER_CELL_INVALIDATING_KINDS`). That makes staleness ~zero on the few
  // days a year the corpus changes. This cron catches what the event misses: a dashboard hand-edit, a
  // loader that died before `finish`, a restore.
  //
  // **Weekly rather than daily** because a walk is ~85 MB per tier (a body row averages 3,383 bytes),
  // so daily over both tiers is ~5.1 GB/month — ~10% of Convex Pro's included 50 GB spent re-deriving
  // keys that did not change. Weekly is ~1.5%. NOT season-gated: the registry must be populated
  // *before* a season opens, and the corpus drifts in the off-season as readily as in it.
  //
  // **Sunday 05:00 UTC** (D350, B01-8c; was every 168 h from the deploy's phase): midnight Eastern in
  // winter, the week's quietest hour for a ~170 MB walk, and two hours before Sunday's append, so the
  // append pages a fresh registry. Imports still trigger it at once (`importRuns.finish`).
  {
    name: 'reconcile weather cell registry',
    chained: true,
    schedule: { weekly: { dayOfWeek: 'sunday', hourUTC: 5, minuteUTC: 0 } },
    kind: 'action',
    fn: internal.weatherArchive.maybeSyncWeatherCells,
    handler: weatherArchive.maybeSyncWeatherCellsHandler,
    args: {},
    pipeline: 'weather',
    runsOn: 'production',
    retention: SEASON_CRON_RETENTION,
    announces: true,
    record: 'every',
  },
  // **The Tier-B daily archive append (A06h / D153, D161).** Corpus-wide, ~3,043 `filter` cells, batched
  // and self-rescheduling. Daily rather than hourly because past days do not change — an append only has
  // to close yesterday and refresh today's partial row.
  //
  // ⚠ **Season-gated inside the action, not here.** Convex crons cannot be retuned at runtime, so the
  // tick is unconditional and `maybeRefreshFilterTier` decides whether to spend anything: running the
  // sweep year-round would burn ~43% of the annual free-tier budget mostly in July. Same
  // interval-with-a-gate shape as `maybeCheckSeasonOpen` and `recurrence.maybeRunRollover`, and for the
  // same reason — a tick that fails today is retried tomorrow, where a `cron` expression would wait a
  // year.
  //
  // **Daily at 07:00 UTC** (D350, B01-8c; was every 24 h from the deploy's phase): the lake's day ends
  // at 05:00 UTC in winter (04:00 in summer time), so two hours past it yesterday's 24 hours are over
  // and Open-Meteo's newest model runs cover them. The old phase was arbitrary: an append at 02:00 UTC
  // stored *yesterday* while it was still 21:00 at the lake.
  {
    name: 'append daily weather archive',
    chained: true,
    schedule: { daily: { hourUTC: 7, minuteUTC: 0 } },
    kind: 'action',
    fn: internal.weatherArchive.maybeRefreshFilterTier,
    handler: weatherArchive.maybeRefreshFilterTierHandler,
    args: {},
    pipeline: 'weather',
    runsOn: 'production',
    retention: SEASON_CRON_RETENTION,
    announces: true,
    record: 'every',
  },
  // **The Tier-A bay append (A09 / Workstream 7).** Every live bay's browse cell, days and hours, so the
  // season's record is complete for every bay whether or not anyone opened it — ~128 calls a day. Same
  // interval-with-a-gate shape as the filter append above, for the same reason.
  //
  // **Daily at 07:15 UTC** (D350, B01-8c; was every 24 h): the filter append's reasoning, a quarter
  // hour after it starts so the two never start in the same second (well inside Open-Meteo's 600 a
  // minute either way).
  {
    name: 'append daily bay weather archive',
    chained: true,
    schedule: { daily: { hourUTC: 7, minuteUTC: 15 } },
    kind: 'action',
    fn: internal.weatherArchive.maybeRefreshBayTier,
    handler: weatherArchive.maybeRefreshBayTierHandler,
    args: {},
    pipeline: 'weather',
    runsOn: 'production',
    retention: SEASON_CRON_RETENTION,
    announces: true,
    record: 'every',
  },
  // The gap sweep (D161's recovery ladder). Separate from the append so a retry storm in one cannot
  // starve the other: past data is immutable, so a gap is permanent unless something notices — and
  // nothing in the weather path retried before A06h.
  //
  // **Daily at 10:00 UTC** (D350, B01-8c; was its own 24 h interval from the deploy's phase): after
  // both appends end (the filter append's length is unmeasured; three hours is margin), so it judges
  // yesterday after the appends wrote it and the bay tier's borrow finds the filter parent's day; and
  // before the cron records' prune (10:50) and the season watch (11:30).
  {
    name: 'repair weather archive gaps',
    chained: true,
    schedule: { daily: { hourUTC: 10, minuteUTC: 0 } },
    kind: 'action',
    fn: internal.weatherArchive.maybeSweepGaps,
    handler: weatherArchive.maybeSweepGapsHandler,
    args: {},
    pipeline: 'weather',
    runsOn: 'production',
    retention: SEASON_CRON_RETENTION,
    announces: true,
    record: 'every',
  },

  // Photo-orphan GC — the durable backstop behind the client's best-effort reclaim. Daily, because an
  // orphan costs only storage and the grace window before a photo is even a candidate is 30 days. Each
  // tick starts a lap (or stands down while one is running); the lap walks every photo past grace from
  // a saved position and owes the unshown ones to the photo settlement, which deletes (D258).
  // Daily at 06:30 UTC since D379 (was every 24 h): after the departed and removed photos' sweeps, and
  // before *sweep photo files*, which retries the files all three leave on the ledger.
  {
    name: 'sweep orphan photos',
    schedule: { daily: RETENTION_DAILY_TIMES['sweep orphan photos'] },
    kind: 'mutation',
    fn: internal.storageHygiene.sweepOrphanPhotos,
    args: {},
    pipeline: 'photos',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // A removed photo's purge (B01-5e, D222): daily, the photos whose 30-day clock is due lose their bytes
  // and keep their rows as tombstones (`photoPurge`); a run takes a bounded page and continues itself.
  // Daily at 06:20 UTC since D379 (was every 24 h): before *sweep photo files*, which retries the files
  // a purge leaves owed on the ledger.
  {
    name: 'purge removed photos',
    schedule: { daily: RETENTION_DAILY_TIMES['purge removed photos'] },
    kind: 'mutation',
    fn: internal.photoPurge.purgeDuePhotos,
    args: {},
    pipeline: 'photos',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // The stored-files sweep (B01-5e, `lib/photoFiles`): rotation attempts that can't be alive are
  // reconciled and doomed files retried — whatever a photo's own watch can no longer reach.
  // Daily at 06:40 UTC since D379 (was every 24 h): last of Retention's five, so the files the three
  // photo sweeps before it leave on the ledger are retried the same morning.
  {
    name: 'sweep photo files',
    schedule: { daily: RETENTION_DAILY_TIMES['sweep photo files'] },
    kind: 'mutation',
    fn: internal.photoPurge.sweepPhotoFiles,
    args: {},
    pipeline: 'photos',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  /**
   * Lapse access alerts whose TTL ran out, or whose season did (A06d / D73).
   *
   * Six-hourly rather than daily, because an alert is read at exactly the moment somebody is deciding
   * whether to drive somewhere: a road that reopened is a wasted trip in one direction and a stale
   * warning is a lake nobody visits in the other, and neither deserves to hang for most of a day.
   *
   * **The season boundary needs no cron of its own.** Every write clamps expiry to
   * `min(TTL, season end)`, so a rollover is simply a batch whose expiry has passed — one mechanism, one
   * sweep, and no annual job that runs correctly for the first time eleven months after it was written.
   *
   * Moderator-pinned `official` alerts are exempt (founder call) and the sweep cannot reach them: they
   * sit under a different `status` prefix of `by_status_expires_at`, so this is a structural exemption
   * rather than a filter somebody has to remember.
   */
  {
    name: 'expire access alerts',
    // Four fixed UTC times a day, a few minutes from the other six-hourly prunes so their chains
    // never start together (D379; was every 6 h from the deploy's phase).
    schedule: { sixHourly: RETENTION_SIX_HOURLY_TIMES['expire access alerts'] },
    kind: 'mutation',
    fn: internal.accessAlerts.expireLapsedAlerts,
    args: {},
    pipeline: 'access',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  /**
   * A departed skater's photos, expired with the season they were taken in (D66/A05a).
   *
   * Daily rather than annually, even though the clock it enforces turns over once a year: accounts are
   * tombstoned continuously, and a skater who leaves in August has photos from a season that ended in
   * June. Waiting for the next boundary would hold those for eleven months for no reason.
   *
   * Daily at 06:10 UTC since D379 (was every 24 h from the deploy's phase): after the notifications
   * purge and before the other photo sweeps, whose ledger *sweep photo files* (06:40) retries.
   */
  {
    name: 'expire departed skaters photos',
    schedule: { daily: RETENTION_DAILY_TIMES['expire departed skaters photos'] },
    kind: 'mutation',
    fn: internal.storageHygiene.sweepDepartedPhotos,
    args: {},
    pipeline: 'photos',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // Expired data-export bundles. Hourly, unlike the other two, because an export is the densest
  // concentration of one person's data in the system and its whole point is being short-lived.
  {
    name: 'sweep expired exports',
    schedule: { every: { hours: 1 } },
    kind: 'mutation',
    fn: internal.storageHygiene.sweepExpiredExports,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  /**
   * The season-rollover recurrence pass (A05c / §3.4) — the once-a-year job, checked daily.
   *
   * A daily tick with a month gate rather than a `crons.cron` expression, for two reasons. It keeps this
   * file uniform (every other job here is an interval), and more usefully it makes the rollover
   * **retryable**: a run that fails on July 2 is picked up on July 3, where a once-a-year expression
   * would wait a year. Its gate is the season's Pre-Season Pass row (B01-7d, `corpusPasses.ts`): a
   * tick outside 1–7 July UTC reads nothing; inside it, the tick starts the season's run when the
   * row is absent, resumes it while the row is computing and its run has stopped, and does nothing
   * once the pass has opened. The run is its own `cronRuns` row (D349), so the tick records quiet.
   *
   * At a fixed 03:00 UTC (D412, core's `ROLLOVER_DAILY_TIMES`; it was every 24 hours from
   * whenever the last deploy set its phase), so the page can say when it last checked and when it next
   * will; the first check of 1 July is the first of exactly seven inside the window.
   */
  {
    name: 'recompute hazard recurrence at the rollover',
    chained: true,
    schedule: { daily: ROLLOVER_DAILY_TIMES[ROLLOVER_RECURRENCE_JOB] },
    kind: 'mutation',
    fn: internal.recurrence.maybeRunRollover,
    args: {},
    pipeline: 'rollovers',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  /**
   * The corpus-standing rollover (A07b) — the third once-a-year job, same shape.
   *
   * Every active body with no report, track or hazard in the last `INACTIVE_SEASONS` (three) seasons,
   * no standing human decision (a curated boost, a favorite), no saved put-in (D245) and no lake cam
   * that counts (D740) becomes dormant: off every push surface, drawn only when zoomed in on, and back
   * the moment someone reports on it. Automatic
   * because dormancy is cheap to undo; recorded as an `importRuns` row so "did this season's pass
   * finish" is a fact, and gated on that row so the daily tick outside July 1–14 costs one indexed
   * read. Removal stays a human act (D48).
   *
   * At a fixed 03:05 UTC (D412, core's `ROLLOVER_DAILY_TIMES`; it was every 24 hours), five
   * minutes after the recurrence check; fourteen checks inside 1–14 July. The tick is a run only when
   * it starts the walk (D417); the walk's own record is its `importRuns` row.
   */
  {
    name: 'demote inactive bodies at the rollover',
    schedule: { daily: ROLLOVER_DAILY_TIMES[ROLLOVER_STANDING_JOB] },
    kind: 'mutation',
    fn: internal.standing.maybeRunStandingRollover,
    args: {},
    pipeline: 'rollovers',
    runsOn: 'production',
    retention: CRON_RETENTION,
    record: 'every',
  },

  /**
   * The season watch (A06e §3.3 / D149; A06i) — the other once-a-year job, same shape.
   *
   * Daily from the settings' floor (1 October by default), this keeps the observed overnight lows,
   * records when the ice watch opens, the first 20 °F sentinel night, winter region-wide and the end,
   * and sends at most one queued staff email a day (D212). It **does not** start the imagery: an admin
   * does, on `/admin/seasons` (D214). See `imageryIngest.ts` for why there is a floor at all — the
   * summit trigger can register a freeze on Mt Washington in August.
   *
   * At a fixed 11:30 UTC since B01-8b (D346; it was every 24 hours from whenever the last deploy set
   * its phase): 06:30 Eastern in winter, after the night's low and before the day, so its once-a-day
   * staff email lands at a fixed morning time and the page can show its next run.
   */
  {
    name: 'watch for the imagery season to open',
    schedule: { daily: { hourUTC: 11, minuteUTC: 30 } },
    kind: 'action',
    fn: internal.imageryIngest.maybeCheckSeasonOpen,
    handler: imageryIngest.maybeCheckSeasonOpenHandler,
    args: {},
    pipeline: 'imagery',
    runsOn: 'production',
    retention: CRON_RETENTION,
    announces: false,
    record: 'every',
  },

  /**
   * Live satellite imagery (A06i §5 / D214). Every six hours, once an admin has pressed *Start imagery*
   * on `/admin/seasons`, ask the catalog for passes published since the last check and queue each new
   * one for the pump. Whenever imagery is not running — most of the year — it is one indexed read and
   * a wake of the pump, which finds nothing to do and schedules nothing.
   *
   * Six hours rather than timed to orbits: what matters is when a processed granule reaches the
   * catalog, and that lags the pass by hours to a day on no schedule. One cheap request finds out.
   */
  {
    name: 'poll for new satellite imagery',
    schedule: { every: { hours: 6 } },
    kind: 'action',
    fn: internal.imageryLive.poll,
    handler: imageryLive.pollHandler,
    args: {},
    pipeline: 'imagery',
    runsOn: 'production',
    retention: SEASON_CRON_RETENTION,
    announces: true,
    record: 'every',
  },

  /**
   * The live imagery pump and index build (A06i §5 / D214). Fixed ticks rather than runs that schedule
   * their own next run — a fixed tick cannot be lost, doubled or wedged, which three review rounds of
   * self-scheduling could not say. With nothing queued or cutting, the pump tick is one read; with no
   * new frame, the index tick is one read.
   */
  {
    name: 'pump live satellite imagery',
    schedule: { every: { minutes: 3 } },
    kind: 'action',
    fn: internal.imageryLive.pump,
    handler: imageryLive.pumpHandler,
    args: {},
    pipeline: 'imagery',
    runsOn: 'production',
    retention: SEASON_CRON_RETENTION,
    announces: true,
    record: 'every',
  },
  {
    name: 'rebuild the live imagery index',
    schedule: { every: { minutes: 10 } },
    kind: 'action',
    fn: internal.imageryLive.buildIndex,
    handler: imageryLive.buildIndexHandler,
    args: {},
    pipeline: 'imagery',
    runsOn: 'production',
    retention: SEASON_CRON_RETENTION,
    announces: true,
    record: 'every',
  },

  /**
   * NWS active alerts (A06c §2.5). Fifteen minutes because a winter storm warning is issued on that kind
   * of timescale and a skater deciding at 7am should not be reading 6am's picture — and because five
   * requests a quarter-hour is nothing to an unauthenticated public API that asks only for a
   * `User-Agent`. (A poll whose alerts name zones it holds no shape for asks for those too, 40 at
   * most, D510: once per zone, then again when the shape is a month old.) The sweep that retires a
   * silent state's rows rides the same tick.
   */
  {
    name: 'refresh nws alerts',
    schedule: { every: { minutes: 15 } },
    kind: 'action',
    fn: internal.weatherAlerts.refreshAlerts,
    handler: weatherAlerts.refreshAlertsHandler,
    args: {},
    pipeline: 'weather',
    runsOn: 'both',
    retention: CRON_RETENTION,
    announces: false,
    record: 'every',
  },

  /**
   * Map summary cards (A06c §5). The only thing this catches is *time* — a report aging out of the
   * 14-day window, or a season boundary; every event-driven change to a card already happens
   * synchronously on the write that caused it.
   *
   * **Reads only the cards that are due** (`bodySummaryRefreshes`), so a tick costs what has aged
   * out since the last one — usually an empty index range — rather than a walk of the whole corpus
   * (~84 MB a tick at six-hourly, ~10 GB a month, before this). That is also why it is hourly now: a
   * card that has lost a report says so within the hour, for a handful of small function calls a day.
   */
  {
    name: 'sweep body summaries',
    schedule: { every: { hours: 1 } },
    kind: 'action',
    fn: internal.waterBodies.sweepDueBodySummaries,
    handler: waterBodies.sweepDueBodySummariesHandler,
    args: {},
    pipeline: 'bodies',
    runsOn: 'both',
    retention: CRON_RETENTION,
    announces: false,
    record: 'every',
  },

  // ── B01-3: the Bodies library ─────────────────────────────────────────────────────────────────

  /**
   * The library's rows, kept current where no moderator's write refreshes them (B01 §12.8): the
   * machine's bulk writes queue their bodies and this drains them, a bounded batch a minute; an empty
   * queue is one empty index read.
   */
  {
    name: 'drain the bodies library queue',
    schedule: { every: { minutes: 1 } },
    kind: 'mutation',
    fn: internal.bodyLibrary.drainQueue,
    args: {},
    pipeline: 'bodies',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: FREQUENT_CRON_RECORD,
  },
  /** The season turning re-counts the rows of the last season; any other hour reads an empty range. */
  {
    name: 'turn the bodies library season',
    schedule: { every: { hours: 1 } },
    kind: 'mutation',
    fn: internal.bodyLibrary.turnSeason,
    args: {},
    pipeline: 'bodies',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },
  /**
   * The drift repair: the oldest-refreshed rows, a few a tick — the corpus once every seven days, the
   * batch sized to the corpus (`lib/bodyLibrary`'s `driftBatchFor`; Ma76, Ma91, D465).
   */
  {
    name: 'repair bodies library drift',
    schedule: { every: { minutes: DRIFT_EVERY_MINUTES } },
    kind: 'mutation',
    fn: internal.bodyLibrary.repairDrift,
    args: {},
    pipeline: 'bodies',
    runsOn: 'production',
    retention: CRON_RETENTION,
    record: FREQUENT_CRON_RECORD,
  },

  // ── The Inbox (B01-5) ──
  /**
   * The drift repair: the oldest-refreshed open items, a few a tick, each re-derived from its members and
   * their sources; and the backfill's failures retried. Nothing a moderator does depends on it.
   * Hourly (Ma91, D465): every tick is its hour's first, so every tick is recorded.
   */
  {
    name: 'repair inbox items drift',
    schedule: { every: { hours: 1 } },
    kind: 'mutation',
    fn: internal.inboxItems.repair,
    args: {},
    pipeline: 'inbox',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // ── The Corpus tasks (B01-7a) ──
  /**
   * The drift repair: the oldest-refreshed open tasks and a lap over every body with a review reason,
   * each body re-synced from its fields, and each lane's counts recounted; and the backfill's failures
   * retried. The net for a write that skipped the one writer; its fixes and failures show on Machinery.
   * Hourly (Ma91, D465): every tick is its hour's first, so every tick is recorded.
   */
  {
    name: 'repair corpus tasks drift',
    schedule: { every: { hours: 1 } },
    kind: 'mutation',
    fn: internal.corpusTaskJobs.repair,
    args: {},
    pipeline: 'corpus',
    runsOn: 'production',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // ── People (B01 §5.7) ──
  /**
   * A lapsed suspension's stored status is reset to active (D222): each person in their own nested
   * transaction, a failure counted and walked past, three in a row parked. Never an account in its
   * deletion window, being finalized, or deleted.
   */
  {
    name: 'reset lapsed suspensions',
    schedule: { every: { minutes: 15 } },
    kind: 'mutation',
    fn: internal.peopleJobs.sweepLapsedSuspensions,
    args: {},
    pipeline: 'people',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },
  /** Parked suspension resets tried again once a day, least recently tried first. */
  {
    name: 'retry parked suspension resets',
    schedule: { daily: { hourUTC: 9, minuteUTC: 50 } },
    kind: 'mutation',
    fn: internal.peopleJobs.retryLapsedDaily,
    args: {},
    pipeline: 'people',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },
  /** The People rows' drift repair: the oldest-refreshed rows re-derived from their profiles. */
  {
    name: 'repair people rows drift',
    schedule: { every: { minutes: 10 } },
    kind: 'mutation',
    fn: internal.peopleJobs.repairDrift,
    args: {},
    pipeline: 'people',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },
  /**
   * Clerk's sign-in lock checked against Convex's status (B01-4k, D277): every profile banned in Convex
   * must be locked in Clerk, every Clerk user locked must be banned in Convex, and a mismatch is repaired
   * through `clerkAdmin.setBanned`. Daily is enough for the two rare gaps it closes; its repairs are
   * counted on Machinery (`clerkMirror`) and mailed to the operator in one summary.
   */
  {
    name: 'reconcile clerk ban locks',
    schedule: { daily: { hourUTC: 10, minuteUTC: 20 } },
    kind: 'action',
    fn: internal.clerkReconcile.run,
    handler: clerkReconcile.runHandler,
    args: {},
    pipeline: 'people',
    runsOn: 'both',
    retention: CRON_RETENTION,
    announces: false,
    record: 'every',
  },
  /**
   * Which ways to sign in each account has, read from Clerk's whole list (D648): fills what the
   * webhook missed or couldn't carry, and saves the day's totals for the Overview. Reads only.
   */
  {
    name: 'refresh sign-in methods',
    schedule: { daily: { hourUTC: 10, minuteUTC: 25 } },
    kind: 'action',
    fn: internal.clerkSignInMethods.run,
    handler: clerkSignInMethods.runHandler,
    args: {},
    pipeline: 'people',
    runsOn: 'both',
    retention: CRON_RETENTION,
    announces: true,
    record: 'every',
  },

  // ── B03 §9: the consent record (D295, D297) ──────────────────────────────────────────────────

  /** Terms readings that never became an acceptance go 30 days after they opened, a bounded page a run. */
  {
    name: 'prune terms readings',
    schedule: { daily: { hourUTC: 10, minuteUTC: 30 } },
    kind: 'mutation',
    fn: internal.consent.pruneReadings,
    args: {},
    pipeline: 'consent',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },
  /**
   * Severed consent records whose six years are up (D297): the only delete of a record. Bounded, and
   * its range starts at `purgeAt >= 1` — the index is on an optional field (`consent.purgeDue`).
   */
  {
    name: 'purge due consent records',
    schedule: { daily: { hourUTC: 10, minuteUTC: 40 } },
    kind: 'mutation',
    fn: internal.consent.purgeDue,
    args: {},
    pipeline: 'consent',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // ── B01-3b: the geometry facts ──────────────────────────────────────────────────────────────────

  /** Recompute the bodies whose touching bodies and places are stale (an action: geometry has room). */
  {
    name: 'compute body geometry facts',
    schedule: { every: { minutes: 5 } },
    kind: 'action',
    fn: internal.bodyGeo.computeDue,
    handler: bodyGeo.computeDueHandler,
    args: {},
    pipeline: 'geometry',
    runsOn: 'production',
    retention: CRON_RETENTION,
    announces: true,
    record: 'every',
  },
  /** The daily retry of parked geometry computations, least recently tried first. */
  {
    name: 'retry parked body geometry',
    schedule: { every: { hours: 24 } },
    kind: 'action',
    fn: internal.bodyGeo.computeDue,
    handler: bodyGeo.computeDueHandler,
    args: {
      parked: true,
    },
    pipeline: 'geometry',
    runsOn: 'production',
    retention: CRON_RETENTION,
    announces: true,
    record: 'every',
  },
  /**
   * The drift repair: computed facts checked against their inputs, the longest-unchecked first — a net
   * for marks a writer missed, so slow on purpose (40 rows a half hour, the corpus in about two weeks;
   * each check reads a body's outline, so a faster sweep costs reads every day for rare misses).
   */
  {
    name: 'repair body geometry drift',
    schedule: { every: { minutes: 30 } },
    kind: 'mutation',
    fn: internal.bodyGeo.repairDrift,
    args: {},
    pipeline: 'geometry',
    runsOn: 'production',
    retention: CRON_RETENTION,
    record: 'every',
  },
  /**
   * Bodies with no geometry facts row at all, found from the library and marked — weekly. **Wednesday
   * 05:00 UTC** (B01-8e; was every 168 h from the deploy's phase): a fixed time, so Health can show
   * its next run (D346), mid-week and away from the weekend's two corpus-wide reads.
   */
  {
    name: 'find bodies missing geometry',
    schedule: { weekly: { dayOfWeek: 'wednesday', hourUTC: 5, minuteUTC: 0 } },
    kind: 'mutation',
    fn: internal.bodyGeoMissing.repairMissing,
    args: {},
    pipeline: 'geometry',
    runsOn: 'production',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // ── B06-2: the support email ledger ─────────────────────────────────────────────────────────────

  /**
   * The ledger of email received at the support address (`supportInbound`) keeps metadata and a
   * sender's address for the 30 days the mail provider keeps the email itself, then goes: daily at
   * **06:45 UTC** (core's `RETENTION_DAILY_TIMES`), after the photo sweeps and before Analytics'
   * 06:50 prune, a page at a time and self-continuing (`supportInbound.purgeLedger`). A row's ticket
   * stays: the ledger is about an email, the ticket is the conversation.
   */
  {
    name: 'purge support email ledger',
    schedule: { daily: RETENTION_DAILY_TIMES['purge support email ledger'] },
    kind: 'mutation',
    fn: internal.supportInbound.purgeLedger,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // ── B06-6: emailed images ───────────────────────────────────────────────────────────────────────

  /**
   * What no image watch finished (`emailImages.sweep`): a dead run's window searched for a file it
   * stored and never attached (by its row's tag, never anyone else's file), an image still pending a
   * day after its email listed not kept, and a file whose delete failed tried again. Daily at
   * **06:47 UTC** (core's `RETENTION_DAILY_TIMES`), a page of each, continuing while a full page
   * changed something.
   */
  {
    name: 'sweep email images',
    schedule: { daily: RETENTION_DAILY_TIMES['sweep email images'] },
    kind: 'mutation',
    fn: internal.emailImages.sweep,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // ── B08-3a: the group archive ───────────────────────────────────────────────────────────────────

  /**
   * The group archive (`groupMail`, D447) is cleared at the July switchover: every message received
   * before this season's July 1 (D63), then its day counter and deletion records, daily at **06:05
   * UTC** (core's `RETENTION_DAILY_TIMES`), just after the season's notification purge on the same
   * boundary, a page at a time and self-continuing (`groupMail.clearArchive`). A no-op for eleven
   * months.
   */
  {
    name: 'clear group archive',
    schedule: { daily: RETENTION_DAILY_TIMES['clear group archive'] },
    kind: 'mutation',
    fn: internal.groupMail.clearArchive,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // ── B06: support conversations, cleared each July ───────────────────────────────────────────────

  /**
   * Every support ticket resolved before the season's cutoff (1 June of the year it starts in, D434),
   * erased whole through the shared erase, an appeal still standing held; daily at **06:35 UTC**
   * (core's `RETENTION_DAILY_TIMES`), before the emailed images' sweep, a page at a time and
   * self-continuing (`supportClear.clear`). Its real work is on 1 July; the runs between take only
   * what a lifted hold let go.
   */
  {
    name: 'clear old support conversations',
    schedule: { daily: RETENTION_DAILY_TIMES['clear old support conversations'] },
    kind: 'mutation',
    fn: internal.supportClear.clear,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // ── B01-8b: the cron backbone's own retention (D343, D347) ──────────────────────────────────────

  /**
   * The lake cams' checker (Phase B10): what each camera is doing, and its newest picture. Each camera
   * keeps its own pace (`claimVisit`, ten minutes for most); this only asks whose turn it is. Production
   * only: an owner is promised one visitor, not two.
   */
  {
    name: 'check lake cams',
    schedule: { every: { minutes: 5 } },
    kind: 'action',
    fn: internal.lakeCamsChecker.checkDue,
    handler: lakeCamsChecker.checkDueHandler,
    args: {},
    pipeline: 'lakeCams',
    runsOn: 'production',
    retention: CRON_RETENTION,
    announces: true,
    record: 'every',
  },
  // What YouTube told us goes before its 30 days are up, wherever it is held (B10 §2.5): dev holds
  // some too, from a staff press. Daily, in the free five minutes between the two consent sweeps.
  {
    name: 'erase old youtube data',
    schedule: { daily: { hourUTC: 10, minuteUTC: 35 } },
    kind: 'mutation',
    fn: internal.lakeCamsChecker.eraseOldYouTube,
    args: {},
    pipeline: 'lakeCams',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  // A camera's earlier pictures, each at 24 hours (B10 §15). On both: dev keeps some too.
  {
    name: 'erase old camera pictures',
    schedule: { every: { hours: 1 } },
    kind: 'mutation',
    fn: internal.lakeCamsChecker.eraseOldPictures,
    args: {},
    pipeline: 'lakeCams',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },

  /**
   * The backbone's records past their `keepUntil` — tick rows (35 days), run rows (30, the imagery
   * and weather archive jobs' 200) and the cron lines of `runEvents` (30) — deleted a page at a time, one table after the
   * next, self-continuing (`cronRunJobs.prune`). Daily, after the other daily sweeps: nothing reads
   * a record on the day it expires.
   */
  {
    name: CRON_RECORDS_JOB,
    schedule: { daily: { hourUTC: 10, minuteUTC: 50 } },
    kind: 'mutation',
    fn: internal.cronRunJobs.prune,
    args: {},
    pipeline: 'hygiene',
    runsOn: 'both',
    retention: CRON_RETENTION,
    record: 'every',
  },
];

/**
 * **The crons Machinery › Weather draws** (B01-8c), in registry order (the page orders them): the
 * five the registry labels `weather`, and two more Open-Meteo consumers it files elsewhere — *refresh
 * hazard weather* (`hazards`) and the season watch (`imagery`) — drawn without relabeling.
 */
export const WEATHER_PAGE_JOBS = [
  'refresh hazard weather',
  'reconcile weather cell registry',
  'append daily weather archive',
  'append daily bay weather archive',
  'repair weather archive gaps',
  'watch for the imagery season to open',
  'refresh nws alerts',
] as const;
export type WeatherPageJob = (typeof WEATHER_PAGE_JOBS)[number];

/**
 * **Every cron whose run continues past its tick** (D349), by the registry's `chained` flag: the four
 * weather chains (`machineryWeather.WEATHER_CHAINED`) and the hazard recurrence rollover
 * (`corpusPasses.ROLLOVER_JOB`). The daily sweep (`cronRuns.closeStoppedChains`) closes a dead run of
 * each.
 */
export function chainedCronJobs(): string[] {
  return CRON_JOBS.filter((entry) => entry.chained === true).map((entry) => entry.name);
}

/**
 * **The weather crons a person may run now** (B01-8c's *Run now* and *Repair gaps now*): the two
 * appends, the gap repair, NWS alerts and hazard weather. Not the registry walk (a ~170 MB read; it
 * runs on Sundays and after each corpus load) nor the season watch (Imagery's, `machinery.imagery`).
 */
export const WEATHER_RUNNABLE = [
  'refresh hazard weather',
  'append daily weather archive',
  'append daily bay weather archive',
  'repair weather archive gaps',
  'refresh nws alerts',
] as const satisfies readonly WeatherPageJob[];
export type WeatherRunnableJob = (typeof WEATHER_RUNNABLE)[number];

/**
 * **The crons Health may run now** (B01-8e, the founder's ruling 5): the five daily or hourly
 * retries of parked work, and the metrics rollup. Gated `machinery.crons` (admin-only), each press
 * one audit row (`run_cron`) and a recorded run through the dispatcher. Every other cron is refused
 * by name — the validator takes no other: Weather's five and Imagery's poll have their own pages;
 * the corpus-wide reads (the registry walk, the coverage sweep, the missing-geometry walk); the
 * record prune (it deletes what Health reads); the crons that tick within minutes; the actions with
 * no busy rule; the irreversible privacy jobs; the two rollovers (season-gated).
 */
export const HEALTH_RUNNABLE = [
  'retry parked recurring work',
  'retry parked erasure work',
  'retry parked notifications',
  'retry parked suspension resets',
  'retry parked body geometry',
  'roll up operator metrics',
] as const;
export type HealthRunnableJob = (typeof HEALTH_RUNNABLE)[number];

/** The entries by name, built once at module load. */
const CRON_JOBS_BY_NAME: ReadonlyMap<string, CronJobEntry> = new Map(
  CRON_JOBS.map((j) => [j.name, j]),
);
