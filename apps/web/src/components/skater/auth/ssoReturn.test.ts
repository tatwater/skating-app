import { describe, expect, it } from 'vitest';
import { attemptCodes, ssoDeadEnd, ssoFailure, ssoLanding } from './ssoReturn';

const state = (over: Partial<Parameters<typeof ssoFailure>[0]> = {}) => ({
  side: 'signIn' as const,
  signInStatus: null,
  signUpStatus: null,
  codes: [],
  ...over,
});

describe('ssoFailure', () => {
  it('says a closed sign-up as itself, from either side', () => {
    expect(ssoFailure(state({ side: 'signUp', codes: ['sign_up_mode_restricted'] }))).toBe(
      'sign_ups_closed',
    );
    expect(ssoFailure(state({ codes: ['x', 'sign_up_restricted_waitlist'] }))).toBe(
      'sign_ups_closed',
    );
  });

  it('says a failed challenge and a wait as themselves', () => {
    expect(ssoFailure(state({ side: 'signUp', codes: ['protect_check_timed_out'] }))).toBe(
      'captcha',
    );
    expect(ssoFailure(state({ codes: ['too_many_requests'] }))).toBe('rate_limited');
  });

  it('calls a sign-up that wants another field, or a sign-in that wants another step, incomplete', () => {
    expect(ssoFailure(state({ side: 'signUp', signUpStatus: 'missing_requirements' }))).toBe(
      'incomplete',
    );
    expect(ssoFailure(state({ signInStatus: 'needs_second_factor' }))).toBe('incomplete');
    expect(ssoFailure(state({ signInStatus: 'needs_client_trust' }))).toBe('incomplete');
  });

  it('calls anything else the one plain line', () => {
    expect(ssoFailure(state({ codes: ['oauth_access_denied'] }))).toBe('sso_failed');
    expect(ssoFailure(state({ signInStatus: 'needs_first_factor' }))).toBe('sso_failed');
    // A sign-in can't be missing a sign-up's field.
    expect(ssoFailure(state({ signUpStatus: 'missing_requirements' }))).toBe('sso_failed');
  });
});

describe('ssoLanding', () => {
  it('sends a closed sign-up, and every sign-in, to the sign-in card', () => {
    expect(ssoLanding('signUp', 'sign_ups_closed')).toBe('/sign-in');
    expect(ssoLanding('signIn', 'incomplete')).toBe('/sign-in');
    expect(ssoLanding('signUp', 'incomplete')).toBe('/sign-up');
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
  const dead = {
    signInStatus: 'needs_identifier',
    verificationStatus: 'failed',
    verificationError: { code: 'oauth_access_denied' },
    signInTransferable: false,
    signUpTransferable: false,
    signUpStatus: null,
    pendingChallenge: false,
    existingSession: false,
  };

  it('is a failed Google verification Clerk’s component would leave hanging', () => {
    expect(ssoDeadEnd(dead)).toBe(true);
  });

  it.each([
    { pendingChallenge: true },
    { existingSession: true },
    { signInTransferable: true },
    { signUpTransferable: true },
    { signInStatus: 'complete' },
    { signUpStatus: 'complete' },
    { verificationStatus: 'transferable' },
    { verificationStatus: 'verified' },
    { verificationError: null },
  ])('leaves anything Clerk will act on to Clerk: %j', (over) => {
    expect(ssoDeadEnd({ ...dead, ...over })).toBe(false);
  });
});
