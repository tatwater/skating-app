import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOARD_NOON } from '@/test/boardNow';
import { sharedSentryOptions } from '../../../lib/sentryOptions';
import { AccountStep } from '../onboarding/AccountStep';
import { PasskeysSection } from '../settings/PasskeysSection';
import { PhoneSection } from '../settings/PhoneSection';
import { SignInFlow } from './SignInFlow';
import { SignUpFlow } from './SignUpFlow';
import { SsoCallback } from './SsoCallback';

/**
 * **The custom Clerk flow leaks no email address and no code to Sentry (B03 §4.3).** Replacing the
 * prebuilt `<SignIn>` put Clerk's API errors through our own code, so this runs the real browser SDK
 * with the options the app ships (as `sentryWire.ts` does) and every default integration — DOM
 * clicks and key presses, console, history, global error and rejection handlers — then drives both
 * flows end to end with Clerk answers that carry the address and the code in their messages, and a
 * call that throws one. What the transport would have sent is then searched for both.
 *
 * The values are assembled at runtime, so this file's own source can't put them on the wire.
 * The controls prove the pipe was live: the marker event went out, carrying click breadcrumbs and a
 * console breadcrumb, so an empty send can't pass.
 */
type SentryModule = typeof import('@sentry/tanstackstart-react');
type Envelope = [Record<string, unknown>, [Record<string, unknown>, unknown][]];

const EMAIL = ['kate.donovan', ['example', 'org'].join('.')].join('@');
const CODE = [7, 3, 8, 1, 6, 5].join('');
const TICKET = ['tok', 'withheld', String(Date.now())].join('_');
// A number as typed, and as Clerk takes it.
const PHONE_DIGITS = ['612', '555', '0147'].join('');
const PHONE_TYPED = `(${PHONE_DIGITS.slice(0, 3)}) ${PHONE_DIGITS.slice(3, 6)}-${PHONE_DIGITS.slice(6)}`;
const PHONE = `+1${PHONE_DIGITS}`;
// A passkey's name and a name a provider gave, as a person would have them.
const PASSKEY_NAME = ['Kate', 'Donovan’s', 'Pixel'].join(' ');
const GIVEN = ['Kat', 'erina'].join('');
const FAMILY = ['Dono', 'vanova'].join('');

const m = vi.hoisted(() => ({
  signIn: {
    status: 'needs_first_factor' as string,
    emailCode: { sendCode: vi.fn(), verifyCode: vi.fn() },
    phoneCode: { sendCode: vi.fn(), verifyCode: vi.fn() },
    ticket: vi.fn(),
    sso: vi.fn(),
    passkey: vi.fn(),
    finalize: vi.fn(),
    reset: vi.fn(),
  },
  signUp: {
    status: 'missing_requirements' as string,
    create: vi.fn(),
    verifications: { sendEmailCode: vi.fn(), verifyEmailCode: vi.fn() },
    sso: vi.fn(),
    finalize: vi.fn(),
    reset: vi.fn(),
  },
  capture: vi.fn(),
  ssoProps: null as null | { navigateToSignUp: () => void },
}));
vi.mock('./passkeySupport', () => ({ usePasskeySupport: () => true }));

vi.mock('@clerk/tanstack-react-start', () => ({
  useSignIn: () => ({ signIn: m.signIn, errors: { raw: null } }),
  useSignUp: () => ({ signUp: m.signUp, errors: { raw: null } }),
  useClerk: () => ({ loaded: true }),
  HandleSSOCallback: (props: { navigateToSignUp: () => void }) => {
    m.ssoProps = props;
    return null;
  },
}));
vi.mock('../../../lib/analytics', () => ({ useAnalytics: () => ({ capture: m.capture }) }));

/** A Clerk API error the way Clerk shapes one, with the person's values in every text field. */
const clerkError = (code: string) => {
  const error = Object.assign(new Error(`${code}: ${EMAIL} ${CODE} ${PHONE}`), {
    errors: [
      {
        code,
        message: `Couldn't find ${EMAIL}`,
        longMessage: `The code ${CODE} for ${EMAIL} is not valid.`,
        meta: { paramName: 'identifier', emailAddress: EMAIL, phoneNumber: PHONE, code: CODE },
      },
    ],
  });
  return { error };
};

