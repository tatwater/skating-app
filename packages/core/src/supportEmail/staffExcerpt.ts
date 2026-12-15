/**
 * **A ticket's words as a staff email may quote them** (D441): a short, inert excerpt of what a
 * person wrote, for the Support lane's hourly email and a safety ticket's own.
 *
 * The words are a stranger's — an emailed ticket's are anyone's on the internet — and they land in
 * staff mailboxes, where a mail client turns anything link-shaped into a link and any phone number
 * into a call. So the excerpt keeps the gist and nothing that can be followed, dialed or answered:
 *
 * 0. Only the text's first {@link STAFF_EXCERPT_READ} units are read, cut on a character boundary,
 *    and every step after is linear in them: the work is bounded whatever a stranger sends.
 * 1. Every run of whitespace (line breaks included) becomes one space, and the ends are trimmed.
 * 2. Every control, format (bidi overrides, zero-width joiners), lone-surrogate and default-ignorable
 *    character (variation selectors, the combining grapheme joiner, Hangul fillers) is **removed**,
 *    not spaced: `evil\u200b.com` and `evil\ufe0f.com` must not survive as two harmless halves.
 * 3. Every run of at least {@link PHONE_DIGITS_MIN} digits separated only by what Android's number
 *    finder (libphonenumber) reads a number through — spaces, hyphens and dashes, dots,
 *    parentheses, slashes, square brackets, the minus sign `−`, the tildes and swung dashes `~`,
 *    `∼`, `～` and `⁓`, and `ー`, full-width ones too — with an optional leading `+`, becomes
 *    {@link EXCERPT_NUMBER} (a number spans words, so this reads the whole text). A run is left as
 *    typed when it is exactly a calendar date, judged with its trailing separators off and one
 *    leading parenthesis or square bracket set aside, since when something happened matters on a
 *    safety ticket: with
 *    slashes, one- or two-digit fields, the last at two digits when the year comes first
 *    (`1/5/2026`, `(12/15/2026)`, `2026/12/01`, as `2026/12/1` is seven digits); with dashes or
 *    dots, a two-digit month and day (`2026-12-15`, `15.12.2026`), as `2026-12-1` is seven digits.
 *    Any other digits beside a date are judged as one number with it: `2026-12-15 555-1234` is a
 *    number, and so is `2026-12-15 08` in `2026-12-15 08:30` (`[number]:30`). Then each
 *    space-separated word is checked twice, on its compatibility form (NFKC, lowercased, so
 *    full-width `ｅｖｉｌ．ｃｏｍ` reads as `evil.com`) and on that form with every combining mark taken
 *    off (so `evil.c\u0332om` reads as `evil.com`, while Devanagari's `कॉम`, whose marks are its
 *    spelling, still matches as written). It
 *    becomes {@link EXCERPT_LINK} when it holds `://` or `www.`, a dotted IPv4 address, or a host —
 *    labels joined by dots (`.`, or the ideographic `。`) — with a label after a non-empty one that
 *    is a registered top-level domain ({@link TOP_LEVEL_DOMAINS}, IANA's list as of its recorded
 *    version): `example.com/win`, `(example.co.uk)`, `пример.рф`, and `example.com.` with its
 *    sentence dot. A label is also read where a mail program's link could end inside it, at the
 *    line between ASCII and the rest: by its leading ASCII letters, digits and hyphens when
 *    anything at all follows them (`evil.comを`, `evil.ruпривет`, `evil.comé`), and by its leading
 *    run of other characters when an ASCII letter or digit follows it (`пример.рфtest`). A line
 *    between two other scripts is not read (`пример.рф漢` stays): a known limit. It becomes
 *    {@link EXCERPT_ADDRESS} when it holds an `@`, and {@link EXCERPT_NUMBER} when it starts
 *    `tel:`, `sms:` or `callto:`. The whole word goes, punctuation and all. Only the list decides
 *    an ending: `index.html`, `e.g.`, `v1.2` and `Mr.Müller` stay, while `file.zip`, `lake.It's`
 *    and `Sjön.Björn` go (`.zip`, `.it` and `.bj` are real endings) — accepted false positives.
 * 4. Past {@link STAFF_EXCERPT_MAX} UTF-16 units it is cut to one fewer, on a character boundary,
 *    and ends in `…` — so the whole excerpt is never longer than the cap, and running it again
 *    changes nothing. A cut inside a word backs up to the word before when the word is short; a long
 *    word is kept cut, and checked again in case cutting made it link-shaped, and its numbers are
 *    judged again: a date cut short (`15.12.202`) is seven digits, and a run the cut went through
 *    is never kept as a date (a backstop: as the date rule stands, no cut leaves a seven-digit
 *    date). A cut run of under seven digits stays as typed before the ellipsis (`2026/1/15` can
 *    show as `2026/1/1…`). The read bound in rule 0 cuts with no such check and no ellipsis, so a
 *    date it lands inside shows cut short (`12/15/20`): a known limit.
 * 5. Nothing left: {@link EXCERPT_EMPTY}.
 *
 * The character boundary is a rule, not `Intl.Segmenter` (which the Convex runtime is not promised
 * to have): never inside a surrogate pair, never before a combining mark or variation selector, an
 * emoji skin-tone modifier, or the second half of a flag. Joiners are already gone (rule 2).
 */

