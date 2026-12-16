/**
 * **The reply token, and which mail is ours** (B06, plan §3.2 and §5; D431). Resend receives for
 * every address at the domain, and dev and production share the account, so a deployment acts on
 * its own support address **exactly**, or on that address carrying its token tag, and on nothing
 * else: production (`support@skate.report`) on itself and `support+t-<token>@…`; dev
 * (`support+dev@skate.report`) on itself and `support+dev-t-<token>@…`.
 *
 * One rule keeps two deployments apart: no `+`- or `-`-separated piece of a support address's tag
 * may be `t` (`support+t@…`, `support+t-x@…`, `support+dev-t@…`), since such an address would sit
 * inside another deployment's token grammar. {@link inboundRoute} ignores everything for a support
 * address that breaks it, so the misconfiguration reads as itself.
 */

import { THREAD_TOKEN_LENGTH } from '../textCaps';
import { parseEmailAddress } from './address';

/** RFC 4648's base-32 alphabet, lowercased (addresses compare lowercased). */
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/** The byte count a token encodes: 16 bytes is 128 bits, 26 characters of 5 bits with 2 to spare. */
const TOKEN_BYTES = 16;

/**
 * A reply token from 16 random bytes: 26 lowercase base-32 characters, unpadded. The caller brings
 * the randomness (`crypto.getRandomValues`), so this stays pure. Throws on any other byte count —
 * a programmer's error, the one throw in this module.
 */
export function mintThreadToken(bytes: Uint8Array): string {
  if (bytes?.length !== TOKEN_BYTES) {
    throw new Error(`A thread token is minted from exactly ${TOKEN_BYTES} bytes.`);
  }
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < TOKEN_BYTES; i++) {
    buffer = (buffer << 8) | ((bytes[i] as number) & 0xff);
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(buffer >> bits) & 31];
    }
    buffer &= (1 << bits) - 1;
  }
  return out + ALPHABET[(buffer << (5 - bits)) & 31];
}

/** The last character's value has its low 2 bits spare, so a canonical token's are zero. */
const CANONICAL_LAST = /[aeimquy4]$/;

/**
 * Whether `s` is a token {@link mintThreadToken} could have made: exactly
 * {@link THREAD_TOKEN_LENGTH} characters of the lowercase alphabet, the spare bits of the last one
 * zero — so a token and its 16 bytes are one-to-one, and a lookup by token is exact.
 */
export function isThreadToken(s: string): boolean {
  if (typeof s !== 'string' || s.length !== THREAD_TOKEN_LENGTH) return false;
  for (const c of s) if (!ALPHABET.includes(c)) return false;
  return CANONICAL_LAST.test(s);
}

/** A support address's local part, domain and the prefix its reply addresses' local parts carry. */
type Own = { local: string; domain: string; prefix: string };

/** Whether a support address's tag sits clear of every token grammar (see the module's head). */
function tagIsClear(local: string): boolean {
  const plus = local.indexOf('+');
  return (
    plus < 0 ||
    !local
      .slice(plus + 1)
      .split(/[+-]/)
      .includes('t')
  );
}

/**
 * `supportAddress` taken apart: bare (`support`) tags its tokens `support+t-`; tagged (`support+dev`)
 * rides the same tag, `support+dev-t-`.
 */
function ownOf(supportAddress: string): Own | null {
  const parsed = parseEmailAddress(supportAddress);
  if (parsed === null) return null;
  const at = parsed.email.indexOf('@');
  const local = parsed.email.slice(0, at);
  const domain = parsed.email.slice(at + 1);
  return { local, domain, prefix: `${local}${local.includes('+') ? '-' : '+'}t-` };
}

/**
 * The per-ticket reply address: `support+t-<token>@skate.report` for a bare support address,
 * `support+dev-t-<token>@skate.report` for a tagged one — lowercased, as routing compares it. The
 * support address is configuration; one that does not parse is used as typed, trimmed and lowercased,
 * and its replies route nowhere.
 */
