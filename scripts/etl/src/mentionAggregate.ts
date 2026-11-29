/**
 * **The email mention counts' aggregate** (B01-7c, GR27, GR29, D325) — the pure half of
 * `load-mentions`: the inventory's lines (`mentions.jsonl`, the per-message extraction) in, rows of
 * counts out, by spelling, parent, state and winter. **Counts only (L5a):** a line is read for its
 * date and its mentions' spelling, state and parent body, and nothing else — never its text, subject,
 * sender, id or a mention's evidence — and a row carries exactly core's `MENTION_ROW_FIELDS`
 * ({@link toPayload} is the only way a row leaves). A message is told apart by its line, never by
 * its id, and counted once per row it has a mention in.
 *
 * Nothing here says or implies anything about the ice (D3).
 */

import { createHash } from 'node:crypto';
import {
  MAX_MENTION_SPELLING_LENGTH,
  MAX_MENTION_STATE_LENGTH,
  MENTION_ROW_FIELDS,
  type MentionRow,
  mentionKey,
  mentionRowKey,
  winterOf,
} from '@skating/core';

/**
 * The rows one `mentionCounts:importBatch` call carries: a quarter of the server's cap, four times
 * under the backend's refusal (a batch of re-stamps, ~2,040 rows).
 */
export const MENTION_BATCH = 500;

/** What one line yields, read field by field: its winter and its mentions' three facts. */
type LineFacts = {
  winter: number;
  mentions: { spelling: string; state: string; parent: string }[];
};

/** What the aggregate says it did — counts only, never a name. */
export type MentionReport = {
  /** Lines read (each one message). */
  lines: number;
  /** Lines passed over: not JSON, no readable date, or no mentions list. */
  linesSkipped: number;
  /** Messages with at least one mention counted. */
  messages: number;
  /** Mentions counted. */
  mentions: number;
  /** Mentions passed over: an empty or too-long spelling, or no usable state. */
  mentionsSkipped: number;
  /** Rows out: one per spelling key, parent key, state and winter. */
  rows: number;
  /** Distinct spelling keys. */
  spellings: number;
  /** The rows' messages summed (a message counts once per row it is in). */
  rowMessages: number;
  /** The first and last winter with a message; `null` with none. */
  firstWinter: number | null;
  lastWinter: number | null;
  /** Messages by winter, oldest first. */
  byWinter: { winter: number; messages: number }[];
};

/** A trimmed string with its inner spacing collapsed, or `''` for anything else. */
const clean = (value: unknown): string =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';

/** One line's facts, read field by field — `null` when it can't be counted. */
export function lineFacts(line: string): LineFacts | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object') return null;
  const { date, mentions } = parsed as { date?: unknown; mentions?: unknown };
  const at = typeof date === 'string' ? Date.parse(date) : Number.NaN;
  if (!Number.isFinite(at) || !Array.isArray(mentions)) return null;
  return {
    winter: winterOf(at),
    mentions: mentions.map((m) => {
      const { name, state, parentBody } = (m ?? {}) as Record<string, unknown>;
      return { spelling: clean(name), state: clean(state), parent: clean(parentBody) };
    }),
  };
}

/** The spelling most often written for each key: the most frequent, ties to the first in order. */
function spellingsByKey(counts: Map<string, Map<string, number>>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, written] of counts) {
    const best = [...written.entries()].sort(
      (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
    )[0];
    if (best) out.set(key, best[0]);
  }
  return out;
}

/**
 * **The inventory's lines, aggregated**: one row per spelling key, parent key (`''` for none, or the
 * spelling itself), state and winter, its messages counted once each — sorted by its key, so the
 * same inventory always gives the same rows.
 */
export function aggregateMentions(lines: readonly string[]): {
  rows: MentionRow[];
  report: MentionReport;
} {
  const report: MentionReport = {
    lines: 0,
    linesSkipped: 0,
    messages: 0,
    mentions: 0,
    mentionsSkipped: 0,
    rows: 0,
    spellings: 0,
    rowMessages: 0,
    firstWinter: null,
    lastWinter: null,
    byWinter: [],
  };
  const messagesByRow = new Map<
    string,
    { key: Omit<MentionRow, 'spelling' | 'messages'>; lines: Set<number> }
  >();
  const written = new Map<string, Map<string, number>>();
  const byWinter = new Map<number, number>();
  lines.forEach((line, index) => {
    if (line.trim() === '') return;
    report.lines++;
    const facts = lineFacts(line);
    if (facts === null) {
      report.linesSkipped++;
      return;
    }
    let counted = false;
    for (const m of facts.mentions) {
      const spellingKey = mentionKey(m.spelling);
      if (
        spellingKey === '' ||
        m.spelling.length > MAX_MENTION_SPELLING_LENGTH ||
        m.state === '' ||
        m.state.length > MAX_MENTION_STATE_LENGTH
      ) {
        report.mentionsSkipped++;
        continue;
      }
      report.mentions++;
      counted = true;
      const parent = mentionKey(m.parent);
      const key = {
        spellingKey,
        parentKey: parent === spellingKey ? '' : parent,
        state: m.state,
        winter: facts.winter,
      };
      const id = mentionRowKey(key);
      const held = messagesByRow.get(id) ?? { key, lines: new Set<number>() };
      held.lines.add(index);
      messagesByRow.set(id, held);
      const forms = written.get(spellingKey) ?? new Map<string, number>();
      forms.set(m.spelling, (forms.get(m.spelling) ?? 0) + 1);
      written.set(spellingKey, forms);
    }
    if (counted) {
      report.messages++;
      byWinter.set(facts.winter, (byWinter.get(facts.winter) ?? 0) + 1);
    }
  });
  const spelling = spellingsByKey(written);
  const rows: MentionRow[] = [...messagesByRow.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([, { key, lines: held }]) => ({
      ...key,
      spelling: spelling.get(key.spellingKey) as string,
      messages: held.size,
    }));
  const winters = [...byWinter.keys()].sort((a, b) => a - b);
  report.rows = rows.length;
  report.spellings = spelling.size;
  report.rowMessages = rows.reduce((n, r) => n + r.messages, 0);
  report.firstWinter = winters[0] ?? null;
  report.lastWinter = winters.at(-1) ?? null;
  report.byWinter = winters.map((winter) => ({ winter, messages: byWinter.get(winter) ?? 0 }));
  return { rows, report };
}

/**
 * **A row as it is sent**: exactly core's `MENTION_ROW_FIELDS`, picked one by one — the one way a row
 * leaves the loader, so nothing beyond the counts can ride along.
 */
export function toPayload(row: MentionRow): MentionRow {
  const out: Record<string, unknown> = {};
  for (const field of MENTION_ROW_FIELDS) out[field] = row[field];
  return out as MentionRow;
}

/** The rows in batches of at most `size`. */
export function batchesOf<T>(rows: readonly T[], size = MENTION_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/**
 * **A load's id, from its rows** (`mentions-` and a short hash of the payload): the same inventory is
 * the same load, so loading it twice writes nothing the second time.
 */
export function loadIdOf(rows: readonly MentionRow[]): string {
  const hash = createHash('sha256')
    .update(JSON.stringify(rows.map(toPayload)))
    .digest('hex');
  return `mentions-${hash.slice(0, 16)}`;
}
