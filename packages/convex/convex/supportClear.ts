/**
 * **The July clear of support conversations** (B06, D434; Retention, daily at 06:35 UTC): every
 * ticket resolved before the season's cutoff (core's `supportClearCutoff`: 1 June of the year the
 * season starts in, so a ticket resolved before 1 June goes on 1 July, and one resolved after it the
 * July after) is erased whole — its messages and their kept images, its ledger rows, the ticket, its
 * Inbox item — through the one shared erase (`lib/supportThread.eraseTicket`, which the guard
 * `ticketDeleters` holds every deleter of a ticket to).
 *
 * - **An open ticket is never erased by the clock**: only `status: 'resolved'` is read.
 * - **A conversation kept for a legal reason is passed by** (D458), before anything else is asked of
 *   it, and counted as `legalHolds` (only by the pass that moves past its page, as appeals are). It
 *   stays resolved and in the range, so each run reads it again until its hold is lifted; a page of
 *   held ones costs no more than a page of appeals.
 * - **An appeal is held** (`lib/supportAppeal`, the one definition the Appeals lane lists by): kept,
 *   and counted as `held`, while the suspension or ban stands. Nothing is stored about the hold, so
 *   once it lifts (or the account is deleted) the next daily run takes it, from before the same
 *   cutoff. That is the only work the runs between one July and the next find.
 * - **Bounded**: one `.paginate()` per execution over `by_status_resolved_at`, `eq` on the status and
 *   both bounds on the optional `resolvedAt` (the index is not sparse), each pass inside the erase's
 *   own read budget (`SUPPORT_ERASE_BUDGET`). A page of held appeals doesn't stall the run: the cursor
 *   moves past them. A ticket the budget ran out on part way is finished before the cursor moves past
 *   it: the next pass reads the same page again, where the tickets already erased are gone and the
 *   held ones are asked again (and counted only by the pass that moves past them).
 * - **A ticket left part-erased is marked** (`lib/supportThread.markUnfinished`, `erasingAt` at the
 *   run's clock, in the pass that stopped on it): mail aimed at it between passes opens a new
 *   conversation rather than reopening one missing the start of its history, and nothing holds it
 *   now. It stays resolved, so the next pass finishes it, counted once as `erased`; if the chain
 *   dies, the next day's July pass reaches it first, or the stray finish below after its hour.
 * - **A lifted hold's record past its keep is cleared** (D458): each pass deletes one bounded page of
 *   them (`lib/supportHold.purgeLiftedHolds`), counted as `holdRecords`.
 * - A continuation carries the run's clock (`now`, so its cutoff and every hold are read at one
 *   instant), the page it is on, and its tick (D376: its counts go to that tick's run).
 *
 * **Every run also finishes an erase that stopped part-way** (B06, {@link strayPass}), an admin's
 * or this clear's own: a conversation an erase marked (`erasingAt`, the press's time, or this
 * clear's run clock, above) is hidden from every list and takes no mail, so one whose passes died
 * (a pass that kept failing, a deploy that changed their arguments) would sit hidden for good.
 * Each run erases every ticket still marked an hour after it was marked — long
 * past when a working chain is done — through the same shared erase, counted as `finished` and
 * logged. The tickets only: a stopped address press's ledger rows that never became a ticket are left
 * to the ledger's own 30-day purge (`purge support email ledger`), and the address's tickets its
 * passes never reached were never marked, so they were never hidden — they stay ordinary
 * conversations a new press takes.
 *
 * **The two never share an execution's fate.** The tick looks for a stopped erase with one index
 * read and, when there is one, schedules {@link strays}, a chain of its own; the July pass runs in the
 * tick either way. Each stray pass runs its page as a nested transaction (`retentionChain`'s shape):
 * a page that throws is rolled back alone, and the tick's run is marked failed with the reason
 * ({@link strayFailedReason}) — Health reads it *retrying* and the runs pane shows why — while the
 * July work, already done or in its own continuations, goes on. The next day's tick tries the strays
 * again. A stray that fails every time holds back the strays behind it (oldest press first), never the
 * July work.
 */

