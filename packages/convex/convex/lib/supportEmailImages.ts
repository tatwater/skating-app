/**
 * **The support lane's emailed images** (B06-6, plan §3.5; D450): support's binding to the
 * lane-neutral keep pipeline (`lib/emailImages`, `lib/emailImageLanes`), and the support code's own
 * calls into it.
 *
 * - **Its caps** are core's `SUPPORT_IMAGE_CAPS`: five an email, ten a sender and fifty (100 MiB) from
 *   everyone in any rolling day, 5 GiB kept at once.
 * - **Who**: every staff member reads (`inbox.support.read`, the Support lane's read) and deletes
 *   (`inbox.support`, through `support.deleteImage`) an emailed ticket's images.
 * - **Its message row** is an inbound `supportMessages` row, its parent the row's ticket: a kept
 *   image joins `images`, an image not kept joins `attachmentsDropped` (ten in all with the
 *   candidates, core's `MAX_DROPPED_ATTACHMENTS`), and `imagesPending` counts what is still coming.
 * - **When a cap that is everyone's is reached**, every staff member is told once a New York day,
 *   each on its own throttle key: the day's (`supportImagesCapped`) and the room's
 *   (`supportImagesFull`). **When one is near** (core's `IMAGE_NEAR_SHARE` of it), they are told
 *   too, once a day on keys of their own (`supportImagesNearCap`, `supportImagesNearFull`), with how
 *   full it is. All four end with a prompt for raising that limit.
 * - **Erasing a message** lets its images go first ({@link eraseImagesOf}; `packages/guards`'
 *   `emailImageMessageDeleters` holds every deleter of a support message to it, by this binding's
 *   `messageTable`).
 * - **Facts about a photo**: when its file says it was taken (`takenAt`: the camera's clock, and its
 *   offset when known), checked by core before it is stored, served beside the image and listed in a
 *   person's export. Not where: support leaves the position out, since the app keeps a photo's
 *   location only on its author's opt-in (D42) and an emailed sender hasn't given one (the
 *   founder's decision, 2026-12-15, D450). Keeping one would take a founder decision first, then
 *   `'position'` in `storedFacts` below, `position` back in the attach's `facts` validator (`emailImages.attach`
 *   refuses one today), the person's export listing it (`lib/supportThread`), and the privacy
 *   notice saying so. Only the entry's field and its worst case (`ROW_MAX`) are ready for it.
 */

import {
  IMAGE_CONTENT_TYPES,
  type ImageCandidate,
  INBOUND_LEDGER_KEEP_DAYS,
  MAX_DROPPED_ATTACHMENTS,
  SUPPORT_DAY_CAP_PROMPT,
  SUPPORT_IMAGE_CAPS,
  SUPPORT_ROOM_PROMPT,
} from '@skating/core';
import type { HudBlock, StaffContent } from '@skating/email';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { firstToday, usedToday } from './dailyThrottle';
import type { EmailImageBinding, LaneCapNear } from './emailImageLanes';
import {
  attachReadMaxOf,
  claimReadMaxOf,
  dayCapReadOf,
  eraseImagesOfMessage,
  type FoundKeptImage,
  findKeptImage,
  imageDeleteCostOf,
  imageEraseCostOf,
  inEmailOrder,
  keepHopsOf,
  queueImages,
  watchRoundsOf,
} from './emailImages';
import type { ReadBudget } from './readBudget';
import { SUPPORT_LANE_PATH } from './supportDigest';

/** The throttle key of the day-cap's staff alert: at most once a New York day. */
export const DAY_FULL_ALERT_KEY = 'supportImages:dayFull';
/** The throttle key of the room's staff alert: its own, so the day cap's never swallows it. */
export const STORAGE_FULL_ALERT_KEY = 'supportImages:storageFull';
/**
 * The throttle keys of the two near alerts, each its own and apart from the full ones': a day can
 * send one near email and, later, one full email for the same cap, never two of either, and never a
 * near email after that cap's full one (it would say the full email's last word wasn't).
 */
export const DAY_NEAR_ALERT_KEY = 'supportImages:dayNear';
export const STORAGE_NEAR_ALERT_KEY = 'supportImages:storageNear';

/**
 * The block that ends all four cap emails: a prompt to paste into a coding assistant to raise that
 * limit (core's, which names the constants, their file and their values today).
 */
function raisePrompt(text: string): HudBlock {
  return { kind: 'quote', label: 'To raise the limit, paste this into a coding assistant', text };
}

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

/**
 * An amount in `unit`, to one decimal, rounded down, so a cap that's near never reads as full.
 * "37.5" reads as "37.5", "100" as "100".
 */
