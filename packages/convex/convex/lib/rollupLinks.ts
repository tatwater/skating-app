/**
 * **The one writer of `metricRollupLinks`** (B01-8h-1, A2 (a), D399): a metrics rollup's
 * link, as it ends, keeps one row — its counts and kinds — and adds the same to its tick's run.
 *
 * The rollup's tick (`analyticsRollup.runRollup`, `passesTick`) reports `links` (the links it
 * started) and owes each one (`owed`, `owedUntil` from core's `rollupLinkOwedUntil`). Every link is
 * its own transaction, so a link's work never conflicts with another's; it ends by scheduling one
 * small record (the Notifications delivery record's shape, D387) that calls {@link recordRollupLink}:
 *
 * - inserts the link's row (`tickAt`, `link`, `covers`, its tally or its failure's class, its clock,
 *   `keepUntil` as long as the run's);
 * - `cronRuns.addToTickRun(ctx, 'roll up operator metrics', tickAt, counts, { exact: true, owed: -1,
 *   lines: [one line], failure? })` with `linksDone` or `linksFailed` 1, `metrics`, `scans`,
 *   `capsHit` — a failed link marks the run failed (Health: *retrying*, amber, D356 row 8), and the
 *   rest of the links go on;
 * - the line is kinds and counts only (*dayHazards 2026-10-13 · 2 metrics · fullest
 *   recurrenceClusters 14 of 5,000*), never an id, a name or an error's message.
 * - **A link that reads an outside service** ({@link OUTSIDE_LINKS}: the R2 meter's read) and was
 *   refused there is kept `failed` with its plain cause and counted `linksFailed`, but its run stays
 *   OK: its line is amber (`warn`) and names the cause, and the reading it would have written goes
 *   stale where it is drawn (the governor's ruling, 2026-12-03). Our own link failing still fails the
 *   run.
 *
 * Small records conflict only with each other on the run row, and Convex retries them (each reads
 * one document). A link that dies before its record never reports: the next tick's
 * `settleOwedRuns(…, rollupUnreportedLine)` counts it `unreported` and says so; the outcome stays.
 *
 * **A report that lands after its run stopped waiting** is not counted twice (Notifications' rule,
 * `notificationDelivery.recordToRun`): when the run owes nothing and has `unreported` above zero, the
 * record takes one back (`unreported: -1`) instead of its own `-1` owed, with a closing line saying
 * so — `owed + unreported` is always the links still out.
 */

import {
  ANALYTICS_ROLLUP_JOB,
  type CronReportLine,
  ROLLUP_OUTSIDE_LINKS,
  type RollupLinkKind,
  type RollupLinkTally,
} from '@skating/core';
import { internal } from '../_generated/api';
import type { ActionCtx, MutationCtx } from '../_generated/server';
import { CRON_RETENTION, cronJob } from '../cronJobs';
import { addToTickRun } from '../cronRuns';

const DAY_MS = 86_400_000;

/** What one link ended with: its tally, or the class of what it threw. */
export type RollupLinkOutcome =
  | { ok: true; tally: RollupLinkTally }
  | { ok: false; errorClass: string };

/** One link's record, as {@link recordRollupLink} takes it. */
export interface RollupLinkRecord {
  /** The run's start (the rollup tick's `tickAt`). */
  tickAt: number;
  link: RollupLinkKind;
  /** A dated link's UTC day (`YYYY-MM-DD`). */
  covers?: string;
  /** When the link's own transaction began. */
  startedAt: number;
  outcome: RollupLinkOutcome;
  /**
   * The Cost Ledger's link only: the month rows it wrote (it writes no metric, so its line says
   * these instead). Never stored on the row.
   */
  months?: number;
}

/** A link's outcome as it travels in a function's arguments: plain, mutable arrays. */
export type WireOutcome =
  | { ok: true; tally: RollupLinkTally & { partial: string[] } }
  | { ok: false; errorClass: string };

/** {@link RollupLinkOutcome} as a function argument (its arrays copied). */
export function wireOutcome(outcome: RollupLinkOutcome): WireOutcome {
  if (!outcome.ok) return outcome;
  const t = outcome.tally;
  return {
    ok: true,
    tally: {
      ...t,
      fullest: t.fullest === null ? null : { ...t.fullest },
      partial: [...t.partial],
    },
  };
}

/** A tally of nothing: a link that wrote no metric and read no capped scan. */
export const EMPTY_TALLY: RollupLinkTally = {
  metrics: 0,
  scans: 0,
  capsHit: 0,
  fullest: null,
  partial: [],
};

/**
 * The links whose failure is an outside service's, not ours: recorded failed with its plain cause,
 * the run left OK with an amber line (core's `ROLLUP_OUTSIDE_LINKS`, which the page reads too).
 */
export const OUTSIDE_LINKS: ReadonlySet<RollupLinkKind> = new Set(ROLLUP_OUTSIDE_LINKS);

/** The line a run gets when a link reports after the run stopped waiting on it. */
export const LATE_LINK_LINE = 'A part of this rollup reported back after the wait ended';

const count = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

/**
 * **A link's one line on its run** — kinds and counts only: the link's kind and the day it covers,
 * then what it wrote, its scans at their cap, its fullest scan by kind against its cap, and how many
 * metrics were written from a scan that stopped short. A failed link says its class, never its
 * message. `warn` when a scan hit its cap or an outside service refused the link, `fail` when the
 * link failed.
 */
