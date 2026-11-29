import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_MENTION_SPELLING_LENGTH,
  MENTION_ROW_FIELDS,
  type MentionRow,
  mentionKey,
  mentionRowKey,
  mentionRowRefusal,
  nameKeyRows,
  suggestedSpelling,
  winterOf,
  winterWords,
} from './mentionCounts';

describe('mentionKey', () => {
  it.each([
    ['the Narrows', 'narrows'],
    ['The  Narrows', 'narrows'],
    ['Narrows', 'narrows'],
    ['Frenchman’s Cove', 'frenchmans cove'],
    ["Frenchman's Cove", 'frenchmans cove'],
    ['Saint Albans Bay', 'st albans bay'],
    ['St. Albans Bay', 'st albans bay'],
    ['  Lake Auburn ', 'lake auburn'],
    ['', ''],
  ])('%j → %j', (spelling, key) => {
    expect(mentionKey(spelling)).toBe(key);
  });

  it('is idempotent: a key keys to itself', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const k = mentionKey(s);
        expect(mentionKey(k)).toBe(k);
      }),
    );
  });
});

describe('winterOf', () => {
  it('runs July to June, by the UTC calendar', () => {
    expect(winterOf(Date.UTC(2026, 0, 15))).toBe(2025);
    expect(winterOf(Date.UTC(2025, 11, 31, 23, 59))).toBe(2025);
    expect(winterOf(Date.UTC(2025, 6, 1))).toBe(2025);
    expect(winterOf(Date.UTC(2025, 5, 30, 23, 59, 59))).toBe(2024);
  });

  it('every instant falls in the winter whose July starts at or before it', () => {
    fc.assert(
      fc.property(fc.integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2099, 0, 1) }), (ms) => {
        const w = winterOf(ms);
        expect(Date.UTC(w, 6, 1)).toBeLessThanOrEqual(ms);
        expect(ms).toBeLessThan(Date.UTC(w + 1, 6, 1));
      }),
    );
  });

  it('writes a winter as its two years', () => {
    expect(winterWords(2025)).toBe('2025–26');
    expect(winterWords(2099)).toBe('2099–00');
    expect(winterWords(2008)).toBe('2008–09');
  });
});

describe('suggestedSpelling — only a strict lead', () => {
  it('names the spelling with strictly the most', () => {
    expect(
      suggestedSpelling([
        { spelling: 'Lake Auburn', messages: 9 },
        { spelling: 'Auburn Lake', messages: 2 },
      ]),
    ).toBe('Lake Auburn');
  });

  it('names none on a tie for the most, with none, or with no messages', () => {
    expect(
      suggestedSpelling([
        { spelling: 'A', messages: 3 },
        { spelling: 'B', messages: 3 },
        { spelling: 'C', messages: 1 },
      ]),
    ).toBeNull();
    expect(suggestedSpelling([])).toBeNull();
    expect(suggestedSpelling([{ spelling: 'A', messages: 0 }])).toBeNull();
  });

  it('a tie below the lead still leaves the lead', () => {
    expect(
      suggestedSpelling([
        { spelling: 'C', messages: 1 },
        { spelling: 'A', messages: 4 },
        { spelling: 'B', messages: 1 },
      ]),
    ).toBe('A');
  });

  it('is the strict maximum, in any order', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ spelling: fc.string(), messages: fc.nat(20) }), { maxLength: 8 }),
        (counts) => {
          const got = suggestedSpelling(counts);
          const max = Math.max(0, ...counts.map((c) => c.messages));
          const leaders = counts.filter((c) => c.messages === max);
          if (max === 0 || leaders.length !== 1) expect(got).toBeNull();
          else expect(got).toBe(leaders[0]?.spelling);
        },
      ),
    );
  });
});

describe('mentionRowRefusal — counts only, each field its own shape', () => {
  const ok: MentionRow = {
    spellingKey: 'narrows',
    spelling: 'the Narrows',
    parentKey: 'mascoma lake',
    state: 'NH',
    winter: 2025,
    messages: 3,
  };

  it('accepts a row of the six fields', () => {
    expect(mentionRowRefusal(ok)).toBeNull();
    expect(Object.keys(ok).sort()).toEqual([...MENTION_ROW_FIELDS].sort());
  });

  it.each<[string, Partial<MentionRow> & Record<string, unknown>, string]>([
    ['a field beyond the counts', { subject: 'x' }, 'beyond the counts'],
    ['an empty spelling', { spelling: ' ', spellingKey: '' }, 'empty or too long'],
    [
      'a spelling past the cap',
      {
        spelling: 'a'.repeat(MAX_MENTION_SPELLING_LENGTH + 1),
        spellingKey: 'a'.repeat(MAX_MENTION_SPELLING_LENGTH + 1),
      },
      'empty or too long',
    ],
    ['a key that isn’t its spelling’s', { spellingKey: 'the narrows' }, 'isn’t its spelling’s'],
    ['a parent key not folded', { parentKey: 'Mascoma Lake' }, 'parent key'],
    ['a parent naming the spelling', { parentKey: 'narrows' }, 'parent key'],
    ['an empty state', { state: '' }, 'state'],
    ['a state past its cap', { state: 'x'.repeat(17) }, 'state'],
    ['a fractional winter', { winter: 2025.5 }, 'winter'],
    ['a winter out of range', { winter: 1900 }, 'winter'],
    ['a zero count', { messages: 0 }, 'count'],
    ['a fractional count', { messages: 1.5 }, 'count'],
  ])('refuses %s', (_name, patch, words) => {
    expect(mentionRowRefusal({ ...ok, ...patch } as MentionRow)).toContain(words);
  });

  it('keys a row by its four identity fields', () => {
    const recounted: MentionRow = { ...ok, messages: 9, spelling: 'Narrows' };
    expect(mentionRowKey(ok)).toBe(mentionRowKey(recounted));
    expect(mentionRowKey(ok)).not.toBe(mentionRowKey({ ...ok, winter: 2024 }));
  });
});

describe('a body’s folded name keys', () => {
  it('folds every name as the counts are keyed, once each, crossed with its states, sorted', () => {
    expect(
      nameKeyRows(
        ['The Narrows', 'narrows.', 'Hero’s Welcome', '  ', 'Heros Welcome'],
        ['VT', 'NH', 'VT', ''],
      ),
    ).toEqual([
      { key: 'heros welcome', state: 'NH' },
      { key: 'heros welcome', state: 'VT' },
      { key: 'narrows', state: 'NH' },
      { key: 'narrows', state: 'VT' },
    ]);
    expect(nameKeyRows(['Mud Pond'], [])).toEqual([]);
  });
});
