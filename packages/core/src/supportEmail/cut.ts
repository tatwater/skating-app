/**
 * A cap as a count of UTF-16 units: a negative or NaN cap is 0, a fraction rounds down, and
 * `Infinity` stays — so a caller's odd number can never make a cut throw or overshoot.
 */
export function unitCap(max: number): number {
  return max >= 0 ? Math.floor(max) : 0;
}

/**
 * The first `max` UTF-16 units of `s`, one fewer when the last kept unit would be the first half of
 * a surrogate pair — a cut never leaves half an emoji behind.
 */
export function cutUnits(s: string, max: number): string {
  const n = unitCap(max);
  if (s.length <= n) return s;
  const code = s.charCodeAt(n - 1);
  return s.slice(0, code >= 0xd800 && code <= 0xdbff ? n - 1 : n);
}

/** The UTF-8 bytes one code point takes; a lone surrogate is written as U+FFFD, three bytes. */
function utf8Bytes(cp: number): number {
  if (cp < 0x80) return 1;
  if (cp < 0x800) return 2;
  if (cp < 0x10000) return 3;
  return 4;
}

/**
 * The longest start of `s` whose UTF-8 encoding is at most `maxBytes` bytes (what a Convex document
 * counts a string as), never splitting a code point, and whether anything was cut. A negative or NaN
 * cap is 0. Total: a non-string is the empty string.
 */
export function cutUtf8(s: string, maxBytes: number): { text: string; cut: boolean } {
  const text = typeof s === 'string' ? s : '';
  const cap = unitCap(maxBytes);
  // Every UTF-16 unit is at most three bytes: a string this short can't be over.
  if (text.length * 3 <= cap) return { text, cut: false };
  let bytes = 0;
  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i) as number;
    const size = utf8Bytes(cp);
    if (bytes + size > cap) return { text: text.slice(0, i), cut: true };
    bytes += size;
    i += cp > 0xffff ? 2 : 1;
  }
  return { text, cut: false };
}
