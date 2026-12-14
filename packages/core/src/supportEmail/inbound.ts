/**
 * **An email brought in, as the support lane stores it** (B06, plan §3.4, §6.2): the caps that bound
 * what strangers can make us store, the body as text, the opening excerpt a ticket row keeps, and the
 * message ids a ticket remembers. Pure, total and bounded, as everything in this folder is.
 *
 * **A ticket row stays app-sized.** An emailed ticket's own `body` is only an opening excerpt, cut to
 * the app form's cap ({@link openingExcerpt}); the email's full text lives on its opening message.
 * So every reader that fetches whole ticket rows (the metrics, the rollups, People's counts) reads a
 * row no larger than an app ticket, however long the emails strangers send.
 */

import {
  MAX_EMAIL_REFERENCES,
  MAX_INBOUND_BODY_LENGTH,
  MAX_STORED_MESSAGE_ID_LENGTH,
  MAX_SUPPORT_BODY_LENGTH,
} from '../textCaps';
import { cleanBodyText } from './bodyText';
import { cutUnits } from './cut';
import { emailTextWithin } from './emailText';
import { cleanMessageId, newestOnce } from './headers';
import { cutEmailBody, splitQuoted } from './quoted';

const MINUTE_MS = 60_000;
/** An hour, the window of the per-sender cap on new tickets. */
export const INBOUND_HOUR_MS = 60 * MINUTE_MS;
/** A day, the window of every other cap: a rolling 24 hours, not a calendar day. */
export const INBOUND_DAY_MS = 24 * INBOUND_HOUR_MS;

// ── The caps (plan §6.2) ─────────────────────────────────────────────────────────────────────────
// Counted from the ledger and the ticket indexes, before any fetch. They bound our tables and the
// staff's attention; they do not protect the provider's quota, which counts an email on arrival.

/** New emailed tickets one sender may open in an hour: the app form's own number. */
export const INBOUND_NEW_TICKETS_PER_SENDER_HOUR = 5;
/** Emails one sender may send in a day, new tickets and answers together. */
export const INBOUND_EMAILS_PER_SENDER_DAY = 20;
/** Emails one ticket may take in a day. */
export const INBOUND_PER_TICKET_DAY = 20;
/**
 * Emails one ticket may hold in all, its opening email included. The Inbox's thread shows a ticket's
 * newest 100 messages (`THREAD_MESSAGES`, read at every row's worst case and proven inside the
 * limits); 50 emails leave the other 50 for staff — a reply to every answer — so a whole
 * conversation at the cap is always on screen, never cut. Past it (D440), a person's email opens a new
 * ticket instead, and automated mail is dropped (`threadFull`) and stays with the mail provider for
 * 30 days; so is anything past a ticket's {@link INBOUND_PER_TICKET_DAY} in a day.
 */
export const INBOUND_PER_TICKET_TOTAL = 50;
/** Emailed tickets everyone together may open in a day; past it, staff are told once that day. */
export const INBOUND_TICKETS_PER_DAY = 150;

// ── The fetch and its watch (plan §3.3, §3.4) ────────────────────────────────────────────────────

/** The largest answer the body's fetch reads: past it, the email is filed from its metadata. */
export const INBOUND_FETCH_MAX_BYTES = 1024 * 1024;
/** How many times an email's body is fetched before it is dropped (`fetchFailed`). */
export const INBOUND_FETCH_ATTEMPTS = 3;
/** How far apart those attempts are: the reply send's own five minutes. */
export const INBOUND_RETRY_MS = 5 * MINUTE_MS;
/** How long the ledger keeps a row: the 30 days the mail provider keeps the email itself. */
export const INBOUND_LEDGER_KEEP_MS = 30 * INBOUND_DAY_MS;

// ── What staff read in place of a body ───────────────────────────────────────────────────────────

/** The body of an email too large to bring in: filed from its sender and token alone. */
export const INBOUND_TOO_LARGE_BODY =
  'This email was too large to bring in. The mail provider keeps it for 30 days, so it can still be read there.';
/** The body of an email with attachments and no words. */
export const INBOUND_ATTACHMENTS_ONLY_BODY = 'This email had no text, only attachments.';

