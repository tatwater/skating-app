/**
 * **A picture camera's day back** (B10 §15): its earlier pictures, kept as each newer one replaces them
 * and gone after 24 hours. Every read asks for what hasn't gone by now, so nothing late to be erased is
 * ever listed or given out. An address somebody was given in time works until the cleanup deletes the file.
 */

import { DAY_KEEP_MS, inTheDay, joinsTheDay, MAX_DAY_PICTURES } from '@skating/core';
import type { PaginationResult } from 'convex/server';
import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../../_generated/server';
import { deleteStoredBlob } from '../storageBlobs';

/** Past any camera's rows: a day of them, and days more if the cleanup stopped. */
const ROWS_READ = 4 * MAX_DAY_PICTURES;
/** Storage wouldn't delete it: due since ever, so no clock can serve it and the next cleanup takes it. */
const OWED = 0;

/**
 * A camera's rows, those to be erased and those owed too. Newest first: if the cleanup has been stopped
 * so long that there are more than one read holds, what's left out is long past its day.
 */
export function dayRows(ctx: QueryCtx, cameraId: Id<'lakeCams'>): Promise<Doc<'lakeCamDay'>[]> {
  return ctx.db
    .query('lakeCamDay')
    .withIndex('by_camera_goes', (q) => q.eq('cameraId', cameraId))
    .order('desc')
    .take(ROWS_READ);
}

/** The pictures a camera may still show, oldest first. */
export function heldDay(
  ctx: QueryCtx,
  cameraId: Id<'lakeCams'>,
  now: number,
): Promise<Doc<'lakeCamDay'>[]> {
  return ctx.db
    .query('lakeCamDay')
    .withIndex('by_camera_goes', (q) => q.eq('cameraId', cameraId).gt('goesAt', now))
    .take(MAX_DAY_PICTURES);
}

/** Whether this picture may be served at all: its time isn't up, by either of the two it has. */
export const isServed = (row: Doc<'lakeCamDay'>, now: number): boolean =>
  row.goesAt > now && inTheDay(row.changedAt, now);

/** Keep the picture a newer one has just replaced, if the day wants it. Returns whether it did. */
export async function keepForTheDay(
  ctx: MutationCtx,
  camera: Pick<Doc<'lakeCams'>, '_id' | 'newestOnly'>,
  old: { fileId: Id<'_storage'>; changedAt?: number },
  newestAt: number | undefined,
): Promise<boolean> {
  const { fileId, changedAt } = old;
  // One whose time we don't know can't be shown as an earlier one.
  if (camera.newestOnly === true || changedAt === undefined || newestAt === undefined) return false;
  const file = await ctx.db.system.get(fileId);
  if (file === null) return false;
  const now = Date.now();
  const held = (await heldDay(ctx, camera._id, now)).map((row) => row.changedAt);
  if (!joinsTheDay({ changedAt, bytes: file.size }, { newestAt, held }, now)) return false;
  const goesAt = changedAt + DAY_KEEP_MS;
  const gotAt = file._creationTime;
  await ctx.db.insert('lakeCamDay', { cameraId: camera._id, fileId, changedAt, gotAt, goesAt });
  return true;
}

/** Delete a picture and its row. One storage won't delete is left owed, which no reader serves. */
export async function erase(ctx: MutationCtx, row: Doc<'lakeCamDay'>): Promise<boolean> {
  if ((await deleteStoredBlob(ctx, row.fileId)) === null) {
    await ctx.db.delete(row._id);
    return true;
  }
  if (row.goesAt !== OWED) await ctx.db.patch(row._id, { goesAt: OWED });
  return false;
}

/** Erase a camera's whole day, in this transaction. Returns whether every file is gone. */
export async function dropDay(ctx: MutationCtx, cameraId: Id<'lakeCams'>): Promise<boolean> {
  const rows = await dayRows(ctx, cameraId);
  // A full read may have left some, all past their day: the cleanup's.
  let all = rows.length < ROWS_READ;
  for (const row of rows) if (!(await erase(ctx, row))) all = false;
  return all;
}

/** Rows looked at in one pass of the cleanup. */
const A_PASS = 200;

/**
 * One pass of the hourly cleanup, over every camera's and any camera's that is gone. Those owed come
 * first, and one that still won't go holds up none of the rest. `null` when it has seen them all. A
 * cursor is good only for the query it came from, so a later pass is given the first one's `now`.
 */
export async function eraseGoneBy(
  ctx: MutationCtx,
  now: number,
  cursor: string | null,
): Promise<string | null> {
  const due: PaginationResult<Doc<'lakeCamDay'>> = await ctx.db
    .query('lakeCamDay')
    .withIndex('by_goes', (q) => q.lte('goesAt', now))
    .paginate({ numItems: A_PASS, cursor });
  for (const row of due.page) await erase(ctx, row);
  return due.isDone ? null : due.continueCursor;
}
