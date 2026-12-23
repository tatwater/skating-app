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
/**
 * Emailed tickets everyone together may open in a day, counted exactly from the tickets opened (at
 * filing, and at accept from the same count); past it, staff are told once that day.
 */
export const INBOUND_TICKETS_PER_DAY = 150;
/**
 * Of those, the tickets list mail may open in a day (D432's amendment): past it, list mail with no
 * ticket is dropped (`bulk`), so a run of newsletters can never use up the room people's emails need.
 */
export const INBOUND_LIST_TICKETS_PER_DAY = 30;
/**
 * **Accept's own bound on work**: the emails everyone together may have accepted for fetching in a
 * day, whatever became of them (pending, filed or dropped after the fetch), four times the day's
 * tickets. This is the bound that stops a burst of mail from causing unbounded fetches: the ticket
 * caps count only tickets actually opened, and much of a burst never opens one (automated, empty,
 * answers). It holds for every email, one a ticket's own token joins too: an answer is no new
 * ticket, so it is never held to {@link INBOUND_TICKETS_PER_DAY}, but its fetch is work all the same.
 * One token is also held, at accept, to {@link INBOUND_PER_TICKET_DAY} rows a day, pending ones
 * included.
 */
export const INBOUND_ACCEPTED_PER_DAY = 4 * INBOUND_TICKETS_PER_DAY;

// ── The fetch and its watch (plan §3.3, §3.4) ────────────────────────────────────────────────────

/** The largest answer the body's fetch reads: past it, the email is filed from its metadata. */
export const INBOUND_FETCH_MAX_BYTES = 1024 * 1024;
/**
 * How many ordinary tries an email's body gets before it is dropped (`fetchFailed`). A try the
 * provider answered "too many requests" is not one of them, until {@link INBOUND_RATE_LIMIT_DEADLINE_MS}.
 */
export const INBOUND_FETCH_ATTEMPTS = 3;
/** How far apart those tries are: the reply send's own five minutes, plus each email's jitter. */
export const INBOUND_RETRY_MS = 5 * MINUTE_MS;
/**
 * The most each email's own jitter adds to a wait (`inboundJitterMs`): emails that arrived and failed
 * together are tried again spread over this much, not in the same second.
 */
export const INBOUND_RETRY_JITTER_MS = MINUTE_MS;
/**
 * **How long a rate-limited fetch keeps being put off without spending a try**, measured from when
 * the email arrived: six hours. The provider's limit is account-wide — a few requests a second (its
 * limits page read 10 on 2026-12-13), dev and production together, shared by every send, support's
 * fetches and the group archive's (`groupMail`) — so a busy sending window can answer every fetch
 * "too many requests" for a while; the provider keeps the email {@link INBOUND_LEDGER_KEEP_MS}, so
 * waiting costs nothing. Past it, a rate-limited answer is an ordinary failed try, and the watch
 * gives up as it does for any. It is also how long an email waits behind its sender's older mail
 * (plan §5.2), on the same clock: held to its deadline behind an email in a long run of rate limits,
 * it has only its three ordinary tries left.
 */
export const INBOUND_RATE_LIMIT_DEADLINE_MS = 6 * INBOUND_HOUR_MS;
/**
 * The most times one email's fetch is put off for the rate limit, whatever the clock says: a second
 * bound, so nothing can loop forever. At the backoff below the deadline comes first (24 waits are
 * more than ten hours).
 */
export const INBOUND_RATE_LIMIT_RESCHEDULES = 24;
/** The first wait after a rate-limited fetch, doubled each time it happens again… */
export const INBOUND_RATE_LIMIT_FLOOR_MS = MINUTE_MS;
/** …up to this; a longer `Retry-After` is cut to it too. */
export const INBOUND_RATE_LIMIT_MAX_WAIT_MS = 30 * MINUTE_MS;
/**
 * **An email's first wait behind its sender's older mail** (plan §5.2): about thirty seconds, since
 * the older email is most often just being fetched, which takes about a second. Every later hold of
 * the same email waits the usual {@link INBOUND_RETRY_MS}. See {@link holdWaitMs}.
 */
export const INBOUND_FIRST_HOLD_MS = 30_000;
/**
 * **The longest a ledger row can stay `pending` while its jobs run**, from its arrival — 6 h 49 min,
 * derived, not chosen: the rate-limit deadline; then the longest put-off made just before it (the
 * backoff's ceiling, {@link INBOUND_RATE_LIMIT_MAX_WAIT_MS}, and a jitter); then a watch for every
 * ordinary try (five minutes and a jitter each), the last of which gives the email up. Nothing puts a
 * fetch off past the deadline: a rate-limited answer is an ordinary failed try from then on, and a
 * hold is never made then nor scheduled past it. So a row still `pending` later than this, on the
 * scheduler's clock, has lost its jobs: it is stuck, and nothing settles it but the 30-day purge (or
 * its sender's account being deleted, which erases its sender's rows). The sender-order wait
 * (`lib/supportInbound.olderPending`) never waits on one. The group archive's fetches share the
 * provider's limit and this rule (`groupMail`'s `GROUP_MAIL_PENDING_MAX_MS` is derived from the same
 * parts), so a change to any part here moves both.
 */
export const INBOUND_PENDING_MAX_MS =
  INBOUND_RATE_LIMIT_DEADLINE_MS +
  INBOUND_RATE_LIMIT_MAX_WAIT_MS +
  INBOUND_RETRY_JITTER_MS +
  INBOUND_FETCH_ATTEMPTS * (INBOUND_RETRY_MS + INBOUND_RETRY_JITTER_MS);
