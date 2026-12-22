import { ClerkAPIResponseError } from '@clerk/shared/error';
import type { SessionVerificationResource, UserResource } from '@clerk/shared/types';
import { describe, expect, it, vi } from 'vitest';
import { FAILURE_COPY } from './authFlow';
import {
  type ClerkForVerifier,
  CONFIRM_COPY,
  clerkVerifier,
  confirmFailureWords,
  nextOf,
  waysOf,
} from './confirmWays';

/** Clerk's refusal as clerk-js 6.44 throws it: an API response error carrying machine codes. */
const refusal = (code: string, status = 422) =>
  new ClerkAPIResponseError('kate@example.com was refused', {
    data: [{ code, message: 'kate@example.com', long_message: 'kate@example.com' }],
    status,
  });

/** A passkey failure as clerk-js throws one from the browser's sheet: a coded error. */
const coded = (code: string) => Object.assign(new Error(`${code}: kate@example.com`), { code });

const USER = {
  primaryEmailAddressId: 'idn_primary',
  emailAddresses: [
    { id: 'idn_primary', emailAddress: 'kate@example.com' },
    { id: 'idn_group', emailAddress: 'kate.groups@example.com' },
  ],
  phoneNumbers: [{ id: 'idn_phone', phoneNumber: '+16125550123' }],
} as unknown as UserResource;

const EMAIL = {
  strategy: 'email_code',
  emailAddressId: 'idn_primary',
  safeIdentifier: 'k***@example.com',
  primary: true,
} as const;
const GROUP_EMAIL = {
  strategy: 'email_code',
  emailAddressId: 'idn_group',
  safeIdentifier: 'k***@example.com',
} as const;
const PHONE = {
  strategy: 'phone_code',
  phoneNumberId: 'idn_phone',
  safeIdentifier: '+1******0123',
} as const;
const PASSKEY = { strategy: 'passkey' } as const;

/** A session check's state, as `startVerification` and the rest answer it. */
function verification(
  status: SessionVerificationResource['status'],
  first: unknown[] = [EMAIL, PHONE, PASSKEY],
  second: unknown[] = [],
): SessionVerificationResource {
  return {
    status,
    supportedFirstFactors: first,
    supportedSecondFactors: second,
  } as unknown as SessionVerificationResource;
}

describe('waysOf', () => {
  it('offers the sign-in address’s code, each number’s, then a passkey, in that order', () => {
    expect(waysOf('first', [PASSKEY, PHONE, GROUP_EMAIL, EMAIL], USER)).toEqual([
      { kind: 'email', id: 'idn_primary', to: 'kate@example.com' },
      { kind: 'phone', id: 'idn_phone', tail: '0123' },
      { kind: 'passkey' },
    ]);
  });

  it('never another address: our code email to one would read as a new address', () => {
    expect(waysOf('first', [GROUP_EMAIL], USER)).toEqual([]);
  });

  it('knows the sign-in address by Clerk’s mark or the account’s, and falls back to Clerk’s masked one', () => {
    const unmarked = { ...EMAIL, primary: undefined };
    expect(waysOf('first', [unmarked], USER)).toEqual([
      { kind: 'email', id: 'idn_primary', to: 'kate@example.com' },
    ]);
    expect(waysOf('first', [EMAIL], null)).toEqual([
      { kind: 'email', id: 'idn_primary', to: 'k***@example.com' },
    ]);
    expect(waysOf('first', [EMAIL, { ...EMAIL }], USER)).toHaveLength(1);
  });

  it('reads a number’s last four from Clerk’s masked one when the account copy is missing', () => {
    expect(waysOf('first', [{ ...PHONE, phoneNumberId: 'idn_other' }], USER)).toEqual([
      { kind: 'phone', id: 'idn_other', tail: '0123' },
    ]);
    expect(waysOf('first', [PHONE, PHONE], USER)).toHaveLength(1);
  });

  it('leaves out what Gli can’t do: a password, a reset code, an authenticator app, a backup code', () => {
    const others = [
      { strategy: 'password' },
      { strategy: 'reset_password_email_code', emailAddressId: 'idn_primary', safeIdentifier: 'x' },
      { strategy: 'totp' },
      { strategy: 'backup_code' },
      { strategy: 'enterprise_sso' },
    ];
    expect(waysOf('first', others as never, USER)).toEqual([]);
    expect(waysOf('second', others as never, USER)).toEqual([]);
    expect(waysOf('first', null, USER)).toEqual([]);
  });

  it('offers a second step’s texted code and passkey, never an email', () => {
    expect(waysOf('second', [EMAIL, PHONE, PASSKEY] as never, USER)).toEqual([
      { kind: 'phone', id: 'idn_phone', tail: '0123' },
      { kind: 'passkey' },
    ]);
  });
});