function amountIn(bytes: number, unit: number): string {
  return String(Math.floor((bytes / unit) * 10) / 10);
}

/**
 * The staff email when everyone's day cap on images is used up (by count or by bytes — never one
 * sender's, which is that sender's alone): sent at whichever comes first that day, a kept image
 * filling the cap or one refused for it, so its words hold whether or not one has been refused yet.
 * Names no sender and no count. Sent through the console's staff email
 * (`operatorAlerts.broadcastToStaff`), so it is framed, sent and logged like every other.
 */
export const DAY_FULL_ALERT: StaffContent = {
  subject: 'Support isn’t keeping new emailed images today',
  channel: 'SUPPORT · IMAGES',
  meta: ['ONCE A DAY'],
  title: 'Support isn’t keeping new emailed images today',
  blocks: [
    {
      kind: 'lede',
      text: 'Support has kept all the emailed images it takes in a day, so any more that come in are listed on their emails without being kept. They’re kept again once the day’s count drops.',
    },
    {
      kind: 'facts',
      rows: [
        {
          label: 'Any not kept',
          value: `With the mail provider for up to ${INBOUND_LEDGER_KEEP_DAYS} days`,
        },
        { label: 'More today', value: 'This is the only email about it today' },
      ],
    },
    raisePrompt(SUPPORT_DAY_CAP_PROMPT),
  ],
  button: { label: 'Open support', path: SUPPORT_LANE_PATH },
};

/**
 * The staff email when the room for kept images (core's `SUPPORT_IMAGE_BYTES_MAX`) is used up: sent
 * at whichever comes first that day, a kept image filling it or one refused for it, so its words
 * hold either way.
 */
export const STORAGE_FULL_ALERT: StaffContent = {
  subject: 'Support has no room left for emailed images',
  channel: 'SUPPORT · IMAGES',
  meta: ['ONCE A DAY'],
  title: 'Support has no room left for emailed images',
  blocks: [
    {
      kind: 'lede',
      text: 'The space set aside for images people email to support is full, so any more that come in are listed on their emails without being kept. They’re kept again once older tickets are erased or the limit is raised.',
    },
    {
      kind: 'facts',
      rows: [
        {
          label: 'Any not kept',
          value: `With the mail provider for up to ${INBOUND_LEDGER_KEEP_DAYS} days`,
        },
        { label: 'More today', value: 'This is the only email about it today' },
      ],
    },
    raisePrompt(SUPPORT_ROOM_PROMPT),
  ],
  button: { label: 'Open support', path: SUPPORT_LANE_PATH },
};

/**
 * The staff email when everyone's day cap on images is near (by count or by bytes): sent once a New
 * York day, when a kept image takes the rolling day's count or bytes across its near mark without
 * filling it, unless the day cap's full email already went today. Says images are still being kept
 * (true of the present whatever happened before), what happens if it fills, and how full it is:
 * both of the day's totals against their caps. Built per send, since it carries them; never a
 * sender, an address or a file's name.
 */
export function dayNearAlertOf(day: { count: number; bytes: number }): StaffContent {
  const { perDay, bytesPerDay } = SUPPORT_IMAGE_CAPS;
  return {
    subject: 'Support is close to the day’s limit on emailed images',
    channel: 'SUPPORT · IMAGES',
    meta: ['ONCE A DAY'],
    title: 'Support is close to the day’s limit on emailed images',
    blocks: [
      {
        kind: 'lede',
        text: 'Emailed images are still being kept. Support is close to the most it keeps in a day. If it gets there, any more that come in are listed on their emails without being kept, until the day’s count drops.',
      },
      {
        kind: 'facts',
        rows: [
          {
            label: 'Kept in the last day',
            value: `${day.count} of ${perDay} images, ${amountIn(day.bytes, MIB)} of ${amountIn(bytesPerDay, MIB)} MiB`,
          },
          { label: 'More today', value: 'Only one more, if it fills' },
        ],
      },
      raisePrompt(SUPPORT_DAY_CAP_PROMPT),
    ],
    button: { label: 'Open support', path: SUPPORT_LANE_PATH },
  };
}

/**
 * The staff email when the room for kept images is near: sent once a New York day, when a kept image
 * takes the lane's total across its near mark without filling it, unless the room's full email
 * already went today, with how much is kept.
 */
