import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { STAFF_EXCERPT_MAX, staffExcerpt } from './staffExcerpt';
import { TOP_LEVEL_DOMAINS } from './topLevelDomains';

/**
 * Whether a word, read as the excerpt reads it (its trailing ellipsis off, NFKC, lowercase), holds
 * a host — labels joined by `.` or `。` — with any label past its first on the list. Written apart
 * from the excerpt's own, so the property checks the rule rather than the code.
 */
function holdsListedEnding(word: string): boolean {
  const form = word.replace(/…+$/u, '').normalize('NFKC').toLowerCase();
  const hosts = form.match(/[\p{L}\p{M}\p{N}-]+(?:[.\u3002][\p{L}\p{M}\p{N}-]+)+/gu) ?? [];
  return hosts.some((host) =>
    host
      .split(/[.\u3002]/u)
      .slice(1)
      .some((label) => TOP_LEVEL_DOMAINS.has(label)),
  );
}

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
        'co',
        'uk',
        'it',
        'zip',
        'рф',
        'xn--p1ai',
        'example',
        'html',
        '/x',
        ':80',
        '(',
        ')',
        "'s",
        'de',
        '3',
        'evil',
        '@',
        '＠',
        ' ',
        '\n',
        '\t',
        '\u00a0',
        '\u2028',
        '\u0000',
        '\u200b',
        '\u202e',
        '\u2066',
        '\ufeff',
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
        for (const word of out.split(' ')) expect(holdsListedEnding(word), word).toBe(false);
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

  it('the list alone decides an ending: word.<label> stays as typed for any label not on it', () => {
    const label = fc
      .stringMatching(/^[a-z0-9\u0430-\u044f][a-z0-9\u0430-\u044f-]{0,14}$/)
      .filter((l) => !TOP_LEVEL_DOMAINS.has(l));
    fc.assert(
      fc.property(label, (l) => {
        expect(staffExcerpt(`word.${l}`)).toBe(`word.${l}`);
      }),
      { numRuns: 2000 },
    );
  });

  it('and word.<label> is a link for every label on it', () => {
    for (const l of TOP_LEVEL_DOMAINS) expect(staffExcerpt(`word.${l}`), l).toBe('[link]');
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
