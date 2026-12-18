/**
 * **Keeping emailed images, for any inbox** (B06-6, plan §3.5; D450): the mechanism
 * `convex/emailImages.ts` and the keep run (`convex/emailImagesKeep.ts`, a Node.js action) drive. It knows nothing of
 * support, tickets or the Inbox: each lane is a binding (`lib/emailImageLanes`; support's is
 * `lib/supportEmailImages`), and every row and every total carries its lane.
 *
 * An email's image candidates (core's `sortAttachments`, at most the lane's `perMessage`, chosen from
 * the listing as hints) each get one `emailImages` row, written by the lane's filing in the
 * transaction that writes its message ({@link queueImages}), with the run that keeps them and its
 * watch scheduled there too. The run takes them **one at a time, in order** ({@link claimImage}):
 * fetch (`lib/resendInbound`, the one reader of the inbound key), clean (core's `cleanImage`, which
 * keeps an image only once its verifier proves its hidden details gone), store under the type its
 * bytes are, and attach ({@link attachImage}) — the one mutation that names the stored file, on the
 * row and (through the lane's `attachKept`) on its message at once. An image that isn't kept is
 * listed on the message with its reason ({@link settleNotKept}, the lane's `listNotKept`). A run
 * claims for about five minutes ({@link KEEP_RUN_MS}), then hands the rest to a continuation, so it
 * never outlives its action.
 *
 * **A ceiling on what is kept, a lane at a time.** A kept image lives until its message is erased, so
 * the day caps alone don't bound what is stored: each lane's total (`lib/emailImageTotals`, exact to
 * the byte) holds its `caps.bytesMax`. A claim lists `storageFull` without a fetch once it is
 * reached, and an attach refuses the file that would pass it; the lane hears (`onCapReached`) when
 * a kept file fills the room exactly, and when one is refused for it.
 *
 * **No stored file is ever left that nothing can name.** Every file a run stores carries its row's id
 * in its content type (`gli-email-image=<id>`, a MIME parameter: it still serves as the image it
 * is), and a run is an action, which lives at most {@link ACTION_LIFETIME_MS}. So a run that dies
 * between storing and attaching leaves a file only inside its own window — its claim to the end of
 * its lifetime — where {@link reconcileDead} searches `_storage` for that tag, paged to the end,
 * before the row may be tried again; the watch does it minutes later, and the daily sweep
 * ({@link sweepImages}, over every lane) catches whatever the watch didn't. The search deletes only
 * files carrying the tag of a row that never named them, and never one a photo or the photo ledger
 * names. A delete that fails leaves a `doomed` tombstone naming the file, retried on a widening
 * schedule until it is gone ({@link letFileGo}). And a row whose message is gone — a deleter that
 * forgot to erase its images ({@link eraseImagesOfMessage}) — is let go by the sweep's drift check,
 * whatever its state: a kept one's file with it, a queued or not-kept one's address and name.
 *
 * **A storage id is a key, both ways.** A skater's photo paths refuse a file carrying the tag
 * (`lib/photoFiles.fileTaken`), and the search here refuses a file a photo names.
 *
 * **Exactly once.** The row is the idempotency key: a claim moves it `pending → storing` and stamps
 * `claimedAt`; only the run holding that stamp may attach or release it, so a run that lost its claim
 * (reconciled while it was slow, or erased) finds itself stale and lets its file go.
 *
 * **Bounded.** A message's rows: at most its lane's `perMessage` (`by_lane_message`). The day caps
 * read at most the lane's `perDay` + 1 and `perSenderDay` + 1 rows, through indexes that lead with the
 * lane and give a lower bound on `keptAt`. The sweep reads pages of fixed size, every read charged to
 * one budget. Nothing here scales with the corpus.
 *
 * **Logs carry outcomes and classes only**, each led by its lane (`support images: …`) — never an
 * address, a name, an id of the provider's or a URL (the download URL never leaves
 * `lib/resendInbound`).
 */

import {
  type ImageFacts as CleanedImageFacts,
  CONVEX_NODE_ACTION_LIMIT_MS,
  type GpsPosition,
  IMAGE_CLEAN_DETAILS,
  IMAGE_CLEAN_REFUSALS,
  IMAGE_DAY_MS,
  type ImageCandidate,
  type ImageCleanDetail,
  type ImageCleanRefusal,
  type ImageNotKeptReason,
  type KeptImageType,
  keptImageName,
  MAX_CLEAN_GROWTH,
  MAX_IMAGE_BYTES,
  MEMORY_BUDGET,
  nearMarksOf,
  positionToStore,
  type ReadCapability,
  type StoredTakenAt,
  type TakenAt,
  takenAtToStore,
} from '@skating/core';
import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type {
  EmailImageBinding,
  EmailImageLanes,
  EmailImageMessageId,
  EmailImageParentId,
  EmailImageRow,
  KeptImageEntry,
} from './emailImageLanes';
import { isImageFileOf } from './emailImageTag';
import { countKept, imageTotals, uncountDeleted } from './emailImageTotals';
import type { EmailImageLane } from './enums';
import { photoNamesFile } from './photoFiles';
import { ReadBudget, ROW_MAX } from './readBudget';
import type { AttachmentFetchError } from './resendInbound';
import { deleteStoredBlob } from './storageBlobs';

export { imageContentType, isImageFileOf } from './emailImageTag';

/**
 * **A run's longest life**: Convex's limit on a Node.js action (the run is one,
 * `emailImagesKeep.ts`), measured at 25 minutes (core's `CONVEX_NODE_ACTION_LIMIT_MS`; Convex's docs
 * say 10). A claim older than this is not running.
 */
