/**
 * **An HTML email as plain text** (B06, plan §3.4; D433: emailed text is text). Used only when an
 * email has no `text` part. No parser dependency: one hand-written scan that a hostile message
 * cannot slow down (every search moves forward, and one that finds nothing ends the scan),
 * that drops what a reader never sees, and that decodes character references only after every tag
 * is gone — so the result is shown as text, and a `<b>` in it is just four characters.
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
import { decodeEntities } from './entities';

/** Elements whose content is raw text up to their closing tag; unclosed, the rest of the email is theirs. */
const RAW_TEXT = new Set(['script', 'style', 'title']);

/** Elements whose content is parsed but never shown; unclosed, the rest of the email is theirs. */
const HIDDEN = new Set(['template', 'noscript', 'svg', 'math']);

/** Foreign elements, where `/>` really does close the tag (`<svg/>` hides nothing after it). */
const FOREIGN = new Set(['svg', 'math']);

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
 * The index of the `>` that ends a tag whose attributes start at `from`, or -1. A quote opens a
 * value only right after `=` (as in HTML), and a `>` inside a quoted value does not end the tag.
 */
function endOfTag(html: string, from: number): number {
  let j = from;
  while (j < html.length) {
    const c = html.charCodeAt(j);
    if (c === GT) return j;
    j++;
    if (c !== EQUALS) continue;
    while (isHtmlSpace(html.charCodeAt(j))) j++;
    const q = html[j];
    if (q === '"' || q === "'") {
      const close = html.indexOf(q, j + 1);
      if (close < 0) return -1;
      j = close + 1;
    }
  }
  return -1;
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

/**
 * Whether a tag's attribute text (`attrs`, lowercased, between its name and its `>`) gives it one of
 * `classes`: the first `class` attribute only, as in HTML, its value split at whitespace. Linear in
 * `attrs`: every step moves forward.
 */
function hasClass(attrs: string, classes: ReadonlySet<string>): boolean {
  let j = 0;
  while (j < attrs.length) {
    const c = attrs.charCodeAt(j);
    if (isHtmlSpace(c) || c === SLASH || c === EQUALS) {
      j++;
      continue;
    }
    const start = j;
    while (j < attrs.length && !endsName(attrs.charCodeAt(j)) && attrs.charCodeAt(j) !== EQUALS)
      j++;
    const attr = attrs.slice(start, j);
    while (isHtmlSpace(attrs.charCodeAt(j))) j++;
    let value = '';
    if (attrs.charCodeAt(j) === EQUALS) {
      j++;
      while (isHtmlSpace(attrs.charCodeAt(j))) j++;
      const q = attrs[j];
      if (q === '"' || q === "'") {
        const close = attrs.indexOf(q, j + 1);
        const end = close < 0 ? attrs.length : close;
        value = attrs.slice(j + 1, end);
        j = end + 1;
      } else {
        const from = j;
        while (j < attrs.length && !isHtmlSpace(attrs.charCodeAt(j))) j++;
        value = attrs.slice(from, j);
      }
    }
    if (attr === 'class') return value.split(HTML_SPACES).some((c) => classes.has(c));
  }
  return false;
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
 * body's, as a browser shows them. In the text, control characters other than LF and tab are
 * removed, whitespace collapses as a browser collapses it (except inside `<pre>`), and then character
 * references are decoded (see `decodeEntities`). Then the whole takes the body's one cleaning step
 * (`cleanBodyText`), so nothing a reference decoded to can reorder or corrupt what staff read. Last,
 * every line is trimmed, runs of blank lines collapse to one, and the whole is trimmed.
 *
 * **Quotes.** A `<blockquote>`, or a div of a {@link QUOTE_WRAPPER_CLASSES} class, is a quote, and
 * quotes nest. A line's depth is how many quotes hold its words — the fewest, should a line hold
 * words from two depths, so a person's words never take a quote's mark; a blank line's, the shallower
 * of the lines with words around it. A line with words is prefixed `> ` per level, at most
 * {@link MAX_QUOTE_DEPTH}; a blank line inside a quote becomes its bare `>` marks (`>`, `> >`), as a
 * text part writes it. A quote opened or closed where nothing is shown (in a `<head>` or a hidden
 * element) changes nothing, and an unclosed one runs to the end, as it does in a browser.
 *
 * Total and linear on any string. Without its quote prefixes, never longer than its input; so with
 * them, never longer than its input plus `2 × MAX_QUOTE_DEPTH` per line. A tag, comment or raw-text
 * element left open at the end takes the rest of the email with it, as it would in a browser — so a
 * `<script` is never followed by its content in the result.
 */
export function emailText(input: string): string {
  if (typeof input !== 'string') return '';
  // A browser reads CR and CRLF as LF, and a form feed as a space; so does every step below.
  const html = input.replace(/\r\n?/g, '\n').replace(/\f/g, ' ');
  const lower = asciiLower(html);
  const parts: string[] = [];
  let newlines = 1; // trailing newlines in `parts`; the start counts as a line's start
  let lastIsSpace = false;
  let inHead = false;
  let pre = 0;
  const hidden = new Map<string, number>();
  let hiddenDepth = 0;
  // Quotes: open `<blockquote>`s, and the div depths at which each open wrapper div began.
  let blockquotes = 0;
  let divs = 0;
  const wrappers: number[] = [];
  // Per line of `parts`, the fewest quotes holding words on it; -1 while it has none.
  const lineDepths: number[] = [-1];

  const shown = () => !inHead && hiddenDepth === 0;
  const push = (s: string) => {
    if (s === '') return;
    parts.push(s);
    const depth = blockquotes + wrappers.length;
    for (let from = 0; ; ) {
      const nl = s.indexOf('\n', from);
      const end = nl < 0 ? s.length : nl;
      const line = lineDepths.length - 1;
      const had = lineDepths[line] as number;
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
    if (inHead && hiddenDepth === 0 && NOT_HTML_SPACE.test(raw)) inHead = false;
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
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    const stop = lt < 0 ? html.length : lt;
    if (stop > i) text(html.slice(i, stop));
    if (lt < 0) break;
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
    const gt = endOfTag(html, nameEnd);
    if (gt < 0) break;
    i = gt + 1;

    if (closing) {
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
      if (name === 'blockquote') blockquotes = Math.max(0, blockquotes - 1);
      else if (name === 'div') {
        if (wrappers[wrappers.length - 1] === divs) wrappers.pop();
        divs = Math.max(0, divs - 1);
      }
      continue;
    }

    if (inHead && !HEAD_CONTENT.has(name)) inHead = false;
    if (RAW_TEXT.has(name)) {
      const close = closingTag(lower, name, i);
      if (close < 0) break;
      const end = endOfTag(html, close + name.length + 2);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    if (name === 'head') {
      inHead = true;
      continue;
    }
    if (HIDDEN.has(name)) {
      if (FOREIGN.has(name) && html.charCodeAt(gt - 1) === SLASH) continue;
      hidden.set(name, (hidden.get(name) ?? 0) + 1);
      hiddenDepth++;
      continue;
    }
    if (name === 'pre') pre++;
    blockFor(name);
    if (!shown()) continue;
    if (name === 'blockquote') blockquotes++;
    else if (name === 'div') {
      divs++;
      if (hasClass(lower.slice(nameEnd, gt), QUOTE_WRAPPER_CLASSES)) wrappers.push(divs);
    }
  }

  // The body's one cleaning step (`cleanBodyText`), after every reference is decoded: a `&#x202E;`
  // is removed the same as a raw U+202E.
  // It removes characters, never a line break, so its lines are `lineDepths`' lines.
  const lines = cleanBodyText(parts.join(''))
    .split('\n')
    .map((line) => line.trim());
  const depthOf = (k: number) => Math.min(Math.max(0, lineDepths[k] as number), MAX_QUOTE_DEPTH);
  // below[k]: the depth of the first line with words after line k, 0 when there is none.
  const below: number[] = new Array(lines.length);
  for (let k = lines.length - 1, next = 0; k >= 0; k--) {
    below[k] = next;
    if (lines[k] !== '') next = depthOf(k);
  }
  const kept: string[] = [];
  let above = 0; // the depth of the last line with words
  let blank = true; // whether the last line kept is blank, or none is kept yet
  for (let k = 0; k < lines.length; k++) {
    const t = lines[k] as string;
    if (t !== '') {
      above = depthOf(k);
      kept.push(`${QUOTE_PREFIXES[above] as string}${t}`);
      blank = false;
    } else if (!blank) {
      kept.push((QUOTE_PREFIXES[Math.min(above, below[k] as number)] as string).trimEnd());
      blank = true;
    }
  }
  return kept.join('\n').trim();
}
