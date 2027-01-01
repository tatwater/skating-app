/**
 * **An HTML email as plain text** (B06, plan §3.4; D433: emailed text is text). Used only when an
 * email has no `text` part. No parser dependency: one hand-written scan that a hostile message
 * cannot slow down (every search moves forward, and one that finds nothing ends the scan),
 * that drops what a reader never sees, and that decodes character references only after every tag
 * is gone — so the result is shown as text, and a `<b>` in it is just four characters.
 *
 * **Every loop over the email advances on every step.** Its input is anyone's bytes, so no loop
 * here may have a step that leaves its index where it was: each step moves forward by at least one
 * or exits. The main scan's steps each move past the `<` they start at; the tag-name loop and the
 * trailing-newline count in `push` are `while`s that move one character a step and stop at the end;
 * `push`'s walk over its lines moves past each newline it finds and stops at the last; and the one
 * loop that reads a tag's attributes ({@link scanTag}) is a single `for` whose index only its
 * header moves. A tag's attributes have one reader, so the tag's end and its attributes are never
 * two readings that can disagree. Its tests run every short attribute string over the characters
 * it branches on and count its steps.
 *
 * **What it builds is bounded too.** {@link emailTextWithin} stops reading once its text reaches a
 * caller's limit and says so, so its text, its parts and its one entry per line are bounded by that
 * limit, not by the email; {@link emailText} is the same with no limit. Two things are not: a run of
 * text between two tags is decoded whole before it is cut, so one long run costs memory in
 * proportion to its length (linearly, as before the limit); and the stacks of open quotes and
 * open elements grow with the number of those tags, not with the limit.
 *
 * **Quoted history keeps its marks.** A reply's HTML marks the thread it quotes with a
 * `<blockquote>`, where its text part would put `> ` before each line; read naively, the HTML loses
 * that, and `splitQuoted` would read the old conversation as the person's new words. So every line
 * inside a quote leaves here prefixed `> ` per level, exactly as a text part writes it, and the
 * quote split and the console's fold need no second rule for HTML. Only marks are added: no text is
 * moved or removed, and whether a marked run is folded is still `splitQuoted`'s call (a quote with no
 * words above it, or with the person's answer below it, stays new words there).
 */

import { cleanBodyText } from './bodyText';
import { cutUnits, unitCap } from './cut';
import { decodeEntities } from './entities';
import { isTablePart, LabelStack, OpenHtml, reachesOut, staysOpen } from './openTags';

/** Elements whose content is raw text up to their closing tag; unclosed, the rest of the email is theirs. */
const RAW_TEXT = new Set(['script', 'style', 'title']);

/** HTML elements whose content is parsed but never shown; unclosed, the rest of the email is theirs. */
const HIDDEN = new Set(['template', 'noscript']);

/**
 * Foreign elements, never shown with what they hold, where `/>` really does close the tag (`<svg/>` hides nothing after it). Read
 * here as a `/` just before the tag's `>`, so `<svg width=16/>` closes too: a browser reads `16/`
 * as the value and leaves the `<svg>` open, but that errs toward hiding a person's words, and this
 * errs toward showing them.
 */
const FOREIGN = new Set(['svg', 'math']);

/**
 * The HTML start tags that end foreign content, as in a browser: inside an `<svg>` or `<math>` (but
 * not inside one of its {@link INTEGRATION_POINTS}), one of these closes every open foreign element
 * and is then read as HTML, so `<svg><div>words</div>` shows `words`; so do the end tags `</p>`
 * and `</br>`, and the end tag of an HTML element open around the drawing ({@link OpenHtml}), so
 * `<td><svg></td><td>words` does too. (`<font>` is one too when it has a `color`, `face` or `size`; it is left out, so its
 * words stay hidden, erring that way.)
 */
const BREAKOUT = new Set([
  'b',
  'big',
  'blockquote',
  'body',
  'br',
  'center',
  'code',
  'dd',
  'div',
  'dl',
  'dt',
  'em',
  'embed',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'head',
  'hr',
  'i',
  'img',
  'li',
  'listing',
  'menu',
  'meta',
  'nobr',
  'ol',
  'p',
  'pre',
  'ruby',
  's',
  'small',
  'span',
  'strong',
  'strike',
  'sub',
  'sup',
  'table',
  'tt',
  'u',
  'ul',
  'var',
]);

