/**
 * **The email path's pure pieces** (B06): addresses, the reply token and routing, the sender's
 * class, the body as text, the headers of mail we send, and the attachments not kept. Everything
 * here handles text typed by strangers, so every function is total, bounded and does one thing.
 */

export { emailDomainOf, emailKeyOf, emailLocalOf, isOwnDomain, parseEmailAddress } from './address';
export {
  type DroppedAttachment,
  droppedAttachments,
  type ReceivedAttachment,
} from './attachments';
export { cleanBodyText } from './bodyText';
export { cutUnits, cutUtf8 } from './cut';
export { emailText } from './emailText';
export {
  cleanHeaderText,
  cleanMessageId,
  cleanSubject,
  headerSubject,
  newestOnce,
  parseReferences,
  replySubject,
  threadHeaders,
} from './headers';
export {
  IMAGE_BYTES_PER_DAY,
  IMAGE_NEAR_SHARE,
  IMAGES_PER_DAY,
  IMAGES_PER_SENDER_DAY,
  MAX_KEPT_IMAGES,
  SUPPORT_DAY_CAP_PROMPT,
  SUPPORT_IMAGE_BYTES_MAX,
  SUPPORT_IMAGE_CAPS,
  SUPPORT_NOT_KEPT_WORDS,
  SUPPORT_ROOM_PROMPT,
} from './images';
export {
  emailBodyText,
  holdWaitMs,
  INBOUND_ACCEPTED_PER_DAY,
  INBOUND_ATTACHMENTS_ONLY_BODY,
  INBOUND_DAY_MS,
  INBOUND_EMAILS_PER_SENDER_DAY,
  INBOUND_FETCH_ATTEMPTS,
  INBOUND_FETCH_MAX_BYTES,
  INBOUND_FIRST_HOLD_MS,
  INBOUND_HOUR_MS,
  INBOUND_LEDGER_KEEP_DAYS,
  INBOUND_LEDGER_KEEP_MS,
  INBOUND_LIST_TICKETS_PER_DAY,
  INBOUND_NEW_TICKETS_PER_SENDER_HOUR,
  INBOUND_PENDING_MAX_MS,
  INBOUND_PER_TICKET_DAY,
  INBOUND_PER_TICKET_TOTAL,
  INBOUND_RATE_LIMIT_DEADLINE_MS,
  INBOUND_RATE_LIMIT_FLOOR_MS,
  INBOUND_RATE_LIMIT_MAX_WAIT_MS,
  INBOUND_RATE_LIMIT_RESCHEDULES,
  INBOUND_RETRY_JITTER_MS,
  INBOUND_RETRY_MS,
  INBOUND_TICKETS_PER_DAY,
  INBOUND_TOO_LARGE_BODY,
  inboundBody,
  inboundJitterMs,
  mergeReferences,
  openingExcerpt,
  rateLimitDeferral,
  rateLimitWaitMs,
  storedMessageId,
} from './inbound';
export { type InboundClass, inboundClass } from './inboundClass';
export { isSupportRecipient, type ReplyThreading, replyThreading } from './outbound';
export { cutEmailBody, splitQuoted } from './quoted';
export {
  addressedTo,
  type InboundRoute,
  inboundRoute,
  isThreadToken,
  mintThreadToken,
  recipientAddresses,
  replyAddressFor,
} from './routing';
export {
  cutAtCharacter,
  EXCERPT_ADDRESS,
  EXCERPT_EMPTY,
  EXCERPT_LINK,
  EXCERPT_NUMBER,
  excerptReadOf,
  type LinkHeadRule,
  PHONE_DIGITS_MIN,
  STAFF_EXCERPT_MAX,
  STAFF_EXCERPT_READ,
  STAFF_EXCERPT_SETTINGS,
  type StaffExcerptSettings,
  staffExcerpt,
  staffExcerptWith,
} from './staffExcerpt';