const sent: Envelope[] = [];
let Sentry: SentryModule;

beforeAll(async () => {
  // The browser build, by file path: Vitest doesn't select the package's `browser` condition.
  const root = dirname(
    createRequire(import.meta.url).resolve('@sentry/tanstackstart-react/package.json'),
  );
  Sentry = await import(pathToFileURL(join(root, 'build/esm/index.client.js')).href);
  Sentry.init({
    ...sharedSentryOptions,
    dsn: 'https://public@o0.ingest.sentry.io/0',
    tracesSampleRate: 1,
    transport: () => ({
      send: async (envelope: unknown) => {
        sent.push(envelope as Envelope);
        return {};
      },
      flush: async () => true,
    }),
  });
});

afterAll(async () => {
  await Sentry?.getClient()?.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  sent.length = 0;
  Sentry.getCurrentScope().clearBreadcrumbs();
  Sentry.getIsolationScope().clearBreadcrumbs();
});

/** Flush a marker event, which carries the breadcrumbs, and return everything sent as text. */
async function wire(): Promise<string> {
  // The control: proves console breadcrumbs are recorded.
  console.info('auth-flow-control');
  Sentry.captureException(new Error('auth-flow-marker'));
  await Sentry.flush(2000);
  const text = JSON.stringify(sent);
  expect(text).toContain('auth-flow-marker');
  expect(text).toContain('auth-flow-control');
  expect(text).toContain('"category":"ui.click"');
  return text;
}

function expectWithheld(text: string) {
  expect(text).not.toContain(EMAIL);
  expect(text).not.toContain(encodeURIComponent(EMAIL));
  expect(text).not.toContain(CODE);
  expect(text).not.toContain(TICKET);
  expect(text).not.toContain(PHONE_DIGITS);
  expect(text).not.toContain(PHONE_TYPED);
  expect(text).not.toContain(encodeURIComponent(PHONE));
  expect(text).not.toContain(PASSKEY_NAME);
  expect(text).not.toContain('Donovan’s');
  expect(text).not.toContain(GIVEN);
  expect(text).not.toContain(FAMILY);
}

const link = <a href="/other">Other</a>;

