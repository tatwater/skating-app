import { describe, expect, test } from 'vitest';
import * as words from './passWords';

/** D3: no word here may speak of the ice, its condition, or a prediction (the banned stems, GR50). */
const BANNED =
  /\b(safe|skat|ice\b|thick|solid|good to go|open water|conditions?|clear|expected|due|forms?|will)\b/i;

describe('the pass’s shared words (B01-7d, GR50)', () => {
  test('name the pass as D301 does', () => {
    expect(words.PASS_NAME).toBe('Pre-Season Pass');
  });

  test('say what was reported, never what forms', () => {
    expect(words.PATTERN_NOTE_PLACEHOLDER).toMatch(/Reported/);
  });

  test('carry no banned stem (D3)', () => {
    for (const [name, value] of Object.entries(words)) {
      expect(typeof value, name).toBe('string');
      expect(value, name).not.toMatch(BANNED);
    }
  });
});
