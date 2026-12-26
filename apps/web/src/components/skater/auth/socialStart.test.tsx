import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSyncExternalStore } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FAILURE_COPY } from './authFlow';
import { SignInFlow } from './SignInFlow';
import { SignUpFlow } from './SignUpFlow';
import { isLeaving } from './socialStart';

/**
 * Clerk's coupling, modeled on clerk-js 6.44's `SignInFuture`:
 *
 * - Before Clerk loads, `useSignIn()` hands out a stand-in with no id; once loaded, the real future.
 * - A future is bound to one sign-in resource; `reset()` makes a new resource, which arrives on the
 *   next render.
 * - `sso` creates an attempt only when the resource has no id or already has a provider address;
 *   otherwise it does nothing and returns no error. When the verification is `unverified` with an
 *   address, it sends the browser there (recorded in `departed`; no page event fires).
 * - `passkey({ flow: 'discoverable' })` creates an attempt with no provider address, then asks the
 *   browser, which the person closes here.
 */
type Resource = { id: string | undefined; url: string | null };

const clerk = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = {
    loaded: false,
    resource: { id: undefined, url: null } as Resource,
    departed: [] as string[],
  };
  const notify = () => {
    for (const l of listeners) l();
  };
  const future = (resource: Resource) => ({
    get id() {
      return resource.id;
    },
    get firstFactorVerification() {
      return {
        status: resource.url === null ? null : 'unverified',
        externalVerificationRedirectURL: resource.url === null ? null : new URL(resource.url),
      };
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
    passkey: async () => {
      resource.id = 'sia_passkey';
      resource.url = null;
      return { error: { code: 'passkey_retrieval_cancelled', message: 'closed' } };
    },
    // Refused, on an attempt it leaves behind.
    ticket: async () => {
      resource.id = 'sia_ticket';
      resource.url = null;
      return { error: { errors: [{ code: 'ticket_invalid', message: 'invalid' }] } };
    },
    finalize: async () => ({ error: null }),
    reset: async () => {
      state.resource = { id: undefined, url: null };
      current = future(state.resource);
      notify();
      return { error: null };
    },
    sso: async ({ strategy }: { strategy: string }) => {
      // Bound to the resource it was made for, even after a reset replaced it.
      if (resource.id !== undefined && resource.url === null) return { error: null };
      resource.id = 'sia_new';
      resource.url = `https://accounts.example/${strategy}`;
      state.departed.push(resource.url);
      return { error: null };
    },
  });
  // Before load: the stand-in, with no id and nothing behind it.
  const standIn = {
    ...future({ id: undefined, url: null }),
    get id() {
      return undefined;
    },
  };
  let current = future(state.resource);
  return {
    state,
    listeners,
    notify,
    current: () => (state.loaded ? current : standIn),
    stale: () => {
      state.resource = { id: 'sia_from_before', url: null };
      current = future(state.resource);
    },
    load: () => {
      state.loaded = true;
      notify();
    },
  };
});

vi.mock('@clerk/tanstack-react-start', async () => {
  const subscribe = (l: () => void) => {
    clerk.listeners.add(l);
    return () => {
      clerk.listeners.delete(l);
    };
  };
  return {
    useClerk: () => ({ loaded: useSyncExternalStore(subscribe, () => clerk.state.loaded) }),
    useSignIn: () => ({ signIn: useSyncExternalStore(subscribe, clerk.current) }),
    useSignUp: () => ({ signUp: { reset: async () => ({ error: null }) } }),
  };
});
const passkeys = vi.hoisted(() => ({ on: false }));
vi.mock('./passkeySupport', () => ({ usePasskeySupport: () => passkeys.on }));
vi.mock('../../../lib/analytics', () => ({ useAnalytics: () => ({ capture: vi.fn() }) }));

const link = <a href="/other">Other</a>;
const google = () => screen.getByRole('button', { name: 'Continue with Google' });

