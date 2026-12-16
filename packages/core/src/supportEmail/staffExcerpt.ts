/**
 * **A ticket's words as a staff email may quote them** (D441): a short, inert excerpt of what a
 * person wrote, for the Support lane's hourly email and a safety ticket's own.
 *
 * The words are a stranger's — an emailed ticket's are anyone's on the internet — and they land in
 * staff mailboxes, where a mail client turns anything link-shaped into a link and any phone number
 * into a call. So the excerpt keeps the gist and nothing that can be followed, dialed or answered:
 *
 * 0. Only the text's first {@link STAFF_EXCERPT_READ} units are read, cut on a character boundary,
 *    and every step after is linear in them: the work is bounded whatever a stranger sends. A text
 *    the read bound cut is shown as cut: it ends in `…`. **The word the read cut is never shown**:
 *    the last word read, unless what was read ends on whitespace or the unit after it is whitespace,
 *    is dropped once cleaned, and so is a digit run that reaches into it through its separators and
 *    spaces — what lay past the read could make either a link or a number, so no piece of them is
 *    shown, however much cleaning removed ahead of it; with nothing else read, the excerpt is `…`
 *    alone. When the read ends on whitespace, a digit run that reaches its end is judged as a run
 *    the cut went through (rule 4), so it is never kept as a date: what lies past the read could
 *    still join it.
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
 *    show as `2026/1/1…`). The read bound in rule 0 is stricter: a word or a date it lands inside
 *    is not shown at all.
 * 5. Nothing left: {@link EXCERPT_EMPTY}.
 *
 * Every number above is a knob in {@link STAFF_EXCERPT_SETTINGS}, the one place to tune the rules
 * (the founder's standing rule: ship, then refine, with every heuristic's knobs in one block).
 *
 * The character boundary is a rule, not `Intl.Segmenter` (which the Convex runtime is not promised
 * to have): never inside a surrogate pair, never before a combining mark or variation selector, an
 * emoji skin-tone modifier, or the second half of a flag. Joiners are already gone (rule 2).
 */

import { TOP_LEVEL_DOMAINS } from './topLevelDomains';

/**
 * How a label's head is read as a listed ending where a mail program's link could end inside the
 * label, at the line between ASCII and the rest ({@link listedLabel}):
 *
 * - `'anythingFollows'` — the head counts whenever anything at all follows it in the label (`comを`,
 *   `ruпривет`, `comé`, `bjön` read as `com`, `ru`, `com`, `bj`): the relaxed rule;
 * - `'asciiLetterOrDigitFollows'` — only when an ASCII letter or digit follows it (`рфtest` reads as
 *   `рф`, `рф漢` stays whole): the strict rule;
 * - `'never'` — a head is never read; only a whole label is.
 */
export type LinkHeadRule = 'anythingFollows' | 'asciiLetterOrDigitFollows' | 'never';

/** The longest host name, in units: DNS's own limit, and the longest word a mail program links. */
const HOST_MAX = 253;
/** The excerpt's cut, and the read's headroom: named once, since the read is derived from them. */
const CUT = 200;
const READ_HEADROOM = 60;

/**
 * **What the excerpt reads**, in UTF-16 units, from its other knobs: the most the cut can show
 * (`cut` − 1, the ellipsis after it), plus the longest word the cut judges whole that a mail program
 * still links (`hostMax`: the cut judges the word it falls in whole), plus `readHeadroom` for the
 * whitespace and unseen characters cleaning removes ahead of the cut. So raising the cut raises the
 * read with it. This sizes what is shown, not what is safe: a text whose cleaning removes more than
 * the headroom ahead of the cut brings the word the read cut into view, and rule 0 drops that word
 * rather than show any piece of it.
 */
export function excerptReadOf(knobs: { cut: number; hostMax: number; readHeadroom: number }) {
  return knobs.cut - 1 + knobs.hostMax + knobs.readHeadroom;
}

/**
 * **Every knob of the staff excerpt, in one place** (D441; the founder's standing rule: ship, then
 * refine, and keep a heuristic's knobs in one named block). The module's note says what each rule
 * does; this says how much. A change here is a change to what reaches staff mailboxes: the excerpt's
 * tests pin every value, so moving one is a deliberate edit of a test too.
 */
