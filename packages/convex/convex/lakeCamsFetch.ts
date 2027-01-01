'use node';

/**
 * **The picture keeper's fetches** (Phase B10 §2.2), for `lakeCamsChecker.ts`. In Node for the memory: a
 * road feed is 15.7 MB, and core's cleaner asks for 64 MiB with nothing else held. One visit at a time,
 * so one camera's picture is held at once, or one road network's few.
 *
 * A picture is fetched, cleaned (D449), and stored only when it isn't the one already kept. Storing a
 * file and writing its row are two steps, so a note is made before the first (`lib/lakeCams/files.ts`).
 */

import { createHash } from 'node:crypto';
import { cleanImage, looksBlank, PICTURE_RUN_MS, SAME_HOST_GAP_MS } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { type ActionCtx, internalAction } from './_generated/server';
import { cameraFileType } from './lib/lakeCams/files';
import type { LookDone, PicturesRan } from './lib/lakeCams/looks';
import { type Picture, picturesOf } from './lib/lakeCams/pictures';
import { standInBaseUrl } from './weather';

/** The longest a run waits for one server. Past it the camera stays due, and the next one goes. */
const PATIENCE_MS = 3 * SAME_HOST_GAP_MS;

/** The picture as we'd keep it. Hashed once clean, so a new date inside the same picture isn't a new one. */
function cleaned(picture: Extract<Picture, { ok: true }>) {
  if (looksBlank(picture.bytes.length)) return { ok: false, why: 'tiny_file' } as const;
  const clean = cleanImage(picture.bytes);
  // Most browsers can't draw a HEIC.
  if (!clean.ok || clean.type === 'heic') return { ok: false, why: 'not_a_picture' } as const;
  const hash = createHash('sha256').update(clean.bytes).digest('hex');
  return { ...clean, hash };
}

/** Look at the cameras one claimed visit serves, and write down what was found. */
async function lookAt(
  ctx: ActionCtx,
  cameraIds: Id<'lakeCams'>[],
  ran: PicturesRan,
): Promise<string[]> {
  const asked = await ctx.runQuery(internal.lakeCamsChecker.picturesToFetch, { cameraIds });
  if (asked.length === 0) return [];
  // The look's own time is from before it: a picture is never taken to be newer than that.
  const at = Date.now();
  const pictures = await picturesOf(
    asked.map((a) => a.source),
    { standIn: standInBaseUrl('LAKE_CAMS_BASE_URL') },
  );
  const ms = Date.now() - at;
  const failures: string[] = [];
  for (const [i, { cameraId, name, source, keptHash }] of asked.entries()) {
    const picture = pictures[i] as Picture;
    const got = picture.ok ? cleaned(picture) : picture;
    const facts = picture.ok
      ? { movedTo: picture.movedTo, certificateEndsAt: picture.certificateEndsAt }
      : {};
    let storing: { storingAt: number; fileId: Id<'_storage'> } | undefined;
    if (got.ok && got.hash !== keptHash) {
      const storingAt = Date.now();
      const noted = await ctx.runMutation(internal.lakeCamsChecker.aboutToStore, {
        cameraId,
        at: storingAt,
      });
      if (!noted) continue; // Deleted meanwhile.
      const type = cameraFileType(got.type, cameraId, storingAt);
      const fileId = await ctx.storage.store(new Blob([got.bytes], { type }));
      storing = { storingAt, fileId };
    }
    const done: LookDone = await ctx.runMutation(internal.lakeCamsChecker.pictureLooked, {
      cameraId,
      source,
      at,
      ms,
      ...facts,
      ...(storing !== undefined ? { storingAt: storing.storingAt } : {}),
      got: got.ok
        ? {
            ok: true,
            hash: got.hash,
            bytes: got.bytes.length,
            width: got.width,
            height: got.height,
            ...(picture.ok && picture.takenAt !== undefined ? { takenAt: picture.takenAt } : {}),
            ...(storing !== undefined ? { fileId: storing.fileId } : {}),
          }
        : { ok: false, why: got.why },
    });
    ran.looked++;
    if (!got.ok) {
      ran.failed++;
      failures.push(`${name}: no picture (${got.why.replaceAll('_', ' ')})`);
    }
    if (done.stored) ran.stored++;
    if (done.turned === 'on') ran.turnedOn++;
    if (done.turned === 'off') ran.turnedOff++;
  }
  return failures;
}

const newRun = (): PicturesRan => ({
  looked: 0,
  stored: 0,
  failed: 0,
  stopped: 0,
  turnedOn: 0,
  turnedOff: 0,
});

/** The schedule's: claims each visit just before making it, so what a cut-off run missed is still due. */
export const visitAll = internalAction({
  args: { cameraIds: v.array(v.id('lakeCams')) },
  handler: async (ctx, { cameraIds }): Promise<PicturesRan & { lines: string[] }> => {
    const startedAt = Date.now();
    const ran = newRun();
    const lines: string[] = [];
    for (const [i, cameraId] of cameraIds.entries()) {
      if (Date.now() - startedAt >= PICTURE_RUN_MS) {
        lines.push(`Out of time: ${cameraIds.length - i} visits wait for the next run`);
        break;
      }
      try {
        const { claimed, at } = await ctx.runMutation(internal.lakeCamsChecker.claim, {
          cameraIds: [cameraId],
          now: Date.now(),
          patience: PATIENCE_MS,
        });
        // Its server's turn. One taken down while we wait is never asked for: `lookAt` reads it after.
        const wait = at - Date.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        lines.push(...(await lookAt(ctx, claimed, ran)));
      } catch (err) {
        // Ours, not the camera's: its row says nothing of it, and the next camera gets its look.
        ran.stopped++;
        console.error('lake cams: a look stopped partway', err);
        lines.push('A look stopped partway');
      }
    }
    return { ...ran, lines };
  },
});

/** A staff press's look, run when its server's turn comes. Its visit is already claimed. */
export const look = internalAction({
  args: { cameraIds: v.array(v.id('lakeCams')) },
  handler: async (ctx, { cameraIds }): Promise<null> => {
    await lookAt(ctx, cameraIds, newRun());
    return null;
  },
});
