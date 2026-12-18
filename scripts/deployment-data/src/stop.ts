/**
 * **Output is counts only.** B07-5 runs the refresh in a public repository's workflow, so nothing this
 * package prints may hold a row, a name, an email, or an id beyond the one case that needs it (an
 * unknown profile at the seed). A `Stop` is the package's own refusal: its message is written from
 * table names, field paths and counts, and is printed as it is. Anything else that escapes (a parse
 * error quoting its input, a library's message) goes through {@link redact} first.
 */

export class Stop extends Error {
  override name = 'Stop';
}

/** Convex document ids, 31 to 37 characters of its base32 alphabet. */
const ID_SHAPE = /\b[0-9a-hjkmnp-tv-z]{31,37}\b/g;

/**
 * What an unexpected error may say: its own words with every quoted run, every id-shaped token and
 * every email-shaped one taken out. V8's `JSON.parse` quotes the text it failed on; a fetch error can
 * quote a body.
 */
export function redact(message: string): string {
  // Everything from the first quote or bracket on is dropped: a quoted run can hold quotes of its own
  // (V8 quotes the JSON it failed on), so pairing them can't be trusted to hide what is inside.
  const cut = message.search(/["'`{[]/);
  const kept = cut === -1 ? message : `${message.slice(0, cut)}…`;
  return kept
    .replace(/[^\s@]+@[^\s@]+/g, '<email>')
    .replace(ID_SHAPE, '<id>')
    .slice(0, 300);
}

/** One line for any error: a `Stop` as written, anything else redacted. */
export function describeError(error: unknown): string {
  if (error instanceof Stop) return `stopped: ${error.message}`;
  const name = error instanceof Error ? error.name : 'Error';
  const message = error instanceof Error ? error.message : String(error);
  return `unexpected ${name}: ${redact(message)}`;
}
