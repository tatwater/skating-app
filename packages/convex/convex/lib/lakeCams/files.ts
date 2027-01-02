/**
 * **A stored camera picture says whose it is**, as a parameter on its content type, so it still serves
 * as the picture it is. An action stores a file and only then writes its row; the tag is how a file
 * left between the two, by a run that was cut off, is found again and deleted.
 */

import {
  CONVEX_NODE_ACTION_LIMIT_MS,
  IMAGE_CONTENT_TYPES,
  type KeptImageType,
} from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { MutationCtx } from '../../_generated/server';
import { deleteStoredBlob } from '../storageBlobs';
import { dayRows } from './day';
import { stateOf } from './rows';

const TAG = 'gli-lake-cam';
/** The file's clock and the run's may differ by this much. */
const CLOCK_MARGIN_MS = 60_000;
/** Files read for one cut-off store. */
const SCAN = 4_000;

const tagOf = (cameraId: string, at: number) => `${TAG}=${cameraId}-${at}`.toLowerCase();

/** The content type a picture is stored under. `at` is its entry in `lakeCamChecks.storing`. */
export const cameraFileType = (type: KeptImageType, cameraId: string, at: number): string =>
  `${IMAGE_CONTENT_TYPES[type]}; ${tagOf(cameraId, at)}`;

const isTagged = (contentType: string | undefined, tag: string) =>
  (contentType ?? '').split(';').some((p) => p.trim().toLowerCase() === tag);

/** Whether this stored file is the one that look stored: a storage id alone could name any file. */
export async function isCameraFile(
  ctx: MutationCtx,
  fileId: Id<'_storage'>,
  cameraId: string,
  at: number | undefined,
): Promise<boolean> {
  const file = await ctx.db.system.get(fileId);
  return file !== null && at !== undefined && isTagged(file.contentType, tagOf(cameraId, at));
}

/**
 * Delete what a cut-off run stored for this camera and never wrote down. Only once that run can't be
 * alive, so a picture about to be kept is never taken. Returns how many files went.
 */
export async function deleteLeftBehind(
  ctx: MutationCtx,
  checks: Doc<'lakeCamChecks'>,
  now: number,
): Promise<number> {
  const over = (at: number) => now - at > CONVEX_NODE_ACTION_LIMIT_MS;
  // One a call: each reads a window of the storage table.
  const at = checks.storing?.find(over);
  if (at === undefined) return 0;
  const { storingRead: read } = checks;
  const files = await ctx.db.system
    .query('_storage')
    .withIndex('by_creation_time', (q) =>
      q
        .gt('_creationTime', read?.of === at ? read.to : at - CLOCK_MARGIN_MS)
        .lt('_creationTime', at + CONVEX_NODE_ACTION_LIMIT_MS + CLOCK_MARGIN_MS),
    )
    .take(SCAN);
  const newest = (await stateOf(ctx, checks.cameraId))?.pictureFileId;
  const day = await dayRows(ctx, checks.cameraId);
  const kept = new Set<string | undefined>([newest, ...day.map((row) => row.fileId)]);
  const tag = tagOf(checks.cameraId, at);
  let gone = 0;
  for (const file of files) {
    if (!isTagged(file.contentType, tag) || kept.has(file._id)) continue;
    // Not deleted: `storing` keeps its entry, and the next call tries again.
    if ((await deleteStoredBlob(ctx, file._id)) !== null) return gone;
    gone++;
  }
  const last = files[SCAN - 1];
  if (gone === 0 && last !== undefined) {
    // More files than one pass reads: the next goes on from here.
    await ctx.db.patch(checks._id, { storingRead: { of: at, to: last._creationTime } });
    return 0;
  }
  const storing = checks.storing?.filter((t) => t !== at);
  await ctx.db.patch(checks._id, {
    storing: storing?.length ? storing : undefined,
    storingRead: undefined,
  });
  return gone;
}