export const ACTION_LIFETIME_MS = CONVEX_NODE_ACTION_LIMIT_MS;
/** How many runs may try one image: the first, and the watch's one later try. */
export const IMAGE_RUNS = 2;
/** How many times one run tries a fetch that failed for a reason that may pass (a reset, a 5xx). */
export const FETCH_TRIES_PER_RUN = 2;
/** The wait between those tries. */
export const FETCH_RETRY_WAIT_MS = 2_000;
/** How a run waits between two tries of one fetch: a timer (a test records it instead). */
export function waitBetweenTries(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
/**
 * **The longest one image can take a run**, from `lib/resendInbound`'s own bounds: the attachment's
 * answer is three tries of at most 30 s with two waits of at most 5 s between them (100 s), its
 * download another 30 s, and the fetch is tried twice ({@link FETCH_TRIES_PER_RUN}) with
 * {@link FETCH_RETRY_WAIT_MS} between: 262 s. Cleaning and storing take seconds more.
 */
export const IMAGE_FETCH_WORST_MS = 2 * (3 * 30_000 + 2 * 5_000 + 30_000) + FETCH_RETRY_WAIT_MS;
/**
 * **How long a run claims new images**: about five minutes of wall time. Past it, the run claims
 * nothing more and hands the rest to a continuation of itself, so one run never outlives its action
 * — five minutes and the last image's {@link IMAGE_FETCH_WORST_MS} is 562 s, under ten minutes, the
 * bound the run was sized to before the limit was measured; {@link ACTION_LIFETIME_MS} leaves far
 * more for its clean, its store and its attach (a 10 MB image's whole turn, fetch to attach, took
 * about a quarter of a second on a local backend, 2026-12-14).
 */
export const KEEP_RUN_MS = 5 * 60 * 1000;
/** A Node action's memory, as Convex documents it: 512 MiB (`node.defaultMemoryMb` unset). */
export const KEEP_RUN_MEMORY = 512 * 1024 * 1024;
/**
 * **What one image may hold at once in the keep run, at its worst** — the memory contract with core's
 * cleaner (`cleanImage`'s doc), counted as if nothing were ever collected between the run's steps:
 *
 * - **the fetch** (`lib/resendInbound`'s `boundedBytes`): a buffer that grows by doubling to at most
 *   `MAX_IMAGE_BYTES`, so at most the old buffer and its successor at once, or the full buffer and
 *   its trimmed copy at the end — two copies;
 * - **the clean**: the cleaner's own `MEMORY_BUDGET` of typed arrays (the input it is passed once and
 *   the output included: the run holds the fetched bytes as that one input, `fetchAndClean`'s `got`,
 *   and keeps nothing else of them), and the heap it is held to in core's attack corpus — 24 MiB, of
 *   which it was measured to use at most 17.6;
 * - **the store**: the cleaned bytes (at most the input plus `MAX_CLEAN_GROWTH`), the `Blob` the store
 *   is handed, and one more copy for the upload's own — three.
 *
 * 114 MiB. The run holds one image at a time — the next is claimed only after this one's answer is
 * out of scope — so the most it should hold is this twice over (one image's garbage not yet collected
 * beside the next's peak), which is under {@link KEEP_RUN_MEMORY}. That is arithmetic on these
 * constants, which a test checks; it measures nothing.
 *
 * **A one-off measurement**, taken by hand on 2026-12-15 with a script that isn't in the repo and that
 * no test reruns: the whole path — the fetch from a 64 KiB-chunked stream, the clean, the `Blob` and a
 * read of it — on the corpus's worst cases (the progressive JPEG at the memory budget, the 10 MB
 * restart-marker JPEG, the 9.4 MB PNG at the inflate cap), in a child with a 24 MiB heap, used at most
 * 39.6 MiB of array buffers, 13.9 MiB of heap and 62.4 MiB of resident memory added: the most of two
 * runs, one on each side of the cleaner's last round. A change to the cleaner or to the run's path
 * makes it stale.
 */
export const KEEP_IMAGE_WORST_BYTES =
  2 * MAX_IMAGE_BYTES + MEMORY_BUDGET + 24 * 1024 * 1024 + 3 * (MAX_IMAGE_BYTES + MAX_CLEAN_GROWTH);
/**
 * **The most continuations of one run** ({@link KEEP_RUN_MS}): its lane's `perMessage`. Each claims
 * at least one image past the last one its run reached, so a run can't hand off more than once an
 * image anyway; a count carried in the arguments holds it there whatever happens, so a poisoned email
 * can't loop.
 */
export function keepHopsOf(binding: EmailImageBinding): number {
  return binding.caps.perMessage;
}
/**
 * When the watch looks after a run is scheduled: past a run's own bound ({@link KEEP_RUN_MS} and the
 * last image's {@link IMAGE_FETCH_WORST_MS}, under ten minutes). A claim still inside
 * {@link ACTION_LIFETIME_MS} then is looked at again a round later, never taken for dead.
 */
export const IMAGE_WATCH_MS = 15 * 60 * 1000;
/**
 * **The most rounds a message's watch runs**: its lane's `perMessage` times {@link IMAGE_RUNS}. A round schedules a run only while an image is left
 * that hasn't had its {@link IMAGE_RUNS} (each run that reaches an image counts one), so this is room
 * for every image's every run, one round apiece. Past it, what is still pending is listed not
 * fetched: no run reached it in all those rounds.
 */
export function watchRoundsOf(binding: EmailImageBinding): number {
  return binding.caps.perMessage * IMAGE_RUNS;
}
/** How long a watch waits for a first run the scheduler hasn't started, before trying again anyway. */
export const IMAGE_START_GRACE_MS = 60 * 60 * 1000;
/**
 * **How long a claim is dead before the daily sweep takes it**: its action's lifetime and two of its
 * watch's rounds, so a message whose watch is still scheduled keeps its later try.
 */
export const SWEEP_DEAD_AFTER_MS = ACTION_LIFETIME_MS + 2 * IMAGE_WATCH_MS;
/** Stored files one reconcile reads per pass of a dead claim's window; the rest next pass. */
export const SCAN_PAGE = 200;
/** A claim's window starts this long before its stamp, for any skew between two clocks. */
export const CLAIM_CLOCK_MARGIN_MS = 1_000;
/** Rows of each kind one sweep pass takes at most. */
export const SWEEP_PAGE = 20;
/** Rows one sweep pass checks for a message that's gone (the drift check). */
export const DRIFT_PAGE = 50;
/**
 * **The states the drift check lets go of** when their message is gone: a kept image (its file let go
 * and its bytes uncounted first), and a row still queued or listed not kept — each holds the sender's
 * address and the image's name, which nothing else would ever delete.
 */
const LEFT_BEHIND: ReadonlySet<EmailImageRow['state']> = new Set(['kept', 'pending', 'notKept']);
/**
 * How long a doomed file waits after each failed delete before the sweep's due read takes it again,
 * spaced as `lib/photoFiles` spaces its own: 1 min, 10 min, 1 h, then a day. The sweep runs nightly,
 * so in practice it is the next night's; what the spacing buys is that a file that won't delete
 * drops out of tonight's later passes and never holds the ones behind it.
 */
export const DOOMED_RETRY_MS = [60_000, 10 * 60_000, 60 * 60_000] as const;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The sweep's cron name (core's `RETENTION_JOBS`). */
export const SWEEP_JOB = 'sweep email images';
// ── Reads ────────────────────────────────────────────────────────────────────────────────────────

/** A message's rows, in order: at most its lane's `perMessage` (filing writes no more). */
export function imagesOfMessage(
  ctx: QueryCtx,
  binding: EmailImageBinding,
  messageId: EmailImageMessageId,
): Promise<EmailImageRow[]> {
  return ctx.db
    .query('emailImages')
    .withIndex('by_lane_message', (q) => q.eq('lane', binding.lane).eq('messageId', messageId))
    .take(binding.caps.perMessage);
}

/** Whether a claim may still be running. */
function alive(row: EmailImageRow, now: number): boolean {
  return row.claimedAt !== undefined && now < row.claimedAt + ACTION_LIFETIME_MS;
}

/**
 * **What the day's caps leave**: images the lane kept in the last rolling day from everyone (count
 * and bytes) and from this sender. Two bounded reads, each with a lower bound on `keptAt`, so a row never kept
 * (whose `keptAt` is absent and sorts first) is never read.
 */
async function dayKept(
  ctx: QueryCtx,
  binding: EmailImageBinding,
  fromEmail: string | undefined,
  now: number,
): Promise<{ count: number; bytes: number; sender: number }> {
  const since = now - IMAGE_DAY_MS;
  const { lane, caps } = binding;
  const all = await ctx.db
    .query('emailImages')
    .withIndex('by_lane_kept', (q) => q.eq('lane', lane).gt('keptAt', since))
    .take(caps.perDay + 1);
  const sender =
    fromEmail === undefined
      ? []
      : await ctx.db
          .query('emailImages')
          .withIndex('by_lane_from_kept', (q) =>
            q.eq('lane', lane).eq('fromEmail', fromEmail).gt('keptAt', since),
          )
          .take(caps.perSenderDay + 1);
  return {
    count: all.length,
    bytes: all.reduce((sum, r) => sum + (r.bytes ?? 0), 0),
    sender: sender.length,
  };
}

/** Which of the day's caps one more image would pass: everyone's `count` or `bytes`, or one `sender`'s. */
export type DayCap = 'count' | 'bytes' | 'sender';

/**
 * **Which of its lane's day caps one more image of `bytes` (0 before it is fetched) would pass**, or
 * `null`. Everyone's caps are asked first, so a day full for everyone reads as that even when this
 * sender's own is full too: only everyone's is the lane's to hear about (one address's images are
 * that address's alone).
 */
export async function dayCapReached(
  ctx: QueryCtx,
  binding: EmailImageBinding,
  fromEmail: string | undefined,
  now: number,
  bytes: number,
): Promise<DayCap | null> {
  return dayCapOf(binding, await dayKept(ctx, binding, fromEmail, now), bytes);
}

/** {@link dayCapReached} over a day already read, so the attach can reuse that read. */
function dayCapOf(
  binding: EmailImageBinding,
  kept: { count: number; bytes: number; sender: number },
  bytes: number,
): DayCap | null {
  const { caps } = binding;
  if (kept.count >= caps.perDay) return 'count';
  if (kept.bytes + bytes > caps.bytesPerDay || (bytes === 0 && kept.bytes >= caps.bytesPerDay))
    return 'bytes';
  if (kept.sender >= caps.perSenderDay) return 'sender';
  return null;
}

/**
 * **An image listed `dayFull`**, and its lane told (`onCapReached`) only when the cap it was refused
 * for is everyone's: one sender's cap lists their image and tells no one.
 */
async function listDayFull(
  ctx: MutationCtx,
  binding: EmailImageBinding,
  row: EmailImageRow,
  cap: DayCap,
): Promise<void> {
  await settleNotKept(ctx, binding, row, 'dayFull');
  if (cap !== 'sender') await binding.onCapReached(ctx, 'dayFull');
}

