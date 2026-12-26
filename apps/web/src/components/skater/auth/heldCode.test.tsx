import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetCodeStep, heldSignIn, heldSignUp, noteCodeStep } from './heldCode';
import { SignInFlow } from './SignInFlow';
import { SignUpFlow } from './SignUpFlow';

/**
 * Clerk across a reload, modeled on what its client answers (dev, 2026-12-25): the server keeps the
 * attempt, its identifier and its unspent code, a page draws a stand-in with no id until Clerk loads,
 * and `reset()` forgets the attempt in the page alone.
 */
const clerk = vi.hoisted(() => {
  type Verification = { status: string | null; strategy: string | null; expireAt: Date | null };
  const NONE: Verification = { status: null, strategy: null, expireAt: null };
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const l of listeners) l();
  };
  const server = {
    count: 0,
    signIn: null as null | { id: string; identifier: string; code: Verification },
    signUp: null as null | { id: string; emailAddress: string; code: Verification },
  };
  const page = { loaded: false, signIn: false, signUp: false };
  const calls = {
    resent: vi.fn(),
    verified: vi.fn(),
    departed: vi.fn(),
    resetIn: vi.fn(),
    resetUp: vi.fn(),
  };
  const sent = (strategy: string): Verification => ({
    status: 'unverified',
    strategy,
    expireAt: new Date(Date.now() + 600_000),
  });
  const ok = { error: null };
  const makeSignIn = () => {
    let left = false;
    const now = () => (page.loaded && page.signIn ? server.signIn : null);
    const send = (strategy: string) => async (to?: Record<string, string>) => {
      const identifier = to?.emailAddress ?? to?.phoneNumber;
      if (identifier) {
        server.signIn = { id: `sia_${++server.count}`, identifier, code: sent(strategy) };
        page.signIn = true;
      } else {
        calls.resent(strategy, server.signIn?.identifier);
      }
      return ok;
    };
    const verify = async ({ code }: { code: string }) => {
      calls.verified(code, server.signIn?.identifier);
      if (server.signIn) server.signIn.code = { ...server.signIn.code, status: 'verified' };
      return ok;
    };
    return {
      get id() {
        return now()?.id;
      },
      get status() {
        const code = now()?.code.status;
        return code === 'verified' ? 'complete' : code ? 'needs_first_factor' : 'needs_identifier';
      },
      get identifier() {
        return now()?.identifier ?? null;
      },
      get firstFactorVerification() {
        return left
          ? { status: 'unverified', externalVerificationRedirectURL: new URL('https://x.example') }
          : (now()?.code ?? NONE);
      },
      emailCode: { sendCode: send('email_code'), verifyCode: verify },
      phoneCode: { sendCode: send('phone_code'), verifyCode: verify },
      // Does nothing on an attempt already begun another way, and says nothing about it.
      sso: async () => {
        if (now()) return ok;
        left = true;
        calls.departed();
        return ok;
      },
      ticket: async () => ok,
      finalize: async () => ok,
      reset: async () => {
        calls.resetIn();
        page.signIn = false;
        current.signIn = makeSignIn();
        notify();
        return ok;
      },
    };
  };
  const makeSignUp = () => {
    const now = () => (page.loaded && page.signUp ? server.signUp : null);
    return {
      get id() {
        return now()?.id;
      },
      get status() {
        return now()?.code.status === 'verified' ? 'complete' : 'missing_requirements';
      },
      missingFields: [],
      get emailAddress() {
        return now()?.emailAddress ?? null;
      },
      create: async ({ emailAddress }: { emailAddress: string }) => {
        server.signUp = { id: `sua_${++server.count}`, emailAddress, code: NONE };
        page.signUp = true;
        return ok;
      },
      verifications: {
        get emailAddress() {
          return now()?.code ?? NONE;
        },
        sendEmailCode: async () => {
          if (!server.signUp) throw new Error('no sign-up');
          if (server.signUp.code.status) calls.resent('email_code', server.signUp.emailAddress);
          server.signUp.code = sent('email_code');
          return ok;
        },
        verifyEmailCode: async ({ code }: { code: string }) => {
          calls.verified(code, server.signUp?.emailAddress);
          if (server.signUp) server.signUp.code = { ...server.signUp.code, status: 'verified' };
          return ok;
        },
      },
      finalize: async () => ok,
      reset: async () => {
        calls.resetUp();
        page.signUp = false;
        current.signUp = makeSignUp();
        notify();
        return ok;
      },
    };
  };
  const current = { signIn: makeSignIn(), signUp: makeSignUp() };
  return {
    calls,
    current,
    page,
    server,
    listeners,
    /** A new page: nothing of the last one's, until Clerk loads and answers with what it holds. */
    fresh: () => {
      Object.assign(page, { loaded: false, signIn: false, signUp: false });
      current.signIn = makeSignIn();
      current.signUp = makeSignUp();
    },
    load: () => {
      Object.assign(page, { loaded: true, signIn: true, signUp: true });
      current.signIn = makeSignIn();
      current.signUp = makeSignUp();
      notify();
    },
  };
});