export function rollupLinkLine(record: RollupLinkRecord, now: number): CronReportLine {
  const name = record.covers === undefined ? record.link : `${record.link} ${record.covers}`;
  const { outcome } = record;
  if (!outcome.ok) {
    return OUTSIDE_LINKS.has(record.link)
      ? {
          kind: 'warn',
          text: `${name} · reading not recorded: ${outcome.errorClass}`,
          loggedAt: now,
        }
      : { kind: 'fail', text: `${name} failed: ${outcome.errorClass}`, loggedAt: now };
  }
  const t = outcome.tally;
  const parts = [name];
  if (record.link === 'ledgerMonths') {
    parts.push(`${plural(record.months ?? 0, 'month', 'months')} written`);
  } else if (record.link === 'r2Storage') {
    parts.push('reading recorded');
  } else {
    parts.push(plural(t.metrics, 'metric', 'metrics'));
  }
  if (t.capsHit > 0)
    parts.push(`${count(t.capsHit)} of ${plural(t.scans, 'scan', 'scans')} at its cap`);
  if (t.fullest !== null) {
    parts.push(`fullest ${t.fullest.scan} ${count(t.fullest.rows)} of ${count(t.fullest.cap)}`);
  }
  if (t.partial.length > 0) {
    parts.push(`${plural(t.partial.length, 'metric', 'metrics')} from a partial scan`);
  }
  return { kind: t.capsHit > 0 ? 'warn' : 'line', text: parts.join(' · '), loggedAt: now };
}

/**
 * Keep one link's row and add it to its run. Returns whether the run was found (`addToTickRun`'s
 * answer): `false` when the tick's run was never written (its recorder failed), and the row is
 * kept all the same — a link's record never opens a run of its own.
 */
export async function recordRollupLink(
  ctx: MutationCtx,
  record: RollupLinkRecord,
): Promise<boolean> {
  const now = Date.now();
  const { tickAt, link, covers, startedAt, outcome } = record;
  const tally = outcome.ok ? outcome.tally : EMPTY_TALLY;
  const runDays = (cronJob(ANALYTICS_ROLLUP_JOB)?.retention ?? CRON_RETENTION).runDays;
  await ctx.db.insert('metricRollupLinks', {
    tickAt,
    link,
    ...(covers !== undefined ? { covers } : {}),
    outcome: outcome.ok ? 'ok' : 'failed',
    ...(outcome.ok ? {} : { errorClass: outcome.errorClass }),
    metrics: tally.metrics,
    scans: tally.scans,
    capsHit: tally.capsHit,
    ...(tally.fullest !== null ? { fullest: { ...tally.fullest } } : {}),
    partial: [...tally.partial],
    startedAt,
    finishedAt: now,
    keepUntil: tickAt + runDays * DAY_MS,
  });

  // The tick's run, by its own start (`exact`); none means its recorder failed, and none is opened.
  const run = await ctx.db
    .query('cronRuns')
    .withIndex('by_job_started', (q) => q.eq('job', ANALYTICS_ROLLUP_JOB).eq('startedAt', tickAt))
    .first();
  if (run === null) return false;
  const late = (run.owed ?? 0) === 0 && (run.counts?.unreported ?? 0) > 0;
  const line = rollupLinkLine(record, now);
  const counts: Record<string, number> = {
    [outcome.ok ? 'linksDone' : 'linksFailed']: 1,
    metrics: tally.metrics,
    scans: tally.scans,
    capsHit: tally.capsHit,
    ...(late ? { unreported: -1 } : {}),
  };
  return await addToTickRun(ctx, ANALYTICS_ROLLUP_JOB, tickAt, counts, {
    exact: true,
    // The run's *Took* stays the tick's: a link (the season walk's, hours on) doesn't stretch it.
    followUp: true,
    owed: late ? 0 : -1,
    lines: [line],
    ...(late
      ? { closingLines: [{ kind: 'line' as const, text: LATE_LINK_LINE, loggedAt: now }] }
      : {}),
    ...(outcome.ok || OUTSIDE_LINKS.has(link) ? {} : { failure: line.text }),
  });
}

/** How many times an action's record lost to write conflicts is tried again, and the first wait. */
export const RECORD_ATTEMPTS = 4;
const RECORD_BACKOFF_MS = 250;

/** A Convex write-conflict failure (it did not commit, so trying again counts nothing twice). */
function isWriteConflict(err: unknown): boolean {
  return /changed while this mutation was being run/.test(String(err));
}

/**
 * **A link's record from an action** (the R2 read's): the record mutation, tried again with backoff
 * and jitter while it loses to write conflicts with the other links' records on the run row
 * (`notificationDelivery.recordFromAction`'s rule: it never committed, so nothing is counted twice);
 * any other failure, or the last, is logged and the link settles as `unreported`. Never thrown.
 * Returns whether the record reached its run.
 */
export async function recordLinkFromAction(
  ctx: ActionCtx,
  record: RollupLinkRecord,
): Promise<boolean> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ctx.runMutation(internal.analyticsRollup.recordLink, {
        ...record,
        outcome: wireOutcome(record.outcome),
      });
    } catch (err) {
      if (attempt < RECORD_ATTEMPTS && isWriteConflict(err)) {
        const wait = RECORD_BACKOFF_MS * 2 ** (attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, wait + Math.random() * wait));
        continue;
      }
      console.error(`rollup link ${record.link}: its record could not reach the run`);
      return false;
    }
  }
}