export const STAFF_EXCERPT_SETTINGS = {
  /** The longest excerpt, in UTF-16 units, its ellipsis included. */
  cut: CUT,
  /** The longest word a mail program still links: a host name, DNS's 253. */
  hostMax: HOST_MAX,
  /**
   * Room in the read for whitespace and unseen characters cleaning removes ahead of the cut: past it,
   * a word the read cut is dropped (rule 0), so this sizes what shows, never what is safe.
   */
  readHeadroom: READ_HEADROOM,
  /** How much of a text is ever read: {@link excerptReadOf} the three above, 512. */
  read: excerptReadOf({ cut: CUT, hostMax: HOST_MAX, readHeadroom: READ_HEADROOM }),
  /** The fewest digits a run holds to read as a phone number. */
  phoneDigitsMin: 7,
  /** How far back a cut inside a word may move to end on the word before. */
  wordBackup: 40,
  /** The years a run may name and still be kept as a calendar date, first and last. */
  dateYears: { first: 1900, last: 2099 } as const,
  /**
   * What a phone run is read through, as a regular expression's character-class body: digits of any
   * script (`\p{Nd}`, which must stay), spaces, dashes (`\p{Pd}`), dots, parentheses, slashes,
   * square brackets, `~`, the minus sign `−`, `ー`, `⁓`, `∼`, and their full-width forms — what
   * Android's number finder (libphonenumber) reads a number through. A letter `x` between digit
   * groups (`555x1234`) is not in it on purpose: Android's Java finder may read one, its JavaScript
   * port doesn't, and adding it would also turn `1920x1080` into a number.
   */
  phoneRunClass:
    String.raw`\p{Nd} \p{Pd}.()/\[\]~\u2212\u30fc\u2053\u223c` +
    String.raw`\uff0e\uff08\uff09\uff0f\uff3b\uff3d\uff5e`,
  /** How a label's head is read as an ending, by what the head is ({@link LinkHeadRule}). */
  linkHeads: {
    /** An ASCII head followed by anything (`comを`, `comé`): relaxed. */
    ascii: 'anythingFollows',
    /** Another script's head followed by ASCII (`рфtest`): strict. */
    other: 'asciiLetterOrDigitFollows',
  } as const satisfies { ascii: LinkHeadRule; other: LinkHeadRule },
} as const;

/** The excerpt's knobs: {@link STAFF_EXCERPT_SETTINGS}'s shape, any values. */
export type StaffExcerptSettings = {
  cut: number;
  hostMax: number;
  readHeadroom: number;
  read: number;
  phoneDigitsMin: number;
  wordBackup: number;
  dateYears: { first: number; last: number };
  phoneRunClass: string;
  linkHeads: { ascii: LinkHeadRule; other: LinkHeadRule };
};

/** The longest excerpt, in UTF-16 units, its ellipsis included. */
export const STAFF_EXCERPT_MAX = STAFF_EXCERPT_SETTINGS.cut;

/**
 * **How much of a stored text the excerpt ever reads**, in UTF-16 units: the bound on its work, so a
 * stranger's 1,000,000-unit word costs what a 512-unit one does — one letter with a million marks
 * after it included, as the cut stops scanning at the cap — and every step after it is linear in
 * it. Derived from what the cut can show and needs ({@link excerptReadOf}): the excerpt shows at
 * most {@link STAFF_EXCERPT_MAX} − 1 = 199 units, and the cut judges the word it falls in whole; the
 * longest word that is still something a mail program links is a host name, at most 253 units
 * (DNS's own limit), so 199 + 253 = 452, and 60 units of headroom for the whitespace and unseen
 * characters cleaning removes ahead of the cut makes 512. Nothing past it is looked at but the one
 * unit after it (whether the last word read ended there). The word the read cut is never shown,
 * whatever came before it (rule 0), so a text whose cleaning removes more than the headroom shows
 * less, never a piece of a word that would have been removed. A text the bound cut says so with its
 * ellipsis.
 */
export const STAFF_EXCERPT_READ = STAFF_EXCERPT_SETTINGS.read;

/** What a link-shaped word becomes. */
export const EXCERPT_LINK = '[link]';

