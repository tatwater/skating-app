import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  cutAtCharacter,
  EXCERPT_LINK,
  excerptReadOf,
  STAFF_EXCERPT_MAX,
  STAFF_EXCERPT_SETTINGS,
  staffExcerpt,
  staffExcerptWith,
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
 * The digits in each run a phone number could be (digits, spaces, dashes, dots, parentheses,
 * slashes, square brackets, tildes and swung dashes, the minus sign and `ー`, full-width or not), for
 * "no run of seven digits survives", but for its one exception, written here apart from the code: a
 * run that is a date alone, judged with its trailing non-digits off and one leading parenthesis or
 * bracket set aside.
 */
function digitRuns(text: string): number[] {
  const counts: number[] = [];
  for (const m of text.matchAll(/[\p{Nd}(（[［][\p{Nd} \p{Pd}.()/．（）／[\]［］~−ー⁓∼～]*/gu)) {
    const run = m[0];
    const kept = run.replace(/\D+$/u, '').replace(/^[(（[［]/u, '');
    if (!isDate(kept)) counts.push((run.match(/\p{Nd}/gu) ?? []).length);
  }
  return counts;
}

/**
 * Whether a string is exactly a date: a year from 1900 to 2099, a month and a day, with `/` between
 * them (the last field at two digits when the year comes first), or `-` or `.` and both short
 * fields at two digits.
 */
function isDate(t: string): boolean {
  const m =
    /^(\d{4})\/(\d{1,2})\/(\d\d)$/.exec(t) ??
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t) ??
    /^(\d{4})([-.])(\d\d)\2(\d\d)$/.exec(t)?.filter((_, i) => i !== 2) ??
    /^(\d\d)([-.])(\d\d)\2(\d{4})$/.exec(t)?.filter((_, i) => i !== 2) ??
    null;
  if (m === null) return false;
  const nums = [m[1], m[2], m[3]].map(Number);
  const year = nums.find((n) => n >= 1000) ?? 0;
  const [a, b] = nums.filter((n) => n < 1000);
  const ok = (x = 0, y = 0) => x >= 1 && x <= 12 && y >= 1 && y <= 31;
  return year >= 1900 && year <= 2099 && (ok(a, b) || ok(b, a));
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
        '2026-12-15',
        '12/15/2026',
        '15.12.2026',
        '1999',
        ' 08',
        ':30',
        ':',
        '23',
        '−',
        'ー',
        '［',
        '］',
        '[',
        ']',
        '~',
        '⁓',
        '∼',
        '～',
        '[number]',
        '[link]',
        '[address]',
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
        // Run twice: the placeholders' brackets are separators too, so they must join nothing.
        expect(staffExcerpt(out)).toBe(out);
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

  // The shipped knobs, and the cut raised with the read derived from it again.
  const raisedCut = { ...STAFF_EXCERPT_SETTINGS, cut: 300 };
  const KNOBS = [
    ['shipped', STAFF_EXCERPT_SETTINGS],
    ['with the cut raised', { ...raisedCut, read: excerptReadOf(raisedCut) }],
  ] as const;

  it.each(KNOBS)(
    'reads only the first part of a text, %s: what follows it changes nothing',
    (_, s) => {
      // The read is cut on a character boundary, found by looking at the unit at the bound (and the
      // one after, for a surrogate pair), so a text's excerpt is fixed by its first `read` + 2 units
      // once it runs past them: any other ending, or none, gives the same.
      const long = fc.oneof(
        hostile,
        fc.tuple(hostile, hostile, hostile, hostile, hostile).map((parts) => parts.join('')),
      );
      fc.assert(
        fc.property(long, hostile, (words, tail) => {
          if (words.length >= s.read + 2) {
            const kept = words.slice(0, s.read + 2);
            expect(staffExcerptWith(`${kept}${tail}`, s)).toBe(staffExcerptWith(words, s));
          }
          // A text the read reaches the end of is read whole.
          if (words.length <= s.read) {
            expect(staffExcerptWith(words, s)).toBe(
              staffExcerptWith(cutAtCharacter(words, s.read), s),
            );
          }
        }),
        { numRuns: 1000 },
      );
    },
  );

  // The host property holds at any read, not only the derived one: a read far short of it too.
  const HOST_KNOBS = [
    ...KNOBS,
    ['with the read far short of the derived one', { ...STAFF_EXCERPT_SETTINGS, read: 300 }],
  ] as const;

  it.each(HOST_KNOBS)(
    'shows no piece of a host the cut could show part of, whatever cleaning removes ahead of it, %s',
    (_, s) => {
      // Plain words (no `z`, no dot, no digit), with runs of what cleaning removes among them —
      // whitespace, which collapses to one space, and unseen characters, which go — each up to the
      // whole read long, so together far past `readHeadroom`; then a host of up to `hostMax` units
      // starting anywhere the cut can show, then more. Read whole, the host is a link; cut by the
      // read, it is dropped: either way none of its `z`s shows.
      const plain = fc.stringMatching(/^[a-y]{1,12}$/u);
      const removable = fc.constantFrom(
        ' ',
        '\n',
        '\t',
        '\u2028',
        '\u200b',
        '\ufe0f',
        '\u00ad',
        '\u202e',
      );
      const text = fc
        .record({
          lead: fc.array(plain, { maxLength: 60 }),
          runs: fc.array(
            fc.record({
              at: fc.nat(),
              unit: removable,
              length: fc.integer({ min: 1, max: s.read }),
            }),
            { maxLength: 4 },
          ),
          hostLength: fc.integer({ min: 5, max: s.hostMax }),
          rest: fc.array(plain, { minLength: 1, maxLength: 80 }),
        })
        .map(({ lead, runs, hostLength, rest }) => {
          let head = lead.length === 0 ? '' : `${lead.join(' ')} `;
          head = head.slice(0, s.cut - 1);
          for (const { at, unit, length } of runs) {
            const i = at % (head.length + 1);
            head = `${head.slice(0, i)}${unit.repeat(length)}${head.slice(i)}`;
          }
          return `${head}${'z'.repeat(hostLength - 4)}.com ${rest.join(' ')}`;
        });
      fc.assert(
        fc.property(text, (words) => {
          expect(staffExcerptWith(words, s)).not.toMatch(/z/u);
        }),
        { numRuns: 2000 },
      );
    },
  );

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

  it('the list alone decides an ending: word.<label> stays as typed for any label whose ending is not on it', () => {
    // A label of ASCII, Cyrillic, accented Latin letters and combining marks is read on its
    // compatibility form and on that form with its marks off (`é` as `e`), and each of those three
    // ways: whole; by its ASCII head, whatever follows it (`ruпр` is `ru`, `bjö` is `bj`); and by
    // its non-ASCII head when an ASCII letter or digit follows (`рфa` is `рф`). Those six are every
    // reading the excerpt makes, so with none on the list nothing in `word.<label>` is a link.
    // Fewer than seven digits, too, or it is a number (not this property's business).
    const bareOf = (l: string) => l.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
    const bareEndings = new Set([...TOP_LEVEL_DOMAINS].map(bareOf));
    const readings = (l: string) => {
      const ascii = /^[a-z0-9-]+/.exec(l)?.[0] ?? '';
      const other = /^[^\0-\x7f]+/u.exec(l)?.[0] ?? '';
      return [l, ascii, /^[a-z0-9]/.test(l.slice(other.length)) ? other : ''];
    };
    const unlisted = (l: string) => {
      const form = l.normalize('NFKC').toLowerCase();
      return (
        readings(form).every((r) => !TOP_LEVEL_DOMAINS.has(r)) &&
        readings(bareOf(form)).every((r) => !bareEndings.has(r))
      );
    };
    const label = fc
      .stringMatching(/^[a-z0-9\u0430-\u044féöß](?:[a-z0-9\u0430-\u044féöß-]|\u0301|\u0332){0,14}$/)
      .filter((l) => unlisted(l) && (l.match(/\d/g) ?? []).length < 7);
    fc.assert(
      fc.property(label, (l) => {
        expect(staffExcerpt(`word.${l}`)).toBe(`word.${l}`);
      }),
      { numRuns: 2000 },
    );
  });

  it('no ASCII host on a listed ending survives, whatever script runs into it on either side', () => {
    // The oracle is a plain linkifier: a host is a run of ASCII letters, digits, hyphens and dots,
    // ended by any other character (an accented letter or a combining mark included), with a listed
    // label after a non-empty one.
    const endings = ['com', 'ru', 'de', 'jp', 'co', 'uk', 'xn--p1ai', 'org', 'io'];
    const piece = fc.oneof(
      { weight: 3, arbitrary: fc.constantFrom(...endings, 'evil', 'x', 'a1', '-', '.', '.', '7') },
      {
        weight: 3,
        // Other scripts' letters and digits, modifier letters, an uncased Latin letter, accented
        // Latin letters, combining marks, other dots.
        arbitrary: fc.constantFrom(
          ...'を見网에서ครпжعא٣०ʼˈǃʔéöøßñ。．',
          'ｃｏｍ',
          '\u0301',
          '\u0332',
        ),
      },
      { weight: 1, arbitrary: fc.constantFrom(' ', ',', '!', '(', ')', '/', "'", '_') },
    );
    const leaks = (out: string) => {
      const form = out.normalize('NFKC').toLowerCase();
      return (form.match(/[a-z0-9.-]+/g) ?? []).filter((host) => {
        const labels = host.split('.');
        return labels.some((l, i) => i > 0 && labels[i - 1] !== '' && TOP_LEVEL_DOMAINS.has(l));
      });
    };
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 40 }), (parts) => {
        expect(leaks(staffExcerpt(parts.join('')))).toEqual([]);
      }),
      { numRuns: 3000 },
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