/**
 * The foreign elements whose content a browser parses as HTML, each with the root it counts under
 * (an `<mi>` inside an `<svg>` is only an SVG element), inside which a {@link BREAKOUT} tag ends
 * nothing: SVG's `desc` and `foreignObject`, MathML's text elements and `annotation-xml`. (A
 * browser counts `annotation-xml` only with an HTML `encoding`; counting it always errs toward
 * hiding.) SVG's `title` is one too; here it is raw text, skipped to its close, so nothing inside it
 * is a tag.
 */
const INTEGRATION_POINTS = new Map([
  ['desc', 'svg'],
  ['foreignobject', 'svg'],
  ['mi', 'math'],
  ['mo', 'math'],
  ['mn', 'math'],
  ['ms', 'math'],
  ['mtext', 'math'],
  ['annotation-xml', 'math'],
]);

// What an element open inside a drawing is, beside its name (no tag's name starts with `#`): a
// foreign element, an integration point, whose content is HTML again, or an HTML element in one.
const FOREIGN_ELEMENT = '#foreign';
const POINT = '#point';
const HTML_ELEMENT = '#html';
/** The root of each kind of drawing: the last one open says which elements are its points. */
const ROOTS = { svg: '#svg', math: '#math' } as const;

/** The tags that may sit in `<head>`; any other tag ends it, as a browser's parser does. */
const HEAD_CONTENT = new Set([
  'base',
  'basefont',
  'bgsound',
  'head',
  'link',
  'meta',
  'noscript',
  'script',
  'style',
  'template',
  'title',
]);

/** Blocks that stand apart: a blank line before and after. */
const PARAGRAPHS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'pre',
  'table',
  'ul',
  'ol',
  'dl',
  'hr',
  'figure',
]);

/** Blocks that start a new line. */
const LINES = new Set([
  'address',
  'article',
  'aside',
  'body',
  'caption',
  'center',
  'dd',
  'details',
  'div',
  'dt',
  'fieldset',
  'figcaption',
  'footer',
  'form',
  'header',
  'legend',
  'li',
  'main',
  'nav',
  'section',
  'summary',
  'tr',
]);

/** Table cells, kept apart by a space so two columns never run together. */
const CELLS = new Set(['td', 'th']);

/**
 * The `<div>` classes a mail program puts around the history it quotes when it uses no
 * `<blockquote>`: Yahoo Mail's `yahoo_quoted`, which holds its "On … wrote:" line and the quoted
 * message with no quote element inside. Such a div is read as a `<blockquote>`. A class is the
 * sender's to choose, so this can do no more than mark lines `> `: a marked run is still folded only
 * by `splitQuoted`'s rules, behind the console's "Show quoted text", and its words stay in the body.
 * Gmail's `gmail_quote` and Thunderbird's `moz-cite-prefix` are not here: in a reply each holds or
 * precedes an attribution line followed by a real `<blockquote>`, which already marks the quote (and
 * a Gmail forward's `gmail_quote` is found by its header lines, as text). Nor are Outlook's
 * `divRplyFwdMsg` and `appendonsend`: Outlook quotes with no wrapper at all, and its
 * `From:`/`Sent:`/`To:`/`Subject:` lines are found as text by `splitQuoted`'s header-block rule, which
 * a `> ` before them would hide from it.
 */
const QUOTE_WRAPPER_CLASSES = new Set(['yahoo_quoted']);

/**
 * The most `> ` a quoted line is given, however deep the quotes nest: deeper levels are read as this
 * one, so a hostile nesting cannot make a line's prefix (or the text) grow without bound.
 */
export const MAX_QUOTE_DEPTH = 5;

/** `QUOTE_PREFIXES[d]`: the prefix of a line `d` quotes deep, for 0 through {@link MAX_QUOTE_DEPTH}. */
const QUOTE_PREFIXES = Array.from({ length: MAX_QUOTE_DEPTH + 1 }, (_, d) => '> '.repeat(d));

const GT = 0x3e;
const SLASH = 0x2f;
const BANG = 0x21;
const QUESTION = 0x3f;
const EQUALS = 0x3d;
const DOUBLE_QUOTE = 0x22;
const SINGLE_QUOTE = 0x27;

function isAsciiLetter(c: number): boolean {
  const lower = c | 0x20;
  return lower >= 0x61 && lower <= 0x7a;
}