import { TOP_LEVEL_DOMAINS } from './topLevelDomains';

/** The longest excerpt, in UTF-16 units, its ellipsis included. */
export const STAFF_EXCERPT_MAX = 200;

/**
 * **How much of a stored text the excerpt ever reads**, in UTF-16 units: the bound on its work, so a
 * stranger's 1,000,000-unit word costs what a 512-unit one does — one letter with a million marks
 * after it included, as the cut stops scanning at the cap — and every step after it is linear in
 * it. Derived from what the cut can show and needs: the excerpt shows at most
 * {@link STAFF_EXCERPT_MAX} − 1 = 199 units, and the cut judges the word it falls in whole; the
 * longest word that is still something a mail program links is a host name, at most 253 units
 * (DNS's own limit), so 199 + 253 = 452, and 60 units of headroom for the whitespace and unseen
 * characters cleaning removes ahead of the cut makes 512. Past it nothing can change what is shown
 * but a word longer than a host, which is then judged on its first part — conservatively, as the cut
 * word is (rule 4). A text whose first 512 units clean to almost nothing (runs of invisible
 * characters) shows what is left, without an ellipsis: the excerpt of any text is the excerpt of
 * its first 512 units.
 */
export const STAFF_EXCERPT_READ = 512;

/** What a link-shaped word becomes. */
export const EXCERPT_LINK = '[link]';

/** What a word with an `@` in it becomes. */
export const EXCERPT_ADDRESS = '[address]';

/** What a phone number, or a `tel:`, `sms:` or `callto:` word, becomes. */
export const EXCERPT_NUMBER = '[number]';

/** The excerpt of words that leave nothing once cleaned. */
export const EXCERPT_EMPTY = 'No text to quote.';

/** The fewest digits a run holds to read as a phone number. */
export const PHONE_DIGITS_MIN = 7;

/** How far back a cut inside a word may move to end on the word before. */
const WORD_BACKUP = 40;

const ELLIPSIS = '…';

/**
 * Rule 2's characters: controls, format characters, lone surrogate halves, and every default
 * ignorable code point — variation selectors, the combining grapheme joiner, Mongolian free variation
 * selectors, Khmer's inherent vowels, Hangul fillers — characters a mail program draws as nothing,
 * so none can sit inside `evil.com` unseen.
 */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu;

/** A run of whitespace, as JavaScript counts it (line and paragraph separators included). */
const SPACES = /\s+/gu;

/** One character a host's label may hold: letters, their marks, digits, hyphens. */
const LABEL_CHAR = /[\p{L}\p{M}\p{N}-]/u;

/** Every combining mark, for a word's bare form. */
const MARKS = /\p{M}/gu;

/** A text with every combining mark taken off (decomposed first, so `ć` gives `c`). */
function bareOf(text: string): string {
  return text.normalize('NFD').replace(MARKS, '').normalize('NFC');
}

/**
 * The list's endings, bare: what a bare word's labels are looked up in, so a mark added inside an
 * ending can't hide it even when the ending's own spelling has marks (`कॉम`).
 */