/**
 * A `Message-ID` as it may be stored: {@link cleanMessageId}'s form, and at most
 * {@link MAX_STORED_MESSAGE_ID_LENGTH} characters. `null` otherwise — such an id is not stored, so
 * nothing threads by it.
 */
export function storedMessageId(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const id = cleanMessageId(raw);
  return id !== null && id.length <= MAX_STORED_MESSAGE_ID_LENGTH ? id : null;
}

/**
 * How much text an HTML body's conversion may build before it stops reading
 * ({@link emailTextWithin}): five times what is kept. The kept body is the first
 * {@link MAX_INBOUND_BODY_LENGTH} characters of the converted text, and the conversion's text before
 * any word in them is that word's kept text plus what is later taken out of it — trailing spaces,
 * blank lines past the first, characters the cleaning step removes; quote marks are added after,
 * not counted. For a word that would have been kept to be lost, four characters of that would have
 * to be taken out for every one kept ahead of it, which no person's email does. It bounds what a
 * line-heavy email costs: a megabyte of quoted `<pre>` lines needs about 12 MB, building the input
 * included. The worst case is now one long run of text (about 24 MB at a megabyte, linear, as before
 * the limit), since a run is decoded whole before it is cut.
 */
export const INBOUND_HTML_TEXT_LIMIT = 5 * MAX_INBOUND_BODY_LENGTH;

/**
 * An email's body as text: its plain `text` when that holds anything but whitespace, else its `html`
 * turned to text ({@link emailTextWithin}, within {@link INBOUND_HTML_TEXT_LIMIT}; HTML itself is
 * never stored). Either takes the body's one cleaning step ({@link cleanBodyText}: line breaks read
 * as LF; controls, bidi controls, the BOM and lone surrogates removed; for HTML, after its
 * references are decoded). Trimmed, then cut to {@link MAX_INBOUND_BODY_LENGTH} from the end, so
 * the quoted tail goes before the new words ({@link cutEmailBody}). `cut` says whether anything may
 * have been lost: the cut, or a conversion that stopped before the email's end, even when what it
 * read then shrank under the cap. So it can be true when all that lay past the limit was line breaks
 * or trailing spaces; it is never false when words were lost. Never throws.
 */
export function inboundBody(parts: { text?: unknown; html?: unknown }): {
  body: string;
  cut: boolean;
} {
  const text = typeof parts?.text === 'string' ? cleanBodyText(parts.text).trim() : '';
  let raw = text;
  let stopped = false;
  if (text === '' && typeof parts?.html === 'string') {
    const converted = emailTextWithin(parts.html, INBOUND_HTML_TEXT_LIMIT);
    raw = converted.text.trim();
    stopped = converted.stopped;
  }
  const { body, cut } = cutEmailBody(raw, MAX_INBOUND_BODY_LENGTH);
  return { body: cut ? body.trimEnd() : body, cut: cut || stopped };
}

/**
 * **What an emailed ticket's own row keeps of its body**: the start of the new words (the part above
 * any quoted history, {@link splitQuoted}), or the whole text when it has no new words, trimmed and
 * cut to the app form's cap ({@link MAX_SUPPORT_BODY_LENGTH}) without splitting a surrogate pair.
 */
export function openingExcerpt(body: string): string {
  if (typeof body !== 'string') return '';
  const { fresh } = splitQuoted(body);
  const lead = fresh.trim() !== '' ? fresh : body;
  return cutUnits(lead.trim(), MAX_SUPPORT_BODY_LENGTH).trimEnd();
}

/**
 * A ticket's chain of message ids after more arrive: the existing chain then the new ids, each once
 * at its newest mention ({@link newestOnce}, the rule `parseReferences` follows too), only ids
 * {@link storedMessageId} keeps, the newest {@link MAX_EMAIL_REFERENCES} — what a reply's
 * `References` is built from.
 */
export function mergeReferences(
  existing: readonly string[] | undefined,
  added: readonly (string | null | undefined)[],
): string[] {
  const all = [
    ...(Array.isArray(existing) ? existing : []),
    ...(Array.isArray(added) ? added : []),
  ];
  const ids = all.map(storedMessageId).filter((id): id is string => id !== null);
  return newestOnce(ids).slice(-MAX_EMAIL_REFERENCES);
}