/** HTML's whitespace, once CR and FF are normalized away: tab, LF and space. */
function isHtmlSpace(c: number): boolean {
  return c === 0x09 || c === 0x0a || c === 0x20;
}

/** What may follow a tag's name: whitespace, `/`, `>`, or the end of the email. */
function endsName(c: number): boolean {
  return Number.isNaN(c) || isHtmlSpace(c) || c === SLASH || c === GT;
}

/** `s` with only A–Z lowercased, so every index into it is an index into `s`. */
function asciiLower(s: string): string {
  return s.replace(/[A-Z]+/g, (run) => run.toLowerCase());
}

/**
 * Where the closing tag `</name` (a whole tag name, so `</scriptx>` is not one) next starts at or
 * after `from`, or -1. The scan stays linear: a found tag is skipped past, and a missing one ends
 * the scan, so no stretch is searched twice.
 */
function closingTag(lower: string, name: string, from: number): number {
  const needle = `</${name}`;
  let at = lower.indexOf(needle, from);
  while (at >= 0 && !endsName(lower.charCodeAt(at + needle.length))) {
    at = lower.indexOf(needle, at + 1);
  }
  return at;
}

/** What {@link scanTag} reads of one tag. */
export interface ScannedTag {
  /** The index of the `>` that ends the tag, or -1 when the email ends first. */
  end: number;
  /** The value of the tag's first `class` attribute: `''` when it is given none, `null` with none. */
  classValue: string | null;
  /** The value of its first `type` attribute, the same way. */
  typeValue: string | null;
  /** The value of its first `style` attribute, the same way. */
  styleValue: string | null;
}

// The HTML tokenizer's attribute states (WHATWG HTML §13.2.5.32–40), one number each. Its "after
// attribute value (quoted)" and "self-closing start tag" states read every character as "before
// attribute name" does except a `>`, which ends the tag in all three; nothing here reads the
// self-closing flag, so they are that one state.
const BEFORE_NAME = 0;
const NAME = 1;
const AFTER_NAME = 2;
const BEFORE_VALUE = 3;
const DOUBLE_QUOTED = 4;
const SINGLE_QUOTED = 5;
const UNQUOTED = 6;

/** No attribute {@link scanTag} keeps. */
const NONE = -1;
/** The attributes {@link scanTag} keeps, by their index in its `found`. */
const CLASS = 0;
const TYPE = 1;
const STYLE = 2;
type Kept = typeof CLASS | typeof TYPE | typeof STYLE;

/**
 * **One tag's attributes, read once, as a browser reads them** — the only reader of a tag's
 * attributes here, so where a tag ends and what its attributes are can never disagree. `lower` is
 * the lowercased email and `from` the index just past the tag's name. A quote opens a value only
 * where a value may start (after a name's `=`, past any whitespace), so `a=b="` is the value `b="`
 * and opens nothing, and a `>` inside a quoted value does not end the tag. It keeps the first
 * `class`, `type` and `style` (only the first of a name counts, as in HTML), lowercased.
 *
 * Two known differences from a browser, both erring toward showing a person's words: character
 * references inside a value are not decoded (`class="yahoo&#95;quoted"` is not Yahoo's class), and a
 * NUL is kept where a browser reads U+FFFD (so it never matches a name or class either way).
 *
 * **Total and linear on any string, by its shape:** a single `for` loop whose index only its own
 * header moves, one character per step, with no loop inside it; every step either returns or
 * reads the next character (the tokenizer's "reconsume" is written out as the state it lands in, so
 * no step ever reads a character twice). Each character is one step, and each kept value is one
 * `slice`, at most three per tag.
 *
 * Exported for its tests only (the folder's index does not export it), and `onStep` is theirs too:
 * called with each index the loop reads, so a test can count the steps and stop a scan that stalls.
 */