import { cronReportOf, RETENTION_COUNTS, supportClearCutoff } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { addToTickRun, errorText, nestedLimits } from './cronRuns';
import { DOC_MAX } from './lib/readBudget';
import { APPEAL_PROFILE_READS, heldByTheClear } from './lib/supportAppeal';
import { purgeLiftedHolds } from './lib/supportHold';
import { isLegallyHeld } from './lib/supportLookups';
import {
  eraseHasRoom,
  erasePass,
  eraseTicket,
  leaveErasedTickets,
  markUnfinished,
  type TicketErase,
  ticketErase,
} from './lib/supportThread';
import { settleCutOffPass } from './retentionChain';

/** The cron's name (core's `RETENTION_JOBS`). */
export const CLEAR_SUPPORT_JOB = 'clear old support conversations';

/** Resolved tickets a pass pages over, at most: a page of held appeals is this many profile reads. */
export const CLEAR_PAGE = 25;
/** Rows a pass deletes at most (messages, ledger rows and tickets), as the account erase's stage. */
export const CLEAR_ROWS = 200;

/**
 * How long after its press a ticket still marked as being erased is taken as stopped: an hour. A
 * working chain finishes in minutes at the worst address, so one still marked this long after is a
 * chain that died, and finishing it beside one still running only repeats the shared erase, which
 * starts at the first row left.
 */
export const ERASE_STRAY_AFTER_MS = 60 * 60 * 1000;

/**
 * **One pass over the erases that stopped part-way**: every ticket marked as being erased more than
 * {@link ERASE_STRAY_AFTER_MS} before `now` (`by_erasing_at`, bounded both ways: the index is not
 * sparse, so a ticket never marked sorts first and is never read), oldest press first, each finished
 * by the shared erase in the clear's own pass size. Its Inbox item left at the press, the leave here
 * is a no-op and `open:support` and `waiting:support` don't move again. `finished`: the tickets it
 * deleted; `more` while any stray is left.
 */
export async function strayPass(
  ctx: MutationCtx,
  now: number,
): Promise<{ finished: number; more: boolean }> {
  const erase = ticketErase(CLEAR_ROWS, now);
  const { more } = await erasePass(ctx, erase, {
    doors: [
      (n) =>
        ctx.db
          .query('supportTickets')
          .withIndex('by_erasing_at', (q) =>
            q.gte('erasingAt', 0).lt('erasingAt', now - ERASE_STRAY_AFTER_MS),
          )
          .take(n),
    ],
    // The tickets only (see the module's note): an address's ledger rows wait for the 30-day purge.
    addresses: [],
  });
  return { finished: erase.gone.length, more };
}

/** Whether a pass can still ask one ticket's hold: an address's two holders, at their worst. */
function holdHasRoom(erase: TicketErase): boolean {
  return (
    erase.budget.affords(APPEAL_PROFILE_READS * DOC_MAX) &&
    erase.budget.affordsRead('profile', APPEAL_PROFILE_READS)
  );
}

/** Whether the ticket is an appeal at the run's clock, its account reads charged to the pass. */
function held(ctx: MutationCtx, ticket: Doc<'supportTickets'>, erase: TicketErase) {
  const { budget } = erase;
  return heldByTheClear(ctx, ticket, erase.now, {
    profile: async (id) => (await budget.measured('profile', () => ctx.db.get(id))) ?? null,
    byEmail: (n, read) => budget.takeWeighed('profile', n, read),
  });
}

/**
 * **One pass**: a page of resolved tickets past the cutoff from `cursor`, each held or erased, in
 * order. Returns what it erased, what it held (only when it moved past the page), and where the next
 * pass starts: `null` when the range is done.
 */
