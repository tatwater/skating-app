import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FAILURE_COPY } from './authFlow';
import { NOTHING_TEXTED, PHONE_AT_SIGN_UP } from './CodeFlow';
import { SignInFlow } from './SignInFlow';
import { SignUpFlow } from './SignUpFlow';

/**
 * A phone number as a way in: the sign-in card's one field takes it, the code comes by text, the
 * code step names only the last four digits, and the sign-up card sends a number back to the email.
 */
const m = vi.hoisted(() => ({
  signIn: {
    status: 'needs_identifier' as string,
    firstFactorVerification: { status: null as string | null },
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
  sentry: vi.fn(),
}));

vi.mock('@clerk/tanstack-react-start', () => ({
  useClerk: () => ({ loaded: true }),
  useSignIn: () => ({ signIn: m.signIn }),
  useSignUp: () => ({ signUp: m.signUp }),
}));
vi.mock('./passkeySupport', () => ({ usePasskeySupport: () => false }));
vi.mock('../../../lib/analytics', () => ({ useAnalytics: () => ({ capture: m.capture }) }));
vi.mock('@sentry/tanstackstart-react', () => ({ captureMessage: m.sentry }));
vi.mock('@/lib/env', async (original) => ({
  ...(await original<typeof import('@/lib/env')>()),
  isConfigured: { sentry: true },
}));

const none = { error: null };
const code = (c: string) => ({ error: { errors: [{ code: c }] } });
const link = <a href="/other">Other</a>;
const field = () => screen.getByRole('textbox', { name: 'Email or phone number' });

beforeEach(() => {
  vi.clearAllMocks();
  m.signIn.status = 'needs_identifier';
  m.signIn.firstFactorVerification = { status: null };
  m.signIn.phoneCode.sendCode.mockResolvedValue(none);
  m.signIn.phoneCode.verifyCode.mockImplementation(async () => {
    m.signIn.status = 'complete';
    return none;
  });
  m.signIn.finalize.mockImplementation(async ({ navigate }) => {
    await navigate({ session: {}, decorateUrl: (u: string) => u });
    return none;
  });
});

describe('signing in with a phone number', () => {
  it('takes an email or a number in one field, named and hinted for either', () => {
    render(<SignInFlow otherLink={link} />);
    expect(field()).toHaveAttribute('autocomplete', 'username');
    expect(field()).toHaveAttribute('type', 'text');
    expect(screen.getByText(/send a six-digit code to your email or phone/)).toBeInTheDocument();
  });

  it('texts a code to the number as Clerk takes it, names only its last four, and signs in', async () => {
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    await user.type(field(), '(612) 555-01');
    // Not a whole number yet: nothing to send.
    expect(screen.getByRole('button', { name: 'Text me a code' })).toBeDisabled();
    await user.type(field(), '23');
    await user.click(screen.getByRole('button', { name: 'Text me a code' }));
    await screen.findByText('Check your texts');
    expect(m.signIn.phoneCode.sendCode).toHaveBeenCalledWith({ phoneNumber: '+16125550123' });
    expect(m.signIn.emailCode.sendCode).not.toHaveBeenCalled();
    expect(screen.getByText('0123')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/612|555/);
    expect(m.capture).toHaveBeenCalledWith('sign_in_code_sent', { method: 'phone' });

    await user.keyboard('419207');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(m.signIn.finalize).toHaveBeenCalled());
    expect(m.signIn.phoneCode.verifyCode).toHaveBeenCalledWith({ code: '419207' });
    expect(m.capture).toHaveBeenCalledWith('sign_in_completed', { method: 'phone' });
  });

  it('says a number no account has, pointing to the email', async () => {
    const user = userEvent.setup();
    m.signIn.phoneCode.sendCode.mockResolvedValue(code('form_identifier_not_found'));
    render(<SignInFlow otherLink={link} />);
    await user.type(field(), '612 555 0123{Enter}');
    expect(await screen.findByText(FAILURE_COPY.unknown_phone)).toBeInTheDocument();
  });

  it('says a number Clerk won’t take in a number’s words', async () => {
    const user = userEvent.setup();
    m.signIn.phoneCode.sendCode.mockResolvedValue(code('form_param_format_invalid'));
    render(<SignInFlow otherLink={link} />);
    await user.type(field(), '612 555 0123{Enter}');
    expect(await screen.findByText(FAILURE_COPY.invalid_phone)).toBeInTheDocument();
  });

  it('resends by text, says a wrong code, and starts over for another number', async () => {
    const user = userEvent.setup();
    m.signIn.phoneCode.verifyCode.mockResolvedValue(code('form_code_incorrect'));
    render(<SignInFlow otherLink={link} />);
    await user.type(field(), '+1 612 555 0123{Enter}');
    await screen.findByText('Check your texts');
    expect(screen.getByText(NOTHING_TEXTED)).toBeInTheDocument();
    await user.keyboard('419207{Enter}');
    expect(await screen.findByText(FAILURE_COPY.wrong_code)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    await waitFor(() => expect(m.signIn.phoneCode.sendCode).toHaveBeenLastCalledWith());
    await user.click(screen.getByRole('button', { name: 'Use a different number' }));
    expect(m.signIn.reset).toHaveBeenCalled();
    expect(field()).toBeInTheDocument();
  });

  it.each(['+44 20 7946 0958', '555-0100', '(911) 555-0123'])(
    'says a number it can’t text (%s) once the person moves on, not while they type',
    async (typed) => {
      const user = userEvent.setup();
      render(<SignInFlow otherLink={link} />);
      await user.type(field(), typed);
      expect(screen.queryByText(FAILURE_COPY.invalid_phone)).toBeNull();
      expect(screen.getByRole('button', { name: 'Text me a code' })).toBeDisabled();
      await user.tab();
      expect(screen.getByText(FAILURE_COPY.invalid_phone)).toBeInTheDocument();
      expect(m.signIn.phoneCode.sendCode).not.toHaveBeenCalled();
    },
  );

  it('says it on Enter too, and not for an empty field left behind', async () => {
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    await user.click(field());
    await user.tab();
    expect(screen.queryByText(FAILURE_COPY.invalid_phone)).toBeNull();
    await user.type(field(), '555-0100{Enter}');
    expect(screen.getByText(FAILURE_COPY.invalid_phone)).toBeInTheDocument();
  });

  it('keeps an email on the email path', async () => {
    const user = userEvent.setup();
    m.signIn.emailCode.sendCode.mockResolvedValue(none);
    render(<SignInFlow otherLink={link} />);
    await user.type(field(), '612kate@example.org{Enter}');
    await screen.findByText('Check your email');
    expect(m.signIn.phoneCode.sendCode).not.toHaveBeenCalled();
    expect(m.capture).toHaveBeenCalledWith('sign_in_code_sent', { method: 'email_code' });
  });
});

describe('a phone number at sign-up', () => {
  it('asks for an email to start with, and sends nothing', async () => {
    const user = userEvent.setup();
    render(<SignUpFlow otherLink={link} />);
    const email = screen.getByRole('textbox', { name: 'Email address' });
    await user.type(email, '612 555 01');
    expect(screen.queryByText(PHONE_AT_SIGN_UP)).toBeNull();
    await user.type(email, '23{Enter}');
    expect(screen.getByText(PHONE_AT_SIGN_UP)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Email me a code' })).toBeDisabled();
    expect(m.signUp.create).not.toHaveBeenCalled();
  });
});

describe('a texted code with Strict enumeration protection on (D475)', () => {
  it('says it texted a code only if the number is on an account, and how to get in if it isn’t', async () => {
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    await user.type(field(), '(612) 555-0123{Enter}');
    await screen.findByText('Check your texts');
    expect(
      screen.getByText(
        (_, el) =>
          el?.querySelector('b') != null &&
          el.textContent ===
            'If the number ending in 0123 is on a Gli account, we’ve texted it a code. It works for 10 minutes.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Nothing after a minute? Sign in with your email, then add the number in Settings.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/We texted/)).toBeNull();
  });

  it('says a texted sign-in stopped on Clerk’s bot check as the person check, and reports it', async () => {
    const user = userEvent.setup();
    m.signIn.phoneCode.verifyCode.mockImplementation(async () => {
      m.signIn.status = 'needs_protect_check';
      return none;
    });
    render(<SignInFlow otherLink={link} />);
    await user.type(field(), '(612) 555-0123{Enter}');
    await screen.findByText('Check your texts');
    await user.keyboard('419207{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.captcha);
    expect(m.sentry).toHaveBeenCalledWith(
      'Clerk required its bot check and the page could not show it',
      { level: 'warning', tags: { flow: 'auth-sign-in', path: 'phone' } },
    );
    expect(JSON.stringify(m.sentry.mock.calls)).not.toMatch(/612|555|0123/);
  });

  it('says a right code to a number no account has in a number’s words', async () => {
    const user = userEvent.setup();
    m.signIn.phoneCode.verifyCode.mockImplementation(async () => {
      m.signIn.firstFactorVerification = { status: 'transferable' };
      return none;
    });
    render(<SignInFlow otherLink={link} />);
    await user.type(field(), '(612) 555-0123{Enter}');
    await screen.findByText('Check your texts');
    await user.keyboard('419207{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That code is right, but the number isn’t on a Gli account. Sign in with your email, then add it in Settings.',
    );
    expect(m.signIn.finalize).not.toHaveBeenCalled();
  });
});
