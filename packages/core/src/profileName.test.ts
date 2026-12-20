import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { NAME_REFUSAL_MESSAGES, seasonCardLede } from './onboardingCopy';
import {
  DISPLAY_NAME_MAX_LENGTH,
  givenNameOf,
  isValidDisplayName,
  namePartProblem,
  nameRefusal,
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
const NAME_UNITS = ['a', 'K', 'é', 'ß', '李', 'ж', ' ', ' ', '\t', '-', '’', "'", '1', '.'];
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
