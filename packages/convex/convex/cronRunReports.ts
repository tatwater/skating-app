/**
 * **Reports owed to a run, and the one fold that adds them** (D407).
 *
 * Work that follows a tick — the metrics rollup's links, the flush's and the retry's delivery batches
 * and receipt checks — owes its tick's run a report. Each reporter writes only its own row
 * ({@link reportToRun}: one insert into `cronRunReports`, and the lane's wake, a point read) and never
 * the run row, the run's lines or a day row. One fold per lane at a time ({@link fold}) adds a page
 * of reports to their runs exactly as each reporter used to add itself (`cronRuns.addToTickRun`'s
 * `followUp`, `exact` rule): counts summed, lines appended after the run's own, `owed` counted down,
 * a failure marking the run failed — then deletes them, in the same transaction, so a report is
 * counted once or not at all. Each run's reports are folded in a nested transaction of their own
 * ({@link foldGroup}), so one that can't be added is dropped and logged and never holds up the lane.
 *
 * - **A report that lands after its run stopped waiting** (the job's tick settled it: `owed` moved to
 *   `unreported`) takes one `unreported` back instead of its own `-1` owed, with the lane's closing
 *   line, so `owed + unreported` is always the work still out (the rule both records had).
 * - **A report whose run was never written** (its recorder failed) is dropped, counted nowhere, as
 *   before: a report never opens a run.
 * - **Notifications' delivery lane** adds what it folds into a run to the `delivery` day row too, only
 *   for a run it found, so a day's sums stay its runs' sums.
 *
 * **Lag**: a woken fold runs `FOLD_DELAY_MS` (1 s) on, so a burst lands in one fold and the run shows
 * a report about a second after it lands. **Bounds** ({@link FOLD_PAGE} reports a fold): the page's
 * range, per run one point read and its last line's place, one patch, at most the run's line room
 * (`cronRuns.RUN_ADDED_LINES_MAX` past its own) inserted, and per day row a read and a write.
 */

import { CRON_REPORT_MAX_LINES } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import {
  appendRunLines,
  errorText,
  owedMarks,
  RUN_ADDED_LINES_MAX,
  readCounts,
  readLines,
  sumCounts,
  trimText,
} from './cronRuns';
import {
  FOLD_DELAY_MS,
  FOLD_LINGER_STEPS,
  type FoldLane,
  foldLaneNamed,
  foldLaneOf,
  wakeFold,
} from './lib/foldLanes';
import { addToNotificationDay } from './lib/notificationDays';

const DAY_MS = 86_400_000;

/** Reports one fold adds, at most; a full page schedules the next fold at once. */
export const FOLD_PAGE = 16;

/** Lines one report may carry (a delivery batch's: its push line, a retired-token line, email kinds). */
export const REPORT_LINES_MAX = 50;

/** How long a report the fold never reached is kept (a backstop: a folded report is deleted). */
export const REPORT_KEEP_DAYS = 7;

/** A failure's words on a report, in characters (the run's `error` is trimmed again on the fold). */
const FAILURE_MAX = 500;

/** What a reporter owes its run: as `cronRuns.addToTickRun` took it, with the run named. */
export interface RunReport {
  job: string;
  /** The run's own start (the tick's `tickAt`). */
  tickAt: number;
  counts: Readonly<Record<string, number>>;
  lines: readonly { kind: 'line' | 'warn' | 'fail' | 'stage'; text: string; loggedAt: number }[];
  /** The change to the run's `owed`: −1 for itself, +n for work it scheduled that will report. */
  owed: number;
  owedUntil?: number;
  /** The work failed in a way that fails its run. */
  failure?: string;
}

/**
 * **Write a report for its run, and make sure a fold is coming** — the reporter's whole write: one
 * insert, the lane's point read, and only when no fold is pending a write to the lane and one
 * scheduled call. Counts and lines are made writable here (`cronRuns.readCounts`, `readLines`, at
 * most {@link REPORT_LINES_MAX} lines). Returns `false` only for a job with no fold lane (a wiring
 * fault, logged), which writes nothing.
 */