export async function clearPass(
  ctx: MutationCtx,
  { now, cursor }: { now: number; cursor: string | null },
): Promise<{
  erased: number;
  held: number;
  legalHolds: number;
  next: string | null;
  more: boolean;
}> {
  const cutoff = supportClearCutoff(now);
  const erase = ticketErase(CLEAR_ROWS, now);
  const page = await erase.budget.page('supportTicket', CLEAR_PAGE, (n) =>
    ctx.db
      .query('supportTickets')
      .withIndex('by_status_resolved_at', (q) =>
        q.eq('status', 'resolved').gte('resolvedAt', 0).lt('resolvedAt', cutoff),
      )
      .paginate({ cursor, numItems: n }),
  );
  let erased = 0;
  let heldHere = 0;
  let legalHere = 0;
  let finished = true;
  for (const ticket of page.page) {
    // Kept for a legal reason (D458): passed by before anything is read for it.
    if (isLegallyHeld(ticket)) {
      legalHere++;
      continue;
    }
    // The hold is asked first: an appeal is never erased, whatever room is left.
    if (!holdHasRoom(erase)) {
      finished = false;
      break;
    }
    if (await held(ctx, ticket, erase)) {
      heldHere++;
      continue;
    }
    if (!eraseHasRoom(erase)) {
      finished = false;
      break;
    }
    if (!(await eraseTicket(ctx, ticket, erase))) {
      // Part of it may be gone: marked in this transaction, so no mail joins or reopens it before the
      // next pass (which reads it again, still resolved) finishes it.
      await markUnfinished(ctx, ticket, erase);
      finished = false;
      break;
    }
    erased++;
  }
  await leaveErasedTickets(ctx, erase);
  if (!finished) return { erased, held: 0, legalHolds: 0, next: cursor, more: true };
  return {
    erased,
    held: heldHere,
    legalHolds: legalHere,
    next: page.isDone ? null : page.continueCursor,
    more: !page.isDone,
  };
}

/** The stray page, in one object a test can spy on (as `retentionChain`'s `chainPages`). */
export const strayPages = { strayPass };

/** The stray page as its own mutation: what each {@link strays} pass runs as its nested transaction. */
export const strayPage = internalMutation({
  args: { now: v.number() },
  handler: (ctx, { now }): Promise<{ finished: number; more: boolean }> =>
    strayPages.strayPass(ctx, now),
});

/**
 * Why a run is marked failed when a stray pass threw: its message's first line only (a nested call's
 * error on a deployment carries `Uncaught Error: …` and a stack naming a file), never a path.
 */
export function strayFailedReason(error: unknown): string {
  const first =
    errorText(error)
      .split('\n')[0]
      ?.replace(/^Uncaught \w*Error: /, '') ?? '';
  return `Finishing an erase that stopped part-way failed and was rolled back; the next run tries again: ${first}`;
}

/** The log line a run that finished stopped erases writes: a count, no address and no words. */
export function strayFinishedLog(finished: number): string {
  return `clearSupport: finished ${finished} support conversation(s) whose erase stopped part-way`;
}

/** Whether any ticket is still marked past the stray grace at `now`: one index read. */
async function anyStray(ctx: MutationCtx, now: number): Promise<boolean> {
  const first = await ctx.db
    .query('supportTickets')
    .withIndex('by_erasing_at', (q) =>
      q.gte('erasingAt', 0).lt('erasingAt', now - ERASE_STRAY_AFTER_MS),
    )
    .first();
  return first !== null;
}

/**
 * **One pass over the stopped erases**, scheduled by the tick (and by each pass while strays are
 * left): {@link strayPass} through a nested `ctx.runMutation` under `cronRuns.nestedLimits`, so a
 * throw rolls back that page alone and is caught here. A throw marks the tick's run failed with
 * {@link strayFailedReason} and ends the chain (the next day's tick is the retry); a page that
 * finished something logs it; its `finished` and `passes` go to the tick's run, and the run keeps
 * the pass it still owes (`cronRuns.pendingPass`) so one that dies outside this catch is closed cut
 * off by the next tick (`retentionChain.settleCutOffPass`).
 */