export function storageNearAlertOf(bytes: number): StaffContent {
  return {
    subject: 'Support’s room for emailed images is getting full',
    channel: 'SUPPORT · IMAGES',
    meta: ['ONCE A DAY'],
    title: 'Support’s room for emailed images is getting full',
    blocks: [
      {
        kind: 'lede',
        text: 'Emailed images are still being kept. The space set aside for images people email to support is getting full. If it fills, any more that come in are listed on their emails without being kept, until older tickets are erased or the limit is raised.',
      },
      {
        kind: 'facts',
        rows: [
          {
            label: 'Kept now',
            value: `${amountIn(bytes, GIB)} of ${amountIn(SUPPORT_IMAGE_CAPS.bytesMax, GIB)} GiB`,
          },
          { label: 'More today', value: 'Only one more, if it fills' },
        ],
      },
      raisePrompt(SUPPORT_ROOM_PROMPT),
    ],
    button: { label: 'Open support', path: SUPPORT_LANE_PATH },
  };
}

type Message = Doc<'supportMessages'>;

/** The message's pending count, one fewer: absent at none. */
function pendingAfter(message: Message): { imagesPending: number | undefined } {
  const left = (message.imagesPending ?? 1) - 1;
  return { imagesPending: left > 0 ? left : undefined };
}

/** **The support lane's binding**: see the module's head. */
export const SUPPORT_IMAGE_LANE: EmailImageBinding<Message> = {
  lane: 'support',
  messageTable: 'supportMessages',
  caps: SUPPORT_IMAGE_CAPS,
  readCapability: 'inbox.support.read',
  deleteCapability: 'inbox.support',
  messageRow: 'supportMessage',
  storedFacts: ['takenAt'],

  async messageOf(ctx, messageId) {
    const id = ctx.db.normalizeId('supportMessages', messageId);
    return id === null ? null : ctx.db.get(id);
  },
  belongsTo: (message, parentId) => message.ticketId === parentId,
  async parentExists(ctx, parentId) {
    const id = ctx.db.normalizeId('supportTickets', parentId);
    return id !== null && (await ctx.db.get(id)) !== null;
  },
  idOf: (message) => message._id,
  // Only an email can carry images: a note or a reply has no rows and no files.
  carriesImages: (message) => message.kind === 'inbound',
  imagesOn: (message) => message.images ?? [],
  pendingOn: (message) => message.imagesPending ?? 0,

  async attachKept(ctx, message, image) {
    await ctx.db.patch(message._id, {
      images: inEmailOrder(message.images ?? [], image).slice(0, SUPPORT_IMAGE_CAPS.perMessage),
      ...pendingAfter(message),
    });
  },
  async listNotKept(ctx, message, listing) {
    const listed = [...(message.attachmentsDropped ?? []), listing].slice(
      0,
      MAX_DROPPED_ATTACHMENTS,
    );
    await ctx.db.patch(message._id, { attachmentsDropped: listed, ...pendingAfter(message) });
  },
  // The listing takes the image's own slot, so the message still describes at most
  // `MAX_DROPPED_ATTACHMENTS` attachments in all. Its name, type and size are what it was kept as.
  async markRemoved(ctx, message, image) {
    const left = (message.images ?? []).filter((i) => i.imageId !== image.imageId);
    const listing = {
      filename: image.name,
      contentType: IMAGE_CONTENT_TYPES[image.type],
      size: image.bytes,
      why: 'removed' as const,
    };
    await ctx.db.patch(message._id, {
      images: left.length > 0 ? left : undefined,
      attachmentsDropped: [...(message.attachmentsDropped ?? []), listing],
    });
  },
  // Called when a kept image fills a shared cap and when one is refused for it, so the throttle
  // sends the first of the day and nothing after. Each cap on a throttle key of its own (a day-cap
  // email that day doesn't stand in for the storage one); each call names its kind in place, as
  // the staff-mail guard reads them.
  async onCapReached(ctx, cap) {
    if (cap === 'dayFull') {
      if (!(await firstToday(ctx, DAY_FULL_ALERT_KEY))) return;
      await ctx.scheduler.runAfter(0, internal.operatorAlerts.broadcastToStaff, {
        kind: 'supportImagesCapped',
        hud: DAY_FULL_ALERT,
      });
      return;
    }
    if (!(await firstToday(ctx, STORAGE_FULL_ALERT_KEY))) return;
    await ctx.scheduler.runAfter(0, internal.operatorAlerts.broadcastToStaff, {
      kind: 'supportImagesFull',
      hud: STORAGE_FULL_ALERT,
    });
  },
  // Called when a kept image takes a shared cap across its near mark: the first of each kind a day
  // tells staff, on keys apart from the full ones', so the fill's own email can still follow. Never
  // once that cap's full email went today (read, not spent): it told staff it was the day's only
  // email about that cap, and a near email after it would promise one more that can't come. The
  // other cap's full email doesn't hold it back.
  async onCapNear(ctx, near: LaneCapNear) {
    if (near.cap === 'dayNear') {
      if (await usedToday(ctx, DAY_FULL_ALERT_KEY)) return;
      if (!(await firstToday(ctx, DAY_NEAR_ALERT_KEY))) return;
      await ctx.scheduler.runAfter(0, internal.operatorAlerts.broadcastToStaff, {
        kind: 'supportImagesNearCap',
        hud: dayNearAlertOf(near),
      });
      return;
    }
    if (await usedToday(ctx, STORAGE_FULL_ALERT_KEY)) return;
    if (!(await firstToday(ctx, STORAGE_NEAR_ALERT_KEY))) return;
    await ctx.scheduler.runAfter(0, internal.operatorAlerts.broadcastToStaff, {
      kind: 'supportImagesNearFull',
      hud: storageNearAlertOf(near.bytes),
    });
  },
};