/** How long the ledger keeps a row: the 30 days the mail provider keeps the email itself. */
export const INBOUND_LEDGER_KEEP_MS = 30 * INBOUND_DAY_MS;
/** {@link INBOUND_LEDGER_KEEP_MS} in days, for the words that promise it (staff mail, Retention). */
export const INBOUND_LEDGER_KEEP_DAYS = INBOUND_LEDGER_KEEP_MS / INBOUND_DAY_MS;

/**
 * **The wait before a rate-limited fetch is tried again** (pure): the provider's `Retry-After` when
 * it gave one, but never less than the floor doubled once per earlier wait, and never more than
 * {@link INBOUND_RATE_LIMIT_MAX_WAIT_MS}. `deferrals` is how many waits came before this one.
 */
export function rateLimitWaitMs(deferrals: number, retryAfterMs: number | null): number {
  const n = Number.isFinite(deferrals) && deferrals > 0 ? Math.floor(deferrals) : 0;
  // 2^n past 2^5 is past the ceiling anyway; capping the exponent keeps the number finite.
  const backoff = INBOUND_RATE_LIMIT_FLOOR_MS * 2 ** Math.min(n, 20);
  const asked =
    typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
      ? retryAfterMs
      : 0;
  return Math.min(Math.max(backoff, asked), INBOUND_RATE_LIMIT_MAX_WAIT_MS);
}

/**
 * **Whether a rate-limited fetch is put off, and for how long** (pure): `null` when it can't be —
 * past {@link INBOUND_RATE_LIMIT_DEADLINE_MS} from the email's arrival, or after
 * {@link INBOUND_RATE_LIMIT_RESCHEDULES} put-offs, a rate-limited answer is an ordinary failed try —
 * else the wait: {@link rateLimitWaitMs} plus the email's own jitter for this put-off. One rule for
 * every inbox that fetches received mail (support's ledger and the group archive, B08-3a).
 */
export function rateLimitDeferral(args: {
  emailId: string;
  receivedAt: number;
  deferrals: number;
  retryAfterMs: number | null;
  now: number;
}): number | null {
  if (
    args.now >= args.receivedAt + INBOUND_RATE_LIMIT_DEADLINE_MS ||
    args.deferrals >= INBOUND_RATE_LIMIT_RESCHEDULES
  ) {
    return null;
  }
  return (
    rateLimitWaitMs(args.deferrals, args.retryAfterMs) +
    inboundJitterMs(args.emailId, `defer:${args.deferrals}`)
  );
}

/**
 * **One email's jitter for one wait** (pure, deterministic): a whole number of milliseconds in
 * `[0, INBOUND_RETRY_JITTER_MS)` from the email's id and which wait it is (`salt`), by FNV-1a. A
 * mutation must give the same answer when it is retried, so this is derived from the row rather than
 * drawn at random; two emails that failed together still get different waits.
 */
export function inboundJitterMs(emailId: string, salt: string): number {
  let h = 0x811c9dc5;
  const s = `${typeof emailId === 'string' ? emailId : ''}\u0000${salt}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % INBOUND_RETRY_JITTER_MS;
}

/**
 * **How long an email held behind its sender's older mail waits before it is looked at again**
 * (pure): the first hold ({@link INBOUND_FIRST_HOLD_MS}, `holds` 0) about thirty seconds plus a
 * quarter of the email's usual jitter; every later one the usual watch, five minutes plus the jitter.
 * `holds` is how many holds came before this one; the caller cuts the wait to the email's deadline.
 */
export function holdWaitMs(emailId: string, holds: number): number {
  const n = Number.isFinite(holds) && holds > 0 ? Math.floor(holds) : 0;
  const jitter = inboundJitterMs(emailId, `hold:${n}`);
  return n === 0 ? INBOUND_FIRST_HOLD_MS + Math.floor(jitter / 4) : INBOUND_RETRY_MS + jitter;
}

// ── What staff read in place of a body ───────────────────────────────────────────────────────────

/** The body of an email too large to bring in: filed from its sender and token alone. */
export const INBOUND_TOO_LARGE_BODY = `This email was too large to bring in. The mail provider keeps it for ${INBOUND_LEDGER_KEEP_DAYS} days, so it can still be read there.`;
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
  const { text: raw, stopped } = emailBodyText(parts, INBOUND_HTML_TEXT_LIMIT);
  const { body, cut } = cutEmailBody(raw, MAX_INBOUND_BODY_LENGTH);
  return { body: cut ? body.trimEnd() : body, cut: cut || stopped };
}

/**
 * **An email's body as text, before any cap** (the reading {@link inboundBody} and the group archive
 * share): its plain `text` when that holds anything but whitespace, else its `html` turned to text
 * within `htmlLimit` UTF-16 units of built text ({@link emailTextWithin}; `stopped` when it stopped
 * there). Either takes the body's one cleaning step ({@link cleanBodyText}), and is trimmed. HTML
 * itself goes no further. Never throws.
 */
export function emailBodyText(
  parts: { text?: unknown; html?: unknown },
  htmlLimit: number,
): { text: string; stopped: boolean } {
  const text = typeof parts?.text === 'string' ? cleanBodyText(parts.text).trim() : '';
  if (text !== '' || typeof parts?.html !== 'string') return { text, stopped: false };
  const converted = emailTextWithin(parts.html, htmlLimit);
  return { text: converted.text.trim(), stopped: converted.stopped };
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
