/**
 * **The July clear of support conversations** (B06, D434; Retention, daily at 06:35 UTC): every
 * ticket resolved before the season's cutoff (core's `supportClearCutoff`: 1 June of the year the
 * season starts in, so a ticket resolved before 1 June goes on 1 July, and one resolved after it the
 * July after) is erased whole — its messages and their kept images, its ledger rows, the ticket, its
 * Inbox item — through the one shared erase (`lib/supportThread.eraseTicket`, which the guard
 * `ticketDeleters` holds every deleter of a ticket to).
 *
 * - **An open ticket is never erased by the clock**: only `status: 'resolved'` is read.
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
 * - A continuation carries the run's clock (`now`, so its cutoff and every hold are read at one
 *   instant), the page it is on, and its tick (D376: its counts go to that tick's run).
 *
 * **Before the July work, every run finishes an admin's Erase that stopped part-way** (B06,
 * {@link strayPass}): a conversation an Erase marked (`erasingAt`, the press's time) is hidden from
 * every list and takes no mail, so one whose passes died (a pass that kept failing, a deploy that
 * changed their arguments) would sit hidden for good. Each run erases every ticket still marked an
 * hour after its press — long past when a working chain is done — through the same shared erase,
 * counted as `finished` and logged. The tickets only: a stopped address press's ledger rows that never
 * became a ticket are left to the ledger's own 30-day purge (`purge support email ledger`), and the
 * address's tickets its passes never reached were never marked, so they were never hidden — they
 * stay ordinary conversations a new press takes.
 */

import { cronReportOf, RETENTION_COUNTS, supportClearCutoff } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { addToTickRun } from './cronRuns';
import { DOC_MAX } from './lib/readBudget';
import { APPEAL_PROFILE_READS, isAppeal } from './lib/supportAppeal';
import {
  eraseHasRoom,
  erasePass,
  eraseTicket,
  leaveErasedTickets,
  type TicketErase,
  ticketErase,
} from './lib/supportThread';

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
 * **One pass over the Erases that stopped part-way**: every ticket marked as being erased more than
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
  return isAppeal(ctx, ticket, erase.now, {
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
): Promise<{ erased: number; held: number; next: string | null; more: boolean }> {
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
  let finished = true;
  for (const ticket of page.page) {
    // The hold is asked first: an appeal is never erased, whatever room is left.
    if (!holdHasRoom(erase)) {
      finished = false;
      break;
    }
    if (await held(ctx, ticket, erase)) {
      heldHere++;
      continue;
    }
    if (!eraseHasRoom(erase) || !(await eraseTicket(ctx, ticket, erase))) {
      finished = false;
      break;
    }
    erased++;
  }
  await leaveErasedTickets(ctx, erase);
  if (!finished) return { erased, held: 0, next: cursor, more: true };
  return {
    erased,
    held: heldHere,
    next: page.isDone ? null : page.continueCursor,
    more: !page.isDone,
  };
}

/** The two stages of one run: the Erases that stopped part-way first, then the July clear. */
const STAGE = v.union(v.literal('strays'), v.literal('july'));

/**
 * **The cron, and each continuation** (core's `RETENTION_COUNTS`: `erased`, `held`, `finished`,
 * `passes`). The tick starts with the Erases that stopped part-way ({@link strayPass}); with none, its
 * July pass runs in the same execution, and otherwise the next stage is a continuation. The tick
 * reports its own pass; a continuation adds its pass to the tick's run. While a pass leaves work, the
 * next is scheduled with the same clock.
 */
export const clear = internalMutation({
  args: {
    now: v.optional(v.number()),
    cursor: v.optional(v.union(v.string(), v.null())),
    /** A continuation's tick clock (D376): its counts go to that tick's run. Absent on the tick. */
    tickAt: v.optional(v.number()),
    /** Which stage a continuation runs; the tick starts with `strays`. */
    stage: v.optional(STAGE),
  },
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const tickAt = args.tickAt ?? Date.now();
    const cutoff = supportClearCutoff(now);
    const report = async (
      counts: { erased: number; held: number; finished: number },
      more: boolean,
    ) => {
      const result = { ...counts, truncated: more, cutoff };
      if (args.tickAt !== undefined) {
        await addToTickRun(ctx, CLEAR_SUPPORT_JOB, tickAt, { ...counts, passes: 1 });
        return result;
      }
      return { ...result, cronReport: cronReportOf(RETENTION_COUNTS[CLEAR_SUPPORT_JOB], counts) };
    };
    if ((args.stage ?? 'strays') === 'strays') {
      const strays = await strayPass(ctx, now);
      if (strays.finished > 0) {
        // The house way of saying a run caught something that should have finished on its own: the
        // count on the run (`finished`), and a line in the logs. No address and no words.
        console.warn(
          `clearSupport: finished ${strays.finished} support conversation(s) whose Erase stopped part-way`,
        );
      }
      if (strays.more || strays.finished > 0) {
        // This pass spent its budget: the rest (or the July work) in the next execution.
        await ctx.scheduler.runAfter(0, internal.supportClear.clear, {
          now,
          cursor: null,
          tickAt,
          stage: strays.more ? 'strays' : 'july',
        });
        return report({ erased: 0, held: 0, finished: strays.finished }, true);
      }
    }
    const pass = await clearPass(ctx, { now, cursor: args.cursor ?? null });
    if (pass.more) {
      await ctx.scheduler.runAfter(0, internal.supportClear.clear, {
        now,
        cursor: pass.next,
        tickAt,
        stage: 'july',
      });
    }
    return report({ erased: pass.erased, held: pass.held, finished: 0 }, pass.more);
  },
});
