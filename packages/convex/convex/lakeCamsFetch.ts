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
import {
  cleanImage,
  type LookFailure,
  looksBlank,
  PICTURE_RUN_MS,
  RETRY_LOOK_MS,
  SAME_HOST_GAP_MS,
  sniffImage,
  worthARetry,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { type ActionCtx, internalAction } from './_generated/server';
import { cameraFileType } from './lib/lakeCams/files';
import type { LookDone, PicturesRan } from './lib/lakeCams/looks';
import { type Picture, picturesOf } from './lib/lakeCams/pictures';
import type { Answer } from './lib/lakeCams/request';
import { standInBaseUrl } from './weather';

/** The longest a run waits for one server. Past it the camera stays due, and the next one goes. */
const PATIENCE_MS = 3 * SAME_HOST_GAP_MS;

/** Whether a file that won't clean only stops short: a JPEG with no end marker, a PNG with no last chunk. */
function stopsShort(bytes: Uint8Array): boolean {
  const type = sniffImage(bytes);
  const end = Buffer.from(bytes.subarray(-4_096));
  if (type === 'jpeg') return !end.includes(Buffer.from([0xff, 0xd9]));
  return type === 'png' && !end.includes('IEND');
}

/** The picture as we'd keep it. Hashed once clean, so a new date inside the same picture isn't a new one. */
function cleaned({ bytes, answer }: Extract<Picture, { ok: true }>) {
  const not = (why: LookFailure, hint: string) =>
    ({ ok: false, why, ...(answer ? { answer: { ...answer, hint } } : {}) }) as const;
  if (looksBlank(bytes.length)) return not('tiny_file', `${bytes.length} bytes`);
  const clean = cleanImage(bytes);
  if (!clean.ok) {
    const short = stopsShort(bytes);
    return not(short ? 'cut_off' : 'not_a_picture', `The cleaner says ${clean.detail}`);
  }
  // Most browsers can't draw one.
  if (clean.type === 'heic') return not('not_a_picture', 'A HEIC');
  const hash = createHash('sha256').update(clean.bytes).digest('hex');
  return { ...clean, hash };
}

/** One camera's look, made and not yet written down. */
interface Look {
  asked: Asked;
  at: number;
  ms: number;
  /** What its server said beside the picture. Never the bytes as sent: a failed look waits for its retry. */
  facts: { movedTo?: string; certificateEndsAt?: number };
  takenAt?: number;
  got: ReturnType<typeof cleaned> | Extract<Picture, { ok: false }>;
}
type Asked = FunctionReturnType<typeof internal.lakeCamsChecker.picturesToFetch>[number];

/** Ask after the cameras one claimed visit serves. */
async function lookAt(ctx: ActionCtx, cameraIds: Id<'lakeCams'>[]): Promise<Look[]> {
  const asked = await ctx.runQuery(internal.lakeCamsChecker.picturesToFetch, { cameraIds });
  if (asked.length === 0) return [];
  // The look's own time is from before it: a picture is never taken to be newer than that.
  const at = Date.now();
  const pictures = await picturesOf(
    asked.map((a) => a.source),
    { standIn: standInBaseUrl('LAKE_CAMS_BASE_URL') },
  );
  const ms = Date.now() - at;
  return asked.map((a, i) => {
    const picture = pictures[i] as Picture;
    if (!picture.ok) return { asked: a, at, ms, facts: {}, got: picture };
    const { movedTo, certificateEndsAt, takenAt } = picture;
    return {
      asked: a,
      at,
      ms,
      facts: { movedTo, certificateEndsAt },
      takenAt,
      got: cleaned(picture),
    };
  });
}

/**
 * Whether to ask once more, later this turn: an owner's own address, at what may have been a bad moment. A
 * feed built to be asked is left until its next visit, and so is a server that told us no.
 */
const mayRetry = ({ asked, got }: Look): boolean =>
  asked.source.from === 'address' && !got.ok && worthARetry(got.why, got.answer?.status);

/** What came instead, for the run's own lines: ": 403, text/html, Access denied". */
function came(answer: Answer | undefined): string {
  if (answer === undefined) return '';
  const { status, type, bytes, hint } = answer;
  const size = bytes === undefined ? undefined : `${bytes} bytes`;
  return `: ${[status, type, size, hint].filter((part) => part !== undefined).join(', ')}`;
}

/** Write down what a look found, and its picture when it's a new one. Returns a line for one without. */
async function writeDown(
  ctx: ActionCtx,
  { asked, at, ms, facts, takenAt, got }: Look,
  ran: PicturesRan,
  first?: Look,
): Promise<string[]> {
  const { cameraId, name, source, keptHash } = asked;
  let storing: { storingAt: number; fileId: Id<'_storage'> } | undefined;
  if (got.ok && got.hash !== keptHash) {
    const storingAt = Date.now();
    const noted = await ctx.runMutation(internal.lakeCamsChecker.aboutToStore, {
      cameraId,
      at: storingAt,
    });
    if (!noted) return []; // Deleted meanwhile.
    const type = cameraFileType(got.type, cameraId, storingAt);
    const fileId = await ctx.storage.store(new Blob([got.bytes], { type }));
    storing = { storingAt, fileId };
  }
  const firstAnswer = first !== undefined && !first.got.ok ? first.got.answer : undefined;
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
          ...(takenAt !== undefined ? { takenAt } : {}),
          ...(storing !== undefined ? { fileId: storing.fileId } : {}),
        }
      : { ok: false, why: got.why, ...(got.answer ? { answer: got.answer } : {}) },
    ...(first !== undefined ? { retried: firstAnswer ? { answer: firstAnswer } : {} } : {}),
  });
  ran.looked++;
  if (done.stored) ran.stored++;
  if (done.turned === 'on') ran.turnedOn++;
  if (done.turned === 'off') ran.turnedOff++;
  if (got.ok) return [];
  ran.failed++;
  return [`${name}: no picture (${[got.why.replaceAll('_', ' '), came(got.answer)].join('')})`];
}

