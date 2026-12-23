/**
 * **Fetching a received email** (B06-2, plan §3.4; D437) — the one reader of the inbound key.
 *
 * The key is an **All Access** Resend key (Resend offers nothing narrower that can read received
 * mail), so it could also send, delete domains and make more keys; and dev and production share one
 * account, so it can fetch any email received on it. It is therefore fenced: this module is the only
 * file that names it (`packages/guards`' `inboundKeyReader.test.ts`), it reads it in one place as a
 * plain member read, and it exposes three things — {@link fetchReceivedEmail}: `GET` one received
 * email by a validated id; {@link fetchHeaderShapes}: the same `GET`, answering only how that email's
 * headers are shaped; and {@link fetchImageAttachment}: one attachment of it, by validated ids. No
 * function here sends, lists, or takes a URL or a path.
 *
 * **Nothing leaves with the key.** An error is a class (`unconfigured`, `badId`, `notFound`,
 * `rateLimited`, `http`, `network`, `malformed`, `tooLarge`, and an attachment's `badUrl`) with at
 * most a status and a wait — never the key, a header's value, a URL or a byte of the response. The
 * caller logs classes only.
 *
 * **What Resend's docs say the answer holds** (read 2026-12-14,
 * https://resend.com/docs/api-reference/emails/retrieve-received-email): `from`, the **bare**
 * address (its example is `"onboarding@resend.dev"`; the webhook's page says "For received events,
 * this is the bare email address only" and that the display name "from the original `From:` header
 * is preserved in `headers.from`", https://resend.com/docs/webhooks/emails/received), `subject`,
 * `text` and `html` (each a string or `null`), `headers` (an object of lowercase names, its example
 * `"from": "Acme <onboarding@resend.dev>"`; the docs don't say whether a repeated header is a list or
 * whether an encoded name arrives decoded, so both are handled), `message_id`, an
 * `authentication` object whose `dmarc` is `pass`, `fail`, `gray`, `processing_failed` or `unknown`
 * (or the object `null`, for mail received before it existed), and `attachments` (`id`, `filename`,
 * `content_type`, `content_disposition`, `content_id`, `size`; `id` is what an image's fetch below
 * names). Everything is read as if any of it
 * could be missing or the wrong type, since the first real delivery is what proves the shape.
 *
 * **How `headers` really arrives** (public sources read 2026-12-22): lowercase names and string
 * values, always (https://github.com/resend/resend-openapi/pull/152), but a value its parser reads as
 * more than text arrives as that value's JSON. Resend says so of a header with several values
 * (`references`; the same PR and https://github.com/resend/resend-java/issues/164). Another project
 * that reads Resend's mail documents the same for the `List-*` headers, which come folded into one
 * named `list` (`{"unsubscribe":{"url":…,"mail":…},"id":{"id":…}}`), exactly as the open-source
 * `mailparser` folds them, so there is no `list-id` to find. {@link headersOf} undoes both, and
 * {@link fetchHeaderShapes} is how to look again.
 *
 * **And one image attachment of it** (B06-6, plan §3.5): {@link fetchImageAttachment} takes the same
 * validated email id and an attachment id from that email's own listing, and nothing else — never a
 * URL or a path. It asks the provider for that attachment with the key, which answers with a
 * short-lived `download_url` (read 2026-12-14,
 * https://resend.com/docs/api-reference/emails/retrieve-received-email-attachment and
 * https://resend.com/docs/dashboard/receiving/attachments: `GET
 * /emails/receiving/{email_id}/attachments/{id}` gives `id`, `filename`, `size`, `content_type`,
 * `content_disposition`, `content_id`, `download_url` and `expires_at`; the URL is good for an hour,
 * its host `cdn.resend.app` in every example). That URL is downloaded **without the key**, only when
 * it is `https` on exactly {@link DOWNLOAD_HOST}, never followed through a redirect, under a timeout
 * and a hard cap of {@link MAX_IMAGE_BYTES} streamed (a `Content-Length` past it refused before a byte
 * is read). The URL never leaves this module: not returned, not stored, not logged.
 */

import type { ReceivedAttachment } from '@skating/core';
import { INBOUND_FETCH_MAX_BYTES, isAttachmentId, MAX_IMAGE_BYTES } from '@skating/core';
import { isEmailId } from './resendWebhook';

/** The receiving API's base; the id is appended, encoded, after validation. */
const RECEIVING = 'https://api.resend.com/emails/receiving/';
/**
 * The one host an attachment's `download_url` may name (Resend's attachment CDN). Anything else —
 * another host, `http`, a port, credentials in the URL — is `badUrl`, and nothing is downloaded.
 */