/** **An image listed `storageFull`**, and its lane told (`onCapReached`). */
async function listStorageFull(
  ctx: MutationCtx,
  binding: EmailImageBinding,
  row: EmailImageRow,
): Promise<void> {
  await settleNotKept(ctx, binding, row, 'storageFull');
  await binding.onCapReached(ctx, 'storageFull');
}

// ── Filing ───────────────────────────────────────────────────────────────────────────────────────

/**
 * **An email's candidates, queued** — called by its lane's filing right after it inserts the
 * message, in the same transaction: one `pending` row each (at most the lane's `perMessage`), under
 * the message and its parent (support: its ticket), then the run and its watch. Nothing happens for
 * none.
 */
export async function queueImages(
  ctx: MutationCtx,
  binding: EmailImageBinding,
  f: {
    messageId: EmailImageMessageId;
    parentId: EmailImageParentId;
    emailId: string;
    fromEmail: string;
    candidates: readonly ImageCandidate[];
    now: number;
  },
): Promise<void> {
  const candidates = f.candidates.slice(0, binding.caps.perMessage);
  if (candidates.length === 0) return;
  const { lane } = binding;
  for (const [ordinal, c] of candidates.entries()) {
    await ctx.db.insert('emailImages', {
      lane,
      messageId: f.messageId,
      parentId: f.parentId,
      ordinal,
      state: 'pending',
      createdAt: f.now,
      emailId: f.emailId,
      attachmentId: c.attachmentId,
      fromEmail: f.fromEmail,
      filename: c.filename,
      contentType: c.contentType,
      size: c.size,
      runs: 0,
    });
  }
  await ctx.scheduler.runAfter(0, internal.emailImagesKeep.keep, { lane, messageId: f.messageId });
  await ctx.scheduler.runAfter(IMAGE_WATCH_MS, internal.emailImages.watch, {
    lane,
    messageId: f.messageId,
    round: 1,
  });
}

// ── The run's three steps ───────────────────────────────────────────────────────────────────────

/** What a claim hands the run: the ids to fetch by, and the stamp that proves the claim is its own. */
export type ImageClaim = {
  imageId: Id<'emailImages'>;
  emailId: string;
  attachmentId: string;
  claimedAt: number;
  ordinal: number;
};

/**
 * **An image not kept**: its row `notKept` with its reason, and its lane's message told
 * (`listNotKept`) — its name, type and size as the email listed them, and why. A cleaning's refusal
 * also names its rule (`detail`), stored on the row alone when it is one of core's closed list
 * ({@link cleanDetailOf}; anything else is left off, and said in the log) and never on the message:
 * no screen serves it. It is there so the rules that refuse real mail can be counted.
 */
export async function settleNotKept(
  ctx: MutationCtx,
  binding: EmailImageBinding,
  row: EmailImageRow,
  why: ImageNotKeptReason,
  detail?: string,
): Promise<void> {
  const code = cleanDetailOf(detail);
  if (detail !== undefined && code === undefined) {
    console.warn(`${row.lane} images: a refusal named no rule core lists; stored without it`);
  }
  await ctx.db.patch(row._id, {
    state: 'notKept',
    why,
    ...(code !== undefined ? { detail: code } : {}),
    claimedAt: undefined,
    scanFrom: undefined,
  });
  const message = row.messageId === undefined ? null : await binding.messageOf(ctx, row.messageId);
  if (message === null) return;
  await binding.listNotKept(ctx, message, {
    filename: row.filename ?? 'attachment',
    contentType: row.contentType ?? '',
    size: row.size ?? 0,
    why,
  });
}

/**
 * **The next image of a message, claimed**: the first `pending` row after `after` (the run's last
 * ordinal) — listed `notFetched` once it has had its {@link IMAGE_RUNS}, `storageFull` while its
 * lane's room is used up, and `dayFull` while a day's cap of its lane is reached (the lane told, as
 * {@link listDayFull} and {@link listStorageFull} say), so nothing is fetched that couldn't be kept —
 * moved to `storing` with this run's stamp. `null` when none is left, or the message is gone.
 */
export async function claimImage(
  ctx: MutationCtx,
  binding: EmailImageBinding,
  messageId: EmailImageMessageId,
  after: number,
  now: number,
): Promise<ImageClaim | null> {
  if ((await binding.messageOf(ctx, messageId)) === null) return null;
  let full: boolean | null = null;
  for (const row of await imagesOfMessage(ctx, binding, messageId)) {
    if (row.state !== 'pending' || row.ordinal <= after) continue;
    if (row.runs >= IMAGE_RUNS || row.emailId === undefined || row.attachmentId === undefined) {
      await settleNotKept(ctx, binding, row, 'notFetched');
      continue;
    }
    full ??= (await imageTotals(ctx, binding.lane)).bytes >= binding.caps.bytesMax;
    if (full) {
      await listStorageFull(ctx, binding, row);
      continue;
    }
    const cap = await dayCapReached(ctx, binding, row.fromEmail, now, 0);
    if (cap !== null) {
      await listDayFull(ctx, binding, row, cap);
      continue;
    }
    await ctx.db.patch(row._id, {
      state: 'storing',
      claimedAt: now,
      scanFrom: now - CLAIM_CLOCK_MARGIN_MS,
      runs: row.runs + 1,
    });
    return {
      imageId: row._id,
      emailId: row.emailId,
      attachmentId: row.attachmentId,
      claimedAt: now,
      ordinal: row.ordinal,
    };
  }
  return null;
}

/** **A day's caps read whole**, for a lane: its everyone's and its one sender's rows, one past each. */
export function dayCapReadOf(binding: EmailImageBinding): number {
  const { caps } = binding;
  return (caps.perDay + 1 + caps.perSenderDay + 1) * ROW_MAX.emailImage;
}

/**
 * **What a claim reads at its worst**, for a lane: the message, its `perMessage` rows and the total
 * once, and for each row a day's caps read whole ({@link dayCapReadOf}), a small row for what the
 * lane does on a cap (support: its alert's throttle row), and the message again as the row is
 * listed. Support's is 1,522,631 bytes, inside a transaction's budget (`lib/supportEmailImages`).
 */
export function claimReadMaxOf(binding: EmailImageBinding): number {
  const message = ROW_MAX[binding.messageRow];
  return (
    message +
    ROW_MAX.imageTotals +
    binding.caps.perMessage * (ROW_MAX.emailImage + dayCapReadOf(binding) + ROW_MAX.small + message)
  );
}

/** Whether a row is still claimed by the run holding `claimedAt`. */
function heldBy(row: EmailImageRow | null, claimedAt: number): row is EmailImageRow {
  return row !== null && row.state === 'storing' && row.claimedAt === claimedAt;
}

/**
 * **Why a fetch's failure means not kept**, or `null` when a later try may differ: an attachment over
 * the cap is `tooLarge`; an id or a URL that can never be fetched, or no inbound key, `notFetched`
 * now; anything else (a reset, a 404 before the email is readable, a 5xx, a rate limit) is tried
 * again — by this run once more, then by the watch's run.
 */
export function whyOfFetch(error: AttachmentFetchError['error']): ImageNotKeptReason | null {
  // One case for each of the fetch's errors, so an error it adds fails to compile here rather than
  // falling into "try again" unread.
  switch (error) {
    case 'tooLarge':
      return 'tooLarge';
    case 'badId':
    case 'badUrl':
    case 'unconfigured':
      return 'notFetched';
    case 'notFound':
    case 'rateLimited':
    case 'http':
    case 'network':
    case 'malformed':
      return null;
  }
}

/**
 * **Why a cleaning's refusal means not kept**, one case for each of core's refusals, so a refusal
 * core adds fails to compile here rather than falling into a default. Staff read only these few
 * plain reasons; the refusal's `detail` (which rule, one of core's closed list) never changes the
 * reason and is never shown — it is stored on the row alone ({@link settleNotKept}), to be counted.
 *
 * - `tooLarge` → `tooLarge`: over the byte cap, or a picture too large to check — too many pixels, a
 *   progressive JPEG past its memory budget, a PNG whose data inflates past its cap, a call past the
 *   cleaner's memory or work budget.
 * - `notAnImage` → `notImage`: not one of the four kinds by its bytes (an SVG, a PDF, an AVIF).
 * - `unsupported` → `notImage`: one of the four, of a kind not kept — an animated PNG or WebP, a
 *   HEIC sequence or Live Photo, a 12-bit, arithmetic or lossless JPEG, an alpha plane.
 * - `malformed` → `notCleaned`: one of the four, damaged or past a count cap, so not proven clean.
 * - `croppedContent` → `notCleaned`: a HEIC that hides more picture than a viewer would show, which
 *   can't be proven to carry nothing hidden.
 * - `notProven` → `notCleaned`: the cleaner's output didn't pass its verifier (or the cleaner threw).
 */