export async function reportToRun(ctx: MutationCtx, report: RunReport): Promise<boolean> {
  const lane = foldLaneOf(report.job);
  if (lane === null) {
    console.error(`cronRunReports: "${report.job}" has no fold lane; its report is not kept`);
    return false;
  }
  const now = Date.now();
  await ctx.db.insert('cronRunReports', {
    lane: lane.lane,
    job: report.job,
    tickAt: report.tickAt,
    at: now,
    counts: readCounts(report.counts) ?? {},
    lines: readLines(report.lines, now, REPORT_LINES_MAX) ?? [],
    owed: Number.isFinite(report.owed) ? Math.trunc(report.owed) : 0,
    ...(report.owedUntil !== undefined && Number.isFinite(report.owedUntil)
      ? { owedUntil: report.owedUntil }
      : {}),
    ...(report.failure !== undefined && report.failure.length > 0
      ? { failure: trimText(report.failure, FAILURE_MAX) }
      : {}),
    keepUntil: now + REPORT_KEEP_DAYS * DAY_MS,
  });
  await wakeFold(ctx, lane.lane, now);
  return true;
}

/** What one fold did, for its log line and the tests. */
export interface FoldResult {
  folded: number;
  runs: number;
  /** Reports whose run was never written: deleted, counted nowhere. */
  dropped: number;
  /** Of the folded, reports that landed after their run stopped waiting. */
  late: number;
}

/**
 * **Add `reports` to their runs and delete them** (one transaction): grouped by run, in the order
 * they landed; each run read once, patched once, its lines appended once. Each report is applied in
 * turn against the run as the ones before it left it, so the late rule and the `owed` clamp see what
 * a reporter adding itself would have seen.
 */
export async function foldReports(
  ctx: MutationCtx,
  lane: FoldLane,
  reports: readonly Doc<'cronRunReports'>[],
  now: number,
): Promise<FoldResult> {
  const groups = new Map<string, Doc<'cronRunReports'>[]>();
  for (const r of reports) {
    const key = `${r.job}\u0000${r.tickAt}`;
    const group = groups.get(key);
    if (group) group.push(r);
    else groups.set(key, [r]);
  }
  const result: FoldResult = { folded: 0, runs: 0, dropped: 0, late: 0 };
  for (const group of groups.values()) {
    const { job, tickAt } = group[0] as Doc<'cronRunReports'>;
    const run = await ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', job).eq('startedAt', tickAt))
      .first();
    if (run === null) {
      result.dropped += group.length;
      continue;
    }
    const state: Pick<Doc<'cronRuns'>, 'owed' | 'owedUntil'> & {
      counts: Record<string, number>;
    } = { counts: { ...(run.counts ?? {}) }, owed: run.owed, owedUntil: run.owedUntil };
    let failure: string | undefined;
    const lines: Doc<'cronRunReports'>['lines'] = [];
    const closing: Doc<'cronRunReports'>['lines'] = [];
    const day: Record<string, number> = {};
    for (const r of group) {
      const late = (state.owed ?? 0) === 0 && (state.counts.unreported ?? 0) > 0;
      const counts = late ? { ...r.counts, unreported: (r.counts.unreported ?? 0) - 1 } : r.counts;
      state.counts = sumCounts(state.counts, counts);
      const marks = owedMarks(state, late ? r.owed + 1 : r.owed, r.owedUntil, now);
      if ('owed' in marks) {
        state.owed = marks.owed;
        state.owedUntil = marks.owedUntil;
      }
      if (r.failure !== undefined) failure = r.failure;
      lines.push(...r.lines);
      if (late) {
        closing.push({ kind: 'line', text: lane.lateLine, loggedAt: now });
        result.late++;
      }
      for (const [k, n] of Object.entries(counts)) day[k] = (day[k] ?? 0) + n;
      result.folded++;
    }
    await ctx.db.patch(run._id, {
      counts: state.counts,
      owed: state.owed,
      owedUntil: state.owedUntil,
      ...(failure !== undefined
        ? { outcome: 'failed' as const, error: errorText(new Error(failure)) }
        : {}),
    });
    // Several reports' lines at once: each may bring a report's worth, up to the run's room.
    await appendRunLines(
      ctx,
      run,
      lines,
      now,
      closing,
      CRON_REPORT_MAX_LINES + RUN_ADDED_LINES_MAX,
    );
    if (lane.deliveryDay) await addToNotificationDay(ctx, 'delivery', tickAt, day);
    result.runs++;
  }
  for (const r of reports) await ctx.db.delete(r._id);
  if (result.dropped > 0) {
    console.warn(
      `cronRunReports: ${result.dropped} report(s) in "${lane.lane}" had no run to reach; dropped`,
    );
  }
  return result;
}

