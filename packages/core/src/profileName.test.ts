import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { NAME_REFUSAL_MESSAGES, nameFieldLines, seasonCardLede } from './onboardingCopy';
import {
  DISPLAY_NAME_MAX_LENGTH,
  givenNameOf,
  isValidDisplayName,
  nameChangeLine,
  namePartProblem,
  nameRefusal,
  normalizeNamePart,
  splitDisplayName,
  storedName,
} from './profile';

describe('storedName', () => {
  it('normalizes each part and joins them, given first', () => {
    expect(storedName({ givenName: '  Kate ', familyName: ' Donovan  ' })).toEqual({
      ok: true,
      name: { givenName: 'Kate', familyName: 'Donovan', displayName: 'Kate Donovan' },
    });
    expect(storedName({ givenName: 'Mary   Ann', familyName: 'van\tder Berg' })).toEqual({
      ok: true,
      name: {
        givenName: 'Mary Ann',
        familyName: 'van der Berg',
        displayName: 'Mary Ann van der Berg',
      },
    });
  });

  it('takes hyphens, apostrophes and letters from any script', () => {
    for (const [givenName, familyName] of [
      ['Jean-Luc', 'O’Neil'],
      ['Siobhán', "D'Arcy"],
      ['李', '小龙'],
      ['Zoë', 'Smith-Jones'],
    ] as const) {
      expect(storedName({ givenName, familyName }).ok).toBe(true);
    }
  });

  it('refuses each part on its own, given first, then the length together', () => {
    const cases: [string, string, string][] = [
      ['', 'Donovan', 'given_missing'],
      ['   ', '', 'given_missing'],
      ['-', 'Donovan', 'given_no_letter'],
      ['Kate', '', 'family_missing'],
      ['Kate', '  ', 'family_missing'],
      ['Kate', '42', 'family_no_letter'],
      ['Kate', "'-", 'family_no_letter'],
      ['K'.repeat(25), 'D'.repeat(25), 'too_long'],
    ];
    for (const [givenName, familyName, reason] of cases) {
      expect(storedName({ givenName, familyName })).toEqual({ ok: false, reason });
      expect(nameRefusal({ givenName, familyName })).toBe(reason);
    }
  });

  it('fits a name of exactly the display name’s length, and not one more', () => {
    const given = 'K'.repeat(24);
    expect(storedName({ givenName: given, familyName: 'D'.repeat(25) }).ok).toBe(true);
    expect(storedName({ givenName: given, familyName: 'D'.repeat(26) }).ok).toBe(false);
    // The rule is on the two together, so a long family name sits beside a short given name.
    expect(storedName({ givenName: 'Al', familyName: 'D'.repeat(47) }).ok).toBe(true);
  });

  it('has words for every reason', () => {
    expect(Object.keys(NAME_REFUSAL_MESSAGES).sort()).toEqual(
      ['family_missing', 'family_no_letter', 'given_missing', 'given_no_letter', 'too_long'].sort(),
    );
    expect(NAME_REFUSAL_MESSAGES.too_long).toContain(String(DISPLAY_NAME_MAX_LENGTH));
  });
});

describe('normalizeNamePart', () => {
  it('composes, drops the invisible marks, and keeps the joiners a script spells with', () => {
    const cases: [string, string][] = [
      // A right-to-left override would show "Annback"; the stored part is what was typed.
      ['Ann\u202Ekcab', 'Annkcab'],
      ['\u2067Kate\u2069', 'Kate'],
      ['\u200EKate\u200F', 'Kate'],
      ['\u061CLayla', 'Layla'],
      ['\u202A\u202B\u202C\u202DSam', 'Sam'],
      ['\u2066\u2068Sam', 'Sam'],
      ['Ka\u200Bte', 'Kate'],
      ['\uFEFFKate\u2060', 'Kate'],
      // "é" as e plus a combining accent is stored as the one composed letter.
      ['Rene\u0301e', 'Ren\u00E9e'],
      // A mark between a letter and its accent comes out, and the two still compose.
      ['Rene\u200B\u0301e', 'Ren\u00E9e'],
      // A Persian name spelled with a zero-width non-joiner, and a joiner, kept intact.
      [
        '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645',
        '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645',
      ],
      ['\u0915\u094D\u200D\u0937', '\u0915\u094D\u200D\u0937'],
      ['  Mary \u200B  Ann ', 'Mary Ann'],
    ];
    for (const [typed, stored] of cases) expect(normalizeNamePart(typed)).toBe(stored);
  });

  it('treats a part made only of invisible marks as missing', () => {
    expect(nameRefusal({ givenName: '\u202E\u200B', familyName: 'Donovan' })).toBe('given_missing');
    // A joiner alone is kept, and is not a letter.
    expect(nameRefusal({ givenName: 'Kate', familyName: '\u200C' })).toBe('family_no_letter');
  });
});

