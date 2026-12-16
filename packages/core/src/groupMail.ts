/**
 * **The group archive's reading of an email** (B08 §9, D447, D452): what Gli keeps of a message sent
 * to its member address, reduced the way support reduces its mail (`supportEmail/`) and then capped,
 * so no stored row can come near a Convex document's 1 MiB, whatever a stranger sends.
 *
 * Kept: the sender (address and display name, and Google's `X-Original-Sender` when a group rewrote
 * the `From` line), the subject, the body as **text** (never HTML, never an attachment), and a short
 * allowlist of headers ({@link GROUP_MAIL_HEADERS}): enough to thread, date and attribute a message.
 * Everything else the email carried is dropped here. Pure, total and bounded.
 */

import { parseEmailAddress } from './supportEmail/address';
import { cutUtf8 } from './supportEmail/cut';
import { decodeEncodedWords } from './supportEmail/encodedWords';
import { cleanHeaderText } from './supportEmail/headers';
import {
  emailBodyText,
  INBOUND_RATE_LIMIT_DEADLINE_MS,
  INBOUND_RATE_LIMIT_MAX_WAIT_MS,
  INBOUND_RETRY_JITTER_MS,
  INBOUND_RETRY_MS,
} from './supportEmail/inbound';
import { MAX_EMAIL_ADDRESS_LENGTH, MAX_EMAIL_NAME_LENGTH } from './textCaps';

// ── The caps ─────────────────────────────────────────────────────────────────────────────────────

/** The most of a body kept, in UTF-8 bytes: 64 KiB. Past it the text is cut and marked so. */
export const GROUP_MAIL_TEXT_MAX_BYTES = 64 * 1024;
/**
 * How much text an HTML body's conversion may build before it stops reading: five times the kept
 * text in UTF-16 units, as support's `INBOUND_HTML_TEXT_LIMIT` is five times its body.
 */
export const GROUP_MAIL_HTML_TEXT_LIMIT = 5 * GROUP_MAIL_TEXT_MAX_BYTES;
/** The longest subject kept: a header line's own limit (RFC 5322's 998). */
export const GROUP_MAIL_SUBJECT_MAX = 998;
/** The longest value kept of each allowlisted header but `References`. */
export const GROUP_MAIL_HEADER_MAX = 998;
/** `References` keeps its newest ids, this many characters from its end. */
export const GROUP_MAIL_REFERENCES_MAX = 4_096;
/**
 * **Messages accepted into the archive in one UTC day, per group** — each group its own, and the
 * unmatched mail its own, so mail no group matched (spam to the member address) can never crowd out
 * a group's. A group sends tens a day in a busy week; past this one group's mail is flooding the
 * address, and what comes is counted (`capped`), recorded by its id only (so a redelivery is a
 * duplicate) and not stored or fetched, so a flood can never spend the mail provider's shared request
 * limit, which support's own fetches need.
 */
export const GROUP_MAIL_PER_DAY = 300;
/**
 * How many ordinary tries a message's body gets before it is kept as failed, five minutes and a
 * jitter apart. A try the provider answered "too many requests" is put off instead, without spending
 * one, by support's rule (`rateLimitDeferral`), until its deadline.
 */
export const GROUP_MAIL_FETCH_ATTEMPTS = 3;
/**
 * **The longest a row can stay `pending` while its jobs run**, from its arrival, derived as support's
 * `INBOUND_PENDING_MAX_MS` is: the rate-limit deadline, the longest put-off made just before it, and a
 * watch for every ordinary try. A row pending longer has lost its jobs, and a deletion by address
 * doesn't wait on it.
 */
export const GROUP_MAIL_PENDING_MAX_MS =
  INBOUND_RATE_LIMIT_DEADLINE_MS +
  INBOUND_RATE_LIMIT_MAX_WAIT_MS +
  INBOUND_RETRY_JITTER_MS +
  GROUP_MAIL_FETCH_ATTEMPTS * (INBOUND_RETRY_MS + INBOUND_RETRY_JITTER_MS);
/**
 * How often a deletion by address looks again while messages that arrived before it are still being
 * fetched: it is done only once none are, so a fetch can't store that person's post after it.
 */
export const GROUP_MAIL_DELETE_RECHECK_MS = 5 * 60_000;

/**
 * The most a stored row weighs, in bytes, at its caps: the text, the subject and every header at
 * three bytes a UTF-16 unit, the three addresses (`From`, the real sender, its key) and the name,
 * and a kilobyte for the ids, numbers and field names. What the archive's batch sizes are worked out from; a test writes a row at it.
 */
export const GROUP_MAIL_ROW_MAX_BYTES =
  GROUP_MAIL_TEXT_MAX_BYTES +
  3 * (GROUP_MAIL_SUBJECT_MAX + 6 * GROUP_MAIL_HEADER_MAX + GROUP_MAIL_REFERENCES_MAX) +
  3 * (3 * MAX_EMAIL_ADDRESS_LENGTH + MAX_EMAIL_NAME_LENGTH) +
  1_024;

// ── The headers kept ─────────────────────────────────────────────────────────────────────────────

/** The allowlist: each header's lowercase name (as the provider's answer keys it) → its field. */
export const GROUP_MAIL_HEADERS = {
  'list-id': 'listId',
  'message-id': 'messageId',
  'in-reply-to': 'inReplyTo',
  references: 'references',
  date: 'date',
  sender: 'sender',
  'x-original-sender': 'originalSender',
} as const;