export function replyAddressFor(supportAddress: string, token: string): string {
  const own = ownOf(supportAddress);
  if (own !== null) return `${own.prefix}${token}@${own.domain}`;
  const key = String(supportAddress).trim().toLowerCase();
  const at = key.lastIndexOf('@');
  return at < 0 ? `${key}+t-${token}` : `${key.slice(0, at)}+t-${token}${key.slice(at)}`;
}

/** Where an email goes: not ours at all, or support's, with the ticket's token when it carried one. */
export type InboundRoute =
  | { kind: 'ignore' }
  | { kind: 'support'; token: string | null; strayTag: boolean };

/**
 * One recipient value split at its commas — outside quoted strings and angle brackets — since a
 * provider may hand over a whole `To` header as one string.
 */
function addressList(value: string): string[] {
  const out: string[] = [];
  let start = 0;
  let quoted = false;
  let angled = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '<') angled = true;
    else if (c === '>') angled = false;
    else if (c === ',' && !angled) {
      out.push(value.slice(start, i));
      start = i + 1;
    }
  }
  out.push(value.slice(start));
  return out;
}

/**
 * Whether an email is support's, and with which token. `recipients` is every address it was sent to
 * — `to`, `cc` and `received_for`, each possibly in header form or a comma-separated list —
 * compared lowercased. A recipient counts only when it is the support address exactly, or the
 * support address carrying its token prefix: a well-formed token there is the ticket's; a malformed
 * one still routes to support (`token: null, strayTag: true`), since a mangled reply address should
 * reach staff as a new ticket. A well-formed token wins over a bare match, the first in recipient
 * order over a later one; `strayTag` is set only when no recipient carried a well-formed token.
 * Every other address at the domain, and anything unparseable, is ignored. Never throws.
 */
export function inboundRoute(recipients: readonly string[], supportAddress: string): InboundRoute {
  const own = ownOf(supportAddress);
  if (own === null || !tagIsClear(own.local) || !Array.isArray(recipients))
    return { kind: 'ignore' };
  const bare = `${own.local}@${own.domain}`;
  const suffix = `@${own.domain}`;
  let matched = false;
  let stray = false;
  for (const value of recipients) {
    if (typeof value !== 'string') continue;
    for (const piece of addressList(value)) {
      const email = parseEmailAddress(piece)?.email;
      if (email === undefined) continue;
      if (email === bare) {
        matched = true;
      } else if (email.startsWith(own.prefix) && email.endsWith(suffix)) {
        const token = email.slice(own.prefix.length, email.length - suffix.length);
        if (isThreadToken(token)) return { kind: 'support', token, strayTag: false };
        stray = true;
      }
    }
  }
  return matched || stray ? { kind: 'support', token: null, strayTag: stray } : { kind: 'ignore' };
}

/**
 * **Whether an email was sent to `address` itself** (B08 §9, D452): one of `recipients` — every
 * `to`, `cc` and `received_for` value, each possibly in header form or a comma-separated list — is
 * that address exactly, compared lowercased, as support's own match is ({@link inboundRoute}). No tag,
 * no other address at the domain: dev and production share one mail account and each receives every
 * webhook, so exactness is what keeps a deployment to its own mail. An `address` that doesn't parse
 * matches nothing. Never throws.
 */
export function addressedTo(recipients: readonly string[], address: string): boolean {
  const own = parseEmailAddress(String(address ?? ''));
  if (own === null || !Array.isArray(recipients)) return false;
  for (const value of recipients) {
    if (typeof value !== 'string') continue;
    for (const piece of addressList(value)) {
      if (parseEmailAddress(piece)?.email === own.email) return true;
    }
  }
  return false;
}

/**
 * Every plausible address among `recipients` (the same reading as {@link addressedTo}), in
 * {@link parseEmailAddress}'s form, each once, at most `max`.
 */
export function recipientAddresses(recipients: readonly string[], max: number): string[] {
  const out = new Set<string>();
  if (!Array.isArray(recipients)) return [];
  for (const value of recipients) {
    if (typeof value !== 'string') continue;
    for (const piece of addressList(value)) {
      if (out.size >= max) return [...out];
      const email = parseEmailAddress(piece)?.email;
      if (email !== undefined) out.add(email);
    }
  }
  return [...out];
}
