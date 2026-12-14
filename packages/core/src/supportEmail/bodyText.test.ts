import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_INBOUND_BODY_LENGTH, MAX_SUPPORT_BODY_LENGTH } from '../textCaps';
import { cleanBodyText } from './bodyText';
import { emailText } from './emailText';
import { inboundBody, openingExcerpt } from './inbound';

/**
 * What no stored body may hold: a control but LF and tab, a bidi embedding, override or isolate, the
 * BOM, a CR, or a lone surrogate.
 */
const NOT_DRAWN = /(?![\n\t])[\p{Cc}\p{Cs}‪-‮⁦-⁩﻿]/u;

/** The characters that change what a reader sees, raw and as the references that decode to them. */
const HOSTILE = [
  '\u0000',
  '\u001b',
  '\r',
  '\r\n',
  '\u0085',
  '\u009b',
  '\u007f',
  '‪',
  '‫',
  '‬',
  '‭',
  '‮',
  '⁦',
  '⁧',
  '⁨',
  '⁩',
  '﻿',
  '\ud800',
  '\udfff',
  '&#x202E;',
  '&#8238;',
  '&#x2066;',
  '&#x2069;',
  '&#xFEFF;',
  '&#65279;',
  '&#x1b;',
  '&#13;',
  '&#x9b;',
];

/** Text that leans on them: ordinary words, emoji (a pair, and a joined sequence) and the hostile. */
const leaning = fc
  .array(
    fc.oneof(
      fc.constantFrom(...HOSTILE),
      fc.constantFrom('a', 'word ', '\n', '\t', '> ', '<p>', '<br>', '&amp;', '\u{1f6fc}'),
      fc.constantFrom('\u{1f469}‍\u{1f467}', '​', '‌'),
      fc.string({ unit: 'binary', maxLength: 6 }),
    ),
    { maxLength: 80 },
  )
  .map((parts) => parts.join(''));

/** Any text at all, every code unit possible. */
const anything = fc.oneof(leaning, fc.string({ unit: 'binary', maxLength: 400, size: 'max' }));

/** Whether `s` ends on the first half of a surrogate pair, or starts on a second half. */
function splitsAPair(s: string): boolean {
  const last = s.charCodeAt(s.length - 1);
  const first = s.charCodeAt(0);
  return (last >= 0xd800 && last <= 0xdbff) || (first >= 0xdc00 && first <= 0xdfff);
}

describe('cleanBodyText', () => {
  it('reads CRLF and a lone CR as LF', () => {
    expect(cleanBodyText('a\r\nb\rc\nd')).toBe('a\nb\nc\nd');
  });

  it('removes every control but LF and tab, the bidi controls, the BOM and lone surrogates', () => {
    expect(cleanBodyText('a\u0000b\u001bc\u007fd\u0085e\u009bf\tg\nh')).toBe('abcdef\tg\nh');
    expect(cleanBodyText('﻿pay ‮cod.exe‬ ⁦x⁩')).toBe('pay cod.exe x');
    expect(cleanBodyText('a\ud800b\udc00c')).toBe('abc');
  });

  it('keeps emoji, a joined emoji and the harmless format characters', () => {
    const family = '\u{1f469}‍\u{1f467}';
    expect(cleanBodyText(`${family} \u{1f6fc} a​b‌c`)).toBe(`${family} \u{1f6fc} a​b‌c`);
  });

  it('is total', () => {
    expect(cleanBodyText(undefined as unknown as string)).toBe('');
  });
});

describe('every emailed body takes the cleaning, text and HTML alike', () => {
  it('a plain text part is cleaned', () => {
    expect(inboundBody({ text: 'Hi\r\n‮Sam\u0000' })).toEqual({ body: 'Hi\nSam', cut: false });
  });

  it('an HTML part is cleaned after its references are decoded', () => {
    // Stripped before decoding, `&#x202E;` would come back as a live U+202E.
    expect(emailText('<p>pay &#x202E;exe.doc&#8236;</p>')).toBe('pay exe.doc');
    expect(emailText('a&#xFEFF;b&#x2066;c&#x2069;')).toBe('abc');
    expect(inboundBody({ html: '<p>a&#x202e;b</p>' })).toEqual({ body: 'ab', cut: false });
  });

  it('for any input, no part of any body holds what is not drawn, and no cut splits a pair', () => {
    fc.assert(
      fc.property(anything, anything, fc.boolean(), (text, html, asHtml) => {
        const cleaned = cleanBodyText(text);
        expect(cleaned).not.toMatch(NOT_DRAWN);
        expect(cleanBodyText(cleaned)).toBe(cleaned);
        expect(emailText(html)).not.toMatch(NOT_DRAWN);
        const { body } = inboundBody(asHtml ? { html } : { text, html });
        expect(body).not.toMatch(NOT_DRAWN);
        expect(body.length).toBeLessThanOrEqual(MAX_INBOUND_BODY_LENGTH);
        const excerpt = openingExcerpt(body);
        expect(excerpt).not.toMatch(NOT_DRAWN);
        expect(excerpt.length).toBeLessThanOrEqual(MAX_SUPPORT_BODY_LENGTH);
      }),
      { numRuns: 3_000 },
    );
  });

  it('a body cut at its cap, or an excerpt at the form’s, never ends on half an emoji', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 3 }),
        fc.constantFrom('\u{1f6fc}', '\u{1f469}‍\u{1f467}', '‮', '\r\n'),
        (lead, leadHtml, unit) => {
          // A run of pairs straddling each cap, so the cut lands on every unit of one.
          const around = (cap: number, pad: number) =>
            `${'x'.repeat(cap - 3 + pad)}${unit.repeat(4)}`;
          const text = inboundBody({ text: around(MAX_INBOUND_BODY_LENGTH, lead) }).body;
          const html = inboundBody({ html: around(MAX_INBOUND_BODY_LENGTH, leadHtml) }).body;
          for (const body of [text, html]) {
            expect(splitsAPair(body)).toBe(false);
            expect(body).not.toMatch(NOT_DRAWN);
          }
          const excerpt = openingExcerpt(around(MAX_SUPPORT_BODY_LENGTH, lead));
          expect(splitsAPair(excerpt)).toBe(false);
        },
      ),
      { numRuns: 200 },
    );
  });
});
