import { ANALYTICS_CONSENT_VERSION } from '@skating/core';
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyticsBridge } from './Analytics';

const mocks = vi.hoisted(() => ({
  configured: { posthog: true },
  auth: { isLoaded: true, isSignedIn: false as boolean, userId: null as string | null },
  convex: { isLoading: false, isAuthenticated: false },
  profile: undefined as unknown,
  queryArgs: [] as unknown[],
  startedFor: null as string | null,
  start: vi.fn(async (userId: string) => {
    mocks.startedFor = userId;
  }),
  stop: vi.fn(() => {
    mocks.startedFor = null;
  }),
  note: vi.fn(),
}));

vi.mock('../lib/env', () => ({ env: { posthogKey: 'phc_test' }, isConfigured: mocks.configured }));
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => mocks.auth }));
vi.mock('convex/react', () => ({
  useConvexAuth: () => mocks.convex,
  useQuery: (_ref: unknown, args: unknown) => {
    mocks.queryArgs.push(args);
    return args === 'skip' ? undefined : mocks.profile;
  },
}));
vi.mock('../lib/analyticsClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/analyticsClient')>()),
  startAnalytics: mocks.start,
  stopAnalytics: mocks.stop,
  noteAnalyticsAccount: mocks.note,
  analyticsStartedFor: () => mocks.startedFor,
}));

const YES = { answer: 'yes' as const, at: 1, version: ANALYTICS_CONSENT_VERSION };

function signIn(userId: string, profile: unknown) {
  mocks.auth = { isLoaded: true, isSignedIn: true, userId };
  mocks.convex = { isLoading: false, isAuthenticated: true };
  mocks.profile = profile;
}

beforeEach(() => {
  mocks.configured.posthog = true;
  mocks.auth = { isLoaded: true, isSignedIn: false, userId: null };
  mocks.convex = { isLoading: false, isAuthenticated: false };
  mocks.profile = undefined;
  mocks.queryArgs = [];
  mocks.startedFor = null;
  mocks.start.mockClear();
  mocks.stop.mockClear();
  mocks.note.mockClear();
});

describe('AnalyticsBridge', () => {
  it('starts PostHog for a signed-in yes, with the Clerk id', () => {
    signIn('user_1', { analyticsConsent: YES });
    render(<AnalyticsBridge />);
    expect(mocks.start).toHaveBeenCalledWith('user_1');
    expect(mocks.stop).not.toHaveBeenCalled();
  });

  it.each([
    ['a no', { analyticsConsent: { ...YES, answer: 'no' } }],
    ['no answer yet', {}],
    ['an answer to older wording', { analyticsConsent: { ...YES, version: '2000-01-01' } }],
    ['a pending deletion', { analyticsConsent: YES, deletionRequestedAt: 5 }],
    ['no profile yet', null],
  ])('stops for %s', (_label, profile) => {
    signIn('user_1', profile);
    render(<AnalyticsBridge />);
    expect(mocks.stop).toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('stops for a signed-out visitor, without asking Convex for a profile', () => {
    render(<AnalyticsBridge />);
    expect(mocks.stop).toHaveBeenCalled();
    expect(mocks.queryArgs.every((a) => a === 'skip')).toBe(true);
  });

  it('changes nothing while Clerk, the Convex session or the profile is still loading', () => {
    mocks.auth = { isLoaded: false, isSignedIn: false, userId: null };
    const view = render(<AnalyticsBridge />);
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_1' };
    mocks.convex = { isLoading: true, isAuthenticated: false };
    view.rerender(<AnalyticsBridge />);
    mocks.convex = { isLoading: false, isAuthenticated: true };
    mocks.profile = undefined;
    view.rerender(<AnalyticsBridge />);
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
  });

  it('follows a change of mind: a yes, then a no in Settings, then a sign-out', () => {
    signIn('user_1', { analyticsConsent: YES });
    const view = render(<AnalyticsBridge />);
    expect(mocks.start).toHaveBeenCalledTimes(1);
    mocks.profile = { analyticsConsent: { ...YES, answer: 'no' } };
    view.rerender(<AnalyticsBridge />);
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    mocks.auth = { isLoaded: true, isSignedIn: false, userId: null };
    view.rerender(<AnalyticsBridge />);
    // Still off; nothing restarts.
    expect(mocks.start).toHaveBeenCalledTimes(1);
  });

  it('tells the client who is signed in, so a no on this page is held for that account alone', () => {
    signIn('user_a', { analyticsConsent: YES });
    const view = render(<AnalyticsBridge />);
    expect(mocks.note).toHaveBeenLastCalledWith('user_a');
    // Told before the start, so a no asked for at once is already this account's.
    expect(mocks.note.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.start.mock.invocationCallOrder[0] ?? 0,
    );
    mocks.auth = { isLoaded: true, isSignedIn: false, userId: null };
    view.rerender(<AnalyticsBridge />);
    expect(mocks.note).toHaveBeenLastCalledWith(null);
    signIn('user_b', undefined);
    view.rerender(<AnalyticsBridge />);
    expect(mocks.note).toHaveBeenLastCalledWith('user_b');
  });

  it('another account signing in stops the one being counted at once, before its profile loads', () => {
    signIn('user_a', { analyticsConsent: YES });
    const view = render(<AnalyticsBridge />);
    expect(mocks.start).toHaveBeenLastCalledWith('user_a');
    // The switch: Clerk says user_b, while the profile is still loading.
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_b' };
    mocks.profile = undefined;
    view.rerender(<AnalyticsBridge />);
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(mocks.start).toHaveBeenCalledTimes(1);
    // user_b's own yes arrives: counted under user_b.
    mocks.profile = { analyticsConsent: YES, clerkUserId: 'user_b' };
    view.rerender(<AnalyticsBridge />);
    expect(mocks.start).toHaveBeenLastCalledWith('user_b');
  });

  it('does nothing at all in a build with no PostHog key', () => {
    mocks.configured.posthog = false;
    signIn('user_1', { analyticsConsent: YES });
    render(<AnalyticsBridge />);
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.queryArgs.every((a) => a === 'skip')).toBe(true);
  });
});
