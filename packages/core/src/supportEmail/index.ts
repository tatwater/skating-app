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
export { emailText } from './emailText';
export {
  cleanHeaderText,
  cleanMessageId,
  cleanSubject,
  parseReferences,
  replySubject,
  threadHeaders,
} from './headers';
export { type InboundClass, inboundClass } from './inboundClass';
export { cutEmailBody, splitQuoted } from './quoted';
export {
  type InboundRoute,
  inboundRoute,
  isThreadToken,
  mintThreadToken,
  replyAddressFor,
} from './routing';
