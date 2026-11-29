/**
 * A cron's card state lives in core (`@skating/core`'s `cronJobState`), shared with the web; this
 * module re-exports it for the Convex readers.
 *
 * **Health's half (B01-8e, D356):** core's one state rule (`healthState`) reads a cron's liveness,
 * its last run, its open chain and its `HealthFacts`. What the server adds is the work each cron owns
 * — its failing and parked pieces, counted from small rows under {@link HEALTH_WORK_CAP} — and the
 * one place a read builds the rule's input ({@link cronHealth}), so Health's `summary` and the
 * Machinery lanes' tails can't read the same cron two ways.
 */

import {
  type CronLastRun,
  type CronLiveness,
  type CronOpenRun,
  type HealthInput,
  type HealthVerdict,
  healthState,
  worseHealth,
} from '@skating/core';
import type { QueryCtx } from '../_generated/server';
import type { FailingJob } from './enums';
import { ERASABLE, type Erasable } from './eraseClock';

export { cronJobAt, cronJobState, JOB_STATES, type JobState } from '@skating/core';

/**
 * The most of one cron's failing or parked work a read counts (it reads one more to tell): Health
 * says *20+*; the full count, to 200, stays on `recurringJobs.health`.
 */
export const HEALTH_WORK_CAP = 20;

/**
 * **Whose failing work is whose** (D357's *Whose parked work is whose*): each `jobFailures` job under
 * the cron that owns it — `recurringJobs`' own map, but for `photoRotation`, which names no registry
 * cron and counts under *sweep photo files*, its daily retrier. A test holds the two maps together.
 */
export const HEALTH_WORK_OF: Readonly<Record<FailingJob, string>> = {
  orphanPhotos: 'sweep orphan photos',
  weatherCells: 'reconcile weather cell registry',
  weatherGaps: 'repair weather archive gaps',
  standingRollover: 'demote inactive bodies at the rollover',
  hazardWeather: 'refresh hazard weather',
  nwsAlerts: 'refresh nws alerts',
  seasonWatch: 'watch for the imagery season to open',
  notifications: 'flush notification queue',
  prompts: 'prompt unreported skates',
  cards: 'sweep body summaries',
  finalizeDeletions: 'finalize account deletions',
  expiredExports: 'sweep expired exports',
  bodyGeo: 'compute body geometry facts',
  geoDrift: 'repair body geometry drift',
  geoMissing: 'find bodies missing geometry',
  lapses: 'reset lapsed suspensions',
  clerkMirror: 'reconcile clerk ban locks',
  inboxBackfill: 'repair inbox items drift',
  inboxRepair: 'repair inbox items drift',
  photoPurge: 'purge removed photos',
  photoRotation: 'sweep photo files',
  corpusTaskBackfill: 'repair corpus tasks drift',
  corpusTaskRepair: 'repair corpus tasks drift',
};

/** The parked work kept outside `jobFailures`, under the cron that owns it. */
export const ERASURE_CONTENT_CRON = 'erase withdrawn content';
export const ERASURE_SETTLE_CRON = 'settle photos erasure let go of';
export const LIBRARY_QUEUE_CRON = 'drain the bodies library queue';

/** One cron's work, counted: failing (still in its walk) and parked, each a floor once `capped`. */
export type CronWork = { failing: number; parked: number; capped: boolean };

export const NO_WORK: CronWork = { failing: 0, parked: 0, capped: false };

/** A count read with one past the cap: to the cap, and whether there were more. */
const counted = (n: number): { n: number; capped: boolean } => ({
  n: Math.min(n, HEALTH_WORK_CAP),
  capped: n > HEALTH_WORK_CAP,
});

/**
 * One `jobFailures` job's parked and failing pieces: two ranges of `by_job_parked`, each
 * `take(HEALTH_WORK_CAP + 1)` — parked with a lower bound (`gt(0)`: the index is not sparse, and
 * `undefined` sorts first), failing at `eq(undefined)`. Every row is small (ids, numbers, a class).
 */
export async function failingWorkOf(ctx: QueryCtx, job: FailingJob): Promise<CronWork> {
  const parked = await ctx.db
    .query('jobFailures')
    .withIndex('by_job_parked', (q) => q.eq('job', job).gt('parkedAt', 0))
    .take(HEALTH_WORK_CAP + 1);
  const failing = await ctx.db
    .query('jobFailures')
    .withIndex('by_job_parked', (q) => q.eq('job', job).eq('parkedAt', undefined))
    .take(HEALTH_WORK_CAP + 1);
  const p = counted(parked.length);
  const f = counted(failing.length);
  return { parked: p.n, failing: f.n, capped: p.capped || f.capped };
}

/**
 * The erasure's parked content (*erase withdrawn content*): each erasable table's `by_erase_parked`
 * range (`gt(0)`), read only until {@link HEALTH_WORK_CAP} + 1 in all — a content row can be heavy (a
 * report), so the reads stop at the cap across the tables, not per table.
 */