beforeEach(() => {
  clerk.state.departed = [];
  clerk.state.loaded = false;
  passkeys.on = false;
  // An attempt an emailed code started before a reload, waiting in Clerk's client.
  clerk.stale();
});

describe('leaving for a provider on an attempt left from before', () => {
  it.each([
    ['sign-in', SignInFlow],
    ['sign-up', SignUpFlow],
  ] as const)(
    'the %s card, drawn before Clerk loads, starts afresh once it does, so the press leaves',
    async (_, Flow) => {
      const user = userEvent.setup();
      render(<Flow otherLink={link} />);
      act(() => clerk.load());
      await waitFor(() => expect(clerk.state.resource.id).toBeUndefined());
      await user.click(google());
      await waitFor(() =>
        expect(clerk.state.departed).toEqual(['https://accounts.example/oauth_google']),
      );
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it.each([
    ['sign-in', SignInFlow],
    ['sign-up', SignUpFlow],
  ] as const)(
    'on the %s card, a press before Clerk loads waits, spinning, then leaves on a fresh attempt',
    async (_, Flow) => {
      const user = userEvent.setup();
      render(<Flow otherLink={link} />);
      await user.click(google());
      expect(google()).toHaveAttribute('aria-busy', 'true');
      expect(clerk.state.departed).toEqual([]);
      act(() => clerk.load());
      await waitFor(() =>
        expect(clerk.state.departed).toEqual(['https://accounts.example/oauth_google']),
      );
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it('a press after a passkey try that didn’t sign in leaves', async () => {
    passkeys.on = true;
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    act(() => clerk.load());
    await waitFor(() => expect(clerk.state.resource.id).toBeUndefined());
    await user.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
    await waitFor(() => expect(clerk.state.resource.id).toBeUndefined());
    await user.click(google());
    await waitFor(() => expect(clerk.state.departed).toHaveLength(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['Google', 'oauth_google'],
    ['Apple', 'oauth_apple'],
  ])('a press on %s after a sign-in link that didn’t work leaves', async (name, strategy) => {
    window.history.replaceState(null, '', '/sign-in?__clerk_ticket=tok_bad');
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    act(() => clerk.load());
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.ticket);
    await user.click(screen.getByRole('button', { name: `Continue with ${name}` }));
    await waitFor(() =>
      expect(clerk.state.departed).toEqual([`https://accounts.example/${strategy}`]),
    );
  });

  it('a passkey try after a sign-in link that didn’t work is made', async () => {
    passkeys.on = true;
    window.history.replaceState(null, '', '/sign-in?__clerk_ticket=tok_bad');
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    act(() => clerk.load());
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
    // Closed by the person: nothing said, and the buttons are back.
    await waitFor(() => expect(google()).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a press that went nowhere says so at once, and the next press leaves', async () => {
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    act(() => clerk.load());
    await waitFor(() => expect(clerk.state.resource.id).toBeUndefined());
    // An attempt that went stale after the card loaded (another tab, say).
    act(() => {
      clerk.stale();
      clerk.notify();
    });
    await user.click(google());
    expect(await screen.findByRole('alert', {}, { timeout: 500 })).toHaveTextContent(
      FAILURE_COPY.sso_failed,
    );
    expect(clerk.state.departed).toEqual([]);
    await user.click(google());
    await waitFor(() => expect(clerk.state.departed).toHaveLength(1));
  });
});

describe('isLeaving', () => {
  it('is true only while the verification is unverified with an address to go to', () => {
    const url = new URL('https://accounts.example/x');
    expect(isLeaving({ status: 'unverified', externalVerificationRedirectURL: url })).toBe(true);
    expect(isLeaving({ status: 'unverified', externalVerificationRedirectURL: null })).toBe(false);
    expect(isLeaving({ status: 'verified', externalVerificationRedirectURL: url })).toBe(false);
    expect(isLeaving(null)).toBe(false);
  });
});
