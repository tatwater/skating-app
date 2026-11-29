import { describe, expect, test } from 'vitest';
import { D3_MUST_CATCH, D3_MUST_PASS, d3Banned } from './d3Words';
import * as words from './passWords';

/**
 * D3: no word here may speak of the ice, its condition, or a prediction — held to the one list
 * (`d3Words.ts`), as every pass module's sentences are (`packages/guards`' `passWordsD3.test.ts`).
 */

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
      expect(d3Banned(value), `${name}: ${value}`).toBeNull();
    }
  });

  test('the one list catches what D3 bans, and passes what it doesn’t', () => {
    for (const bad of D3_MUST_CATCH) expect(d3Banned(bad), bad).not.toBeNull();
    for (const fine of D3_MUST_PASS) expect(d3Banned(fine), fine).toBeNull();
  });
});
