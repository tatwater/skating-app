import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  cutAtCharacter,
  EXCERPT_LINK,
  STAFF_EXCERPT_MAX,
  STAFF_EXCERPT_READ,
  staffExcerpt,
} from './staffExcerpt';
import { TOP_LEVEL_DOMAINS } from './topLevelDomains';

/** A text with every combining mark off. */
const bare = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');

/** The list's endings, bare, for a bare word's labels. */
const BARE_ENDINGS = new Set([...TOP_LEVEL_DOMAINS].map(bare));

/**
 * Whether a word, read as the excerpt reads it (its trailing ellipsis off, NFKC, lowercase), holds
 * a host — labels joined by `.` or `。` — with any label past its first on the list, as written or
 * with its marks off. Written apart from the excerpt's own, so the property checks the rule rather
 * than the code.
 */
function holdsListedEnding(word: string): boolean {
  const form = word.replace(/…+$/u, '').normalize('NFKC').toLowerCase();
  const host = /[\p{L}\p{M}\p{N}-]+(?:[.\u3002][\p{L}\p{M}\p{N}-]+)+/gu;
  return [
    [form, TOP_LEVEL_DOMAINS],
    [bare(form), BARE_ENDINGS],
  ].some(([f, endings]) =>
    ((f as string).match(host) ?? []).some((h) =>
      h
        .split(/[.\u3002]/u)
        .slice(1)
        .some((label) => (endings as ReadonlySet<string>).has(label)),
    ),
  );
}

/**
 * What an excerpt must never hold: a control, format or default-ignorable character (drawn as
 * nothing), or a lone surrogate half.
 */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;

/**
 * The digits in each run a phone number could be (digits, spaces, dashes, dots, parentheses and
 * slashes, full-width or not), for "no run of seven digits survives".
 */
function digitRuns(text: string): number[] {
  const runs = text.match(/[\p{Nd}(（][\p{Nd} \p{Pd}.()/．（）／]*/gu) ?? [];
  return runs.map((run) => (run.match(/\p{Nd}/gu) ?? []).length);
}

/** Characters drawn as nothing, and combining marks: what may hide inside a link. */
const HIDERS = [
  '\u00ad',
  '\u034f',
  '\u115f',
  '\u17b4',
  '\u180b',
  '\u180e',
  '\u200b',
  '\u2060',
  '\u3164',
  '\ufe0f',
  '\uffa0',
  '\u{e0100}',
  '\u{e01ef}',
  '\u0301',
  '\u0332',
  '\u20e3',
];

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
        '+1',
        '555',
        '-',
        '1234',
        '(',
        '/',
        '7',
        '５５５',
        '－',
        'tel:',
        'sms:',
        'callto:',
        ...HIDERS,
      ),
      { maxLength: 120 },
    )
    .map((parts) => parts.join('')),
);

describe('staffExcerpt (property)', () => {
  it('never holds a link, an address, a number or an unseen character, and never runs past the cap', () => {
    fc.assert(
      fc.property(hostile, (words) => {
        const out = staffExcerpt(words);
        for (const word of out.split(' ')) expect(holdsListedEnding(word), word).toBe(false);
        // Read as the excerpt reads a word: compatibility form, and that form with its marks off.
        const form = out.normalize('NFKC').toLowerCase();
        for (const f of [form, bare(form)]) {
          expect(f).not.toContain('://');
          expect(f).not.toContain('www.');
          expect(f).not.toContain('@');
          expect(f).not.toMatch(/(?:^|[^\p{L}\p{N}])(?:tel|sms|callto):/u);
        }
        for (const n of digitRuns(out)) expect(n).toBeLessThan(7);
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

  it('reads only the first part of a text: its excerpt is the excerpt of that part', () => {
    const long = fc.oneof(
      hostile,
      fc.tuple(hostile, hostile, hostile, hostile, hostile).map((parts) => parts.join('')),
    );
    fc.assert(
      fc.property(long, (words) => {
        expect(staffExcerpt(words)).toBe(staffExcerpt(cutAtCharacter(words, STAFF_EXCERPT_READ)));
      }),
      { numRuns: 1000 },
    );
  });

  it('a mark or an invisible character anywhere in word.<listed label> hides nothing', () => {
    const endings = [...TOP_LEVEL_DOMAINS];
    fc.assert(
      fc.property(
        fc.constantFrom(...endings),
        fc.constantFrom(...HIDERS),
        fc.nat(),
        (label, hider, at) => {
          const word = `word.${label}`;
          // Any position past the start: a mark first would sit on the space before the word.
          const cut = 1 + (at % word.length);
          expect(staffExcerpt(`${word.slice(0, cut)}${hider}${word.slice(cut)}`)).toBe(
            EXCERPT_LINK,
          );
        },
      ),
      { numRuns: 3000 },
    );
  });

  it('the list alone decides an ending: word.<label> stays as typed for any label not on it', () => {
    // Fewer than seven digits, or it is a number (and not this property's business).
    const label = fc
      .stringMatching(/^[a-z0-9\u0430-\u044f][a-z0-9\u0430-\u044f-]{0,14}$/)
      .filter((l) => !TOP_LEVEL_DOMAINS.has(l) && (l.match(/\d/g) ?? []).length < 7);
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