describe('nextOf', () => {
  it('reads done, a first step and a second', () => {
    expect(nextOf(verification('complete'), USER)).toBe('done');
    expect(nextOf(verification('needs_first_factor', [EMAIL]), USER)).toEqual({
      stage: 'first',
      ways: [{ kind: 'email', id: 'idn_primary', to: 'kate@example.com' }],
    });
    expect(nextOf(verification('needs_second_factor', [], [PHONE]), USER)).toEqual({
      stage: 'second',
      ways: [{ kind: 'phone', id: 'idn_phone', tail: '0123' }],
    });
  });
});

/** Clerk's session, as clerk-js 6.44 has it: every call answers a check's state or throws. */
function fakeClerk(overrides: Partial<NonNullable<ClerkForVerifier['session']>> = {}) {
  const session = {
    id: 'sess_1',
    startVerification: vi.fn(async () => verification('needs_first_factor')),
    prepareFirstFactorVerification: vi.fn(async () => verification('needs_first_factor')),
    attemptFirstFactorVerification: vi.fn(async () => verification('complete')),
    prepareSecondFactorVerification: vi.fn(async () => verification('needs_second_factor')),
    attemptSecondFactorVerification: vi.fn(async () => verification('complete')),
    verifyWithPasskey: vi.fn(async () => verification('complete')),
    ...overrides,
  };
  const clerk = {
    session: session as ClerkForVerifier['session'],
    user: USER,
    setActive: vi.fn(async () => undefined),
  };
  return { clerk, session };
}

const EMAIL_WAY = { kind: 'email', id: 'idn_primary', to: 'kate@example.com' } as const;
const PHONE_WAY = { kind: 'phone', id: 'idn_phone', tail: '0123' } as const;

