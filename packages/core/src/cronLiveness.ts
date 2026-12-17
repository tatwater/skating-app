/**
 * **The cron liveness rule** (D343, D346, D347, B01-8b): whether a cron is on time, late, stalled,
 * failed, running or killed — one pure rule, read by the server (`machineryCrons.jobs`, the
 * Overview's card, later Health) and by the web's ticking clock, so the lane, the cards and the
 * Overview can't disagree, as `runLiveness` does for import runs.
 *
 * The rule (B01-8b's design, *The liveness rule*): *E* is the interval, or a day, or a week — never
 * less than the input's `quietFloorMs` (the longest quiet the recorder leaves on a healthy job,
 * below). With `runningSince` set: `running` until the action limit (30 minutes, as measured) and a
 * minute's slack, then `killed`. Else with no tick: `never` — measured from `watchedSince` (when
 * recording began for it) as from a last tick, so it carries `overdue` once that is late or stalled
 * (Ma157). Else, quiet *q* = now − lastTickAt (never negative):
 * `stalled` past `RUN_STALLED_FACTOR`·*E*, `late` past `RUN_LATE_FACTOR`·*E* (a fixed-time job:
 * past its next due time plus a twelfth of *E*, at most an hour), else `failed` if the last tick
 * failed or was killed, else `ok`. `nextAt` only for fixed-time schedules (ruling 17: an
 * interval's phase is set at deploy and can't be read). A schedule moved after the last tick (or
 * after `watchedSince`) is judged from when the move began to apply (`scheduleSince`, Ma250): the
 * thresholds and `nextAt` from there, the quiet still from the last tick.
 *
 * **Sparse recording** (B01-8b's fork 1): a cron recorded `sparse` writes a quiet tick only when it
 * is its first in its UTC hour, so a healthy one-minute job's `lastTickAt` can be an hour (and one
 * tick) old. Its input carries `quietFloorMs` = {@link CRON_SPARSE_QUIET_FLOOR_MS}
 * ({@link cronQuietFloorMs}, the one helper every read uses), and the rule reads *E* as at least
 * that: late past two hours of silence, stalled past ten. Failures and work are recorded as they
 * happen, so `failed` is as prompt as under `every`.
 *
 * Decay here is *confidence in the machinery*, never a claim about the ice (D3).
 */

import { RUN_LATE_FACTOR, RUN_STALLED_FACTOR } from './runLiveness';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/**
 * **Convex's limits on one action's run, as measured** — the one place they live; every window that
 * must outlast an action derives from these.
 *
 * Measured on dev (`agile-bee-397`) on 2026-12-17 (Ma27): a sleeping action in the default runtime
 * was killed at 30 minutes, one in a `"use node"` file at 25. **The docs say otherwise**: they give
 * a Node action 10 minutes (docs.convex.dev/production/state/limits, read 2026-12-14), and windows
 * in this repo were sized from 10 for both runtimes — too short for this deployment. (B01-8b-1 had
 * found the same 30 on a local backend: 1,800 s.)
 *
 * The cron rule takes the default runtime's limit, so a live action can never read killed; the
 * recorder's `begin` imports it, so the two can't disagree.
 */
export const CONVEX_ACTION_LIMIT_MS = 30 * MINUTE;
/** The measured limit on an action in a `"use node"` file (see {@link CONVEX_ACTION_LIMIT_MS}). */
export const CONVEX_NODE_ACTION_LIMIT_MS = 25 * MINUTE;
/** A running tick reads killed past the action limit and a minute's slack. */
export const CRON_KILLED_AFTER_MS = CONVEX_ACTION_LIMIT_MS + MINUTE;
/** A fixed-time job's grace past its due time: a twelfth of its period, at most this. */
export const CRON_FIXED_GRACE_MAX_MS = HOUR;
/**
 * How early a fixed-time job's tick may be stamped and still count as that due time's run: a tick
 * stamped a moment before its minute (a clock's jitter) is that run, never the one before it.
 */
export const CRON_EARLY_TICK_SLACK_MS = MINUTE;
/**
 * The longest a `sparse` job's healthy heartbeat goes unwritten: its quiet ticks are recorded once
 * a UTC hour.
 */
export const CRON_SPARSE_QUIET_FLOOR_MS = HOUR;

/** How the recorder writes a cron's quiet ticks (the registry's `record`, `cronJobs.ts`). */
export type CronRecord = 'every' | 'sparse';

/** How a cron's last tick ended (`cronHeartbeats.lastOutcome`; the Convex package's `CRON_OUTCOMES`). */
export type CronOutcome = 'ok' | 'worked' | 'failed' | 'killed';

/** What started a cron run (the Convex package's `CRON_TRIGGERS`). */
export type CronTrigger = 'cron' | 'manual';

