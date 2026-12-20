import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearHandedFailure, peekHandedFailure } from './authHandoff';
import { SSO_SLOW_MS, SsoCallback } from './SsoCallback';

/**
 * The way back from Google or Apple, with Clerk's `<HandleSSOCallback />` stood in for: the page answers the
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
  capture: vi.fn(),
  sentry: vi.fn(),
  signUpErrors: { raw: null as unknown[] | null },
}));

vi.mock('../../../lib/analytics', () => ({ useAnalytics: () => ({ capture: m.capture }) }));
vi.mock('@sentry/tanstackstart-react', () => ({ captureMessage: m.sentry }));
vi.mock('@/lib/env', async (original) => ({
  ...(await original<typeof import('@/lib/env')>()),
  isConfigured: { sentry: true },
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useClerk: () => ({ loaded: m.loaded }),
  useSignIn: () => ({ signIn: m.signIn, errors: m.signInErrors }),
  useSignUp: () => ({ signUp: m.signUp, errors: m.signUpErrors }),
  HandleSSOCallback: (props: Props) => {
    m.props = props;
    return <div data-testid="handle-sso-callback" />;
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
  it('draws the wait, with Clerk’s component inside the card', () => {
    render(<SsoCallback navigate={navigate} from="sign-in" />);
    expect(screen.getByRole('progressbar', { name: 'Signing in' })).toBeInTheDocument();
    expect(screen.getByTestId('handle-sso-callback')).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });

  it.each([
    ['sign-in', '/sign-in'],
    ['sign-up', '/sign-up'],
  ] as const)(
    'sends a closed sign-up back to the card it started from (%s), with its word',
    (from, to) => {
      render(<SsoCallback navigate={navigate} from={from} />);
      m.signUp = { ...m.signUp, id: 'sua_1', status: 'abandoned' };
      m.signUpErrors = { raw: [{ code: 'sign_up_mode_restricted', message: 'Clerk’s words' }] };
      act(() => props().navigateToSignUp());
      expect(navigate).toHaveBeenCalledWith(to);
      expect(peekHandedFailure(from)).toBe('sign_ups_closed');
    },
  );

  it('says a new account missing a field once, on the sign-in card, from either card', () => {
    render(<SsoCallback navigate={navigate} from="sign-up" />);
    // A new account comes back as a transfer: the sign-in's verification holds Clerk's
    // `external_account_not_found`, the sign-up made from it wants a field the provider didn't give.
    m.signIn = {
      ...m.signIn,
      status: 'needs_identifier',
      firstFactorVerification: verification('transferable', {
        code: 'external_account_not_found',
      }),
    };
    m.signUp = {
      ...m.signUp,
      id: 'sua_1',
      status: 'missing_requirements',
      verifications: { externalAccount: verification('verified') },
    };
    act(() => props().navigateToSignUp());
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure('sign-in')).toBe('incomplete');
    expect(peekHandedFailure('sign-up')).toBeNull();
    expect(m.sentry).not.toHaveBeenCalled();
  });

  it('says a new account stopped on Clerk’s bot check as the person check, on its own card, and reports it once', () => {
    render(<SsoCallback navigate={navigate} from="sign-up" />);
    m.signIn = {
      ...m.signIn,
      firstFactorVerification: verification('transferable', {
        code: 'external_account_not_found',
      }),
    };
    m.signUp = {
      ...m.signUp,
      id: 'sua_1',
      status: 'missing_requirements',
      missingFields: ['protect_check'],
      verifications: { externalAccount: verification('verified') },
    };
    act(() => props().navigateToSignUp());
    act(() => props().navigateToSignIn());
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('/sign-up');
    expect(peekHandedFailure('sign-up')).toBe('captcha');
    expect(m.sentry).toHaveBeenCalledOnce();
    expect(m.sentry).toHaveBeenCalledWith(
      'Clerk required its bot check and the page could not show it',
      { level: 'warning', tags: { flow: 'auth-sign-up', path: 'sso' } },
    );
    expect(JSON.stringify(m.sentry.mock.calls)).not.toMatch(/sia_|sua_|user_|@/);
  });

  it('says a sign-in at Clerk’s bot check as the person check, and reports it', () => {
    render(<SsoCallback navigate={navigate} from="sign-in" />);
    m.signIn = { ...m.signIn, status: 'needs_protect_check' };
    act(() => props().navigateToSignIn());
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure('sign-in')).toBe('captcha');
    expect(m.sentry).toHaveBeenCalledWith(
      'Clerk required its bot check and the page could not show it',
      { level: 'warning', tags: { flow: 'auth-sign-in', path: 'sso' } },
    );
  });

  it('reads a sign-up that backed out at the provider as a trip that didn’t finish, not incomplete', () => {
    render(<SsoCallback navigate={navigate} from="sign-up" />);
    m.signUp = {
      ...m.signUp,
      id: 'sua_1',
      status: 'missing_requirements',
      verifications: { externalAccount: verification('failed', { code: 'oauth_access_denied' }) },
    };
    act(() => props().navigateToSignUp());
    expect(navigate).toHaveBeenCalledWith('/sign-up');
    expect(peekHandedFailure('sign-up')).toBe('sso_failed');
  });

  it('answers a failed sign-up verification Clerk’s component has no branch for, at once', () => {
    m.signIn = { ...m.signIn, id: undefined };
    m.signUp = {
      ...m.signUp,
      id: 'sua_1',
      status: 'missing_requirements',
      verifications: { externalAccount: verification('failed', { code: 'oauth_access_denied' }) },
    };
    render(<SsoCallback navigate={navigate} from="sign-up" />);
    expect(navigate).toHaveBeenCalledWith('/sign-up');
    expect(peekHandedFailure('sign-up')).toBe('sso_failed');
  });

  it('sends a sign-in Clerk gave up on back to the sign-in card, once', () => {
    render(<SsoCallback navigate={navigate} from="sign-in" />);
    m.signIn = { ...m.signIn, status: 'needs_second_factor' };
    act(() => props().navigateToSignIn());
    act(() => props().navigateToSignUp());
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure('sign-in')).toBe('incomplete');
  });

  it('reads a failed Google verification Clerk has no branch for, at once', () => {
    m.signIn = {
      ...m.signIn,
      firstFactorVerification: verification('failed', { code: 'oauth_access_denied' }),
    };
    render(<SsoCallback navigate={navigate} from="sign-in" />);
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure('sign-in')).toBe('sso_failed');
  });

  it('waits for Clerk to load before deciding there is nothing to do', () => {
    m.loaded = false;
    m.signIn = { ...m.signIn, id: undefined };
    const view = render(<SsoCallback navigate={navigate} from="sign-in" />);
    expect(navigate).not.toHaveBeenCalled();
    m.loaded = true;
    view.rerender(<SsoCallback navigate={navigate} from="sign-in" />);
    // An address typed by hand: no attempt at all, and no word.
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure('sign-in')).toBeNull();
  });

  it('leaves a sign-in Clerk is still finishing alone', () => {
    m.signIn = {
      ...m.signIn,
      firstFactorVerification: verification('transferable', {
        code: 'external_account_not_found',
      }),
      isTransferable: true,
    };
    render(<SsoCallback navigate={navigate} from="sign-in" />);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('moves nothing on success: the session turning active moves the gate; it counts the method', () => {
    m.signIn = {
      ...m.signIn,
      firstFactorVerification: { ...verification('verified'), strategy: 'oauth_apple' },
    };
    render(<SsoCallback navigate={navigate} from="sign-in" />);
    act(() => props().navigateToApp({ session: {}, decorateUrl: (u) => u }));
    expect(navigate).not.toHaveBeenCalled();
    expect(m.capture).toHaveBeenCalledWith('sign_in_completed', { method: 'apple' });
  });

  it('counts a new account by the sign-up’s provider, and nothing for a strategy it doesn’t offer', () => {
    m.signUp = {
      ...m.signUp,
      verifications: {
        externalAccount: { ...verification('verified'), strategy: 'oauth_google' },
      },
    };
    const view = render(<SsoCallback navigate={navigate} from="sign-up" />);
    act(() => props().navigateToApp({ session: {}, decorateUrl: (u) => u }));
    expect(m.capture).toHaveBeenLastCalledWith('sign_in_completed', { method: 'google' });
    view.unmount();
    m.capture.mockClear();
    m.signUp = {
      ...m.signUp,
      verifications: { externalAccount: { ...verification(), strategy: 'oauth_microsoft' } },
    };
    render(<SsoCallback navigate={navigate} from="sign-up" />);
    act(() => props().navigateToApp({ session: {}, decorateUrl: (u) => u }));
    expect(m.capture).not.toHaveBeenCalled();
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
      render(<SsoCallback navigate={navigate} from="sign-in" />);
      act(() =>
        props().navigateToApp({ session: {}, decorateUrl: (u) => `https://clerk.example${u}` }),
      );
      expect(assign).toHaveBeenCalledWith('https://clerk.example/');
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });

  it('calls a session that still has a task incomplete', () => {
    render(<SsoCallback navigate={navigate} from="sign-in" />);
    act(() =>
      props().navigateToApp({ session: { currentTask: { key: 'x' } }, decorateUrl: (u) => u }),
    );
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure('sign-in')).toBe('incomplete');
  });

  it('offers the way back to the sign-up card when the trip started there', () => {
    vi.useFakeTimers();
    render(<SsoCallback navigate={navigate} from="sign-up" />);
    act(() => vi.advanceTimersByTime(SSO_SLOW_MS));
    act(() => screen.getByRole('button', { name: 'Back to sign up' }).click());
    expect(navigate).toHaveBeenCalledWith('/sign-up');
    expect(peekHandedFailure('sign-up')).toBe('sso_failed');
  });

  it('offers a way back once it has waited too long', () => {
    vi.useFakeTimers();
    render(<SsoCallback navigate={navigate} from="sign-in" />);
    expect(screen.queryByRole('button', { name: 'Back to sign in' })).toBeNull();
    act(() => vi.advanceTimersByTime(SSO_SLOW_MS));
    act(() => screen.getByRole('button', { name: 'Back to sign in' }).click());
    expect(navigate).toHaveBeenCalledWith('/sign-in');
    expect(peekHandedFailure('sign-in')).toBe('sso_failed');
    expect(screen.queryByRole('button', { name: 'Back to sign in' })).toBeNull();
  });
});
