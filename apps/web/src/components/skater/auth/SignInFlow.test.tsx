import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetReturnPath, rememberReturnPath } from '../../../lib/returnPath';
import { FAILURE_COPY } from './authFlow';
import { SignInFlow } from './SignInFlow';
import { SignUpFlow } from './SignUpFlow';

/**
 * The Clerk bindings, against hand-rolled `useSignIn` / `useSignUp` stand-ins: what each step asks of
 * Clerk, what each answer becomes, and the headless `__clerk_ticket` path. No Clerk users, no network.
 */
const m = vi.hoisted(() => {
  type Navigate = (p: {
    session: { currentTask?: unknown };
    decorateUrl: (u: string) => string;
  }) => unknown;
  const finalizeWith =
    (opts: { task?: boolean; decorated?: string } = {}) =>
    async ({ navigate }: { navigate: Navigate }) => {
      await navigate({
        session: opts.task ? { currentTask: { key: 'choose-organization' } } : {},
        decorateUrl: (u) => opts.decorated ?? u,
      });
      return { error: null };
    };
  return {
    finalizeWith,
    signIn: {
      status: 'needs_first_factor' as string,
      firstFactorVerification: { status: null as string | null },
      emailCode: { sendCode: vi.fn(), verifyCode: vi.fn() },
      phoneCode: { sendCode: vi.fn(), verifyCode: vi.fn() },
      ticket: vi.fn(),
      finalize: vi.fn(),
      reset: vi.fn(async () => ({ error: null })),
    },
    signUp: {
      status: 'missing_requirements' as string,
      missingFields: [] as string[],
      create: vi.fn(),
      verifications: { sendEmailCode: vi.fn(), verifyEmailCode: vi.fn() },
      finalize: vi.fn(),
      reset: vi.fn(async () => ({ error: null })),
    },
    capture: vi.fn(),
    sentry: vi.fn(),
  };
});

vi.mock('@clerk/tanstack-react-start', () => ({
  useClerk: () => ({ loaded: true }),
  useSignIn: () => ({ signIn: m.signIn }),
  useSignUp: () => ({ signUp: m.signUp }),
}));
vi.mock('../../../lib/analytics', () => ({ useAnalytics: () => ({ capture: m.capture }) }));
vi.mock('@sentry/tanstackstart-react', () => ({ captureMessage: m.sentry }));
vi.mock('@/lib/env', async (original) => ({
  ...(await original<typeof import('@/lib/env')>()),
  isConfigured: { sentry: true },
}));

const EMAIL = 'kate.donovan@gmail.com';
const none = { error: null };
const apiError = (code: string) => ({ error: { errors: [{ code, message: `${code} ${EMAIL}` }] } });

beforeEach(() => {
  vi.clearAllMocks();
  m.signIn.status = 'needs_first_factor';
  m.signIn.firstFactorVerification = { status: null };
  m.signIn.emailCode.sendCode.mockResolvedValue(none);
  m.signIn.emailCode.verifyCode.mockImplementation(async () => {
    m.signIn.status = 'complete';
    return none;
  });
  m.signIn.finalize.mockImplementation(m.finalizeWith());
  m.signUp.status = 'missing_requirements';
  m.signUp.missingFields = [];
  m.signUp.create.mockResolvedValue(none);
  m.signUp.verifications.sendEmailCode.mockResolvedValue(none);
  m.signUp.verifications.verifyEmailCode.mockImplementation(async () => {
    m.signUp.status = 'complete';
    return none;
  });
  m.signUp.finalize.mockImplementation(m.finalizeWith());
});

afterEach(() => window.history.replaceState(null, '', '/'));

const link = <a href="/other">Other</a>;
const emailBox = () => screen.getByRole('textbox', { name: /^Email/ });

async function signInThrough(user: ReturnType<typeof userEvent.setup>, code = '419207') {
  await user.type(emailBox(), `${EMAIL}{Enter}`);
  await screen.findByText('Check your email');
  await user.keyboard(`${code}{Enter}`);
}