export function scanTag(lower: string, from: number, onStep?: (at: number) => void): ScannedTag {
  let state = BEFORE_NAME;
  let start = 0; // where the name or value being read began
  const found: [string | null, string | null, string | null] = [null, null, null];
  let reading: Kept | typeof NONE = NONE; // the kept attribute whose value is next, or being read
  const endName = (at: number) => {
    const length = at - start;
    const kept =
      length === 5 && lower.startsWith('class', start)
        ? CLASS
        : length === 4 && lower.startsWith('type', start)
          ? TYPE
          : length === 5 && lower.startsWith('style', start)
            ? STYLE
            : NONE;
    // A name seen before is a duplicate, which HTML drops with its value.
    reading = kept !== NONE && found[kept] === null ? kept : NONE;
    if (reading !== NONE) found[reading] = '';
  };
  const endValue = (at: number) => {
    if (reading !== NONE) found[reading] = lower.slice(start, at);
    reading = NONE;
  };
  const result = (end: number): ScannedTag => ({
    end,
    classValue: found[CLASS],
    typeValue: found[TYPE],
    styleValue: found[STYLE],
  });
  for (let j = from; j < lower.length; j++) {
    onStep?.(j);
    const c = lower.charCodeAt(j);
    if (state === DOUBLE_QUOTED || state === SINGLE_QUOTED) {
      if (c === (state === DOUBLE_QUOTED ? DOUBLE_QUOTE : SINGLE_QUOTE)) {
        endValue(j);
        state = BEFORE_NAME;
      }
      continue;
    }
    // Outside a quoted value, a `>` ends the tag in every state.
    if (c === GT) {
      if (state === NAME) endName(j);
      else if (state === UNQUOTED) endValue(j);
      return result(j);
    }
    const space = isHtmlSpace(c);
    if (state === NAME) {
      if (space || c === SLASH || c === EQUALS) {
        endName(j);
        state = space ? AFTER_NAME : c === SLASH ? BEFORE_NAME : BEFORE_VALUE;
      }
    } else if (state === UNQUOTED) {
      if (space) {
        endValue(j);
        state = BEFORE_NAME;
      }
    } else if (state === BEFORE_VALUE) {
      if (c === DOUBLE_QUOTE || c === SINGLE_QUOTE) {
        state = c === DOUBLE_QUOTE ? DOUBLE_QUOTED : SINGLE_QUOTED;
        start = j + 1;
      } else if (!space) {
        state = UNQUOTED;
        start = j;
      }
    } else if (state === AFTER_NAME && (space || c === EQUALS)) {
      if (!space) state = BEFORE_VALUE;
    } else if (space || c === SLASH) {
      // Before a name, after a quoted value, or after a `/`.
      state = BEFORE_NAME;
    } else {
      // Anything else starts a name, `=`, quotes and `<` included, as HTML has it.
      state = NAME;
      start = j;
      reading = NONE;
    }
  }
  return result(-1);
}

/** Whether a tag's class value (from {@link scanTag}) holds the class `name`. */
function hasClassName(classValue: string | null, name: string): boolean {
  return classValue?.split(HTML_SPACES).includes(name) ?? false;
}

/** Whether a tag's class value names a {@link QUOTE_WRAPPER_CLASSES} class. */
function isQuoteWrapper(classValue: string | null): boolean {
  return classValue?.split(HTML_SPACES).some((c) => QUOTE_WRAPPER_CLASSES.has(c)) ?? false;
}

/** Whether a `style` value declares `border: none`, among any other declarations, in any case. */
function declaresNoBorder(style: string | null): boolean {
  return (
    style?.split(';').some((declaration) => {
      const colon = declaration.indexOf(':');
      return (
        colon >= 0 &&
        declaration.slice(0, colon).trim() === 'border' &&
        declaration.slice(colon + 1).trim() === 'none'
      );
    }) ?? false
  );
}

/**
 * Whether a `<blockquote>` holds quoted history. Gmail's and Apple Mail's "Indent" write a
 * blockquote styled `border: none` around the person's **own** words; that is no quote, unless it
 * also says it is one (`type=cite`, Apple's, or Gmail's `gmail_quote` class). Every other
 * blockquote is.
 */
function isQuoteBlock(tag: ScannedTag): boolean {
  return (
    tag.typeValue === 'cite' ||
    hasClassName(tag.classValue, 'gmail_quote') ||
    !declaresNoBorder(tag.styleValue)
  );
}

/**
 * The quote depth of line `k`, 0 through {@link MAX_QUOTE_DEPTH}: a line with no words (-1), or
 * with no entry at all, is at 0, so a misaligned line can never take an `undefined` prefix.
 * Exported for its tests only.
 */
export function lineDepth(lineDepths: readonly number[], k: number): number {
  return Math.min(Math.max(0, lineDepths[k] ?? 0), MAX_QUOTE_DEPTH);
}

