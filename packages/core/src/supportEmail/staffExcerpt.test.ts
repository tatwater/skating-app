import { describe, expect, it } from 'vitest';
import {
  cutAtCharacter,
  EXCERPT_ADDRESS,
  EXCERPT_EMPTY,
  EXCERPT_LINK,
  STAFF_EXCERPT_MAX,
  staffExcerpt,
} from './staffExcerpt';
import { TOP_LEVEL_DOMAINS } from './topLevelDomains';

describe('staffExcerpt', () => {
  it('keeps plain words as typed', () => {
    expect(staffExcerpt('The map froze when I opened the lake sheet.')).toBe(
      'The map froze when I opened the lake sheet.',
    );
  });

  it('turns every run of whitespace into one space and trims the ends', () => {
    expect(staffExcerpt('  Line one\r\n\r\nline\ttwo\u2028three\u00a0four  ')).toBe(
      'Line one line two three four',
    );
  });

  it('removes control, format and bidi characters rather than spacing them', () => {
    expect(staffExcerpt('Hi\u0000 the\u200b\u200dre \u202egnirts\u202c ok\u0085')).toBe(
      'Hi there gnirts ok',
    );
    expect(staffExcerpt('a\ud800b')).toBe('ab');
  });

  it('replaces a word that holds a scheme or www., whole and with its punctuation', () => {
    expect(staffExcerpt('see (https://evil.example/x?y=1), then')).toBe(`see ${EXCERPT_LINK} then`);
    expect(staffExcerpt('ftp://a and WWW.Example')).toBe(`${EXCERPT_LINK} and ${EXCERPT_LINK}`);
  });

  it('replaces a host on a registered ending, international ones and IPv4 addresses', () => {
    expect(staffExcerpt('go to evil.com now')).toBe(`go to ${EXCERPT_LINK} now`);
    expect(staffExcerpt('bit.ly/abc')).toBe(EXCERPT_LINK);
    expect(staffExcerpt('evil\u3002com')).toBe(EXCERPT_LINK);
    expect(staffExcerpt('10.0.0.1:8080')).toBe(EXCERPT_LINK);
  });

  describe('the list of top-level domains decides an ending', () => {
    // Every case below is asserted from the data, not assumed: `TOP_LEVEL_DOMAINS` holds the ending
    // or it doesn't (`topLevelDomains.test.ts` pins the ones that matter).
    it.each([
      'example.com',
      'EXAMPLE.COM',
      'example.com/win',
      'example.com.',
      '(example.co.uk)',
      'sub.example.io',
      'example.com:8080?x=1',
      'пример.рф',
      'пример.xn--p1ai',
      'пример．рф',
      'example．com',
      'example\uff61com',
    ])('replaces %s', (word) => {
      expect(staffExcerpt(`see ${word} now`)).toBe(`see ${EXCERPT_LINK} now`);
    });

    it.each(['index.html', 'photo.jpg', 'report.pdf', 'notes.txt', 'v1.2', 'e.g.', 'a.m.', 'U.S.'])(
      'keeps %s as written: its ending is not on the list',
      (word) => {
        for (const label of word.toLowerCase().split('.').slice(1)) {
          expect(TOP_LEVEL_DOMAINS.has(label)).toBe(false);
        }
        expect(staffExcerpt(`see ${word} now`)).toBe(`see ${word} now`);
      },
    );

    it("replaces lake.It's: `.it` is a real ending (Italy), so a missing space reads as a link", () => {
      expect(TOP_LEVEL_DOMAINS.has('it')).toBe(true);
      expect(staffExcerpt("the lake.It's thin")).toBe(`the ${EXCERPT_LINK} thin`);
    });

    it.each(['file.zip', 'clip.mov', 'script.py', 'readme.md'])(
      'replaces %s: a real ending, an accepted false positive',
      (word) => {
        expect(TOP_LEVEL_DOMAINS.has(word.split('.')[1] as string)).toBe(true);
        expect(staffExcerpt(word)).toBe(EXCERPT_LINK);
      },
    );

    it('a sentence dot is not part of the host, and neither is what follows it', () => {
      expect(TOP_LEVEL_DOMAINS.has('notalabel')).toBe(false);
      expect(staffExcerpt('see example.com.')).toBe(`see ${EXCERPT_LINK}`);
      expect(staffExcerpt('example.com.notalabel')).toBe(EXCERPT_LINK);
      expect(staffExcerpt('example.notalabel')).toBe('example.notalabel');
    });
  });

  it('catches a link spelled in full-width letters or split by an unseen character', () => {
    expect(staffExcerpt('ｅｖｉｌ．ｃｏｍ')).toBe(EXCERPT_LINK);
    expect(staffExcerpt('ｈｔｔｐｓ：／／x')).toBe(EXCERPT_LINK);
    expect(staffExcerpt('evil\u200b.com')).toBe(EXCERPT_LINK);
    expect(staffExcerpt('evil\u0000.com')).toBe(EXCERPT_LINK);
  });

  it('replaces a word with an @ in it, full-width ones too', () => {
    expect(staffExcerpt('mail me at ada@example.org.')).toBe(`mail me at ${EXCERPT_ADDRESS}`);
    expect(staffExcerpt('ada＠example')).toBe(EXCERPT_ADDRESS);
    expect(staffExcerpt('thanks @ada')).toBe(`thanks ${EXCERPT_ADDRESS}`);
  });

  it('leaves words that only look a little like a domain', () => {
    expect(staffExcerpt('e.g. i.e. U.S. 5.30pm v2.0 1.5km 3...')).toBe(
      'e.g. i.e. U.S. 5.30pm v2.0 1.5km 3...',
    );
    expect(staffExcerpt('1.2.3.4.5')).toBe('1.2.3.4.5');
  });

  it('shows a fixed line when nothing is left', () => {
    expect(staffExcerpt('')).toBe(EXCERPT_EMPTY);
    expect(staffExcerpt(' \n\u200b\u0000 ')).toBe(EXCERPT_EMPTY);
    expect(staffExcerpt(42 as never)).toBe(EXCERPT_EMPTY);
    expect(staffExcerpt(EXCERPT_EMPTY)).toBe(EXCERPT_EMPTY);
  });

  it('keeps a text of exactly the cap, and cuts a longer one to the cap with an ellipsis', () => {
    const exact = 'a'.repeat(STAFF_EXCERPT_MAX);
    expect(staffExcerpt(exact)).toBe(exact);
    const long = `${'word '.repeat(60)}`;
    const out = staffExcerpt(long);
    expect(out.length).toBeLessThanOrEqual(STAFF_EXCERPT_MAX);
    expect(out.endsWith('word…')).toBe(true);
  });

  it('backs a cut inside a short word up to the word before', () => {
    const out = staffExcerpt(`${'x'.repeat(190)} abcdefghijklmnop`);
    expect(out).toBe(`${'x'.repeat(190)}…`);
  });

  it('keeps a long word cut, and checks it again in case the cut made it a domain', () => {
    const giant = 'y'.repeat(250);
    expect(staffExcerpt(giant)).toBe(`${'y'.repeat(199)}…`);
    // Whole, the word is no domain (its top `de3q` ends in more than letters); cut after `.de`, it
    // would be one, so the cut word is checked again.
    expect(staffExcerpt(`${'z'.repeat(196)}.de3q`)).toBe(`${EXCERPT_LINK}…`);
  });

  it('replaces before it cuts, so a placeholder can push a text over the cap', () => {
    const out = staffExcerpt(`${'a@b '.repeat(50)}`);
    expect(out.length).toBeLessThanOrEqual(STAFF_EXCERPT_MAX);
    expect(out.startsWith(`${EXCERPT_ADDRESS} ${EXCERPT_ADDRESS}`)).toBe(true);
    expect(out.endsWith(`${EXCERPT_ADDRESS}…`)).toBe(true);
  });

  it('never leaves half an emoji, a flag or a letter without its accent', () => {
    expect(staffExcerpt(`${'a'.repeat(198)}😀😀`)).toBe(`${'a'.repeat(198)}…`);
    expect(staffExcerpt(`${'a'.repeat(196)}🇨🇦🇨🇦`)).toBe(`${'a'.repeat(196)}…`);
    expect(staffExcerpt(`${'a'.repeat(197)}👍🏽x`)).toBe(`${'a'.repeat(197)}…`);
    expect(staffExcerpt(`${'a'.repeat(198)}éx`)).toBe(`${'a'.repeat(198)}…`);
  });
});

describe('cutAtCharacter', () => {
  it('returns a short text whole', () => {
    expect(cutAtCharacter('abc', 5)).toBe('abc');
  });

  it('cuts one character that is longer than the cap between its code points', () => {
    const mark = `a${'́'.repeat(10)}`;
    expect(cutAtCharacter(mark, 4)).toBe(mark.slice(0, 4));
    // The fallback still never splits a surrogate pair.
    const marks = `a${'\u{1d167}'.repeat(5)}`;
    expect(cutAtCharacter(marks, 4)).toBe(marks.slice(0, 3));
  });

  it('cuts after a whole flag but not between its two halves', () => {
    expect(cutAtCharacter('🇨🇦🇨🇦', 6)).toBe('🇨🇦');
    expect(cutAtCharacter('🇨🇦🇨🇦', 4)).toBe('🇨🇦');
    // Shorter than one flag: the fallback cuts between its halves rather than return nothing.
    expect(cutAtCharacter('🇨🇦🇨🇦', 3)).toBe('🇨🇦'.slice(0, 2));
  });
});
