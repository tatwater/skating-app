/**
 * **Header values for mail we send** (B06, plan §5.1). A subject is the one place a stranger's text
 * enters a header of an email Gli sends, and a `Message-ID` they chose rides back out in
 * `In-Reply-To` and `References`. A CR or LF in any of them is header injection — the bug that turns
 * a support desk into a relay — so every value built here has no control character of any kind and
 * stays inside its cap, for every input.
 */

import { MAX_EMAIL_REFERENCES, MAX_EMAIL_SUBJECT_LENGTH, MAX_MESSAGE_ID_LENGTH } from '../textCaps';
import { cutUnits } from './cut';
import { decodeEncodedWords } from './encodedWords';

/** Line breaks and tabs: whitespace to a reader, so they become a space before anything is removed. */
const WHITESPACE_CONTROLS = /[\t\n\v\f\r\u0085\u2028\u2029]/g;

/**
 * Every other control (Cc), every format character (Cf: zero-width spaces, bidi overrides, the BOM,
 * soft hyphens) and every lone surrogate (Cs, which in `u` mode matches only an unpaired half).
 */
const CONTROLS = /[\p{Cc}\p{Cf}\p{Cs}]/gu;

/** Any run of whitespace, Unicode spaces included. */
const SPACES = /\s+/gu;

/**
 * `s` as one clean line: line breaks and tabs read as spaces, every other control and format
 * character removed (CR, LF, tab, U+0000–U+001F, U+007F, all of Cc and Cf, U+2028 and U+2029, and
 * lone surrogates), whitespace collapsed to single spaces, trimmed, and cut to `max` UTF-16 units
 * without splitting a surrogate pair. Total: a non-string is the empty string.
 */
export function cleanHeaderText(s: string, max: number): string {
  if (typeof s !== 'string') return '';
  const clean = s
    .replace(WHITESPACE_CONTROLS, ' ')
    .replace(CONTROLS, '')
    .replace(SPACES, ' ')
    .trim();
  return cutUnits(clean, max).trimEnd();
}

/** A subject line, clean and within {@link MAX_EMAIL_SUBJECT_LENGTH}. */
export function cleanSubject(raw: string): string {
  return cleanHeaderText(raw, MAX_EMAIL_SUBJECT_LENGTH);
}

/**
 * A raw `Subject` header's value as a subject line: its encoded words decoded
 * ({@link decodeEncodedWords}) and then cleaned like any subject ({@link cleanSubject}). A value
 * with a word that can't be read is no subject at all (the empty string), never a half-decoded one.
 * For the header itself, read when the email's own `subject` field is missing; that field is already
 * text.
 */
export function headerSubject(raw: string): string {
  if (typeof raw !== 'string') return '';
  const decoded = decodeEncodedWords(raw);
  return decoded === null ? '' : cleanSubject(decoded);
}

/** Every leading `Re:`, however cased and however often repeated (`RE: re :Re:`). */
const LEADING_RE = /^(?:re\s*:\s*)+/i;

const RE_PREFIX = 'Re: ';

/**
 * The subject of a reply: `Re: <their subject>`, cleaned, never `Re: Re:`, within
 * {@link MAX_EMAIL_SUBJECT_LENGTH}. `null` when they sent no subject or nothing is left of it once
 * cleaned (a bare `Re:` included) — the caller then uses its own fixed subject.
 */
export function replySubject(theirSubject: string | null): string | null {
  if (theirSubject === null) return null;
  const core = cleanSubject(theirSubject).replace(LEADING_RE, '');
  if (core === '') return null;
  return RE_PREFIX + cutUnits(core, MAX_EMAIL_SUBJECT_LENGTH - RE_PREFIX.length).trimEnd();
}

/**
 * A `Message-ID` as `<…>`, or `null`: after outer whitespace is trimmed, exactly one pair of angle
 * brackets around a non-empty run of visible ASCII (`!` to `~`) holding no further angle bracket,
 * the whole within {@link MAX_MESSAGE_ID_LENGTH}. Visible ASCII is stricter than "no whitespace or
 * control character": it is what RFC 5322 allows in an id, and nothing that would need encoding in a
 * header ever rides back out.
 */
