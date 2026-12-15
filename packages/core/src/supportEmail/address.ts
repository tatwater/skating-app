/**
 * **Email addresses** (B06, plan §4). A `From` header is whatever the sender typed, so this reads one
 * address out of a header-style value and refuses anything it is unsure of: it is not an RFC 5322
 * parser, and when in doubt the answer is `null`. Addresses compare in one normal form,
 * {@link emailKeyOf}: accounts are matched regardless of case (D430).
 */

import { MAX_EMAIL_ADDRESS_LENGTH, MAX_EMAIL_NAME_LENGTH } from '../textCaps';
import { decodeEncodedWords } from './encodedWords';
import { cleanHeaderText } from './headers';

/** An address, trimmed and lowercased — the one form addresses are compared in, everywhere. */
export function emailKeyOf(email: string): string {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

/**
 * What can never sit in a plausible address: whitespace, control and format characters, lone
 * surrogates, and RFC 5322's specials other than `@` and `.` (a quoted local part, a comment, a
 * group, an IP literal — all refused rather than parsed).
 */
const NOT_IN_ADDRESS = /[\s\p{Cc}\p{Cf}\p{Cs}<>()[\]\\,;:"]/u;

/** `s` as an address in {@link emailKeyOf} form, or `null` when it is not one plausible address. */
function addressOf(s: string): string | null {
  const email = emailKeyOf(s);
  if (email.length > MAX_EMAIL_ADDRESS_LENGTH || NOT_IN_ADDRESS.test(email)) return null;
  const at = email.indexOf('@');
  if (at <= 0 || at === email.length - 1 || email.indexOf('@', at + 1) >= 0) return null;
  return email;
}

/** The index of the first `<` outside a quoted string, or -1. A backslash escapes inside quotes. */
function unquotedOpenAngle(raw: string): number {
  let quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '<') return i;
  }
  return -1;
}

/** A display name with its surrounding quotes dropped and their escapes undone. */
function unquote(name: string): string {
  const t = name.trim();
  if (t.length >= 2 && t[0] === '"' && t[t.length - 1] === '"') {
    return t.slice(1, -1).replace(/\\(.)/gsu, '$1');
  }
  if (t.length >= 2 && t[0] === "'" && t[t.length - 1] === "'") return t.slice(1, -1);
  return t;
}

/**
 * An at sign in any of its spellings: a display name holding one could pass for an address
 * (`support@skate.report <evil@x.test>`), so it is no name at all.
 */
const AT_SIGN = /[@\uFE6B\uFF20]/u;

/**
 * An angle bracket in any of its spellings, dropped from a name: shown beside the address, a name
 * of `<admin>` or `Sam <support>` would read as an address of its own.
 */
const ANGLES = /[<>\uFE64\uFE65\uFF1C\uFF1E]/gu;

/**
 * One address out of a header-style value — `Sam Lee <Sam@Example.com>`, `"Lee, Sam"
 * <sam@example.com>`, or a bare `sam@example.com` — as the address in {@link emailKeyOf} form and the
 * display name (quotes dropped, RFC 2047 encoded words decoded, then angle brackets and control
 * characters removed, whitespace collapsed, cut to {@link MAX_EMAIL_NAME_LENGTH}; `null` when
 * nothing is left — a name that was only brackets is no name — or when an
 * encoded word can't be read — `decodeEncodedWords`). **A name is never an address:** one
 * holding an `@` (or its small or fullwidth forms) is `null`, and the address, which is always shown,
 * speaks for the sender.
 *
 * `null` when there is no single plausible address: no `@`, more than one, an empty local part or
 * domain, whitespace, a control character, an angle bracket or another special inside it, longer
 * than {@link MAX_EMAIL_ADDRESS_LENGTH}, anything but whitespace after the closing `>`, or a list of
 * several. Never throws.
 */
export function parseEmailAddress(raw: string): { email: string; name: string | null } | null {
  if (typeof raw !== 'string') return null;
  const open = unquotedOpenAngle(raw);
  if (open < 0) {
    const email = addressOf(raw);
    return email === null ? null : { email, name: null };
  }
  const close = raw.indexOf('>', open + 1);
  if (close < 0 || raw.slice(close + 1).trim() !== '') return null;
  const email = addressOf(raw.slice(open + 1, close));
  if (email === null) return null;
  // Decoded first, then cleaned and judged: an `@` or a control hidden in an encoded word is seen.
  const decoded = decodeEncodedWords(unquote(raw.slice(0, open)));
  if (decoded === null) return { email, name: null };
  const name = cleanHeaderText(decoded.replace(ANGLES, ''), MAX_EMAIL_NAME_LENGTH);
  return { email, name: name === '' || AT_SIGN.test(name) ? null : name };
}

/** The local part and domain of `email` in {@link emailKeyOf} form, split at its last `@`. */
function partsOf(email: string): { local: string; domain: string } | null {
  const key = emailKeyOf(email);
  const at = key.lastIndexOf('@');
  if (at <= 0 || at === key.length - 1) return null;
  return { local: key.slice(0, at), domain: key.slice(at + 1) };
}

/**
 * The domain of a bare address `email`, lowercased: what follows its last `@`. `null` when either
 * side is empty. A header-style value (`Gli <support@skate.report>`) is read by
 * {@link parseEmailAddress} first, as {@link isOwnDomain} does.
 */
export function emailDomainOf(email: string): string | null {
  return partsOf(email)?.domain ?? null;
}

/** The local part of `email`, lowercased: what precedes its last `@`. `null` when either side is empty. */
export function emailLocalOf(email: string): string | null {
  return partsOf(email)?.local ?? null;
}

/** A domain without the trailing dot of its fully qualified spelling (`skate.report.`). */
function bareDomain(domain: string): string {
  return domain.endsWith('.') ? domain.slice(0, -1) : domain;
}

/** The domain of a header-style value, read by {@link parseEmailAddress}; `null` if it is no address. */
function parsedDomain(value: string): string | null {
  const parsed = parseEmailAddress(value);
  return parsed === null ? null : emailDomainOf(parsed.email);
}

/**
 * Whether `email` is at the support address's domain or any subdomain of it — mail from our own
 * senders (`skate.report`, `update.skate.report`) never becomes a ticket (plan §6.1). Both are read
 * by {@link parseEmailAddress}, the parser routing reads the support address with (`inboundRoute`),
 * so a display-form value (`Gli <support@skate.report>`) answers as its bare address does, and one
 * that is no address is never ours.
 */
export function isOwnDomain(email: string, supportAddress: string): boolean {
  const theirs = parsedDomain(email);
  const ours = parsedDomain(supportAddress);
  if (theirs === null || ours === null) return false;
  const d = bareDomain(theirs);
  const own = bareDomain(ours);
  return own !== '' && (d === own || d.endsWith(`.${own}`));
}
