/**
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
  nameKeysBackfill: 'repair corpus tasks drift',
  recurrencePass: 'recompute hazard recurrence at the rollover',
  featureMembers: 'retry parked recurring work',
  geoMarks: 'retry parked body geometry',
  peopleDrift: 'repair people rows drift',
  driveTimeZones: 'retry parked recurring work',
};

/**
 * The Clerk reconcile's one row of unfinished work (`clerkReconcile.RUN_KEY` is this): a run that
 * could not finish. Every other `clerkMirror` row is a lock the reconcile **repaired** — done work,
 * kept a week for the record (D277) — so Health counts this row alone as failing (Ma99).
 */
export const CLERK_UNFINISHED_KEY = '!run';

/**
 * **The jobs whose own walk retries their parked rows** — no person and no daily retry need to; so
 * their parked rows are still retrying, and Health counts them as failing (amber), never as parked
 * (red). The parking itself is left as the shared failure rule writes it (Ma102).
 *
 * - `inboxRepair`: the Inbox drift repair re-walks every open item each pass and every item each
 *   sweep, clearing a row the moment its item repairs, whatever its `parkedAt` says.
 * - `photoPurge` (D356 amended, B01-8g-1): *purge removed photos* moves a failed photo's clock a day
 *   on, and its daily walk reads the photo again when it comes due, parked or not.
 * - `orphanPhotos` (the same): *sweep orphan photos*' lap visits every photo past grace each day,
 *   parked or not, and clears the row when the photo is examined cleanly.
 *
 * `photoRotation` is not here: parking moves it from its watch's minutes to the daily retry, which is
 * the daily retry's shape, so its parked rows stay red. A failure that retries itself for weeks reads
 * amber for weeks (the founder's ruling on R6).
 */
export const RETRIED_BY_ITS_WALK: ReadonlySet<FailingJob> = new Set<FailingJob>([
  'inboxRepair',
  'photoPurge',
  'orphanPhotos',
]);

/** The parked work kept outside `jobFailures`, under the cron that owns it. */
export const ERASURE_CONTENT_CRON = 'erase withdrawn content';
export const ERASURE_SETTLE_CRON = 'settle photos erasure let go of';
export const LIBRARY_QUEUE_CRON = 'drain the bodies library queue';

/**
 * One cron's work, counted: failing (still in its walk) and parked, each a floor once `capped`.
 * `failingSince` (B01-8g-1a): when the oldest piece counted as failing first failed (`jobFailures`'
 * `firstFailedAt`, over the rows read: the oldest of those, once `capped`), or `null` with none.
 */
export type CronWork = {
  failing: number;
  parked: number;
  capped: boolean;
  failingSince: number | null;
};

export const NO_WORK: CronWork = { failing: 0, parked: 0, capped: false, failingSince: null };

/** The earlier of two times, either of which may be missing. */
const earlier = (a: number | null, b: number | null): number | null =>
  a === null ? b : b === null ? a : Math.min(a, b);

/** The oldest `firstFailedAt` among rows read, or `null` with none. */
const oldestOf = (rows: readonly { firstFailedAt: number }[]): number | null =>
  rows.reduce<number | null>((min, r) => earlier(min, r.firstFailedAt), null);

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
  return (await failingRowsOf(ctx, job)).work;
}

/** {@link failingWorkOf}, and its parked rows' oldest failure (for {@link healthWorkOf}). */
async function failingRowsOf(
  ctx: QueryCtx,
  job: FailingJob,
): Promise<{ work: CronWork; parkedSince: number | null }> {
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
  return {
    work: {
      parked: p.n,
      failing: f.n,
      capped: p.capped || f.capped,
      failingSince: oldestOf(failing),
    },
    parkedSince: oldestOf(parked),
  };
}

/**
 * **One `jobFailures` job's work as Health reads it** — {@link failingWorkOf}, but for the two jobs
 * whose rows aren't all unfinished work: the Clerk reconcile counts only its unfinished-run row
 * ({@link CLERK_UNFINISHED_KEY}, one point read; its repairs are done work), and a job its own walk
 * retries ({@link RETRIED_BY_ITS_WALK}) counts its parked rows as failing.
 */
export async function healthWorkOf(ctx: QueryCtx, job: FailingJob): Promise<CronWork> {
  if (job === 'clerkMirror') {
    const unfinished = await ctx.db
      .query('jobFailures')
      .withIndex('by_job_key', (q) => q.eq('job', job).eq('key', CLERK_UNFINISHED_KEY))
      .first();
    return {
      failing: unfinished === null ? 0 : 1,
      parked: 0,
      capped: false,
      failingSince: unfinished?.firstFailedAt ?? null,
    };
  }
  const { work: w, parkedSince } = await failingRowsOf(ctx, job);
  if (!RETRIED_BY_ITS_WALK.has(job)) return w;
  const failing = w.failing + w.parked;
  return {
    failing: Math.min(HEALTH_WORK_CAP, failing),
    parked: 0,
    capped: w.capped || failing > HEALTH_WORK_CAP,
    failingSince: earlier(w.failingSince, parkedSince),
  };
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
  return { failing: 0, parked: c.n, capped: c.capped, failingSince: null };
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
  return { failing: 0, parked: c.n, capped: c.capped, failingSince: null };
}