const BARE_TOP_LEVEL_DOMAINS: ReadonlySet<string> = new Set([...TOP_LEVEL_DOMAINS].map(bareOf));

/** A label's leading run of ASCII letters, digits and hyphens. */
const ASCII_HEAD = /^[a-z0-9-]+/u;

/** A label's leading run of anything but ASCII: another script's letters, marks and digits. */
const OTHER_HEAD = /^[^\0-\x7f]+/u;

/**
 * Whether one label is a listed ending, read where a mail program's link could end, at the
 * boundary between ASCII and the rest: as a whole; by its ASCII head when anything at all follows
 * it (`comを`, `ruпривет`, `comé`, `bjön` as `bj`); or by its non-ASCII head when an ASCII letter or
 * digit follows it (`рфtest` as `рф`). A boundary between two other scripts is not read (`рф漢`
 * stays whole): a known limit.
 */
function listedLabel(label: string, endings: ReadonlySet<string>): boolean {
  if (endings.has(label)) return true;
  const ascii = ASCII_HEAD.exec(label)?.[0];
  if (ascii !== undefined) return ascii.length < label.length && endings.has(ascii);
  const other = OTHER_HEAD.exec(label)?.[0];
  return other !== undefined && /^[a-z0-9]/u.test(label.slice(other.length)) && endings.has(other);
}

/**
 * Whether a checked form holds a host — two or more labels joined by `.` or the ideographic `。` —
 * with a label on the list of top-level domains ({@link listedLabel}) right after a label that isn't
 * empty. One pass, no pattern but a label's head: linear in the form whatever it holds.
 */
function holdsListedHost(form: string, endings: ReadonlySet<string>): boolean {
  let label = '';
  let before = ''; // the label before the current one in this run
  let dotted = false; // the current label follows a dot
  for (const ch of form) {
    if (ch === '.' || ch === '。') {
      if (dotted && before !== '' && listedLabel(label, endings)) return true;
      before = label;
      label = '';
      dotted = true;
    } else if (LABEL_CHAR.test(ch)) {
      label += ch;
    } else {
      if (dotted && before !== '' && listedLabel(label, endings)) return true;
      label = '';
      before = '';
      dotted = false;
    }
  }
  return dotted && before !== '' && listedLabel(label, endings);
}

/** A dotted IPv4 address. Bounded quantifiers only, so each start is a constant amount of work. */
const IPV4 = /(?:^|[^\p{N}.])\d{1,3}(?:\.\d{1,3}){3}(?!\.?\p{N})/u;

/** A word that dials: `tel:`, `sms:` or `callto:` at its start or after punctuation. */
const DIALS = /(?:^|[^\p{L}\p{N}])(?:tel|sms|callto):/u;

/**
 * Digits (any script's) and the separators rule 3 lists, the full-width forms too, since a mail
 * program reads `５５５－１２３４` as a number: one class, written once, for {@link PHONE_RUN} and
 * {@link RUN_GOES_ON}.
 */
const RUN_CLASS =
  String.raw`\p{Nd} \p{Pd}.()/\[\]~\u2212\u30fc\u2053\u223c` +
  String.raw`\uff0e\uff08\uff09\uff0f\uff3b\uff3d\uff5e`;

/**
 * A run a phone number could be: an optional `+`, then a digit or an opening parenthesis or
 * bracket, then anything in {@link RUN_CLASS}. One greedy class and nothing after it, so no start
 * backtracks.
 */
const PHONE_RUN = new RegExp(String.raw`[+\uff0b]?[\p{Nd}(\uff08\[\uff3b][${RUN_CLASS}]*`, 'gu');

/** More of a digit run, read from where a cut fell: whether the cut went through one. */
const RUN_GOES_ON = new RegExp(String.raw`[${RUN_CLASS}]*\p{Nd}`, 'uy');

/** An IPv4 address on its own: a link, not a number. */
const IPV4_ONLY = /^\d{1,3}(?:\.\d{1,3}){3}$/u;

/** A date with a four-digit year first: `2026-12-15`, `2026/12/01`, `2026.12.15`. */
const YEAR_FIRST = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/u;
/** A date with a four-digit year last: `15.12.2026`, `12/15/2026`. */
const YEAR_LAST = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/u;

