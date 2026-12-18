/**
 * **A path on this site, or nothing.** Every place that sends someone to an address it was handed
 * (where a visitor was going before sign-in, `lib/returnPath`; a console list's way back,
 * `bodySearch` and `inboxSearch`) asks this first, and falls back to its own default on `null`.
 *
 * Kept: one leading `/`, then a path, its search and hash. Refused: another origin, a scheme
 * (`javascript:`), a protocol-relative `//host`, a backslash anywhere (browsers read `/\host` as
 * `//host`), a control character (browsers drop a tab or newline, so `/\t/host` is `//host`), and
 * any of those spelled in percent-encoding, however many times over. Returns the path as a browser
 * resolves it (`/a/../b` is `/b`), search and hash kept, and refuses one that resolves to a host.
 */

/** Longer than any page of ours; past it, an address is someone's payload. */
export const MAX_SITE_PATH = 2048;

/** A stand-in origin to resolve against: whatever resolves elsewhere wasn't a path. */
const BASE = 'https://site.invalid';

/** How many layers of percent-encoding are peeled before an address is called too clever. */
const MAX_DECODES = 4;

// biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point
const CONTROL = /[\u0000-\u001f\u007f]/;

/** One layer of percent-encoding peeled, byte by byte: never throws, whatever else the text holds. */
function peel(text: string): string {
  return text.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

/** Whether one spelling of the address reads as a plain path. */
function plain(text: string): boolean {
  return (
    text.startsWith('/') && !text.startsWith('//') && !text.includes('\\') && !CONTROL.test(text)
  );
}

/** Whether the address and every decoding of it read as a plain path. */
function plainAllTheWay(value: string): boolean {
  let text = value;
  for (let i = 0; ; i++) {
    if (!plain(text)) return false;
    const next = peel(text);
    if (next === text) return true;
    if (i === MAX_DECODES) return false;
    text = next;
  }
}

export function sitePath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_SITE_PATH) return null;
  if (!plainAllTheWay(value)) return null;
  const url = new URL(value, BASE);
  /* v8 ignore next — belt and braces: a plain path always resolves on the base's own origin */
  if (url.origin !== BASE) return null;
  // Resolving can make a host of a plain path (`/..//evil.example` is `//evil.example`, and
  // `/./%2f` decodes to one): what it resolves to is asked again, all the way down.
  const resolved = `${url.pathname}${url.search}${url.hash}`;
  return plainAllTheWay(resolved) ? resolved : null;
}
