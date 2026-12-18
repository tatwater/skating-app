/**
 * **The cron backbone's own jobs** (D343, D347, B01-8b).
 *
 * - `prune` — the retention sweep, itself a registered cron (daily, recorded like any other): each
 *   backbone table's `by_keep_until` range below now (`cronTicks`, `cronRuns`, and the cron lines of
 *   `runEvents`, read with `gt('keepUntil', 0)` as the floor, since an import run's lines carry none
 *   and must never be swept), {@link PRUNE_PAGE} deletes a pass, one table a pass, self-continuing.
 *   It reads the front of the due range each pass (a deleted row leaves it), so it needs no cursor
 *   and paginates nothing.
 * - **the day rollup** (B01-8e, D358) — inside `prune`'s own tick only (the call with no `table`; never
 *   a continuation), before its first pass: every UTC day from the newest rolled-up day + 1 through
 *   yesterday, at most {@link ROLLUP_DAYS_MAX} a tick and never older than that, one `cronDays` row a
 *   day ({@link rollupDay}). Bounded `take()`s only, so the execution keeps its one-`.paginate()`
 *   rule (it has none); it deletes nothing it reads (ticks keep 35 days). A rollup that throws is
 *   caught and counted on prune's run (`rollupFailed`), never thrown, so pruning never stops for it;
 *   before each day it checks the transaction's headroom ({@link ROLLUP_HEADROOM}) and stops short
 *   rather than reach a limit (which no catch could take back).
 *   Each counted cron's work that day goes in its own field (`cronDays.work`, B01-8g, D376; {@link
 *   dayWorkOf}), never in `jobs`, which only trouble may enter: Health's bars count every entry.
 * - **dead chains closed** (Ma93) — scheduled by `prune`'s own tick, in a transaction of its own
 *   (`cronRuns.sweepStoppedChains`): each chained job's open run that has stopped is closed `killed`
 *   (a few `by_job_started` ranges), so the runs list says *cut off* the next morning rather than at
 *   the job's next run, and a chain stepping meanwhile conflicts only with the sweep.
 * - **when recording began** (Ma157) — inside `prune`'s own tick too: a registered cron with no
 *   heartbeat is stamped `watchedSince` (`cronRuns.watchUnrecordedCrons`), one point read a cron,
 *   so a cron that never runs turns late once its first due time after the stamp has passed.
 * - `copyImageryRuns` — the one-shot backfill carrying `imageryRuns`' history into `cronRuns` under
 *   each row's cron name, so a cron's runs drawer begins where the Seasons panel's did. Dry run
 *   first; {@link COPY_PAGE} rows a pass (one `.paginate()`), self-continuing, its totals carried
 *   and logged at the end; idempotent by `cronRuns.copiedFrom` (a copy is looked for among the
 *   job's runs at the same start, one `eq`, `eq` range).
 */

import {
  aerialAbandoned,
  CRON_FIXED_GRACE_MAX_MS,
  CRON_TICK_CODES,
  type CronCountSpec,
  type CronSchedule,
  cronNextDueAt,
  cronQuietFloorMs,
  cronSchedulePeriodMs,
  type FamilyDayWork,
  RUN_LATE_FACTOR,
  RUN_STALLED_FACTOR,
  runLiveness,
  unpackTick,
} from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, type MutationCtx, type QueryCtx } from './_generated/server';
import {
  CRON_JOBS,
  CRON_RETENTION,
  type CronJobEntry,
  cronRunsHere,
  cronScheduleOf,
  SEASON_CRON_RETENTION,
} from './cronJobs';
import { watchUnrecordedCrons } from './cronRuns';
import { IMAGERY_CRON_JOBS } from './imageryLive';
import {
  cronDayCountingSince,
  cronDayWorkOf,
  dayWhollyCounted,
  isDayCounted,
  isDayCountedFamily,
} from './lib/cronDayCounts';
import { literals } from './lib/validators';
import { FAMILY_COUNTED } from './machineryFamily';
import { aerialFactsOf } from './machineryRuns';

const DAY_MS = 86_400_000;

/** Rows a prune pass deletes: each delete reads its row (a range), so 500 is ~500 of 4,096. */
export const PRUNE_PAGE = 500;

