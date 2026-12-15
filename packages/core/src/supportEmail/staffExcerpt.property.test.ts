import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { STAFF_EXCERPT_MAX, staffExcerpt } from './staffExcerpt';

/** What an excerpt must never hold: a control or format character, or a lone surrogate half. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Cs}]/u;

/** Any string, with link, address, whitespace and unseen pieces dense in it. */
const hostile = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 600, size: 'max' }),
  fc
    .array(
      fc.constantFrom(
        'http',
        's',
        '://',
        '：／／',
        'www.',
        'ｗｗｗ．',
        '.',
        '。',
        '．',
        'com',
        'de',
        '3',
        'evil',
        '@',
        '＠',
        ' ',
        '\n',
        '\t',
        ' ',
        ' ',
        '\u0000',
        '​',
        '‮',
        '⁦',
        '﻿',
        '\ud800',
        '\udc00',
        '😀',
        '🇨',
        '🇦',
        '🏽',
        '́',
        '️',
        '…',
        'x'.repeat(30),
        'word ',
        '10.0.0.1',
      ),
      { maxLength: 120 },
    )
    .map((parts) => parts.join('')),
);

describe('staffExcerpt (property)', () => {
  it('never holds a link, an address or an unseen character, and never runs past the cap', () => {
    fc.assert(
      fc.property(hostile, (words) => {
        const out = staffExcerpt(words);
        expect(out).not.toContain('://');
        expect(out.toLowerCase()).not.toContain('www.');
        expect(out).not.toContain('@');
        expect(out).not.toMatch(UNSEEN);
        // The ellipsis is inside the cap, so this is stronger than "the cap plus an ellipsis".
        expect(out.length).toBeLessThanOrEqual(STAFF_EXCERPT_MAX);
        expect(out.trim()).toBe(out);
        expect(out).not.toBe('');
      }),
      { numRuns: 2000 },
    );
  });

  it('changes nothing when run again on its own output', () => {
    fc.assert(
      fc.property(hostile, (words) => {
        const out = staffExcerpt(words);
        expect(staffExcerpt(out)).toBe(out);
      }),
      { numRuns: 2000 },
    );
  });

  it('keeps a short clean text exactly as typed', () => {
    const word = fc.stringMatching(/^[a-z]{1,12}$/);
    fc.assert(
      fc.property(fc.array(word, { minLength: 1, maxLength: 12 }), (words) => {
        const text = words.join(' ');
        expect(staffExcerpt(text)).toBe(text);
      }),
    );
  });
});
