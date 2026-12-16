/**
 * **Which email inboxes keep images, and what each one is to the mechanism** (B06-6, plan §3.5; D450).
 *
 * The keep pipeline (`lib/emailImages`, `emailImages.ts`, `emailImagesKeep.ts`) is a mechanism that
 * knows nothing of support, tickets or the Inbox: the attempt ledger (`emailImages`), the fenced
 * fetch, the cleaning, tagged storage, each lane's totals and ceiling (`emailImageTotals`), the day
 * caps, the sweep, the staff route and the delete of one image. A lane is one inbox's
 * {@link EmailImageBinding}: its name, its caps, who may read and delete its images, how an image
 * joins (or is listed on) the lane's own message row, what it does when a cap that is everyone's is
 * near or reached, and which facts about a photo it keeps. Support's is `lib/supportEmailImages`.
 *
 * **A second lane** (a `posts` inbox is expected) is its line in `EMAIL_IMAGE_LANE_TABLES`
 * (`lib/enums`: the lane, its message table and its parent table), a binding and its message-side
 * functions, and an entry in {@link LANE_BINDINGS}; the phase doc's second-lane checklist (B06 §3.5)
 * lists the rest. Nothing in the mechanism changes: every row and every total carries its lane, every
 * index that scopes by lane leads with it, and a row's message and parent are typed ids of some
 * lane's tables, which each binding tells from another lane's by `normalizeId`.
 * `emailImageLanes.test.ts` keeps an image end to end through a lane defined only in the test, with
 * caps and tables of its own, and proves the two lanes never read each other's.
 *
 * Its own module, importing nothing of the mechanism at run time (the mechanism imports only its
 * types), so the registry can name support's binding without a cycle.
 */

import type {
  EmailImageCaps,
  ImageNotKeptReason,
  ReadCapability,
  WriteCapability,
} from '@skating/core';
import type { Infer } from 'convex/values';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { EmailImageLane, EmailImageMessageTable } from './enums';
import type { RowKind } from './readBudget';
import { SUPPORT_IMAGE_LANE } from './supportEmailImages';
import type { emailImageMessageId, emailImageParentId, keptImage } from './validators';

/** A row's message: a typed id of one lane's message table (`lib/enums`). */
export type EmailImageMessageId = Infer<typeof emailImageMessageId>;
/** A row's parent: a typed id of one lane's parent table. */
export type EmailImageParentId = Infer<typeof emailImageParentId>;

/** A kept image as its lane's message names it (`keptImage`): its row, its file and its facts. */
export type KeptImageEntry = Infer<typeof keptImage>;

/** An image not kept, as its lane's message lists it: the email's name, type and size, and why. */
export type NotKeptListing = {
  filename: string;
  contentType: string;
  size: number;
  why: ImageNotKeptReason;
};

/** A cap that is everyone's in a lane, reached: the day's (by count or bytes), or the lane's room. */
export type LaneCapReached = 'dayFull' | 'storageFull';

/**
 * A cap that is everyone's in a lane, near ({@link EmailImageBinding.onCapNear}), with how full it
 * is after the kept file that took it there: the day's (by count or bytes; both totals of the rolling
 * day), or the lane's room (its total kept).
 */
export type LaneCapNear =
  | { cap: 'dayNear'; count: number; bytes: number }
  | { cap: 'storageNear'; bytes: number };

/**
 * **A fact about a photo a lane may keep**: what the cleaner (core's `cleanImage`, its `facts`) read
 * from the file's EXIF before it stripped it — when it was taken (`takenAt`) and where (`position`).
 * Each is the file's claim, chosen by whoever made it. A lane names in `storedFacts` which it keeps on
 * its kept image's entry; the mechanism checks each again (core's `takenAtToStore`,
 * `positionToStore`) and keeps only those. Both entry fields are optional and the row bound already
 * counts both (`ROW_MAX`), so neither needs a migration. A position takes more than naming it: the
 * attach's `facts` validator (`emailImages.attach`) admits a capture time alone and refuses a
 * position, so a lane keeping one also needs it there, its export listing it, the privacy notice
 * saying so, and before any of it a founder decision. A view serves a capture time; nothing serves
 * a position.
 */
export type EmailImageFact = 'takenAt' | 'position';

/**
 * **One inbox's binding** — everything the mechanism asks of a lane, and nothing about how the lane
 * files mail. `Message` is the lane's own message row (support's `supportMessages`); the mechanism
 * holds it only between the lane's own calls. Each function runs in the mechanism's transaction and
 * reads or writes only the lane's message row (or, in {@link parentExists}, its parent).
 */