/**
 * A table whose rows are heavy reads fewer a pass, so one pass stays under half a transaction (D416):
 * a going-dormant page is up to ~314 KB (500 entries at their worst), so 16 of them read ~5 MB.
 */
export const PRUNE_PAGE_OF: Readonly<Partial<Record<string, number>>> = {
  rolloverDormantPages: 16,
};
/** Rows a copy pass reads: each also reads the job's runs at its start, one small range. */
export const COPY_PAGE = 100;

/**
 * The tables `prune` sweeps, in the order it sweeps them (`cronDays` since B01-8e; Notifications' day
 * counter and staff mail since B01-8g-2; the send log of mail a person gets since B08; the metrics
 * rollup's link records since B01-8h-1; the standing walks' going-dormant pages since B01-8h-2; the
 * four last families' day counter since B01-8i; reports no fold reached since D407, a backstop
 * swept last: a folded report is deleted as it is folded). Each keeps a required `keepUntil` and a
 * `by_keep_until`.
 */
export const PRUNED_TABLES = [
  'cronTicks',
  'cronRuns',
  'runEvents',
  'cronDays',
  'notificationDays',
  'staffEmails',
  'sentEmails',
  'metricRollupLinks',
  'rolloverDormantPages',
  'cronDayCounts',
  'cronRunReports',
] as const;
type PrunedTable = (typeof PRUNED_TABLES)[number];

/** What a prune pass did. */
export type PruneResult = {
  deleted: number;
  more: boolean;
  /**
   * The recorder's report: a pass that deleted something did work, as did the tick's rollup when it
   * wrote a day or failed. The tick's own call adds `rollupDays` and `rollupFailed` to the counts.
   */
  cronReport: { worked: boolean; counts: Record<string, number>; detail?: string };
};

// ── The day rollup (B01-8e, D358) ───────────────────────────────────────────────────────────────

/** The most days one tick rolls up, and how far back it reaches: Health's bars read seven. */
export const ROLLUP_DAYS_MAX = 7;
/** A day's tick rows for one job: 24 hour rows at most (a day row is one), and slack for neither. */
export const ROLLUP_ROWS_PER_JOB = 26;
/** The import runs a day's laptop count reads (`by_started`), newest first. */
export const ROLLUP_LOCAL_RUNS = 200;

/**
 * A laptop run the day's bar counts as failed: it closed failed or a person marked it failed. One
 * rule for the rollup and for `machineryHealth.week`'s live today, so a day reads the same before and
 * after it is rolled up.
 */
export const isLocalFailure = (run: Pick<Doc<'importRuns'>, 'status' | 'markedFailed'>): boolean =>
  run.status === 'failed' || run.markedFailed !== undefined;
/** How long a `cronDays` row is kept: as long as the ticks it is made from. */
export const ROLLUP_KEEP_DAYS = CRON_RETENTION.tickDays;
/**
 * **The crons whose day the rollup counts, and their specs** (B01-8g, D376): every family page's
 * counted crons (`machineryFamily.FAMILY_COUNTED`), flattened — Retention's seventeen, Notifications'
 * and Analytics' own, and since B01-8i the four last families' eighteen.
 */
export const ROLLUP_COUNTED: ReadonlyMap<string, CronCountSpec> = new Map(
  Object.values(FAMILY_COUNTED).flatMap((specs) => Object.entries(specs ?? {})),
);
/** The families whose work a rolled-up day holds (`cronDays.counted`, B01-8i). */
export const COUNTED_FAMILIES: readonly string[] = Object.keys(FAMILY_COUNTED);
/**
 * A counted cron's run rows the rollup sums in a day (one more is read, to know it was capped): an
 * hourly cron's 24 and as much again. A day past it is kept `capped`, its counts a floor.
 */
export const ROLLUP_RUNS_PER_JOB = 48;
/** A run row's size the headroom allows for (counts, causes, a detail line): generous. */
const RUN_ROW_BYTES = 2 * 1024;
/** Counted crons whose day the rollup reads from their day counter: one small row each (B01-8i). */
const DAY_COUNTED = [...ROLLUP_COUNTED.keys()].filter(isDayCounted).length;
/** Counted crons whose day the rollup sums from their run rows. */
const RUN_COUNTED = ROLLUP_COUNTED.size - DAY_COUNTED;

