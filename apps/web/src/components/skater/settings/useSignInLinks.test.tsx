import {
  ClerkAPIResponseError,
  ClerkRuntimeError,
  isClerkAPIResponseError,
} from '@clerk/shared/error';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  user: null as unknown,
  /** What Clerk's own instance holds as the user, when it differs from the hook's (a removal). */
  clerkUser: undefined as unknown,
  isLoaded: true,
  toast: vi.fn(),
  capture: vi.fn(),
  analyticsLive: true,
  confirmations: 0,
  sentry: vi.fn(),
  sentryOn: true,
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useUser: () => ({ user: m.user, isLoaded: m.isLoaded }),
  useClerk: () => ({
    get user() {
      return m.clerkUser === undefined ? m.user : m.clerkUser;
    },
  }),
  // Clerk's reverification: a call refused for want of a fresh session opens "confirm it's you", and
  // once that's done runs the same call again. Here it confirms at once.
  useReverification:
    <A extends unknown[], R>(fetcher: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      try {
        return await fetcher(...args);
      } catch (error) {
        // Clerk reads either shape as "wants a fresh session": its own hint, or the API's refusal
        // with `session_reverification_required`, thrown out of anywhere in the fetcher.
        const hinted =
          (error as typeof REVERIFY | null)?.clerk_error?.reason === 'reverification-error' ||
          (isClerkAPIResponseError(error) &&
            error.errors.some((e) => e.code === 'session_reverification_required'));
        if (!hinted) throw error;
        m.confirmations += 1;
        return fetcher(...args);
      }
    },
}));
vi.mock('../../kit/toast', () => ({ toast: m.toast }));
vi.mock('@sentry/tanstackstart-react', () => ({ captureMessage: m.sentry }));
vi.mock('@/lib/env', async (original) => ({
  ...(await original<typeof import('@/lib/env')>()),
  isConfigured: {
    get sentry() {
      return m.sentryOn;
    },
  },
}));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: m.capture }),
}));
vi.mock('@/lib/analyticsClient', () => ({
  useAnalyticsClient: () => (m.analyticsLive ? {} : null),
}));

import { TRIP_TTL_MS, writeTrip } from './signInLinks';
import { useSignInLinks } from './useSignInLinks';

const REVERIFY = { clerk_error: { type: 'forbidden', reason: 'reverification-error' } };
const canceled = () => new ClerkRuntimeError('closed', { code: 'reverification_cancelled' });
const coded = (code: string) =>
  Object.assign(new Error(`${code}: kate@example.org`), { errors: [{ code }] });
const PROVIDER_PAGE = new URL('https://accounts.google.com/o/oauth2/auth?state=x');
/** An earlier trip's link Clerk has stopped waiting for: unverified, its expiry long past. */
const LAPSED = { status: 'unverified', expireAt: new Date(0) };
/** A trip under way: unverified, its expiry ahead (another tab's consent page may be open). */
const UNDER_WAY = () => ({ status: 'unverified', expireAt: new Date(Date.now() + 600_000) });

function account(
  provider: string,
  emailAddress: string,
  verification: { status: string; error?: unknown; expireAt?: Date | null } = {
    status: 'verified',
  },
  id = `ea_${provider}`,
) {
  return {
    id,
    provider,
    emailAddress,
    verification,
    destroy: vi.fn(async () => undefined),
  };
}

type Account = ReturnType<typeof account>;
let user: {
  primaryEmailAddress: { id: string; emailAddress: string; linkedTo: { id: string }[] };
  externalAccounts: Account[];
  createExternalAccount: ReturnType<typeof vi.fn>;
  reload: ReturnType<typeof vi.fn>;
};
const navigate = vi.fn();
const leave = vi.fn();
const hook = () => renderHook(() => useSignInLinks({ onNavigate: navigate, leave }));

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  m.confirmations = 0;
  m.sentryOn = true;
  m.isLoaded = true;
  m.analyticsLive = true;
  m.clerkUser = undefined;
  user = {
    primaryEmailAddress: { id: 'idn_primary', emailAddress: 'kate@example.com', linkedTo: [] },
    externalAccounts: [],
    createExternalAccount: vi.fn(async () => ({
      id: 'ea_new',
      verification: { status: 'unverified', externalVerificationRedirectURL: PROVIDER_PAGE },
    })),
    reload: vi.fn(async () => ({})),
  };
  m.user = user;
});