export async function erasureParkedOf(ctx: QueryCtx): Promise<CronWork> {
  let n = 0;
  for (const kind of Object.keys(ERASABLE) as Erasable[]) {
    const left = HEALTH_WORK_CAP + 1 - n;
    if (left <= 0) break;
    const rows = await ctx.db
      // Typed as one table: every erasable table has the same `by_erase_parked` index.
      .query(ERASABLE[kind] as 'reports')
      .withIndex('by_erase_parked', (q) => q.gt('eraseParkedAt', 0))
      .take(left);
    n += rows.length;
  }
  const c = counted(n);
  return { failing: 0, parked: c.n, capped: c.capped };
}

/** A queue's parked rows (`by_parked_queued`, `gt(0)`), to the cap. */
export async function queueParkedOf(
  ctx: QueryCtx,
  table: 'photoSettlementQueue' | 'bodyLibraryQueue',
): Promise<CronWork> {
  const rows = await ctx.db
    .query(table)
    .withIndex('by_parked_queued', (q) => q.gt('parkedAt', 0))
    .take(HEALTH_WORK_CAP + 1);
  const c = counted(rows.length);
  return { failing: 0, parked: c.n, capped: c.capped };
}

/** Two counts of one cron's work added, each held to the cap (`capped` once either passes it). */
export function addWork(a: CronWork, b: CronWork): CronWork {
  const failing = a.failing + b.failing;
  const parked = a.parked + b.parked;
  return {
    failing: Math.min(HEALTH_WORK_CAP, failing),
    parked: Math.min(HEALTH_WORK_CAP, parked),
    capped: a.capped || b.capped || failing > HEALTH_WORK_CAP || parked > HEALTH_WORK_CAP,
  };
}

/**
 * **The work the named crons own**, by cron: every `jobFailures` job whose owner is among them (two
 * small ranges each), and the erasure's and the library's parked work when theirs is. A cron with no
 * work is absent ({@link workOf} reads it as {@link NO_WORK}). Bounded: at most 46 `jobFailures`
 * ranges, 7 erasure ranges and 2 queue ranges, each at most {@link HEALTH_WORK_CAP} + 1 rows (the
 * erasure's across its tables).
 */
export async function cronWorkOf(
  ctx: QueryCtx,
  crons: readonly string[],
): Promise<Map<string, CronWork>> {
  const wanted = new Set(crons);
  const work = new Map<string, CronWork>();
  const add = (cron: string, w: CronWork) => work.set(cron, addWork(work.get(cron) ?? NO_WORK, w));
  for (const [job, cron] of Object.entries(HEALTH_WORK_OF) as [FailingJob, string][]) {
    if (wanted.has(cron)) add(cron, await failingWorkOf(ctx, job));
  }
  if (wanted.has(ERASURE_CONTENT_CRON)) add(ERASURE_CONTENT_CRON, await erasureParkedOf(ctx));
  if (wanted.has(ERASURE_SETTLE_CRON)) {
    add(ERASURE_SETTLE_CRON, await queueParkedOf(ctx, 'photoSettlementQueue'));
  }
  if (wanted.has(LIBRARY_QUEUE_CRON)) {
    add(LIBRARY_QUEUE_CRON, await queueParkedOf(ctx, 'bodyLibraryQueue'));
  }
  return work;
}

/** A cron's work from the map ({@link NO_WORK} when it owns none). */
export const workOf = (work: ReadonlyMap<string, CronWork>, cron: string): CronWork =>
  work.get(cron) ?? NO_WORK;

/**
 * **The rule's input for a cron** — the one place a server read builds it: the liveness at the
 * read's `now`, the last run (only a `refused` one moves the rule), the open chain, and the facts
 * (the heartbeat's streak and last failure; the work counted).
 */
export function healthInputOf(
  liveness: CronLiveness,
  lastRun: CronLastRun,
  open: CronOpenRun | null,
  heartbeat: { failStreak: number; lastFailedAt: number | null },
  work: CronWork,
): HealthInput {
  return {
    liveness,
    lastRun,
    open,
    facts: {
      failStreak: heartbeat.failStreak,
      lastFailedAt: heartbeat.lastFailedAt,
      parked: work.parked,
      failing: work.failing,
    },
  };
}

/** A cron's reading at `now` by core's one rule (`healthState`), from {@link healthInputOf}'s parts. */
export function cronHealth(now: number, ...parts: Parameters<typeof healthInputOf>): HealthVerdict {
  return healthState(healthInputOf(...parts), now);
}

/** The worst of a set of verdicts (core's `worseHealth`), `null` for none. */
export function worstHealth(verdicts: readonly HealthVerdict[]): HealthVerdict | null {
  let worst: HealthVerdict | null = null;
  for (const v of verdicts) worst = worst === null ? v : worseHealth(worst, v);
  return worst;
}