describe('SignInFlow', () => {
  it('sends the code for the address, resends for the same attempt, and finalizes a complete sign-in', async () => {
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    await user.type(emailBox(), `${EMAIL}{Enter}`);
    await screen.findByText('Check your email');
    expect(m.signIn.emailCode.sendCode).toHaveBeenCalledWith({ emailAddress: EMAIL });
    await user.keyboard('419207{Enter}');
    await waitFor(() => expect(m.signIn.finalize).toHaveBeenCalledOnce());
    expect(m.signIn.emailCode.verifyCode).toHaveBeenCalledWith({ code: '419207' });
    expect(m.capture).toHaveBeenCalledWith('sign_in_completed', { method: 'email_code' });
  });

  it('asks for another code without an address', async () => {
    const user = userEvent.setup();
    m.signIn.emailCode.verifyCode.mockResolvedValue(apiError('form_code_incorrect'));
    render(<SignInFlow otherLink={link} />);
    await signInThrough(user, '000000');
    await user.click(await screen.findByRole('button', { name: 'Send a new code' }));
    await waitFor(() => expect(m.signIn.emailCode.sendCode).toHaveBeenLastCalledWith());
  });

  it('says a Clerk refusal in its own words, never Clerk’s', async () => {
    const user = userEvent.setup();
    m.signIn.emailCode.sendCode.mockResolvedValue(apiError('form_identifier_not_found'));
    render(<SignInFlow otherLink={link} />);
    await user.type(emailBox(), `${EMAIL}{Enter}`);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('There’s no Gli account for that email');
    expect(alert).not.toHaveTextContent('form_identifier_not_found');
  });

  it('calls a verified attempt that is not complete incomplete, and does not finalize it', async () => {
    const user = userEvent.setup();
    m.signIn.emailCode.verifyCode.mockImplementation(async () => {
      m.signIn.status = 'needs_second_factor';
      return none;
    });
    render(<SignInFlow otherLink={link} />);
    await signInThrough(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t finish');
    expect(m.signIn.finalize).not.toHaveBeenCalled();
  });

  it('says a sign-in stopped on Clerk’s bot check as the person check, and reports it without ids', async () => {
    const user = userEvent.setup();
    m.signIn.emailCode.verifyCode.mockImplementation(async () => {
      m.signIn.status = 'needs_protect_check';
      return none;
    });
    render(<SignInFlow otherLink={link} />);
    await signInThrough(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.captcha);
    expect(screen.queryByText(/We couldn’t finish/)).toBeNull();
    expect(m.signIn.finalize).not.toHaveBeenCalled();
    expect(m.sentry).toHaveBeenCalledOnce();
    expect(m.sentry).toHaveBeenCalledWith(
      'Clerk required its bot check and the page could not show it',
      { level: 'warning', tags: { flow: 'auth-sign-in', path: 'email' } },
    );
    expect(JSON.stringify(m.sentry.mock.calls)).not.toContain(EMAIL);
  });

  it('reports nothing for a sign-in that wants another step', async () => {
    const user = userEvent.setup();
    m.signIn.emailCode.verifyCode.mockImplementation(async () => {
      m.signIn.status = 'needs_second_factor';
      return none;
    });
    render(<SignInFlow otherLink={link} />);
    await signInThrough(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t finish');
    expect(m.sentry).not.toHaveBeenCalled();
  });

  it('reports a wrong code under the slots', async () => {
    const user = userEvent.setup();
    m.signIn.emailCode.verifyCode.mockResolvedValue(apiError('form_code_incorrect'));
    render(<SignInFlow otherLink={link} />);
    await signInThrough(user, '000000');
    expect(await screen.findByRole('alert')).toHaveTextContent('That code doesn’t match');
  });

  it('treats a session that still has a task as not signed in', async () => {
    const user = userEvent.setup();
    m.signIn.finalize.mockImplementation(m.finalizeWith({ task: true }));
    render(<SignInFlow otherLink={link} />);
    await signInThrough(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t finish');
  });

  it('reports a finalize that fails', async () => {
    const user = userEvent.setup();
    m.signIn.finalize.mockResolvedValue(apiError('too_many_requests'));
    render(<SignInFlow otherLink={link} />);
    await signInThrough(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries');
  });

  it('forgets the attempt for a different email', async () => {
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    await user.type(emailBox(), `${EMAIL}{Enter}`);
    await user.click(await screen.findByRole('button', { name: 'Use a different email' }));
    expect(m.signIn.reset).toHaveBeenCalledOnce();
  });

  describe('the headless path (`__clerk_ticket`)', () => {
    it('signs in with the token, takes it out of the URL first, and fires no analytics', async () => {
      window.history.replaceState(null, '', '/sign-in?__clerk_ticket=tok_single_use');
      m.signIn.ticket.mockImplementation(async () => {
        // By the time Clerk is asked, the token is gone from the address bar.
        expect(window.location.search).toBe('');
        m.signIn.status = 'complete';
        return none;
      });
      render(<SignInFlow otherLink={link} />);
      expect(screen.getByRole('progressbar', { name: 'Signing in' })).toBeInTheDocument();
      await waitFor(() => expect(m.signIn.finalize).toHaveBeenCalledOnce());
      expect(m.signIn.ticket).toHaveBeenCalledWith({ ticket: 'tok_single_use' });
      expect(window.location.pathname).toBe('/sign-in');
      expect(m.capture).not.toHaveBeenCalled();
      // It stays on the holding card; AuthGate moves on once the session flips.
      expect(screen.queryByRole('textbox')).toBeNull();
    });

    it.each([
      ['a refused token', async () => apiError('form_identifier_not_found')],
      ['a token that throws', async () => Promise.reject(new Error('boom'))],
      [
        'a token that leaves the attempt unfinished',
        async () => {
          m.signIn.status = 'needs_first_factor';
          return none;
        },
      ],
    ])('falls back to the email form after %s', async (_, outcome) => {
      window.history.replaceState(null, '', '/sign-in?__clerk_ticket=tok_bad');
      m.signIn.ticket.mockImplementation(outcome);
      render(<SignInFlow otherLink={link} />);
      expect(await screen.findByRole('alert')).toHaveTextContent('That sign-in link didn’t work');
      expect(emailBox()).toBeInTheDocument();
      expect(m.signIn.finalize).not.toHaveBeenCalled();
    });

    it('does nothing with no token', () => {
      render(<SignInFlow otherLink={link} />);
      expect(m.signIn.ticket).not.toHaveBeenCalled();
      expect(emailBox()).toBeInTheDocument();
    });

    // Clerk's SSR state says a signed-out request is loaded, so `AuthGate` renders `/sign-in` on the
    // server: the ticket read must not reach for a `window` that isn't there.
    it('renders on the server, with no window, as the email form', () => {
      vi.stubGlobal('window', undefined);
      try {
        const html = renderToString(<SignInFlow otherLink={link} />);
        expect(html).toContain('Email or phone number');
      } finally {
        vi.unstubAllGlobals();
      }
      expect(m.signIn.ticket).not.toHaveBeenCalled();
    });
  });

  it('takes the external route when Safari needs its cookie refreshed', async () => {
    const user = userEvent.setup();
    const assigned = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...original,
        search: '',
        set href(url: string) {
          assigned(url);
        },
      },
    });
    try {
      m.signIn.finalize.mockImplementation(
        m.finalizeWith({ decorated: 'https://clerk.example/v1/client/touch?redirect_url=/' }),
      );
      render(<SignInFlow otherLink={link} />);
      await signInThrough(user);
      await waitFor(() =>
        expect(assigned).toHaveBeenCalledWith(
          'https://clerk.example/v1/client/touch?redirect_url=/',
        ),
      );
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });
});

describe('someone a shared link sent here', () => {
  afterEach(() => sessionStorage.clear());
  const line = 'Sign in or create an account to see this report.';

  it('is told what signing in opens, on the first step alone', async () => {
    rememberReturnPath('/report/r1');
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    expect(screen.getByText(line)).toBeInTheDocument();
    // Signing in hands the page to its owner; the words stay put while it does.
    forgetReturnPath();
    await user.type(emailBox(), 'k');
    expect(screen.getByText(line)).toBeInTheDocument();
    await user.type(emailBox(), `ate@example.com{Enter}`);
    await screen.findByText('Check your email');
    expect(screen.queryByText(line)).toBeNull();
  });

  it('is told the same on the sign-up card, in its own words', () => {
    rememberReturnPath('/water/abc');
    render(<SignUpFlow otherLink={link} />);
    expect(screen.getByText('Create an account to see this lake.')).toBeInTheDocument();
  });

  it('is told nothing without a link, or when the page is one a session here ended on', () => {
    const { unmount } = render(<SignInFlow otherLink={link} />);
    expect(screen.queryByText(/to see this/)).toBeNull();
    unmount();
    rememberReturnPath('/report/r1', 'user_kate', Date.now(), true);
    render(<SignInFlow otherLink={link} />);
    expect(screen.queryByText(/to see this/)).toBeNull();
  });
});

describe('SignUpFlow', () => {
  it('creates the account for the address, sends its code, and finalizes once complete', async () => {
    const user = userEvent.setup();
    render(<SignUpFlow otherLink={link} />);
    await signInThrough(user);
    await waitFor(() => expect(m.signUp.finalize).toHaveBeenCalledOnce());
    expect(m.signUp.create).toHaveBeenCalledWith({ emailAddress: EMAIL });
    expect(m.signUp.verifications.sendEmailCode).toHaveBeenCalledOnce();
    expect(m.signUp.verifications.verifyEmailCode).toHaveBeenCalledWith({ code: '419207' });
  });

  it('stops honestly when the instance still wants a field (a required password)', async () => {
    const user = userEvent.setup();
    m.signUp.verifications.verifyEmailCode.mockResolvedValue(none); // stays missing_requirements
    render(<SignUpFlow otherLink={link} />);
    await signInThrough(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t finish');
    expect(m.signUp.finalize).not.toHaveBeenCalled();
  });

  it('says a sign-up stopped on Clerk’s bot check as the person check, never incomplete, and reports it', async () => {
    const user = userEvent.setup();
    m.signUp.verifications.verifyEmailCode.mockImplementation(async () => {
      m.signUp.missingFields = ['protect_check'];
      return none;
    });
    render(<SignUpFlow otherLink={link} />);
    await signInThrough(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.captcha);
    expect(screen.queryByText(/We couldn’t finish/)).toBeNull();
    expect(m.signUp.finalize).not.toHaveBeenCalled();
    expect(m.sentry).toHaveBeenCalledOnce();
    const [message, context] = m.sentry.mock.calls[0] ?? [];
    expect(message).toBe('Clerk required its bot check and the page could not show it');
    expect(context).toEqual({ level: 'warning', tags: { flow: 'auth-sign-up', path: 'email' } });
    expect(JSON.stringify(m.sentry.mock.calls)).not.toMatch(/@|user_|sia_|sua_|client_/);
  });

  it('keeps a sign-up missing some other field incomplete, and reports nothing', async () => {
    const user = userEvent.setup();
    m.signUp.verifications.verifyEmailCode.mockImplementation(async () => {
      m.signUp.missingFields = ['password'];
      return none;
    });
    render(<SignUpFlow otherLink={link} />);
    await signInThrough(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t finish');
    expect(m.sentry).not.toHaveBeenCalled();
  });

  it('says an address that already has an account', async () => {
    const user = userEvent.setup();
    m.signUp.create.mockResolvedValue(apiError('form_identifier_exists'));
    render(<SignUpFlow otherLink={link} />);
    await user.type(emailBox(), `${EMAIL}{Enter}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in instead');
    expect(m.signUp.verifications.sendEmailCode).not.toHaveBeenCalled();
  });

  it.each(['sign_up_mode_restricted', 'sign_up_restricted_waitlist'])(
    'says sign-ups are closed (%s) on its own line, not that Gli is unreachable',
    async (code) => {
      const user = userEvent.setup();
      m.signUp.create.mockResolvedValue(apiError(code));
      render(<SignUpFlow otherLink={link} />);
      await user.type(emailBox(), `${EMAIL}{Enter}`);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(
        'Gli isn’t taking new accounts yet. If you already have one, sign in instead.',
      );
      expect(alert).not.toHaveTextContent('Couldn’t reach Gli');
      expect(alert).not.toHaveTextContent(code);
      // The address isn't what was refused, so the field isn't marked, and the way to sign in stays.
      expect(emailBox()).not.toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('link', { name: 'Other' })).toBeInTheDocument();
      expect(m.signUp.verifications.sendEmailCode).not.toHaveBeenCalled();
      expect(m.capture).not.toHaveBeenCalled();
    },
  );

  it('says a code that could not be sent, and a wrong code', async () => {
    const user = userEvent.setup();
    m.signUp.verifications.sendEmailCode.mockResolvedValueOnce(apiError('captcha_invalid'));
    render(<SignUpFlow otherLink={link} />);
    await user.type(emailBox(), `${EMAIL}{Enter}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('confirm you’re a person');
    await user.keyboard('{Enter}');
    await screen.findByText('Check your email');
    m.signUp.verifications.verifyEmailCode.mockResolvedValue(apiError('verification_expired'));
    await user.keyboard('419207{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('That code has expired');
  });

  it('resends, and forgets the attempt for a different email', async () => {
    const user = userEvent.setup();
    m.signUp.verifications.verifyEmailCode.mockResolvedValue(apiError('form_code_incorrect'));
    render(<SignUpFlow otherLink={link} />);
    await signInThrough(user, '000000');
    m.signUp.verifications.sendEmailCode.mockResolvedValueOnce(apiError('too_many_requests'));
    await user.click(await screen.findByRole('button', { name: 'Send a new code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries');
    await user.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(m.signUp.reset).toHaveBeenCalledOnce();
  });
});

/** An element whose whole text, a bolded address included, reads `words`. */
const wholly = (words: string) => (_: string, el: Element | null) =>
  el !== null && el.textContent === words && el.querySelector('b') !== null;

describe('with Strict enumeration protection on (D475)', () => {
  const toSignUp = <a href="/sign-up">Create an account</a>;

  it('signing in, says the code is on its way only if the address has an account, and offers a way out', async () => {
    const user = userEvent.setup();
    render(<SignInFlow otherLink={toSignUp} />);
    await user.type(emailBox(), `${EMAIL}{Enter}`);
    await screen.findByText('Check your email');
    expect(
      screen.getByText(
        wholly(`If ${EMAIL} has a Gli account, a code is on its way. It works for 10 minutes.`),
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Nothing after a minute? Check your spam and the spelling, or create an account.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create an account' })).toBeInTheDocument();
    expect(screen.queryByText(/We sent/)).toBeNull();
  });

  it('signing in, a right code that ended in a sign-up transfer says so on its own line and never spins', async () => {
    const user = userEvent.setup();
    m.signIn.emailCode.verifyCode.mockImplementation(async () => {
      m.signIn.status = 'needs_identifier';
      m.signIn.firstFactorVerification = { status: 'transferable' };
      return none;
    });
    render(<SignInFlow otherLink={link} />);
    await signInThrough(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILURE_COPY.not_on_account);
    expect(screen.getByRole('button', { name: 'Sign in' })).not.toHaveAttribute('aria-busy');
    expect(m.signIn.finalize).not.toHaveBeenCalled();
    expect(m.capture).not.toHaveBeenCalledWith('sign_in_completed', expect.anything());
  });

  it('signing up, says the code is on its way only if the address is new, and points an account holder to sign in', async () => {
    const user = userEvent.setup();
    render(<SignUpFlow otherLink={<a href="/sign-in">Sign in</a>} />);
    await user.type(emailBox(), `${EMAIL}{Enter}`);
    await screen.findByText('Check your email');
    expect(
      screen.getByText(
        wholly(`If ${EMAIL} is new to Gli, a code is on its way. It works for 10 minutes.`),
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Nothing after a minute? Check your spam. If you already have an account, sign in.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
  });
});
