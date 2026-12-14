import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cutEmailBody, splitQuoted } from './quoted';

/** Any string, lone surrogates and every line ending included. */
const anyText = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 400, size: 'max' }),
  fc
    .array(
      fc.constantFrom(
        '> ',
        '>',
        'On x wrote:',
        'On x',
        'wrote:',
        '-----Original Message-----',
        'From: a',
        'Sent: b',
        'To: c',
        '_____',
        'hi',
        '',
        '\u{1f6fc}',
      ),
      { maxLength: 20 },
    )
    .chain((lines) => fc.constantFrom('\n', '\r\n').map((nl) => lines.join(nl))),
);

/** A line of new words: no marker can start with it. */
const freshLine = fc.string({
  unit: fc.constantFrom(...'abc xyz.,!?'),
  minLength: 1,
  maxLength: 30,
});

/** One of the replies a mail program writes under new words. */
const quoteBlock = fc.oneof(
  fc
    .array(fc.string({ unit: fc.constantFrom(...'abc >'), maxLength: 20 }), {
      minLength: 1,
      maxLength: 5,
    })
    .map((lines) =>
      [
        'On Sun, Dec 13, 2026 at 9:41 AM Sam <sam@example.com> wrote:',
        ...lines.map((l) => `> ${l}`),
      ].join('\n'),
    ),
  fc
    .array(freshLine, { maxLength: 5 })
    .map((lines) =>
      ['-----Original Message-----', 'From: Sam', 'Sent: today', ...lines].join('\n'),
    ),
  fc
    .array(freshLine, { maxLength: 5 })
    .map((lines) =>
      [
        '________________________________',
        'From: Sam',
        'Sent: today',
        'To: Gli',
        'Subject: x',
        '',
        ...lines,
      ].join('\n'),
    ),
);

const cap = fc.integer({ min: 0, max: 500 });

/** A few lines of new words, at least one of them more than whitespace. */
const freshLines = fc
  .array(freshLine, { minLength: 1, maxLength: 5 })
  .filter((lines) => lines.some((l) => l.trim() !== ''));

describe('splitQuoted', () => {
  it('loses nothing: fresh + quoted is the input, for any input', () => {
    fc.assert(
      fc.property(anyText, (text) => {
        const { fresh, quoted } = splitQuoted(text);
        expect(fresh + quoted).toBe(text);
        if (quoted !== '') expect(fresh.trim()).not.toBe('');
      }),
      { numRuns: 5_000 },
    );
  });

  it('finds the quote under new words', () => {
    fc.assert(
      fc.property(freshLines, quoteBlock, (lines, block) => {
        const fresh = `${lines.join('\n')}\n\n`;
        expect(splitQuoted(fresh + block)).toEqual({ fresh, quoted: block });
      }),
      { numRuns: 3_000 },
    );
  });
});

describe('cutEmailBody', () => {
  it('stays within the cap, is a prefix of the input, and says cut exactly when it cut', () => {
    fc.assert(
      fc.property(anyText, cap, (text, max) => {
        const { body, cut } = cutEmailBody(text, max);
        expect(body.length).toBeLessThanOrEqual(max);
        expect(text.startsWith(body)).toBe(true);
        expect(cut).toBe(body.length < text.length);
        if (cut) {
          // The cut never leaves the first half of a pair the input completed.
          const last = body.charCodeAt(body.length - 1);
          const next = text.charCodeAt(body.length);
          const high = last >= 0xd800 && last <= 0xdbff;
          const low = next >= 0xdc00 && next <= 0xdfff;
          expect(high && low).toBe(false);
        }
      }),
      { numRuns: 5_000 },
    );
  });

  it('never cuts the new words while quoted words remain: they survive whole when they fit', () => {
    fc.assert(
      fc.property(anyText, cap, (text, max) => {
        const { fresh, quoted } = splitQuoted(text);
        const { body } = cutEmailBody(text, max);
        if (fresh.length <= max) expect(body.startsWith(fresh)).toBe(true);
        else expect(body.length).toBeLessThanOrEqual(fresh.length);
        if (quoted !== '' && body.length > fresh.length) expect(body.startsWith(fresh)).toBe(true);
      }),
      { numRuns: 5_000 },
    );
  });

  it('keeps every new word of a real reply when the quote is what is too long', () => {
    fc.assert(
      fc.property(freshLines, quoteBlock, (lines, block) => {
        const fresh = `${lines.join('\n')}\n\n`;
        const { body, cut } = cutEmailBody(fresh + block, fresh.length + 3);
        expect(body.startsWith(fresh)).toBe(true);
        expect(cut).toBe(block.length > 3);
      }),
      { numRuns: 3_000 },
    );
  });
});

describe('splitQuoted and cutEmailBody stay linear on hostile input', () => {
  const MB = 1_000_000;
  const cases: Record<string, string> = {
    'one long rule': `new\n${'-'.repeat(MB)}x`,
    'rules on every line': 'new\n-----\n'.repeat(MB / 10),
    'quote lines with an answer at the end': `${'> q\n'.repeat(MB / 4)}answer`,
    'On lines': 'On x\n'.repeat(MB / 5),
    'From lines': 'From: a\n'.repeat(MB / 8),
    'blank lines': '\n'.repeat(MB),
  };

  for (const [what, input] of Object.entries(cases)) {
    it(what, () => {
      const started = performance.now();
      const { fresh, quoted } = splitQuoted(input);
      expect(fresh + quoted).toBe(input);
      cutEmailBody(input);
      expect(performance.now() - started).toBeLessThan(5_000);
    });
  }
});