export function whyOfClean(why: ImageCleanRefusal): ImageNotKeptReason {
  switch (why) {
    case 'tooLarge':
      return 'tooLarge';
    case 'notAnImage':
    case 'unsupported':
      return 'notImage';
    case 'malformed':
    case 'croppedContent':
    case 'notProven':
      return 'notCleaned';
  }
}

/** Every code a cleaning's refusal may name (core's closed list), for the write's check. */
const CLEAN_DETAILS: ReadonlySet<string> = new Set(IMAGE_CLEAN_DETAILS);

/**
 * **A cleaning refusal's detail, as a row may store it**: one of core's closed list
 * ({@link IMAGE_CLEAN_DETAILS}), or `undefined` for anything else. The schema holds it as a bounded
 * string, not a literal union, so a rule the cleaner adds is never a schema change; this check is the
 * bound, at the write.
 */
export function cleanDetailOf(detail: unknown): ImageCleanDetail | undefined {
  return typeof detail === 'string' && CLEAN_DETAILS.has(detail)
    ? (detail as ImageCleanDetail)
    : undefined;
}

/**
 * **A cleaning refusal as the run releases it**: the plain reason staff read, from its kind alone
 * ({@link whyOfClean}), and the rule its row keeps ({@link cleanDetailOf}). The detail never changes
 * the reason.
 */
export function notKeptOfRefusal(
  why: ImageCleanRefusal,
  detail: unknown,
): { why: ImageNotKeptReason; detail?: ImageCleanDetail } {
  const code = cleanDetailOf(detail);
  return { why: whyOfClean(why), ...(code !== undefined ? { detail: code } : {}) };
}

const CLEAN_REFUSALS: ReadonlySet<string> = new Set(IMAGE_CLEAN_REFUSALS);

/**
 * **A cleaning refusal as the run logs it**: its kind and its rule, each only when it is one of core's
 * closed lists, else `unlisted`. The cleaner's answer is untrusted like the file it read, so nothing
 * it says reaches a log unchecked.
 */
export function refusalLogOf(why: unknown, detail: unknown): string {
  const kind = typeof why === 'string' && CLEAN_REFUSALS.has(why) ? why : 'unlisted';
  return `clean ${kind} ${cleanDetailOf(detail) ?? 'unlisted'}`;
}

/**
 * **The facts a lane keeps of a cleaned image** — only those its binding names in `storedFacts`, each
 * checked again by core before it is stored (`takenAtToStore`, `positionToStore`: the file's claims,
 * untrusted; a time before digital cameras or in the future dropped). The run asks this before it
 * hands an attach anything, so a fact its lane doesn't keep never leaves the action; the attach asks
 * it again, as the write.
 */
export function factsToStore(
  binding: Pick<EmailImageBinding, 'storedFacts'>,
  facts: FactsIn | undefined,
  now: number,
): StoredFacts {
  const out: StoredFacts = {};
  if (facts === undefined) return out;
  if (binding.storedFacts.includes('takenAt')) {
    const takenAt = takenAtToStore(facts.takenAt, now);
    if (takenAt !== null) out.takenAt = takenAt;
  }
  if (binding.storedFacts.includes('position')) {
    const position = positionToStore(facts.position);
    if (position !== null) out.position = position;
  }
  return out;
}

/** The facts a kept image's entry may carry ({@link factsToStore}): each absent unless kept. */
export type StoredFacts = Pick<KeptImageEntry, 'takenAt' | 'position'>;

/**
 * Facts on their way to a store: the cleaner's (`factsOfCleaned`) in the run, a stored entry's own
 * shape in the attach. Either way untrusted until {@link factsToStore} has checked them.
 */
export type FactsIn = {
  takenAt?: Pick<TakenAt, 'local' | 'offsetMinutes' | 'utcMs'>;
  position?: GpsPosition;
};

/** The cleaner's facts under the names a lane stores them by (its `gps` is a `position`). */
export function factsOfCleaned(facts: CleanedImageFacts): FactsIn {
  return {
    ...(facts.takenAt !== undefined ? { takenAt: facts.takenAt } : {}),
    ...(facts.gps !== undefined ? { position: facts.gps } : {}),
  };
}

/**
 * **A claim given back before anything was stored**: with a reason, the image is listed not kept;
 * without one, it goes back to `pending` for the watch's run while it has runs left (else
 * `notFetched`). A row erased since is deleted (nothing of this run's is stored). A run that lost
 * its claim changes nothing. Returns what happened, for the run's log.
 */
export async function releaseImage(
  ctx: MutationCtx,
  lanes: EmailImageLanes,
  imageId: Id<'emailImages'>,
  claimedAt: number,
  why: ImageNotKeptReason | null,
  detail?: string,
): Promise<'stale' | 'erased' | 'later' | ImageNotKeptReason> {
  const row = await ctx.db.get(imageId);
  if (!heldBy(row, claimedAt)) return 'stale';
  if (row.erased === true) {
    await ctx.db.delete(row._id);
    return 'erased';
  }
  if (why === null && row.runs < IMAGE_RUNS) {
    await ctx.db.patch(row._id, { state: 'pending', claimedAt: undefined, scanFrom: undefined });
    return 'later';
  }
  const reason = why ?? 'notFetched';
  await settleNotKept(ctx, lanes.of(row.lane), row, reason, why === null ? undefined : detail);
  return reason;
}

/** When a doomed file is next tried, after `tries` failed deletes. */
export function doomedRetryAt(now: number, tries: number): number {
  return now + (DOOMED_RETRY_MS[tries - 1] ?? DAY_MS);
}

/**
 * **A stored file of `lane`'s let go**: deleted now, or — when the delete fails — named by a new
 * `doomed` tombstone of that lane the sweep retries ({@link doomedRetryAt}). `counted`, the file's
 * bytes when it is a kept image's (`attachImage` counted it), comes off the lane's total once the
 * file is really gone — now, or on the tombstone, which carries it until a later delete succeeds.
 * `true` when it is gone now.
 */
export async function letFileGo(
  ctx: MutationCtx,
  lane: EmailImageLane,
  storageId: Id<'_storage'>,
  now: number,
  counted?: number,
): Promise<boolean> {
  const failure = await deleteStoredBlob(ctx, storageId);
  if (failure === null) {
    if (counted !== undefined) await uncountDeleted(ctx, lane, counted, 1);
    return true;
  }
  await ctx.db.insert('emailImages', {
    lane,
    ordinal: 0,
    state: 'doomed',
    createdAt: now,
    runs: 0,
    storageId,
    erased: true,
    nextTryAt: doomedRetryAt(now, 1),
    tries: 1,
    ...(counted !== undefined ? { bytes: counted } : {}),
  });
  console.warn(`${lane} images: a stored file could not be deleted; retried by the sweep`);
  return false;
}

/**
 * What the run stored and asks to attach. `width` and `height` are the picture's stored size, before
 * the turn its EXIF orientation asks for, and `orientation` is that value (core's `CleanedImage`):
 * stored with the image, so a view serves the size it is shown at ({@link imageFactsOf}). Optional
 * for one deploy: a run that started before it attaches without one, read as upright as stored.
 */
export type StoredImage = {
  /** The lane of the run that stored it (its claim's), for a file whose row is gone by the attach. */
  lane: EmailImageLane;
  imageId: Id<'emailImages'>;
  claimedAt: number;
  storageId: Id<'_storage'>;
  type: KeptImageType;
  bytes: number;
  width: number;
  height: number;
  orientation?: number;
  /** What the run kept of the cleaner's facts (the lane's own, {@link factsToStore}); checked again. */
  facts?: FactsIn;
};

