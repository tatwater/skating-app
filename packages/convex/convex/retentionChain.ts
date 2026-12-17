/**
 * **The six one-page prunes, continued to the end** (the founder's ruling R5, D380): *prune photo
 * picker sessions*, *prune OAuth states*, *prune the weather cache*, *prune the forecast cache*,
 * *expire bounties*, *expire access alerts* (core's `RETENTION_CHAINED`).
 *
 * **The shape.** Each cron's function becomes one page ({@link ChainPage}): a bounded `take()` of its
 * due range and its deletes or patches, returning what it changed and whether the page was full. The
 * cron's tick runs the first page (recorded by the dispatcher as ever); a full page schedules
 * {@link pass} with the tick's clock and `pass: 1`. Each pass runs the next page as its own nested
 * transaction (as the dispatcher does, so a throw rolls back that page alone and is caught here),
 * adds its counts to the tick's run (`cronRuns.addToTickRun`: `passes` + 1, its changed counts
 * summed), and schedules the next while full.
 *
 * **The bounds** (each a test, each proven on a throwaway local backend at its edge before the PR):
 *
 * - **Per execution**: one page — the cron's own page size (500 for the caches and bounties, 200 for
 *   OAuth, picker sessions and access alerts), every delete or patch counting its row read against
 *   the 4,096 index ranges; no `.paginate()` (the range shrinks under its writes, so the front is
 *   always the next page); one nested call.
 * - **Per tick**: at most {@link CHAIN_PASSES_MAX} passes after the first; the rest wait for the next
 *   tick, and the run says so (`capped` in its detail).
 * - **The give-up rule**: a full page that changed nothing (its writes didn't move a row out of the
 *   range: a page that would come back the same every time), or a page that threw, ends the chain
 *   at once, and its tick's run is marked failed with the reason (`addToTickRun`'s `failure`). Health
 *   already reads a run that failed after its tick worked as *retrying* (D356, row 8 — the weather
 *   chains' case), and the runs pane shows it with its reason; the cron's next tick is its retry, and
 *   a good one writes a new run. Nothing here reschedules itself without having moved the range.
 * - **A pass that dies outside its catch** (Convex's execution limit, write conflicts, a kill): its
 *   run keeps the pass it still owes a report (`cronRuns.pendingPass`), and the job's next tick closes
 *   that run cut off (`killed`, as D373 closes a dead weather chain's; {@link settleCutOffPass},
 *   B01-8g-1a) before its own page picks up the rest.
 *
 * Each module keeps its page as a plain function in its `chainPages` (one object a test can spy on, as
 * `cronRuns.recorder`), runs it inline for the tick ({@link runChainTick}), and registers it as an
 * internal mutation (`…Page`) for the passes' nested calls ({@link CHAIN_PAGE_FNS}).
 */

import {
  cronReportOf,
  RETENTION_CHAINED,
  RETENTION_COUNTS,
  type RetentionChainedJob,
} from '@skating/core';
import type { FunctionReference } from 'convex/server';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { MutationCtx } from './_generated/server';
import { internalMutation } from './_generated/server';
import { addToTickRun, errorText, nestedLimits } from './cronRuns';
import { literals } from './lib/validators';

/** Passes after the tick's first page, at most, before the rest wait for the next tick. */
export const CHAIN_PASSES_MAX = 40;

/** What one page of a chained prune did. */
export type ChainPageResult = {
  /** Rows deleted or patched out of the due range. */
  changed: number;
  /** The page came back full: more may be due. */
  full: boolean;
  /** Its counts under the cron's spec (core's `RETENTION_COUNTS`), `passes` excluded. */
  counts: Record<string, number>;
};

/** One page of a chained prune at `now`: the function both the tick and each pass run. */
export type ChainPage = (ctx: MutationCtx, now: number) => Promise<ChainPageResult>;

/** Whether a page that came back is a stuck one (the give-up rule): full, and moved nothing. */
export function stuckPage(page: Pick<ChainPageResult, 'changed' | 'full'>): boolean {
  return page.full && page.changed === 0;
}

/** The pass's arguments: the cron, the tick's clock (its run's `startedAt` or later), the pass. */
export const passArgs = {
  job: literals(RETENTION_CHAINED),
  /** The tick's first page's clock: the run it adds to is the newest started at or before it. */
  tickAt: v.number(),
  /** 1 for the first continuation. */
  pass: v.number(),
};

/** A page's registered mutation: `{ now }` in, the page's result out. */
type PageFn = FunctionReference<'mutation', 'internal', { now: number }, ChainPageResult>;

/**
 * **Each chained cron's page, registered** — what a pass runs as its nested transaction. Typed by
 * hand (`PageFn`): each module's tick calls {@link runChainTick} from here, so letting the reference's
 * type flow back through `_generated/api` would make those handlers' types depend on themselves.
 */