/**
 * The one retry of a look that failed, at its server's next turn and never straight after. What is written
 * down is this one's own time and answer; the first stands when there's no second.
 */
async function lookAgain(ctx: ActionCtx, first: Look, ran: PicturesRan): Promise<string[]> {
  const { cameraId } = first.asked;
  let second: Look | undefined;
  try {
    await sleep(first.at + first.ms + RETRY_LOOK_MS - Date.now());
    const at = await ctx.runMutation(internal.lakeCamsChecker.claimAgain, {
      cameraId,
      now: Date.now(),
      patience: PATIENCE_MS,
    });
    if (at !== null) {
      await sleep(at - Date.now());
      [second] = await lookAt(ctx, [cameraId]);
    }
  } catch (err) {
    // Our own trouble, and the run says so. What the first look found is still the camera's.
    await writeDown(ctx, first, ran);
    throw err;
  }
  return second === undefined ? writeDown(ctx, first, ran) : writeDown(ctx, second, ran, first);
}

const sleep = (ms: number) =>
  ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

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
    /** One camera's trouble is its own, and ours isn't the camera's: its row says nothing of that. */
    const attempt = async (work: () => Promise<void>) => {
      try {
        await work();
      } catch (err) {
        ran.stopped++;
        console.error('lake cams: a look stopped partway', err);
        lines.push('A look stopped partway');
      }
    };
    const again: Look[] = [];
    for (const [i, cameraId] of cameraIds.entries()) {
      if (Date.now() - startedAt >= PICTURE_RUN_MS) {
        lines.push(`Out of time: ${cameraIds.length - i} visits wait for the next run`);
        break;
      }
      await attempt(async () => {
        const { claimed, at } = await ctx.runMutation(internal.lakeCamsChecker.claim, {
          cameraIds: [cameraId],
          now: Date.now(),
          patience: PATIENCE_MS,
        });
        // Its server's turn. One taken down while we wait is never asked for: `lookAt` reads it after.
        await sleep(at - Date.now());
        for (const look of await lookAt(ctx, claimed)) {
          if (mayRetry(look)) again.push(look);
          else lines.push(...(await writeDown(ctx, look, ran)));
        }
      });
    }
    // After everybody else has had their turn. A run out of time writes down the first look's answer.
    for (const look of again) {
      await attempt(async () => {
        const late = Date.now() - startedAt >= PICTURE_RUN_MS;
        lines.push(...(await (late ? writeDown(ctx, look, ran) : lookAgain(ctx, look, ran))));
      });
    }
    return { ...ran, lines };
  },
});

/** A staff press's look, run when its server's turn comes. Its visit is already claimed. */
export const look = internalAction({
  args: { cameraIds: v.array(v.id('lakeCams')) },
  handler: async (ctx, { cameraIds }): Promise<null> => {
    const ran = newRun();
    for (const look of await lookAt(ctx, cameraIds)) {
      await (mayRetry(look) ? lookAgain(ctx, look, ran) : writeDown(ctx, look, ran));
    }
    return null;
  },
});
