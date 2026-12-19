import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FAILURE_COPY } from './authFlow';
import { clearHandedFailure, handOffFailure } from './authHandoff';
import { SignInFlow } from './SignInFlow';
import { SignUpFlow } from './SignUpFlow';

/**
 * The other ways in on both cards: Google (`sso`, then the callback page) and a passkey, against
 * hand-rolled Clerk stand-ins. What each button asks of Clerk, what each answer becomes on the card,
 * and that closing the browser's passkey sheet says and counts nothing.
 */
const m = vi.hoisted(() => ({
  passkeys: true,
  clerk: {
    loaded: true,
    client: { lastAuthenticationStrategy: null as string | null },
  },
  signIn: {
    id: undefined as string | undefined,
    status: 'needs_identifier' as string,
    firstFactorVerification: {
      status: null as string | null,
      externalVerificationRedirectURL: null as URL | null,
    },
    emailCode: { sendCode: vi.fn(), verifyCode: vi.fn() },
    phoneCode: { sendCode: vi.fn(), verifyCode: vi.fn() },
    ticket: vi.fn(),
    sso: vi.fn(),
    passkey: vi.fn(),
    finalize: vi.fn(),
    reset: vi.fn(async () => ({ error: null })),
  },
  signUp: {
    status: null as string | null,
    create: vi.fn(),
    verifications: { sendEmailCode: vi.fn(), verifyEmailCode: vi.fn() },
    sso: vi.fn(),
    finalize: vi.fn(),
    reset: vi.fn(async () => ({ error: null })),
  },
  capture: vi.fn(),
}));

vi.mock('@clerk/tanstack-react-start', () => ({
  useClerk: () => m.clerk,
  useSignIn: () => ({ signIn: m.signIn }),
  useSignUp: () => ({ signUp: m.signUp }),
}));
vi.mock('./passkeySupport', () => ({ usePasskeySupport: () => m.passkeys }));
vi.mock('../../../lib/analytics', () => ({ useAnalytics: () => ({ capture: m.capture }) }));

const none = { error: null };
const code = (c: string) => ({ error: { code: c, message: `${c} kate@example.org` } });
const link = <a href="/other">Other</a>;

beforeEach(() => {
  vi.clearAllMocks();
  clearHandedFailure();
  m.passkeys = true;
  m.clerk.loaded = true;
  m.clerk.client.lastAuthenticationStrategy = null;
  m.signIn.status = 'needs_identifier';
  m.signIn.firstFactorVerification = { status: null, externalVerificationRedirectURL: null };
  m.signIn.sso.mockImplementation(leaving);
  m.signIn.passkey.mockImplementation(async () => {
    m.signIn.status = 'complete';
    return none;
  });
  m.signIn.finalize.mockImplementation(async ({ navigate }) => {
    await navigate({ session: {}, decorateUrl: (u: string) => u });
    return none;
  });
  m.signUp.sso.mockResolvedValue(none);
});

/**
 * Clerk leaving for the provider: the attempt holds the address the browser is sent to. No page
 * event fires, as on iOS Safari until the provider's page arrives.
 */
const leaving = async () => {
  m.signIn.firstFactorVerification = {
    status: 'unverified',
    externalVerificationRedirectURL: new URL('https://accounts.google.com/o/oauth2/auth'),
  };
  return none;
};