/**
 * What must be left of the transaction before a day is rolled up: one day's worst read (58 jobs × 2
 * ranges and a heartbeat's point read, D407, ≤ 58 × 27 tick rows of ≤ ~3 KB, 200 import runs of ≤ ~8 KB; and since B01-8g, a run range
 * for each counted cron, ≤ {@link ROLLUP_RUNS_PER_JOB} + 1 rows of ≤ ~2 KB: 17 ranges, 833 rows,
 * ~1.7 MB for Retention; since B01-8i a day-counted cron's one counter row instead) with room to spare, and the pass after it (500 deletes, each a read). Below
 * it the tick stops rolling and says so; the next tick goes on from the newest day written.
 */
export const ROLLUP_HEADROOM = {
  // And the day counting began on (one range, one row).
  databaseQueries: 401 + ROLLUP_COUNTED.size,
  documentsRead: 3_001 + RUN_COUNTED * (ROLLUP_RUNS_PER_JOB + 1) + DAY_COUNTED,
  bytesRead:
    8 * 1024 * 1024 +
    RUN_COUNTED * (ROLLUP_RUNS_PER_JOB + 1) * RUN_ROW_BYTES +
    DAY_COUNTED * RUN_ROW_BYTES,
  documentsWritten: 600,
} as const;

/** One cron's trouble on one day, as `cronDays.jobs` stores it. */
export type DayJob = Doc<'cronDays'>['jobs'][number];

/** The two thresholds a quiet gap after a tick at `a` crosses: late, then stalled (core's rule). */
export function spellThresholds(
  schedule: CronSchedule,
  quietFloorMs: number,
  a: number,
): { lateAt: number; stallAt: number } {
  const expectedMs = Math.max(cronSchedulePeriodMs(schedule), quietFloorMs);
  const nextAt = cronNextDueAt(schedule, a);
  return {
    lateAt:
      nextAt === null
        ? a + RUN_LATE_FACTOR * expectedMs
        : nextAt + Math.min(expectedMs / 12, CRON_FIXED_GRACE_MAX_MS),
    stallAt: a + RUN_STALLED_FACTOR * expectedMs,
  };
}

/**
 * The jobs that hold back after a failure (fork 10's `heldBack`: the imagery pump inside its
 * thirty-minute backoff writes quiet `ok` ticks): for these, only a tick that did work recovers a
 * failure in the day rollup.
 */
export const RECOVERS_ONLY_BY_WORK: ReadonlySet<string> = new Set([IMAGERY_CRON_JOBS.pump]);

/**
 * **One cron's day, from its ticks** (pure): `ticks` are that day's (any order), `before` the last
 * tick before the day (`null`: none recorded — a new job, or recording not begun — so no spell
 * precedes its first tick). Counts failed and killed ticks, the failures a good tick followed the
 * same day (`recovered`), and the quiet spells: each gap between ticks (and from the last one to the
 * day's end) past core's late threshold is a late spell, past the stalled one a stalled spell
 * instead, each with its length past the threshold that falls inside the day — so a spell running
 * over midnight counts on each day it covers, by the part on that day. `null` when there is nothing
 * to count.
 *
 * `quietRecovers` false (a job that holds back after a failure, {@link RECOVERS_ONLY_BY_WORK}): only
 * a tick that did work counts a failure recovered — its quiet ticks inside a backoff are stored as
 * plain `ok` ticks, and a day of backing off must not read as a recovery that never happened.
 *
 * `judgeTail` false (a production-only job on a deployment that doesn't write shared data, B07
 * §2.3): the quiet from the last tick to the day's end is not judged — every gap between ticks
 * still is, so a late or stalled spell before the switch keeps its count.
 *
 * `scheduleChangedAt` (D407): when the cron's schedule was seen to change (the heartbeat's). The gap
 * from the last tick before it to the next tick is judged from the change, not from that tick: the
 * thresholds are the new schedule's, and the tick they would want from the old tick was due before
 * the new schedule was deployed. A cron that never ticks again after the change still reads late,
 * then stalled, from the new schedule's first due time after it (on dev, 4 Dec: the
 * two Analytics prunes moved from every 24 hours to 06:50 and 06:55 by a deploy after 06:50 on 3 Dec,
 * and their on-time first ticks read late against a 3 Dec tick they could never have had).
 */
