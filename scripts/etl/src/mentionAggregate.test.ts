/**
 * The email mention counts' aggregate (B01-7c, GR27, L5a): fixture lines in `mentions.jsonl`'s shape
 * with invented names and text — never the real inventory. Winters by July; a message counted once
 * per spelling key, parent and state; and nothing of a message but the counts leaves.
 */

import { MENTION_ROW_FIELDS, mentionRowRefusal } from '@skating/core';
import { describe, expect, it } from 'vitest';
import {
  aggregateMentions,
  batchesOf,
  lineFacts,
  loadIdOf,
  MENTION_BATCH,
  toPayload,
} from './mentionAggregate';

/** The words a fixture's private fields carry: none may appear in anything the aggregate returns. */
const SECRET = {
  id: '<fixture-message-id-41@example.invalid>',
  subject: 'Fixture subject about Zebra Mussel Cove',
  evidence: 'fixture evidence sentence that must never leave',
  town: 'Fixtureville',
  sender: 'fixture sender',
};

function line(date: string, mentions: Record<string, unknown>[]): string {
  return JSON.stringify({
    message_id: SECRET.id,
    date,
    subject: SECRET.subject,
    groups: ['fixture-group'],
    had_thread_context: false,
    from: SECRET.sender,
    mentions: mentions.map((m) => ({
      canonicalName: 'Canonical Fixture',
      kind: 'bay',
      role: 'skated',
      evidence: SECRET.evidence,
      town: SECRET.town,
      ...m,
    })),
    usage: { input_tokens: 1 },
    model: 'fixture-model',
  });
}

describe('lineFacts', () => {
  it('reads the date and each mention’s spelling, state and parent — nothing else', () => {
    const facts = lineFacts(
      line('2026-01-15T09:00:00-05:00', [
        { name: '  the   Narrows ', state: 'NH', parentBody: 'Mascoma Lake' },
      ]),
    );
    expect(facts).toEqual({
      winter: 2025,
      mentions: [{ spelling: 'the Narrows', state: 'NH', parent: 'Mascoma Lake' }],
    });
    expect(JSON.stringify(facts)).not.toMatch(/fixture/i);
  });

  it('passes over a line that isn’t JSON, has no readable date or no mentions list', () => {
    expect(lineFacts('not json')).toBeNull();
    expect(lineFacts('null')).toBeNull();
    expect(lineFacts(JSON.stringify({ date: 'someday', mentions: [] }))).toBeNull();
    expect(lineFacts(JSON.stringify({ date: '2026-01-01T00:00:00Z' }))).toBeNull();
    expect(lineFacts(JSON.stringify({ date: '2026-01-01T00:00:00Z', mentions: [null] }))).toEqual({
      winter: 2025,
      mentions: [{ spelling: '', state: '', parent: '' }],
    });
  });
});