describe('Continue with Google', () => {
  it('leaves for Google as a sign-in, through the callback page, spinning', async () => {
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    const google = screen.getByRole('button', { name: 'Continue with Google' });
    await user.click(google);
    await waitFor(() =>
      expect(m.signIn.sso).toHaveBeenCalledWith({
        strategy: 'oauth_google',
        redirectCallbackUrl: '/sso-callback',
        redirectUrl: '/',
      }),
    );
    // On its way: every way in waits, the email field too.
    expect(screen.getByRole('button', { name: /Sign in with a passkey/ })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Email or phone number' })).toBeDisabled();
    expect(m.capture).not.toHaveBeenCalled();
  });

  it('says a press Clerk sent nowhere at once, and starts the attempt afresh', async () => {
    const user = userEvent.setup();
    // No error and no address to go to: Clerk did nothing, so nothing is going to happen.
    m.signIn.sso.mockResolvedValue(none);
    render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByRole('alert', {}, { timeout: 500 })).toHaveTextContent(
      FAILURE_COPY.sso_failed,
    );
    expect(screen.getByRole('button', { name: 'Continue with Google' })).not.toHaveAttribute(
      'aria-busy',
    );
    expect(screen.getByRole('textbox', { name: 'Email or phone number' })).toBeEnabled();
    expect(m.signIn.reset).toHaveBeenCalled();
  });

  it('keeps a slow trip spinning for as long as the provider takes, with no page event', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<SignInFlow otherLink={link} />);
      await user.click(screen.getByRole('button', { name: 'Continue with Google' }));
      await waitFor(() => expect(m.signIn.sso).toHaveBeenCalled());
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByRole('button', { name: 'Continue with Google' })).toHaveAttribute(
        'aria-busy',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('a press after coming Back is its own trip: nothing from the first press fires in it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<SignInFlow otherLink={link} />);
      await user.click(screen.getByRole('button', { name: 'Continue with Google' }));
      await waitFor(() => expect(m.signIn.sso).toHaveBeenCalledTimes(1));
      act(() => {
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      });
      await user.click(screen.getByRole('button', { name: 'Continue with Apple' }));
      await waitFor(() => expect(m.signIn.sso).toHaveBeenCalledTimes(2));
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByRole('button', { name: 'Continue with Apple' })).toHaveAttribute(
        'aria-busy',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('draws ready again when the browser brings the page back from its cache', async () => {
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Continue with Google' })).toHaveAttribute(
        'aria-busy',
      ),
    );
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    expect(screen.getByRole('button', { name: 'Continue with Google' })).not.toHaveAttribute(
      'aria-busy',
    );
    expect(screen.getByRole('textbox', { name: 'Email or phone number' })).toBeEnabled();
  });

  it('says a refusal on its own line, in our words', async () => {
    const user = userEvent.setup();
    m.signIn.sso.mockResolvedValue(code('too_many_requests'));
    render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.rate_limited);
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
  });

  it('calls a thrown call unreachable', async () => {
    const user = userEvent.setup();
    m.signIn.sso.mockRejectedValue(new Error('kate@example.org'));
    render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.unreachable);
  });

  it('says the word the way back from Google handed it, once', () => {
    handOffFailure('sign_ups_closed', 'sign-in');
    const { unmount } = render(<SignInFlow otherLink={link} />);
    expect(screen.getByRole('alert')).toHaveTextContent(FAILURE_COPY.sign_ups_closed);
    unmount();
    render(<SignInFlow otherLink={link} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('never says a word handed to the other card', () => {
    handOffFailure('sign_ups_closed', 'sign-up');
    render(<SignInFlow otherLink={link} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Continue with Apple', () => {
  it('takes the same road as Google, with Apple’s strategy, on either card', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: 'Continue with Apple' }));
    await waitFor(() =>
      expect(m.signIn.sso).toHaveBeenCalledWith({
        strategy: 'oauth_apple',
        redirectCallbackUrl: '/sso-callback',
        redirectUrl: '/',
      }),
    );
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeDisabled();
    unmount();
    render(<SignUpFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: 'Continue with Apple' }));
    await waitFor(() =>
      expect(m.signIn.sso).toHaveBeenLastCalledWith({
        strategy: 'oauth_apple',
        redirectCallbackUrl: '/sso-callback?from=sign-up',
        redirectUrl: '/',
      }),
    );
  });

  it('says a start that never left in words that name no provider', async () => {
    const user = userEvent.setup();
    m.signIn.sso.mockResolvedValue(code('some_new_code'));
    render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: 'Continue with Apple' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(FAILURE_COPY.sso_failed);
    expect(alert.textContent).not.toMatch(/Google|Apple/);
  });
});