export function dayJobOf(
  job: string,
  schedule: CronSchedule,
  quietFloorMs: number,
  day: number,
  before: number | null,
  ticks: readonly { at: number; code: number }[],
  quietRecovers = true,
  scheduleChangedAt: number | null = null,
  judgeTail = true,
): DayJob | null {
  const end = day + DAY_MS;
  const inDay = ticks.filter((t) => t.at >= day && t.at < end).sort((a, b) => a.at - b.at);
  let failed = 0;
  let killed = 0;
  let recovered = 0;
  let pending = 0;
  for (const t of inDay) {
    if (t.code === CRON_TICK_CODES.failed || t.code === CRON_TICK_CODES.killed) {
      if (t.code === CRON_TICK_CODES.failed) failed++;
      else killed++;
      pending++;
    } else if (quietRecovers || t.code !== CRON_TICK_CODES.ok) {
      recovered += pending;
      pending = 0;
    }
  }
  let lateSpells = 0;
  let lateMs = 0;
  let stalledSpells = 0;
  let stalledMs = 0;
  const points = [...(before !== null && before < day ? [before] : []), ...inDay.map((t) => t.at)];
  // At the tick rows' precision (whole seconds, `packTick`): a change stamped by a tick at 06:50:02.123
  // is that tick, which the row keeps as 06:50:02.
  const changedAt = scheduleChangedAt === null ? null : Math.floor(scheduleChangedAt / 1000) * 1000;
  for (let i = 0; i < points.length; i++) {
    const next = i + 1 < points.length ? (points[i + 1] as number) : null;
    // A job that no longer runs here: the quiet after its last tick is the switch, never a spell.
    if (next === null && !judgeTail) continue;
    const b = next ?? end;
    // The gap across a change of schedule (its next tick, if any, at or after the change) is judged
    // from the change: the new schedule's first due time after it, never one before it.
    const across =
      changedAt !== null &&
      (points[i] as number) < changedAt &&
      (next ?? Number.POSITIVE_INFINITY) >= changedAt;
    const a = across ? (changedAt as number) : (points[i] as number);
    const { lateAt, stallAt } = spellThresholds(schedule, quietFloorMs, a);
    const clip = (from: number, to: number) => Math.max(0, Math.min(to, end) - Math.max(from, day));
    const stalled = clip(stallAt, b);
    if (stalled > 0) {
      stalledSpells++;
      stalledMs += stalled;
      continue;
    }
    const late = clip(lateAt, Math.min(b, stallAt));
    if (late > 0) {
      lateSpells++;
      lateMs += late;
    }
  }
  if (failed + killed + lateSpells + stalledSpells === 0) return null;
  return { job, failed, killed, recovered, lateSpells, lateMs, stalledSpells, stalledMs };
}

/**
 * **One counted cron's work on one day** (pure; B01-8g, D376): `worked` is the day's ticks that
 * changed something (the tick strip's `worked` code); `runs` its run rows read (the rollup reads one
 * past {@link ROLLUP_RUNS_PER_JOB}: more than that is `capped` and only the first are summed); `counts`
 * the summed counts under the spec's keys only. `null` when the cron neither worked nor ran — the
 * rollup keeps an entry only for a cron that did something.
 */
export function dayWorkOf(
  job: string,
  spec: CronCountSpec,
  worked: number,
  runs: readonly { counts?: Readonly<Record<string, number>> }[],
  cap: number = ROLLUP_RUNS_PER_JOB,
): FamilyDayWork | null {
  const summed = runs.slice(0, cap);
  if (worked === 0 && summed.length === 0) return null;
  const counts: Record<string, number> = {};
  for (const run of summed) {
    for (const key of spec.keys) {
      const n = run.counts?.[key];
      if (typeof n === 'number' && Number.isFinite(n)) counts[key] = (counts[key] ?? 0) + n;
    }
  }
  return { job, worked, runs: summed.length, counts, capped: runs.length > cap };
}

