import { describe, expect, it } from 'vitest';
import {
  cutAtCharacter,
  EXCERPT_ADDRESS,
  EXCERPT_EMPTY,
  EXCERPT_LINK,
  EXCERPT_NUMBER,
  excerptReadOf,
  PHONE_DIGITS_MIN,
  STAFF_EXCERPT_MAX,
  STAFF_EXCERPT_READ,
  STAFF_EXCERPT_SETTINGS,
  type StaffExcerptSettings,
  staffExcerpt,
  staffExcerptWith,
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

    // The list is a set: a label an object would answer from its prototype is no ending.
    it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'])(
      'keeps word.%s as written: an inherited name is not on the list',
      (label) => {
        expect(staffExcerpt(`see word.${label} now`)).toBe(`see word.${label} now`);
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

  it('judges the numbers again after the cut: a date cut short is seven digits and no date', () => {
    // Whole, `…15.12.2026` keeps its date; cut after `15.12.202`, the seven digits are a number.
    expect(staffExcerpt(`${'z'.repeat(190)}15.12.2026`)).toBe(`${'z'.repeat(190)}15.12.2026`);
    expect(staffExcerpt(`${'z'.repeat(190)}15.12.2026 more`)).toBe(
      `${'z'.repeat(190)}${EXCERPT_NUMBER}…`,
    );
  });

  it('never reads a date in a run the cut went through: what is left may be a wrong day', () => {
    // Cut after `2026/12/1` or `2026-12-1`, the run is no date: it is a number.
    expect(staffExcerpt(`${'z'.repeat(190)}2026/12/15 more`)).toBe(
      `${'z'.repeat(190)}${EXCERPT_NUMBER}…`,
    );
    expect(staffExcerpt(`${'z'.repeat(190)}2026-12-15 more`)).toBe(
      `${'z'.repeat(190)}${EXCERPT_NUMBER}…`,
    );
    // A cut that falls just after a whole date leaves it whole: it stays.
    expect(staffExcerpt(`${'z'.repeat(189)}2026/12/15 more`)).toBe(`${'z'.repeat(189)}2026/12/15…`);
    // A date wholly inside the kept part of a cut word stays.
    const word = `${'z'.repeat(170)}2026/12/15${'z'.repeat(40)}`;
    expect(staffExcerpt(word)).toBe(`${word.slice(0, 199)}…`);
    // A known limit: a run of under seven digits is no number, so cut short it stays as typed,
    // before the ellipsis.
    expect(staffExcerpt(`${'z'.repeat(191)}2026/1/15 more`)).toBe(`${'z'.repeat(191)}2026/1/1…`);
  });

  it('shows a text the read bound cut as cut, and never keeps a date that bound went through', () => {
    // The read ends inside the date: the word it cut is not shown at all, only that there was more.
    expect(staffExcerpt(`${'\u200b'.repeat(504)}12/15/2026`)).toBe('…');
    expect(staffExcerpt(`${'\u200b'.repeat(503)}2026-12-15`)).toBe('…');
    expect(staffExcerpt(`${'\u200b'.repeat(503)}2026/12/15 more`)).toBe('…');
    // And a run reaching into the word it cut goes with it: `555 12` could have been a number.
    expect(staffExcerpt(`${'\u200b'.repeat(501)}lake 555 123 4567`)).toBe('lake…');
    // Digits of two units each are walked back whole: none is split, and none shows.
    expect(staffExcerpt(`${'\u200b'.repeat(489)}lake 𝟓𝟓𝟓 𝟏𝟐𝟑 𝟒𝟓𝟔𝟕`)).toBe('lake…');
    // A date the read ends just after, or a space after, is judged as cut: a run reads through
    // spaces and separators, so what lies past the read could still join it (`2026/12/15 555-1234`).
    expect(staffExcerpt(`${'\u200b'.repeat(502)}2026/12/15 more`)).toBe(`${EXCERPT_NUMBER}…`);
    expect(staffExcerpt(`${'\u200b'.repeat(501)}2026/12/15 more`)).toBe(`${EXCERPT_NUMBER}…`);
    // A word after the date ends its run inside the read, so the date stays; the word the read cut
    // goes.
    expect(staffExcerpt(`${'\u200b'.repeat(498)}2026/12/15 more`)).toBe('2026/12/15…');
    // Read whole, the same date stays and nothing is added.
    expect(staffExcerpt(`${'\u200b'.repeat(400)}2026-12-15`)).toBe('2026-12-15');
    // A short text the read cut ends in the ellipsis, inside the cap.
    expect(staffExcerpt(`${'\u200b'.repeat(508)}lake ice`)).toBe('lake…');
  });

  it('cuts a read-cut text that fills the cap one unit sooner, so its ellipsis still fits', () => {
    // 199 shown units are the cap less its ellipsis: kept whole, the ellipsis after them.
    const kept = `${'ab '.repeat(66)}a`;
    expect(kept).toHaveLength(199);
    const out = staffExcerpt(`${kept} ${'\u200b'.repeat(400)}`);
    expect(out).toBe(`${kept}…`);
    // At 200 the text would fill the cap alone, so the cut takes it, and ends on a word.
    const full = `${kept}b`;
    expect(staffExcerpt(`${full} ${'\u200b'.repeat(400)}`)).toBe(`${'ab '.repeat(66).trimEnd()}…`);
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

describe('a character drawn as nothing, or a mark, cannot hide a link', () => {
  // The independent review's inputs (2026-12-15), each of which once came back unchanged.
  it.each([
    ['a variation selector before the dot', 'visit evil️.com now'],
    ['the combining grapheme joiner', 'visit evil͏.com now'],
    ['a mark inside the ending', 'visit evil.c̲om now'],
    ['a visible mark before the dot', 'visit evil̲.com now'],
    ['a Mongolian free variation selector', 'visit evil᠋.com now'],
    ['a supplementary variation selector', 'visit evil\u{e0100}.com now'],
    ['a Khmer inherent vowel', 'visit evil឴.com now'],
    ['a Hangul filler', 'visit evilㅤ.com now'],
  ])('%s', (_, words) => {
    expect(staffExcerpt(words)).toBe(`visit ${EXCERPT_LINK} now`);
  });

  it('a variation selector inside the ending, and an accented ending', () => {
    expect(staffExcerpt('evil.c️om')).toBe(EXCERPT_LINK);
    expect(staffExcerpt('evil.ćom')).toBe(EXCERPT_LINK);
  });

  it('nor split an address, a scheme or an IPv4 address', () => {
    expect(staffExcerpt('ex️ample@x.com')).toBe(EXCERPT_ADDRESS);
    expect(staffExcerpt('h͏ttp://x')).toBe(EXCERPT_LINK);
    expect(staffExcerpt('w̲ww.x')).toBe(EXCERPT_LINK);
    expect(staffExcerpt('1️92.168.0.1')).toBe(EXCERPT_LINK);
    expect(staffExcerpt('1̲.2.3.4')).toBe(EXCERPT_LINK);
  });

  it('an ending whose marks are its spelling still matches as written', () => {
    expect(TOP_LEVEL_DOMAINS.has('कॉम')).toBe(true);
    expect(staffExcerpt('उदाहरण.कॉम')).toBe(EXCERPT_LINK);
  });
});

describe('an ending followed straight on by anything still reads as an ending', () => {
  it.each([
    '詳しくはevil.comを見てください',
    'evil.comで確認',
    'evil.com에서',
    'ดูที่evil.comครับ',
    '见evil.com网站',
    'evil.ruпривет',
    'www。ru漢',
    'evil.comʼ',
    'evil.comǃ',
    'evil.comˈs',
    'evil.com٣',
    'evil.comを.見',
  ])('%s is a link: a mail program ends the link where the ASCII letters end', (word) => {
    expect(staffExcerpt(word)).toBe(EXCERPT_LINK);
  });

  it('and so it is when a mark sits between the ending and the other script', () => {
    expect(staffExcerpt('evil.com\u0332を')).toBe(EXCERPT_LINK);
  });

  it('and when a mark inside the ending hides it from the head, the bare head still reads it', () => {
    // `c̲om` has the ASCII head `c`; with the mark off it is `comを`, whose head is `com`.
    expect(staffExcerpt('evil.c\u0332omを')).toBe(EXCERPT_LINK);
  });

  // An accent or a mark doesn't carry the word on either: a link pattern that ends at ASCII links
  // `evil.com` inside `evil.comé`, and the sender chooses the spelling. The accepted cost: a
  // missing space after a period before a word whose ASCII start is an ending (`bj` is Benin, `gr`
  // Greece), the same class as `lake.It's`.
  it.each(['evil.comé', 'evil.com\u0332é', 'Sjön.Björn', 'eis.Größe'])(
    '%s is a link: what follows the ASCII ending, accent or mark, is no part of it',
    (word) => {
      expect(staffExcerpt(word)).toBe(EXCERPT_LINK);
    },
  );

  it.each(['Mr.Müller', 'Dr.Ölz', 'Hr.Øster'])(
    '%s stays as typed: its ASCII start is no ending',
    (word) => {
      expect(staffExcerpt(word)).toBe(word);
    },
  );

  // A hyphen or an ASCII digit goes on with the label, so the head is `com-x` or `com1`: no ending.
  it.each(['evil.com-x', 'evil.com1'])('%s stays as typed: the ASCII label goes on', (word) => {
    expect(staffExcerpt(word)).toBe(word);
  });

  it.each(['пример.рфtest', 'пример.рф1', 'x.中国abc'])(
    '%s is a link: an ending in another script runs straight into ASCII',
    (word) => {
      expect(staffExcerpt(word)).toBe(EXCERPT_LINK);
    },
  );

  it('a mark inside another script’s ending doesn’t hide it: the bare head still reads it', () => {
    expect(staffExcerpt('пример.р\u0332фtest')).toBe(EXCERPT_LINK);
  });

  it('known limit: a boundary between two other scripts is not read', () => {
    expect(TOP_LEVEL_DOMAINS.has('рф')).toBe(true);
    expect(staffExcerpt('пример.рф漢')).toBe('пример.рф漢');
  });

  it('a hyphen after another script’s ending goes on with the label, as it does after ASCII', () => {
    expect(staffExcerpt('пример.рф-test')).toBe('пример.рф-test');
  });

  it('a dot with nothing before it starts no host, whatever follows', () => {
    expect(staffExcerpt('.com.x')).toBe('.com.x');
    expect(staffExcerpt('..com.')).toBe('..com.');
  });
});

describe('Chinese and Japanese sentences', () => {
  it.each([
    ['a Chinese sentence with the ideographic full stop', '我今天去了湖边。冰很厚。'],
    ['a Japanese sentence with the full-width dot', '今日は寒い．氷が厚い．'],
    ['a Japanese sentence with the ideographic full stop', '湖の氷はまだ薄いです。気をつけて。'],
    ['a Latin file name inside a Chinese sentence', '请看report.pdf。谢谢'],
  ])('%s passes through as typed', (_, words) => {
    expect(staffExcerpt(words)).toBe(words);
  });

  it('a real internationalized ending after the full stop is a link', () => {
    expect(TOP_LEVEL_DOMAINS.has('中国')).toBe(true);
    expect(staffExcerpt('例子。中国')).toBe(EXCERPT_LINK);
  });

  it('accepted: a clause that happens to be an ending (みんな, "everyone", is one) reads as a link', () => {
    expect(TOP_LEVEL_DOMAINS.has('みんな')).toBe(true);
    expect(staffExcerpt('ありがとう。みんな。')).toBe(EXCERPT_LINK);
  });
});

describe('phone numbers', () => {
  it.each([
    ['call +1 555 123 4567 now', `call ${EXCERPT_NUMBER} now`],
    ['call (555) 123-4567.', `call ${EXCERPT_NUMBER}.`],
    ['555.123.4567', EXCERPT_NUMBER],
    ['+15551234567', EXCERPT_NUMBER],
    ['5551234567/8', EXCERPT_NUMBER],
    ['a seven-digit local number: 555-1234', `a seven-digit local number: ${EXCERPT_NUMBER}`],
    ['tel:+15551234567', EXCERPT_NUMBER],
    ['sms:5551234', EXCERPT_NUMBER],
    ['(callto:bob)', EXCERPT_NUMBER],
    ['٥٥٥١٢٣٤', EXCERPT_NUMBER],
    ['５５５／１２３４５６７', EXCERPT_NUMBER],
    ['（５５５）１２３－４５６７', EXCERPT_NUMBER],
    ['＋１ ５５５ １２３ ４５６７', EXCERPT_NUMBER],
    ['07700 900123', EXCERPT_NUMBER],
    ['+46 70 123 45 67', EXCERPT_NUMBER],
    ['(802) 555-0142', EXCERPT_NUMBER],
    ['802.555.0142', EXCERPT_NUMBER],
    ['+1 (802) 555-0142', EXCERPT_NUMBER],
    [
      'an unmatched parenthesis stays the sentence’s: (20261215)',
      `an unmatched parenthesis stays the sentence’s: (${EXCERPT_NUMBER})`,
    ],
    ['（20261215）', `（${EXCERPT_NUMBER}）`],
  ])('%s', (words, out) => {
    expect(staffExcerpt(words)).toBe(out);
  });

  it.each([
    ['coordinates', '44.475900, -73.212100', `${EXCERPT_NUMBER}, -${EXCERPT_NUMBER}`],
    ['an order number', 'order 12345678', `order ${EXCERPT_NUMBER}`],
    ['a long version string', 'v1.2.3.4.5.6.7', `v${EXCERPT_NUMBER}`],
    ['a time beside a short number', 'at 12:30 555-1234', `at 12:${EXCERPT_NUMBER}`],
  ])('accepted false positive: %s', (_, words, out) => {
    expect(staffExcerpt(words)).toBe(out);
  });

  it.each([
    ['2026-12-15', '2026-12-15'],
    ['12/15/2026', '12/15/2026'],
    ['15.12.2026', '15.12.2026'],
    ['31/12/2026', '31/12/2026'],
    ['2026/12/01', '2026/12/01'],
    ['2026.12.15', '2026.12.15'],
    ['1900-01-01', '1900-01-01'],
    ['2099-12-31', '2099-12-31'],
    // The run is the date alone: `T` ends it, and the time's runs are short.
    ['2026-12-15T08:30:12Z', '2026-12-15T08:30:12Z'],
    ['on 2026-12-15.', 'on 2026-12-15.'],
    ['(12/15/2026)', '(12/15/2026)'],
    // A slash date may have one-digit fields, but with its year first, not the last one; a dash or
    // dot date needs two-digit ones.
    ['1/5/2026', '1/5/2026'],
    ['1/15/2026', '1/15/2026'],
    ['12/1/2026', '12/1/2026'],
    ['31/1/2026', '31/1/2026'],
    ['1/31/2026', '1/31/2026'],
    ['2026/1/15', '2026/1/15'],
    ['01.05.2026', '01.05.2026'],
    // Six digits are no number, date or not.
    ['2026/1/5', '2026/1/5'],
  ])('a calendar date stays as typed: %s', (words, out) => {
    expect(staffExcerpt(words)).toBe(out);
  });

  it.each([
    ['an impossible month', '2026-13-15'],
    ['an impossible day', '2026-12-32'],
    ['neither field a month', '13/13/2026'],
    ['mixed separators', '2026-12/15'],
    ['digits attached', '2026-12-15123'],
    ['a leading plus', '+2026-12-15'],
    ['a year before 1900', '1899-12-15'],
    ['a year after 2099', '2100-01-01'],
    ['a date glued to a number', '2026-12-15/555-1234'],
    ['a day of 0', '2026-12-00'],
    ['a month of 0', '2026-00-15'],
    ['a three-digit field', '2026-012-15'],
    ['a three-digit field in a slash date', '2026/012/15'],
    ['a one-digit day after a dash', '2026-12-1'],
    ['a one-digit month after a dash', '2026-1-15'],
    ['a one-digit field before a dashed year', '1-12-2026'],
    ['a one-digit field before a dotted year', '1.12.2026'],
    ['a one-digit field in a dotted date', '2026.1.15'],
    ['a one-digit last field after a slashed year', '2026/12/1'],
    ['a one-digit last field of 9 after a slashed year', '2026/12/9'],
    ['a one-digit last field after a slashed year and a month of 10', '2026/10/1'],
  ])('not a date, so a number: %s', (_, words) => {
    expect(staffExcerpt(words)).toBe(EXCERPT_NUMBER);
  });

  it('reads a year-first slash date with a one-digit last field as a number after a parenthesis', () => {
    expect(staffExcerpt('(2026/12/1')).toBe(`(${EXCERPT_NUMBER}`);
  });

  // A date and a time are one run up to the colon, and judged as one number: a date-and-hour
  // exception was built and removed, as review kept finding shapes of it that hold ten digits.
  it.each([
    ['2026-12-15 08:30', `${EXCERPT_NUMBER}:30`],
    ['on 2026-12-15 08:30 we went', `on ${EXCERPT_NUMBER}:30 we went`],
    ['(2026-12-15 08:30)', `(${EXCERPT_NUMBER}:30)`],
    ['（2026-12-15 08:30）', `（${EXCERPT_NUMBER}:30）`],
    ['2026-12-15 08:30:12', `${EXCERPT_NUMBER}:30:12`],
    ['2026-12-15 0:05', `${EXCERPT_NUMBER}:05`],
    ['2026-12-15 23:59', `${EXCERPT_NUMBER}:59`],
    ['2026-12-15 08:75', `${EXCERPT_NUMBER}:75`],
    ['2026-12-15 08:60', `${EXCERPT_NUMBER}:60`],
    ['2026-12-15 08 :30', `${EXCERPT_NUMBER} :30`],
    ['2026-12-15 08-:30', `${EXCERPT_NUMBER}-:30`],
    ['2026-12-15 08.:30', `${EXCERPT_NUMBER}.:30`],
    ['2026-12-15 08/:30', `${EXCERPT_NUMBER}/:30`],
    ['2026-12-15 08 (:30', `${EXCERPT_NUMBER} (:30`],
    ['30.12.2026 08:30', `${EXCERPT_NUMBER}:30`],
    ['15.12.2026 08:30', `${EXCERPT_NUMBER}:30`],
    ['2026.12.15 08:30', `${EXCERPT_NUMBER}:30`],
    ['15-12-2026 08:30', `${EXCERPT_NUMBER}:30`],
    ['31.12.2026 23:59', `${EXCERPT_NUMBER}:59`],
    ['2026-12-15 08x30 at 12:45', `${EXCERPT_NUMBER}x30 at 12:45`],
    ['2026-12-15 008:30', `${EXCERPT_NUMBER}:30`],
  ])('a date and the hour of a time are one number: %s', (words, out) => {
    expect(staffExcerpt(words)).toBe(out);
  });

  // A date with other digits beside it is judged as one number with them: `+1 30 12.15.2026` holds
  // the digits of +1 301-215-2026, and `2026-12-15 55` those of 202-612-1555.
  it.each([
    ['2026-12-15 555-1234', EXCERPT_NUMBER],
    ['+46 70 123 45 67 2026-12-15', EXCERPT_NUMBER],
    ['555 2026-12-15 1234', EXCERPT_NUMBER],
    ['+1 30 12.15.2026', EXCERPT_NUMBER],
    ['30 12.15.2026', EXCERPT_NUMBER],
    ['30 1955-12-15', EXCERPT_NUMBER],
    ['2026-12-15 55', EXCERPT_NUMBER],
    ['2026-12-15 1234', EXCERPT_NUMBER],
    ['1234 12/15/2026', EXCERPT_NUMBER],
    ['（081 12/15/2026', `（${EXCERPT_NUMBER}`],
    ['08:30 2026-12-15', `08:${EXCERPT_NUMBER}`],
    ['2026-12-15 08', EXCERPT_NUMBER],
    ['2026-12-15 08h30', `${EXCERPT_NUMBER}h30`],
    ['2026-12-15 8:3', `${EXCERPT_NUMBER}:3`],
    ['2026-12-15 24:00', `${EXCERPT_NUMBER}:00`],
    ['2026-12-15 08:30 555-1234', `${EXCERPT_NUMBER}:${EXCERPT_NUMBER}`],
    ['15.12.2026 08:8031999', `${EXCERPT_NUMBER}:${EXCERPT_NUMBER}`],
    ['555-1234 2026-12-15. 08:30', `${EXCERPT_NUMBER}:30`],
    [
      'call 555-1234 on 2026-12-15. or 555-9876',
      `call ${EXCERPT_NUMBER} on 2026-12-15. or ${EXCERPT_NUMBER}`,
    ],
  ])('a date with other digits beside it is judged whole: %s', (words, out) => {
    expect(staffExcerpt(words)).toBe(out);
  });

  it('nothing linkable forms beside a date', () => {
    expect(staffExcerpt('2026-12-15 .com')).toBe('2026-12-15 .com');
    expect(staffExcerpt('12.12.2026 @x.com')).toBe(`12.12.2026 ${EXCERPT_ADDRESS}`);
    expect(staffExcerpt('192.168.100.1 2026-12-15')).toBe(EXCERPT_NUMBER);
    expect(staffExcerpt('1.2.3.4 2026-12-15')).toBe(EXCERPT_NUMBER);
  });

  it('a date never uncovers a host or an address', () => {
    expect(staffExcerpt('2026-12-15.com')).toBe(EXCERPT_LINK);
    expect(staffExcerpt('12.12.2026@x.com')).toBe(EXCERPT_ADDRESS);
  });

  it.each([
    ['a photo’s file name', 'IMG_20261215_083012.jpg', `IMG_${EXCERPT_NUMBER}_083012.jpg`],
    // `2.4.1 (20261215)` is one run (a space and a parenthesis join `+1 (802)` too); the closing
    // parenthesis goes with the opening one it took.
    ['a version and its build number', 'Version 2.4.1 (20261215)', `Version ${EXCERPT_NUMBER}`],
  ])('accepted false positive: %s', (_, words, out) => {
    expect(staffExcerpt(words)).toBe(out);
  });

  it('fewer than seven digits stay, and so do a word that only contains tel: and an IPv4 address', () => {
    expect(staffExcerpt('v1.2, 3 km, 2026, 12:30, 555-123')).toBe(
      'v1.2, 3 km, 2026, 12:30, 555-123',
    );
    expect(staffExcerpt('the hotel: great')).toBe('the hotel: great');
    expect(staffExcerpt('192.168.0.1')).toBe(EXCERPT_LINK);
  });
});

describe("the separators Android's number finder accepts", () => {
  // libphonenumber reads a number through all of these; each is a separator here too.
  const SEPARATORS = ['−', 'ー', '［', '］', '[', ']', '~', '⁓', '∼', '～'];

  it.each(SEPARATORS)('reads 555%s1234 as a number, alone and beside the old separators', (sep) => {
    expect(staffExcerpt(`555${sep}1234`)).toBe(EXCERPT_NUMBER);
    expect(staffExcerpt(`call 555 ${sep} 1234 now`)).toBe(`call ${EXCERPT_NUMBER} now`);
    expect(staffExcerpt(`802-555${sep}0142.`)).toBe(`${EXCERPT_NUMBER}.`);
    expect(staffExcerpt(`+1 802${sep}555${sep}0142`)).toBe(EXCERPT_NUMBER);
    expect(staffExcerpt(`(802${sep}555${sep}0142)`)).toBe(`(${EXCERPT_NUMBER})`);
  });

  it.each([
    ['555−1234', EXCERPT_NUMBER],
    ['555ー1234', EXCERPT_NUMBER],
    ['555［1234', EXCERPT_NUMBER],
    ['802~555~0142', EXCERPT_NUMBER],
    ['555 ~ 1234', EXCERPT_NUMBER],
    ['+1 (802) 555ー0142', EXCERPT_NUMBER],
    ['call (802~555~0142) now', `call (${EXCERPT_NUMBER}) now`],
    ['[802] 555 0142', EXCERPT_NUMBER],
    ['電話は0120ー123ー456です', `電話は${EXCERPT_NUMBER}です`],
    // Eight digits in a range: a number, an accepted false positive.
    ['1200~1500 m', `${EXCERPT_NUMBER} m`],
  ])('%s reads %s', (words, out) => {
    expect(staffExcerpt(words)).toBe(out);
  });

  it.each([
    '10~20 cm',
    '~5 km',
    '2~3 times',
    'see [12] and [34567]',
    'スーパーで3ー4個買いました',
    'コーヒー1杯',
  ])('keeps %s as typed: fewer than seven digits', (words) => {
    expect(staffExcerpt(words)).toBe(words);
  });

  // A number in square brackets takes them with it, as the placeholder's own stand in for them;
  // a parenthesis stays the sentence's.
  it.each([
    ['[1234567]', EXCERPT_NUMBER],
    ['［1234567］', EXCERPT_NUMBER],
    ['see [1234567] now', `see ${EXCERPT_NUMBER} now`],
    ['(1234567)', `(${EXCERPT_NUMBER})`],
    ['[1234567)', `[${EXCERPT_NUMBER})`],
  ])('%s reads %s', (words, out) => {
    expect(staffExcerpt(words)).toBe(out);
  });

  // A date in square brackets is set aside as one in parentheses is: it stays as typed.
  it.each(['ref [2026-12-15]', '[12/15/2026]', '［2026-12-15］', '(2026-12-15)'])(
    'keeps %s as typed: a bracketed date',
    (words) => {
      expect(staffExcerpt(words)).toBe(words);
    },
  );

  // The placeholders are written with brackets, which are separators now: they join nothing,
  // and running the excerpt again changes nothing.
  it.each([
    ['555[number]', '555[number]'],
    ['[number]5551234', `[number]${EXCERPT_NUMBER}`],
    ['[link]1234567', `[link]${EXCERPT_NUMBER}`],
    ['1234 [address] 4567', '1234 [address] 4567'],
    ['12 a@b.example 34567', `12 ${EXCERPT_ADDRESS} 34567`],
  ])('%s reads %s, and again the same', (words, out) => {
    expect(staffExcerpt(words)).toBe(out);
    expect(staffExcerpt(out)).toBe(out);
  });
});

describe('the work is bounded', () => {
  it('reads 512 units and no more: 400 unseen characters then a word show the word; 600 show nothing', () => {
    expect(STAFF_EXCERPT_READ).toBe(512);
    expect(staffExcerpt(`${'\u200b'.repeat(400)}lake`)).toBe('lake');
    expect(staffExcerpt(`${'\u200b'.repeat(600)}lake`)).toBe(EXCERPT_EMPTY);
  });

  it('reads only the first 512 units: what lies past them is never shown, and a word they end on keeps its excerpt', () => {
    const tail = 'x'.repeat(STAFF_EXCERPT_READ);
    expect(staffExcerpt(`${' '.repeat(STAFF_EXCERPT_READ)}evil.com`)).toBe(EXCERPT_EMPTY);
    expect(staffExcerpt(`${'a '.repeat(256)}${tail}`)).toBe(staffExcerpt('a '.repeat(256)));
  });

  it('a word the read cut short is never shown, link-shaped or not: only that there was more', () => {
    // `zzz….com3` is no link whole; read to 512 it ends `.com`. Neither is shown.
    const word = `${'z'.repeat(STAFF_EXCERPT_READ - 4)}.com3`;
    expect(staffExcerpt(word)).toBe('…');
    expect(staffExcerpt(`lake ${word}`)).toBe('lake…');
    // A word the read ends on, with whitespace the one unit after, is whole: it is judged and kept.
    expect(staffExcerpt(`${'\u200b'.repeat(503)}lake more and on`)).toBe('lake more…');
    expect(staffExcerpt(`${'\u200b'.repeat(504)}lake more and on`)).toBe('lake…');
  });

  it('reads a host that starts anywhere the cut can show whole, and a read too short drops it rather than show part of it', () => {
    // A 253-unit host, behind 60 unseen characters, starting where the cut shows 43 units of it:
    // more than the 40 it would back up over, so a host read only in part would show.
    const host = `${'z'.repeat(249)}.com`;
    const unseen = '\u200b'.repeat(60);
    const text = `${'ab '.repeat(52)}${unseen}${host} and more after it`;
    expect(staffExcerpt(text)).toBe(`${'ab '.repeat(52)}${EXCERPT_LINK} and more after it`);
    // A read short of the derived one ends inside the host: the host is dropped, not shown in part.
    const short = { ...STAFF_EXCERPT_SETTINGS, read: 400 };
    expect(staffExcerptWith(text, short)).toBe(`${'ab '.repeat(52).trimEnd()}…`);
    // Raise the cut and keep the read at 512, and the same; derive it again, and the host is read.
    const raised = { ...STAFF_EXCERPT_SETTINGS, cut: 300 };
    const longText = `${'ab '.repeat(85)}${unseen}${host} and more`;
    expect(staffExcerptWith(longText, raised)).toBe(`${'ab '.repeat(85).trimEnd()}…`);
    const derived = { ...raised, read: excerptReadOf(raised) };
    expect(staffExcerptWith(longText, derived)).toBe(`${'ab '.repeat(85)}${EXCERPT_LINK} and more`);
  });

  it('cleaning that removes more than the headroom brings no piece of the cut word into view', () => {
    // 120 line breaks collapse to one space: 119 units more than the 60 of headroom. The read then
    // ends 242 units into a host whose excerpt, read whole, is a link: none of it shows.
    const host = `${'z'.repeat(249)}.com`;
    const tail = ' and more…';
    const spread = `${'ab '.repeat(50)}${'\n'.repeat(120)}${host}${tail}`;
    expect(staffExcerpt(spread)).toBe(`${'ab '.repeat(50).trimEnd()}…`);
    expect(staffExcerpt(spread)).not.toMatch(/z/u);
    // The same text without the line breaks reads the host whole, and shows it as a link.
    expect(staffExcerpt(`${'ab '.repeat(50)}${host}${tail}`)).toBe(
      `${'ab '.repeat(50)}${EXCERPT_LINK}${tail}`,
    );
  });

  // Timing is the fastest of seven calls after one to warm up: a pause for garbage collection or
  // the scheduler slows one call, not all seven. One timed call failed on a shared CI runner.
  const fastest = (word: string): number => {
    staffExcerpt(word);
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 7; i++) {
      const t0 = performance.now();
      staffExcerpt(word);
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const wordOf = (lead: string, ch: string, n: number) =>
    (lead + ch.repeat(Math.ceil(n / ch.length))).slice(0, n);

  // With coverage on, locally, these take at most about 0.25 ms, 40 times under the bound. With the
  // read bound gone they take 150 ms to 1.3 s, and with the cut's old full scan the two
  // one-character shapes take about 220 to 300 ms: each over 15 times the bound.
  const MS = 10;
  it.each([
    ['ASCII', '', 'x'],
    ['Cyrillic', '', 'ж'],
    ['CJK', '', '冰'],
    ['dots', '', '.'],
    ['digits', '', '7'],
    // Runs of dates alone, of dates between numbers, and of timestamps.
    ['dates and spaces', '', '2026-12-15 '],
    ['dates between numbers', '', '2026-12-15 555 '],
    ['timestamps', '', '2026-12-15 08:30 '],
    ['an Arabic ligature', '', '﷽'],
    // Every separator Android's number finder accepts, and placeholders beside digits.
    ['the new separators', '', '1~[2]ー3［4］5−6～7⁓8∼9'],
    ['placeholders and digits', '', '[number]5 '],
    // One character as long as the word: the cut can't end it, so it must stop scanning at the cap.
    ['one letter and its combining marks', 'a', '́'],
    ['one letter and skin-tone modifiers', 'a', '\u{1f3fd}'],
  ])(`a 5,000,000-unit word of %s takes under ${MS} ms`, (_, lead, ch) => {
    expect(fastest(wordOf(lead, ch, 5_000_000))).toBeLessThan(MS);
  });

  // Three shapes are judged against the same shape 1,000 times shorter instead. Unbounded, `@` and
  // labels cost only about 2 ms a million units, too little to clear a fixed bound; and `ﷺ`, which
  // grows into a whole phrase under normalization, costs about 2 ms even when bounded. Bounded, the
  // long word costs what the short one does, under a twenty-fifth of the limit; unbounded, it costs
  // over ten times the limit.
  const TIMES = 25;
  const FLOOR_MS = 0.5;
  it.each([
    ['@', '@'],
    ['labels and dots', 'a.b'],
    ['an Arabic ligature that normalizes to a phrase', 'ﷺ'],
  ])(`a 5,000,000-unit word of %s takes under ${TIMES} times a 5,000-unit one`, (_, ch) => {
    const short = fastest(wordOf('', ch, 5_000));
    expect(fastest(wordOf('', ch, 5_000_000))).toBeLessThan(TIMES * short + FLOOR_MS);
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

describe('the shapes the phase doc lists as numbers', () => {
  it.each([
    ['[12/15/2026] 10:45', `${EXCERPT_NUMBER}:45`],
    ['([2026-12-15])', `(${EXCERPT_NUMBER})`],
    ['2019~2026', EXCERPT_NUMBER],
    ['[1][2][3][4][5][6][7]', EXCERPT_NUMBER],
    ['[ 1234567 ]', `[${EXCERPT_NUMBER} ]`],
  ])('%s reads %s', (words, out) => {
    expect(staffExcerpt(words)).toBe(out);
  });
});

describe('the settings block', () => {
  it('pins every knob at its shipped value', () => {
    expect(STAFF_EXCERPT_SETTINGS.cut).toBe(200);
    expect(STAFF_EXCERPT_SETTINGS.hostMax).toBe(253);
    expect(STAFF_EXCERPT_SETTINGS.readHeadroom).toBe(60);
    expect(STAFF_EXCERPT_SETTINGS.read).toBe(512);
    expect(STAFF_EXCERPT_SETTINGS.phoneDigitsMin).toBe(7);
    expect(STAFF_EXCERPT_SETTINGS.wordBackup).toBe(40);
    expect(STAFF_EXCERPT_SETTINGS.dateYears).toEqual({ first: 1900, last: 2099 });
    expect(STAFF_EXCERPT_SETTINGS.phoneRunClass).toBe(
      String.raw`\p{Nd} \p{Pd}.()/\[\]~\u2212\u30fc\u2053\u223c\uff0e\uff08\uff09\uff0f\uff3b\uff3d\uff5e`,
    );
    expect(STAFF_EXCERPT_SETTINGS.linkHeads).toEqual({
      ascii: 'anythingFollows',
      other: 'asciiLetterOrDigitFollows',
    });
    // The exported names are the block's values.
    expect(STAFF_EXCERPT_MAX).toBe(STAFF_EXCERPT_SETTINGS.cut);
    expect(STAFF_EXCERPT_READ).toBe(STAFF_EXCERPT_SETTINGS.read);
    expect(PHONE_DIGITS_MIN).toBe(STAFF_EXCERPT_SETTINGS.phoneDigitsMin);
  });

  it('derives the read from the cut, the longest host and the headroom', () => {
    expect(excerptReadOf(STAFF_EXCERPT_SETTINGS)).toBe(STAFF_EXCERPT_SETTINGS.read);
    expect(excerptReadOf({ cut: 300, hostMax: 253, readHeadroom: 60 })).toBe(612);
  });

  it('keeps `x` out of the separators: a resolution and an extension stay as typed', () => {
    expect(staffExcerpt('555x1234')).toBe('555x1234');
    expect(staffExcerpt('1920x1080 screen')).toBe('1920x1080 screen');
  });

  /** The shipped block with some knobs moved. */
  const tuned = (knobs: Partial<StaffExcerptSettings>): StaffExcerptSettings => ({
    ...STAFF_EXCERPT_SETTINGS,
    ...knobs,
  });

  it('each knob moves what it names', () => {
    // The cut.
    expect(staffExcerptWith('lake ice is thin', tuned({ cut: 10 }))).toBe('lake ice…');
    // The fewest digits a number holds.
    expect(staffExcerptWith('call 555-123', tuned({ phoneDigitsMin: 6 }))).toBe(
      `call ${EXCERPT_NUMBER}`,
    );
    expect(staffExcerpt('call 555-123')).toBe('call 555-123');
    // How far back a cut may move to end on a word.
    const text = `ab ${'c'.repeat(30)}`;
    expect(staffExcerptWith(text, tuned({ cut: 20 }))).toBe('ab…');
    expect(staffExcerptWith(text, tuned({ cut: 20, wordBackup: 10 }))).toBe(
      `ab ${'c'.repeat(16)}…`,
    );
    // The years a kept date may name.
    expect(staffExcerpt('on 12/15/1899')).toBe(`on ${EXCERPT_NUMBER}`);
    expect(
      staffExcerptWith('on 12/15/1899', tuned({ dateYears: { first: 1800, last: 2099 } })),
    ).toBe('on 12/15/1899');
    // The separators a number is read through: with `x` added, `555x1234` is one.
    const withX = tuned({ phoneRunClass: `${STAFF_EXCERPT_SETTINGS.phoneRunClass}x` });
    expect(staffExcerptWith('555x1234', withX)).toBe(EXCERPT_NUMBER);
  });

  it('a head rule set to never reads only whole labels', () => {
    const never = tuned({ linkHeads: { ascii: 'never', other: 'never' } });
    expect(staffExcerpt('evil.comé')).toBe(EXCERPT_LINK);
    expect(staffExcerptWith('evil.comé', never)).toBe('evil.comé');
    expect(staffExcerpt('пример.рфtest')).toBe(EXCERPT_LINK);
    expect(staffExcerptWith('пример.рфtest', never)).toBe('пример.рфtest');
    // A whole label still counts.
    expect(staffExcerptWith('evil.com', never)).toBe(EXCERPT_LINK);
    // The strict rule on an ASCII head: a letter after it counts, `é` does not.
    const strict = tuned({ linkHeads: { ascii: 'asciiLetterOrDigitFollows', other: 'never' } });
    expect(staffExcerptWith('evil.comé', strict)).toBe('evil.comé');
    // The relaxed rule on another script's head: anything after it counts.
    const relaxed = tuned({ linkHeads: { ascii: 'anythingFollows', other: 'anythingFollows' } });
    expect(staffExcerpt('пример.рф-ok')).toBe('пример.рф-ok');
    expect(staffExcerptWith('пример.рф-ok', relaxed)).toBe(EXCERPT_LINK);
  });
});