export type EmailImageBinding<Message = unknown> = {
  /** The lane's name, on every row and total it owns. */
  readonly lane: EmailImageLane;
  /**
   * Its message table (`lib/enums`' line for the lane), as a literal: `packages/guards`' deleters
   * guard reads it here and holds every function that deletes from it to the image erase.
   */
  readonly messageTable: EmailImageMessageTable;
  /** Its caps: so many a message, so many a day from one sender and from everyone, so many bytes. */
  readonly caps: EmailImageCaps;
  /** Who may fetch a kept image's bytes from the staff route. */
  readonly readCapability: ReadCapability;
  /** Who may delete a kept image for good (the lane's own verb asks it). */
  readonly deleteCapability: WriteCapability;
  /** The budget's worst case for one of the lane's message rows (`ROW_MAX`). */
  readonly messageRow: RowKind;
  /**
   * Which facts about a photo the lane stores ({@link EmailImageFact}); no other lane's choice
   * reaches it. Support keeps `takenAt`.
   */
  readonly storedFacts: readonly EmailImageFact[];

  /**
   * The lane's message by the id a row stores, or `null` when it is gone or another lane's (each
   * binding tells its own table's ids by `normalizeId`).
   */
  messageOf(ctx: QueryCtx, messageId: EmailImageMessageId): Promise<Message | null>;
  /** Whether the message still belongs to the parent the row was filed under (support: its ticket). */
  belongsTo(message: Message, parentId: EmailImageParentId): boolean;
  /** Whether the row's parent still exists. */
  parentExists(ctx: QueryCtx, parentId: EmailImageParentId): Promise<boolean>;
  /** The message's id, as rows store it. */
  idOf(message: Message): EmailImageMessageId;
  /** Whether the message can carry images at all (support: an email, never a note or a reply). */
  carriesImages(message: Message): boolean;
  /** The kept images the message names, in order. */
  imagesOn(message: Message): readonly KeptImageEntry[];
  /** How many of the message's images are still being kept (0 when none). */
  pendingOn(message: Message): number;

  /**
   * A kept image added to the message in the email's order (`lib/emailImages`' `inEmailOrder`, by
   * its `ordinal`, whichever keep finished first), its count still being kept one fewer.
   */
  attachKept(ctx: MutationCtx, message: Message, image: KeptImageEntry): Promise<void>;
  /** An image not kept, listed on the message with its reason, its count still being kept one fewer. */
  listNotKept(ctx: MutationCtx, message: Message, listing: NotKeptListing): Promise<void>;
  /** A kept image a staff member deleted: its entry gone from the message, listed `removed` instead. */
  markRemoved(ctx: MutationCtx, message: Message, image: KeptImageEntry): Promise<void>;
  /**
   * A cap that is everyone's in the lane was reached — "reached" means either of two things: a
   * kept file filled it exactly (the day's count at its cap, or the day's bytes or the lane's room
   * at theirs to the byte), or a file was refused for it (listed `dayFull` or `storageFull`). Never
   * one sender's cap (that sender's alone). Called at each, so the lane keeps its own throttle;
   * support tells staff once a New York day for each cap kind, at whichever comes first.
   */
  onCapReached(ctx: MutationCtx, cap: LaneCapReached): Promise<void>;
  /**
   * A cap that is everyone's in the lane is near — "near" means a kept file took it from not near to
   * near, without filling it: a total at or past the cap's near mark (core's `nearMarksOf`:
   * `caps.nearShare` of it, rounded up). The day's count and bytes are one cap, near when either is
   * at or past its mark, as they are one cap for {@link onCapReached}. A crossing, so a day already
   * near (by either) calls nothing more, and one that drops below both and crosses again calls
   * again. When the same file fills the cap, only {@link onCapReached} is called. A
   * refused file is never near, and nor is one sender's cap. Called at each crossing, with how full
   * the cap is; the lane keeps its own throttle (support tells staff once a New York day for each,
   * on keys of their own, so a day can bring one near email and, later, one full one, but no near
   * email once that cap's full one went).
   */
  onCapNear(ctx: MutationCtx, near: LaneCapNear): Promise<void>;
};

/** A row of the attempt ledger, of any lane. */
export type EmailImageRow = Doc<'emailImages'>;

/** **The registry, by lane**: one binding each. */
const LANE_BINDINGS: { readonly [L in EmailImageLane]: EmailImageBinding } = {
  support: SUPPORT_IMAGE_LANE as EmailImageBinding,
};

/** How the mechanism finds a lane's binding: by a row's or a call's lane, and all of them. */
export type EmailImageLanes = {
  /** The binding of `lane`; throws for a name no binding is registered under. */
  of(lane: string): EmailImageBinding;
  /** Every registered binding. */
  all(): readonly EmailImageBinding[];
};

export const emailImageLanes: EmailImageLanes = {
  of(lane) {
    const binding = (LANE_BINDINGS as Readonly<Record<string, EmailImageBinding | undefined>>)[
      lane
    ];
    if (binding === undefined) throw new Error(`email images: no binding for lane ${lane}`);
    return binding;
  },
  all: () => Object.values(LANE_BINDINGS),
};