describe('the custom Clerk flow, through the real Sentry SDK', () => {
  it('sign-in: a refused address, a wrong code, a thrown resend and a reset leak neither value', async () => {
    const user = userEvent.setup();
    m.signIn.emailCode.sendCode
      .mockResolvedValueOnce(clerkError('form_identifier_not_found'))
      .mockResolvedValueOnce({ error: null })
      .mockRejectedValueOnce(new Error(`network down for ${EMAIL}`));
    m.signIn.emailCode.verifyCode.mockResolvedValue(clerkError('form_code_incorrect'));
    m.signIn.reset.mockRejectedValue(new Error(`reset failed for ${EMAIL}`));

    render(<SignInFlow otherLink={link} />);
    const email = screen.getByRole('textbox', { name: 'Email or phone number' });
    await user.type(email, EMAIL);
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    await screen.findByText(/There’s no Gli account/);
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    await screen.findByText('Check your email');
    await user.keyboard(CODE);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByText(/That code doesn’t match/);
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    await screen.findByText(/Couldn’t reach Gli/);
    await user.click(screen.getByRole('button', { name: 'Use a different email' }));
    await waitFor(() => expect(m.signIn.reset).toHaveBeenCalled());

    const text = await wire();
    expectWithheld(text);
    // Only the marker went out: the flow captured nothing of its own.
    const errors = sent.flatMap(([, items]) => items.filter(([h]) => h.type === 'event'));
    expect(errors).toHaveLength(1);
    // And nothing reached the analytics either.
    expect(JSON.stringify(m.capture.mock.calls)).not.toContain(EMAIL);
  });

  it('sign-in by phone: an unknown number, a wrong code, a thrown resend and a reset leak none of it', async () => {
    const user = userEvent.setup();
    m.signIn.phoneCode.sendCode
      .mockResolvedValueOnce(clerkError('form_identifier_not_found'))
      .mockResolvedValueOnce({ error: null })
      .mockRejectedValueOnce(new Error(`network down for ${PHONE}`));
    m.signIn.phoneCode.verifyCode.mockResolvedValue(clerkError('form_code_incorrect'));
    m.signIn.reset.mockRejectedValue(new Error(`reset failed for ${PHONE}`));

    render(<SignInFlow otherLink={link} />);
    await user.type(screen.getByRole('textbox', { name: 'Email or phone number' }), PHONE_TYPED);
    await user.click(screen.getByRole('button', { name: 'Text me a code' }));
    await screen.findByText(/No Gli account has that number/);
    await user.click(screen.getByRole('button', { name: 'Text me a code' }));
    await screen.findByText('Check your texts');
    await user.keyboard(CODE);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByText(/That code doesn’t match/);
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    await screen.findByText(/Couldn’t reach Gli/);
    await user.click(screen.getByRole('button', { name: 'Use a different number' }));
    await waitFor(() => expect(m.signIn.reset).toHaveBeenCalled());

    const text = await wire();
    expectWithheld(text);
    const errors = sent.flatMap(([, items]) => items.filter(([h]) => h.type === 'event'));
    expect(errors).toHaveLength(1);
    // Analytics may say the method was a phone, and nothing more.
    const calls = JSON.stringify(m.capture.mock.calls);
    expect(calls).toContain('"phone"');
    expect(calls).not.toContain(PHONE_DIGITS);
  });

  it('sign-up: a taken address, an expired code and a dead end leak neither value', async () => {
    const user = userEvent.setup();
    m.signUp.create
      .mockResolvedValueOnce(clerkError('form_identifier_exists'))
      .mockResolvedValueOnce({ error: null });
    m.signUp.verifications.sendEmailCode.mockResolvedValue({ error: null });
    m.signUp.verifications.verifyEmailCode
      .mockResolvedValueOnce(clerkError('verification_expired'))
      .mockResolvedValueOnce({ error: null });

    render(<SignUpFlow otherLink={link} />);
    await user.type(screen.getByRole('textbox', { name: 'Email address' }), `${EMAIL}{Enter}`);
    await screen.findByText(/Sign in instead/);
    await user.keyboard('{Enter}');
    await screen.findByText('Check your email');
    await user.keyboard(`${CODE}{Enter}`);
    await screen.findByText(/That code has expired/);
    await user.click(screen.getByRole('button', { name: 'Send a new code' }));
    await waitFor(() => expect(m.signUp.verifications.sendEmailCode).toHaveBeenCalledTimes(2));
    await user.keyboard(`${CODE}{Enter}`);
    await screen.findByText(/We couldn’t finish/);

    expectWithheld(await wire());
  });

  it('sign-up while sign-ups are closed: an expected refusal, not an error, and no value leaks', async () => {
    const user = userEvent.setup();
    m.signUp.create.mockResolvedValue(clerkError('sign_up_mode_restricted'));

    render(<SignUpFlow otherLink={link} />);
    await user.type(screen.getByRole('textbox', { name: 'Email address' }), `${EMAIL}{Enter}`);
    await screen.findByText(/Gli isn’t taking new accounts yet/);

    const text = await wire();
    expectWithheld(text);
    // Only the marker went out: the refusal is said on the screen and reported nowhere.
    const errors = sent.flatMap(([, items]) => items.filter(([h]) => h.type === 'event'));
    expect(errors).toHaveLength(1);
    expect(text).not.toContain('sign_up_mode_restricted');
    expect(m.capture).not.toHaveBeenCalled();
  });

  it('Google and a passkey: refusals carrying the address, and a thrown one, leak nothing', async () => {
    const user = userEvent.setup();
    m.signIn.reset.mockResolvedValue({ error: null });
    m.signIn.sso
      .mockResolvedValueOnce(clerkError('oauth_access_denied'))
      .mockRejectedValueOnce(new Error(`redirect failed for ${EMAIL}`));
    m.signIn.passkey
      .mockResolvedValueOnce(clerkError('form_identifier_not_found'))
      .mockResolvedValueOnce({
        error: Object.assign(new Error(EMAIL), { code: 'passkey_retrieval_failed' }),
      });

    render(<SignInFlow otherLink={link} />);
    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));
    await screen.findByText(/That sign-in didn’t finish/);
    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));
    await screen.findByText(/Couldn’t reach Gli/);
    await user.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
    await screen.findByText(/That passkey sign-in didn’t go through/);
    await user.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
    await waitFor(() => expect(m.signIn.passkey).toHaveBeenCalledTimes(2));

    const text = await wire();
    expectWithheld(text);
    const errors = sent.flatMap(([, items]) => items.filter(([h]) => h.type === 'event'));
    expect(errors).toHaveLength(1);
    expect(m.capture).not.toHaveBeenCalled();
  });

  it('the headless path: the sign-in token never reaches an event, a breadcrumb or a URL', async () => {
    window.history.pushState(null, '', `/sign-in?__clerk_ticket=${TICKET}`);
    m.signIn.ticket.mockResolvedValue(clerkError('form_identifier_not_found'));
    const user = userEvent.setup();
    render(<SignInFlow otherLink={link} />);
    await screen.findByText(/That sign-in link didn’t work/);
    await user.click(screen.getByRole('textbox', { name: 'Email or phone number' }));

    const text = await wire();
    expectWithheld(text);
    expect(text).toContain('/sign-in');
    window.history.replaceState(null, '', '/');
  });

  it('Settings and the way in: a passkey’s name, a phone number and a name from Google reach nothing', async () => {
    const user = userEvent.setup();
    // Passkeys: the row's buttons are clicked, and their breadcrumbs go out without the name.
    const passkeys = render(
      <PasskeysSection
        passkeys={[{ id: 'pk_1', name: PASSKEY_NAME, createdAt: BOARD_NOON, lastUsedAt: null }]}
        supported
        busy={null}
        onAdd={() => {}}
        onRename={async () => true}
        onRemove={async () => true}
      />,
    );
    expect(screen.getByRole('button', { name: 'Rename passkey' })).toHaveAccessibleDescription(
      PASSKEY_NAME,
    );
    await user.click(screen.getByRole('button', { name: 'Rename passkey' }));
    await user.type(screen.getByRole('textbox', { name: 'Passkey name' }), ' 2');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Remove passkey' }));
    passkeys.unmount();

    // A phone number: one confirmed, and one typed into the field.
    const phone = {
      unconfirmed: null,
      pending: null,
      busy: null,
      cooldown: 0,
      onStart: () => {},
      onConfirm: () => {},
      onCancel: () => {},
      onSend: () => {},
      onResend: () => {},
      onVerify: () => {},
      onRemove: async () => true,
    };
    const confirmed = render(<PhoneSection {...phone} number={PHONE} step="idle" />);
    await user.click(screen.getByRole('button', { name: 'Remove phone number' }));
    confirmed.unmount();
    render(<PhoneSection {...phone} number={null} step="enter" />);
    await user.type(screen.getByRole('textbox', { name: 'Your mobile number' }), PHONE_TYPED);
    await user.click(screen.getByRole('button', { name: 'Text me a code' }));

    // The Account step, prefilled from the provider's name.
    render(
      <AccountStep
        initial={null}
        prefillName={{ given: GIVEN, family: FAMILY }}
        taken={null}
        now={BOARD_NOON}
        email={EMAIL}
        useAvailability={() => 'free'}
        onContinue={() => {}}
        onSignOut={() => {}}
      />,
    );
    // Each part in its own field, focused and left, so its breadcrumbs go out too.
    for (const [label, part] of [
      ['Given name', GIVEN],
      ['Family name', FAMILY],
    ] as const) {
      const field = screen.getByRole('textbox', { name: label });
      expect(field).toHaveValue(part);
      await user.click(field);
      fireEvent.blur(field);
    }

    // The way back from a provider, giving up with Clerk's prose holding the address.
    m.signIn = {
      ...m.signIn,
      id: 'sia_1',
      firstFactorVerification: { status: null, error: null },
      protectCheck: null,
    } as typeof m.signIn;
    m.signUp = {
      ...m.signUp,
      id: 'sua_1',
      status: 'missing_requirements',
      verifications: {
        ...m.signUp.verifications,
        externalAccount: { status: 'failed', error: clerkError('oauth_access_denied').error },
      },
      protectCheck: null,
    } as typeof m.signUp;
    render(<SsoCallback from="sign-up" navigate={() => {}} />);
    act(() => m.ssoProps?.navigateToSignUp());

    const text = await wire();
    // The pipe was live: the clicks were recorded, as paths.
    expect(text).toContain('ui.click');
    expectWithheld(text);
  });
});