const DOWNLOAD_HOST = 'cdn.resend.app';
/** How long one fetch may take before it is abandoned as a network failure. */
const FETCH_TIMEOUT_MS = 30_000;
/**
 * **A 429 is waited out here first, the way `lib/resend.ts` does it.** The provider's limit is
 * account-wide (a few a second — 10 when its limits page was read on 2026-12-13 — dev and
 * production together, and the group archive's fetches share it), so a busy sending window answers
 * a fetch "too many requests" as a matter of course. Up to {@link RATE_LIMIT_RETRIES} more tries,
 * each after the `Retry-After` the answer gave ({@link RETRY_AFTER_DEFAULT_MS} without one, or for
 * one of nothing), never more than {@link RETRY_AFTER_MAX_MS}: at most ten seconds of waiting and
 * three timed-out tries, far inside an action's time. Only then is `rateLimited` answered, and the ingest puts the
 * email off without spending one of its tries (`lib/supportInbound.deferFetch`).
 */
const RATE_LIMIT_RETRIES = 2;
const RETRY_AFTER_DEFAULT_MS = 1000;
const RETRY_AFTER_MAX_MS = 5000;
/** The most headers kept from an answer, and the longest value: a header block is never this big. */
const MAX_HEADERS = 400;
const MAX_HEADER_VALUE = 16_384;
/** The most attachments read from an answer; the ticket lists ten at most. */
const MAX_ATTACHMENTS_READ = 50;

/** A DMARC result as a ticket stores it: anything but exactly `pass` or `fail` is `unknown`. */
export type DmarcResult = 'pass' | 'fail' | 'unknown';

/** A received email, as much of it as the ingest uses. HTML is here to be turned to text, never kept. */
export type ReceivedEmail = {
  text: string | null;
  html: string | null;
  /** Lowercase names; a repeated header keeps every value, in order. */
  headers: Record<string, string | string[]>;
  subject: string | null;
  from: string | null;
  messageId: string | null;
  dmarc: DmarcResult;
  attachments: ReceivedAttachment[];
};

/** Why a fetch didn't bring an email in: classes only. */
export type ReceivedFetchError =
  | { error: 'unconfigured' }
  | { error: 'badId' }
  | { error: 'notFound' }
  | { error: 'rateLimited'; retryAfterMs: number | null }
  | { error: 'http'; status: number }
  | { error: 'network' }
  | { error: 'malformed' }
  | { error: 'tooLarge' };

export type ReceivedFetch =
  | ({ ok: true } & { email: ReceivedEmail })
  | ({ ok: false } & ReceivedFetchError);

/** A JSON object's field as a string, or `null`. */
function str(o: Record<string, unknown>, key: string): string | null {
  const v = o[key];
  return typeof v === 'string' ? v : null;
}

/** `authentication.dmarc`, exactly `pass` or `fail`, else `unknown` (`gray`, a failure, absent). */
export function dmarcOf(authentication: unknown): DmarcResult {
  if (authentication === null || typeof authentication !== 'object') return 'unknown';
  const dmarc = (authentication as Record<string, unknown>).dmarc;
  return dmarc === 'pass' || dmarc === 'fail' ? dmarc : 'unknown';
}

/**
 * A header's string values, each within {@link MAX_HEADER_VALUE}. A longer one is left out — except
 * `References`, which keeps its **tail**: its ids run oldest to newest, so the newest (the ones a
 * chain match reads) are last, and a long thread's header must not lose them all. A cut that splits
 * an id leaves a fragment no parser takes for one.
 */
function headerValues(key: string, value: unknown): string[] {
  const out: string[] = [];
  for (const v of Array.isArray(value) ? value : [value]) {
    if (typeof v !== 'string') continue;
    if (v.length <= MAX_HEADER_VALUE) out.push(v);
    else if (key === 'references') out.push(v.slice(-MAX_HEADER_VALUE));
  }
  return out;
}

