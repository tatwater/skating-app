import { describe, expect, it } from 'vitest';
import { MAX_EMAIL_NAME_LENGTH } from '../textCaps';
import { parseEmailAddress } from './address';
import { decodeEncodedWords, MAX_ENCODED_HEADER_LENGTH } from './encodedWords';

/** `s` as one `B` word in UTF-8. */
const b64 = (s: string) =>
  `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(s)))}?=`;

/**
 * The byte `é` (0xE9) under names an object answers from its prototype, in both encodings: each must
 * be an unknown charset, not read as Latin-1.
 */
const INHERITED_CHARSET_WORDS = [
  'constructor',
  '__proto__',
  'toString',
  'hasOwnProperty',
  'valueOf',
].flatMap((name) => [`=?${name}?Q?=E9?=`, `=?${name}?B?6Q==?=`]);

describe('decodeEncodedWords', () => {
  it('leaves plain text exactly as it is, however long', () => {
    for (const s of ['Sam Skater', '', 'a=?b', 'What?= now', 'x'.repeat(10_000)]) {
      expect(decodeEncodedWords(s)).toBe(s);
    }
  });

  it('reads B and Q words, in any case of charset and encoding letter', () => {
    expect(decodeEncodedWords('=?UTF-8?B?U8OkbSBTa2F0ZXI=?=')).toBe('Säm Skater');
    expect(decodeEncodedWords('=?utf-8?b?U8OkbSBTa2F0ZXI=?=')).toBe('Säm Skater');
    expect(decodeEncodedWords('=?UTF-8?Q?S=C3=A4m_Skater?=')).toBe('Säm Skater');
    expect(decodeEncodedWords('=?utf-8?q?S=c3=a4m?=')).toBe('Säm');
    expect(decodeEncodedWords('=?ISO-8859-1?Q?Andr=E9?=')).toBe('André');
    expect(decodeEncodedWords('=?iso-8859-1?B?QW5kcuk=?=')).toBe('André');
    expect(decodeEncodedWords('=?US-ASCII?Q?Sam?=')).toBe('Sam');
    // RFC 2231's language suffix on the charset.
    expect(decodeEncodedWords('=?UTF-8*en?Q?Sam?=')).toBe('Sam');
    // Unpadded base64, as some programs write it.
    expect(decodeEncodedWords('=?UTF-8?B?U8OkbQ?=')).toBe('Säm');
    // The smallest three- and four-byte forms are not overlong.
    expect(decodeEncodedWords('=?UTF-8?Q?=E0=A0=80?=')).toBe('\u0800');
    expect(decodeEncodedWords('=?UTF-8?Q?=F0=90=80=80?=')).toBe('\u{10000}');
  });

  it('joins adjacent words with the whitespace between them dropped, and keeps text around them', () => {
    expect(decodeEncodedWords('=?UTF-8?Q?Sam?= =?UTF-8?Q?_Skater?=')).toBe('Sam Skater');
    expect(decodeEncodedWords('=?UTF-8?Q?Sam?=\r\n =?UTF-8?Q?_Lee?=')).toBe('Sam Lee');
    expect(decodeEncodedWords('Dr. =?UTF-8?Q?S=C3=A4m?= (Lake)')).toBe('Dr. Säm (Lake)');
    // A character split across two words still reads: one run of bytes.
    expect(decodeEncodedWords('=?UTF-8?Q?S=C3?= =?UTF-8?Q?=A4m?=')).toBe('Säm');
    // Words in two charsets, side by side.
    expect(decodeEncodedWords('=?ISO-8859-1?Q?Andr=E9?= =?UTF-8?Q?_S=C3=A4m?=')).toBe('André Säm');
  });

  it('answers null for any word it cannot read: never a half-decoded name', () => {
    for (const raw of [
      '=?KOI8-R?Q?abc?=', // a charset not read
      '=?UTF-8?X?abc?=', // no such encoding
      '=?UTF-8?B?U8Ok*bQ==?=', // not base64
      '=?UTF-8?B?U?=', // 1 mod 4
      '=?UTF-8?B?YWJj=?=', // padding the length doesn't call for
      '=?UTF-8?Q?S=C?=', // a cut escape
      '=?UTF-8?Q?S=ZZ?=', // not hex
      '=?UTF-8?Q?Andr\u00e9?=', // a raw 8-bit character in a Q word
      '=?UTF-8?Q?=C3?=', // a cut UTF-8 sequence
      '=?UTF-8?Q?=C0=AF?=', // an overlong form
      '=?UTF-8?Q?=E0=80=80?=', // overlong after an E0 lead: U+0000 in three bytes
      '=?UTF-8?Q?=E0=9F=BF?=', // the largest overlong three-byte form, U+07FF
      '=?UTF-8?Q?=F0=80=80=80?=', // overlong after an F0 lead: U+0000 in four bytes
      '=?UTF-8?Q?=F0=8F=BF=BF?=', // the largest overlong four-byte form, U+FFFF
      '=?UTF-8?Q?=ED=A0=80?=', // a surrogate
      '=?UTF-8?Q?=F4=90=80=80?=', // past U+10FFFF
      '=?US-ASCII?Q?=E9?=', // not ASCII
      'Sam =?UTF-8?Q?Lee?= =?bogus?=', // a good word beside one shaped like a word
      '=?UTF-8?Q?a?b?=', // a `?` in the text
      '=?UTF-8?Q?=C3?= and =?UTF-8?Q?a?=', // a cut sequence, then text before the next word
      '=?UTF-8?Q?=C3?= =?ISO-8859-1?Q?a?=', // a cut sequence, then a word in another charset
      'x =?bogus?= =?UTF-8?Q?a?=', // a word-shaped fragment before a good word
    ]) {
      expect(decodeEncodedWords(raw), raw).toBeNull();
    }
  });

  it('decodes nothing past its bound', () => {
    const word = '=?UTF-8?Q?a?=';
    const atBound = `${'a'.repeat(MAX_ENCODED_HEADER_LENGTH - word.length)}${word}`;
    expect(decodeEncodedWords(atBound)).toBe(
      `${'a'.repeat(MAX_ENCODED_HEADER_LENGTH - word.length)}a`,
    );
    expect(decodeEncodedWords(`a${atBound}`)).toBeNull();
  });

  it('never throws on a non-string', () => {
    expect(decodeEncodedWords(42 as unknown as string)).toBeNull();
  });

  // A stranger names the charset: one an object would answer from its prototype is still unknown.
  it.each(INHERITED_CHARSET_WORDS)('refuses an inherited name as a charset: %s', (word) => {
    expect(decodeEncodedWords(word)).toBeNull();
  });
});

