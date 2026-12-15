/**
 * **RFC 2047 encoded words** (B06, plan §2.1): how a mail program writes a display name that is not
 * plain ASCII — `=?UTF-8?B?U8OkbQ==?=` or `=?UTF-8?Q?S=C3=A4m?=`. Gmail writes one for any name with
 * an accent in it, and Resend's docs don't say whether `headers.from` arrives decoded, so a name is
 * run through {@link decodeEncodedWords} either way: plain text comes back unchanged.
 *
 * It is all or nothing. A value that holds a word this can't read — an unknown charset, a bad
 * encoding, bytes that are not valid in their charset, or something shaped like a word that isn't
 * one — answers `null`, never a half-decoded name. The caller cleans what comes back (control and
 * format characters, the cap) and judges it after decoding, so an `@` or a bidi override hidden in
 * an encoded word is seen like any other.
 */

/** The longest value with an encoded word in it that is decoded at all: past it, no name. */
export const MAX_ENCODED_HEADER_LENGTH = 2_048;

/**
 * One well-formed encoded word: `=?charset?B|Q?text?=`, the charset optionally followed by RFC
 * 2231's `*language`, the text holding no `?` and no whitespace.
 */
const WORD = /=\?([^?\s*]+)(?:\*[^?\s]*)?\?([BbQq])\?([^?\s]*)\?=/g;

/** Something shaped like an encoded word, for spotting one {@link WORD} could not read. */
const WORD_LIKE = /=\?\S*?\?=/;

/**
 * The charsets read, by their lowercased names. Anything else is no name. A `Map`, not an object: a
 * stranger names the charset, and an object would answer `constructor` or `__proto__` from its
 * prototype.
 */
type Charset = 'utf-8' | 'us-ascii' | 'iso-8859-1';
const CHARSETS: ReadonlyMap<string, Charset> = new Map<string, Charset>([
  ['utf-8', 'utf-8'],
  ['us-ascii', 'us-ascii'],
  ['iso-8859-1', 'iso-8859-1'],
]);

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * A `B` word's bytes; `null` when it is not base64. Padding may be left off, but when it is there it
 * must be exactly what the length calls for; a length of 1 mod 4 is never base64.
 */
function base64Bytes(text: string): number[] | null {
  const body = text.replace(/={1,2}$/u, '');
  if (body.length % 4 === 1 || /[^A-Za-z0-9+/]/u.test(body)) return null;
  const padded = body.length !== text.length;
  if (padded && (text.length % 4 !== 0 || body.length % 4 === 0)) return null;
  const out: number[] = [];
  let bits = 0;
  let n = 0;
  for (const c of body) {
    bits = (bits << 6) | BASE64.indexOf(c);
    n += 6;
    if (n >= 8) {
      n -= 8;
      out.push((bits >> n) & 0xff);
    }
  }
  return out;
}

const HEX = /^[0-9A-Fa-f]{2}$/u;

/** A `Q` word's bytes: `_` is a space, `=XX` a byte, any other printable ASCII itself. */
function qBytes(text: string): number[] | null {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x5f) out.push(0x20);
    else if (c === 0x3d) {
      const hex = text.slice(i + 1, i + 3);
      if (!HEX.test(hex)) return null;
      out.push(Number.parseInt(hex, 16));
      i += 2;
    } else if (c > 0x20 && c < 0x7f) out.push(c);
    else return null;
  }
  return out;
}

/** Strict UTF-8: no overlong form, no surrogate, nothing past U+10FFFF, no cut sequence. */
function utf8(bytes: readonly number[]): string | null {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i] as number;
    let need: number;
    let cp: number;
    let min: number;
    if (b < 0x80) {
      out += String.fromCharCode(b);
      i++;
      continue;
    }
    if (b >= 0xc2 && b <= 0xdf) [need, cp, min] = [1, b & 0x1f, 0x80];
    else if (b >= 0xe0 && b <= 0xef) [need, cp, min] = [2, b & 0x0f, 0x800];
    else if (b >= 0xf0 && b <= 0xf4) [need, cp, min] = [3, b & 0x07, 0x10000];
    else return null;
    for (let k = 1; k <= need; k++) {
      const next = bytes[i + k];
      if (next === undefined || (next & 0xc0) !== 0x80) return null;
      cp = (cp << 6) | (next & 0x3f);
    }
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null;
    out += String.fromCodePoint(cp);
    i += need + 1;
  }
  return out;
}

/** `bytes` read in `charset`; `null` when they are not valid in it. */
function decodeBytes(bytes: readonly number[], charset: Charset): string | null {
  if (charset === 'utf-8') return utf8(bytes);
  if (charset === 'us-ascii' && bytes.some((b) => b > 0x7f)) return null;
  return String.fromCharCode(...bytes);
}

type Word = { start: number; end: number; charset: Charset; bytes: number[] };

/**
 * `raw` with its encoded words decoded, or `null` when one can't be read (above). Words separated by
 * whitespace alone are joined with nothing between them (RFC 2047 §6.2); adjacent words in one
 * charset are decoded as one run of bytes, so a character a sender split across two words still
 * reads. Text outside the words is kept as it is. A value with no `=?` comes back unchanged, however
 * long; one holding a word and longer than {@link MAX_ENCODED_HEADER_LENGTH} is `null`. Never throws.
 */
export function decodeEncodedWords(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  if (!raw.includes('=?')) return raw;
  if (raw.length > MAX_ENCODED_HEADER_LENGTH) return null;
  const words: Word[] = [];
  for (const m of raw.matchAll(WORD)) {
    const charset = CHARSETS.get((m[1] as string).toLowerCase());
    if (charset === undefined) return null;
    const text = m[3] as string;
    const bytes = (m[2] as string).toUpperCase() === 'B' ? base64Bytes(text) : qBytes(text);
    if (bytes === null) return null;
    words.push({ start: m.index, end: m.index + m[0].length, charset, bytes });
  }
  let out = '';
  let at = 0;
  let run: { charset: Charset; bytes: number[] } | null = null;
  const flush = (): boolean => {
    if (run === null) return true;
    const text = decodeBytes(run.bytes, run.charset);
    run = null;
    if (text === null) return false;
    out += text;
    return true;
  };
  for (const w of words) {
    const between = raw.slice(at, w.start);
    const joined = run !== null && /^\s*$/u.test(between);
    if (!joined) {
      if (!flush()) return null;
      if (WORD_LIKE.test(between)) return null;
      out += between;
    }
    if (run !== null && run.charset === w.charset) run.bytes.push(...w.bytes);
    else {
      if (!flush()) return null;
      run = { charset: w.charset, bytes: [...w.bytes] };
    }
    at = w.end;
  }
  if (!flush()) return null;
  const tail = raw.slice(at);
  if (WORD_LIKE.test(tail)) return null;
  return out + tail;
}