/**
 * **The stored image attached** — the one write that names a kept file: the row `kept` with its
 * file, the image on its lane's message (`attachKept`; its name core's `keptImageName`: the
 * extension its bytes are) with the message's pending count down one, and the file's bytes added to
 * the lane's total, in one transaction. Checked again first, finally: the claim still this run's,
 * the message still there, the lane's room (`caps.bytesMax`) and its day's caps with this file's
 * bytes. Anything else lets the file go at once (but never the file the row already names as kept:
 * an attach of it again is `stale` and changes nothing) — a row erased or a message gone deletes
 * the row too; no room lists the image `storageFull`, a cap reached `dayFull`. A kept file that
 * fills a shared cap exactly (the room, or the day's count or bytes from everyone) tells the lane,
 * as a refusal for it does; one that takes a shared cap's total across its near mark without
 * filling it tells the lane it's near. A storage id is a key, so first of all the file must be one
 * this row's run stored (it carries the row's tag): any other is `notOurs`, and neither it nor the
 * row is touched — the row's watch finds its own file by its tag. The bytes counted, and recorded
 * on the row and the message, are the stored file's own size, whatever the run said.
 */
export async function attachImage(
  ctx: MutationCtx,
  lanes: EmailImageLanes,
  stored: StoredImage,
  now: number,
): Promise<'kept' | 'stale' | 'gone' | 'dayFull' | 'storageFull' | 'notOurs'> {
  const file = await ctx.db.system.get(stored.storageId);
  if (file === null || !isImageFileOf(file.contentType, stored.imageId)) return 'notOurs';
  const bytes = file.size;
  const row = await ctx.db.get(stored.imageId);
  // The file the row itself names as kept is never let go: an attach told again of a file it
  // already kept (no run does that today; a retry re-runs the whole transaction) changes nothing.
  const keptAlready = row?.state === 'kept' && row.storageId === stored.storageId;
  if (!heldBy(row, stored.claimedAt)) {
    if (keptAlready) return 'stale';
    // Never counted, so nothing comes off a total; the run's lane names a tombstone if the delete
    // fails (the row may be gone by now: erased, then reconciled).
    await letFileGo(ctx, stored.lane, stored.storageId, now);
    return 'stale';
  }
  const binding = lanes.of(row.lane);
  const message =
    row.erased === true || row.messageId === undefined
      ? null
      : await binding.messageOf(ctx, row.messageId);
  if (message === null) {
    await letFileGo(ctx, row.lane, stored.storageId, now);
    await ctx.db.delete(row._id);
    return 'gone';
  }
  const stock = (await imageTotals(ctx, row.lane)).bytes + bytes;
  if (stock > binding.caps.bytesMax) {
    await letFileGo(ctx, row.lane, stored.storageId, now);
    await listStorageFull(ctx, binding, row);
    return 'storageFull';
  }
  const day = await dayKept(ctx, binding, row.fromEmail, now);
  const cap = dayCapOf(binding, day, bytes);
  if (cap !== null) {
    await letFileGo(ctx, row.lane, stored.storageId, now);
    await listDayFull(ctx, binding, row, cap);
    return 'dayFull';
  }
  await ctx.db.patch(row._id, {
    state: 'kept',
    storageId: stored.storageId,
    keptAt: now,
    bytes,
    claimedAt: undefined,
    scanFrom: undefined,
  });
  await countKept(ctx, row.lane, bytes);
  const image: KeptImageEntry = {
    imageId: row._id,
    storageId: stored.storageId,
    type: stored.type,
    bytes,
    name: keptImageName(row.filename, stored.type),
    width: stored.width,
    height: stored.height,
    orientation: orientationOf(stored.orientation),
    ordinal: row.ordinal,
    ...factsToStore(binding, stored.facts, now),
  };
  await binding.attachKept(ctx, message, image);
  // A kept file that fills a shared cap tells the lane, as a file refused for it does (whichever comes
  // first that day: the lane's throttle keeps it to one). "Fills" is exact, from the reads above and
  // no others: the day's count is its cap with this file, or the day's bytes or the lane's total
  // equal theirs. Equality is the most a kept file can make: the checks above refuse a file that
  // would pass a cap. One that doesn't fill a cap but takes it from not near to near tells the lane
  // it's near; the same reads give both sides. The day's count and bytes are one cap, near when
  // either is at or past its mark, so a day already near by one tells nothing when the other
  // crosses. One sender's cap stays that sender's alone.
  const { caps } = binding;
  const near = nearMarksOf(caps);
  const after = { count: day.count + 1, bytes: day.bytes + bytes };
  const dayNear = (d: { count: number; bytes: number }) =>
    d.count >= near.perDay || d.bytes >= near.bytesPerDay;
  if (after.count === caps.perDay || after.bytes === caps.bytesPerDay)
    await binding.onCapReached(ctx, 'dayFull');
  else if (!dayNear(day) && dayNear(after))
    await binding.onCapNear(ctx, { cap: 'dayNear', ...after });
  if (stock === caps.bytesMax) await binding.onCapReached(ctx, 'storageFull');
  else if (crosses(stock - bytes, stock, near.bytesMax))
    await binding.onCapNear(ctx, { cap: 'storageNear', bytes: stock });
  return 'kept';
}

/** Whether a total went from below `mark` to at or past it. */
function crosses(before: number, after: number, mark: number): boolean {
  return before < mark && after >= mark;
}

/**
 * **A message's kept images with one more, in the email's order**: `image` placed before the first
 * entry whose `ordinal` is past its own. Keeps finish in any order (a first image tried again later
 * finishes last), so appending would list the email's images in the order they were kept. An entry
 * with no `ordinal` (kept before entries carried one) keeps its place, and one added without an
 * `ordinal` goes last.
 */
export function inEmailOrder(
  images: readonly KeptImageEntry[],
  image: KeptImageEntry,
): KeptImageEntry[] {
  const at =
    image.ordinal === undefined
      ? -1
      : images.findIndex((i) => i.ordinal !== undefined && i.ordinal > (image.ordinal as number));
  return at === -1 ? [...images, image] : [...images.slice(0, at), image, ...images.slice(at)];
}

/**
 * **What an attach reads at its worst**, for a lane: the file's entry, the row, the message, the
 * total (read by the check, then again by its writer), a day's caps read whole, and — refused — the
 * file's delete (its entry twice), a small row for what the lane does on a cap (support: its
 * throttle row) and the message again as the image is listed. Kept, it reads no more than that: at
 * most four such small rows (one cap is never both near and full, and support reads two for a near
 * cap: its full email's row, then its own), against the refused path's delete and second read of
 * the message — 32 KiB against more than 80. Support's is 372,503 bytes.
 */
export function attachReadMaxOf(binding: EmailImageBinding): number {
  const message = ROW_MAX[binding.messageRow];
  return (
    ROW_MAX.storageEntry +
    ROW_MAX.emailImage +
    message +
    2 * ROW_MAX.imageTotals +
    dayCapReadOf(binding) +
    2 * ROW_MAX.storageEntry +
    ROW_MAX.small +
    message
  );
}

// ── A run that died, the watch, and the sweep ───────────────────────────────────────────────────

/** A page of a dead claim's window: its stored files' entries. */
const SCAN_READ = SCAN_PAGE * ROW_MAX.storageEntry;
/** Asking whether a photo names a file (`photoNamesFile`): two photo rows and a ledger row at most. */
const PHOTO_CHECK = 2 * ROW_MAX.photo + ROW_MAX.small;
/** A file's delete (`deleteStoredBlob`): its entry read (`getUrl`) and deleted. */
const FILE_DELETE = 2 * ROW_MAX.storageEntry;
/** A counted file's delete: its entry twice, and the total read and written. */
const COUNTED_DELETE = FILE_DELETE + 2 * ROW_MAX.imageTotals;
/** A row settled not kept (`settleNotKept`): the row written, its lane's message read and written. */
function settleCost(binding: EmailImageBinding): number {
  return ROW_MAX.emailImage + 2 * ROW_MAX[binding.messageRow];
}

/** Bytes, calls and documents spent from `budget`, or `false` (nothing spent) when they don't fit. */
function spend(budget: ReadBudget, bytes: number, calls: number, docs: number): boolean {
  if (!budget.affords(bytes) || !budget.affordsCalls(calls, docs)) return false;
  budget.spend(bytes);
  budget.reserveCalls(calls, docs);
  return true;
}

/** What one step of a dead claim's reconcile did. */
export type ReconcileStep = 'waiting' | 'progress' | 'done';