/** The value a header's text is the JSON of, when it is an object's or a list's; else `undefined`. */
function jsonOf(text: string): unknown {
  if (!/^\s*[[{]/.test(text)) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * A header whose several values arrived as one JSON list of strings, as those values — `References`
 * as the one line of ids it was sent as. A subject is a person's own text, whatever it looks like.
 */
function unlisted(key: string, value: unknown): unknown {
  if (typeof value !== 'string' || key === 'subject') return value;
  const values = jsonOf(value);
  if (!Array.isArray(values) || values.length === 0) return value;
  if (!values.every((v) => typeof v === 'string')) return value;
  return key === 'references' ? values.join(' ') : values;
}

/** One folded `List-*` header as header text again: `Name <id>`, or its links in angle brackets. */
function listValue(entry: unknown): string {
  if (typeof entry === 'string') return entry;
  if (!isRecord(entry)) return '';
  const id = str(entry, 'id');
  const name = str(entry, 'name');
  if (id !== null) return name === null ? `<${id}>` : `${name} <${id}>`;
  const url = str(entry, 'url');
  const mail = str(entry, 'mail');
  const links = [url && `<${url}>`, mail && `<mailto:${mail}>`].filter(Boolean);
  return links.length > 0 ? links.join(', ') : (name ?? '');
}

/**
 * The `List-*` headers folded into one `list` (an object, or its JSON), each under its own name
 * again (`id` → `list-id`). Empty when the value isn't such a fold.
 */
function unfoldedLists(value: unknown): [name: string, value: string][] {
  const folded = typeof value === 'string' ? jsonOf(value) : value;
  if (!isRecord(folded)) return [];
  return Object.entries(folded)
    .map(([part, entry]): [string, string] => [part.trim().toLowerCase(), listValue(entry)])
    .filter(([part, text]) => part !== '' && text !== '')
    .map(([part, text]) => [`list-${part}`, text]);
}

/**
 * The headers object, names lowercased and trimmed, string values (or lists of them) only, bounded.
 * What the provider encoded is undone first ({@link unlisted}, {@link unfoldedLists}); a `List-*`
 * header that also came under its own name keeps that value.
 * Built on no prototype, so a header named `constructor` or `toString` finds no inherited member
 * where its earlier values should be, and every name a reader asks for is the email's own or absent.
 */
function headersOf(raw: unknown): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = Object.create(null);
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let n = 0;
  const lists: [string, string][] = [];
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (n >= MAX_HEADERS) break;
    const key = name.trim().toLowerCase();
    if (key === '' || key === '__proto__') continue;
    const unfolded = key === 'list' ? unfoldedLists(value) : [];
    if (unfolded.length > 0) {
      lists.push(...unfolded);
      continue;
    }
    const values = headerValues(key, unlisted(key, value));
    if (values.length === 0) continue;
    const prior = out[key];
    const all =
      prior === undefined ? values : [...(Array.isArray(prior) ? prior : [prior]), ...values];
    out[key] = all.length === 1 ? (all[0] as string) : all;
    n++;
  }
  for (const [key, value] of lists) {
    if (n >= MAX_HEADERS) break;
    const [kept] = headerValues(key, value);
    if (kept === undefined || out[key] !== undefined) continue;
    out[key] = kept;
    n++;
  }
  return out;
}

/** The attachment list, as `droppedAttachments` reads it. */
function attachmentsOf(raw: unknown): ReceivedAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: ReceivedAttachment[] = [];
  for (const item of raw.slice(0, MAX_ATTACHMENTS_READ)) {
    if (item === null || typeof item !== 'object') continue;
    const a = item as Record<string, unknown>;
    out.push({
      id: str(a, 'id'),
      filename: str(a, 'filename'),
      contentType: str(a, 'content_type'),
      size: typeof a.size === 'number' ? a.size : null,
      contentDisposition: str(a, 'content_disposition'),
    });
  }
  return out;
}

/** A parsed answer as a {@link ReceivedEmail}, or `null` when it is not a JSON object. */
export function parseReceivedEmail(json: unknown): ReceivedEmail | null {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  return {
    text: str(o, 'text'),
    html: str(o, 'html'),
    headers: headersOf(o.headers),
    subject: str(o, 'subject'),
    from: str(o, 'from'),
    messageId: str(o, 'message_id'),
    dmarc: dmarcOf(o.authentication),
    attachments: attachmentsOf(o.attachments),
  };
}

