/**
 * **New words and quoted history** (B06, plan §3.4). An emailed answer arrives with the thread
 * quoted under it. It is stored as it arrived; the console folds the quoted part, and when the body
 * must be cut the quoted tail goes first, so a cut never eats the new words in favor of old ones.
 * Conservative throughout: when unsure, everything is new.
 */

import { MAX_INBOUND_BODY_LENGTH } from '../textCaps';
import { cutUnits, unitCap } from './cut';

/** How far below a `From:` line a forwarded header block's other lines may sit. */
const HEADER_BLOCK_LINES = 5;

/** A line of a quote: `>` first, after any indent. */
function isQuote(line: string): boolean {
  return line.startsWith('>');
}

/** The length of the run of `-` and `_` at the start of `line` (or at its end, `fromEnd`). */
function ruleRun(line: string, fromEnd: boolean): number {
  let k = 0;
  while (k < line.length) {
    const c = line[fromEnd ? line.length - 1 - k : k];
    if (c !== '-' && c !== '_') break;
    k++;
  }
  return k;
}

/** The words between a line's leading and trailing rules, trimmed and lowercased. */
function between(line: string, lead: number): string {
  return line
    .slice(lead, line.length - ruleRun(line.slice(lead), true))
    .trim()
    .toLowerCase();
}

/** A rule above a forwarded block: `____` or `-----`, alone or around `Forwarded message`. */
function isRule(line: string): boolean {
  const lead = ruleRun(line, false);
  if (lead < 5) return false;
  const middle = between(line, lead);
  return middle === '' || middle === 'forwarded message' || middle === 'original message';
}

/** Outlook's `-----Original Message-----`, however many dashes (two at least, either side). */
function isOriginalMessage(line: string): boolean {
  const lead = ruleRun(line, false);
  return lead >= 2 && ruleRun(line, true) >= 2 && between(line, lead) === 'original message';
}

/**
 * `text` split at its first quote marker: `fresh` is everything before the marker's line, `quoted`
 * the line and everything after it, so `fresh + quoted === text` always. The markers:
 *
 * - an `On … wrote:` line (or `On …` wrapped onto a second line ending `wrote:`) followed, past any
 *   blank lines, by `>` lines that run to the end;
 * - a `>` line that begins a run of quoted (or blank) lines running to the end — so an answer
 *   written between the quoted lines keeps the whole message new;
 * - `-----Original Message-----`;
 * - a forwarded header block: a `From:` line with a `Sent:` or `Date:` line and a `To:` or
 *   `Subject:` line among the next few, starting at the `____` or `---------- Forwarded message
 *   ---------` rule just above it when there is one.
 *
 * When there is no marker, or nothing but whitespace precedes it, everything is fresh.
 */
export function splitQuoted(text: string): { fresh: string; quoted: string } {
  if (typeof text !== 'string') return { fresh: '', quoted: '' };
  const starts: number[] = [0];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  const lines = starts.map((s, k) =>
    text.slice(s, k + 1 < starts.length ? starts[k + 1] : text.length).trim(),
  );
  const n = lines.length;

  // quotedToEnd[k]: lines k… are all quotes or blank, and at least one is a quote.
  const quotedToEnd: boolean[] = new Array(n + 1).fill(false);
  let allQuoted = true;
  for (let k = n - 1; k >= 0; k--) {
    const line = lines[k] as string;
    if (line !== '' && !isQuote(line)) allQuoted = false;
    quotedToEnd[k] = allQuoted && (isQuote(line) || (quotedToEnd[k + 1] as boolean));
  }

  let marker = -1;
  for (let k = 0; k < n && marker < 0; k++) {
    const line = lines[k] as string;
    if (isQuote(line) && quotedToEnd[k]) marker = k;
    else if (line.startsWith('On ')) {
      const end = line.endsWith('wrote:')
        ? k
        : (lines[k + 1] ?? '').endsWith('wrote:')
          ? k + 1
          : -1;
      if (end >= 0 && quotedToEnd[end + 1]) marker = k;
    } else if (isOriginalMessage(line)) marker = k;
    else if (line.startsWith('From:') && isHeaderBlock(lines, k)) {
      marker = k > 0 && isRule(lines[k - 1] as string) ? k - 1 : k;
    }
  }

  if (marker < 0) return { fresh: text, quoted: '' };
  const cut = starts[marker] as number;
  const fresh = text.slice(0, cut);
  return fresh.trim() === '' ? { fresh: text, quoted: '' } : { fresh, quoted: text.slice(cut) };
}

/** Whether the lines after a `From:` line at `k` hold a date and a recipient or subject. */
function isHeaderBlock(lines: readonly string[], k: number): boolean {
  let dated = false;
  let addressed = false;
  for (let j = k + 1; j <= k + HEADER_BLOCK_LINES && j < lines.length; j++) {
    const line = lines[j] as string;
    if (line === '') break;
    if (line.startsWith('Sent:') || line.startsWith('Date:')) dated = true;
    if (line.startsWith('To:') || line.startsWith('Subject:')) addressed = true;
  }
  return dated && addressed;
}

/**
 * A body within `max` UTF-16 units, never splitting a surrogate pair, and whether anything was cut.
 * When it must cut, the quoted tail (see {@link splitQuoted}) goes first, from its end: the new words
 * are cut only once no quoted word is left.
 */
export function cutEmailBody(
  text: string,
  max: number = MAX_INBOUND_BODY_LENGTH,
): { body: string; cut: boolean } {
  const body = typeof text === 'string' ? text : '';
  const cap = unitCap(max);
  if (body.length <= cap) return { body, cut: false };
  const { fresh, quoted } = splitQuoted(body);
  if (fresh.length >= cap) return { body: cutUnits(fresh, cap), cut: true };
  return { body: fresh + cutUnits(quoted, cap - fresh.length), cut: true };
}