describe('clerkVerifier', () => {
  it('starts at Clerk’s level and says what the check needs', async () => {
    const { clerk, session } = fakeClerk();
    const v = clerkVerifier(clerk);
    expect(await v.start('second_factor')).toEqual({
      ok: true,
      next: {
        stage: 'first',
        ways: [EMAIL_WAY, PHONE_WAY, { kind: 'passkey' }],
      },
    });
    expect(session.startVerification).toHaveBeenCalledWith({ level: 'second_factor' });
  });

  it('sends each code the way Clerk takes it', async () => {
    const { clerk, session } = fakeClerk();
    const v = clerkVerifier(clerk);
    expect(await v.send('first', EMAIL_WAY)).toEqual({ ok: true });
    expect(session.prepareFirstFactorVerification).toHaveBeenLastCalledWith({
      strategy: 'email_code',
      emailAddressId: 'idn_primary',
    });
    await v.send('first', PHONE_WAY);
    expect(session.prepareFirstFactorVerification).toHaveBeenLastCalledWith({
      strategy: 'phone_code',
      phoneNumberId: 'idn_phone',
    });
    await v.send('second', PHONE_WAY);
    expect(session.prepareSecondFactorVerification).toHaveBeenCalledWith({
      strategy: 'phone_code',
      phoneNumberId: 'idn_phone',
    });
  });

  it('checks each code the way Clerk takes it', async () => {
    const { clerk, session } = fakeClerk();
    const v = clerkVerifier(clerk);
    expect(await v.attempt('first', EMAIL_WAY, '419207')).toEqual({ ok: true, next: 'done' });
    expect(session.attemptFirstFactorVerification).toHaveBeenLastCalledWith({
      strategy: 'email_code',
      code: '419207',
    });
    await v.attempt('first', PHONE_WAY, '419207');
    expect(session.attemptFirstFactorVerification).toHaveBeenLastCalledWith({
      strategy: 'phone_code',
      code: '419207',
    });
    await v.attempt('second', PHONE_WAY, '419207');
    expect(session.attemptSecondFactorVerification).toHaveBeenCalledWith({
      strategy: 'phone_code',
      code: '419207',
    });
  });

  it('says each refusal as a word, never Clerk’s text', async () => {
    const { clerk } = fakeClerk({
      startVerification: vi.fn(async () => Promise.reject(refusal('too_many_requests', 429))),
      prepareFirstFactorVerification: vi.fn(async () =>
        Promise.reject(refusal('too_many_requests', 429)),
      ),
      attemptFirstFactorVerification: vi.fn(async () =>
        Promise.reject(refusal('form_code_incorrect')),
      ),
    });
    const v = clerkVerifier(clerk);
    const answers = [
      await v.start('first_factor'),
      await v.send('first', EMAIL_WAY),
      await v.attempt('first', EMAIL_WAY, '000000'),
    ];
    expect(answers).toEqual([
      { ok: false, failure: 'rate_limited' },
      { ok: false, failure: 'rate_limited' },
      { ok: false, failure: 'wrong_code' },
    ]);
    expect(JSON.stringify(answers)).not.toContain('kate');
  });

  it('reads an expired code and too many tries as sign-in does', async () => {
    const { clerk, session } = fakeClerk();
    const v = clerkVerifier(clerk);
    vi.mocked(session.attemptFirstFactorVerification).mockRejectedValueOnce(
      refusal('verification_expired'),
    );
    vi.mocked(session.attemptFirstFactorVerification).mockRejectedValueOnce(
      refusal('verification_failed'),
    );
    expect(await v.attempt('first', EMAIL_WAY, '1')).toEqual({
      ok: false,
      failure: 'expired_code',
    });
    expect(await v.attempt('first', EMAIL_WAY, '1')).toEqual({
      ok: false,
      failure: 'too_many_tries',
    });
  });

  it('does a passkey at the step’s level; a closed sheet is nothing, a failure is the passkey’s', async () => {
    const { clerk, session } = fakeClerk();
    const v = clerkVerifier(clerk);
    expect(await v.passkey('first')).toEqual({ ok: true, next: 'done' });
    expect(session.verifyWithPasskey).toHaveBeenLastCalledWith({ level: 'first_factor' });
    await v.passkey('second');
    expect(session.verifyWithPasskey).toHaveBeenLastCalledWith({ level: 'second_factor' });
    vi.mocked(session.verifyWithPasskey).mockRejectedValueOnce(
      coded('passkey_retrieval_cancelled'),
    );
    expect(await v.passkey('first')).toBeNull();
    vi.mocked(session.verifyWithPasskey).mockRejectedValueOnce(coded('passkey_not_supported'));
    expect(await v.passkey('first')).toEqual({ ok: false, failure: 'passkey_failed' });
    vi.mocked(session.verifyWithPasskey).mockRejectedValueOnce(refusal('too_many_requests', 429));
    expect(await v.passkey('first')).toEqual({ ok: false, failure: 'rate_limited' });
  });

  it('makes the checked session active again, as Clerk’s own dialog does, and never throws', async () => {
    const { clerk } = fakeClerk();
    const v = clerkVerifier(clerk);
    await v.finish();
    expect(clerk.setActive).toHaveBeenCalledWith({ session: 'sess_1' });
    clerk.setActive.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(v.finish()).resolves.toBeUndefined();
  });

  it('signed out, every call fails as unreachable and finishing does nothing', async () => {
    const { clerk } = fakeClerk();
    clerk.session = null;
    const v = clerkVerifier(clerk);
    expect(await v.start('first_factor')).toEqual({ ok: false, failure: 'unreachable' });
    expect(await v.send('first', EMAIL_WAY)).toEqual({ ok: false, failure: 'unreachable' });
    expect(await v.attempt('first', EMAIL_WAY, '1')).toEqual({ ok: false, failure: 'unreachable' });
    expect(await v.passkey('first')).toEqual({ ok: false, failure: 'passkey_failed' });
    await v.finish();
    expect(clerk.setActive).not.toHaveBeenCalled();
  });
});

describe('the words', () => {
  it('says the waits as sign-in does, and each other failure by what failed', () => {
    expect(confirmFailureWords('rate_limited', 'send')).toBe(FAILURE_COPY.rate_limited);
    expect(confirmFailureWords('unreachable', 'attempt')).toBe(FAILURE_COPY.unreachable);
    expect(confirmFailureWords('incomplete', 'send')).toMatch(/couldn’t send a code/);
    expect(confirmFailureWords('incomplete', 'attempt')).toMatch(/couldn’t check that code/);
    expect(confirmFailureWords('incomplete', 'start')).toMatch(/couldn’t start the check/);
    expect(confirmFailureWords('passkey_failed', 'passkey')).toMatch(/or use a code instead/);
    expect(confirmFailureWords('passkey_failed', 'passkey-only')).toBe(
      'That passkey didn’t go through. Try again.',
    );
  });

  it('never says Clerk’s stock title, a decision number or anything about ice', () => {
    const all = JSON.stringify(CONFIRM_COPY) + CONFIRM_COPY.email.sent('a@example.com').join('');
    expect(all).not.toMatch(/Verification required|Secured by|\bD\d+\b|§|\bsafe\b|skateable/i);
    expect(all).not.toMatch(/colour|honour|realise/);
  });
});
