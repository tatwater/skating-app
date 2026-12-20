import { describe, expect, it } from 'vitest';
import { attemptCodes, ssoDeadEnd, ssoFailure, ssoLanding, verificationFailed } from './ssoReturn';

const state = (over: Partial<Parameters<typeof ssoFailure>[0]> = {}) => ({
  signInStatus: null,
  signUpStatus: null,
  codes: [],
  verificationFailed: false,
  ...over,
});

describe('ssoFailure', () => {
  it('says a closed sign-up as itself, wherever its code turns up', () => {
    expect(ssoFailure(state({ codes: ['sign_up_mode_restricted'] }))).toBe('sign_ups_closed');
    expect(ssoFailure(state({ codes: ['x', 'sign_up_restricted_waitlist'] }))).toBe(
      'sign_ups_closed',
    );
    // Even when the verification failed too: closed is the truer word.
    expect(
      ssoFailure(state({ codes: ['sign_up_mode_restricted'], verificationFailed: true })),
    ).toBe('sign_ups_closed');
  });

  it('says Clerk’s bot check still wanted as the person check, before a missing field, after a backed-out trip', () => {
    expect(
      ssoFailure(state({ signUpStatus: 'missing_requirements', protectCheckLeft: true })),
    ).toBe('captcha');
    expect(ssoFailure(state({ signInStatus: 'needs_protect_check', protectCheckLeft: true }))).toBe(
      'captcha',
    );
    expect(ssoFailure(state({ signUpStatus: 'missing_requirements' }))).toBe('incomplete');
    expect(
      ssoFailure(
        state({
          signUpStatus: 'missing_requirements',
          protectCheckLeft: true,
          verificationFailed: true,
        }),
      ),
    ).toBe('sso_failed');
  });

  it('says a failed challenge and a wait as themselves', () => {
    expect(ssoFailure(state({ codes: ['protect_check_timed_out'] }))).toBe('captcha');
    expect(ssoFailure(state({ codes: ['too_many_requests'] }))).toBe('rate_limited');
  });

  it('reads a failed verification at the provider before any status', () => {
    // A sign-up that backed out at the provider is also `missing_requirements`.
    expect(
      ssoFailure(state({ signUpStatus: 'missing_requirements', verificationFailed: true })),
    ).toBe('sso_failed');
    expect(
      ssoFailure(state({ signInStatus: 'needs_second_factor', verificationFailed: true })),
    ).toBe('sso_failed');
  });

  it('calls a sign-up that wants another field, or a sign-in that wants another step, incomplete', () => {
    expect(ssoFailure(state({ signUpStatus: 'missing_requirements' }))).toBe('incomplete');
    expect(ssoFailure(state({ signInStatus: 'needs_second_factor' }))).toBe('incomplete');
    expect(ssoFailure(state({ signInStatus: 'needs_client_trust' }))).toBe('incomplete');
  });

  it('calls anything else the one plain line', () => {
    expect(ssoFailure(state({ codes: ['oauth_access_denied'] }))).toBe('sso_failed');
    expect(ssoFailure(state({ signInStatus: 'needs_first_factor' }))).toBe('sso_failed');
  });
});

describe('ssoLanding', () => {
  it('goes back to the card the trip started from, but says incomplete on the sign-in card', () => {
    expect(ssoLanding('sign-up', 'sign_ups_closed')).toBe('/sign-up');
    expect(ssoLanding('sign-up', 'sso_failed')).toBe('/sign-up');
    expect(ssoLanding('sign-in', 'sso_failed')).toBe('/sign-in');
    expect(ssoLanding('sign-up', 'incomplete')).toBe('/sign-in');
    expect(ssoLanding('sign-in', 'incomplete')).toBe('/sign-in');
  });
});

describe('attemptCodes', () => {
  it('reads the last request’s errors and the verification’s', () => {
    expect(
      attemptCodes({
        status: null,
        errors: [{ code: 'a' }],
        verificationError: { code: 'b', message: 'Clerk’s words' },
      }),
    ).toEqual(['a', 'b']);
    expect(attemptCodes({ status: null, errors: null, verificationError: null })).toEqual([]);
  });
});

describe('ssoDeadEnd', () => {
  const quiet = { status: null, error: null };
  const backedOut = { status: 'failed', error: { code: 'oauth_access_denied' } };
  const dead = {
    signInStatus: 'needs_identifier',
    signUpStatus: null,
    signInVerification: backedOut,
    signUpVerification: quiet,
    signInTransferable: false,
    signUpTransferable: false,
    pendingChallenge: false,
    existingSession: false,
  };

  it('is a failed sign-in verification Clerk’s component would leave hanging', () => {
    expect(ssoDeadEnd(dead)).toBe(true);
  });

  it('is a failed sign-up verification too', () => {
    expect(
      ssoDeadEnd({
        ...dead,
        signUpStatus: 'missing_requirements',
        signInVerification: quiet,
        signUpVerification: backedOut,
      }),
    ).toBe(true);
  });

  it.each([
    { pendingChallenge: true },
    { existingSession: true },
    { signInTransferable: true },
    { signUpTransferable: true },
    { signInStatus: 'complete' },
    { signUpStatus: 'complete' },
    { signInVerification: { status: 'transferable', error: null } },
    { signInVerification: { status: 'verified', error: { code: 'x' } } },
    { signUpVerification: { status: 'verified', error: null } },
    { signInVerification: quiet },
  ])('leaves anything Clerk will act on to Clerk: %j', (over) => {
    expect(ssoDeadEnd({ ...dead, ...over })).toBe(false);
  });
});

describe('verificationFailed', () => {
  const notFound = { code: 'external_account_not_found' };
  it('is a failure only when the verification holds an error and can’t go on', () => {
    expect(verificationFailed({ status: 'failed', error: { code: 'oauth_access_denied' } })).toBe(
      true,
    );
    expect(verificationFailed({ status: 'unverified', error: notFound })).toBe(true);
    // A new account's transfer: Clerk's code is there, and it is the way on.
    expect(verificationFailed({ status: 'transferable', error: notFound })).toBe(false);
    expect(verificationFailed({ status: 'verified', error: notFound })).toBe(false);
    expect(verificationFailed({ status: 'failed', error: null })).toBe(false);
  });
});