/**
 * **A dead claim reconciled** (its run is past its lifetime): one page of its window searched for a
 * file carrying its tag — stored and never attached, since attaching would have moved the row to
 * `kept` — each let go, unless a photo names it (a client chooses its own upload's type, so the tag
 * proves nothing on its own: `photoNamesFile`). `scanFrom` moves past what was searched. Once a page
 * comes back short the window is clean, and the row is tried again (`pending`, while it has runs left
 * and `retry` — the watch, which schedules that run), listed `notFetched`, or — a tombstone —
 * deleted: `done`. A full page, or a page cut short by `budget`, is `progress`: the next pass goes on
 * from there. `waiting`: nothing to do yet (the claim may be alive), or no room in `budget` to start.
 * Every read is charged to `budget`: the page, each file of ours, and the settling.
 */
export async function reconcileDead(
  ctx: MutationCtx,
  binding: EmailImageBinding,
  row: EmailImageRow,
  now: number,
  retry = true,
  budget: ReadBudget = new ReadBudget(),
): Promise<ReconcileStep> {
  if (row.state !== 'storing' || row.claimedAt === undefined || alive(row, now)) return 'waiting';
  // Room for the page, one file of ours in it, and the settling — else nothing now.
  const settle = settleCost(binding);
  const first = PHOTO_CHECK + FILE_DELETE + settle;
  if (!budget.affords(SCAN_READ + first) || !budget.affordsCalls(1 + 5 + 2, SCAN_PAGE + 4 + 2)) {
    return 'waiting';
  }
  const from = row.scanFrom ?? row.claimedAt - CLAIM_CLOCK_MARGIN_MS;
  const windowEnd = Math.min(now, row.claimedAt + ACTION_LIFETIME_MS);
  const page = await budget.take('storageEntry', SCAN_PAGE, (n) =>
    ctx.db.system
      .query('_storage')
      .withIndex('by_creation_time', (q) =>
        q.gt('_creationTime', from).lte('_creationTime', windowEnd),
      )
      .take(n),
  );
  let reached = from;
  let cut = false;
  for (const file of page) {
    if (isImageFileOf(file.contentType, row._id)) {
      // Room for this file, with the settling still held back.
      if (!budget.affords(first) || !budget.affordsCalls(5 + 2, 4 + 2)) {
        cut = true;
        break;
      }
      spend(budget, 0, 3, 3);
      if (await photoNamesFile(ctx, file._id)) budget.spend(PHOTO_CHECK);
      else {
        spend(budget, FILE_DELETE, 2, 1);
        await letFileGo(ctx, row.lane, file._id, now);
      }
    }
    reached = file._creationTime;
  }
  if (cut || page.length >= SCAN_PAGE) {
    if (reached === from) return 'waiting';
    await ctx.db.patch(row._id, { scanFrom: reached });
    return 'progress';
  }
  spend(budget, settle, 2, 1);
  if (row.erased === true) await ctx.db.delete(row._id);
  else if (retry && row.runs < IMAGE_RUNS) {
    await ctx.db.patch(row._id, { state: 'pending', claimedAt: undefined, scanFrom: undefined });
  } else await settleNotKept(ctx, binding, row, 'notFetched');
  return 'done';
}

/**
 * **A message's watch** (round 1 is {@link IMAGE_WATCH_MS} after filing): a run that died is
 * reconciled; then anything still `pending` is given another run (and the watch a round more) while
 * it hasn't had its {@link IMAGE_RUNS} — **retries are per image**, so an image no run reached (one a
 * run that died never got to) is tried, never given up untried — and is listed `notFetched` once it
 * has, or past its last round ({@link watchRoundsOf}). While a claim may still be running, a window is still being
 * searched, or — round 1 only — the first run hasn't started yet (every row untried, within
 * {@link IMAGE_START_GRACE_MS} of filing, so two runs never overlap), it looks again later.
 */
export async function watchImages(
  ctx: MutationCtx,
  binding: EmailImageBinding,
  messageId: EmailImageMessageId,
  round: number,
  now: number,
): Promise<'done' | 'waiting' | 'retried' | 'gaveUp'> {
  const budget = new ReadBudget();
  const { lane } = binding;
  const rows = await imagesOfMessage(ctx, binding, messageId);
  let waiting = false;
  for (const row of rows) {
    if (row.state !== 'storing') continue;
    if ((await reconcileDead(ctx, binding, row, now, true, budget)) !== 'done') waiting = true;
  }
  const fresh = await imagesOfMessage(ctx, binding, messageId);
  const pending = fresh.filter((r) => r.state === 'pending');
  const unstarted =
    round === 1 &&
    pending.length === fresh.length &&
    fresh.every((r) => r.runs === 0) &&
    fresh.some((r) => now - r.createdAt < IMAGE_START_GRACE_MS);
  if (waiting || (pending.length > 0 && unstarted)) {
    await ctx.scheduler.runAfter(IMAGE_WATCH_MS, internal.emailImages.watch, {
      lane,
      messageId,
      round,
    });
    return 'waiting';
  }
  if (pending.length === 0) return 'done';
  const untried = pending.filter((r) => r.runs < IMAGE_RUNS);
  const last = round >= watchRoundsOf(binding);
  for (const row of pending) {
    if (last || row.runs >= IMAGE_RUNS) await settleNotKept(ctx, binding, row, 'notFetched');
  }
  if (last || untried.length === 0) return 'gaveUp';
  await ctx.scheduler.runAfter(0, internal.emailImagesKeep.keep, { lane, messageId });
  await ctx.scheduler.runAfter(IMAGE_WATCH_MS, internal.emailImages.watch, {
    lane,
    messageId,
    round: round + 1,
  });
  return 'retried';
}

/** One row's worst case: bytes, and the calls and documents it reads. */
export type RowCost = { bytes: number; calls: number; docs: number };

/**
 * **What the sweep spends on one row of each kind at its worst**, for the lanes it sweeps: any row
 * may be any lane's, so a message is the heaviest lane's. Each besides the row's own read:
 *
 * - `reconcile`: a dead claim's first page of its window, one file of ours deleted, and its settling;
 * - `settle`: a row listed not kept (the row written, its message read and written);
 * - `doomed`: a due tombstone's file deleted and its bytes uncounted;
 * - `drift`: the row's message read, and — gone — a kept file's counted delete and the row's.
 */
export function sweepCostsOf(lanes: EmailImageLanes): {
  reconcile: RowCost;
  settle: RowCost;
  doomed: RowCost;
  drift: RowCost;
} {
  const message = Math.max(...lanes.all().map((b) => ROW_MAX[b.messageRow]));
  const settle = ROW_MAX.emailImage + 2 * message;
  return {
    reconcile: {
      bytes: SCAN_READ + PHOTO_CHECK + FILE_DELETE + settle,
      calls: 1 + 5 + 2,
      docs: SCAN_PAGE + 4 + 2,
    },
    settle: { bytes: settle, calls: 2, docs: 1 },
    doomed: { bytes: COUNTED_DELETE, calls: 4, docs: 2 },
    drift: { bytes: message + COUNTED_DELETE + ROW_MAX.emailImage, calls: 6, docs: 4 },
  };
}

/** What one sweep pass did. */
export type SweepCounts = {
  reconciled: number;
  gaveUp: number;
  deleted: number;
  failed: number;
  leftBehind: number;
};

/**
 * Up to {@link SWEEP_PAGE} rows, as many as `budget` holds with each row's `work` — bytes, calls and
 * documents besides the row — so the work on every row read is paid for. `full` when the read came
 * back with all it asked for (so there may be more), or asked for none.
 */
async function sweepPage(
  budget: ReadBudget,
  work: { bytes: number; calls: number; docs: number },
  read: (n: number) => Promise<EmailImageRow[]>,
): Promise<{ rows: EmailImageRow[]; full: boolean }> {
  let n = budget.rows('emailImage', SWEEP_PAGE, 0, ROW_MAX.emailImage + work.bytes);
  while (n > 0 && !budget.affordsCalls(1 + n * work.calls, n * (1 + work.docs))) n--;
  const rows = await budget.take('emailImage', n, read);
  return { rows, full: rows.length >= n };
}

