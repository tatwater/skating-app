import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_EMAIL_NAME_LENGTH } from '../textCaps';
import { parseEmailAddress } from './address';
import { decodeEncodedWords } from './encodedWords';

/** Everything that must never sit in a name a parse returns: controls, format characters, lone halves. */
const CONTROL = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u;
const AT = /[@\ufe6b\uff20]/u;

/** Any string, lone surrogates and controls included. */
const anyString = fc.string({ unit: 'binary', maxLength: 200, size: 'max' });

/** `s`'s bytes as one encoded word, in `B` or `Q`. */
function encode(s: string, enc: 'B' | 'Q'): string {
  const bytes = new TextEncoder().encode(s);
  if (enc === 'B') return `=?UTF-8?B?${btoa(String.fromCharCode(...bytes))}?=`;
  const text = [...bytes].map((b) => `=${b.toString(16).toUpperCase().padStart(2, '0')}`).join('');
  return `=?UTF-8?Q?${text}?=`;
}

/** A name a sender could write: any text, encoded in pieces or not, with junk words mixed in. */
const headerName = fc.oneof(
  anyString,
  fc
    .array(
      fc.oneof(
        fc
          .tuple(anyString, fc.constantFrom('B' as const, 'Q' as const))
          .map(([s, e]) => encode(s, e)),
        anyString,
        fc.constantFrom('=?', '?=', '=?UTF-8?B?', '=?x?Q?=ZZ?=', ' ', '"'),
      ),
      { maxLength: 6 },
    )
    .map((parts) => parts.join(' ')),
);

describe('a decoded name, for any input', () => {
  it('is never a control, format or surrogate character, never an address, and within the cap', () => {
    fc.assert(
      fc.property(headerName, (name) => {
        const parsed = parseEmailAddress(`${name} <sam@example.test>`);
        const got = parsed?.name ?? null;
        if (got === null) return;
        expect(got).not.toMatch(CONTROL);
        expect(got).not.toMatch(AT);
        expect(got.length).toBeGreaterThan(0);
        expect(got.length).toBeLessThanOrEqual(MAX_EMAIL_NAME_LENGTH);
        expect(got).toBe(got.trim());
      }),
      { numRuns: 3_000 },
    );
  });

  it('decoding never throws, and one encoded word of well-formed text reads back as that text', () => {
    const wellFormed = fc.string({ unit: 'grapheme', maxLength: 60 });
    fc.assert(
      fc.property(wellFormed, fc.constantFrom('B' as const, 'Q' as const), (s, enc) => {
        expect(decodeEncodedWords(encode(s, enc))).toBe(s);
      }),
      { numRuns: 2_000 },
    );
    fc.assert(
      fc.property(anyString, (s) => {
        decodeEncodedWords(s);
      }),
      { numRuns: 2_000 },
    );
  });
});