/** The ticks of a job's rows, unpacked to instants. */
function ticksOf(rows: readonly Doc<'cronTicks'>[]): { at: number; code: number }[] {
  const out: { at: number; code: number }[] = [];
  for (const row of rows) {
    for (const packed of row.ticks) {
      const { offsetSec, code } = unpackTick(packed);
      out.push({ at: row.bucketStart + offsetSec * 1000, code });
    }
  }
  return out;
}

/**
 * **Roll up one UTC day** into a `cronDays` row: per registry cron, the day's tick rows
 * (`by_job_bucket`, one range, ≤ {@link ROLLUP_ROWS_PER_JOB}) and the newest row before the day (one
 * range, `first`); the day's import runs (`by_started`, ≤ {@link ROLLUP_LOCAL_RUNS}) for the laptop's
 * failed (or marked) and stalled runs. Writes nothing when no cron has a tick recorded on or before
 * the day (a backend that wasn't recording), so a day with no record never reads as a quiet one.
 */
export async function rollupDay(ctx: MutationCtx, day: number, now: number): Promise<boolean> {
  const end = day + DAY_MS;
  const jobs: DayJob[] = [];
  const work: FamilyDayWork[] = [];
  let recorded = false;
  for (const entry of CRON_JOBS) {
    const rows = await ctx.db
      .query('cronTicks')
      .withIndex('by_job_bucket', (q) =>
        q.eq('job', entry.name).gte('bucketStart', day).lt('bucketStart', end),
      )
      .take(ROLLUP_ROWS_PER_JOB);
    // A job not run on this deployment (B07 §2.3) is judged by what it did, never by what it
    // missed: a day with no tick of its own is skipped, and a day it ran on (the cutover's, or one a
    // late rollup reaches back to) keeps its failures, its work and every late or stalled spell
    // between its ticks — only the quiet after its last tick goes uncounted: that silence is the
    // switch, not a fault.
    const runsHere = cronRunsHere(entry);
    if (!runsHere && rows.length === 0) continue;
    const prior = await ctx.db
      .query('cronTicks')
      .withIndex('by_job_bucket', (q) => q.eq('job', entry.name).lt('bucketStart', day))
      .order('desc')
      .first();
    const before = prior === null ? [] : ticksOf([prior]).filter((t) => t.at < day);
    const beforeAt = before.length === 0 ? null : Math.max(...before.map((t) => t.at));
    if (rows.length > 0 || beforeAt !== null) recorded = true;
    // Before its first tick, a cron is measured from when recording began for it (Ma157), as the
    // live rule measures it — so the wait for a first tick that comes late counts on its day too.
    // One point read: the heartbeat, which also says when the schedule last changed (D407).
    const hb = await ctx.db
      .query('cronHeartbeats')
      .withIndex('by_job', (q) => q.eq('job', entry.name))
      .first();
    const since = beforeAt === null ? startBeforeDayFrom(hb, entry, day) : null;
    const counted = dayJobOf(
      entry.name,
      cronScheduleOf(entry.schedule),
      cronQuietFloorMs(entry.record),
      day,
      beforeAt ?? since,
      ticksOf(rows),
      !RECOVERS_ONLY_BY_WORK.has(entry.name),
      hb?.scheduleChangedAt ?? null,
      runsHere,
    );
    if (counted !== null) jobs.push(counted);
    // A family page's cron: what it changed that day, in `work` — never `jobs` (D376).
    const spec = ROLLUP_COUNTED.get(entry.name);
    if (spec !== undefined) {
      const worked = ticksOf(rows).filter(
        (t) => t.code === CRON_TICK_CODES.worked && t.at >= day && t.at < end,
      ).length;
      // A day-counted cron (B01-8i): its day counter's row, every run counted, never capped.
      if (isDayCounted(entry.name)) {
        const row = await ctx.db
          .query('cronDayCounts')
          .withIndex('by_job_day', (q) => q.eq('job', entry.name).eq('day', day))
          .first();
        if (row !== null) work.push(cronDayWorkOf(row));
        else if (worked > 0)
          work.push({ job: entry.name, worked, runs: 0, counts: {}, capped: false });
        continue;
      }
      const runRows = await ctx.db
        .query('cronRuns')
        .withIndex('by_job_started', (q) =>
          q.eq('job', entry.name).gte('startedAt', day).lt('startedAt', end),
        )
        .take(ROLLUP_RUNS_PER_JOB + 1);
      const done = dayWorkOf(entry.name, spec, worked, runRows);
      if (done !== null) work.push(done);
    }
  }
  if (!recorded) return false;
  const runs = await ctx.db
    .query('importRuns')
    .withIndex('by_started', (q) => q.gte('startedAt', day).lt('startedAt', end))
    .order('desc')
    .take(ROLLUP_LOCAL_RUNS);
  let localFailed = 0;
  let localStalled = 0;
  // A summer aerial stage row left open that a later success of its stage let go (D370) holds
  // nothing, here as on the page: judged over the day's own rows of its build, as they stood at the
  // day's end — a re-run that succeeded only after midnight hadn't let it go yet, so it was still
  // the day's stall. No read is added: a later run that started after the day couldn't either.
  const aerial = runs.flatMap((r) => {
    const f = aerialFactsOf(r);
    if (f === null || r.campaignId === undefined) return [];
    const closedLater = f.status !== 'running' && (f.finishedAt === null || f.finishedAt > end);
    return [{ ...f, ...(closedLater && { status: 'running' as const }), campaignId: r.campaignId }];
  });
  const abandoned = (run: Doc<'importRuns'>) => {
    const f = aerial.find((a) => a.doc === run);
    return (
      f !== undefined &&
      aerialAbandoned(
        f,
        aerial.filter((a) => a.campaignId === f.campaignId),
      )
    );
  };
  for (const run of runs) {
    if (isLocalFailure(run)) {
      localFailed++;
      continue;
    }
    if (run.status !== 'running' || abandoned(run)) continue;
    const verdict = runLiveness(
      {
        kind: run.kind,
        status: run.status,
        ...(run.progressAt === undefined ? {} : { progressAt: run.progressAt }),
        ...(run.stallWait === undefined ? {} : { stallWaitUntil: run.stallWait.until }),
      },
      end,
    );
    if (verdict.state === 'stalled') localStalled++;
  }
  // A day-counted family's day is history only once counting covered it whole: the day it began
  // (a deploy mid-day) and any day before it (a catch-up) are missing history, never zeros.
  const countingSince = await cronDayCountingSince(ctx);
  await ctx.db.insert('cronDays', {
    day,
    jobs,
    local: { failed: localFailed, stalled: localStalled },
    work,
    counted: COUNTED_FAMILIES.filter(
      (f) => !isDayCountedFamily(f) || dayWhollyCounted(countingSince, day),
    ),
    computedAt: now,
    keepUntil: end + ROLLUP_KEEP_DAYS * DAY_MS,
  });
  return true;
}