/**
 * **The daily sweep** — what no watch finished, in every lane (`lanes`: each row settled by its own
 * lane's binding, its bytes off its own lane's total), a page of each, every read charged to one
 * budget:
 *
 * - dead claims, dead longer than {@link SWEEP_DEAD_AFTER_MS} so a watch still scheduled keeps its
 *   later try, reconciled (a watch that itself never ran) — a window searched only in part is
 *   progress, so a window of more than a page of files goes on each pass, not once a day;
 * - rows still `pending` a day after filing, listed `notFetched`;
 * - `doomed` files whose next try is due, deleted (a counted one's bytes off the total) and their
 *   tombstones with them; a delete that fails again is put off ({@link doomedRetryAt}), so a file
 *   that won't delete never holds the ones behind it;
 * - **the drift check**: a page of every row (in creation order, from `drift`, a cursor), each kept,
 *   pending or not-kept row whose message is gone deleted (`leftBehind`) — a kept one's file let go and
 *   its bytes uncounted first — what a deleter that forgot `eraseImagesOfMessage` would leave; a
 *   queued or listed row would otherwise keep its sender's address and image name for good. `drift` is
 *   `null` to start and `false` once this tick's check is done. One `.paginate()` a pass; the cursor
 *   rides the continuation, so more orphans than a page go on the next pass.
 *
 * `more` when the pass made progress and a page came back full or the budget ran short, or the drift
 * check has pages left: so a continuation never spins on files that won't delete.
 */
export async function sweepImages(
  ctx: MutationCtx,
  lanes: EmailImageLanes,
  now: number,
  drift: string | null | false = null,
): Promise<SweepCounts & { more: boolean; drift: string | null | false }> {
  const counts: SweepCounts = { reconciled: 0, gaveUp: 0, deleted: 0, failed: 0, leftBehind: 0 };
  const budget = new ReadBudget();
  const costs = sweepCostsOf(lanes);
  let full = false;
  let progressed = false;

  const dead = await sweepPage(budget, { bytes: 0, calls: 0, docs: 0 }, (n) =>
    ctx.db
      .query('emailImages')
      .withIndex('by_state_claimed', (q) =>
        q
          .eq('state', 'storing')
          .gte('claimedAt', 0)
          .lte('claimedAt', now - SWEEP_DEAD_AFTER_MS),
      )
      .take(n),
  );
  full ||= dead.full;
  // Nothing would run a row put back to `pending` here (its watch is over), so it's listed instead.
  for (const row of dead.rows) {
    const step = await reconcileDead(ctx, lanes.of(row.lane), row, now, false, budget);
    if (step === 'done') counts.reconciled++;
    if (step !== 'done') full = true;
    if (step !== 'waiting') progressed = true;
  }

  const stale = await sweepPage(budget, costs.settle, (n) =>
    ctx.db
      .query('emailImages')
      .withIndex('by_state_created', (q) =>
        q
          .eq('state', 'pending')
          .gte('createdAt', 0)
          .lt('createdAt', now - IMAGE_DAY_MS),
      )
      .take(n),
  );
  full ||= stale.full;
  for (const row of stale.rows) {
    spend(budget, costs.settle.bytes, costs.settle.calls, costs.settle.docs);
    await settleNotKept(ctx, lanes.of(row.lane), row, 'notFetched');
    counts.gaveUp++;
  }

  const doomed = await sweepPage(budget, costs.doomed, (n) =>
    ctx.db
      .query('emailImages')
      .withIndex('by_state_next', (q) =>
        q.eq('state', 'doomed').gte('nextTryAt', 0).lte('nextTryAt', now),
      )
      .take(n),
  );
  full ||= doomed.full;
  for (const row of doomed.rows) {
    spend(budget, costs.doomed.bytes, costs.doomed.calls, costs.doomed.docs);
    if (
      row.storageId === undefined ||
      (await deleteStoredBlob(ctx, row.storageId as Id<'_storage'>)) === null
    ) {
      await ctx.db.delete(row._id);
      if (row.bytes !== undefined) await uncountDeleted(ctx, row.lane, row.bytes, 1);
      counts.deleted++;
    } else {
      const tries = (row.tries ?? 0) + 1;
      await ctx.db.patch(row._id, { tries, nextTryAt: doomedRetryAt(now, tries) });
      counts.failed++;
    }
  }

  let next: string | null | false = drift;
  if (drift !== false) {
    const { drift: work } = costs;
    if (
      budget.affords(DRIFT_PAGE * (ROW_MAX.emailImage + work.bytes)) &&
      budget.affordsCalls(1 + work.calls * DRIFT_PAGE, work.docs * DRIFT_PAGE)
    ) {
      // Every row, in creation order: one of any state can outlive its message.
      const page = await budget.page('emailImage', DRIFT_PAGE, (n) =>
        ctx.db.query('emailImages').paginate({ cursor: drift, numItems: n }),
      );
      for (const row of page.page) {
        const messageId = row.messageId;
        // A tombstone names no message, and a claim's file is its window's to find: the dead-claim
        // search above settles it first, and a later pass takes what it leaves.
        if (messageId === undefined || !LEFT_BEHIND.has(row.state)) continue;
        const binding = lanes.of(row.lane);
        const found = await budget.measured(binding.messageRow, () =>
          binding.messageOf(ctx, messageId),
        );
        if (found !== null) continue;
        spend(budget, COUNTED_DELETE + ROW_MAX.emailImage, 5, 2);
        if (row.state === 'kept' && row.storageId !== undefined) {
          await letFileGo(ctx, row.lane, row.storageId as Id<'_storage'>, now, row.bytes);
          console.warn(`${row.lane} images: a kept image outlived its message; let go`);
        } else console.warn(`${row.lane} images: an image's row outlived its message; deleted`);
        await ctx.db.delete(row._id);
        counts.leftBehind++;
      }
      next = page.isDone ? false : page.continueCursor;
      if (next !== false) progressed = true;
    } else full = true;
  }

  progressed ||= Object.values(counts).some((n) => n > 0);
  return { ...counts, more: progressed && (full || next !== false), drift: next };
}

// ── Erasure ──────────────────────────────────────────────────────────────────────────────────────

/**
 * **What erasing one message's images may cost, at its worst**, for a lane: its `perMessage` rows read
 * and deleted (or made tombstones), and each kept file's delete — `deleteStoredBlob` reads the file's
 * `_storage` entry (`getUrl`) and deletes it, charged as two touches of one — with the total read and
 * written as its bytes come off. And the calls and documents: the rows' one read, and for each file
 * its entry read, its delete and the total's read and write. Support's are `IMAGE_ERASE_COST`
 * (52,470 bytes), `IMAGE_ERASE_CALLS` and `IMAGE_ERASE_DOCS`; the lane's erase adds them to each
 * message it plans for.
 */
export function imageEraseCostOf(binding: EmailImageBinding): {
  bytes: number;
  calls: number;
  docs: number;
} {
  const n = binding.caps.perMessage;
  return {
    bytes: n * (2 * ROW_MAX.emailImage + 2 * ROW_MAX.storageEntry + 2 * ROW_MAX.imageTotals),
    calls: 1 + 4 * n,
    docs: n + 2 * n,
  };
}

/**
 * **A message's images erased with it** — called by the lane's erase of one of its messages (support's
 * `eraseImagesOf`), in the transaction that deletes it, before the message goes (`packages/guards`'
 * `emailImageMessageDeleters` holds every deleter of any lane's message table to it): each kept file deleted, its bytes off
 * the lane's total (a delete that fails leaves a `doomed` tombstone that still counts them), and each
 * row deleted — except one a run holds (`storing`), which becomes a tombstone with nothing of the email
 * on it, so its run (or the window search) still lets its file go. A message that can't carry images
 * (`carriesImages`) has none to erase. `budget`, when given, is charged {@link imageEraseCostOf}'s
 * parts as they're spent.
 */