/**
 * **One run's reports folded in a transaction of their own** (nested under {@link fold}): a throw
 * rolls back this run's addition alone, so one report the fold can't add never holds up the reports
 * behind it in the lane. Reads the reports by id; any already gone (folded by a fold that overlapped
 * a re-wake) are skipped, so none is counted twice.
 */
export const foldGroup = internalMutation({
  args: { lane: v.string(), ids: v.array(v.id('cronRunReports')) },
  returns: v.object({
    folded: v.number(),
    runs: v.number(),
    dropped: v.number(),
    late: v.number(),
  }),
  handler: async (ctx, { lane, ids }): Promise<FoldResult> => {
    const config = foldLaneNamed(lane);
    const reports: Doc<'cronRunReports'>[] = [];
    for (const id of ids) {
      const r = await ctx.db.get(id);
      if (r !== null) reports.push(r);
    }
    if (config === null || reports.length === 0) return { folded: 0, runs: 0, dropped: 0, late: 0 };
    return await foldReports(ctx, config, reports, Date.now());
  },
});

/**
 * `reports` folded run by run, each through {@link foldGroup}. A run whose fold throws has its
 * reports deleted as unfoldable and logged (counted `dropped`): its run settles them `unreported` at
 * the job's next tick past its clock, so they are counted once at most, never twice — and the lane
 * goes on.
 */
async function foldIsolated(
  ctx: MutationCtx,
  lane: string,
  reports: readonly Doc<'cronRunReports'>[],
): Promise<FoldResult> {
  const groups = new Map<string, Id<'cronRunReports'>[]>();
  for (const r of reports) {
    const key = `${r.job}\u0000${r.tickAt}`;
    groups.set(key, [...(groups.get(key) ?? []), r._id]);
  }
  const total: FoldResult = { folded: 0, runs: 0, dropped: 0, late: 0 };
  for (const ids of groups.values()) {
    try {
      const done = await ctx.runMutation(internal.cronRunReports.foldGroup, { lane, ids });
      total.folded += done.folded;
      total.runs += done.runs;
      total.dropped += done.dropped;
      total.late += done.late;
    } catch (err) {
      console.error(
        `cronRunReports: ${ids.length} report(s) in "${lane}" could not be folded; dropped`,
        err instanceof Error ? err.message : String(err),
      );
      for (const id of ids) if ((await ctx.db.get(id)) !== null) await ctx.db.delete(id);
      total.dropped += ids.length;
    }
  }
  return total;
}

/**
 * **The lane's one fold** (scheduled by `lib/foldLanes.wakeFold`, then by itself): stops at once
 * when the lane was woken again since (`token`) or isn't pending; else adds a page of reports
 * ({@link foldReports}). Then: a full page folds again at once; a page with reports looks again in
 * `FOLD_DELAY_MS`; an empty fold looks again in `FOLD_DELAY_MS` too, up to `FOLD_LINGER_STEPS`, and
 * then clears `pending` — in the transaction that read no report left, so a report landing beside it
 * either is read here (and the fold retried) or reads the lane idle and wakes it.
 */
export const fold = internalMutation({
  args: { lane: v.string(), token: v.number(), empty: v.number() },
  returns: v.null(),
  handler: async (ctx, { lane, token, empty }) => {
    const row = await ctx.db
      .query('cronFoldLanes')
      .withIndex('by_lane', (q) => q.eq('lane', lane))
      .first();
    if (row === null || !row.pending || row.wokenAt !== token) return null;
    const config = foldLaneNamed(lane);
    const reports = await ctx.db
      .query('cronRunReports')
      .withIndex('by_lane', (q) => q.eq('lane', lane))
      .take(FOLD_PAGE);
    const now = Date.now();
    if (config !== null && reports.length > 0) {
      const done = await foldIsolated(ctx, lane, reports);
      console.log(
        `fold "${lane}": ${done.folded} report(s) into ${done.runs} run(s)` +
          `${done.late > 0 ? `, ${done.late} late` : ''}${done.dropped > 0 ? `, ${done.dropped} dropped` : ''}`,
      );
    }
    const next = (delay: number, n: number) =>
      ctx.scheduler.runAfter(delay, internal.cronRunReports.fold, { lane, token, empty: n });
    if (config !== null && reports.length === FOLD_PAGE) await next(0, 0);
    else if (config !== null && reports.length > 0) await next(FOLD_DELAY_MS, 0);
    else if (config !== null && empty < FOLD_LINGER_STEPS) await next(FOLD_DELAY_MS, empty + 1);
    else await ctx.db.patch(row._id, { pending: false, idleAt: now });
    return null;
  },
});