/** Every control character but LF and tab, which the text keeps (removed again after decoding). */
const CONTROLS = /(?![\n\t])\p{Cc}/gu;

/** Any character but HTML's whitespace: text that, in `<head>`, ends the head as a browser does. */
const NOT_HTML_SPACE = /[^\t\n ]/;

/** HTML's whitespace runs (CR and FF are gone by then), which collapse to one space outside `<pre>`. */
const HTML_SPACES = /[\t\n ]+/g;

/**
 * Plain text from an HTML email. `script`, `style`, `head`, `title`, `template`, `noscript`, `svg`
 * and `math` are removed with their content, and comments with theirs; block elements and `<br>`
 * become line breaks (a paragraph, a heading, a list or a table stands apart by a blank line), table
 * cells a space; every other tag is dropped, its text kept. The head ends at its close, at any tag
 * that can't sit in a head, or at its first text that is more than whitespace — those words are the
 * body's, as a browser shows them; and an `<svg>` or `<math>` ends at an HTML tag that a browser
 * ends it at ({@link BREAKOUT}), the end tag of an element around it included. In the text, control characters other than LF and tab are removed,
 * whitespace collapses as a browser collapses it (except inside `<pre>`), and then character
 * references are decoded (see `decodeEntities`). Then the whole takes the body's one cleaning step
 * (`cleanBodyText`), so nothing a reference decoded to can reorder or corrupt what staff read. Last,
 * every line is trimmed, runs of blank lines collapse to one, and the whole is trimmed.
 *
 * **Quotes.** A `<blockquote>` (but not an editor's indent, see {@link isQuoteBlock}), or a div of a
 * {@link QUOTE_WRAPPER_CLASSES} class, is a quote, and quotes nest. A line's depth is how many
 * quotes hold its words — the fewest, should a line hold words from two depths, so a person's words
 * never take a quote's mark; a blank line's, the shallower of the lines with words around it. A line
 * with words is prefixed `> ` per level, at most {@link MAX_QUOTE_DEPTH}; a blank line inside a quote
 * becomes its bare `>` marks (`>`, `> >`), as a text part writes it. A quote opened or closed where
 * nothing is shown (in a `<head>` or a hidden element) changes nothing, and an unclosed one runs to
 * the end, as it does in a browser. Depth follows the quote tags alone, not the elements open around
 * them: in malformed mail where a browser would end a quote at an ancestor's close tag, later words
 * here can stay marked (they stay in the body, behind the fold).
 *
 * **Known limits.** Character references inside attribute values are not decoded (so
 * `class="yahoo&#95;quoted"` is no wrapper, erring toward showing). What an `<svg>` or `<math>`
 * holds before a breakout (its `desc`, `title`, `style`, `script`, text) never shows, except in two
 * shapes where a browser ignores an end tag and this does not: an integration point's own end tag
 * (`</desc>`) met while an HTML element inside it is still open, and an HTML element of a foreign
 * name inside one (`<math><mi><desc/></mi><p>`, where a browser's `<desc/>` stays open, so its
 * `</mi>` is ignored too); in both the words after the next breakout show here and not in a
 * browser. An end tag inside a drawing that names an element opened around it and then misnested
 * ends the drawing here, where a browser may ignore it ({@link OpenHtml}); the words it then shows are
 * the drawing's own. Three shapes the other way, where a browser shows words that stay hidden here:
 * `<font>` (see {@link BREAKOUT}); a foreign `<style>`, `<script>` or `<title>` left open when a
 * later one is closed; and a table started in an integration point left open straight inside another
 * table. A `<head>` start tag met again in the body starts a head here; a browser ignores it.
 *
 * Total and linear on any string. Without its quote prefixes, never longer than its input; so with
 * them, never longer than its input plus `2 × MAX_QUOTE_DEPTH` per line. A tag, comment or raw-text
 * element left open at the end takes the rest of the email with it, as it would in a browser; in a
 * drawing, as there, a raw-text element left open is hidden only until the drawing ends.
 */
export function emailText(input: string): string {
  return emailTextWithin(input, Number.POSITIVE_INFINITY).text;
}