/**
 * Whether a run is exactly a calendar date: a year from 1900 to 2099 and two short fields — one
 * 1–12, the other 1–31 — with one separator used both times, and either that separator is `/`,
 * with the last field at two digits when the year comes first (`1/5/2026`, `12/15/2026`,
 * `2026/12/01`), or it is `-` or `.` with a two-digit month and a two-digit day (`2026-12-15`,
 * `15.12.2026`: eight digits). `2026/12/1`, `2026-12-1` and `1.12.2026` are seven digits, and
 * numbers. The slash shapes follow what is known: Android's phone-number finder (libphonenumber)
 * sets aside a slash date whose last field has two or four digits; other phones' detectors were
 * not tested. When something happened matters on a safety ticket, so such a date stays as typed.
 * Nothing else does: a longer run that holds a date is still a number.
 */
function isCalendarDate(run: string): boolean {
  const first = YEAR_FIRST.exec(run);
  const last = first === null ? YEAR_LAST.exec(run) : null;
  const m = first ?? last;
  if (m === null) return false;
  const [year, a, b] = first ? [m[1], m[3], m[4]] : [m[4], m[1], m[3]];
  // A dash or a dot needs both fields at two digits: `2026-12-1` is seven digits, a phone's length.
  const twoDigits = (field = '') => field.length === 2;
  if (m[2] !== '/' && !(twoDigits(a) && twoDigits(b))) return false;
  // A slash date with its year first needs a two-digit last field: `2026/12/1` is seven digits.
  if (m[2] === '/' && first !== null && !twoDigits(b)) return false;
  const [y, x, z] = [Number(year), Number(a), Number(b)];
  const day = (n: number) => n >= 1 && n <= 31;
  const month = (n: number) => n >= 1 && n <= 12;
  return y >= 1900 && y <= 2099 && ((month(x) && day(z)) || (day(x) && month(z)));
}

/** Parentheses, then square brackets: each kind's opening and closing marks, full-width too. */
const PARENS = { open: '(\uff08', close: ')\uff09' };
const BRACKETS = { open: '[\uff3b', close: ']\uff3d' };

/** How many of `marks` are in `s`. */
const countOf = (s: string, marks: string) => [...s].filter((c) => marks.includes(c)).length;

/**
 * Rule 3a, on the whole collapsed text (a number spans words): every run holding at least
 * {@link PHONE_DIGITS_MIN} digits becomes {@link EXCERPT_NUMBER} (or {@link EXCERPT_LINK} when the
 * run is a whole IPv4 address), its trailing separators left as they were — so no run of seven
 * digits survives, whatever is around it — unless it is exactly a calendar date
 * ({@link isCalendarDate}), judged with its trailing separators off and one leading parenthesis or
 * square bracket set aside. A parenthesis the number doesn't close stays outside it: `(20261215)`
 * reads `([number])`, and `2.4.1 (20261215)` reads `[number]`, not `[number])`. A number in square
 * brackets takes them with it, as the placeholder's own stand in for them: `[1234567]` reads
 * `[number]`. Each kind balances only with its own: a bracket inside parentheses is a separator.
 * Accepted false positives: coordinates (`44.475900`), order numbers, long version strings, a
 * range of large numbers (`1200~1500 m`), a date with other digits beside it
 * (`2026-12-15 555-1234`, `2026-12-15 08:30`), and a time just before a number (`12:30 555-1234`,
 * whose `30 555-1234` is one run).
 */