afterEach(() => window.history.replaceState(null, '', '/'));

describe('connecting', () => {
  it('notes the trip, leaves for the provider and comes back to Settings › Account, spinning', async () => {
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    expect(user.createExternalAccount).toHaveBeenCalledExactlyOnceWith({
      strategy: 'oauth_google',
      redirectUrl: `${window.location.origin}/settings/account?connecting=google`,
    });
    expect(leave).toHaveBeenCalledExactlyOnceWith(PROVIDER_PAGE.href);
    expect(JSON.parse(sessionStorage.getItem('gli.connectTrip') ?? '{}')).toMatchObject({
      provider: 'google',
      linkId: 'ea_new',
    });
    expect(result.current.busy).toEqual({ kind: 'connecting', provider: 'google' });
    expect(m.toast).not.toHaveBeenCalled();
  });

  /** A removal that lands, as Clerk's does: the link is off the account after it. */
  const landsOff = (a: Account) =>
    a.destroy.mockImplementationOnce(async () => {
      user.externalAccounts = user.externalAccounts.filter((x) => x !== a);
    });

  it('first removes that provider’s leftovers from earlier trips, and goes even if one won’t', async () => {
    const stuck = account('google', '', LAPSED, 'ea_stuck');
    stuck.destroy.mockRejectedValueOnce(coded('anything'));
    const old = account('google', '', { status: 'failed' }, 'ea_old');
    landsOff(old);
    const apple = account('apple', '', LAPSED, 'ea_apple_old');
    const kept = account('google', 'k@gmail.com', { status: 'verified' }, 'ea_kept');
    user.externalAccounts = [stuck, old, apple, kept];
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    expect(stuck.destroy).toHaveBeenCalledOnce();
    expect(old.destroy).toHaveBeenCalledOnce();
    expect(apple.destroy).not.toHaveBeenCalled();
    expect(kept.destroy).not.toHaveBeenCalled();
    expect(leave).toHaveBeenCalledOnce();
    // Nobody is told the stuck one stayed; Sentry is, with no account or address.
    expect(m.toast).not.toHaveBeenCalled();
    expect(m.sentry).toHaveBeenCalledExactlyOnceWith(
      'An earlier connect trip’s link stayed on the account',
      {
        level: 'warning',
        tags: { flow: 'sign-in-connect-leftover', provider: 'google', why: 'failed' },
      },
    );
    expect(JSON.stringify(m.sentry.mock.calls)).not.toMatch(/ea_|@/);
  });

  it('judges leftovers by the account: one that resolved and stayed (offline) is reported, ones that went are not', async () => {
    const stays = account('google', '', LAPSED, 'ea_stays');
    user.externalAccounts = [stays];
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    expect(user.reload).toHaveBeenCalled();
    expect(m.sentry).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      level: 'warning',
      tags: { flow: 'sign-in-connect-leftover', provider: 'google', why: 'unchanged' },
    });
    expect(leave).toHaveBeenCalledOnce();

    m.sentry.mockClear();
    leave.mockClear();
    const gone = account('apple', '', { status: 'expired' }, 'ea_gone');
    landsOff(gone);
    user.externalAccounts = [gone];
    const { result: again } = hook();
    await act(async () => again.current.onConnect('apple'));
    expect(m.sentry).not.toHaveBeenCalled();
    expect(leave).toHaveBeenCalledOnce();
  });

  it('reports nothing with no leftovers, or without a DSN', async () => {
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    expect(m.sentry).not.toHaveBeenCalled();
    m.sentryOn = false;
    user.externalAccounts = [account('google', '', LAPSED, 'ea_stays')];
    const { result: again } = hook();
    await act(async () => again.current.onConnect('google'));
    expect(m.sentry).not.toHaveBeenCalled();
  });

  it('lets Clerk ask for a fresh session when a leftover’s removal wants one, and reports nothing', async () => {
    const stuck = account('google', '', LAPSED, 'ea_stuck');
    stuck.destroy.mockRejectedValueOnce(
      new ClerkAPIResponseError('reverify', {
        data: [{ code: 'session_reverification_required', message: 'reverify' }],
        status: 403,
      }),
    );
    landsOff(stuck);
    user.externalAccounts = [stuck];
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    // The wrapper saw it, confirmed, and ran the press again, which took the leftover off.
    expect(m.confirmations).toBe(1);
    expect(stuck.destroy).toHaveBeenCalledTimes(2);
    expect(user.externalAccounts).toEqual([]);
    expect(m.sentry).not.toHaveBeenCalled();
    expect(user.createExternalAccount).toHaveBeenCalledOnce();
    expect(leave).toHaveBeenCalledOnce();
  });

  it('reloads before choosing what to clear: a link another tab just finished is left alone', async () => {
    // This tab's copy still holds the link unfinished; Clerk's account, once reloaded, has it done.
    const cached = account('google', 'k@gmail.com', LAPSED, 'ea_done');
    user.externalAccounts = [cached];
    const done = { ...cached, verification: { status: 'verified' }, destroy: vi.fn() };
    user.reload.mockImplementationOnce(async () => {
      m.clerkUser = { ...user, externalAccounts: [done] };
      return {};
    });
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    expect(user.reload).toHaveBeenCalled();
    expect(cached.destroy).not.toHaveBeenCalled();
    expect(done.destroy).not.toHaveBeenCalled();
    expect(m.sentry).not.toHaveBeenCalled();
  });

  it('leaves another tab’s trip under way: its return then reads its own link and says it connected', async () => {
    // Tab A has started a trip: its link waits on the consent page, its marker in A's own storage.
    const tabA = account('google', '', UNDER_WAY(), 'ea_tab_a');
    user.externalAccounts = [tabA];
    // Tab B presses Connect Google, with no trip of its own.
    const { result: tabB, unmount } = hook();
    await act(async () => tabB.current.onConnect('google'));
    expect(tabA.destroy).not.toHaveBeenCalled();
    expect(m.sentry).not.toHaveBeenCalled();
    expect(user.createExternalAccount).toHaveBeenCalledOnce();
    expect(leave).toHaveBeenCalledOnce();
    unmount();
    // Tab A comes back from Google, which finished its link; B's is still out there, unfinished.
    sessionStorage.clear();
    writeTrip({ provider: 'google', linkId: 'ea_tab_a', at: Date.now() });
    window.history.replaceState(null, '', '/settings/account?connecting=google');
    user.externalAccounts = [
      account('google', 'kate.d@gmail.com', { status: 'verified' }, 'ea_tab_a'),
      account('google', '', UNDER_WAY(), 'ea_new'),
    ];
    hook();
    await waitFor(() => expect(m.toast).toHaveBeenCalledOnce());
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Google is connected. Next time, Continue with Google signs you in.',
    });
  });

  it('still clears this tab’s own abandoned trip, unexpired, and nobody else’s', async () => {
    const mine = account('google', '', UNDER_WAY(), 'ea_mine');
    landsOff(mine);
    const theirs = account('google', '', UNDER_WAY(), 'ea_theirs');
    user.externalAccounts = [mine, theirs];
    // This tab went to Google and came Back without finishing: its marker still names its link.
    writeTrip({ provider: 'google', linkId: 'ea_mine', at: Date.now() - 60_000 });
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    expect(mine.destroy).toHaveBeenCalledOnce();
    expect(theirs.destroy).not.toHaveBeenCalled();
    expect(m.sentry).not.toHaveBeenCalled();
    expect(JSON.parse(sessionStorage.getItem('gli.connectTrip') ?? '{}')).toMatchObject({
      linkId: 'ea_new',
    });
  });

  it('clears an unverified link past its expiry, and failed and expired ones, as before', async () => {
    const lapsed = account('google', '', LAPSED, 'ea_lapsed');
    const failed = account('google', '', { status: 'failed' }, 'ea_failed');
    const expired = account('google', '', { status: 'expired' }, 'ea_expired');
    for (const a of [lapsed, failed, expired]) landsOff(a);
    user.externalAccounts = [lapsed, failed, expired];
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    for (const a of [lapsed, failed, expired]) expect(a.destroy).toHaveBeenCalledOnce();
    expect(m.sentry).not.toHaveBeenCalled();
    expect(leave).toHaveBeenCalledOnce();
  });

  it('never clears a link with no verification at all', async () => {
    const odd = {
      ...account('google', '', { status: 'unverified' }, 'ea_odd'),
      verification: null,
    };
    user.externalAccounts = [odd as unknown as Account];
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    expect(odd.destroy).not.toHaveBeenCalled();
    expect(leave).toHaveBeenCalledOnce();
  });

  it('asks for a fresh session first when Clerk wants one, then goes', async () => {
    user.createExternalAccount.mockRejectedValueOnce(REVERIFY);
    const { result } = hook();
    await act(async () => result.current.onConnect('apple'));
    expect(m.confirmations).toBe(1);
    expect(leave).toHaveBeenCalledOnce();
  });

  it('draws ready again when the page comes back from the browser’s cache', async () => {
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    expect(result.current.busy).toBeNull();
  });

  it.each([
    [
      'no provider address',
      {
        id: 'ea_new',
        verification: { status: 'unverified', externalVerificationRedirectURL: null },
      },
    ],
    // clerk-js answers an offline request with nothing: an empty link.
    ['an empty link (offline)', { id: undefined, verification: null }],
    ['nothing at all', undefined],
  ])('says it couldn’t start, for %s, and notes no trip', async (_, answer) => {
    user.createExternalAccount.mockResolvedValueOnce(answer);
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    expect(leave).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('gli.connectTrip')).toBeNull();
    expect(result.current.busy).toBeNull();
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'We couldn’t start connecting Google. Try again in a moment.',
      tone: 'bad',
    });
  });

  it('says nothing when the person closes “confirm it’s you”', async () => {
    user.createExternalAccount.mockRejectedValueOnce(canceled());
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    expect(m.toast).not.toHaveBeenCalled();
    expect(result.current.busy).toBeNull();
  });

  it('tells the network from Clerk’s limit, and never says “taken” before the trip', async () => {
    const { result } = hook();
    for (const error of [
      new TypeError('Failed to fetch'),
      coded('too_many_requests'),
      coded('external_account_exists'),
    ]) {
      user.createExternalAccount.mockRejectedValueOnce(error);
      await act(async () => result.current.onConnect('google'));
    }
    expect(m.toast.mock.calls.map(([t]) => t.title)).toEqual([
      'Couldn’t reach Gli. Check your connection and try again.',
      'Too many tries. Wait a few minutes, then try again.',
      'We couldn’t start connecting Google. Try again in a moment.',
    ]);
    expect(JSON.stringify(m.toast.mock.calls)).not.toContain('kate@');
  });

  it('starts one trip at a time, and none without a user', async () => {
    const { result } = hook();
    await act(async () => {
      result.current.onConnect('google');
      result.current.onConnect('apple');
    });
    expect(user.createExternalAccount).toHaveBeenCalledOnce();
    m.user = null;
    const { result: none } = hook();
    await act(async () => none.current.onConnect('google'));
    expect(user.createExternalAccount).toHaveBeenCalledOnce();
  });
});