/** `Retry-After` in ms: whole seconds, or an HTTP date; `null` when absent or unreadable. */
function retryAfterMs(value: string | null, now: number): number | null {
  if (value === null) return null;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/**
 * The answer's body as text, never reading past {@link INBOUND_FETCH_MAX_BYTES}: a `Content-Length`
 * over it stops before reading, and a stream that runs past it is canceled. `null` past the cap.
 */
async function boundedText(response: Response): Promise<string | null> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > INBOUND_FETCH_MAX_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const body = response.body;
  if (body === null) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > INBOUND_FETCH_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** The inbound key, read here and nowhere else (the module's head). */
function inboundKey(): string | undefined {
  return process.env.RESEND_INBOUND_API_KEY;
}

/** How a fetch waits out a 429: a timer, unless a test hands it one that doesn't sleep. */
export type Sleep = (ms: number) => Promise<void>;
const sleepFor: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One try at the answer, inside its own timeout; never throws. */
async function tryFetch(
  url: string,
  key: string,
): Promise<{ ok: true; response: Response; done: () => void } | { ok: false }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      // Never followed: a redirect would carry the Authorization header wherever it pointed.
      redirect: 'error',
      signal: controller.signal,
    });
    return { ok: true, response, done: () => clearTimeout(timer) };
  } catch {
    clearTimeout(timer);
    return { ok: false };
  }
}

/**
 * **One `GET` to the provider's API with the key, a 429 waited out**: the answer when it is a 2xx,
 * else its class. Up to {@link RATE_LIMIT_RETRIES} more tries after a 429, each after its
 * `Retry-After` (bounded); a 404 is `notFound`, anything else `http`. The 2xx answer is read inside
 * its try's timeout by `read`, which never throws.
 */
async function getWithKey<T>(
  url: string,
  key: string,
  sleep: Sleep,
  read: (response: Response) => Promise<T>,
): Promise<T | ({ ok: false } & ReceivedFetchError)> {
  for (let attempt = 0; ; attempt++) {
    const tried = await tryFetch(url, key);
    if (!tried.ok) return { ok: false, error: 'network' };
    const { response, done } = tried;
    try {
      if (response.ok) return await read(response);
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 404) return { ok: false, error: 'notFound' };
      if (response.status !== 429) return { ok: false, error: 'http', status: response.status };
      const wait = retryAfterMs(response.headers.get('retry-after'), Date.now());
      if (attempt >= RATE_LIMIT_RETRIES) {
        return { ok: false, error: 'rateLimited', retryAfterMs: wait };
      }
      // The try's timer is cleared before the wait, so a long wait never reads as a timeout.
      done();
      await sleep(
        Math.min(wait !== null && wait > 0 ? wait : RETRY_AFTER_DEFAULT_MS, RETRY_AFTER_MAX_MS),
      );
    } finally {
      done();
    }
  }
}

/**
 * **One received email, by its provider id**: `GET /emails/receiving/{id}?html_format=cid` (inline
 * images stay `cid:` references, never base64 in the answer), with the inbound key. The id is
 * validated before it is put in the URL (it comes from a verified webhook, and is still checked).
 * A 429 is waited out and tried again a couple of times before `rateLimited` is answered
 * ({@link RATE_LIMIT_RETRIES}). Never throws: every failure is a {@link ReceivedFetchError} class.
 *
 * `key` defaults to the deployment's inbound key; a test passes a placeholder rather than set the
 * variable, so no other file names it. `opts.sleep` is how the 429's wait is spent (a timer).
 */
export async function fetchReceivedEmail(
  emailId: string,
  key: string | undefined = inboundKey(),
  opts: { sleep?: Sleep } = {},
): Promise<ReceivedFetch> {
  if (!key) return { ok: false, error: 'unconfigured' };
  if (!isEmailId(emailId)) return { ok: false, error: 'badId' };
  const answer = await getWithKey(receivedUrl(emailId), key, opts.sleep ?? sleepFor, readJson);
  if (!answer.ok) return answer;
  const email = parseReceivedEmail(answer.json);
  return email === null ? { ok: false, error: 'malformed' } : { ok: true, email };
}

/** Where one received email is read, by its validated id. */
const receivedUrl = (emailId: string) =>
  `${RECEIVING}${encodeURIComponent(emailId)}?html_format=cid`;

/** A 2xx answer, read to its cap and parsed as JSON (inside its try's timeout). */
async function readJson(
  response: Response,
): Promise<{ ok: true; json: unknown } | ({ ok: false } & ReceivedFetchError)> {
  let text: string | null;
  try {
    text = await boundedText(response);
  } catch {
    return { ok: false, error: 'network' };
  }
  if (text === null) return { ok: false, error: 'tooLarge' };
  try {
    return { ok: true, json: JSON.parse(text) };
  } catch {
    return { ok: false, error: 'malformed' };
  }
}

// ── How one email's headers are shaped ───────────────────────────────────────────────────────────

/** What a value is, by its type alone. */
type Kind = 'string' | 'array' | 'object' | 'other';

