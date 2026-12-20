import { ClerkRuntimeError } from '@clerk/shared/error';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  user: null as unknown,
  isLoaded: true,
  toast: vi.fn(),
  capture: vi.fn(),
  confirmations: 0,
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useUser: () => ({ user: m.user, isLoaded: m.isLoaded }),
  // Clerk's reverification: a call refused for want of a fresh session opens "confirm it's you", and
  // once that's done runs the same call again. Here it confirms at once.
  useReverification:
    <A extends unknown[], R>(fetcher: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      try {
        return await fetcher(...args);
      } catch (error) {
        if ((error as typeof REVERIFY | null)?.clerk_error?.reason !== 'reverification-error') {
          throw error;
        }
        m.confirmations += 1;
        return fetcher(...args);
      }
    },
}));
vi.mock('../../kit/toast', () => ({ toast: m.toast }));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: m.capture }),
}));

import { useSignInLinks } from './useSignInLinks';

const REVERIFY = { clerk_error: { type: 'forbidden', reason: 'reverification-error' } };
const cancelled = () => new ClerkRuntimeError('closed', { code: 'reverification_cancelled' });
const coded = (code: string) =>
  Object.assign(new Error(`${code}: kate@example.org`), { errors: [{ code }] });
const PROVIDER_PAGE = new URL('https://accounts.google.com/o/oauth2/auth?state=x');

function account(
  provider: string,
  emailAddress: string,
  verification: { status: string; error?: unknown } = { status: 'verified' },
) {
  return {
    id: `ea_${provider}`,
    provider,
    emailAddress,
    verification,
    destroy: vi.fn(async () => undefined),
  };
}

let user: {
  primaryEmailAddress: { emailAddress: string };
  externalAccounts: ReturnType<typeof account>[];
  createExternalAccount: ReturnType<typeof vi.fn>;
  reload: ReturnType<typeof vi.fn>;
};
const navigate = vi.fn();
const leave = vi.fn();
const hook = () => renderHook(() => useSignInLinks({ onNavigate: navigate, leave }));

beforeEach(() => {
  vi.clearAllMocks();
  m.confirmations = 0;
  m.isLoaded = true;
  user = {
    primaryEmailAddress: { emailAddress: 'kate@example.com' },
    externalAccounts: [],
    createExternalAccount: vi.fn(async () => ({
      verification: { status: 'unverified', externalVerificationRedirectURL: PROVIDER_PAGE },
    })),
    reload: vi.fn(async () => ({})),
  };
  m.user = user;
});

afterEach(() => window.history.replaceState(null, '', '/'));

describe('connecting', () => {
  it('leaves for the provider and comes back to Settings › Account, still spinning', async () => {
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    expect(user.createExternalAccount).toHaveBeenCalledExactlyOnceWith({
      strategy: 'oauth_google',
      redirectUrl: `${window.location.origin}/settings/account?connecting=google`,
    });
    expect(leave).toHaveBeenCalledExactlyOnceWith(PROVIDER_PAGE.href);
    expect(result.current.busy).toEqual({ kind: 'connecting', provider: 'google' });
    expect(m.toast).not.toHaveBeenCalled();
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

  it('says so when Clerk gives no provider address to go to', async () => {
    user.createExternalAccount.mockResolvedValueOnce({
      verification: { status: 'unverified', externalVerificationRedirectURL: null },
    });
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    expect(leave).not.toHaveBeenCalled();
    expect(result.current.busy).toBeNull();
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'We couldn’t start connecting Google. Try again in a moment.',
      tone: 'bad',
    });
  });

  it('says nothing when the person closes “confirm it’s you”', async () => {
    user.createExternalAccount.mockRejectedValueOnce(cancelled());
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    expect(m.toast).not.toHaveBeenCalled();
    expect(result.current.busy).toBeNull();
  });

  it('tells the network from Clerk’s limit, in our words', async () => {
    user.createExternalAccount.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { result } = hook();
    await act(async () => result.current.onConnect('google'));
    user.createExternalAccount.mockRejectedValueOnce(coded('too_many_requests'));
    await act(async () => result.current.onConnect('google'));
    expect(m.toast.mock.calls.map(([t]) => t.title)).toEqual([
      'Couldn’t reach Gli. Check your connection and try again.',
      'Too many tries. Wait a minute, then try again.',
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
  const backFrom = (provider: string) =>
    window.history.replaceState(null, '', `/settings/account?connecting=${provider}`);

  it('says it’s connected, counts it by provider, and takes the marker off', async () => {
    backFrom('google');
    user.externalAccounts = [account('google', 'kate.d@gmail.com')];
    hook();
    await waitFor(() => expect(m.toast).toHaveBeenCalledOnce());
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Google is connected. Next time, Continue with Google signs you in.',
    });
    expect(m.capture).toHaveBeenCalledExactlyOnceWith('sign_in_connected', { provider: 'google' });
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/settings/account', { replace: true });
  });

  it.each([
    [
      'external_account_exists',
      'That Apple account is already linked to another Gli account, so we didn’t connect it.',
    ],
    ['oauth_access_denied', 'Apple wasn’t connected, so nothing changed.'],
    ['oauth_token_exchange_error', 'Apple didn’t connect. Try again in a little while.'],
  ])('says %s in our words, and counts nothing', async (code, words) => {
    backFrom('apple');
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

  it('waits for Clerk’s user, then says it once', async () => {
    backFrom('google');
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
  it('removes a link, says so, and counts it by provider', async () => {
    const apple = account('apple', 'k@icloud.com');
    user.externalAccounts = [apple];
    const { result } = hook();
    let gone = false;
    await act(async () => {
      gone = await result.current.onDisconnect('apple');
    });
    expect(gone).toBe(true);
    expect(apple.destroy).toHaveBeenCalledOnce();
    expect(user.reload).toHaveBeenCalledOnce();
    expect(m.toast).toHaveBeenCalledWith({
      title: 'Apple is disconnected. You can still sign in with a code sent to your email.',
    });
    expect(m.capture).toHaveBeenCalledExactlyOnceWith('sign_in_disconnected', {
      provider: 'apple',
    });
  });

  it('never removes the link the account’s email came from', async () => {
    const google = account('google', 'kate@example.com');
    user.externalAccounts = [google];
    const { result } = hook();
    expect(result.current.links[0]?.canDisconnect).toBe(false);
    await act(async () => {
      expect(await result.current.onDisconnect('google')).toBe(false);
    });
    expect(google.destroy).not.toHaveBeenCalled();
  });

  it('says a failure in our words, and nothing when “confirm it’s you” is closed', async () => {
    const apple = account('apple', 'k@icloud.com');
    apple.destroy.mockRejectedValueOnce(coded('identification_deletion_failed'));
    apple.destroy.mockRejectedValueOnce(cancelled());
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

  it('does nothing for a provider that isn’t connected', async () => {
    const { result } = hook();
    await act(async () => {
      expect(await result.current.onDisconnect('google')).toBe(false);
    });
    expect(m.toast).not.toHaveBeenCalled();
  });
});
