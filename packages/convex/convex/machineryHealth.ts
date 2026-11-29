/**
 * **Machinery › Health's reads and its one write** (B01-8e, D356–D358): every cron's reading by core's
 * one state rule (`healthState`), seven days of trouble from the day rollup (`cronDays`), the quotas
 * still metered without dollars, and *Run now* for the six crons with no page of their own.
 *
 * Reads are gated `machinery.read`; a clock-taking read takes the caller's `now` on Machinery's
 * ten-minute read clock (core's `machineryReadClock`), and the web paces every read whose rows churn
 * (`usePacedRead`, ten minutes). **Heartbeats only** (D358): `summary` reads one heartbeat per cron,
 * a last run only where the heartbeat's last tick worked (a refused run is *retried*), and its work
 * counts capped at {@link HEALTH_WORK_CAP}; nothing here reads a corpus table.
 *
 * Open-Meteo's meter stays `machineryWeather.meterToday` and `meterHistory`, which Health reuses as
 * the Weather page does; `meters` adds ORS and Fly.
 *
 * Every function below is a PLACEHOLDER from the B01-8e-1 seams, answering the final shapes empty
 * (the reads) or refusing (the write) until the server slice builds them.
 */

import {
  type CronLastRun,
  type CronLivenessInput,
  type CronSchedule,
  callerNow,
  type HealthFacts,
  type HealthFamily,
  type HealthVerdict,
  MACHINERY_READ_AHEAD_MS,
  MACHINERY_READ_SLACK_MS,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { type CronPipeline, type CronRecordMode, HEALTH_RUNNABLE } from './cronJobs';
import { requireCapability } from './lib/auth';
import { literals } from './lib/validators';
import type { RunChainView } from './machineryCrons';

/**
 * The most of one cron's failing or parked work `summary` counts (it reads one more to tell): Health
 * says *20+*; the full count, to 200, stays on `recurringJobs.health`.
 */
export const HEALTH_WORK_CAP = 20;

/** Days of rollup `week` reads, before the day it is asked for. */
export const HEALTH_WEEK_DAYS = 7;

/** Days of the ORS meter's history `meters` reads, before today. */
export const HEALTH_METER_DAYS = 14;

// ── The views ──────────────────────────────────────────────────────────────────────────────────

/** One cron as Health, the lanes and the Overview read it. */
export type HealthCronView = {
  /** The registry name (`cronJobs.ts`). */
  job: string;
  /** Core's `healthTitleOf`. */
  title: string;
  /** Core's `HEALTH_FAMILY_OF`: the Machinery page it belongs to. */
  family: HealthFamily;
  /** The registry's finer label. */
  pipeline: CronPipeline;
  schedule: CronSchedule;
  record: CronRecordMode;
  /** Core's `cronLiveness` inputs, so the web re-reads the verdict on its own clock. */
  inputs: CronLivenessInput;
  /** The rule's other inputs: the heartbeat's streak and last failure, the job's work counted. */
  facts: HealthFacts;
  /** A work count reached {@link HEALTH_WORK_CAP}: `parked` and `failing` are floors (*20+*). */
  capped: boolean;
  /** The last run, read only when the heartbeat's last tick worked; else `null`. */
  lastRun: CronLastRun;
  lastOkAt: number | null;
  /** The heartbeat's last error (trimmed to 500 characters by the recorder), or `null`. */
  lastError: string | null;
  /** A chained job's open run (the weather chains), for core's `cronOpenRunAt`; else `null`. */
  openRun: { startedAt: number; chain: RunChainView } | null;
  /** Core's `healthState` at {@link HealthSummaryView.answeredAt}. */
  verdict: HealthVerdict;
};

/**
 * **Every cron, read once** — what the Machinery frame (the lamp, the lane's tail, the rail badge) and
 * the Overview's card both mount.
 */
export type HealthSummaryView = {
  /** The `now` the verdicts were read at (the read clock's): the lamp's *As of*. */
  answeredAt: number;
  /** All 53, in the registry's order. */
  crons: HealthCronView[];
  /** Crons running at `answeredAt` (an announcing action inside the action limit, an open chain). */
  running: { job: string; since: number }[];
  /** Core's `healthCounts` over the verdicts: *Needs a hand* (red) and *Retrying on its own* (amber). */
  counts: { needsHand: number; retrying: number };
};

/** One cron's trouble on one day of the bars. */
export type HealthDayJobView = {
  job: string;
  /** Red when it failed and stayed failed, was killed, or stalled that day; amber otherwise. */
  tone: 'red' | 'amber';
  failed: number;
  killed: number;
  /** Failures a good tick followed the same day. */
  recovered: number;
  lateSpells: number;
  stalledSpells: number;
};

/**
 * One bar: `red` counts the crons drawn red that day and the laptop's failed or stalled runs;
 * `amber` the crons drawn amber (late spells, failures that recovered on their own). The tooltip
 * names `jobs`.
 */
export type HealthDayView = {
  /** The UTC midnight. */
  day: number;
  red: number;
  amber: number;
  jobs: HealthDayJobView[];
  local: { failed: number; stalled: number };
};

export type HealthWeekView = {
  /** The rolled-up days before the asked day, oldest first; a day the rollup hasn't reached is absent. */
  days: HealthDayView[];
  /** The asked day, live: its failed and killed runs so far (late and stalled come from `summary`). */
  today: HealthDayView;
  /** The newest day rolled up, or `null` before the first rollup. */
  rolledUpThrough: number | null;
};

export type HealthMetersView = {
  /** In-app drive-time requests to OpenRouteService (`externalApiCalls`, provider `ors`), per UTC day. */
  ors: { today: number; history: { day: number; calls: number }[] };
  /** The season's cut machine-minutes (`imageryCounts.machineMs`); `null` with no season counted. */
  fly: { season: string | null; machineMinutes: number | null };
};

/** A *Run now* press, recorded: its audit row. */
export type HealthReceipt = { actionId: Id<'moderationActions'> };

// ── The reads (PLACEHOLDER) ────────────────────────────────────────────────────────────────────

/**
 * PLACEHOLDER (B01-8e-1 seams): answers no crons until the server slice reads them — per registry
 * entry one heartbeat (`by_job`), its last run only where the last tick worked, its work from
 * `jobFailures` (`by_job_key`, `take(HEALTH_WORK_CAP + 1)` per owning failing job) and the erasure
 * and library parked reads, each bounded; the weather chains' open runs. On the read clock.
 */
export const summary = query({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<HealthSummaryView> => {
    await requireCapability(ctx, 'machinery.read');
    const now = callerNow(args.now, Date.now(), MACHINERY_READ_SLACK_MS, MACHINERY_READ_AHEAD_MS);
    return { answeredAt: now, crons: [], running: [], counts: { needsHand: 0, retrying: 0 } };
  },
});

/**
 * PLACEHOLDER (B01-8e-1 seams): no days until the server slice reads them — the
 * {@link HEALTH_WEEK_DAYS} `cronDays` rows before `day` (`by_day`, one range), and today's failed and
 * killed runs (`by_job_outcome_started` from `day`, bounded per cron). Day-keyed: no clock.
 */
export const week = query({
  args: { day: v.number() },
  handler: async (ctx, args): Promise<HealthWeekView> => {
    await requireCapability(ctx, 'machinery.read');
    return {
      days: [],
      today: { day: args.day, red: 0, amber: 0, jobs: [], local: { failed: 0, stalled: 0 } },
      rolledUpThrough: null,
    };
  },
});

/**
 * PLACEHOLDER (B01-8e-1 seams): nothing metered until the server slice reads it — ORS's rows for
 * `day` and the {@link HEALTH_METER_DAYS} before it (`by_provider_day`, one range), and the current
 * season's `imageryCounts` row. Day-keyed: no clock.
 */
export const meters = query({
  args: { day: v.number() },
  handler: async (ctx, _args): Promise<HealthMetersView> => {
    await requireCapability(ctx, 'machinery.read');
    return { ors: { today: 0, history: [] }, fly: { season: null, machineMinutes: null } };
  },
});

// ── The write (PLACEHOLDER) ────────────────────────────────────────────────────────────────────

/** The refusal the seam's *Run now* throws until the server slice builds the press. */
export const RUN_NOW_NOT_BUILT = 'Run now isn’t ready yet.';

/**
 * *Run now* for one of `HEALTH_RUNNABLE` (the validator takes no other name), `machinery.crons`
 * (admin-only). Built, it refuses with one sentence each (a toast): nothing parked for the job; a
 * fixed-time job within half an hour of its next run (core's `runNowDueSoonRefusal`, Ma51); a run of
 * the job already going; the metrics rollup run in the last ten minutes. Otherwise one audit row
 * (`run_cron` on `cronJob`) and the dispatcher with `trigger: 'manual'` and the presser. No inverse.
 *
 * PLACEHOLDER (B01-8e-1 seams): the gate is real; the press refuses until the server slice builds it.
 */
export const runNow = mutation({
  args: { job: literals(HEALTH_RUNNABLE) },
  handler: async (ctx, _args): Promise<HealthReceipt> => {
    await requireCapability(ctx, 'machinery.crons');
    throw new ConvexError(RUN_NOW_NOT_BUILT);
  },
});
