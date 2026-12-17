'use node';

/**
 * **The run that keeps an email's images, in Convex's Node.js runtime** (B06-6, plan §3.5; D450;
 * moved here by the lane-neutral pass, 2026-12-14). Scheduled by a lane's filing and by its watch
 * (`lib/emailImages`' `queueImages` and `watchImages`, as `internal.emailImagesKeep.keep`); its steps
 * are the mutations in `emailImages.ts` (`claim`, `release`, `attach`), the fetch is
 * `lib/resendInbound.ts` (the one reader of the inbound key: this file imports its fetch and never
 * reads a variable itself), the cleaning is core's `cleanImage`.
 *
 * **Why Node, and the memory contract.** Core's cleaner asks its caller for a runtime of at least
 * 64 MiB with nothing else held (its 40 MiB `MEMORY_BUDGET` of typed arrays, the input and output
 * included, and the 24 MiB heap its attack corpus holds each case to), and 10 MiB more for every
 * further copy of an input or output the caller keeps. This run keeps more than that — the fetch's
 * growing buffer, the `Blob` the store is handed, the upload's own copy — so the default runtime's
 * 64 MiB would not do. Twice `KEEP_IMAGE_WORST_BYTES` (114 MiB, every step's worst counted as if
 * nothing were collected between them) is under Node's documented 512 MiB: arithmetic on constants,
 * which a test checks, not a measurement. The run's whole path for the corpus's worst cases was
 * measured once, by hand, at 62 MiB of resident memory added (`lib/emailImages`, with its date).
 * The run holds **one image at a time**: the fetched bytes are the cleaner's one input
 * (`fetchAndClean`'s `got`, out of scope with its answer), the cleaned bytes the one output, stored,
 * attached, then out of scope before the next image is claimed; it still hands its continuation the
 * rest ({@link KEEP_RUN_MS}). The memory is headroom, not a reason to hold five at once. Memory is not
 * raised (`node.defaultMemoryMb` stays unset).
 *
 * **The limits relied on**, as Convex documents them (read 2026-12-14), but one:
 *
 * - docs.convex.dev/production/state/limits — "Node runtime action execution time": **10 minutes**
 *   in the docs, but **measured at 25** on dev, 2026-12-17 (Ma27; core's
 *   `CONVEX_NODE_ACTION_LIMIT_MS`), which is `ACTION_LIFETIME_MS`, the window a dead run's file is
 *   searched in — taken at the measured, longer value, so no live run's file is ever searched for
 *   as a dead one's; "Node.js runtime: 512 MiB RAM, or 2048 MiB with `node.defaultMemoryMb`"; "Node
 *   actions only support arguments up to 5MiB" (the run's are a lane, an id and two numbers); a
 *   scheduled function's arguments, 4 MiB (the continuation's are the same few).
 * - docs.convex.dev/functions/runtimes — "Files with the "use node" directive should not contain any
 *   Convex queries or mutations"; "files without the "use node" directive should not import any
 *   files with the "use node" directive". The Node version is `convex.json`'s `node.nodeVersion`
 *   ("24": Convex's default, and the newest this repo's Convex CLI lists; the docs also list 26).
 *   A self-hosted backend ignores the setting and uses its own.
 *
 * The one time bound that matters is one run's: {@link KEEP_RUN_MS} of claiming plus the last
 * image's `IMAGE_FETCH_WORST_MS` (262 s) and its clean and store, inside 10 minutes — well inside
 * the measured 25.
 *
 * Its name is a scheduled reference: keep it, or a run in flight at a deploy never starts.
 */

import { cleanImage, type ImageCleanDetail } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalAction } from './_generated/server';
import { emailImageLanes } from './lib/emailImageLanes';
import {
  FETCH_RETRY_WAIT_MS,
  FETCH_TRIES_PER_RUN,
  factsOfCleaned,
  factsToStore,
  type ImageClaim,
  imageContentType,
  KEEP_RUN_MS,
  keepHopsOf,
  notKeptOfRefusal,
  refusalLogOf,
  waitBetweenTries,
  whyOfFetch,
} from './lib/emailImages';
import { type AttachmentFetch, fetchImageAttachment } from './lib/resendInbound';
import { emailImageLane, emailImageMessageId } from './lib/validators';