/**
 * **Where a cron's quiet starts, for a day with no tick row before it** — the clock the live rule
 * reads (Ma157): its heartbeat's last tick when that was before the day (the rows that held it have
 * expired), else when recording began for it (`watchedSince`, kept once a first tick lands, so a day
 * rolled up later still starts from it), else nothing. A cron that has never ticked starts from its
 * stamp however old (no tick can hide before it); one that has ticked since the day starts from a
 * stamp only inside the ticks the record keeps, since an older one could hide a tick pruned since.
 */
export async function startBeforeDayOf(
  ctx: QueryCtx,
  entry: Pick<CronJobEntry, 'name' | 'retention'>,
  day: number,
): Promise<number | null> {
  const hb = await ctx.db
    .query('cronHeartbeats')
    .withIndex('by_job', (q) => q.eq('job', entry.name))
    .first();
  return startBeforeDayFrom(hb, entry, day);
}

/** {@link startBeforeDayOf} from a heartbeat already read (pure). */
export function startBeforeDayFrom(
  hb: Pick<Doc<'cronHeartbeats'>, 'lastTickAt' | 'watchedSince'> | null,
  entry: Pick<CronJobEntry, 'retention'>,
  day: number,
): number | null {
  if (hb?.lastTickAt !== undefined && hb.lastTickAt < day) return hb.lastTickAt;
  const at = hb?.watchedSince;
  if (at === undefined || at >= day) return null;
  if (hb?.lastTickAt === undefined) return at;
  return day - at <= entry.retention.tickDays * DAY_MS ? at : null;
}

