import { ANALYTICS_CONSENT_VERSION } from '@skating/core';
import { describe, expect, it } from 'vitest';
import { analyticsDecision } from './analyticsClient';

const YES = { answer: 'yes' as const, at: 1, version: ANALYTICS_CONSENT_VERSION };
const READY = {
  configured: true,
  authLoaded: true,
  signedIn: true,
  userId: 'user_1',
  convexReady: true,
  profile: { analyticsConsent: YES },
};

describe('analyticsDecision', () => {
  it('is on only for a signed-in yes to the current wording', () => {
    expect(analyticsDecision(READY)).toEqual({ kind: 'on', userId: 'user_1' });
  });

  it('never counts one account on another’s yes, while the profile catches up with a switch', () => {
    const theirs = { analyticsConsent: YES, clerkUserId: 'user_0' };
    expect(analyticsDecision({ ...READY, profile: theirs })).toEqual({ kind: 'off' });
    const mine = { analyticsConsent: YES, clerkUserId: 'user_1' };
    expect(analyticsDecision({ ...READY, profile: mine })).toEqual({
      kind: 'on',
      userId: 'user_1',
    });
  });

  it('is off, never waiting, when another account is signed in than the one being counted', () => {
    expect(analyticsDecision({ ...READY, profile: undefined, startedFor: 'user_0' })).toEqual({
      kind: 'off',
    });
    expect(analyticsDecision({ ...READY, convexReady: false, startedFor: 'user_0' })).toEqual({
      kind: 'off',
    });
    // The same account, still loading: wait, as before.
    expect(analyticsDecision({ ...READY, profile: undefined, startedFor: 'user_1' })).toEqual({
      kind: 'wait',
    });
    expect(analyticsDecision({ ...READY, startedFor: 'user_1' })).toEqual({
      kind: 'on',
      userId: 'user_1',
    });
  });

  it('touches nothing in a build with no key', () => {
    expect(analyticsDecision({ ...READY, configured: false })).toEqual({ kind: 'none' });
  });

  it('waits, never guesses, while anything is loading', () => {
    expect(analyticsDecision({ ...READY, authLoaded: false })).toEqual({ kind: 'wait' });
    expect(analyticsDecision({ ...READY, convexReady: false })).toEqual({ kind: 'wait' });
    expect(analyticsDecision({ ...READY, profile: undefined })).toEqual({ kind: 'wait' });
  });

  it('is off signed out, with no profile, and for every answer that is not a current yes', () => {
    expect(analyticsDecision({ ...READY, signedIn: false })).toEqual({ kind: 'off' });
    expect(analyticsDecision({ ...READY, userId: null })).toEqual({ kind: 'off' });
    expect(analyticsDecision({ ...READY, profile: null })).toEqual({ kind: 'off' });
    expect(analyticsDecision({ ...READY, profile: {} })).toEqual({ kind: 'off' });
    expect(
      analyticsDecision({
        ...READY,
        profile: { analyticsConsent: { ...YES, answer: 'no' as const } },
      }),
    ).toEqual({ kind: 'off' });
    expect(
      analyticsDecision({ ...READY, profile: { analyticsConsent: { ...YES, version: 'old' } } }),
    ).toEqual({ kind: 'off' });
    expect(
      analyticsDecision({ ...READY, profile: { analyticsConsent: YES, deletionRequestedAt: 1 } }),
    ).toEqual({ kind: 'off' });
  });
});