describe('parseEmailAddress, with encoded names', () => {
  it('decodes a name before cleaning it', () => {
    expect(parseEmailAddress(`${b64('Säm Skater')} <sam@example.test>`)).toEqual({
      email: 'sam@example.test',
      name: 'Säm Skater',
    });
    expect(parseEmailAddress('"=?UTF-8?Q?S=C3=A4m?=" <sam@example.test>')?.name).toBe('Säm');
  });

  it('an encoded at sign is no name, judged after decoding', () => {
    expect(
      parseEmailAddress(`${b64('support@skate.report')} <evil@example.test>`)?.name,
    ).toBeNull();
    expect(
      parseEmailAddress('=?UTF-8?Q?help=40skate.report?= <evil@example.test>')?.name,
    ).toBeNull();
    expect(
      parseEmailAddress(`${b64('support\uff20skate.report')} <evil@example.test>`)?.name,
    ).toBeNull();
  });

  it('an encoded control or format character is removed, as a plain one is', () => {
    expect(parseEmailAddress(`${b64('Sam\u202eLee')} <sam@example.test>`)?.name).toBe('SamLee');
    expect(parseEmailAddress(`${b64('Sam\r\nBcc: x')} <sam@example.test>`)?.name).toBe(
      'Sam Bcc: x',
    );
    expect(parseEmailAddress(`${b64('\u200b\u202e')} <sam@example.test>`)?.name).toBeNull();
  });

  it('a name that cannot be decoded is no name; the address still reads', () => {
    expect(parseEmailAddress('=?KOI8-R?Q?abc?= <sam@example.test>')).toEqual({
      email: 'sam@example.test',
      name: null,
    });
  });

  it.each(INHERITED_CHARSET_WORDS)('a name in an inherited charset is no name: %s', (word) => {
    expect(parseEmailAddress(`${word} <sam@example.test>`)).toEqual({
      email: 'sam@example.test',
      name: null,
    });
  });

  it('a long decoded name is cut to the cap, as a plain one is', () => {
    const name = parseEmailAddress(`${b64('ä'.repeat(300))} <sam@example.test>`)?.name;
    expect(name).toBe('ä'.repeat(MAX_EMAIL_NAME_LENGTH));
  });
});