/** Whether the transaction can afford another day (and the pass after it). */
async function affordsDay(ctx: MutationCtx): Promise<boolean> {
  const m = await ctx.meta.getTransactionMetrics();
  return (Object.keys(ROLLUP_HEADROOM) as (keyof typeof ROLLUP_HEADROOM)[]).every(
    (k) => m[k].remaining >= ROLLUP_HEADROOM[k],
  );
}

/**
 * **The tick's rollup**: every day from the newest rolled up + 1 (or {@link ROLLUP_DAYS_MAX} days
 * back, whichever is later) through yesterday. Returns the days written and whether it stopped short
 * for headroom. Behind {@link rollup} so a test can make it throw.
 */
async function rollupDays(
  ctx: MutationCtx,
  now: number,
): Promise<{ days: number; short: boolean }> {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const newest = await ctx.db.query('cronDays').withIndex('by_day').order('desc').first();
  const from = Math.max(
    newest === null ? Number.NEGATIVE_INFINITY : newest.day + DAY_MS,
    today - ROLLUP_DAYS_MAX * DAY_MS,
  );
  let days = 0;
  for (let day = from; day < today; day += DAY_MS) {
    if (!(await affordsDay(ctx))) return { days, short: true };
    if (await rollupDay(ctx, day, now)) days++;
  }
  return { days, short: false };
}

/** The rollup, behind an object a test can spy on (a rollup that throws is a failure to prove). */
export const rollup = { days: rollupDays };

/** What a copy pass did (or, on a dry run, would do). */
export type CopyImageryRunsResult = {
  dryRun: boolean;
  /** Rows copied this pass (a dry run: rows it would copy). */
  copied: number;
  /** Rows already in `cronRuns` (`copiedFrom`), skipped. */
  alreadyCopied: number;
  /** `skipped` rows (a poll that wasn't runnable): quiet ticks, never runs, so not copied. */
  quiet: number;
  more: boolean;
};

export const prune = internalMutation({
  args: { table: v.optional(literals(PRUNED_TABLES)) },
  handler: async (ctx, args): Promise<PruneResult> => {
    const table: PrunedTable = args.table ?? 'cronTicks';
    const now = Date.now();
    // When recording began for any cron with no heartbeat yet (Ma157), and a schedule changed since
    // a cron last ticked (D407): the cron's own tick only, before the day rollup, which reads both.
    if (args.table === undefined) await watchUnrecordedCrons(ctx, now);
    // The day rollup rides the cron's own tick only (never a continuation): caught, never thrown.
    const tick = args.table === undefined ? await tickRollup(ctx, now) : null;
    // Dead chains closed `killed` (Ma93): the cron's own tick only, in a transaction of their own.
    if (args.table === undefined) {
      await ctx.scheduler.runAfter(0, internal.cronRuns.sweepStoppedChains, {});
    }
    const due = await ctx.db
      .query(table)
      .withIndex('by_keep_until', (q) => q.gt('keepUntil', 0).lt('keepUntil', now))
      .take(PRUNE_PAGE_OF[table] ?? PRUNE_PAGE);
    for (const row of due) await ctx.db.delete(row._id);
    const full = due.length === (PRUNE_PAGE_OF[table] ?? PRUNE_PAGE);
    const next = PRUNED_TABLES[PRUNED_TABLES.indexOf(table) + 1];
    if (full) await ctx.scheduler.runAfter(0, internal.cronRunJobs.prune, { table });
    else if (next !== undefined) {
      await ctx.scheduler.runAfter(0, internal.cronRunJobs.prune, { table: next });
    }
    return {
      deleted: due.length,
      more: full || next !== undefined,
      cronReport: {
        worked: due.length > 0 || (tick !== null && (tick.rollupDays > 0 || tick.rollupFailed > 0)),
        counts: {
          [table]: due.length,
          ...(tick === null
            ? {}
            : { rollupDays: tick.rollupDays, rollupFailed: tick.rollupFailed }),
        },
        ...(tick?.detail !== undefined ? { detail: tick.detail } : {}),
      },
    };
  },
});