/** Two counts of one cron's work added, each held to the cap (`capped` once either passes it). */
export function addWork(a: CronWork, b: CronWork): CronWork {
  const failing = a.failing + b.failing;
  const parked = a.parked + b.parked;
  return {
    failing: Math.min(HEALTH_WORK_CAP, failing),
    parked: Math.min(HEALTH_WORK_CAP, parked),
    capped: a.capped || b.capped || failing > HEALTH_WORK_CAP || parked > HEALTH_WORK_CAP,
    failingSince: earlier(a.failingSince, b.failingSince),
  };
}

/**
 * **The work the named crons own**, by cron: every `jobFailures` job whose owner is among them (two
 * small ranges each, as {@link healthWorkOf} reads them), and the erasure's and the library's parked
 * work when theirs is. A cron with no work is absent ({@link workOf} reads it as {@link NO_WORK}).
 * Bounded: at most 56 `jobFailures` ranges and the Clerk reconcile's one point read, 7 erasure ranges
 * and 2 queue ranges, each at most {@link HEALTH_WORK_CAP} + 1 rows (the erasure's across its tables).
 */
export async function cronWorkOf(
  ctx: QueryCtx,
  crons: readonly string[],
): Promise<Map<string, CronWork>> {
  const wanted = new Set(crons);
  const work = new Map<string, CronWork>();
  const add = (cron: string, w: CronWork) => work.set(cron, addWork(work.get(cron) ?? NO_WORK, w));
  for (const [job, cron] of Object.entries(HEALTH_WORK_OF) as [FailingJob, string][]) {
    if (wanted.has(cron)) add(cron, await healthWorkOf(ctx, job));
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

/**
 * Pieces of one job's work that fail the same way, counted together: what they are, why the last try
 * failed (its class), and how long it has gone on. Never an id or a name.
 */
export type CronWorkGroup = {
  what: FailingJob;
  errorClass: string;
  /** Out of tries, as Health counts it; else still being tried. */
  parked: boolean;
  count: number;
  /** There are more than were read, so the count is a floor. */
  capped: boolean;
  /** The most failures in a row among them. */
  attempts: number;
  /** When the first of them first failed, and when the newest last did. */
  since: number;
  lastAt: number;
};

/**
 * One job's parked or failing rows, to one past the cap. The Clerk reconcile's is its one unfinished
 * row, by its key: its repairs are done work, and a week of them could fill the range and hide it.
 */
async function workRowsOf(ctx: QueryCtx, job: FailingJob, range: 'parked' | 'failing') {
  if (job === 'clerkMirror') {
    const row =
      range === 'failing'
        ? await ctx.db
            .query('jobFailures')
            .withIndex('by_job_key', (q) => q.eq('job', job).eq('key', CLERK_UNFINISHED_KEY))
            .first()
        : null;
    return row === null ? [] : [row];
  }
  return await ctx.db
    .query('jobFailures')
    .withIndex('by_job_parked', (q) =>
      range === 'parked'
        ? q.eq('job', job).gt('parkedAt', 0)
        : q.eq('job', job).eq('parkedAt', undefined),
    )
    .take(HEALTH_WORK_CAP + 1);
}

/**
 * **What a cron's failing and parked work is, and why** — the rows {@link healthWorkOf} counts, by the
 * same rules (the Clerk reconcile's one row; a job its own walk retries is never parked), grouped by
 * job, class and standing: parked first, then the longest failing. Only the work kept in `jobFailures`:
 * the erasure's and the library's are listed on their own pages. Same bounds as {@link cronWorkOf}.
 */
export async function workGroupsOf(
  ctx: QueryCtx,
  cron: string,
): Promise<{ groups: CronWorkGroup[]; capped: boolean }> {
  const groups = new Map<string, CronWorkGroup>();
  let capped = false;
  for (const [job, owner] of Object.entries(HEALTH_WORK_OF) as [FailingJob, string][]) {
    if (owner !== cron) continue;
    for (const range of ['parked', 'failing'] as const) {
      const rows = await workRowsOf(ctx, job, range);
      const over = rows.length > HEALTH_WORK_CAP;
      if (over) capped = true;
      for (const row of rows.slice(0, HEALTH_WORK_CAP)) {
        const parked = range === 'parked' && !RETRIED_BY_ITS_WALK.has(job);
        const key = `${job}:${parked}:${row.errorClass}`;
        const g = groups.get(key);
        groups.set(key, {
          what: job,
          errorClass: row.errorClass,
          parked,
          count: (g?.count ?? 0) + 1,
          capped: over || g?.capped === true,
          attempts: Math.max(g?.attempts ?? 0, row.attempts),
          since: Math.min(g?.since ?? row.firstFailedAt, row.firstFailedAt),
          lastAt: Math.max(g?.lastAt ?? row.lastFailedAt, row.lastFailedAt),
        });
      }
    }
  }
  return {
    groups: [...groups.values()].sort(
      (a, b) => Number(b.parked) - Number(a.parked) || a.since - b.since,
    ),
    capped,
  };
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
  heartbeat: {
    failStreak: number;
    lastFailedAt: number | null;
    chainFailStreak?: number;
    lastOkAt?: number | null;
    chainNewestAt?: number | null;
  },
  work: CronWork,
): HealthInput {
  return {
    liveness,
    lastRun,
    open,
    facts: {
      failStreak: heartbeat.failStreak,
      lastFailedAt: heartbeat.lastFailedAt,
      ...(heartbeat.chainFailStreak !== undefined && {
        chainFailStreak: heartbeat.chainFailStreak,
      }),
      ...(heartbeat.lastOkAt !== undefined && { lastOkAt: heartbeat.lastOkAt }),
      ...(heartbeat.chainNewestAt !== undefined && { chainNewestAt: heartbeat.chainNewestAt }),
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