export async function eraseImagesOfMessage<Message>(
  ctx: MutationCtx,
  binding: EmailImageBinding<Message>,
  message: Message,
  now: number,
  budget?: ReadBudget,
): Promise<void> {
  if (!binding.carriesImages(message)) return;
  const lane = binding as EmailImageBinding;
  const messageId = binding.idOf(message);
  const rows = budget
    ? await budget.take('emailImage', binding.caps.perMessage, () =>
        imagesOfMessage(ctx, lane, messageId),
      )
    : await imagesOfMessage(ctx, lane, messageId);
  // Each kept file once, with the bytes it was counted at.
  const files = new Map<Id<'_storage'>, number>();
  for (const image of binding.imagesOn(message))
    files.set(image.storageId as Id<'_storage'>, image.bytes);
  for (const row of rows) {
    if (row.state === 'kept' && row.storageId) {
      files.set(row.storageId as Id<'_storage'>, row.bytes ?? 0);
    }
  }
  for (const [storageId, bytes] of files) {
    budget?.charge('storageEntry', 2);
    budget?.charge('imageTotals', 2);
    budget?.reserveCalls(4, 2);
    await letFileGo(ctx, binding.lane, storageId, now, bytes);
  }
  for (const row of rows) {
    budget?.touch('emailImage');
    if (row.state === 'storing') {
      await ctx.db.patch(row._id, {
        erased: true,
        messageId: undefined,
        parentId: undefined,
        emailId: undefined,
        attachmentId: undefined,
        fromEmail: undefined,
        filename: undefined,
        contentType: undefined,
        size: undefined,
      });
    } else await ctx.db.delete(row._id);
  }
}

// ── A staff member's delete ──────────────────────────────────────────────────────────────────────

/** A kept image as its delete finds it: its row, its lane's message, and its entry there. */
export type FoundKeptImage<Message = unknown> = {
  row: EmailImageRow;
  message: Message;
  image: KeptImageEntry;
  /** The row's parent, as it stores it (support: its ticket's id). */
  parentId: EmailImageParentId;
};

/**
 * **A kept image of `binding`'s lane, as staff may delete it** — found by the same rule the staff
 * route serves it by ({@link imageToServe}): its row kept with its file, in this lane, and its
 * message, under the row's parent, still naming that file. `imageGone` for anything else about the
 * row (never kept, already deleted, erased with its message, another lane's); `messageGone` when its
 * message is; the caller reads the parent.
 */
export async function findKeptImage<Message>(
  ctx: QueryCtx,
  binding: EmailImageBinding<Message>,
  imageId: Id<'emailImages'>,
): Promise<FoundKeptImage<Message> | 'imageGone' | 'messageGone'> {
  const row = await ctx.db.get(imageId);
  if (row === null || row.lane !== binding.lane) return 'imageGone';
  if (row.state !== 'kept' || row.storageId === undefined) return 'imageGone';
  if (row.messageId === undefined || row.parentId === undefined) return 'imageGone';
  const message = await binding.messageOf(ctx, row.messageId);
  if (message === null) return 'messageGone';
  const image = binding
    .imagesOn(message)
    .find((i) => i.imageId === imageId && i.storageId === row.storageId);
  if (!binding.belongsTo(message, row.parentId) || image === undefined) return 'imageGone';
  return { row, message, image, parentId: row.parentId };
}

/**
 * **A kept image deleted by staff** (B06-6; support's `support.deleteImage`), in its caller's
 * transaction: its file let go the one way every file is ({@link letFileGo}: deleted now and its
 * bytes off its lane's total, or — when the delete fails — a `doomed` tombstone that still counts
 * them until a retry succeeds), its row deleted, and on its message the image's entry replaced by the
 * lane's own listing of it (`markRemoved`: support lists it `removed`, "Deleted by staff", in the
 * image's own slot). From here the staff route answers its empty 404.
 */
export async function deleteKeptImage<Message>(
  ctx: MutationCtx,
  binding: EmailImageBinding<Message>,
  { row, message, image }: FoundKeptImage<Message>,
  now: number,
): Promise<void> {
  await letFileGo(ctx, binding.lane, image.storageId as Id<'_storage'>, now, image.bytes);
  await ctx.db.delete(row._id);
  await binding.markRemoved(ctx, message, image);
}

/**
 * **What a staff delete's own part costs at its worst**, for a lane: the row and its message read,
 * the file's delete (its entry twice), the total read and written, and the message written back.
 * Support's is 164,949 bytes (`IMAGE_DELETE_COST`), on top of what every support verb reads.
 */
export function imageDeleteCostOf(binding: EmailImageBinding): number {
  return (
    ROW_MAX.emailImage +
    2 * ROW_MAX[binding.messageRow] +
    2 * ROW_MAX.storageEntry +
    2 * ROW_MAX.imageTotals
  );
}

// ── What a view may show ────────────────────────────────────────────────────────────────────────

/**
 * **An EXIF orientation as stored**: 1–8, as core's cleaner reads it. Anything else — absent on an
 * image kept before orientation was stored, or a value no file carries — is 1, upright as stored.
 */
export function orientationOf(value: number | undefined): number {
  return value !== undefined && Number.isInteger(value) && value >= 1 && value <= 8 ? value : 1;
}

/**
 * **The size a picture is shown at**: its stored `width` and `height`, swapped when its orientation
 * turns it a quarter (5–8: a phone photo held upright is often stored on its side).
 */
export function shownSize(
  width: number,
  height: number,
  orientation: number | undefined,
): { width: number; height: number } {
  return orientationOf(orientation) >= 5 ? { width: height, height: width } : { width, height };
}

/**
 * A kept image as a view shows it: its id (what the staff route is asked for by) and its facts.
 * `width` and `height` are the size it is **shown** at, its orientation applied ({@link shownSize}),
 * so the console reserves the right shape before a byte is fetched; `orientation` is the file's own,
 * for a browser that draws the file without applying it.
 */
export type ImageFacts = {
  imageId: Id<'emailImages'>;
  type: KeptImageType;
  bytes: number;
  name: string;
  width: number;
  height: number;
  orientation: number;
  /**
   * When the photo's file says it was taken, as its lane stored it (core's `StoredTakenAt`: the
   * camera's clock, and its offset when known): the file's claim, never an instant in anyone's zone.
   * Absent when the lane keeps no capture time or the file stated none it believed. A position is
   * never served, whatever a lane stores.
   */
  takenAt?: StoredTakenAt;
};

/** A message's image lists as its lane reads them (`imagesOn`, `pendingOn`), whatever its fields. */
export type ImageLists = { images: readonly KeptImageEntry[]; pending: number };

/** **A message's lists, by its lane's binding** — the input {@link imageFactsOf} takes. */
export function imageListsOf<Message>(
  binding: EmailImageBinding<Message>,
  message: Message,
): ImageLists {
  return { images: binding.imagesOn(message), pending: binding.pendingOn(message) };
}

/**
 * **A message's kept images, as a view may carry them** — never a storage id (a key to the bytes) and
 * never a URL: the console fetches each from the staff route (`GET /email-image?id=<imageId>`) with
 * the staffer's own token. With how many are still being cleaned. It takes the lane's lists
 * ({@link imageListsOf}), never a message's field names.
 */
export function imageFactsOf(lists: ImageLists): {
  images: ImageFacts[];
  pending: number;
} {
  return {
    images: lists.images.map(({ imageId, type, bytes, name, width, height, ...rest }) => {
      const orientation = orientationOf(rest.orientation);
      return {
        imageId,
        type,
        bytes,
        name,
        ...shownSize(width, height, orientation),
        orientation,
        ...(rest.takenAt !== undefined ? { takenAt: rest.takenAt } : {}),
      };
    }),
    pending: lists.pending,
  };
}

/**
 * **A kept image's file and facts, for the staff route** — with its lane's read capability, which
 * the route asks before it serves (plain data, so a query can return it): only while its row is kept, its message under its parent still
 * names it, and the parent stands. `null` for anything else.
 */
export async function imageToServe(
  ctx: QueryCtx,
  lanes: EmailImageLanes,
  imageId: Id<'emailImages'>,
): Promise<{
  readCapability: ReadCapability;
  storageId: Id<'_storage'>;
  type: KeptImageType;
  name: string;
} | null> {
  const row = await ctx.db.get(imageId);
  if (row === null || row.state !== 'kept' || row.storageId === undefined) return null;
  if (row.messageId === undefined || row.parentId === undefined) return null;
  const binding = lanes.of(row.lane);
  const message = await binding.messageOf(ctx, row.messageId);
  if (message === null || !binding.belongsTo(message, row.parentId)) return null;
  if (!(await binding.parentExists(ctx, row.parentId))) return null;
  const image = binding
    .imagesOn(message)
    .find((i) => i.imageId === imageId && i.storageId === row.storageId);
  return image === undefined
    ? null
    : {
        readCapability: binding.readCapability,
        storageId: image.storageId as Id<'_storage'>,
        type: image.type,
        name: image.name,
      };
}
