/**
 * **A ticket's words as a staff email may quote them** (D441): a short, inert excerpt of what a
 * person wrote, for the Support lane's hourly email and a safety ticket's own.
 *
 * The words are a stranger's — an emailed ticket's are anyone's on the internet — and they land in
 * staff mailboxes, where a mail client turns anything link-shaped into a link. So the excerpt keeps
 * the gist and nothing that can be followed or answered:
 *
 * 1. Every run of whitespace (line breaks included) becomes one space, and the ends are trimmed.
 * 2. Every control, format (bidi overrides, zero-width joiners) and lone-surrogate character is
 *    **removed**, not spaced: `evil\u200b.com` must not survive as two harmless halves.
 * 3. Each space-separated word is checked on its compatibility form (NFKC, lowercased, so
 *    full-width `ｅｖｉｌ．ｃｏｍ` reads as `evil.com`). It becomes {@link EXCERPT_LINK} when it holds
 *    `://` or `www.`, a dotted IPv4 address, or a host — labels joined by dots (`.`, or the
 *    ideographic `。`) — with a label after its first that is a registered top-level domain
 *    ({@link TOP_LEVEL_DOMAINS}, IANA's list as of its recorded version): `example.com/win`,
 *    `(example.co.uk)`, `пример.рф`, and `example.com.` with its sentence dot. It becomes
 *    {@link EXCERPT_ADDRESS} when it holds an `@`. The whole word goes, punctuation and all. Only the
 *    list decides an ending: `index.html`, `e.g.` and `v1.2` stay, and `file.zip` and `lake.It's`
 *    (`.zip` and `.it` are real endings) go — accepted false positives.
 * 4. Past {@link STAFF_EXCERPT_MAX} UTF-16 units it is cut to one fewer, on a character boundary,
 *    and ends in `…` — so the whole excerpt is never longer than the cap, and running it again
 *    changes nothing. A cut inside a word backs up to the word before when the word is short; a long
 *    word is kept cut, and checked again in case cutting made it link-shaped.
 * 5. Nothing left: {@link EXCERPT_EMPTY}.
 *
 * The character boundary is a rule, not `Intl.Segmenter` (which the Convex runtime is not promised
 * to have): never inside a surrogate pair, never before a combining mark or variation selector, an
 * emoji skin-tone modifier, or the second half of a flag. Joiners are already gone (rule 2).
 */

import { TOP_LEVEL_DOMAINS } from './topLevelDomains';

/** The longest excerpt, in UTF-16 units, its ellipsis included. */
export const STAFF_EXCERPT_MAX = 200;

/** What a link-shaped word becomes. */
export const EXCERPT_LINK = '[link]';

/** What a word with an `@` in it becomes. */
export const EXCERPT_ADDRESS = '[address]';

/** The excerpt of words that leave nothing once cleaned. */
export const EXCERPT_EMPTY = 'No text to quote.';

/** How far back a cut inside a word may move to end on the word before. */
const WORD_BACKUP = 40;

const ELLIPSIS = '…';

/** Rule 2's characters: controls, format characters, lone surrogate halves. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Cs}]/gu;

/** A run of whitespace, as JavaScript counts it (line and paragraph separators included). */
const SPACES = /\s+/gu;

/**
 * A host: two or more labels joined by a dot or an ideographic one. A label is letters, their marks
 * (Devanagari's `कॉम` is a letter and two marks), digits and hyphens.
 */
const HOST = /[\p{L}\p{M}\p{N}-]+(?:[.。][\p{L}\p{M}\p{N}-]+)+/gu;

/** Whether a checked form holds a host with a label past its first on the list of top-level domains. */
function holdsListedHost(form: string): boolean {
  for (const [host] of form.matchAll(HOST)) {
    const labels = host.split(/[.。]/u);
    for (let i = 1; i < labels.length; i++) {
      if (TOP_LEVEL_DOMAINS.has(labels[i] as string)) return true;
    }
  }
  return false;
}

/** A dotted IPv4 address. */
const IPV4 = /(?:^|[^\p{N}.])\d{1,3}(?:\.\d{1,3}){3}(?!\.?\p{N})/u;

/** A trailing ellipsis, ours or typed: not part of what a word says it is. */
const TRAILING_ELLIPSIS = /…+$/u;

/** A word as it is checked: its trailing ellipsis off, its compatibility form, lowercased. */
function checkedForm(word: string): string {
  return word.replace(TRAILING_ELLIPSIS, '').normalize('NFKC').toLowerCase();
}

/** Rule 3 for one word: the word, or the placeholder it becomes. */
function wordOut(word: string): string {
  const form = checkedForm(word);
  if (form.includes('://') || form.includes('www.')) return EXCERPT_LINK;
  if (form.includes('@')) return EXCERPT_ADDRESS;
  if (holdsListedHost(form) || IPV4.test(form)) return EXCERPT_LINK;
  return word;
}

/** Whether `cp` never starts a character of its own: it belongs to the one before it. */
function extendsBefore(cp: number): boolean {
  return (
    /\p{M}/u.test(String.fromCodePoint(cp)) || (cp >= 0x1f3fb && cp <= 0x1f3ff) // emoji skin-tone modifiers
  );
}

const isRegional = (cp: number) => cp >= 0x1f1e6 && cp <= 0x1f1ff;

/** The longest prefix of `s` at most `max` units long that ends on a character boundary. */
export function cutAtCharacter(s: string, max: number): string {
  if (s.length <= max) return s;
  // Starts of characters, by the rule: a code point that extends the one before is not one.
  let end = 0;
  let regionalRun = 0;
  for (let i = 0; i < s.length; ) {
    const cp = s.codePointAt(i) as number;
    const width = cp > 0xffff ? 2 : 1;
    const startsOne = i === 0 || !(extendsBefore(cp) || (isRegional(cp) && regionalRun % 2 === 1));
    regionalRun = isRegional(cp) ? regionalRun + 1 : 0;
    if (startsOne) {
      if (i > max) break;
      end = i;
    }
    i += width;
  }
  // One character longer than the cap (a mark-laden giant): cut it between code points instead.
  if (end === 0) {
    const code = s.charCodeAt(max - 1);
    return s.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
  }
  return s.slice(0, end);
}

/** Rule 4: cut to the cap less the ellipsis, end on a word when that is cheap, add the ellipsis. */
function cutExcerpt(text: string): string {
  let head = cutAtCharacter(text, STAFF_EXCERPT_MAX - ELLIPSIS.length);
  if (text[head.length] !== ' ') {
    const space = head.lastIndexOf(' ');
    const partial = head.slice(space + 1);
    if (space >= 0 && partial.length <= WORD_BACKUP) head = head.slice(0, space);
    else head = head.slice(0, space + 1) + wordOut(partial);
  }
  return `${head.trimEnd()}${ELLIPSIS}`;
}

/** **The excerpt** (see the module's note): total, at most {@link STAFF_EXCERPT_MAX} units, idempotent. */
export function staffExcerpt(words: string): string {
  if (typeof words !== 'string') return EXCERPT_EMPTY;
  const flat = words.replace(SPACES, ' ').replace(UNSEEN, '').replace(SPACES, ' ').trim();
  if (flat === '') return EXCERPT_EMPTY;
  const cleaned = flat.split(' ').map(wordOut).join(' ');
  return cleaned.length <= STAFF_EXCERPT_MAX ? cleaned : cutExcerpt(cleaned);
}
