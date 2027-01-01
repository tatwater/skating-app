import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  countSignIn,
  mergeSignInMethods,
  NO_SIGN_IN_COUNTS,
  SIGN_IN_GROUPS,
  type SignInMethods,
  sameSignInMethods,
  signInCountsFrom,
  signInGroupsOf,
  signInMethodsOf,
} from './signInMethods';

const ok = { verification: { status: 'verified' } };
const NONE: SignInMethods = { google: false, apple: false, passkeys: 0, phone: false };
const methods = fc.record({
  google: fc.boolean(),
  apple: fc.boolean(),
  passkeys: fc.nat(10),
  phone: fc.boolean(),
});

describe('signInMethodsOf', () => {
  it('reads what is confirmed, and counts passkeys', () => {
    expect(
      signInMethodsOf({
        external_accounts: [{ provider: 'oauth_google', ...ok }],
        passkeys: [ok, ok],
        phone_numbers: [ok],
      }),
    ).toEqual({ google: true, apple: false, passkeys: 2, phone: true });
    expect(signInMethodsOf({ external_accounts: [{ provider: 'oauth_apple', ...ok }] })).toEqual({
      google: false,
      apple: true,
    });
  });

  it('leaves out what was started and never confirmed', () => {
    const not = [
      { provider: 'oauth_google', verification: { status: 'unverified' } },
      { provider: 'oauth_apple', verification: null },
      { provider: 'oauth_google' },
      null,
      'oauth_google',
    ];
    expect(signInMethodsOf({ external_accounts: not, passkeys: not, phone_numbers: not })).toEqual(
      NONE,
    );
  });

  it('ignores a provider Gli doesn’t offer', () => {
    expect(
      signInMethodsOf({ external_accounts: [{ provider: 'oauth_microsoft', ...ok }] }),
    ).toEqual({ google: false, apple: false });
  });

  it('never reads a list that wasn’t sent as an empty one', () => {
    expect(signInMethodsOf({ external_accounts: [], phone_numbers: [] })).toEqual({
      google: false,
      apple: false,
      phone: false,
    });
    expect(signInMethodsOf({ passkeys: 'two' })).toEqual({});
    expect(signInMethodsOf(null)).toEqual({});
    expect(signInMethodsOf('user')).toEqual({});
  });

  it('carries nothing but yes, no and a count', () => {
    const read = signInMethodsOf({
      external_accounts: [{ provider: 'oauth_google', email_address: 'ada@example.com', ...ok }],
      passkeys: [{ name: 'Ada’s laptop', ...ok }],
      phone_numbers: [{ phone_number: '+16035550100', ...ok }],
    });
    for (const value of Object.values(read)) expect(typeof value).toMatch(/^(boolean|number)$/);
  });
});

describe('mergeSignInMethods', () => {
  it('keeps what a partial read didn’t say', () => {
    expect(
      mergeSignInMethods({ ...NONE, passkeys: 2 }, { google: true, apple: false, phone: false }),
    ).toEqual({ google: true, apple: false, passkeys: 2, phone: false });
  });

  it('is null until every part has been read', () => {
    expect(mergeSignInMethods(undefined, { google: true, apple: false, phone: false })).toBeNull();
    expect(mergeSignInMethods(undefined, {})).toBeNull();
    expect(mergeSignInMethods(undefined, NONE)).toEqual(NONE);
  });

  it('a whole read replaces everything, and reading it again changes nothing', () => {
    fc.assert(
      fc.property(fc.option(methods, { nil: undefined }), methods, (kept, read) => {
        const merged = mergeSignInMethods(kept, read);
        expect(merged).toEqual(read);
        expect(sameSignInMethods(merged ?? undefined, read)).toBe(true);
      }),
    );
  });
});

it('sameSignInMethods tells each part apart', () => {
  expect(sameSignInMethods(undefined, NONE)).toBe(false);
  for (const other of [{ google: true }, { apple: true }, { passkeys: 1 }, { phone: true }]) {
    expect(sameSignInMethods(NONE, { ...NONE, ...other })).toBe(false);
  }
});

describe('the counts', () => {
  it('put someone in every group they hold, and in email only when they hold none', () => {
    expect(signInGroupsOf(NONE)).toEqual(['emailOnly']);
    expect(signInGroupsOf({ google: true, apple: true, passkeys: 3, phone: true })).toEqual([
      'google',
      'apple',
      'passkey',
      'phone',
    ]);
  });

  it('never put more people in a group than were counted, and lose no one', () => {
    fc.assert(
      fc.property(fc.array(methods, { maxLength: 40 }), (all) => {
        const counts = all.reduce(countSignIn, NO_SIGN_IN_COUNTS);
        expect(counts.people).toBe(all.length);
        for (const group of SIGN_IN_GROUPS) expect(counts[group]).toBeLessThanOrEqual(all.length);
        const inSome = SIGN_IN_GROUPS.reduce((sum, g) => sum + counts[g], 0);
        expect(inSome).toBeGreaterThanOrEqual(all.length);
        expect(signInCountsFrom(counts)).toEqual(counts);
      }),
    );
  });

  it('a stored row missing a number is no answer, never a zero', () => {
    const { phone: _phone, ...short } = NO_SIGN_IN_COUNTS;
    expect(signInCountsFrom(short)).toBeNull();
    expect(signInCountsFrom({ ...NO_SIGN_IN_COUNTS, google: Number.NaN })).toBeNull();
    expect(signInCountsFrom(undefined)).toBeNull();
  });
});