describe('aggregateMentions', () => {
  const lines = [
    // Winter 2024 (Feb 2025): the Narrows twice in one message, under one parent and state.
    line('2025-02-01T12:00:00Z', [
      { name: 'the Narrows', state: 'NH', parentBody: 'Mascoma Lake' },
      { name: 'Narrows', state: 'NH', parentBody: 'Mascoma Lake' },
      { name: 'Gull Ledge', state: 'VT' },
    ]),
    // Winter 2025 (Dec 2025, and the turn of July).
    line('2025-12-20T12:00:00Z', [
      { name: 'the Narrows', state: 'NH', parentBody: 'Mascoma Lake' },
    ]),
    line('2025-07-01T00:00:00Z', [
      { name: 'The Narrows', state: 'NH', parentBody: 'Mascoma Lake' },
    ]),
    line('2025-06-30T23:59:00Z', [{ name: 'Gull Ledge', state: 'VT' }]),
    // A lake named with itself as parent: no parent.
    line('2026-01-02T12:00:00Z', [{ name: 'Lake One', state: 'VT', parentBody: 'lake one' }]),
    // A mention that can't be counted: no state, a spelling too long, none at all.
    line('2026-01-03T12:00:00Z', [
      { name: 'Hero Point' },
      { name: 'x'.repeat(200), state: 'VT' },
      { name: '  ', state: 'VT' },
    ]),
    '',
    'garbage',
  ];
  const { rows, report } = aggregateMentions(lines);

  it('counts a message once per spelling key, parent, state and winter, by July', () => {
    expect(rows.map((r) => [r.spellingKey, r.parentKey, r.state, r.winter, r.messages])).toEqual([
      ['gull ledge', '', 'VT', 2024, 2],
      ['lake one', '', 'VT', 2025, 1],
      ['narrows', 'mascoma lake', 'NH', 2024, 1],
      ['narrows', 'mascoma lake', 'NH', 2025, 2],
    ]);
  });

  it('keeps each key’s spelling as most often written', () => {
    const narrows = rows.filter((r) => r.spellingKey === 'narrows');
    expect(new Set(narrows.map((r) => r.spelling))).toEqual(new Set(['the Narrows']));
  });

  it('every row is one the server takes: counts only, its key its spelling’s', () => {
    for (const r of rows) {
      expect(mentionRowRefusal(r)).toBeNull();
      expect(Object.keys(r).sort()).toEqual([...MENTION_ROW_FIELDS].sort());
    }
  });

  it('reports counts only', () => {
    expect(report).toEqual({
      lines: 7,
      linesSkipped: 1,
      messages: 5,
      mentions: 7,
      mentionsSkipped: 3,
      rows: 4,
      spellings: 3,
      rowMessages: 6,
      firstWinter: 2024,
      lastWinter: 2025,
      byWinter: [
        { winter: 2024, messages: 2 },
        { winter: 2025, messages: 3 },
      ],
    });
  });

  it('nothing of a message but the counts leaves: no text, subject, sender, id or date', () => {
    const out = JSON.stringify({ rows, report, payload: rows.map(toPayload) });
    for (const secret of Object.values(SECRET)) expect(out).not.toContain(secret);
    expect(out).not.toMatch(/2025-02-01|evidence|subject|message_id|fixture/i);
  });

  it('an empty inventory is no rows and no winters', () => {
    expect(aggregateMentions([])).toMatchObject({
      rows: [],
      report: { rows: 0, firstWinter: null, lastWinter: null, byWinter: [] },
    });
  });
});

describe('the payload, the batches and the load id', () => {
  it('a payload row carries exactly the count fields, whatever the row holds', () => {
    const row = {
      spellingKey: 'gull ledge',
      spelling: 'Gull Ledge',
      parentKey: '',
      state: 'VT',
      winter: 2025,
      messages: 2,
      evidence: SECRET.evidence,
      subject: SECRET.subject,
      message_id: SECRET.id,
      date: '2026-01-01',
    };
    expect(Object.keys(toPayload(row)).sort()).toEqual([...MENTION_ROW_FIELDS].sort());
  });

  it('batches at the loader’s size', () => {
    const rows = Array.from({ length: MENTION_BATCH * 2 + 1 }, (_, i) => i);
    expect(batchesOf(rows).map((b) => b.length)).toEqual([MENTION_BATCH, MENTION_BATCH, 1]);
    expect(batchesOf([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
  });

  it('names a load by its content: the same rows, the same id', () => {
    const { rows } = aggregateMentions([
      line('2026-01-01T00:00:00Z', [{ name: 'Gull Ledge', state: 'VT' }]),
    ]);
    expect(loadIdOf(rows)).toMatch(/^mentions-[0-9a-f]{16}$/);
    expect(loadIdOf(rows)).toBe(loadIdOf(structuredClone(rows)));
    expect(loadIdOf(rows)).not.toBe(loadIdOf([{ ...(rows[0] as (typeof rows)[0]), messages: 2 }]));
  });
});