describe('Continue with Google, on the sign-up card', () => {
  it('starts as a sign-in, so an account that exists gets in from this card too', async () => {
    const user = userEvent.setup();
    render(<SignUpFlow otherLink={link} />);
    expect(screen.queryByRole('button', { name: /passkey/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() =>
      expect(m.signIn.sso).toHaveBeenCalledWith({
        strategy: 'oauth_google',
        redirectCallbackUrl: '/sso-callback?from=sign-up',
        redirectUrl: '/',
      }),
    );
    expect(m.signUp.sso).not.toHaveBeenCalled();
  });

  it('says the word handed back to this card', () => {
    handOffFailure('sign_ups_closed', 'sign-up');
    render(<SignUpFlow otherLink={link} />);
    expect(screen.getByRole('alert')).toHaveTextContent(FAILURE_COPY.sign_ups_closed);
  });
});

describe('Sign in with a passkey', () => {
  it('asks for a discoverable passkey, finalizes, and counts the method', async () => {
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
    await waitFor(() => expect(m.signIn.finalize).toHaveBeenCalledOnce());
    expect(m.signIn.passkey).toHaveBeenCalledWith({ flow: 'discoverable' });
    expect(m.capture).toHaveBeenCalledWith('sign_in_completed', { method: 'passkey' });
  });

  it('says a sheet the SDK reports as failed (closed or not) on the passkey line, counting nothing', async () => {
    const user = userEvent.setup();
    m.signIn.passkey.mockResolvedValue(code('passkey_retrieval_failed'));
    render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.passkey_failed);
    expect(m.capture).not.toHaveBeenCalled();
  });

  it('says and counts nothing when the SDK says the person closed the sheet', async () => {
    const user = userEvent.setup();
    m.signIn.passkey.mockResolvedValue(code('passkey_retrieval_cancelled'));
    render(<SignInFlow otherLink={link} />);
    const button = screen.getByRole('button', { name: /Sign in with a passkey/ });
    await user.click(button);
    await waitFor(() => expect(m.signIn.passkey).toHaveBeenCalled());
    await waitFor(() => expect(button).not.toHaveAttribute('aria-busy'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(m.capture).not.toHaveBeenCalled();
  });

  it('says a passkey Clerk didn’t take in passkey words', async () => {
    const user = userEvent.setup();
    m.signIn.passkey.mockResolvedValue(code('form_identifier_not_found'));
    render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.passkey_failed);
    expect(m.capture).not.toHaveBeenCalled();
  });

  it('calls a passkey sign-in that wants another step incomplete', async () => {
    const user = userEvent.setup();
    m.signIn.passkey.mockImplementation(async () => {
      m.signIn.status = 'needs_second_factor';
      return none;
    });
    render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.incomplete);
  });

  it('is offered only where the browser has passkeys', () => {
    m.passkeys = false;
    render(<SignInFlow otherLink={link} />);
    expect(screen.queryByRole('button', { name: /passkey/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument();
  });

  it('waits for the code being sent', async () => {
    const user = userEvent.setup();
    let release: (v: unknown) => void = () => {};
    m.signIn.emailCode.sendCode.mockReturnValue(new Promise((r) => (release = r)));
    render(<SignInFlow otherLink={link} />);
    await user.type(
      screen.getByRole('textbox', { name: 'Email or phone number' }),
      'kate@example.org{Enter}',
    );
    expect(screen.getByRole('button', { name: /Sign in with a passkey/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeDisabled();
    release(none);
    await screen.findByText('Check your email');
  });
});

describe('the server render', () => {
  it('draws Google', () => {
    const html = renderToString(<SignInFlow otherLink={link} />);
    expect(html).toContain('Continue with Google');
  });
});

describe('Last used', () => {
  const marks = () => document.querySelectorAll('[data-slot="last-used"]');
  const used = (strategy: string | null) => {
    m.clerk.client.lastAuthenticationStrategy = strategy;
  };

  it('marks Google on both cards, as part of the button’s name and nowhere else', () => {
    used('oauth_google');
    const { unmount } = render(<SignInFlow otherLink={link} />);
    const google = screen.getByRole('button', { name: 'Continue with Google, last used' });
    expect(google).not.toHaveAttribute('aria-label');
    expect(screen.getByRole('button', { name: 'Continue with Apple' })).toBeInTheDocument();
    expect(marks()).toHaveLength(1);
    // Out of the flow, on the button's edge: the words beside it never move when it appears.
    expect(marks()[0]).toHaveClass('absolute');
    unmount();
    render(<SignUpFlow otherLink={link} />);
    expect(
      screen.getByRole('button', { name: 'Continue with Google, last used' }),
    ).toBeInTheDocument();
    expect(marks()).toHaveLength(1);
  });

  it('marks Apple and a passkey where each is offered, and a passkey nowhere the browser has none', () => {
    used('oauth_apple');
    const { unmount } = render(<SignInFlow otherLink={link} />);
    expect(
      screen.getByRole('button', { name: 'Continue with Apple, last used' }),
    ).toBeInTheDocument();
    unmount();
    used('passkey');
    const again = render(<SignInFlow otherLink={link} />);
    expect(
      screen.getByRole('button', { name: 'Sign in with a passkey, last used' }),
    ).toBeInTheDocument();
    again.unmount();
    m.passkeys = false;
    render(<SignInFlow otherLink={link} />);
    expect(marks()).toHaveLength(0);
  });

  it('marks the emailed code on the sign-in card, and never on the sign-up card, where it makes an account', () => {
    used('email_code');
    const { unmount } = render(<SignInFlow otherLink={link} />);
    expect(screen.getByRole('button', { name: 'Email me a code, last used' })).toBeDisabled();
    unmount();
    render(<SignUpFlow otherLink={link} />);
    expect(screen.getByRole('button', { name: 'Email me a code' })).toBeInTheDocument();
    expect(marks()).toHaveLength(0);
  });

  it('offers a texted code to a device that came in by one, marked, until an email is typed', async () => {
    const user = userEvent.setup();
    used('phone_code');
    const { unmount } = render(<SignInFlow otherLink={link} />);
    expect(screen.getByRole('button', { name: 'Text me a code, last used' })).toBeDisabled();
    const box = screen.getByRole('textbox', { name: 'Email or phone number' });
    await user.type(box, 'kate@');
    expect(screen.getByRole('button', { name: 'Email me a code' })).toBeInTheDocument();
    expect(marks()).toHaveLength(0);
    await user.clear(box);
    await user.type(box, '612');
    expect(screen.getByRole('button', { name: 'Text me a code, last used' })).toBeInTheDocument();
    unmount();
    render(<SignUpFlow otherLink={link} />);
    expect(screen.getByRole('button', { name: 'Email me a code' })).toBeInTheDocument();
    expect(marks()).toHaveLength(0);
  });

  it.each([
    ['before Clerk has loaded', 'oauth_google', false],
    ['with no record', null, true],
    ['for a way the cards don’t offer', 'oauth_microsoft', true],
    ['for a value it doesn’t know', 'some_new_strategy', true],
  ])('marks nothing %s', (_, strategy, loaded) => {
    used(strategy);
    m.clerk.loaded = loaded;
    render(<SignInFlow otherLink={link} />);
    expect(marks()).toHaveLength(0);
    expect(screen.queryByText(/last used/i)).toBeNull();
  });
});
