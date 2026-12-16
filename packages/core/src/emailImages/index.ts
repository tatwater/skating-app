/**
 * **Emailed images, for any inbox that keeps them** (B06-6, plan §3.5): which attachments may be
 * kept, the reasons one isn't and the words for them, a kept image's name and how it is served, and
 * the shape of a lane's caps, and the facts a kept image may carry, checked before any is stored. Lane-neutral: support's own numbers live in `../supportEmail/images`.
 */

export {
  localClockMs,
  positionToStore,
  type StoredPosition,
  type StoredTakenAt,
  TAKEN_AT_CLOCK_SLACK_MS,
  TAKEN_AT_FIRST_YEAR,
  TAKEN_AT_LOCAL_LENGTH,
  TAKEN_AT_MAX_OFFSET_MINUTES,
  takenAtIso,
  takenAtToStore,
} from './facts';
export {
  attachmentDisposition,
  type EmailImageCaps,
  IMAGE_DAY_MS,
  IMAGE_NOT_KEPT_REASONS,
  type ImageCandidate,
  type ImageNotKeptReason,
  INLINE_IMAGE_MIN_BYTES,
  isAttachmentId,
  keptImageName,
  nearMarkOf,
  nearMarksOf,
  notKeptWordsOf,
  type SortedAttachments,
  sortAttachments,
} from './images';
