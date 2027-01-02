/**
 * **The rows of a camera that isn't there**: a refresh of dev replaces its cameras with production's, and
 * leaves dev's own states, checks, troubles and opens behind, with files and YouTube's data among them.
 * No other pass would find them, since each goes by the cameras there are.
 */

import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx } from '../../_generated/server';
import { erase } from './day';
import { deleteLeftBehind } from './files';
import { deleteFiles } from './rows';

export const GONE_TABLES = [
  'lakeCamStates',
  'lakeCamDay',
  'lakeCamChecks',
  'lakeCamTroubles',
  'lakeCamOpens',
] as const;
type GoneTable = (typeof GONE_TABLES)[number];
type GoneRow = Doc<GoneTable>;

/** Cameras asked about, and rows deleted, in one pass. */
const A_PASS = 100;

/** The next rows in this table, by camera: those after `after`, or this one camera's own. */
function rowsOf(
  ctx: MutationCtx,
  table: GoneTable,
  which: { after: Id<'lakeCams'> | null } | { of: Id<'lakeCams'> },
  count: number,
): Promise<GoneRow[]> {
  const index = {
    lakeCamStates: 'by_camera',
    lakeCamDay: 'by_camera_goes',
    lakeCamChecks: 'by_camera',
    lakeCamTroubles: 'by_camera_started',
    lakeCamOpens: 'by_camera_day',
  } as const;
  // The five indexes differ in name alone: each begins with the camera.
  return ctx.db
    .query(table as 'lakeCamStates')
    .withIndex(index[table] as 'by_camera', (q) => {
      if ('of' in which) return q.eq('cameraId', which.of);
      return which.after === null ? q : q.gt('cameraId', which.after);
    })
    .take(count);
}

/** Files first: the row is what finds them. `false` when storage wouldn't, and the row is kept. */
async function clearRow(
  ctx: MutationCtx,
  table: GoneTable,
  row: GoneRow,
  now: number,
): Promise<boolean> {
  if (table === 'lakeCamStates') {
    const { pictureFileId, filesOwed = [] } = row as Doc<'lakeCamStates'>;
    const files = [...filesOwed, ...(pictureFileId !== undefined ? [pictureFileId] : [])];
    const owed = await deleteFiles(ctx, files);
    if (owed.length > 0) {
      const { _id, cameraId } = row;
      await ctx.db.replace(_id as Id<'lakeCamStates'>, { cameraId, filesOwed: owed });
      return false;
    }
  }
  if (table === 'lakeCamDay') return erase(ctx, row as Doc<'lakeCamDay'>);
  if (table === 'lakeCamChecks' && (row as Doc<'lakeCamChecks'>).storing !== undefined) {
    await deleteLeftBehind(ctx, row as Doc<'lakeCamChecks'>, now);
    const left = (await ctx.db.get(row._id)) as Doc<'lakeCamChecks'> | null;
    if (left?.storing !== undefined) return false;
  }
  await ctx.db.delete(row._id);
  return true;
}

/**
 * One pass over one table, from the camera after `after`. Steps from camera to camera, since opens have
 * a row for every day. `last` is where the next pass over it starts.
 */
export async function clearGone(
  ctx: MutationCtx,
  table: GoneTable,
  after: Id<'lakeCams'> | null,
  now: number,
): Promise<{ done: boolean; last: Id<'lakeCams'> | null }> {
  let last = after;
  let deleted = 0;
  for (let cameras = 0; cameras < A_PASS; cameras++) {
    const [row] = await rowsOf(ctx, table, { after: last }, 1);
    if (row === undefined) return { done: true, last };
    if ((await ctx.db.get(row.cameraId)) === null) {
      const room = A_PASS - deleted;
      const rows = await rowsOf(ctx, table, { of: row.cameraId }, room);
      for (const each of rows) if (await clearRow(ctx, table, each, now)) deleted++;
      // The next pass begins with what's left of this one, or past it when a whole pass of it wouldn't go.
      if (rows.length === room) return { done: false, last: deleted > 0 ? last : row.cameraId };
    }
    last = row.cameraId;
  }
  return { done: false, last };
}