export type GroupMailHeaderField = (typeof GROUP_MAIL_HEADERS)[keyof typeof GROUP_MAIL_HEADERS];
/** The headers kept, each a clean single line within its cap; a header the email lacked is absent. */
export type GroupMailHeaders = Partial<Record<GroupMailHeaderField, string>>;

/** A received email's headers: lowercase names, a repeated header's values in order. */
export type RawHeaders = Readonly<Record<string, string | readonly string[] | undefined>>;

/** A header's values as a list. */
function valuesOf(headers: RawHeaders, name: string): string[] {
  const v = headers?.[name];
  if (v === undefined) return [];
  return (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string');
}

/** `References`' newest ids: its last {@link GROUP_MAIL_REFERENCES_MAX} characters, from an id's start. */
function referencesTail(value: string): string {
  if (value.length <= GROUP_MAIL_REFERENCES_MAX) return value;
  const tail = value.slice(-GROUP_MAIL_REFERENCES_MAX);
  // The cut fell exactly at an id's start: the tail is whole ids already.
  if (value[value.length - GROUP_MAIL_REFERENCES_MAX - 1] === ' ') return tail;
  const space = tail.indexOf(' ');
  return space < 0 ? '' : tail.slice(space + 1);
}

/**
 * **The allowlisted headers** (pure): each as one clean line (controls removed, whitespace collapsed),
 * the first value of a repeated one — but `In-Reply-To` and `References`, whose values are joined —
 * within its cap. A value with nothing left is absent.
 */
export function groupMailHeaders(headers: RawHeaders): GroupMailHeaders {
  const out: GroupMailHeaders = {};
  for (const [name, field] of Object.entries(GROUP_MAIL_HEADERS)) {
    const values = valuesOf(headers, name);
    if (values.length === 0) continue;
    const joined = field === 'references' || field === 'inReplyTo';
    const raw = joined ? values.join(' ') : (values[0] as string);
    const value =
      field === 'references'
        ? referencesTail(cleanHeaderText(raw, Number.POSITIVE_INFINITY))
        : cleanHeaderText(raw, GROUP_MAIL_HEADER_MAX);
    if (value !== '') out[field] = value;
  }
  return out;
}

// ── The rest of what is kept ─────────────────────────────────────────────────────────────────────

/** What the archive reads of a fetched email: the provider's answer, as far as it is used. */
export interface GroupMailSource {
  text: string | null;
  html: string | null;
  headers: RawHeaders;
  subject: string | null;
  /** The provider's top-level `from`: the bare address. */
  from: string | null;
}

/** A fetched email as the archive stores it. */
export interface ArchivedEmail {
  /** The `From` line's address, lowercased; `null` when none could be read. */
  fromEmail: string | null;
  /** The `From` line's display name (decoded, cleaned, capped); `null` with none. */
  fromName: string | null;
  /**
   * Who really sent it: Google's `X-Original-Sender` when it carries an address (a group rewrites
   * `From` to its own address for senders whose domain asks it to), else the `From` address.
   */
  senderEmail: string | null;
  subject: string | null;
  text: string;
  /** The text was cut at {@link GROUP_MAIL_TEXT_MAX_BYTES}, or its HTML stopped being read. */
  textCut: boolean;
  headers: GroupMailHeaders;
}

/** The subject: the email's own (text already), else its header decoded; cleaned and capped. */
function subjectOf(source: GroupMailSource | undefined): string | null {
  let raw = source?.subject;
  if (typeof raw !== 'string') {
    const header = valuesOf(source?.headers ?? {}, 'subject')[0];
    raw = header === undefined ? null : decodeEncodedWords(header);
  }
  const subject = typeof raw === 'string' ? cleanHeaderText(raw, GROUP_MAIL_SUBJECT_MAX) : '';
  return subject === '' ? null : subject;
}

/**
 * **A fetched email, reduced to what the archive stores** (pure): the `From` line's address and name
 * (the header first, then the provider's bare `from`), the real sender, the subject, the body as text
 * within {@link GROUP_MAIL_TEXT_MAX_BYTES} UTF-8 bytes, and the allowlisted headers. Never throws.
 */
export function archivedEmail(source: GroupMailSource): ArchivedEmail {
  const headers = source?.headers ?? {};
  let fromEmail: string | null = null;
  let fromName: string | null = null;
  for (const raw of [valuesOf(headers, 'from')[0], source?.from]) {
    const parsed = typeof raw === 'string' ? parseEmailAddress(raw) : null;
    if (parsed === null) continue;
    fromEmail = parsed.email;
    fromName = parsed.name;
    break;
  }
  const original = valuesOf(headers, 'x-original-sender')[0];
  const senderEmail = (original !== undefined && parseEmailAddress(original)?.email) || fromEmail;
  const body = emailBodyText(
    { text: source?.text, html: source?.html },
    GROUP_MAIL_HTML_TEXT_LIMIT,
  );
  const { text, cut } = cutUtf8(body.text, GROUP_MAIL_TEXT_MAX_BYTES);
  return {
    fromEmail,
    fromName,
    senderEmail,
    subject: subjectOf(source),
    text: cut ? text.trimEnd() : text,
    textCut: cut || body.stopped,
    headers: groupMailHeaders(headers),
  };
}
