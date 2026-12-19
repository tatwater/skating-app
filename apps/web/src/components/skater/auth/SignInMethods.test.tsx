import { render, screen, waitFor } from '@testing-library/react';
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
  signIn: {
    status: 'needs_identifier' as string,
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
  m.signIn.status = 'needs_identifier';
  m.signIn.sso.mockResolvedValue(none);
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

describe('Sign in with Google', () => {
  it('starts a fresh attempt and leaves for Google through the callback page, spinning', async () => {
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    const google = screen.getByRole('button', { name: 'Sign in with Google' });
    await user.click(google);
    await waitFor(() =>
      expect(m.signIn.sso).toHaveBeenCalledWith({
        strategy: 'oauth_google',
        redirectCallbackUrl: '/sso-callback',
        redirectUrl: '/',
      }),
    );
    expect(m.signIn.reset.mock.invocationCallOrder[0]).toBeLessThan(
      m.signIn.sso.mock.invocationCallOrder[0] as number,
    );
    // On its way: every way in waits, the email field too.
    expect(screen.getByRole('button', { name: /Sign in with a passkey/ })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Email or phone number' })).toBeDisabled();
    expect(m.capture).not.toHaveBeenCalled();
  });

  it('says a refusal on its own line, in our words', async () => {
    const user = userEvent.setup();
    m.signIn.sso.mockResolvedValue(code('too_many_requests'));
    render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: 'Sign in with Google' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.rate_limited);
    expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeEnabled();
  });

  it('calls a thrown call unreachable', async () => {
    const user = userEvent.setup();
    m.signIn.sso.mockRejectedValue(new Error('kate@example.org'));
    render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: 'Sign in with Google' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.unreachable);
  });

  it('says the word the way back from Google handed it, once', () => {
    handOffFailure('sign_ups_closed');
    const { unmount } = render(<SignInFlow otherLink={link} />);
    expect(screen.getByRole('alert')).toHaveTextContent(FAILURE_COPY.sign_ups_closed);
    unmount();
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
    expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeDisabled();
    unmount();
    render(<SignUpFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: 'Continue with Apple' }));
    await waitFor(() =>
      expect(m.signUp.sso).toHaveBeenCalledWith({
        strategy: 'oauth_apple',
        redirectCallbackUrl: '/sso-callback',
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

describe('Sign up with Google', () => {
  it('starts the sign-up’s own attempt, so Clerk’s bot check runs before leaving', async () => {
    const user = userEvent.setup();
    render(<SignUpFlow otherLink={link} />);
    expect(screen.queryByRole('button', { name: /passkey/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Sign up with Google' }));
    await waitFor(() =>
      expect(m.signUp.sso).toHaveBeenCalledWith({
        strategy: 'oauth_google',
        redirectCallbackUrl: '/sso-callback',
        redirectUrl: '/',
      }),
    );
    expect(m.signUp.reset).toHaveBeenCalled();
    expect(m.signIn.sso).not.toHaveBeenCalled();
  });

  it('says a closed sign-up before anyone leaves', async () => {
    const user = userEvent.setup();
    m.signUp.sso.mockResolvedValue({ error: { errors: [{ code: 'sign_up_mode_restricted' }] } });
    render(<SignUpFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: 'Sign up with Google' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.sign_ups_closed);
  });

  it('says the word a sign-up that stopped part way was handed', () => {
    handOffFailure('incomplete');
    render(<SignUpFlow otherLink={link} />);
    expect(screen.getByRole('alert')).toHaveTextContent(FAILURE_COPY.incomplete);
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

  it('says and counts nothing when the person closes the browser’s sheet', async () => {
    const user = userEvent.setup();
    m.signIn.passkey.mockResolvedValue(code('passkey_retrieval_failed'));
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
    expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeInTheDocument();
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
    expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeDisabled();
    release(none);
    await screen.findByText('Check your email');
  });
});

describe('the server render', () => {
  it('draws Google', () => {
    const html = renderToString(<SignInFlow otherLink={link} />);
    expect(html).toContain('Sign in with Google');
  });
});
