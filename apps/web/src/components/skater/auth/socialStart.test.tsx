import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSyncExternalStore } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FAILURE_COPY } from './authFlow';
import { SSO_LEAVE_MS } from './CodeFlow';
import { SignInFlow } from './SignInFlow';
import { SignUpFlow } from './SignUpFlow';

/**
 * Clerk's coupling, modeled: `useSignIn()` hands out a future bound to one sign-in resource;
 * `reset()` makes a new resource, which arrives on the next render; and `sso` on an attempt that
 * has an id but no provider address does nothing and returns no error (clerk-js 6.44). An attempt
 * an emailed code started before a reload is such an attempt.
 */
type Resource = { id: string | undefined; url: string | null };

const clerk = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { resource: { id: undefined, url: null } as Resource, departed: [] as string[] };
  const future = (resource: Resource) => ({
    get id() {
      return resource.id;
    },
    status: 'needs_identifier',
    emailCode: {
      sendCode: async () => ({ error: null }),
      verifyCode: async () => ({ error: null }),
    },
    phoneCode: {
      sendCode: async () => ({ error: null }),
      verifyCode: async () => ({ error: null }),
    },
    passkey: async () => ({ error: null }),
    ticket: async () => ({ error: null }),
    finalize: async () => ({ error: null }),
    reset: async () => {
      state.resource = { id: undefined, url: null };
      current = future(state.resource);
      for (const l of listeners) l();
      return { error: null };
    },
    sso: async ({ strategy }: { strategy: string }) => {
      // Bound to the resource it was made for, even after a reset replaced it.
      if (resource.id !== undefined && resource.url === null) return { error: null };
      resource.id ??= 'sia_new';
      resource.url = `https://accounts.example/${strategy}`;
      state.departed.push(resource.url);
      window.dispatchEvent(new Event('beforeunload'));
      return { error: null };
    },
  });
  let current = future(state.resource);
  return {
    state,
    listeners,
    current: () => current,
    stale: () => {
      state.resource = { id: 'sia_from_email', url: null };
      current = future(state.resource);
    },
  };
});

vi.mock('@clerk/tanstack-react-start', () => ({
  useSignIn: () => {
    const signIn = useSyncExternalStore((l) => {
      clerk.listeners.add(l);
      return () => clerk.listeners.delete(l);
    }, clerk.current);
    return { signIn };
  },
  useSignUp: () => ({ signUp: { reset: async () => ({ error: null }) } }),
}));
vi.mock('./passkeySupport', () => ({ usePasskeySupport: () => false }));
vi.mock('../../../lib/analytics', () => ({ useAnalytics: () => ({ capture: vi.fn() }) }));

const link = <a href="/other">Other</a>;

beforeEach(() => {
  clerk.state.departed = [];
  clerk.stale();
});

describe('leaving for a provider on an attempt left from before', () => {
  it.each([
    ['sign-in', SignInFlow, 'Sign in with Google'],
    ['sign-up', SignUpFlow, 'Sign up with Google'],
  ] as const)(
    'the %s card starts afresh as it mounts, so the press leaves',
    async (_, Flow, name) => {
      const user = userEvent.setup();
      render(<Flow otherLink={link} />);
      await waitFor(() => expect(clerk.state.resource.id).toBeUndefined());
      await user.click(screen.getByRole('button', { name }));
      await waitFor(() =>
        expect(clerk.state.departed).toEqual(['https://accounts.example/oauth_google']),
      );
    },
  );

  it('a press that went nowhere says so, and the next press leaves', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<SignInFlow otherLink={link} />);
      await waitFor(() => expect(clerk.state.resource.id).toBeUndefined());
      // An attempt that went stale after the card mounted (another tab, say).
      act(() => {
        clerk.stale();
        for (const l of clerk.listeners) l();
      });
      await user.click(screen.getByRole('button', { name: 'Sign in with Google' }));
      await act(() => vi.advanceTimersByTimeAsync(SSO_LEAVE_MS + 50));
      expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.sso_failed);
      expect(clerk.state.departed).toEqual([]);
      await user.click(screen.getByRole('button', { name: 'Sign in with Google' }));
      await waitFor(() => expect(clerk.state.departed).toHaveLength(1));
    } finally {
      vi.useRealTimers();
    }
  });
});