// ── Support's calls into the mechanism ──────────────────────────────────────────────────────────

/**
 * **A support email's candidates, queued** — by filing, right after it inserts the inbound message,
 * in the same transaction (`lib/emailImages.queueImages`, under the message and its ticket).
 */
export function queueSupportImages(
  ctx: MutationCtx,
  f: {
    messageId: Id<'supportMessages'>;
    ticketId: Id<'supportTickets'>;
    emailId: string;
    fromEmail: string;
    candidates: readonly ImageCandidate[];
    now: number;
  },
): Promise<void> {
  const { ticketId, ...rest } = f;
  return queueImages(ctx, SUPPORT_IMAGE_LANE as EmailImageBinding, { ...rest, parentId: ticketId });
}

/**
 * **A support message's images erased with it** — called by every deleter of a support message, in
 * the transaction that deletes it, before the message goes (`emailImageMessageDeleters` holds every
 * deleter to it): the mechanism's `eraseImagesOfMessage` for the support lane. `budget`, when given,
 * is charged {@link IMAGE_ERASE_COST}'s parts, and {@link IMAGE_ERASE_CALLS}' calls and documents.
 */
export function eraseImagesOf(
  ctx: MutationCtx,
  message: Message,
  now: number,
  budget?: ReadBudget,
): Promise<void> {
  return eraseImagesOfMessage(ctx, SUPPORT_IMAGE_LANE, message, now, budget);
}

/** A kept support image as its delete finds it: with its ticket, which the caller reads. */
export type KeptImage = FoundKeptImage<Message> & { ticketId: Id<'supportTickets'> };

/**
 * **A kept support image, as staff may delete it** (`lib/emailImages.findKeptImage`): its row kept,
 * and its message, on the row's ticket, still naming the file. `imageGone` for anything else about
 * the row; `messageGone` when its message is; the caller reads the ticket.
 */
export async function keptImageOf(
  ctx: QueryCtx,
  imageId: Id<'emailImages'>,
): Promise<KeptImage | 'imageGone' | 'messageGone'> {
  const found = await findKeptImage(ctx, SUPPORT_IMAGE_LANE, imageId);
  if (typeof found === 'string') return found;
  // `belongsTo` held the parent to the message's own ticket, so this is that ticket's id.
  return { ...found, ticketId: found.message.ticketId };
}

// ── Support's numbers, for the budgets that plan around them ────────────────────────────────────

const lane = SUPPORT_IMAGE_LANE as EmailImageBinding;

/** How many continuations one support run may take (`keepHopsOf`). */
export const KEEP_HOPS = keepHopsOf(lane);
/** The most rounds a support message's watch runs (`watchRoundsOf`). */
export const IMAGE_WATCH_ROUNDS = watchRoundsOf(lane);
/** A support day's caps read whole: 198,338 bytes (`dayCapReadOf`). */
export const DAY_CAP_READ = dayCapReadOf(lane);
/** What a support claim reads at its worst: 1,522,631 bytes (`claimReadMaxOf`). */
export const CLAIM_READ_MAX = claimReadMaxOf(lane);
/** What a support attach reads at its worst: 372,503 bytes (`attachReadMaxOf`). */
export const ATTACH_READ_MAX = attachReadMaxOf(lane);
const ERASE = imageEraseCostOf(lane);
/** What erasing one support message's images may cost, at its worst: 52,470 bytes. */
export const IMAGE_ERASE_COST = ERASE.bytes;
export const IMAGE_ERASE_CALLS = ERASE.calls;
export const IMAGE_ERASE_DOCS = ERASE.docs;
/** What a staff delete's own part costs at its worst: 164,949 bytes (`imageDeleteCostOf`). */
export const IMAGE_DELETE_COST = imageDeleteCostOf(lane);
