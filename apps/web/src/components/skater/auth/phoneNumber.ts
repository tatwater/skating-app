/**
 * **Phone numbers, US and Canada only** (+1, the North American plan Clerk's texts are limited to).
 * Forgiving about how a number is typed — spaces, dashes, dots, brackets, a leading 1 or +1 — and
 * strict about what it is: ten digits whose area code and exchange each start 2–9 and neither of
 * which is a service code like 911. The result is
 * E.164 (`+16125550123`), the one form Clerk takes. A number is held in component state only: it
 * never reaches the URL, a store, Convex, an event or a log.
 */

/** The characters someone might type around a number's digits. */
const PUNCTUATION = /[\s().\-‐-―]/g;

/** `input` as an E.164 +1 number, or `null` if it isn't one. */
export function parsePhoneNumber(input: string): string | null {
  const compact = input.trim().replace(PUNCTUATION, '');
  const digits = compact.startsWith('+')
    ? compact.startsWith('+1')
      ? compact.slice(2)
      : null
    : compact.length === 11 && compact.startsWith('1')
      ? compact.slice(1)
      : compact;
  if (digits === null || !/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return null;
  // N11 codes (211, 411, 911…) are service codes, never an area code or an exchange.
  if (digits.slice(1, 3) === '11' || digits.slice(4, 6) === '11') return null;
  return `+1${digits}`;
}

/**
 * Whether `input` reads as a phone number being typed rather than an email: no `@`, nothing but
 * digits and the punctuation around them, and at least a few digits. What the sign-in card's one
 * field uses to tell the two apart.
 */
export function looksLikePhone(input: string): boolean {
  const trimmed = input.trim();
  if (trimmed.includes('@')) return false;
  const compact = trimmed.replace(PUNCTUATION, '');
  return /^\+?\d{3,}$/.test(compact);
}

/** The last four digits, all a screen ever shows of a number once it's been sent. */
export function phoneTail(e164: string): string {
  return e164.slice(-4);
}

/** A number as a screen shows it, masked: `(•••) •••-0123`. */
export function maskedPhone(e164: string): string {
  return `(•••) •••-${phoneTail(e164)}`;
}