export const strays = internalMutation({
  args: { now: v.number(), tickAt: v.number(), pass: v.number() },
  returns: v.null(),
  handler: async (ctx, { now, tickAt, pass }): Promise<null> => {
    let page: { finished: number; more: boolean };
    try {
      page = (await ctx.runMutation(
        internal.supportClear.strayPage,
        { now },
        { transactionLimits: await nestedLimits(ctx) },
      )) as { finished: number; more: boolean };
    } catch (err) {
      console.error(`clearSupport: stray pass ${pass} threw; the strays wait for the next run`);
      await addToTickRun(
        ctx,
        CLEAR_SUPPORT_JOB,
        tickAt,
        { passes: 1 },
        { failure: strayFailedReason(err), pendingPass: null },
      );
      return null;
    }
    // The house way of saying a run caught something that should have finished on its own: the
    // count on the run (`finished`), and a line in the logs.
    if (page.finished > 0) console.warn(strayFinishedLog(page.finished));
    const next = page.more
      ? await ctx.scheduler.runAfter(0, internal.supportClear.strays, {
          now,
          tickAt,
          pass: pass + 1,
        })
      : null;
    await addToTickRun(
      ctx,
      CLEAR_SUPPORT_JOB,
      tickAt,
      { finished: page.finished, passes: 1 },
      { pendingPass: next },
    );
    return null;
  },
});

/**
 * **The cron, and each July continuation** (core's `RETENTION_COUNTS`: `erased`, `held`,
 * `legalHolds`, `finished`, `holdRecords`, `passes`). The tick closes a stray pass the last run still owed that died
 * (`settleCutOffPass`), schedules {@link strays} when a stopped erase is waiting, and runs its July
 * pass inline whatever the strays do. The tick reports its own pass, keeping the stray pass it owes;
 * a continuation adds its pass to the tick's run. While a July pass leaves work, the next is
 * scheduled with the same clock.
 */
/** What one July pass reports: its counts, whether it left work, the cutoff, and the tick's report. */
type ClearResult = {
  erased: number;
  held: number;
  legalHolds: number;
  finished: number;
  holdRecords: number;
  truncated: boolean;
  cutoff: number;
  cronReport?: ReturnType<typeof cronReportOf>;
};

export const clear = internalMutation({
  args: {
    now: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    /** A continuation's tick clock (D376): its counts go to that tick's run. Absent on the tick. */
    tickAt: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<ClearResult> => {
    const now = args.now ?? Date.now();
    const tickAt = args.tickAt ?? Date.now();
    const cutoff = supportClearCutoff(now);
    const tick = args.tickAt === undefined;
    let owed: Id<'_scheduled_functions'> | null = null;
    if (tick) {
      await settleCutOffPass(ctx, CLEAR_SUPPORT_JOB);
      if (await anyStray(ctx, now)) {
        owed = await ctx.scheduler.runAfter(0, internal.supportClear.strays, {
          now,
          tickAt,
          pass: 1,
        });
      }
    }
    const pass = await clearPass(ctx, { now, cursor: args.cursor ?? null });
    // A page of lifted holds' records past their keep (D458); a run that leaves some has them taken
    // by its continuations, or the next day's.
    const records = await purgeLiftedHolds(ctx, now);
    if (pass.more) {
      await ctx.scheduler.runAfter(0, internal.supportClear.clear, {
        now,
        cursor: pass.next,
        tickAt,
      });
    }
    const counts = {
      erased: pass.erased,
      held: pass.held,
      legalHolds: pass.legalHolds,
      finished: 0,
      holdRecords: records.cleared,
    };
    const result = { ...counts, truncated: pass.more, cutoff };
    if (!tick) {
      await addToTickRun(ctx, CLEAR_SUPPORT_JOB, tickAt, { ...counts, passes: 1 });
      return result;
    }
    return {
      ...result,
      cronReport: cronReportOf(
        RETENTION_COUNTS[CLEAR_SUPPORT_JOB],
        counts,
        owed !== null ? { pendingPass: owed } : {},
      ),
    };
  },
});