export const CHAIN_PAGE_FNS: Readonly<Record<RetentionChainedJob, PageFn>> = {
  'prune photo picker sessions': internal.googlePhotos.pruneSessionsPage as unknown as PageFn,
  'prune person limits': internal.limits.pruneExpiredPage as unknown as PageFn,
  'prune oauth states': internal.strava.pruneOAuthStatesPage as unknown as PageFn,
  'prune weather cache': internal.storageHygiene.pruneWeatherCachePage as unknown as PageFn,
  'prune forecast cache': internal.storageHygiene.pruneForecastCachePage as unknown as PageFn,
  'expire bounties': internal.bounties.expireBountiesPage as unknown as PageFn,
  'expire access alerts': internal.accessAlerts.expireLapsedAlertsPage as unknown as PageFn,
};

/** The page's validator-free result, checked: a page is ours, but a nested call's value is `unknown`. */
function pageResultOf(value: unknown): ChainPageResult {
  const r = (value ?? {}) as Partial<ChainPageResult>;
  return {
    changed: typeof r.changed === 'number' ? r.changed : 0,
    full: r.full === true,
    counts: typeof r.counts === 'object' && r.counts !== null ? r.counts : {},
  };
}

/** Why a chain stopped, as its run's error says it (a short sentence: no row's content). */
export function stuckReason(pass: number): string {
  return `Page ${pass + 1} came back full and changed nothing, so the chain stopped; the next tick tries again`;
}
/**
 * A page that threw: its message's first line only. A nested call's error on a deployment carries
 * `Uncaught Error: …` and a stack naming a file (seen on the local-backend proof); the run keeps the
 * sentence, never a path.
 */
export function threwReason(pass: number, error: unknown): string {
  const first =
    errorText(error)
      .split('\n')[0]
      ?.replace(/^Uncaught \w*Error: /, '') ?? '';
  return `Page ${pass + 1} failed and was rolled back, so the chain stopped: ${first}`;
}
/**
 * The error of a run whose chain's pass died outside its own catch (a system timeout, write
 * conflicts it never got past, a kill), in the words a dead weather chain's run is closed with
 * (`cronRuns.killChain`, D373: *No word after step N; closed when the next run began*): `page` is
 * the last page that reported. Shown as is on the runs list, so in plain words, never *tick*.
 */
export function cutOffReason(page: number): string {
  // Page 0: a chain's first page never reported (an analytics prune that follows another, D402).
  return page < 1
    ? 'No word from its first page; closed when the next run began'
    : `No word after page ${page}; closed when the next run began`;
}

/**
 * **A pass that died before it could report** (B01-8g-1a): a pass that fails outside its own catch —
 * Convex's execution limit, write conflicts it never got past, a kill — fails its scheduled function
 * silently, and its run would read `ok` with the chain cut short. So each run keeps the pass it still
 * owes a report (`cronRuns.pendingPass`: the tick's first pass, then each pass's next, cleared as the
 * chain ends), and the job's next tick, before its own page, reads its newest run (`by_job_started`,
 * its newest three, one range) and, for a run that still owes a pass, the pass's scheduled-function record (a point read).
 * Failed, canceled or gone (Convex keeps the records a week; a tick comes six hours later): the run
 * is closed `killed` with {@link cutOffReason} — **the rule a dead chain already reads by** (D373):
 * a run cut off, which the runs list shows as one. Health doesn't hold it past the closing tick when
 * that tick went well (its `lastOkAt` is newer), and counts no streak of them: these chains have no
 * `chain` record for D373's streak to read (register Ma180). Still pending or running: left as it
 * is. Returns whether it closed one. Analytics' two prunes keep the same mark and are settled the
 * same way (B01-8h-1, D402: their passes add to their tick's run, one owed pass at a time).
 *
 * Why not the registry's `chained` flag and `cronRuns.closeStoppedChains` (D373)? Those read a run's
 * `chain` record, which only `cronRuns.openRun` writes for an action chain (its batches each report a
 * step). These chains are mutation passes that add to their tick's run (`addToTickRun`) and write no
 * `chain` record, so the daily sweep would never see them; a flagged job without one would also be
 * refused by `openRun`. They keep this one mark instead, and close their dead run the same way.
 */
export async function settleCutOffPass(ctx: MutationCtx, job: string): Promise<boolean> {
  // The newest few, not only the newest: a tick whose own page threw rolls this settle back with it
  // and writes a failed run of its own on top, so the run that owes a pass is then the second.
  const runs = await ctx.db
    .query('cronRuns')
    .withIndex('by_job_started', (q) => q.eq('job', job))
    .order('desc')
    .take(SETTLE_SCAN);
  let closed = false;
  for (const run of runs) {
    if (run.pendingPass === undefined) continue;
    const owed = await ctx.db.system.get(run.pendingPass);
    const kind = owed?.state.kind;
    if (kind === 'pending' || kind === 'inProgress') continue;
    if (kind === 'success') {
      // A pass that ran clears its own mark in the same write; one left behind owes nothing.
      await ctx.db.patch(run._id, { pendingPass: undefined });
      continue;
    }
    // Pass n runs page n + 1, so the last page that reported is n (a record gone says nothing: 1).
    const pass = (owed?.args[0] as { pass?: unknown } | undefined)?.pass;
    const page = typeof pass === 'number' ? pass : 1;
    console.error(`cron "${job}": a run's pass never reported; closing that run cut off`);
    await ctx.db.patch(run._id, {
      outcome: 'killed',
      error: errorText(new Error(cutOffReason(page))),
      pendingPass: undefined,
    });
    closed = true;
  }
  return closed;
}

