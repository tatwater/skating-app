import { describe, expect, it } from 'vitest';

import { PAIR_MAP_WORDS } from '../map/pairMapWords';
import { BAY_WORDS } from './Bays/bayWords';
import { DUPLICATE_WORDS, PAIR_FIELD_WORDS, PILL_WORDS } from './Duplicates/duplicateWords';

/**
 * **D3 over B01-7b's words**: no word the Duplicates and Orphan bays handlers or their maps say —
 * the boards' and the invented, every function called — may say or imply anything about the ice
 * (core's banned stems, as `corpusFacts.test.ts` holds them), and none carries a decision number or a
 * section mark (no review-only text on a screen).
 */

const BANNED =
  /\bice\b|\bsafe|unsafe|skat(e)?able|good to go|all clear|predict|forecast|thick|thin\b|solid|frozen|freez|danger|hazard|risk|caution|warn/i;
const REVIEW_ONLY = /\bD\d{2,}\b|§|B01|PLACEHOLDER/;

/** Every string a words table holds, its functions called with sample arguments. */
function strings(table: unknown): string[] {
  if (typeof table === 'string') return [table];
  if (typeof table === 'function') {
    const out: string[] = [];
    for (const args of [
      ['Newfound Lake', 'Hebron Bay'],
      [2, 14],
      [1, false],
      [0, true],
      ['A', 'B'],
    ]) {
      try {
        out.push(...strings((table as (...a: unknown[]) => unknown)(...args)));
      } catch {
        // A sample that doesn't fit: the next one will.
      }
    }
    return out;
  }
  if (table !== null && typeof table === 'object') return Object.values(table).flatMap(strings);
  return [];
}

describe('B01-7b’s words', () => {
  const all = [
    ...strings(DUPLICATE_WORDS),
    ...strings(PILL_WORDS),
    ...strings(PAIR_FIELD_WORDS),
    ...strings(BAY_WORDS),
    ...strings(PAIR_MAP_WORDS),
  ];

  it('are many, every table read', () => {
    expect(all.length).toBeGreaterThan(100);
  });

  it.each(all)('“%s” says nothing about the ice, and nothing for review only', (words) => {
    expect(words).not.toMatch(BANNED);
    expect(words).not.toMatch(REVIEW_ONLY);
  });
});