describe('the way back', () => {
  const backFrom = (provider: string, search = '') =>
    window.history.replaceState(null, '', `/settings/account?connecting=${provider}${search}`);
  const tripTo = (provider: 'google' | 'apple', linkId: string, at = Date.now()) =>
    writeTrip({ provider, linkId, at });

  it('says it’s connected, counts it by provider, and takes the marker off, keeping the rest', async () => {
    backFrom('google', '&from=mail');
    tripTo('google', 'ea_google');
    user.externalAccounts = [account('google', 'kate.d@gmail.com')];
    hook();
    await waitFor(() => expect(m.toast).toHaveBeenCalledOnce());
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Google is connected. Next time, Continue with Google signs you in.',
    });
    await waitFor(() =>
      expect(m.capture).toHaveBeenCalledExactlyOnceWith('sign_in_connected', {
        provider: 'google',
      }),
    );
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/settings/account?from=mail', {
      replace: true,
    });
    expect(sessionStorage.getItem('gli.connectTrip')).toBeNull();
  });

  it('holds the count until the analytics client is live, then sends it once', async () => {
    m.analyticsLive = false;
    backFrom('google');
    tripTo('google', 'ea_google');
    user.externalAccounts = [account('google', 'k@gmail.com')];
    const { rerender } = hook();
    await waitFor(() => expect(m.toast).toHaveBeenCalledOnce());
    expect(m.capture).not.toHaveBeenCalled();
    m.analyticsLive = true;
    rerender();
    rerender();
    expect(m.capture).toHaveBeenCalledExactlyOnceWith('sign_in_connected', { provider: 'google' });
  });

  it.each([
    [
      'external_account_exists',
      'That Apple account is already linked to another Gli account, so we didn’t connect it.',
    ],
    [
      'form_identifier_exists',
      'That Apple account’s email is already on another Gli account, so we didn’t connect it.',
    ],
    ['oauth_access_denied', 'Apple wasn’t connected, so nothing changed.'],
    ['oauth_token_exchange_error', 'Apple didn’t connect. Try again in a little while.'],
  ])('says %s in our words, and counts nothing', async (code, words) => {
    backFrom('apple');
    tripTo('apple', 'ea_apple');
    user.externalAccounts = [
      account('apple', 'x@privaterelay.appleid.com', {
        status: 'unverified',
        error: { code, longMessage: 'Clerk’s own words about x@privaterelay.appleid.com' },
      }),
    ];
    hook();
    await waitFor(() => expect(m.toast).toHaveBeenCalledOnce());
    expect(m.toast).toHaveBeenCalledWith({ title: words, tone: 'bad' });
    expect(m.capture).not.toHaveBeenCalled();
  });

  it('reads this trip’s link, never an earlier trip’s failed one', async () => {
    backFrom('google');
    tripTo('google', 'ea_now');
    user.externalAccounts = [
      account(
        'google',
        'k@gmail.com',
        {
          status: 'unverified',
          error: { code: 'external_account_exists' },
        },
        'ea_before',
      ),
      account(
        'google',
        'k@gmail.com',
        { status: 'unverified', error: { code: 'oauth_access_denied' } },
        'ea_now',
      ),
    ];
    hook();
    await waitFor(() => expect(m.toast).toHaveBeenCalledOnce());
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Google wasn’t connected, so nothing changed.',
      tone: 'bad',
    });
  });

  it.each([
    ['no trip behind it (typed, bookmarked, from history)', () => {}],
    [
      'a trip older than its window',
      () => tripTo('google', 'ea_google', Date.now() - TRIP_TTL_MS - 1),
    ],
    ['another provider’s trip', () => tripTo('apple', 'ea_google')],
  ])('says and counts nothing for a marker with %s, and takes it off', async (_, arrange) => {
    backFrom('google');
    arrange();
    user.externalAccounts = [account('google', 'k@gmail.com')];
    hook();
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    expect(m.toast).not.toHaveBeenCalled();
    expect(m.capture).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('gli.connectTrip')).toBeNull();
  });

  it('waits for Clerk’s user, then says it once', async () => {
    backFrom('google');
    tripTo('google', 'ea_google');
    m.isLoaded = false;
    const { rerender } = hook();
    expect(m.toast).not.toHaveBeenCalled();
    m.isLoaded = true;
    user.externalAccounts = [account('google', 'k@gmail.com')];
    rerender();
    rerender();
    await waitFor(() => expect(m.toast).toHaveBeenCalledOnce());
  });

  it('says nothing on an ordinary visit, or for a provider it doesn’t offer', () => {
    hook();
    backFrom('microsoft');
    hook();
    expect(m.toast).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('disconnecting', () => {
  /** Clerk's answer to a removal: its user no longer holds the link. */
  const removes = (a: Account) =>
    a.destroy.mockImplementationOnce(async () => {
      m.clerkUser = { ...user, externalAccounts: user.externalAccounts.filter((x) => x !== a) };
    });

  it('removes a link, says so, and counts it by provider', async () => {
    const apple = account('apple', 'k@icloud.com');
    user.externalAccounts = [apple];
    removes(apple);
    const { result } = hook();
    await act(async () => {
      expect(await result.current.onDisconnect('apple')).toBe(true);
    });
    expect(apple.destroy).toHaveBeenCalledOnce();
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Apple is disconnected. You can still sign in with a code sent to your email.',
    });
    expect(m.capture).toHaveBeenCalledExactlyOnceWith('sign_in_disconnected', {
      provider: 'apple',
    });
  });

  it('says it worked when the link is gone, even if the reload after throws', async () => {
    const apple = account('apple', 'k@icloud.com');
    user.externalAccounts = [apple];
    removes(apple);
    user.reload.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { result } = hook();
    await act(async () => {
      expect(await result.current.onDisconnect('apple')).toBe(true);
    });
    expect(m.capture).toHaveBeenCalledOnce();
    expect(result.current.busy).toBeNull();
  });

  it('offline, where Clerk answers with nothing and the link stays, says it didn’t', async () => {
    const apple = account('apple', 'k@icloud.com');
    user.externalAccounts = [apple];
    const { result } = hook();
    await act(async () => {
      expect(await result.current.onDisconnect('apple')).toBe(false);
    });
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'We couldn’t disconnect Apple. Try again.',
      tone: 'bad',
    });
    expect(m.capture).not.toHaveBeenCalled();
  });

  it('a removal lost on the network with the link still there says it couldn’t check, never that it failed', async () => {
    const apple = account('apple', 'k@icloud.com');
    apple.destroy.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    user.externalAccounts = [apple];
    const { result } = hook();
    await act(async () => {
      expect(await result.current.onDisconnect('apple')).toBe(false);
    });
    expect(user.reload).toHaveBeenCalled();
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'We couldn’t check that went through. Check your connection and try again.',
      tone: 'bad',
    });
    expect(m.capture).not.toHaveBeenCalled();
  });

  it('a removal whose answer was lost but which landed says it worked', async () => {
    const apple = account('apple', 'k@icloud.com');
    apple.destroy.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    user.externalAccounts = [apple];
    // The reload after finds the link gone: the removal reached Clerk.
    user.reload.mockImplementationOnce(async () => {
      m.clerkUser = { ...user, externalAccounts: [] };
      return {};
    });
    const { result } = hook();
    await act(async () => {
      expect(await result.current.onDisconnect('apple')).toBe(true);
    });
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Apple is disconnected. You can still sign in with a code sent to your email.',
    });
  });

  it('never removes a link on an account with no email, where it may be the last way in, and says why', async () => {
    const apple = account('apple', 'k@icloud.com');
    user.externalAccounts = [apple];
    (user as { primaryEmailAddress: unknown }).primaryEmailAddress = null;
    const { result } = hook();
    expect(result.current.links[1]?.canDisconnect).toBe(false);
    await act(async () => {
      expect(await result.current.onDisconnect('apple')).toBe(true);
    });
    expect(apple.destroy).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Your account has no email to sign in with, so Apple stays connected.',
      tone: 'bad',
    });
  });

  it('judges a disconnect from the account at the press, not as the row was drawn: a refusal there toasts once and closes the confirm', async () => {
    const google = account('google', 'kate.renamed@gmail.com');
    user.externalAccounts = [google];
    const { result } = hook();
    expect(result.current.links[0]?.canDisconnect).toBe(true);
    // Since the row was drawn, another tab changed the email, and Clerk tied it to this link.
    m.clerkUser = {
      ...user,
      primaryEmailAddress: { ...user.primaryEmailAddress, linkedTo: [{ id: 'ea_google' }] },
    };
    await act(async () => {
      expect(await result.current.onDisconnect('google')).toBe(true);
    });
    expect(google.destroy).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title:
        'Your Gli email is this Google account’s, so it stays connected. Change your email to disconnect it.',
      tone: 'bad',
    });
    expect(m.capture).not.toHaveBeenCalled();
    expect(result.current.busy).toBeNull();
  });

  it('never removes the link the account’s email belongs to', async () => {
    const google = account('google', 'kate.renamed@gmail.com');
    user.primaryEmailAddress.linkedTo = [{ id: 'ea_google' }];
    user.externalAccounts = [google];
    const { result } = hook();
    expect(result.current.links[0]?.canDisconnect).toBe(false);
    await act(async () => {
      expect(await result.current.onDisconnect('google')).toBe(true);
    });
    expect(google.destroy).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenCalledOnce();
  });

  it('says a refusal in our words, and nothing when “confirm it’s you” is closed', async () => {
    const apple = account('apple', 'k@icloud.com');
    apple.destroy.mockRejectedValueOnce(coded('identification_deletion_failed'));
    apple.destroy.mockRejectedValueOnce(canceled());
    user.externalAccounts = [apple];
    const { result } = hook();
    await act(async () => {
      expect(await result.current.onDisconnect('apple')).toBe(false);
    });
    await act(async () => {
      expect(await result.current.onDisconnect('apple')).toBe(false);
    });
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'We couldn’t disconnect Apple. Try again.',
      tone: 'bad',
    });
    expect(result.current.busy).toBeNull();
  });

  it('never says “taken” for a refused removal', async () => {
    const apple = account('apple', 'k@icloud.com');
    apple.destroy.mockRejectedValueOnce(coded('external_account_exists'));
    user.externalAccounts = [apple];
    const { result } = hook();
    await act(async () => {
      await result.current.onDisconnect('apple');
    });
    expect(m.toast).toHaveBeenCalledWith({
      title: 'We couldn’t disconnect Apple. Try again.',
      tone: 'bad',
    });
  });

  it('says a link another tab already took off is disconnected, removes nothing and counts nothing', async () => {
    const google = account('google', 'kate@gmail.com');
    user.externalAccounts = [google];
    const { result } = hook();
    expect(result.current.links[0]?.canDisconnect).toBe(true);
    m.clerkUser = { ...user, externalAccounts: [] };
    await act(async () => {
      expect(await result.current.onDisconnect('google')).toBe(true);
    });
    expect(google.destroy).not.toHaveBeenCalled();
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Google is disconnected. You can still sign in with a code sent to your email.',
    });
    expect(m.capture).not.toHaveBeenCalled();
  });

  it('does nothing without a user, or while a removal is already going', async () => {
    const apple = account('apple', 'k@icloud.com');
    user.externalAccounts = [apple];
    let finish = () => {};
    apple.destroy.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finish = () => resolve(undefined);
        }),
    );
    const { result } = hook();
    let first: Promise<boolean> = Promise.resolve(false);
    act(() => {
      first = result.current.onDisconnect('apple');
    });
    await act(async () => {
      expect(await result.current.onDisconnect('apple')).toBe(false);
    });
    expect(apple.destroy).toHaveBeenCalledOnce();
    await act(async () => {
      finish();
      await first;
    });
    m.user = null;
    m.clerkUser = null;
    const { result: signedOut } = hook();
    await act(async () => {
      expect(await signedOut.current.onDisconnect('apple')).toBe(false);
    });
    expect(m.toast).toHaveBeenCalledOnce();
  });
});