/** What a word with an `@` in it becomes. */
export const EXCERPT_ADDRESS = '[address]';

/** What a phone number, or a `tel:`, `sms:` or `callto:` word, becomes. */
export const EXCERPT_NUMBER = '[number]';

/** The excerpt of words that leave nothing once cleaned. */
export const EXCERPT_EMPTY = 'No text to quote.';

/** The fewest digits a run holds to read as a phone number. */
export const PHONE_DIGITS_MIN = STAFF_EXCERPT_SETTINGS.phoneDigitsMin;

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

/** Whether a head's rule reads it, given what follows the head in its label (`rest`, never empty). */
function headCounts(rule: LinkHeadRule, rest: string): boolean {
  if (rule === 'anythingFollows') return rest !== '';
  if (rule === 'asciiLetterOrDigitFollows') return /^[a-z0-9]/u.test(rest);
  return false;
}

/**
 * Whether one label is a listed ending, read where a mail program's link could end, at the
 * boundary between ASCII and the rest: as a whole; by its ASCII head, and by its non-ASCII head,
 * each when its rule in `heads` says what follows lets it count (shipped: an ASCII head when
 * anything at all follows it — `comを`, `ruпривет`, `comé`, `bjön` as `bj` — and a non-ASCII head
 * when an ASCII letter or digit follows it — `рфtest` as `рф`). A boundary between two other
 * scripts is not read (`рф漢` stays whole): a known limit.
 */
function listedLabel(
  label: string,
  endings: ReadonlySet<string>,
  heads: StaffExcerptSettings['linkHeads'],
): boolean {
  if (endings.has(label)) return true;
  const ascii = ASCII_HEAD.exec(label)?.[0];
  if (ascii !== undefined) {
    return headCounts(heads.ascii, label.slice(ascii.length)) && endings.has(ascii);
  }
  const other = OTHER_HEAD.exec(label)?.[0];
  return (
    other !== undefined && headCounts(heads.other, label.slice(other.length)) && endings.has(other)
  );
}

/**
 * Whether a checked form holds a host — two or more labels joined by `.` or the ideographic `。` —
 * with a label on the list of top-level domains ({@link listedLabel}) right after a label that isn't
 * empty. One pass, no pattern but a label's head: linear in the form whatever it holds.
 */
function holdsListedHost(
  form: string,
  endings: ReadonlySet<string>,
  heads: StaffExcerptSettings['linkHeads'],
): boolean {
  let label = '';
  let before = ''; // the label before the current one in this run
  let dotted = false; // the current label follows a dot
  for (const ch of form) {
    if (ch === '.' || ch === '。') {
      if (dotted && before !== '' && listedLabel(label, endings, heads)) return true;
      before = label;
      label = '';
      dotted = true;
    } else if (LABEL_CHAR.test(ch)) {
      label += ch;
    } else {
      if (dotted && before !== '' && listedLabel(label, endings, heads)) return true;
      label = '';
      before = '';
      dotted = false;
    }
  }
  return dotted && before !== '' && listedLabel(label, endings, heads);
}

/** A dotted IPv4 address. Bounded quantifiers only, so each start is a constant amount of work. */
const IPV4 = /(?:^|[^\p{N}.])\d{1,3}(?:\.\d{1,3}){3}(?!\.?\p{N})/u;

/** A word that dials: `tel:`, `sms:` or `callto:` at its start or after punctuation. */
const DIALS = /(?:^|[^\p{L}\p{N}])(?:tel|sms|callto):/u;

/** The two patterns a phone run class makes, built once for each class ({@link runPatternsOf}). */
interface RunPatterns {
  /**
   * A run a phone number could be: an optional `+`, then a digit or an opening parenthesis or
   * bracket, then anything in the class. One greedy class and nothing after it, so no start
   * backtracks.
   */
  phoneRun: RegExp;
  /** More of a digit run, read from where a cut fell: whether the cut went through one. */
  runGoesOn: RegExp;
  /** One character a run reads through: a digit or one of its separators, a space included. */
  runChar: RegExp;
}

const RUN_PATTERNS = new Map<string, RunPatterns>();

/**
 * The run patterns of a settings block's `phoneRunClass` — digits (any script's) and the separators
 * rule 3 lists, the full-width forms too, since a mail program reads `５５５－１２３４` as a number:
 * one class, written once, for both. Built on first use and kept.
 */