/** A job's newest runs {@link settleCutOffPass} reads: one small range. */
export const SETTLE_SCAN = 3;

/** The headline of a run whose chain reached {@link CHAIN_PASSES_MAX}. */
export const CAPPED_DETAIL = `Capped at ${CHAIN_PASSES_MAX + 1} pages; the rest wait for the next run`;

/**
 * One line per chained page in Convex's log: what it moved and what its transaction used, counts
 * only (D376) — the documents read and index ranges against Convex's 32,000 and 4,096, which the
 * proof on a local backend reads (D380). The transaction's metrics include a nested call's.
 */
async function logPage(
  ctx: MutationCtx,
  job: RetentionChainedJob,
  pass: number,
  page: Pick<ChainPageResult, 'changed' | 'full'>,
): Promise<void> {
  const m = await ctx.meta.getTransactionMetrics();
  console.log(
    `cron "${job}": page ${pass + 1} moved ${page.changed}${page.full ? ' (full)' : ''}; ` +
      `${m.documentsRead.used} documents read, ${m.databaseQueries.used} index ranges, ` +
      `${m.documentsWritten.used} written`,
  );
}

/**
 * **The tick's own page** — what each chained cron's registered function runs: its first page inline,
 * at the tick's clock, then (when the page came back full and moved rows) the first pass scheduled
 * with that clock. Returns the page and the tick's report (D376): quiet when the page changed nothing;
 * a stuck first page (full, nothing moved) reports `failed` with its reason, so the cron's run says
 * why it stopped. A page that throws throws the tick (the dispatcher records it failed).
 */
export async function runChainTick(
  ctx: MutationCtx,
  job: RetentionChainedJob,
  page: ChainPage,
): Promise<{ page: ChainPageResult; cronReport: ReturnType<typeof cronReportOf> }> {
  const tickAt = Date.now();
  await settleCutOffPass(ctx, job);
  const result = await page(ctx, tickAt);
  const spec = RETENTION_COUNTS[job];
  if (result.full) await logPage(ctx, job, 0, result);
  if (stuckPage(result)) {
    console.warn(`cron "${job}": its first page was full and changed nothing; no pass scheduled`);
    return {
      page: result,
      cronReport: cronReportOf(spec, result.counts, { outcome: 'failed', detail: stuckReason(0) }),
    };
  }
  if (result.full) {
    const next = await ctx.scheduler.runAfter(0, internal.retentionChain.pass, {
      job,
      tickAt,
      pass: 1,
    });
    // The run the dispatcher writes for this tick keeps it as owed (`cronRuns.pendingPass`).
    return { page: result, cronReport: cronReportOf(spec, result.counts, { pendingPass: next }) };
  }
  return { page: result, cronReport: cronReportOf(spec, result.counts) };
}

/**
 * **One continuation page of a chained prune** (see the module's note): the cron's page through a
 * nested `ctx.runMutation` under `cronRuns.nestedLimits` (a throw rolls back that page alone and is
 * caught here), the give-up rule, its counts added to the tick's run (`passes` + 1), and the next
 * pass scheduled while the page came back full and this pass is under {@link CHAIN_PASSES_MAX}.
 * Reads one run row and writes one patch and at most one scheduled pass, outside its page.
 */
export const pass = internalMutation({
  args: passArgs,
  returns: v.null(),
  handler: async (ctx, { job, tickAt, pass: n }): Promise<null> => {
    let page: ChainPageResult;
    try {
      page = pageResultOf(
        await ctx.runMutation(
          CHAIN_PAGE_FNS[job],
          { now: Date.now() },
          { transactionLimits: await nestedLimits(ctx) },
        ),
      );
    } catch (err) {
      const reason = threwReason(n, err);
      console.error(`cron "${job}": pass ${n} threw; the chain stopped`);
      await addToTickRun(ctx, job, tickAt, { passes: 1 }, { failure: reason, pendingPass: null });
      return null;
    }
    // After the page committed and outside its catch: a log that throws never reads as a page that
    // rolled back.
    await logPage(ctx, job, n, page).catch(() => {});
    if (stuckPage(page)) {
      console.error(`cron "${job}": pass ${n} was full and changed nothing; the chain stopped`);
      await addToTickRun(
        ctx,
        job,
        tickAt,
        { ...page.counts, passes: 1 },
        { failure: stuckReason(n), pendingPass: null },
      );
      return null;
    }
    const capped = page.full && n >= CHAIN_PASSES_MAX;
    const next =
      page.full && !capped
        ? await ctx.scheduler.runAfter(0, internal.retentionChain.pass, {
            job,
            tickAt,
            pass: n + 1,
          })
        : null;
    await addToTickRun(
      ctx,
      job,
      tickAt,
      { ...page.counts, passes: 1 },
      { ...(capped ? { detail: CAPPED_DETAIL } : {}), pendingPass: next },
    );
    return null;
  },
});