describe('nameFieldLines', () => {
  const none = { given: false, family: false };
  const both = { given: true, family: true };
  const M = NAME_REFUSAL_MESSAGES;

  it('says nothing while neither field has been left, whatever is typed', () => {
    for (const [givenName, familyName] of [
      ['', ''],
      ['--', '42'],
      ['K'.repeat(30), 'D'.repeat(30)],
      ['Kate', 'Donovan'],
    ] as const) {
      expect(nameFieldLines({ givenName, familyName }, none)).toEqual({
        given: null,
        family: null,
      });
    }
  });

  it('says each part’s own problem under its field, once that field has been left', () => {
    const cases: [
      string,
      string,
      { given: boolean; family: boolean },
      string | null,
      string | null,
    ][] = [
      ['', '', both, M.given_missing, M.family_missing],
      ['', '', { given: true, family: false }, M.given_missing, null],
      ['', '', { given: false, family: true }, null, M.family_missing],
      ['--', '42', both, M.given_no_letter, M.family_no_letter],
      ['--', 'Donovan', { given: false, family: true }, null, null],
      ['Kate', ' ', both, null, M.family_missing],
      ['Kate', 'Donovan', both, null, null],
    ];
    for (const [givenName, familyName, left, given, family] of cases) {
      expect(nameFieldLines({ givenName, familyName }, left)).toEqual({ given, family });
    }
  });

  it('says the two too long together under the family name, once it has been left', () => {
    const long = { givenName: 'K'.repeat(30), familyName: 'D'.repeat(30) };
    expect(nameFieldLines(long, { given: true, family: false })).toEqual({
      given: null,
      family: null,
    });
    expect(nameFieldLines(long, { given: false, family: true })).toEqual({
      given: null,
      family: M.too_long,
    });
    // A part's own problem comes first: a long given name beside an empty family name says that.
    expect(nameFieldLines({ givenName: 'K'.repeat(60), familyName: '' }, both)).toEqual({
      given: null,
      family: M.family_missing,
    });
  });

  it('shows a line for a left field exactly when the name can’t be stored for that field', () => {
    fc.assert(
      fc.property(anyPart, anyPart, (givenName, familyName) => {
        const lines = nameFieldLines({ givenName, familyName }, both);
        const reason = nameRefusal({ givenName, familyName });
        if (reason === null) expect(lines).toEqual({ given: null, family: null });
        else expect([lines.given, lines.family]).toContain(M[reason]);
      }),
    );
  });
});

describe('nameChangeLine', () => {
  it('says where to ask, with the address the app passes', () => {
    expect(nameChangeLine('support@skate.report')).toBe(
      'Need to change your name? Write to support@skate.report.',
    );
  });
});

describe('namePartProblem', () => {
  it('says missing for nothing, no_letter for no letter, and nothing for a name', () => {
    expect(namePartProblem('')).toBe('missing');
    expect(namePartProblem('1 2')).toBe('no_letter');
    expect(namePartProblem('Ann')).toBeNull();
  });
});

describe('splitDisplayName', () => {
  it('cuts at the last space, and leaves a one-word name without a family name', () => {
    expect(splitDisplayName('Kate Donovan')).toEqual({ givenName: 'Kate', familyName: 'Donovan' });
    expect(splitDisplayName('  Mary  Ann   Smith ')).toEqual({
      givenName: 'Mary Ann',
      familyName: 'Smith',
    });
    expect(splitDisplayName('Kate')).toEqual({ givenName: 'Kate', familyName: '' });
    expect(splitDisplayName('   ')).toEqual({ givenName: '', familyName: '' });
  });
});

describe('givenNameOf', () => {
  it('prefers the stored given name, else the first word of the display name', () => {
    expect(givenNameOf({ displayName: 'Mary Ann Smith', givenName: 'Mary Ann' })).toBe('Mary Ann');
    expect(givenNameOf({ displayName: 'Kate Donovan' })).toBe('Kate');
    expect(givenNameOf({ displayName: 'Kate Donovan', givenName: '  ' })).toBe('Kate');
    expect(givenNameOf({ displayName: '' })).toBe('');
  });

  it('greets by it on the season card', () => {
    expect(seasonCardLede({ displayName: 'Mary Ann Smith', givenName: 'Mary Ann' })).toMatch(
      /^Welcome back, Mary Ann\. /,
    );
    expect(seasonCardLede({ displayName: 'Kate Donovan' })).toMatch(/^Welcome back, Kate\. /);
  });
});

// ── Properties ─────────────────────────────────────────────────────────────────────────────────

/** Letters from several scripts, the punctuation a name may hold, digits, and stray whitespace. */
const NAME_UNITS = [
  ...['a', 'K', 'é', 'ß', '李', 'ж', ' ', ' ', '\t', '-', '’', "'", '1', '.'],
  // A combining accent, the invisible marks a part loses, and the joiners it keeps.
  ...['\u0301', '\u202E', '\u2066', '\u200B', '\uFEFF', '\u200C', '\u200D'],
];
const anyPart = fc.string({ unit: fc.constantFrom(...NAME_UNITS), maxLength: 40 });
/** A part with no whitespace in it and at least one letter: a family name the split gives back. */
const oneWord = fc
  .string({ unit: fc.constantFrom('a', 'K', 'é', '李', '-', '’'), minLength: 1, maxLength: 24 })
  .filter((s) => namePartProblem(s) === null);

describe('the name, as properties', () => {
  it('joins and splits back at the last space for any valid pair whose family name is one word', () => {
    fc.assert(
      fc.property(anyPart, oneWord, (givenName, familyName) => {
        const made = storedName({ givenName, familyName });
        fc.pre(made.ok);
        if (!made.ok) return;
        expect(splitDisplayName(made.name.displayName)).toEqual({
          givenName: made.name.givenName,
          familyName: made.name.familyName,
        });
      }),
    );
  });

  it('either refuses the pair or makes a name every display-name rule takes', () => {
    fc.assert(
      fc.property(anyPart, anyPart, (givenName, familyName) => {
        const made = storedName({ givenName, familyName });
        if (!made.ok) {
          expect(nameRefusal({ givenName, familyName })).toBe(made.reason);
          return;
        }
        const { name } = made;
        expect(isValidDisplayName(name.displayName)).toBe(true);
        expect(name.displayName).toBe(`${name.givenName} ${name.familyName}`);
        expect(namePartProblem(name.givenName)).toBeNull();
        expect(namePartProblem(name.familyName)).toBeNull();
        // Stored parts are already in stored form: making the name again changes nothing.
        expect(storedName(name)).toEqual(made);
      }),
    );
  });
});