/**
 * {@link emailText}, reading only until its text (before quote marks are added) reaches `limit`
 * UTF-16 units: then it stops, and `stopped` says some text was left unread. The text is what
 * `emailText` would make of the email cut at that point, so it holds at most `limit` units and
 * `limit + 1` lines, plus the quote marks (at most `2 × MAX_QUOTE_DEPTH` per line); so do its parts
 * and its per-line depths (see the module doc for what is not bounded by `limit`). A `limit` that is
 * negative or not a number is 0.
 */
export function emailTextWithin(input: string, limit: number): { text: string; stopped: boolean } {
  if (typeof input !== 'string') return { text: '', stopped: false };
  const budget = unitCap(limit);
  // A browser reads CR and CRLF as LF, and a form feed as a space; so does every step below.
  const html = input.replace(/\r\n?/g, '\n').replace(/\f/g, ' ');
  const lower = asciiLower(html);
  const parts: string[] = [];
  let produced = 0; // units in `parts`
  let stopped = false;
  let newlines = 1; // trailing newlines in `parts`; the start counts as a line's start
  let lastIsSpace = false;
  let inHead = false;
  let pre = 0;
  const hidden = new Map<string, number>();
  let hiddenDepth = 0;
  // The elements open inside the outermost `<svg>` or `<math>`, itself the first; empty outside one.
  const drawing = new LabelStack();
  let root = ''; // the outermost one's name
  // The HTML elements open around it.
  const around = new OpenHtml();
  // Raw-text elements with no closing tag left in the email, so none is searched for twice.
  const unclosed = new Set<string>();
  // Quotes: the shown `<blockquote>`s open, and the counts at which each one that is a quote opened;
  // the div depths at which each open wrapper div began.
  let blockquotes = 0;
  const quoteBlocks: number[] = [];
  let divs = 0;
  const wrappers: number[] = [];
  // Per line of `parts`, the fewest quotes holding words on it; -1 while it has none.
  const lineDepths: number[] = [-1];

  const unhidden = () => hiddenDepth === 0 && drawing.size === 0;
  const shown = () => !inHead && unhidden();
  const push = (whole: string) => {
    let s = whole;
    if (s.length > budget - produced) {
      s = cutUnits(s, budget - produced);
      stopped = true;
    }
    if (s === '') return;
    parts.push(s);
    produced += s.length;
    const depth = quoteBlocks.length + wrappers.length;
    for (let from = 0; ; ) {
      const nl = s.indexOf('\n', from);
      const end = nl < 0 ? s.length : nl;
      const line = lineDepths.length - 1;
      const had = lineDepths[line] as number; // never empty: it starts with one line
      if (end > from) lineDepths[line] = had < 0 ? depth : Math.min(had, depth);
      if (nl < 0) break;
      lineDepths.push(-1);
      from = nl + 1;
    }
    let tail = 0;
    while (tail < s.length && s.charCodeAt(s.length - 1 - tail) === 0x0a) tail++;
    newlines = tail === s.length ? newlines + tail : tail;
    lastIsSpace = s.endsWith(' ');
  };
  const text = (raw: string) => {
    // Words in `<head>` end it, as in a browser: they are the body's first words.
    if (inHead && unhidden() && NOT_HTML_SPACE.test(raw)) inHead = false;
    if (!shown()) return;
    const clean = raw.replace(CONTROLS, '');
    if (pre > 0) {
      push(decodeEntities(clean));
      return;
    }
    let collapsed = clean.replace(HTML_SPACES, ' ');
    if (collapsed.startsWith(' ') && (lastIsSpace || newlines > 0)) collapsed = collapsed.slice(1);
    push(decodeEntities(collapsed));
  };
  // Whether a tag here is a foreign element's: in an integration point's content it is HTML's.
  const inForeign = () => drawing.endsWith(FOREIGN_ELEMENT);
  // A breakout: a browser closes the foreign elements open, out to the integration point they are
  // in if there is one, and reads the tag as HTML.
  const breakOut = () => {
    while (inForeign()) drawing.cutTo(drawing.size - 1);
  };
  // Whether a drawing that ended here by a guess may still be open in a browser.
  const mayHold = () => around.closes('svg') || around.closes('math');
  /**
   * Closes what is open in the drawing from `at` in. What a browser may still hold open then stays
   * open around the drawing: the HTML left unclosed in it, and with `guessed` the drawing itself, as
   * a browser may put the next one inside it, where this one's own end tag ends both.
   */
  const cut = (at: number, guessed: boolean) => {
    const [first, ...held] = drawing.cutTo(at) as [readonly string[], ...(readonly string[])[]];
    const html = held.filter((labels) => labels.includes(HTML_ELEMENT));
    for (const [name] of html) around.open(name as string);
    if (guessed || (html.length > 0 && !first.includes(HTML_ELEMENT))) around.open(root);
  };
  /**
   * Reads an end tag inside a drawing, and says whether it closed something in it. One naming an
   * element around the drawing ends it all, and is then read as HTML.
   */
  const closeInDrawing = (name: string): boolean => {
    const at = drawing.last(name);
    const point = drawing.last(POINT);
    if (at >= 0) {
      // HTML open in an integration point keeps in the end tags of plain foreign elements around it.
      const keptIn = at < point && drawing.last(HTML_ELEMENT) > at;
      if (!keptIn || FOREIGN.has(name) || INTEGRATION_POINTS.has(name) || reachesOut(name)) {
        cut(at, false);
      }
      return true;
    }
    if (name === 'p' || name === 'br') breakOut();
    else if ((point < 0 || reachesOut(name)) && around.closes(name)) {
      // A misnested one a browser may ignore; a `</form>` closes the form and not what it holds.
      cut(0, !around.endsWith(name) || name === 'form');
    }
    return false;
  };
  const breakTo = (count: number) => {
    if (shown() && newlines < count) push('\n'.repeat(count - newlines));
  };
  const blockFor = (name: string) => {
    if (name === 'br') {
      if (shown()) push('\n');
    } else if (PARAGRAPHS.has(name)) breakTo(2);
    else if (LINES.has(name)) breakTo(1);
    else if (CELLS.has(name) && shown() && !lastIsSpace && newlines === 0) push(' ');
  };

  let i = 0;
  while (i < html.length && !stopped) {
    const lt = html.indexOf('<', i);
    const stop = lt < 0 ? html.length : lt;
    if (stop > i) text(html.slice(i, stop));
    if (lt < 0 || stopped) break;
    i = lt;
    const next = html.charCodeAt(i + 1);

    if (next === BANG && html.startsWith('<!--', i)) {
      // A comment, `<!-->` and `<!--->` included; unclosed, it runs to the end.
      if (html.startsWith('<!-->', i)) i += 5;
      else if (html.startsWith('<!--->', i)) i += 6;
      else {
        const close = html.indexOf('-->', i + 4);
        if (close < 0) break;
        i = close + 3;
      }
      continue;
    }
    const closing = next === SLASH;
    const nameStart = closing ? i + 2 : i + 1;
    const first = html.charCodeAt(nameStart);
    if (next === BANG || next === QUESTION || (closing && !isAsciiLetter(first))) {
      // A doctype, a processing instruction, `</>` or `</ x>`: a bogus comment up to `>`.
      if (closing && Number.isNaN(first)) {
        text('</');
        break;
      }
      const gt = html.indexOf('>', i + 2);
      if (gt < 0) break;
      i = gt + 1;
      continue;
    }
    if (!isAsciiLetter(first)) {
      // `a < b`: a less-than sign, not a tag.
      text('<');
      i++;
      continue;
    }

    let nameEnd = nameStart;
    while (!endsName(lower.charCodeAt(nameEnd))) nameEnd++;
    const name = lower.slice(nameStart, nameEnd);
    const tag = scanTag(lower, nameEnd);
    if (tag.end < 0) break;
    i = tag.end + 1;
    const selfClosed = lower.charCodeAt(tag.end - 1) === SLASH;

    if (closing) {
      if (drawing.size > 0 && closeInDrawing(name)) continue;
      if (drawing.size === 0) around.close(name);
      if (name === 'head') inHead = false;
      else if (name === 'pre') pre = Math.max(0, pre - 1);
      const depth = hidden.get(name) ?? 0;
      if (depth > 0) {
        hidden.set(name, depth - 1);
        hiddenDepth--;
        continue;
      }
      blockFor(name);
      if (!shown()) continue;
      if (name === 'blockquote') {
        if (quoteBlocks[quoteBlocks.length - 1] === blockquotes) quoteBlocks.pop();
        blockquotes = Math.max(0, blockquotes - 1);
      } else if (name === 'div') {
        if (wrappers[wrappers.length - 1] === divs) wrappers.pop();
        divs = Math.max(0, divs - 1);
      }
      continue;
    }

    if (BREAKOUT.has(name)) breakOut();
    // In an integration point with no table of its own, a cell is the next one of the table around.
    const nextCell = drawing.last(POINT) >= 0 && !inForeign() && isTablePart(name);
    if (nextCell && drawing.last('table') < 0 && around.closes('table')) cut(0, true);
    if (inHead && !HEAD_CONTENT.has(name)) inHead = false;
    // A foreign `<title/>`, `<style/>` or `<script/>` holds nothing, as in a browser; in HTML, and in
    // an integration point's HTML, the `/` means nothing and the element is raw text to its close.
    if (RAW_TEXT.has(name) && (inForeign() || mayHold()) && selfClosed) continue;
    if (RAW_TEXT.has(name)) {
      const close = unclosed.has(name) ? -1 : closingTag(lower, name, i);
      if (close >= 0) {
        const end = scanTag(lower, close + name.length + 2).end;
        if (end < 0) break;
        i = end + 1;
        continue;
      }
      // With no close, a foreign one is an element like any other, and ends where the drawing does.
      if (!inForeign() && !mayHold()) break;
      unclosed.add(name);
    }
    if (name === 'head') {
      inHead = true;
      continue;
    }
    if (FOREIGN.has(name) && !inForeign()) {
      if (drawing.size === 0) root = name;
      if (!selfClosed) drawing.push(name, FOREIGN_ELEMENT, ROOTS[name as keyof typeof ROOTS]);
      continue;
    }
    if (drawing.size > 0) {
      // Nothing in a drawing shows, so all that matters here is what its end tags close.
      if (inForeign()) {
        const pointRoot = ROOTS[INTEGRATION_POINTS.get(name) as keyof typeof ROOTS];
        const isPoint =
          pointRoot !== undefined &&
          drawing.last(pointRoot) > drawing.last(pointRoot === ROOTS.svg ? ROOTS.math : ROOTS.svg);
        if (!selfClosed) drawing.push(name, isPoint ? POINT : FOREIGN_ELEMENT);
      } else if (staysOpen(name)) drawing.push(name, HTML_ELEMENT);
      continue;
    }
    if ((HIDDEN.has(name) || RAW_TEXT.has(name)) && mayHold()) {
      // Hidden whether or not a browser still holds that drawing open; if it does, only until what
      // would end the drawing, so read it as a piece of one.
      if (!selfClosed) drawing.push(name, FOREIGN_ELEMENT);
      continue;
    }
    around.open(name);
    if (HIDDEN.has(name)) {
      hidden.set(name, (hidden.get(name) ?? 0) + 1);
      hiddenDepth++;
      continue;
    }
    if (name === 'pre') pre++;
    blockFor(name);
    if (!shown()) continue;
    if (name === 'blockquote') {
      blockquotes++;
      if (isQuoteBlock(tag)) quoteBlocks.push(blockquotes);
    } else if (name === 'div') {
      divs++;
      if (isQuoteWrapper(tag.classValue)) wrappers.push(divs);
    }
  }

  // The body's one cleaning step (`cleanBodyText`), after every reference is decoded: a `&#x202E;`
  // is removed the same as a raw U+202E.
  // It removes characters, never a line break, so its lines are `lineDepths`' lines.
  const lines = cleanBodyText(parts.join(''))
    .split('\n')
    .map((line) => line.trim());
  // below[k]: the depth of the first line with words after line k, 0 when there is none.
  const below: number[] = new Array(lines.length);
  for (let k = lines.length - 1, next = 0; k >= 0; k--) {
    below[k] = next;
    if (lines[k] !== '') next = lineDepth(lineDepths, k);
  }
  const kept: string[] = [];
  let above = 0; // the depth of the last line with words
  let blank = true; // whether the last line kept is blank, or none is kept yet
  for (let k = 0; k < lines.length; k++) {
    const t = lines[k] as string;
    if (t !== '') {
      above = lineDepth(lineDepths, k);
      kept.push(`${QUOTE_PREFIXES[above] as string}${t}`);
      blank = false;
    } else if (!blank) {
      kept.push((QUOTE_PREFIXES[Math.min(above, below[k] as number)] as string).trimEnd());
      blank = true;
    }
  }
  return { text: kept.join('\n').trim(), stopped };
}