/** One header: its name, and the shape of its value. Never the value, nor a part of it. */
export type HeaderShape = {
  name: string;
  type: Kind;
  /** The value is text that is itself the JSON of a list or an object. */
  json?: 'array' | 'object';
  /** The keys of an object, sent as one or as its JSON. */
  keys?: string[];
  /** How many more keys it had that aren't shown (see {@link shapeOf}). */
  otherKeys?: number;
};

export type HeaderShapesFetch =
  | {
      ok: true;
      /** What `headers` itself was: an object is what every reader here expects. */
      container: Kind;
      headers: HeaderShape[];
      /** Whether {@link headersOf} finds a `List-Id` in it. */
      readsListId: boolean;
    }
  | ({ ok: false } & ReceivedFetchError);

const kindOf = (v: unknown): Kind => {
  if (typeof v === 'string') return 'string';
  if (Array.isArray(v)) return 'array';
  return isRecord(v) ? 'object' : 'other';
};

/**
 * Key names a mail parser gives the parts of a header, and the `List-*` headers' own endings: safe to
 * show wherever they are found, since no sender chose them.
 */
const PARSER_KEYS = new Set([
  ...['value', 'params', 'html', 'text', 'name', 'address', 'group', 'id', 'url', 'mail'],
  ...['unsubscribe', 'unsubscribe-post', 'subscribe', 'post', 'help', 'archive', 'owner'],
]);
/** The most keys shown of one object, and the most of one name. */
const MAX_KEYS_SHOWN = 50;
const MAX_NAME_SHOWN = 100;
const shown = (name: string) => name.slice(0, MAX_NAME_SHOWN);

/**
 * A header's shape. The keys of an object the provider sent are the provider's, and all are shown. A
 * header's text may be JSON because its **sender** wrote JSON there, and then its keys are part of
 * what they wrote: only {@link PARSER_KEYS} are shown, and the rest are counted.
 */
function shapeOf(name: string, value: unknown): HeaderShape {
  const type = kindOf(value);
  const decoded = typeof value === 'string' ? jsonOf(value) : undefined;
  const json = kindOf(decoded);
  const holder = type === 'object' ? value : decoded;
  const keys = isRecord(holder) ? Object.keys(holder) : null;
  const show = (keys ?? [])
    .filter((k) => type === 'object' || PARSER_KEYS.has(k))
    .slice(0, MAX_KEYS_SHOWN);
  const more = (keys?.length ?? 0) - show.length;
  return {
    name: shown(name),
    type,
    ...(json === 'array' || json === 'object' ? { json } : {}),
    ...(keys !== null ? { keys: show.map(shown).sort() } : {}),
    ...(more > 0 ? { otherKeys: more } : {}),
  };
}

/**
 * **How one received email's headers are shaped**, by its provider id: the same `GET` as
 * {@link fetchReceivedEmail}, answering each header's name and the type of its value, never a value.
 * For finding out why a header isn't where the docs would have it; run by hand
 * (`groupMail.headerShapes`).
 */
export async function fetchHeaderShapes(
  emailId: string,
  key: string | undefined = inboundKey(),
  opts: { sleep?: Sleep } = {},
): Promise<HeaderShapesFetch> {
  if (!key) return { ok: false, error: 'unconfigured' };
  if (!isEmailId(emailId)) return { ok: false, error: 'badId' };
  const answer = await getWithKey(receivedUrl(emailId), key, opts.sleep ?? sleepFor, readJson);
  if (!answer.ok) return answer;
  if (!isRecord(answer.json)) return { ok: false, error: 'malformed' };
  const { headers } = answer.json;
  return {
    ok: true,
    container: kindOf(headers),
    headers: (isRecord(headers) ? Object.entries(headers) : [])
      .slice(0, MAX_HEADERS)
      .map(([name, value]) => shapeOf(name, value))
      .sort((a, b) => (a.name < b.name ? -1 : 1)),
    readsListId: headersOf(headers)['list-id'] !== undefined,
  };
}

// ── One image attachment ─────────────────────────────────────────────────────────────────────────

/** Why an attachment's bytes didn't come: the email's classes, and a download URL we won't fetch. */
export type AttachmentFetchError = ReceivedFetchError | { error: 'badUrl' };

export type AttachmentFetch =
  | { ok: true; bytes: Uint8Array<ArrayBuffer> }
  | ({ ok: false } & AttachmentFetchError);

