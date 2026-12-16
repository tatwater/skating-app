/**
 * **Attachments that were not kept** (B06, plan §3.5). A ticket or message lists up to ten of what
 * arrived and wasn't kept, so staff can ask for what they need. A file name and a type are a
 * stranger's text, so each is cleaned and capped. Since B06-6 an email's images may be kept: which
 * ones are tried is `../emailImages` (`sortAttachments`), and an image that wasn't kept is listed here with
 * its reason.
 */

import type { ImageNotKeptReason } from '../emailImages';
import {
  MAX_ATTACHMENT_FILENAME_LENGTH,
  MAX_ATTACHMENT_TYPE_LENGTH,
  MAX_DROPPED_ATTACHMENTS,
} from '../textCaps';
import { cleanHeaderText } from './headers';

/** One attachment as the provider lists it; any field may be missing. */
export type ReceivedAttachment = {
  /** The provider's id for it, which the image fetch names it by (B06-6). */
  id?: string | null;
  filename?: string | null;
  contentType?: string | null;
  size?: number | null;
  contentDisposition?: string | null;
};

/** One attachment as a ticket lists it. */
export type DroppedAttachment = {
  filename: string;
  contentType: string;
  size: number;
  /** An image that was tried and not kept (B06-6), and why; absent on every other attachment. */
  why?: ImageNotKeptReason;
};

/** A disposition's first token, before any `;` parameter, trimmed and lowercased. */
function dispositionOf(value: unknown): string {
  if (typeof value !== 'string') return '';
  const semi = value.indexOf(';');
  return (semi < 0 ? value : value.slice(0, semi)).trim().toLowerCase();
}

/**
 * The attachments to list: inline ones (a signature's logo, `content_disposition: inline`) left
 * out; each name and type cleaned of control characters and cut to its cap, an empty name read as
 * `attachment`; a missing, negative or non-finite size read as 0; at most
 * {@link MAX_DROPPED_ATTACHMENTS}, in the order they arrived. Never throws.
 */
export function droppedAttachments(list: readonly ReceivedAttachment[]): DroppedAttachment[] {
  const out: DroppedAttachment[] = [];
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (out.length >= MAX_DROPPED_ATTACHMENTS) break;
    if (item === null || typeof item !== 'object') continue;
    if (dispositionOf(item.contentDisposition) === 'inline') continue;
    const filename = cleanHeaderText(item.filename ?? '', MAX_ATTACHMENT_FILENAME_LENGTH);
    const size = item.size;
    out.push({
      filename: filename === '' ? 'attachment' : filename,
      contentType: cleanHeaderText(item.contentType ?? '', MAX_ATTACHMENT_TYPE_LENGTH),
      size: typeof size === 'number' && Number.isFinite(size) && size > 0 ? size : 0,
    });
  }
  return out;
}