vi.mock('@clerk/tanstack-react-start', () => {
  const subscribe = (l: () => void) => {
    clerk.listeners.add(l);
    return () => clerk.listeners.delete(l);
  };
  return {
    useClerk: () => ({ loaded: useSyncExternalStore(subscribe, () => clerk.page.loaded) }),
    useSignIn: () => ({ signIn: useSyncExternalStore(subscribe, () => clerk.current.signIn) }),
    useSignUp: () => ({ signUp: useSyncExternalStore(subscribe, () => clerk.current.signUp) }),
  };
});
vi.mock('../../../lib/analytics', () => ({ useAnalytics: () => ({ capture: vi.fn() }) }));

const EMAIL = 'kate.donovan@gmail.com';
const PHONE = '+16035550142';
const link = <a href="/other">Other</a>;
const box = () => screen.getByRole('textbox', { name: /^Email/ });
const google = () => screen.getByRole('button', { name: 'Continue with Google' });

/** The page as it comes back: drawn before Clerk has loaded. */
function open(Flow: typeof SignInFlow | typeof SignUpFlow) {
  cleanup();
  clerk.fresh();
  render(<Flow otherLink={link} />);
}
const load = () => act(async () => clerk.load());

async function toCodeStep(Flow: typeof SignInFlow | typeof SignUpFlow, to = EMAIL) {
  const user = userEvent.setup();
  open(Flow);
  await load();
  await user.type(box(), `${to}{Enter}`);
  await screen.findByText(/^Check your/);
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  clerk.server.signIn = null;
  clerk.server.signUp = null;
  window.sessionStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

describe.each([
  ['sign-in', SignInFlow, () => clerk.server.signIn, clerk.calls.resetIn],
  ['sign-up', SignUpFlow, () => clerk.server.signUp, clerk.calls.resetUp],
] as const)('reloading the %s card on its code step', (_, Flow, attempt, reset) => {
  it('comes back to it, naming the address, and the code already sent signs in', async () => {
    const user = await toCodeStep(Flow);
    open(Flow);
    await load();
    expect(await screen.findByText('Check your email')).toBeInTheDocument();
    expect(screen.getByText(EMAIL)).toBeInTheDocument();
    expect(reset).not.toHaveBeenCalled();
    // The slots have focus, so the code can be typed straight in.
    await user.keyboard('419207');
    await waitFor(() => expect(clerk.calls.verified).toHaveBeenCalledWith('419207', EMAIL));
  });

  it('sends another code for the same attempt', async () => {
    const user = await toCodeStep(Flow);
    const { id } = attempt() ?? {};
    open(Flow);
    await load();
    await user.click(await screen.findByRole('button', { name: 'Send a new code' }));
    await waitFor(() => expect(clerk.calls.resent).toHaveBeenCalledWith('email_code', EMAIL));
    expect(attempt()?.id).toBe(id);
  });

  it('goes back for a different email, and stays there through another reload', async () => {
    const user = await toCodeStep(Flow);
    open(Flow);
    await load();
    await user.click(await screen.findByRole('button', { name: 'Use a different email' }));
    expect(box()).toHaveValue(EMAIL);
    // The other ways in are ready again, on a fresh attempt.
    await user.click(google());
    await waitFor(() => expect(clerk.calls.departed).toHaveBeenCalledOnce());
    // Clerk's server still holds the old attempt; this tab is done with it.
    expect(attempt()).not.toBeNull();
    open(Flow);
    await load();
    expect(box()).toBeInTheDocument();
    expect(screen.queryByText('Check your email')).toBeNull();
  });

  it('keeps neither the address nor a code in the browser, only which attempt', async () => {
    await toCodeStep(Flow);
    expect(Object.values({ ...window.sessionStorage })).toEqual([attempt()?.id]);
    expect(window.localStorage.length).toBe(0);
    expect(window.location.search).toBe('');
  });

  it.each([
    ['expired by now', { expireAt: new Date(Date.now() - 1000) }],
    ['expired, Clerk says', { status: 'expired' }],
    ['spent on wrong tries', { status: 'failed' }],
  ])('starts at step 1 on a code %s', async (_why, change) => {
    await toCodeStep(Flow);
    const held = attempt();
    if (held) Object.assign(held.code, change);
    open(Flow);
    await load();
    expect(box()).toHaveValue('');
    expect(screen.queryByText('Check your email')).toBeNull();
  });

  it('starts at step 1 in a tab that wasn’t on the code step', async () => {
    await toCodeStep(Flow);
    window.sessionStorage.clear();
    open(Flow);
    await load();
    expect(box()).toBeInTheDocument();
    expect(screen.queryByText(EMAIL)).toBeNull();
  });

  it('leaves alone someone who has started again with another address', async () => {
    const user = await toCodeStep(Flow);
    open(Flow);
    await user.type(box(), 'someone.else@gmail.com');
    await load();
    expect(box()).toHaveValue('someone.else@gmail.com');
    expect(reset).toHaveBeenCalled();
  });
});

describe('a press on Google before Clerk has loaded', () => {
  it('leaves for Google, never held up by the code from before', async () => {
    const user = await toCodeStep(SignInFlow);
    open(SignInFlow);
    await user.click(google());
    expect(google()).toHaveAttribute('aria-busy', 'true');
    await load();
    await waitFor(() => expect(clerk.calls.departed).toHaveBeenCalledOnce());
    expect(screen.queryByText('Check your email')).toBeNull();
  });
});

describe('a texted code', () => {
  it('comes back naming the number’s last four, and resends by text', async () => {
    const user = await toCodeStep(SignInFlow, PHONE);
    open(SignInFlow);
    await load();
    expect(await screen.findByText('Check your texts')).toBeInTheDocument();
    expect(screen.getByText(/0142/)).toBeInTheDocument();
    expect(screen.queryByText(PHONE)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    await waitFor(() => expect(clerk.calls.resent).toHaveBeenCalledWith('phone_code', PHONE));
  });
});

describe('what counts as a code still waiting', () => {
  const code = {
    status: 'unverified',
    strategy: 'email_code',
    expireAt: new Date(2_000),
  };
  const signIn = {
    id: 'sia_1',
    status: 'needs_first_factor',
    identifier: EMAIL,
    firstFactorVerification: code,
  };
  const signUp = {
    id: 'sua_1',
    status: 'missing_requirements',
    emailAddress: EMAIL,
    verifications: { emailAddress: code },
  };

  it('is this tab’s own attempt, its code unspent and unexpired', () => {
    noteCodeStep('sia_1');
    expect(heldSignIn(signIn, 1_000)).toEqual({ channel: 'email', to: EMAIL });
    noteCodeStep('sua_1');
    expect(heldSignUp(signUp, 1_000)).toEqual({ channel: 'email', to: EMAIL });
    expect(heldSignIn(signIn, 1_000)).toBeNull();
    forgetCodeStep();
    expect(heldSignUp(signUp, 1_000)).toBeNull();
  });

  it.each([
    ['finished', { status: 'complete' }],
    ['wants a second step', { status: 'needs_second_factor' }],
    ['nameless', { identifier: null }],
    ['a trip to Google', { firstFactorVerification: { ...code, strategy: 'oauth_google' } }],
    ['no expiry to go by', { firstFactorVerification: { ...code, expireAt: null } }],
    ['no code at all', { firstFactorVerification: null }],
  ])('isn’t a sign-in that is %s', (_, change) => {
    noteCodeStep('sia_1');
    expect(heldSignIn({ ...signIn, ...change }, 1_000)).toBeNull();
  });

  it('isn’t a finished sign-up, one with no address, or one whose code came by text', () => {
    noteCodeStep('sua_1');
    expect(heldSignUp({ ...signUp, status: 'complete' }, 1_000)).toBeNull();
    expect(heldSignUp({ ...signUp, emailAddress: null }, 1_000)).toBeNull();
    const texted = { emailAddress: { ...code, strategy: 'phone_code' } };
    expect(heldSignUp({ ...signUp, verifications: texted }, 1_000)).toBeNull();
  });

  it('starts at step 1 where the browser refuses storage', () => {
    const refuse = () => {
      throw new DOMException('refused', 'SecurityError');
    };
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse);
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(refuse);
    expect(() => noteCodeStep('sia_1')).not.toThrow();
    expect(heldSignIn(signIn, 1_000)).toBeNull();
    expect(forgetCodeStep).not.toThrow();
  });
});