export function cleanMessageId(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const id = raw.trim();
  if (id.length < 3 || id.length > MAX_MESSAGE_ID_LENGTH) return null;
  if (id[0] !== '<' || id[id.length - 1] !== '>') return null;
  for (let i = 1; i < id.length - 1; i++) {
    const c = id.charCodeAt(i);
    if (c < 0x21 || c > 0x7e || c === 0x3c || c === 0x3e) return null;
  }
  return id;
}

/**
 * **A chain of ids, each once, at its newest mention** — the one rule every chain here follows
 * (`parseReferences`, `threadHeaders`, `mergeReferences`). A chain is oldest first, so an id named
 * again later has been seen again since: it keeps its **last** position, and its earlier mentions go.
 * Order is otherwise kept. Linear.
 */
export function newestOnce(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (let i = ids.length - 1; i >= 0; i--) {
    const id = ids[i] as string;
    if (seen.has(id)) continue;
    seen.add(id);
    kept.push(id);
  }
  return kept.reverse();
}

/**
 * The well-formed message ids in a `References` or `In-Reply-To` value, in order, each once at its
 * newest mention ({@link newestOnce}) — the **newest {@link MAX_EMAIL_REFERENCES}** of them (the last
 * ones, since a chain is oldest first), so a hostile header of a hundred thousand ids can never
 * become an array a function refuses. Linear time: each candidate is a `<` and the next `>` with no
 * `<` between them, and each stretch of the value is searched a fixed number of times.
 */
export function parseReferences(raw: string | undefined): string[] {
  if (typeof raw !== 'string') return [];
  const found: string[] = [];
  let from = 0;
  let close = -1;
  for (;;) {
    const open = raw.indexOf('<', from);
    if (open < 0) break;
    if (close <= open) {
      close = raw.indexOf('>', open + 1);
      if (close < 0) break;
    }
    const next = raw.indexOf('<', open + 1);
    if (next >= 0 && next < close) {
      from = next;
      continue;
    }
    const id = cleanMessageId(raw.slice(open, close + 1));
    if (id !== null) found.push(id);
    from = close + 1;
  }
  return newestOnce(found).slice(-MAX_EMAIL_REFERENCES);
}

/** RFC 5322's longest line, in characters, not counting its CRLF. */
const MAX_HEADER_LINE = 998;

/** The longest value a header `name` can carry and keep its line, `Name: value`, inside 998. */
function valueRoom(name: string): number {
  return MAX_HEADER_LINE - name.length - ': '.length;
}

/**
 * The threading headers of a reply: `In-Reply-To` when the id is valid, and `References` — the
 * chain, newest last, the `In-Reply-To` id last of all, each id cleaned (an invalid one dropped),
 * each once at its newest mention ({@link newestOnce}), the newest {@link MAX_EMAIL_REFERENCES} — kept
 * to as many of the newest as fit. Every header is one unfolded line inside RFC 5322's 998
 * characters, its name and `": "` counted: an `In-Reply-To` id too long for its line is left out,
 * as is a `References` id that would push its line past. An empty object when nothing is valid.
 */
export function threadHeaders(input: {
  inReplyTo: string | null;
  references: readonly string[];
}): Record<string, string> {
  const headers: Record<string, string> = {};
  const inReplyTo = input.inReplyTo === null ? null : cleanMessageId(input.inReplyTo);
  if (inReplyTo !== null && inReplyTo.length <= valueRoom('In-Reply-To')) {
    headers['In-Reply-To'] = inReplyTo;
  }

  const refs = Array.isArray(input.references) ? input.references : [];
  const chain = newestOnce(
    [...refs, inReplyTo]
      .map((ref) => (typeof ref === 'string' ? cleanMessageId(ref) : null))
      .filter((id): id is string => id !== null),
  );

  const room = valueRoom('References');
  const kept: string[] = [];
  let length = -1;
  for (let i = chain.length - 1; i >= 0 && kept.length < MAX_EMAIL_REFERENCES; i--) {
    const id = chain[i] as string;
    if (length + 1 + id.length > room) break;
    length += 1 + id.length;
    kept.unshift(id);
  }
  if (kept.length > 0) headers.References = kept.join(' ');
  return headers;
}