/** The tick's rollup, its failure caught and counted (never thrown: the prune goes on). */
async function tickRollup(
  ctx: MutationCtx,
  now: number,
): Promise<{ rollupDays: number; rollupFailed: number; detail?: string }> {
  try {
    const { days, short } = await rollup.days(ctx, now);
    return {
      rollupDays: days,
      rollupFailed: 0,
      ...(short ? { detail: `Rolled up ${days} days; the rest wait for tomorrow's tick` } : {}),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`prune cron records: the day rollup failed, pruning goes on: ${message}`);
    return {
      rollupDays: 0,
      rollupFailed: 1,
      detail: `The day rollup failed: ${message.slice(0, 300)}`,
    };
  }
}

const totalsValidator = v.object({
  copied: v.number(),
  alreadyCopied: v.number(),
  quiet: v.number(),
});

/** An `imageryRuns` row as the cron run it was. */
function copyOf(
  row: Doc<'imageryRuns'>,
  outcome: Exclude<Doc<'imageryRuns'>['outcome'], 'skipped'>,
) {
  return {
    job: IMAGERY_CRON_JOBS[row.kind],
    startedAt: row.startedAt,
    finishedAt: row.finishedAt ?? row.startedAt,
    outcome,
    trigger: 'cron' as const,
    season: row.season,
    ...(row.detail !== undefined ? { detail: row.detail } : {}),
    ...(row.counts !== undefined ? { counts: row.counts } : {}),
    copiedFrom: row._id,
    keepUntil: row.startedAt + SEASON_CRON_RETENTION.runDays * DAY_MS,
  };
}

export const copyImageryRuns = internalMutation({
  args: {
    dryRun: v.optional(v.boolean()),
    cursor: v.optional(v.union(v.string(), v.null())),
    /** The passes before this one, carried so the last pass can log the whole. */
    totals: v.optional(totalsValidator),
  },
  handler: async (ctx, args): Promise<CopyImageryRunsResult> => {
    const dryRun = args.dryRun ?? false;
    const page = await ctx.db
      .query('imageryRuns')
      .withIndex('by_started')
      .paginate({ cursor: args.cursor ?? null, numItems: COPY_PAGE });
    let copied = 0;
    let alreadyCopied = 0;
    let quiet = 0;
    for (const row of page.page) {
      if (row.outcome === 'skipped') {
        quiet++;
        continue;
      }
      const job = IMAGERY_CRON_JOBS[row.kind];
      const same = await ctx.db
        .query('cronRuns')
        .withIndex('by_job_started', (q) => q.eq('job', job).eq('startedAt', row.startedAt))
        .take(16);
      if (same.some((r) => r.copiedFrom === row._id)) {
        alreadyCopied++;
        continue;
      }
      if (!dryRun) await ctx.db.insert('cronRuns', copyOf(row, row.outcome));
      copied++;
    }
    const totals = {
      copied: (args.totals?.copied ?? 0) + copied,
      alreadyCopied: (args.totals?.alreadyCopied ?? 0) + alreadyCopied,
      quiet: (args.totals?.quiet ?? 0) + quiet,
    };
    const more = !page.isDone;
    if (more) {
      await ctx.scheduler.runAfter(0, internal.cronRunJobs.copyImageryRuns, {
        dryRun,
        cursor: page.continueCursor,
        totals,
      });
    } else {
      const verb = dryRun ? 'would copy' : 'copied';
      console.log(
        `copyImageryRuns${dryRun ? ' (dry run)' : ''}: ${verb} ${totals.copied}, already copied ${totals.alreadyCopied}, quiet (not copied) ${totals.quiet}`,
      );
    }
    return { dryRun, copied, alreadyCopied, quiet, more };
  },
});