function replaceNumbers(text: string, lastRunCut = false): string {
  return text.replace(PHONE_RUN, (run: string, at: number) => {
    let end = run.length;
    while (end > 0 && !/\p{Nd}/u.test(run[end - 1] as string)) end -= 1;
    // The kind of mark the run opens with, if it opens with a parenthesis or a bracket.
    const pair = [PARENS, BRACKETS].find((p) => p.open.includes(run[0] as string));
    const opened = pair === undefined ? 0 : 1;
    const cut = lastRunCut && at + run.length === text.length;
    if (!cut && isCalendarDate(run.slice(opened, end))) return run;
    // A leading parenthesis or bracket with no closing one of its kind inside the number is the
    // sentence's, not its.
    const start = pair !== undefined && countOf(run.slice(0, end), pair.close) === 0 ? 1 : 0;
    const digits = run.slice(start, end);
    let count = 0;
    for (const ch of digits) if (/\p{Nd}/u.test(ch)) count += 1;
    if (count < PHONE_DIGITS_MIN) return run;
    let tail = run.slice(end);
    // One the number opened and left open takes its closing one with it.
    const closer = [PARENS, BRACKETS].find((p) => p.close.includes(tail[0] ?? ' '));
    if (closer !== undefined && countOf(digits, closer.open) > countOf(digits, closer.close)) {
      tail = tail.slice(1);
    }
    const placeholder = IPV4_ONLY.test(digits) ? EXCERPT_LINK : EXCERPT_NUMBER;
    // A number in square brackets takes them with it, as the placeholder's own stand in for them:
    // `[1234567]` reads `[number]`, not `[[number]]`.
    if (start === 1 && pair === BRACKETS && closer === BRACKETS) {
      return `${placeholder}${tail.slice(1)}`;
    }
    return `${run.slice(0, start)}${placeholder}${tail}`;
  });
}

/** A word with its trailing ellipses, ours or typed, taken off: not part of what it says it is. */
function withoutTrailingEllipsis(word: string): string {
  let end = word.length;
  while (end > 0 && word[end - 1] === ELLIPSIS) end -= 1;
  return word.slice(0, end);
}

/** Rule 3b for one word, checked as written and bare (no marks): the word, or its placeholder. */
function wordOut(word: string): string {
  const form = withoutTrailingEllipsis(word).normalize('NFKC').toLowerCase();
  const bare = bareOf(form);
  const both = [form, bare];
  if (both.some((f) => f.includes('://') || f.includes('www.'))) return EXCERPT_LINK;
  if (both.some((f) => f.includes('@'))) return EXCERPT_ADDRESS;
  if (both.some((f) => DIALS.test(f))) return EXCERPT_NUMBER;
  if (holdsListedHost(form, TOP_LEVEL_DOMAINS) || holdsListedHost(bare, BARE_TOP_LEVEL_DOMAINS)) {
    return EXCERPT_LINK;
  }
  return both.some((f) => IPV4.test(f)) ? EXCERPT_LINK : word;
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
  // Past the cap nothing can end the prefix, so the scan stops there however long the character it
  // is in: `a` and a million marks costs what `a` and 512 do.
  for (let i = 0; i <= max; ) {
    const cp = s.codePointAt(i) as number;
    const width = cp > 0xffff ? 2 : 1;
    const startsOne = i === 0 || !(extendsBefore(cp) || (isRegional(cp) && regionalRun % 2 === 1));
    regionalRun = isRegional(cp) ? regionalRun + 1 : 0;
    if (startsOne) end = i;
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
  const cutAt = head.length;
  if (text[head.length] !== ' ') {
    const space = head.lastIndexOf(' ');
    const partial = head.slice(space + 1);
    if (space >= 0 && partial.length <= WORD_BACKUP) head = head.slice(0, space);
    else head = head.slice(0, space + 1) + wordOut(partial);
  }
  // A long word cut inside a date (`…15.12.202`) is seven digits that are no date: judge again,
  // and a run the cut went through is no date at all, however it reads (a backstop to the date
  // rule, which already refuses every seven-digit shape a cut can leave of a date).
  RUN_GOES_ON.lastIndex = cutAt;
  head = replaceNumbers(head, head.length === cutAt && RUN_GOES_ON.test(text));
  return `${head.trimEnd()}${ELLIPSIS}`;
}

/** **The excerpt** (see the module's note): total, at most {@link STAFF_EXCERPT_MAX} units, idempotent. */
export function staffExcerpt(words: string): string {
  if (typeof words !== 'string') return EXCERPT_EMPTY;
  const read = cutAtCharacter(words, STAFF_EXCERPT_READ);
  const flat = read.replace(SPACES, ' ').replace(UNSEEN, '').replace(SPACES, ' ').trim();
  if (flat === '') return EXCERPT_EMPTY;
  const cleaned = replaceNumbers(flat).split(' ').map(wordOut).join(' ');
  return cleaned.length <= STAFF_EXCERPT_MAX ? cleaned : cutExcerpt(cleaned);
}