/**
 * An answer's `download_url` as a URL we will fetch: `https`, exactly {@link DOWNLOAD_HOST}, no port,
 * no credentials. `null` otherwise — the attachment is then `badUrl`, and nothing is downloaded.
 */
function downloadUrlOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const plain = url.username === '' && url.password === '' && url.port === '';
  return url.protocol === 'https:' && url.hostname === DOWNLOAD_HOST && plain ? url.href : null;
}

/** The attachment's own answer: its download URL when it is the one asked for and within the cap. */
async function readAttachmentAnswer(
  response: Response,
  attachmentId: string,
): Promise<{ ok: true; url: string } | ({ ok: false } & AttachmentFetchError)> {
  let text: string | null;
  try {
    text = await boundedText(response);
  } catch {
    return { ok: false, error: 'network' };
  }
  if (text === null) return { ok: false, error: 'malformed' };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: 'malformed' };
  }
  if (json === null || typeof json !== 'object' || Array.isArray(json)) {
    return { ok: false, error: 'malformed' };
  }
  const o = json as Record<string, unknown>;
  // The answer must be about the attachment asked for, under this email's own listing.
  if (o.id !== attachmentId) return { ok: false, error: 'malformed' };
  if (typeof o.size === 'number' && o.size > MAX_IMAGE_BYTES)
    return { ok: false, error: 'tooLarge' };
  const url = downloadUrlOf(o.download_url);
  return url === null ? { ok: false, error: 'badUrl' } : { ok: true, url };
}

/**
 * A download's bytes, never more than {@link MAX_IMAGE_BYTES}: a `Content-Length` past it is refused
 * before reading, and a stream that runs past it is canceled (`null`). One buffer, sized by the
 * declared length when there is one and grown by doubling when not — so at most the image and one
 * copy of it are held while it arrives.
 */
async function boundedBytes(response: Response): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = Number(response.headers.get('content-length'));
  const known = response.headers.has('content-length') && Number.isSafeInteger(declared);
  if (known && declared > MAX_IMAGE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const body = response.body;
  if (body === null) return new Uint8Array(0);
  const reader = body.getReader();
  let buffer = new Uint8Array(known && declared > 0 ? declared : 1024 * 1024);
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > MAX_IMAGE_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    if (total + value.byteLength > buffer.length) {
      const grown = new Uint8Array(
        Math.min(MAX_IMAGE_BYTES, Math.max(buffer.length * 2, total + value.byteLength)),
      );
      grown.set(buffer.subarray(0, total));
      buffer = grown;
    }
    buffer.set(value, total);
    total += value.byteLength;
  }
  return total === buffer.length ? buffer : buffer.slice(0, total);
}

/**
 * The download itself: a plain `GET` of a URL {@link downloadUrlOf} passed, **with no key** — no
 * `Authorization`, no cookie, nothing of ours — never redirected, inside its own timeout.
 */
async function download(url: string): Promise<AttachmentFetch> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return response.status === 404
        ? { ok: false, error: 'notFound' }
        : { ok: false, error: 'http', status: response.status };
    }
    const bytes = await boundedBytes(response);
    return bytes === null ? { ok: false, error: 'tooLarge' } : { ok: true, bytes };
  } catch {
    return { ok: false, error: 'network' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * **One image attachment of a received email, by its ids** (B06-6): its bytes, at most
 * {@link MAX_IMAGE_BYTES}, or a class. The ids are validated before either is put in a URL; the
 * attachment is asked for with the key (`GET /emails/receiving/{email_id}/attachments/{id}`, a 429
 * waited out as {@link fetchReceivedEmail} does), its answer must name the same id, and its
 * `download_url` is then fetched without the key, only on {@link DOWNLOAD_HOST} over `https`. The
 * caller never sees the URL. Never throws.
 *
 * `key` and `opts.sleep` as {@link fetchReceivedEmail}'s.
 */
export async function fetchImageAttachment(
  emailId: string,
  attachmentId: string,
  key: string | undefined = inboundKey(),
  opts: { sleep?: Sleep } = {},
): Promise<AttachmentFetch> {
  if (!key) return { ok: false, error: 'unconfigured' };
  if (!isEmailId(emailId) || !isAttachmentId(attachmentId)) return { ok: false, error: 'badId' };
  const url = `${RECEIVING}${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(attachmentId)}`;
  const answer = await getWithKey(url, key, opts.sleep ?? sleepFor, (response) =>
    readAttachmentAnswer(response, attachmentId),
  );
  if (!answer.ok) return answer;
  return download(answer.url);
}
