/**
 * **What each lane's kept emailed images weigh, all told** (B06-6, plan §3.5): one row of
 * `emailImageTotals` per lane, its one reader and its one writer. `packages/guards`'
 * `emailImageTotals` test fails if any other convex source but the schema names the table.
 *
 * A lane's total holds its `caps.bytesMax` (support's is core's `SUPPORT_IMAGE_BYTES_MAX`): a kept
 * image lives until its message is erased, so the day caps alone don't bound what is stored, and the
 * deployment's file storage is shared with skaters' photos. Each lane counts apart, so one inbox's
 * room never fills another's. **It counts files, exactly**: a file's bytes are added in the transaction that
 * attaches it (`attachImage`) and taken off in the one that really deletes it — so a file whose
 * delete failed is still counted on its `doomed` tombstone (which carries its `bytes`) until a later
 * delete succeeds. A file a run stored and never attached was never counted, and its delete takes
 * nothing off.
 *
 * No row for a lane means nothing of it is kept: the table starts empty and a lane's first attach
 * writes its row. Two attaches at once both read the lane's empty range and one retries (Convex's
 * transactions are serializable), so there is only ever one row a lane (`by_lane`).
 */

import type { Doc } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { EmailImageLane } from './enums';

/** A lane's total: bytes and files of its kept images, in file storage now. */
export type ImageTotals = { bytes: number; count: number };

/** A lane's one row, or `null` before its first image is kept. One read of one small document. */
function totalsRow(ctx: QueryCtx, lane: EmailImageLane): Promise<Doc<'emailImageTotals'> | null> {
  return ctx.db
    .query('emailImageTotals')
    .withIndex('by_lane', (q) => q.eq('lane', lane))
    .first();
}

/** What `lane` has counted now: `0` bytes and files before anything of it was kept. */
export async function imageTotals(ctx: QueryCtx, lane: EmailImageLane): Promise<ImageTotals> {
  const row = await totalsRow(ctx, lane);
  return { bytes: row?.bytes ?? 0, count: row?.count ?? 0 };
}

/** A kept file of `lane`'s counted: its bytes added, in the transaction that attaches it. */
export async function countKept(
  ctx: MutationCtx,
  lane: EmailImageLane,
  bytes: number,
): Promise<void> {
  const row = await totalsRow(ctx, lane);
  if (row === null) await ctx.db.insert('emailImageTotals', { lane, bytes, count: 1 });
  else await ctx.db.patch(row._id, { bytes: row.bytes + bytes, count: row.count + 1 });
}

/**
 * Counted files of `lane`'s deleted: `bytes` over `count` files taken off its total, in the
 * transaction that deleted them.
 * Never below zero: a total that would go negative (a file taken off twice, a bug) is clamped at zero,
 * and a warning says so, with no number of a person's in it. Nothing is written for nothing.
 */
export async function uncountDeleted(
  ctx: MutationCtx,
  lane: EmailImageLane,
  bytes: number,
  count: number,
): Promise<void> {
  if (bytes === 0 && count === 0) return;
  const row = await totalsRow(ctx, lane);
  const was = row ?? { bytes: 0, count: 0 };
  const left = { bytes: was.bytes - bytes, count: was.count - count };
  if (left.bytes < 0 || left.count < 0) {
    console.warn(`${lane} images: the kept total would go below zero; held at zero`);
  }
  const next = { bytes: Math.max(0, left.bytes), count: Math.max(0, left.count) };
  if (row === null) await ctx.db.insert('emailImageTotals', { lane, ...next });
  else await ctx.db.patch(row._id, next);
}