/** A cron's schedule as the rule reads it: an interval in ms, or a fixed UTC time. */
export type CronSchedule =
  | { every: number }
  | { daily: { hourUTC: number; minuteUTC: number } }
  /**
   * Four fixed UTC times a day, six hours apart: `hourUTC` (0–5) is the first, then +6, +12, +18
   * (Retention's six-hourly prunes, D379).
   */
  | { sixHourly: { hourUTC: number; minuteUTC: number } }
  /** `dayOfWeek`: 0 is Sunday, as `Date.getUTCDay`. */
  | { weekly: { dayOfWeek: number; hourUTC: number; minuteUTC: number } };

export type CronLiveness =
  /**
   * Not run on this deployment (B07 §2.3, D465): a production-only job where the deployment doesn't
   * write shared data. Its dispatcher skips it unrecorded, so it is never late, stalled, failed or
   * killed here, whatever an old heartbeat says.
   */
  | { state: 'notRunHere' }
  /**
   * No tick recorded since recording began. With `since` (when recording began for this cron,
   * `watchedSince`), `nextAt` is its first due time after that and `overdue` says whether that time
   * and its grace have passed — `late`, then `stalled` by the same thresholds a ticking cron's quiet
   * reads by (Ma157) — so a cron that never runs doesn't read *not recorded yet* forever.
   */
  | {
      state: 'never';
      since?: number;
      nextAt?: number | null;
      overdue?: 'late' | 'stalled' | null;
    }
  /** An announcing action, inside the action limit. */
  | { state: 'running'; since: number }
  /** Began, never finished, past the limit. */
  | { state: 'killed'; since: number }
  | {
      state: 'failed' | 'late' | 'stalled' | 'ok';
      lastTickAt: number;
      /** now − lastTickAt, never negative (a clock ahead of the server reads 0). */
      quietMs: number;
      /** *E*: the period, never under the input's quiet floor. */
      expectedMs: number;
      /** Fixed-time schedules only; an interval's is `null` and never drawn. */
      nextAt: number | null;
    };

/** What the rule reads of a heartbeat (`cronHeartbeats`), and of its registry entry. */
export interface CronLivenessInput {
  /**
   * The job doesn't run on this deployment (B07 §2.3): the read sets it from the registry's mark and
   * the deployment (`machineryCrons.cronLivenessInputOf`). It wins over every other fact.
   */
  notRunHere?: boolean;
  lastTickAt?: number;
  lastOutcome?: CronOutcome;
  runningSince?: number;
  /**
   * What started the run that stamped `runningSince` (`cronHeartbeats.runningTrigger`, B01-8b-2,
   * Ma27 (b)); absent on a stamp from before it. The rule's verdict doesn't read it: a heartbeat
   * alone can't tell a long cron run from a dead one before the next tick, so `running` and `killed`
   * keep the age rule for both; a cron's earlier kill reaches the verdict through the next tick's
   * `begin`, which records it (`lastOutcome: 'killed'`). Carried so the card can say who started
   * the run on screen.
   */
  runningTrigger?: CronTrigger;
  /**
   * The longest quiet the recorder leaves on a healthy job ({@link cronQuietFloorMs}): *E* is never
   * less. Absent (or 0) for a job recorded every tick.
   */
  quietFloorMs?: number;
  /**
   * When recording began for this cron (`cronHeartbeats.watchedSince`, stamped once by the cron
   * records' daily tick for a registered cron with no heartbeat yet, Ma157). Read only while no tick
   * is recorded: the cron is quiet until its first due time after this, then late.
   */
  watchedSince?: number;
  /**
   * When the cron's current schedule began to apply, if that is after its last tick (or, never
   * ticked, after `watchedSince`) — a deploy that moved it (Ma250). The read resolves it
   * (`machineryCrons.cronLivenessInput`): the heartbeat's `scheduleChangedAt` once a change is seen,
   * or, before then, the latest instant the change is known to have landed after. Absent when the
   * cron was already overdue under its old schedule by then: the move earns a cron late before it
   * nothing, and it is judged from its last tick. The rule measures the quiet's thresholds from the later of the two, so a cron
   * isn't judged by a due time its new schedule never had; `quietMs` still counts from the last tick.
   */
  scheduleSince?: number;
}

/** An entry's quiet floor, from its recording mode: one helper, so every read agrees. */
export function cronQuietFloorMs(record: CronRecord): number {
  return record === 'sparse' ? CRON_SPARSE_QUIET_FLOOR_MS : 0;
}

/** A schedule's period: its interval, six hours, a day, or a week. */
export function cronSchedulePeriodMs(schedule: CronSchedule): number {
  if ('every' in schedule) return schedule.every;
  if ('sixHourly' in schedule) return SIX_HOURS;
  return 'daily' in schedule ? DAY : WEEK;
}

const SIX_HOURS = 6 * HOUR;

/** A six-hourly schedule's four UTC times, as `[hourUTC, minuteUTC]`, earliest first. */
export function sixHourlyTimes(at: { hourUTC: number; minuteUTC: number }): [number, number][] {
  return [0, 6, 12, 18].map((h) => [(at.hourUTC % 6) + h, at.minuteUTC]);
}