/** One image's fetch, tried again once by this run when the failure may pass. */
async function fetchOnce(claimed: ImageClaim): Promise<AttachmentFetch> {
  let got = await fetchImageAttachment(claimed.emailId, claimed.attachmentId);
  for (let tries = 1; !got.ok && tries < FETCH_TRIES_PER_RUN; tries++) {
    if (whyOfFetch(got.error) !== null || got.error === 'rateLimited') break;
    await waitBetweenTries(FETCH_RETRY_WAIT_MS);
    got = await fetchImageAttachment(claimed.emailId, claimed.attachmentId);
  }
  return got;
}

/**
 * One image, fetched and cleaned — its own function, so the fetched bytes are out of scope (and free
 * to collect) before the cleaned copy is stored.
 */
async function fetchAndClean(
  claimed: ImageClaim,
): Promise<
  | { ok: true; cleaned: Extract<ReturnType<typeof cleanImage>, { ok: true }> }
  | { ok: false; why: ReturnType<typeof whyOfFetch>; detail?: ImageCleanDetail; cls: string }
> {
  const got = await fetchOnce(claimed);
  if (!got.ok) {
    return {
      ok: false,
      why: whyOfFetch(got.error),
      cls: `fetch ${got.error}${got.error === 'http' ? ` ${got.status}` : ''}`,
    };
  }
  const cleaned = cleanImage(got.bytes);
  if (!cleaned.ok) {
    // Logged only as codes of core's closed lists, checked here, never anything of the file.
    return {
      ok: false,
      ...notKeptOfRefusal(cleaned.why, cleaned.detail),
      cls: refusalLogOf(cleaned.why, cleaned.detail),
    };
  }
  return { ok: true, cleaned };
}

/**
 * **The run that keeps a message's images**, scheduled by filing (and by its watch): each candidate
 * claimed in order, fetched, cleaned and stored under the type its bytes are — tagged with its row,
 * so a run that dies leaves nothing the watch can't find — then attached. Strictly one at a time. A
 * failure that may pass leaves the image for the watch's run; anything else lists it not kept.
 *
 * **It never outlives its action.** Once it has claimed for {@link KEEP_RUN_MS} it claims nothing
 * more and schedules a continuation of itself from the next image (`after`), counted in `hop`: each
 * continuation starts past the last image its run reached, and there are at most its lane's `keepHopsOf`.
 * Logs carry outcomes and classes only.
 */
export const keep = internalAction({
  args: {
    lane: emailImageLane,
    messageId: emailImageMessageId,
    after: v.optional(v.number()),
    hop: v.optional(v.number()),
  },
  handler: async (ctx, { lane, messageId, ...args }): Promise<null> => {
    const binding = emailImageLanes.of(lane);
    const hops = keepHopsOf(binding);
    const startedAt = Date.now();
    const hop = args.hop ?? 0;
    let after = args.after ?? -1;
    for (let claims = 0; ; claims++) {
      if (claims > 0 && Date.now() - startedAt >= KEEP_RUN_MS) {
        if (hop + 1 < hops) {
          await ctx.scheduler.runAfter(0, internal.emailImagesKeep.keep, {
            lane,
            messageId,
            after,
            hop: hop + 1,
          });
          console.log(`${lane} images: handed on to a continuation`);
        } else console.warn(`${lane} images: out of continuations; the watch takes the rest`);
        return null;
      }
      const claimed = await ctx.runMutation(internal.emailImages.claim, {
        lane,
        messageId,
        after,
      });
      if (claimed === null) return null;
      after = claimed.ordinal;
      const done = await fetchAndClean(claimed);
      if (!done.ok) {
        const out = await ctx.runMutation(internal.emailImages.release, {
          imageId: claimed.imageId,
          claimedAt: claimed.claimedAt,
          why: done.why,
          ...(done.detail !== undefined ? { detail: done.detail } : {}),
        });
        console.warn(`${lane} images: not kept now (${done.cls}; ${out})`);
        continue;
      }
      // The stored size, before any turn, and the turn its orientation asks for (`StoredImage`);
      // of the photo's facts, only those its lane keeps, so nothing else leaves this action.
      const { type, bytes, width, height, orientation } = done.cleaned;
      const facts = factsToStore(binding, factsOfCleaned(done.cleaned.facts), Date.now());
      const storageId: Id<'_storage'> = await ctx.storage.store(
        new Blob([bytes], { type: imageContentType(type, claimed.imageId) }),
      );
      const out = await ctx.runMutation(internal.emailImages.attach, {
        lane,
        imageId: claimed.imageId,
        claimedAt: claimed.claimedAt,
        storageId,
        type,
        bytes: bytes.length,
        width,
        height,
        orientation,
        facts,
      });
      console.log(`${lane} images: ${out} (${type})`);
    }
  },
});
