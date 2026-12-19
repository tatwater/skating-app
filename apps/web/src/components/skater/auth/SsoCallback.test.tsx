import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearHandedFailure, peekHandedFailure } from './authHandoff';
import { SSO_SLOW_MS, SsoCallback } from './SsoCallback';

/**
 * The way back from Google, with Clerk's `<HandleSSOCallback />` stood in for: the page answers the
 * ways Clerk's component gives up, and the ones it has no branch for, with a word for the card.
 */
type Props = {
  navigateToApp: (p: {
    session: { currentTask?: unknown } | null;
    decorateUrl: (u: string) => string;
  }) => void;
  navigateToSignIn: () => void;
  navigateToSignUp: () => void;
};

const verification = (status: string | null = null, error: unknown = null) => ({ status, error });

const m = vi.hoisted(() => ({
  props: null as Props | null,
  loaded: true,
  signIn: {} as Record<string, unknown>,
  signUp: {} as Record<string, unknown>,
  signInErrors: { raw: null as unknown[] | null },
  signUpErrors: { raw: null as unknown[] | null },
}));

vi.mock('@clerk/tanstack-react-start', () => ({
  useClerk: () => ({ loaded: m.loaded }),
  useSignIn: () => ({ signIn: m.signIn, errors: m.signInErrors }),
  useSignUp: () => ({ signUp: m.signUp, errors: m.signUpErrors }),
  HandleSSOCallback: (props: Props) => {
    m.props = props;
    return <div id="clerk-captcha" />;
  },
}));

const navigate = vi.fn();
const props = () => m.props as Props;

beforeEach(() => {
  vi.clearAllMocks();
  clearHandedFailure();
  m.props = null;
  m.loaded = true;
  m.signIn = {
    id: 'sia_1',
    status: 'needs_identifier',
    firstFactorVerification: verification('unverified'),
    isTransferable: false,
    protectCheck: null,
    existingSession: undefined,
  };
  m.signUp = {
    id: undefined,
    status: null,
    verifications: { externalAccount: verification() },
    isTransferable: false,
    protectCheck: null,
    existingSession: undefined,
  };
  m.signInErrors = { raw: null };
  m.signUpErrors = { raw: null };
});

afterEach(() => vi.useRealTimers());

describe('SsoCallback', () => {
  it('draws the wait, with Clerk’s component and its bot-check element inside the card', () => {
    const { container } = render(<SsoCallback navigate={navigate} />);
    expect(screen.getByRole('progressbar', { name: 'Signing in' })).toBeInTheDocument();
    expect(container.querySelector('#clerk-captcha')).not.toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('sends a closed sign-up back to the sign-in card, with its word', () => {
    render(<SsoCallback navigate={navigate} />);
    m.signUp = { ...m.signUp, id: 'sua_1', status: 'abandoned' };
    m.signUpErrors = { raw: [{ code: 'sign_up_mode_restricted', message: 'Clerk’s words' }] };
    act(() => props().navigateToSignUp());
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure()).toBe('sign_ups_closed');
  });

  it('sends a sign-up missing a field back to the sign-up card as incomplete', () => {
    render(<SsoCallback navigate={navigate} />);
    m.signUp = { ...m.signUp, id: 'sua_1', status: 'missing_requirements' };
    act(() => props().navigateToSignUp());
    expect(navigate).toHaveBeenCalledWith('/sign-up');
    expect(peekHandedFailure()).toBe('incomplete');
  });

  it('sends a sign-in Clerk gave up on back to the sign-in card, once', () => {
    render(<SsoCallback navigate={navigate} />);
    m.signIn = { ...m.signIn, status: 'needs_second_factor' };
    act(() => props().navigateToSignIn());
    act(() => props().navigateToSignUp());
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure()).toBe('incomplete');
  });

  it('reads a failed Google verification Clerk has no branch for, at once', () => {
    m.signIn = {
      ...m.signIn,
      firstFactorVerification: verification('failed', { code: 'oauth_access_denied' }),
    };
    render(<SsoCallback navigate={navigate} />);
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure()).toBe('sso_failed');
  });

  it('waits for Clerk to load before deciding there is nothing to do', () => {
    m.loaded = false;
    m.signIn = { ...m.signIn, id: undefined };
    const view = render(<SsoCallback navigate={navigate} />);
    expect(navigate).not.toHaveBeenCalled();
    m.loaded = true;
    view.rerender(<SsoCallback navigate={navigate} />);
    // An address typed by hand: no attempt at all, and no word.
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure()).toBeNull();
  });

  it('leaves a sign-in Clerk is still finishing alone', () => {
    m.signIn = {
      ...m.signIn,
      firstFactorVerification: verification('transferable', {
        code: 'external_account_not_found',
      }),
      isTransferable: true,
    };
    render(<SsoCallback navigate={navigate} />);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('moves nothing on success: the session turning active moves the gate', () => {
    render(<SsoCallback navigate={navigate} />);
    act(() => props().navigateToApp({ session: {}, decorateUrl: (u) => u }));
    expect(navigate).not.toHaveBeenCalled();
  });

  it('follows Safari’s cookie refresh, a full page load', () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...original,
        set href(url: string) {
          assign(url);
        },
      },
    });
    try {
      render(<SsoCallback navigate={navigate} />);
      act(() =>
        props().navigateToApp({ session: {}, decorateUrl: (u) => `https://clerk.example${u}` }),
      );
      expect(assign).toHaveBeenCalledWith('https://clerk.example/');
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });

  it('calls a session that still has a task incomplete', () => {
    render(<SsoCallback navigate={navigate} />);
    act(() =>
      props().navigateToApp({ session: { currentTask: { key: 'x' } }, decorateUrl: (u) => u }),
    );
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure()).toBe('incomplete');
  });

  it('offers a way back once it has waited too long', () => {
    vi.useFakeTimers();
    render(<SsoCallback navigate={navigate} />);
    expect(screen.queryByRole('button', { name: 'Back to sign in' })).toBeNull();
    act(() => vi.advanceTimersByTime(SSO_SLOW_MS));
    act(() => screen.getByRole('button', { name: 'Back to sign in' }).click());
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure()).toBe('sso_failed');
    expect(screen.queryByRole('button', { name: 'Back to sign in' })).toBeNull();
  });
});
