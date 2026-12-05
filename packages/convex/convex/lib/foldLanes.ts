/**
 * **The fold lanes** (D407): which jobs' follow-up reports are folded into their runs by one writer at
 * a time, and how a lane's fold is woken.
 *
 * A rollup's 28 links and a flush's delivery batches and receipt checks each used to add to their
 * tick's run themselves: every one patched the same run row and read the run's last line to append
 * after it, so a burst of them conflicted (dev, 5 Dec: 4–5 records a rollup tick gave up after
 * Convex's retries, and the scheduler ran them again). Now a reporter writes only its own row
 * (`cronRunReports`) and makes sure a fold is on its way; the fold — one chain per lane — adds them.
 *
 * **The wake** ({@link wakeFold}): a lane's row says whether a fold is pending. A reporter reads it in
 * the same transaction as its report and writes it only when nothing is pending, so reporters in a
 * burst only read it and never conflict with each other. The fold clears `pending` only in a
 * transaction that found no report left; Convex's serializability means a report committed beside
 * that transaction is either seen by the fold or sees the lane idle and wakes it again — no report
 * is ever left without a fold coming.
 *
 * Kept free of `cronRuns.ts` (which wakes a lane from the recorder) so neither imports the other.
 */

import {
  ANALYTICS_ROLLUP_JOB,
  NOTIFICATIONS_FLUSH_JOB,
  NOTIFICATIONS_RETRY_JOB,
} from '@skating/core';
import { internal } from '../_generated/api';
import type { MutationCtx } from '../_generated/server';

/** A lane's name and what it says of a report that lands after its run stopped waiting. */
export interface FoldLane {
  lane: string;
  /** The closing line a run gets when a report reaches it after its settle (plain words). */
  lateLine: string;
  /** Notifications' delivery lane also adds what it folds to the `delivery` day row. */
  deliveryDay: boolean;
}

/** The line a run gets when a rollup link reports after the run stopped waiting on it. */
export const LATE_LINK_LINE = 'A part of this rollup reported back after the wait ended';

/** The line a run gets when a batch or a receipt check reports after the run stopped waiting on it. */
export const LATE_REPORT_LINE =
  'A delivery batch or receipt check reported back after the wait ended';

const ROLLUP_LANE: FoldLane = {
  lane: ANALYTICS_ROLLUP_JOB,
  lateLine: LATE_LINK_LINE,
  deliveryDay: false,
};

/**
 * The flush's and the retry's reports share one lane: both add to the `delivery` day row, which one
 * fold at a time writes.
 */
const DELIVERY_LANE: FoldLane = {
  lane: 'notification delivery',
  lateLine: LATE_REPORT_LINE,
  deliveryDay: true,
};

const LANES: Readonly<Record<string, FoldLane>> = {
  [ANALYTICS_ROLLUP_JOB]: ROLLUP_LANE,
  [NOTIFICATIONS_FLUSH_JOB]: DELIVERY_LANE,
  [NOTIFICATIONS_RETRY_JOB]: DELIVERY_LANE,
};

/** Every lane, once each. */
export const FOLD_LANES: readonly FoldLane[] = [ROLLUP_LANE, DELIVERY_LANE];

/** The lane a job's reports are folded in, or `null` for a job whose work doesn't report back. */
export function foldLaneOf(job: string): FoldLane | null {
  return LANES[job] ?? null;
}

/** A lane by its name, or `null`. */
export function foldLaneNamed(lane: string): FoldLane | null {
  return FOLD_LANES.find((l) => l.lane === lane) ?? null;
}

/**
 * How long a woken fold waits before it runs: a burst's reports land in one fold, and *Reported
 * back* lags its last report by about this much.
 */
export const FOLD_DELAY_MS = 1_000;

/**
 * How many empty folds a chain makes before it goes idle, each {@link FOLD_DELAY_MS} after the last:
 * a tick wakes its lane before its work has reported, and the chain waits a few seconds for the
 * first reports rather than going idle and being woken again by them. Flat, never backing off, so a
 * report landing while the chain lingers waits no longer for its fold than one that woke it.
 */
export const FOLD_LINGER_STEPS = 3;

/**
 * A `pending` lane woken longer ago than this is woken again (a fold that threw for a bug, or a
 * stream of reports that has kept one chain going this long): the old chain stops at its next fold,
 * since its token is no longer the lane's.
 */
export const FOLD_STUCK_MS = 60_000;

/**
 * **Make sure a fold is on its way for `lane`**: nothing when one is pending and was woken inside
 * {@link FOLD_STUCK_MS}; else the lane is marked pending with a new token and one fold is scheduled
 * {@link FOLD_DELAY_MS} on. One point read (`by_lane`), and at most one write and one scheduled call.
 * Returns whether it woke the lane.
 */
export async function wakeFold(ctx: MutationCtx, lane: string, now = Date.now()): Promise<boolean> {
  const row = await ctx.db
    .query('cronFoldLanes')
    .withIndex('by_lane', (q) => q.eq('lane', lane))
    .first();
  if (row?.pending && now - row.wokenAt < FOLD_STUCK_MS) return false;
  // A new token, never the old one (two wakes in one millisecond would share it).
  const token = row !== null && now <= row.wokenAt ? row.wokenAt + 1 : now;
  if (row === null) await ctx.db.insert('cronFoldLanes', { lane, pending: true, wokenAt: token });
  else await ctx.db.patch(row._id, { pending: true, wokenAt: token });
  await ctx.scheduler.runAfter(FOLD_DELAY_MS, internal.cronRunReports.fold, {
    lane,
    token,
    empty: 0,
  });
  return true;
}

/**
 * **A backstop for a fold chain that died** (called by the lane's jobs' ticks, before their settle):
 * when a report waits in `lane` (one range, `first`), {@link wakeFold} — which wakes an idle lane, or
 * one pending longer than {@link FOLD_STUCK_MS}, and leaves a live chain alone. Nothing waiting, no
 * write. Returns whether it woke the lane.
 */
export async function wakeIfWaiting(
  ctx: MutationCtx,
  lane: string,
  now = Date.now(),
): Promise<boolean> {
  const waiting = await ctx.db
    .query('cronRunReports')
    .withIndex('by_lane', (q) => q.eq('lane', lane))
    .first();
  return waiting !== null && (await wakeFold(ctx, lane, now));
}
