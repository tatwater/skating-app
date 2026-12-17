/**
 * **The held-back rows for what was withdrawn and held before they existed** (Ma284, D464): widen →
 * deploy → backfill. `erasureHolds` landed with its one writer (`lib/eraseClock`'s clock writer), which
 * keeps an item's row right from the deploy on, at every write that moves its clock; this fills in the
 * rows of items whose clock a hold had already stopped.
 *
 * - **What a pass does.** One page of one holdable kind's rows, in creation order (`by_creation_time`),
 *   at most {@link PAGE_ROWS} rows and {@link PAGE_BYTES} of them as they really weigh — one
 *   `.paginate()` in the execution. For each row that could be held back — withdrawn, unparked, its
 *   clock stopped — its holds are read and its row put right (`syncHeldRowOf`); every other row costs
 *   only its read. Then the next page, the next kind, and after the last kind the run is `done`.
 * - **It never moves a clock.** It reads the clock as stored and writes only `erasureHolds`, so what is
 *   erased, and when, is exactly what it was. An item whose stored clock disagrees with its holds (a
 *   Post's member whose clock job hasn't run yet) keeps the row its clock implies; the clock's own
 *   writer moves both together when it runs.
 * - **Idempotent.** A row is inserted only when missing and deleted only when the item isn't held
 *   back, so a second run writes nothing. A live write between two pages is never undone: each page
 *   reads the item as it stands in its own transaction.
 * - **Bounded.** {@link PASS_WORST}, the page at its byte cap plus one document past it, every row's
 *   hold and row at its kind's worst, and the run's own row, is under the transaction budget (a test
 *   holds it); a page always reads at least one row, so every pass moves.
 * - **One run at a time.** A call with no `run` starts a new run (its number one past the last), and
 *   a pass whose run is no longer the current one does nothing — so an old chain still scheduled can't
 *   run beside a new one. `done` says some run went from the start of the first kind to the end of the
 *   last: Privacy's *Held back* is drawn only then (`machineryPrivacy.head`). A later run leaves it
 *   true, since the live writer has kept every row right since the deploy.
 * - **Counted, never named:** the last pass logs one line of totals — numbers only.
 *
 * Run once after the deploy: `pnpm --filter @skating/convex exec convex run erasureHolds:backfill
 * '{}'`, then `pnpm --filter @skating/convex exec convex run erasureHolds:status '{}'` until it answers
 * `done: true`.
 */
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, internalQuery, type QueryCtx } from './_generated/server';
import {
  ERASABLE,
  type ErasableDoc,
  HOLD_COST,
  HOLDABLE,
  type Holdable,
  syncHeldRowOf,
  withdrawnAtOf,
} from './lib/eraseClock';
import { DOC_MAX, ReadBudget, ROW_MAX, traced } from './lib/readBudget';

/** Rows one pass reads at most. */
export const PAGE_ROWS = 64;
/** What one pass reads of them at most, by real weight (Convex may read one document past it). */
export const PAGE_BYTES = 4 * DOC_MAX;

/** The run's row, read and written once a pass. */
const RUN_ROW = 2 * ROW_MAX.small;

/** The most one pass charges: the page, every row on it held back at its kind's worst, the run. */
export const PASS_WORST =
  PAGE_BYTES + DOC_MAX + PAGE_ROWS * Math.max(...HOLDABLE.map((k) => HOLD_COST[k])) + RUN_ROW;

const clampRows = (n: number | undefined) =>
  Math.min(Math.max(Math.floor(n ?? PAGE_ROWS), 1), PAGE_ROWS);

/** The backfill's one row: the newest run's. */
export function runRowOf(ctx: QueryCtx) {
  return ctx.db.query('erasureHoldBackfill').withIndex('by_run').order('desc').first();
}

/** Whether a row could be held back, from the row alone: withdrawn, unparked, its clock stopped. */
function couldBeHeld(kind: Holdable, doc: ErasableDoc): boolean {
  return (
    doc.eraseAt === undefined &&
    doc.eraseParkedAt === undefined &&
    withdrawnAtOf(kind, doc) !== undefined
  );
}