function runPatternsOf(runClass: string): RunPatterns {
  let patterns = RUN_PATTERNS.get(runClass);
  if (patterns === undefined) {
    patterns = {
      phoneRun: new RegExp(String.raw`[+\uff0b]?[\p{Nd}(\uff08\[\uff3b][${runClass}]*`, 'gu'),
      runGoesOn: new RegExp(String.raw`[${runClass}]*\p{Nd}`, 'uy'),
      runChar: new RegExp(`^[${runClass}]$`, 'u'),
    };
    RUN_PATTERNS.set(runClass, patterns);
  }
  return patterns;
}

/** An IPv4 address on its own: a link, not a number. */
const IPV4_ONLY = /^\d{1,3}(?:\.\d{1,3}){3}$/u;

/** A date with a four-digit year first: `2026-12-15`, `2026/12/01`, `2026.12.15`. */
const YEAR_FIRST = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/u;
/** A date with a four-digit year last: `15.12.2026`, `12/15/2026`. */
const YEAR_LAST = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/u;

/**
 * Whether a run is exactly a calendar date: a year inside `years` (shipped: 1900 to 2099) and two
 * short fields — one
 * 1–12, the other 1–31 — with one separator used both times, and either that separator is `/`,
 * with the last field at two digits when the year comes first (`1/5/2026`, `12/15/2026`,
 * `2026/12/01`), or it is `-` or `.` with a two-digit month and a two-digit day (`2026-12-15`,
 * `15.12.2026`: eight digits). `2026/12/1`, `2026-12-1` and `1.12.2026` are seven digits, and
 * numbers. The slash shapes follow what is known: Android's phone-number finder (libphonenumber)
 * sets aside a slash date whose last field has two or four digits; other phones' detectors were
 * not tested. When something happened matters on a safety ticket, so such a date stays as typed.
 * Nothing else does: a longer run that holds a date is still a number.
 */
