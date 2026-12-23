/**
 * **Who sent it: a person, or a machine** (B06, plan §6.1; D432). Gli never answers an email by
 * itself, and a bounce or an out-of-office never opens a ticket; with a ticket's token, a bounce joins
 * the thread (and reopens it) and an auto-reply joins folded. List mail is a class of its own because
 * the marker says how an email was sent, not who wrote it: a skater's answer can carry an unsubscribe
 * header their mail service added, so staff see all of it. Every marker below is enough on its own,
 * whatever else the headers hold.
 */

import { emailKeyOf, parseEmailAddress } from './address';

export type InboundClass = 'person' | 'bounce' | 'autoReply' | 'bulk' | 'bulkAuto';

/** Local parts a delivery failure is sent from. */
const BOUNCE_SENDERS = ['mailer-daemon', 'postmaster', 'bounce', 'bounces'] as const;

/** Local parts that announce nobody reads replies. */
const NO_REPLY_SENDERS = ['no-reply', 'noreply', 'donotreply', 'do-not-reply'] as const;

/** What may follow an automated name in a tagged or VERP local part (`bounces+abc=example.com`). */
const NAME_ENDS = new Set(['+', '-', '=', '.']);

/**
 * Whether `local` is one of `names` exactly, or one of them followed by `+`, `-`, `=` or `.` — so
 * `bounces+abc=example.com` and `bounce-123` are a machine's, and `bouncehouse` and `bouncer.sam`
 * are people's.
 */
function isAutomatedName(local: string, names: readonly string[]): boolean {
  return names.some(
    (name) =>
      local === name || (local.startsWith(name) && NAME_ENDS.has(local.charAt(name.length))),
  );
}

/** `precedence` values a list or bulk sender sets. */
const BULK_PRECEDENCE = new Set(['bulk', 'junk', 'list']);

/** Headers whose presence alone marks a list. */
const LIST_HEADERS = new Set(['list-id', 'list-unsubscribe']);

/** Headers whose presence alone marks an automatic reply. */
const AUTO_REPLY_HEADERS = new Set(['x-auto-response-suppress', 'x-autoreply', 'x-autorespond']);

/** Of those, the ones only an answer to an email carries: an out-of-office, never a newsletter. */
const ANSWERED_HEADERS = new Set(['x-autoreply', 'x-autorespond']);

/** A header value's first token, before any `;` parameter, trimmed and lowercased. */
function firstToken(value: string): string {
  const semi = value.indexOf(';');
  return (semi < 0 ? value : value.slice(0, semi)).trim().toLowerCase();
}

/** The sender's local part, lowercased — the whole value when it has no `@` (`MAILER-DAEMON`). */
function senderLocal(from: string): string {
  const email = parseEmailAddress(from)?.email ?? emailKeyOf(from);
  const at = email.lastIndexOf('@');
  return at < 0 ? email : email.slice(0, at);
}

/**
 * A received email's class, from its headers (names matched however they are cased and padded,
 * values trimmed; a repeated header's every value is read) and its `From`:
 *
 * - `bounce`: a `content-type` of `multipart/report`, an empty `return-path` (`<>` or nothing), or a
 *   sender whose local part is `mailer-daemon`, `postmaster`, `bounce` or `bounces`;
 * - `bulk`: a `precedence` of `bulk`, `junk` or `list`, or a `list-id` or `list-unsubscribe` header;
 * - `bulkAuto`: mail with a list's own header that a machine sent (a newsletter from `no-reply@`): a
 *   marker of an automatic reply too, though none that says it answers an email. An out-of-office
 *   marked bulk (`precedence` alone, or an `auto-submitted` of `auto-replied`, `x-autoreply` or
 *   `x-autorespond` beside a list's header) is an `autoReply`, so it opens no ticket;
 * - `autoReply`: `auto-submitted` present and not `no`, `x-auto-response-suppress`, `x-autoreply` or
 *   `x-autorespond` present, or a sender whose local part is `no-reply`, `noreply`, `donotreply` or
 *   `do-not-reply`;
 * - `person` otherwise.
 *
 * A sender's local part counts when it is one of those names exactly, or the name followed by `+`,
 * `-`, `=` or `.` (a tag or a VERP address, `bounces+abc=example.com@`); a person whose address
 * merely starts with one (`bouncehouse@`, `bouncer.sam@`) is a person. A bounce wins over the rest.
 * Never throws, whatever it is handed.
 */
export function inboundClass(
  headers: Readonly<Record<string, string | undefined>>,
  from: string,
): InboundClass {
  let bounce = false;
  let bulk = false;
  let list = false;
  let autoReply = false;
  let answered = false;

  const local = senderLocal(from);
  if (isAutomatedName(local, BOUNCE_SENDERS)) bounce = true;
  if (isAutomatedName(local, NO_REPLY_SENDERS)) autoReply = true;

  const entries = headers !== null && typeof headers === 'object' ? Object.entries(headers) : [];
  for (const [rawName, rawValue] of entries) {
    const name = rawName.trim().toLowerCase();
    const values: unknown[] = Array.isArray(rawValue) ? rawValue : [rawValue];
    for (const v of values) {
      if (typeof v !== 'string') continue;
      const value = v.trim();
      if (name === 'content-type' && firstToken(value) === 'multipart/report') bounce = true;
      else if (name === 'return-path' && (value === '' || value.replace(/\s/g, '') === '<>')) {
        bounce = true;
      } else if (name === 'precedence' && BULK_PRECEDENCE.has(firstToken(value))) bulk = true;
      else if (LIST_HEADERS.has(name)) {
        bulk = true;
        list = true;
      } else if (name === 'auto-submitted' && firstToken(value) !== 'no') {
        autoReply = true;
        if (firstToken(value) === 'auto-replied') answered = true;
      } else if (AUTO_REPLY_HEADERS.has(name)) {
        autoReply = true;
        if (ANSWERED_HEADERS.has(name)) answered = true;
      }
    }
  }

  if (bounce) return 'bounce';
  if (autoReply) return list && !answered ? 'bulkAuto' : 'autoReply';
  if (bulk) return 'bulk';
  return 'person';
}