/**
 * A fixed-time schedule's first due time after `at` (a tick stamped up to
 * {@link CRON_EARLY_TICK_SLACK_MS} before its minute counts as that minute's); `null` for an
 * interval.
 */
export function cronNextDueAt(schedule: CronSchedule, at: number): number | null {
  if ('every' in schedule) return null;
  const after = at + CRON_EARLY_TICK_SLACK_MS;
  if ('sixHourly' in schedule) {
    const d = new Date(after);
    const { hourUTC, minuteUTC } = schedule.sixHourly;
    let due = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hourUTC % 6, minuteUTC);
    while (due <= after) due += SIX_HOURS;
    return due;
  }
  const fixed = 'daily' in schedule ? schedule.daily : schedule.weekly;
  const d = new Date(after);
  let due = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    fixed.hourUTC,
    fixed.minuteUTC,
  );
  if ('weekly' in schedule) {
    due += ((((schedule.weekly.dayOfWeek - d.getUTCDay()) % 7) + 7) % 7) * DAY;
    if (due <= after) due += WEEK;
  } else if (due <= after) {
    due += DAY;
  }
  return due;
}

const finite = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n);

export function cronLiveness(
  hb: CronLivenessInput,
  schedule: CronSchedule,
  now: number,
): CronLiveness {
  // Not run here: nothing it recorded, or failed to, says anything about this deployment.
  if (hb.notRunHere === true) return { state: 'notRunHere' };
  // A `runningSince` older than the last tick was left by a finish that didn't clear it: no run.
  if (finite(hb.runningSince) && !(finite(hb.lastTickAt) && hb.runningSince < hb.lastTickAt)) {
    const since = hb.runningSince;
    return now - since <= CRON_KILLED_AFTER_MS
      ? { state: 'running', since }
      : { state: 'killed', since };
  }
  if (!finite(hb.lastTickAt)) {
    if (!finite(hb.watchedSince)) return { state: 'never' };
    // Recording began for it at `watchedSince`: measured from there as from a last tick (Ma157).
    const since = hb.watchedSince;
    const quiet = overdueOf(hb, schedule, judgedFrom(hb, since), now);
    return { state: 'never', since, nextAt: quiet.nextAt, overdue: quiet.overdue };
  }
  const lastTickAt = hb.lastTickAt;
  const { expectedMs, nextAt, overdue } = overdueOf(hb, schedule, judgedFrom(hb, lastTickAt), now);
  const quietMs = Math.max(0, now - lastTickAt);
  const base = { lastTickAt, quietMs, expectedMs, nextAt };
  if (overdue !== null) return { state: overdue, ...base };
  if (hb.lastOutcome === 'failed' || hb.lastOutcome === 'killed') {
    return { state: 'failed', ...base };
  }
  return { state: 'ok', ...base };
}

/** Where the rule measures from: `from` (the last tick, or `watchedSince`), or a later schedule change. */
function judgedFrom(hb: Pick<CronLivenessInput, 'scheduleSince'>, from: number): number {
  return finite(hb.scheduleSince) && hb.scheduleSince > from ? hb.scheduleSince : from;
}

/**
 * Whether a cron measured from `from` under `schedule` is overdue at `at` (`late` or `stalled`, else
 * `null`): the rule's own thresholds, for the read and the recorder to ask whether a cron was
 * already overdue under its old schedule when a new one landed (Ma250).
 */
export function cronOverdueAt(
  schedule: CronSchedule,
  quietFloorMs: number,
  from: number,
  at: number,
): 'late' | 'stalled' | null {
  return overdueOf({ quietFloorMs }, schedule, from, at).overdue;
}

/**
 * **How overdue a cron is, measured from `from`** (its last tick, or — never ticked — when recording
 * began for it): `stalled` past {@link RUN_STALLED_FACTOR}·*E* of quiet, `late` past its next due time
 * and the grace (a fixed-time job) or past {@link RUN_LATE_FACTOR}·*E* (an interval), else `null`.
 * One rule for both, so a cron that has never run turns late by the thresholds a ticking one does.
 */
function overdueOf(
  hb: Pick<CronLivenessInput, 'quietFloorMs'>,
  schedule: CronSchedule,
  from: number,
  now: number,
): {
  quietMs: number;
  expectedMs: number;
  nextAt: number | null;
  overdue: 'late' | 'stalled' | null;
} {
  const floor = finite(hb.quietFloorMs) ? Math.max(0, hb.quietFloorMs) : 0;
  const expectedMs = Math.max(cronSchedulePeriodMs(schedule), floor);
  const quietMs = Math.max(0, now - from);
  const nextAt = cronNextDueAt(schedule, from);
  const base = { quietMs, expectedMs, nextAt };
  if (quietMs > RUN_STALLED_FACTOR * expectedMs) return { ...base, overdue: 'stalled' };
  const late =
    nextAt === null
      ? quietMs > RUN_LATE_FACTOR * expectedMs
      : now > nextAt + Math.min(expectedMs / 12, CRON_FIXED_GRACE_MAX_MS);
  return { ...base, overdue: late ? 'late' : null };
}