function isCalendarDate(run: string, years: StaffExcerptSettings['dateYears']): boolean {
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
  return y >= years.first && y <= years.last && ((month(x) && day(z)) || (day(x) && month(z)));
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
function replaceNumbers(text: string, s: StaffExcerptSettings, lastRunCut = false): string {
  return text.replace(runPatternsOf(s.phoneRunClass).phoneRun, (run: string, at: number) => {
    let end = run.length;
    while (end > 0 && !/\p{Nd}/u.test(run[end - 1] as string)) end -= 1;
    // The kind of mark the run opens with, if it opens with a parenthesis or a bracket.
    const pair = [PARENS, BRACKETS].find((p) => p.open.includes(run[0] as string));
    const opened = pair === undefined ? 0 : 1;
    const cut = lastRunCut && at + run.length === text.length;
    if (!cut && isCalendarDate(run.slice(opened, end), s.dateYears)) return run;
    // A leading parenthesis or bracket with no closing one of its kind inside the number is the
    // sentence's, not its.
    const start = pair !== undefined && countOf(run.slice(0, end), pair.close) === 0 ? 1 : 0;
    const digits = run.slice(start, end);
    let count = 0;
    for (const ch of digits) if (/\p{Nd}/u.test(ch)) count += 1;
    if (count < s.phoneDigitsMin) return run;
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
function wordOut(word: string, s: StaffExcerptSettings): string {
  const form = withoutTrailingEllipsis(word).normalize('NFKC').toLowerCase();
  const bare = bareOf(form);
  const both = [form, bare];
  if (both.some((f) => f.includes('://') || f.includes('www.'))) return EXCERPT_LINK;
  if (both.some((f) => f.includes('@'))) return EXCERPT_ADDRESS;
  if (both.some((f) => DIALS.test(f))) return EXCERPT_NUMBER;
  if (
    holdsListedHost(form, TOP_LEVEL_DOMAINS, s.linkHeads) ||
    holdsListedHost(bare, BARE_TOP_LEVEL_DOMAINS, s.linkHeads)
  ) {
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
function cutExcerpt(text: string, s: StaffExcerptSettings): string {
  let head = cutAtCharacter(text, s.cut - ELLIPSIS.length);
  const cutAt = head.length;
  if (text[head.length] !== ' ') {
    const space = head.lastIndexOf(' ');
    const partial = head.slice(space + 1);
    if (space >= 0 && partial.length <= s.wordBackup) head = head.slice(0, space);
    else head = head.slice(0, space + 1) + wordOut(partial, s);
  }
  // A long word cut inside a date (`…15.12.202`) is seven digits that are no date: judge again,
  // and a run the cut went through is no date at all, however it reads (a backstop to the date
  // rule, which already refuses every seven-digit shape a cut can leave of a date).
  const { runGoesOn } = runPatternsOf(s.phoneRunClass);
  runGoesOn.lastIndex = cutAt;
  head = replaceNumbers(head, s, head.length === cutAt && runGoesOn.test(text));
  return `${head.trimEnd()}${ELLIPSIS}`;
}

/** The character that ends at `end` in `s`: one unit, or a surrogate pair's two. */
function characterBefore(s: string, end: number): string {
  const low = s.charCodeAt(end - 1);
  const high = end >= 2 ? s.charCodeAt(end - 2) : 0;
  const pair = low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff;
  return s.slice(pair ? end - 2 : end - 1, end);
}

/**
 * Rule 0's drop: the cleaned text without its last word, the one the read cut, nor a digit run that
 * reaches into it — a word that starts with a run's character takes back with it every run
 * character before it, spaces included. Linear: one step back per character.
 */
function withoutReadCutWord(flat: string, s: StaffExcerptSettings): string {
  const { runChar } = runPatternsOf(s.phoneRunClass);
  let end = flat.lastIndexOf(' ') + 1;
  if (runChar.test(String.fromCodePoint(flat.codePointAt(end) as number))) {
    while (end > 0) {
      const before = characterBefore(flat, end);
      if (!runChar.test(before)) break;
      end -= before.length;
    }
  }
  return flat.slice(0, end).trimEnd();
}

/**
 * **The excerpt under a given block of knobs** — the shipped ones are {@link staffExcerpt}'s; another
 * block is for tuning and for the tests that hold a rule at other values (the read bound with a
 * raised cut, say). Total, at most `s.cut` units, idempotent.
 */
export function staffExcerptWith(words: string, s: StaffExcerptSettings): string {
  if (typeof words !== 'string') return EXCERPT_EMPTY;
  const read = cutAtCharacter(words, s.read);
  // Rule 0: a text the read bound cut is shown as cut. Whether it was is known from the length
  // alone, so nothing past the read is ever looked at: the last run is judged as one the cut went
  // through (never a date), and the excerpt ends in the ellipsis.
  const readCut = read.length < words.length;
  const flat = read.replace(SPACES, ' ').replace(UNSEEN, '').replace(SPACES, ' ').trim();
  if (flat === '') return EXCERPT_EMPTY;
  // The word the read cut: the last one read, unless the read ended on whitespace (unseen characters
  // after it go in cleaning) or the one unit after it is whitespace. Never shown, whatever cleaning
  // removed ahead of it: what lay past the read could have made it a link or a number.
  const isSpace = (ch: string | undefined) => ch === undefined || /\s/u.test(ch);
  const wordCut =
    readCut && !isSpace(read.replace(UNSEEN, '').at(-1)) && !isSpace(words[read.length]);
  const kept = wordCut ? withoutReadCutWord(flat, s) : flat;
  if (kept === '') return ELLIPSIS;
  // A run that reaches the end of a read cut on whitespace is judged cut; one dropped with the word
  // the read cut is gone, and what is left ends where a word did.
  const cleaned = replaceNumbers(kept, s, readCut && !wordCut)
    .split(' ')
    .map((word) => wordOut(word, s))
    .join(' ');
  if (cleaned.length > s.cut || (readCut && cleaned.length > s.cut - ELLIPSIS.length)) {
    return cutExcerpt(cleaned, s);
  }
  return readCut ? `${cleaned}${ELLIPSIS}` : cleaned;
}

/** **The excerpt** (see the module's note): total, at most {@link STAFF_EXCERPT_MAX} units, idempotent. */
export function staffExcerpt(words: string): string {
  return staffExcerptWith(words, STAFF_EXCERPT_SETTINGS);
}