/**
 * **One pass**: a page of the kind the run has reached, each row's held-back row put right, then the
 * next pass. Started with `{}`; a pass carries its run. `pageSize` is a test seam (clamped).
 */
export const backfill = internalMutation({
  args: { run: v.optional(v.number()), pageSize: v.optional(v.number()) },
  handler: (ctx, args) =>
    traced('erasureHolds.backfill', args, async () => {
      const reads = new ReadBudget();
      reads.reserve('small', 2);
      const now = Date.now();
      const stored = await runRowOf(ctx);
      let row: Doc<'erasureHoldBackfill'>;
      if (args.run === undefined) {
        const fields = {
          run: (stored?.run ?? 0) + 1,
          // A finished run's conclusion stands: the live writer has kept every row since the deploy.
          done: stored?.done ?? false,
          kind: HOLDABLE[0] as string,
          cursor: null,
          set: 0,
          looked: 0,
          startedAt: now,
          updatedAt: now,
        };
        if (stored) await ctx.db.replace(stored._id, fields);
        const id = stored?._id ?? (await ctx.db.insert('erasureHoldBackfill', fields));
        row = { ...fields, _id: id, _creationTime: stored?._creationTime ?? now };
      } else {
        // Superseded by a newer run, or already finished (`kind` is `''` once a run ends): an old
        // chain's pass does nothing.
        if (stored === null || stored.run !== args.run || stored.kind === '') {
          return { run: args.run, looked: 0, set: 0, more: false };
        }
        row = stored;
      }
      const kind = row.kind as Holdable;
      const page = await reads.capped(PAGE_BYTES, clampRows(args.pageSize), () =>
        // Typed as one table: every holdable table has the same `by_creation_time` index.
        ctx.db
          .query(ERASABLE[kind] as 'reports')
          .withIndex('by_creation_time')
          .paginate({
            cursor: row.cursor,
            numItems: clampRows(args.pageSize),
            maximumBytesRead: PAGE_BYTES,
          }),
      );
      let set = 0;
      for (const doc of page.page as ErasableDoc[]) {
        // A running clock, a parked item or one never withdrawn has no row: the clock's writer took
        // any away when it last wrote the clock. Only these cost more than their read.
        if (!couldBeHeld(kind, doc)) continue;
        if (await reads.row(HOLD_COST[kind], () => syncHeldRowOf(ctx, reads, kind, doc))) set++;
      }
      const next = page.isDone ? HOLDABLE[HOLDABLE.indexOf(kind) + 1] : kind;
      const totals = { set: row.set + set, looked: row.looked + page.page.length };
      if (next === undefined) {
        await ctx.db.patch(row._id, {
          done: true,
          kind: '',
          cursor: null,
          ...totals,
          updatedAt: now,
        });
        // Numbers only: never an id, a kind's words or anything an item said.
        console.log(
          `erasureHolds.backfill: run ${row.run} done — ${totals.looked} rows looked at, ${totals.set} held-back rows put right`,
        );
        return { run: row.run, looked: page.page.length, set, more: false };
      }
      await ctx.db.patch(row._id, {
        kind: next,
        cursor: next === kind ? page.continueCursor : null,
        ...totals,
        updatedAt: now,
      });
      await ctx.scheduler.runAfter(0, internal.erasureHolds.backfill, {
        run: row.run,
        ...(args.pageSize !== undefined ? { pageSize: args.pageSize } : {}),
      });
      return { run: row.run, looked: page.page.length, set, more: true };
    }),
});

/** Where the backfill stands: the operator's check, and what `machineryPrivacy.head` rests on. */
export const status = internalQuery({
  args: {},
  handler: async (ctx) => {
    const row = await runRowOf(ctx);
    if (row === null) return { run: null, done: false, running: false, set: 0, looked: 0 };
    return {
      run: row.run,
      done: row.done,
      running: row.kind !== '',
      kind: row.kind === '' ? null : row.kind,
      set: row.set,
      looked: row.looked,
      updatedAt: row.updatedAt,
    };
  },
});
