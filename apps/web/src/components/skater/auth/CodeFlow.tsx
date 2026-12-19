import { type ReactElement, useEffect, useRef, useState } from 'react';
import { useAnalytics } from '../../../lib/analytics';
import { Button } from '../../kit/button';
import { Input } from '../../kit/input';
import { AuthField, NEED_INPUT } from './AuthField';
import {
  type AuthFailure,
  type AuthOutcome,
  type CodeChannel,
  FAILURE_COPY,
  failed,
  failurePlace,
  failureWords,
  formatCooldown,
  isPlausibleEmail,
  RESEND_COOLDOWN_S,
} from './authFlow';
import { CODE_LENGTH, CodeInput } from './CodeInput';
import type { LastUsedWay } from './lastUsed';
import { MarkedWords, type MethodBusy, OtherMethods } from './MethodButtons';
import { looksLikePhone, parsePhoneNumber, phoneTail } from './phoneNumber';
import { FormLine, SystemCard, SystemCardHead } from './SystemStage';
import type { SocialProviderId } from './socialProviders';

/** The two calls the flow makes of Clerk, reduced to what the screen needs. See `SignInFlow`. */
export interface AuthCodeClient {
  /** Starts an attempt for this address and sends its first code. */
  sendCode: (email: string) => Promise<AuthOutcome>;
  /** Sends another code for the attempt under way. */
  resendCode: () => Promise<AuthOutcome>;
  /** Checks the code; on success the session is active and `AuthGate` takes over. */
  verifyCode: (code: string) => Promise<AuthOutcome>;
  /** Forgets the attempt, for "Use a different email". */
  reset: () => Promise<unknown>;
}

/**
 * The same three calls for a texted code, to a number already added in Settings (the sign-in card
 * only: an account starts with an email). The number arrives as E.164; `reset` is the email
 * client's, shared.
 */
export interface AuthPhoneClient {
  sendCode: (phoneNumber: string) => Promise<AuthOutcome>;
  resendCode: () => Promise<AuthOutcome>;
  verifyCode: (code: string) => Promise<AuthOutcome>;
}

/**
 * The other ways in the card offers beside the code, each reduced to its outcome. A method left out
 * draws no button. Same rule as the code calls: an outcome is a word, never Clerk's text.
 */
export interface AuthMethods {
  /**
   * Leaves for a social provider (Google, Apple). `ok` means Clerk is sending the browser there, so
   * the button keeps spinning with no timer; a failure means it never left.
   */
  social?: (provider: SocialProviderId) => Promise<AuthOutcome>;
  /** Starts the social attempt afresh after a trip that didn't start, so the next press can. */
  restart?: () => Promise<unknown>;
  /**
   * Asks the browser for a passkey and signs in with it. `null` when the person closed the
   * browser's sheet: not a failure, so nothing is said and nothing is counted.
   */
  passkey?: () => Promise<AuthOutcome | null>;
}

const COPY = {
  'sign-in': {
    kicker: 'Sign in',
    title: 'Sign in to Gli',
    lede: 'We’ll email you a six-digit code. Gli doesn’t use passwords.',
    lede_phone: 'We’ll send a six-digit code to your email or phone. Gli doesn’t use passwords.',
    placeholder: undefined,
    verify: 'Sign in',
    other: 'New to Gli?',
    sentIf: 'has a Gli account',
    nothing: 'Nothing after a minute? Check your spam and the spelling, or create an account.',
  },
  'sign-up': {
    kicker: 'Create an account',
    title: 'Join Gli',
    lede: 'Start with your email. We’ll send a six-digit code to confirm it — Gli doesn’t use passwords.',
    lede_phone: undefined,
    placeholder: 'you@example.com',
    verify: 'Create account',
    other: 'Already have an account?',
    sentIf: 'is new to Gli',
    nothing: 'Nothing after a minute? Check your spam. If you already have an account, sign in.',
  },
} as const;

/**
 * A thrown call becomes a generic failure here, in the one place every call passes through. Its
 * message goes nowhere: it could name the address, and an unhandled rejection would carry it to
 * Sentry's global handler.
 */
async function guarded<T extends AuthOutcome | null>(
  call: () => Promise<T>,
): Promise<T | AuthOutcome> {
  try {
    return await call();
  } catch {
    return failed('unreachable');
  }
}

/** The texted code step's way out: a number is only ever added in Settings. */
export const NOTHING_TEXTED =
  'Nothing after a minute? Sign in with your email, then add the number in Settings.';

/** The sign-up card's answer to a phone number: an account starts with an email. */
export const PHONE_AT_SIGN_UP =
  'Start with your email. Once you’re in, you can add a phone number in Settings.';

/**
 * Email, then a six-digit code (8.1–8.4, 8.15). `client` is the only thing that differs between
 * signing in and signing up, so this holds the steps, the resend clock and the focus, and the Clerk
 * bindings beside it stay small enough to read. Holds both the address and the code in component
 * state only: never the URL, never a store, never an event.
 *
 * **A phone number** (`phone`, the sign-in card's) makes the first field take either: what's typed
 * picks the channel, the button says *Text me a code* for a number, and the code step names only
 * its last four digits. The number is held like the address, in state alone; an event says only
 * that the method was `phone`.
 */
export function CodeFlow({
  mode,
  client,
  phone,
  otherLink,
  methods = {},
  initialFailure = null,
  lastUsed = null,
}: {
  mode: 'sign-in' | 'sign-up';
  client: AuthCodeClient;
  /** Texted codes, where the card takes a number (sign-in). */
  phone?: AuthPhoneClient;
  /** Google and Apple, a passkey: the buttons under the email form. */
  methods?: AuthMethods;
  /** The kit link to the other flow, in the card's foot. */
  otherLink: ReactElement;
  /** Something that went wrong before this mounted (a sign-in link that didn't work). */
  initialFailure?: AuthFailure | null;
  /**
   * The way in this device used last (`useLastUsedWay`), marked *Last used* where this card offers
   * it. The sign-up card's emailed code makes a new account, so it is never marked there.
   */
  lastUsed?: LastUsedWay | null;
}) {
  const analytics = useAnalytics();
  const copy = COPY[mode];

  const [step, setStep] = useState<'email' | 'code'>('email');
  // The channel the code under way went by: fixed at the send, so the code step can't change it.
  const [channel, setChannel] = useState<CodeChannel>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'send' | 'resend' | 'verify' | null>(null);
  const [methodBusy, setMethodBusy] = useState<MethodBusy>(null);
  const [failure, setFailure] = useState<AuthFailure | null>(initialFailure);
  // A code Clerk refused can't be tried again until it changes.
  const [refused, setRefused] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  // The person left the field, or tried to send: from then on a number that isn't one says so.
  const [triedField, setTriedField] = useState(false);

  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLDivElement>(null);
  // Focus moves after the render that follows: a refused code's slots are still disabled from the
  // check when the answer arrives, and the pressed button is about to be — so a focus taken in the
  // handler would land nowhere, and the page's body would be left holding it.
  const [focusTick, setFocusTick] = useState(0);
  const focusStep = () => setFocusTick((t) => t + 1);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on each step and each request to refocus
  useEffect(() => {
    if (emailRef.current) emailRef.current.focus();
    else codeRef.current?.querySelector<HTMLInputElement>('input[tabindex="0"]')?.focus();
  }, [step, focusTick]);

  // A trip to a provider keeps its button spinning until the page goes, however long the provider
  // takes to answer. Back from it by the browser's Back button, the page can come back from its
  // cache as it was left, spinning (iOS Safari): it draws ready again.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setMethodBusy(null);
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  const counting = cooldown > 0;
  useEffect(() => {
    if (!counting) return;
    const id = window.setInterval(() => setCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(id);
  }, [counting]);

  const trimmed = email.trim();
  const place = failure && failurePlace(failure);
  const typedPhone = parsePhoneNumber(email);
  // What the field holds now: a number only where the card takes one.
  const typing: CodeChannel = phone && looksLikePhone(email) ? 'phone' : 'email';
  const sendable = typing === 'phone' ? typedPhone !== null : isPlausibleEmail(email);
  const canSend = busy === null && methodBusy === null && sendable;
  // What the send button offers: what's typed picks, and an empty field offers the texted code to a
  // device that came in by one last time, so its mark has a place before anything is typed.
  const offered: CodeChannel =
    phone && email.trim() === '' && lastUsed === 'phone_code' ? 'phone' : typing;
  const codeLastUsed =
    mode === 'sign-in' && lastUsed === (offered === 'phone' ? 'phone_code' : 'email_code');
  const method = channel === 'phone' ? 'phone' : 'email_code';
  const words = (f: AuthFailure) => failureWords(f, channel);
  // The sign-up card's field is for an email; a whole number typed there gets its own line.
  const phoneAtSignUp = mode === 'sign-up' && typedPhone !== null;
  // A number being typed that can't be one (another country's, too short), once they've moved on.
  const notANumber = typing === 'phone' && typedPhone === null && triedField;
  const canVerify = busy === null && code.length === CODE_LENGTH && code !== refused;
  const canResend = busy === null && cooldown === 0;

  async function onSend() {
    setTriedField(true);
    if (!canSend) return;
    setBusy('send');
    setFailure(null);
    const to = typing;
    const outcome = await guarded(() =>
      to === 'phone' && phone && typedPhone ? phone.sendCode(typedPhone) : client.sendCode(trimmed),
    );
    setBusy(null);
    setChannel(to);
    if (outcome.ok) {
      analytics.capture('sign_in_code_sent', { method: to === 'phone' ? 'phone' : 'email_code' });
      setCode('');
      setRefused(null);
      setCooldown(RESEND_COOLDOWN_S);
      setStep('code');
    } else {
      setFailure(outcome.failure);
      focusStep();
    }
  }

  async function onVerify() {
    if (!canVerify) return;
    setBusy('verify');
    setFailure(null);
    const outcome = await guarded(() =>
      channel === 'phone' && phone ? phone.verifyCode(code) : client.verifyCode(code),
    );
    if (outcome.ok) {
      analytics.capture('sign_in_completed', { method });
      return; // stays busy: `AuthGate` is about to replace this screen
    }
    setBusy(null);
    setFailure(outcome.failure);
    setRefused(code);
    // The clock's job is to stop someone asking twice for a code that's on its way; a refused code
    // is the moment they need another (8.3 draws it live).
    setCooldown(0);
    focusStep();
  }

  async function onResend() {
    if (!canResend) return;
    setBusy('resend');
    setFailure(null);
    const outcome = await guarded(() =>
      channel === 'phone' && phone ? phone.resendCode() : client.resendCode(),
    );
    setBusy(null);
    if (outcome.ok) {
      analytics.capture('sign_in_code_sent', { method });
      setCode('');
      setRefused(null);
      setCooldown(RESEND_COOLDOWN_S);
    } else {
      setFailure(outcome.failure);
    }
    focusStep();
  }

  async function onSocial(provider: SocialProviderId) {
    const social = methods.social;
    if (!social || busy !== null || methodBusy !== null) return;
    setMethodBusy(provider);
    setFailure(null);
    const outcome = await guarded(() => social(provider));
    // On its way to the provider: the button keeps spinning until the page goes.
    if (outcome.ok) return;
    setMethodBusy(null);
    setFailure(outcome.failure);
    restart();
    focusStep();
  }

  /** A fresh attempt for the next press. Never left to throw: one that fails leaves the next press to say so. */
  function restart() {
    void (async () => methods.restart?.())().catch(() => undefined);
  }

  async function onPasskey() {
    const passkey = methods.passkey;
    if (!passkey || busy !== null || methodBusy !== null) return;
    setMethodBusy('passkey');
    setFailure(null);
    const outcome = await guarded(passkey);
    if (outcome?.ok) {
      analytics.capture('sign_in_completed', { method: 'passkey' });
      return; // stays busy: `AuthGate` is about to replace this screen
    }
    setMethodBusy(null);
    if (outcome) setFailure(outcome.failure);
    // A passkey try leaves an attempt behind, with no provider to go to, whatever its end.
    restart();
    focusStep();
  }

  function onDifferentEmail() {
    setStep('email');
    setCode('');
    setRefused(null);
    setFailure(null);
    setCooldown(0);
    client.reset().catch(() => undefined);
  }

  const formLine = place === 'form' && failure && <FormLine>{words(failure)}</FormLine>;

  if (step === 'email') {
    return (
      <SystemCard
        foot={
          <>
            <span>{copy.other}</span>
            {otherLink}
          </>
        }
      >
        <SystemCardHead kicker={copy.kicker} step="1 / 2" title={copy.title}>
          {phone && copy.lede_phone ? copy.lede_phone : copy.lede}
        </SystemCardHead>
        <form
          noValidate
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            void onSend();
          }}
        >
          <AuthField
            label={phone ? 'Email or phone number' : 'Email address'}
            need={
              place === 'email' && failure
                ? words(failure)
                : phoneAtSignUp
                  ? PHONE_AT_SIGN_UP
                  : notANumber
                    ? FAILURE_COPY.invalid_phone
                    : null
            }
          >
            <Input
              ref={emailRef}
              // One field for either: `username` is the autofill hint for a sign-in identifier, and
              // a text field takes a number's brackets and spaces as typed.
              type={phone ? 'text' : 'email'}
              name={phone ? 'username' : 'email'}
              // The email keyboard for both: it has the @ and the dot an address needs, and reaches
              // digits exactly as the plain keyboard does (one key), where a number pad would leave
              // an address untypeable.
              inputMode="email"
              autoComplete={phone ? 'username' : 'email'}
              autoCapitalize="none"
              spellCheck={false}
              placeholder={copy.placeholder}
              value={email}
              // Held while the code is on its way: an address changed now would be the one the code
              // screen names, while the code went to the one sent. Held too while another way in
              // is under way.
              disabled={busy === 'send' || methodBusy !== null}
              onValueChange={(next) => {
                setEmail(next);
                setFailure(null);
              }}
              onBlur={() => {
                if (email.trim() !== '') setTriedField(true);
              }}
              // Enter with the button off submits nothing, so it counts as trying here.
              onKeyDown={(e) => {
                if (e.key === 'Enter') setTriedField(true);
              }}
              className={NEED_INPUT}
            />
          </AuthField>
          {formLine}
          {/* Clerk mounts its bot check here; a custom flow must offer the element (sign-up only). */}
          {mode === 'sign-up' && <div id="clerk-captcha" className="empty:hidden" />}
          <Button
            type="submit"
            variant="primary"
            disabled={!sendable || busy === 'send' || methodBusy !== null}
            loading={busy === 'send'}
            className="h-[2.625rem] w-full"
          >
            <MarkedWords lastUsed={codeLastUsed}>
              {offered === 'phone' ? 'Text me a code' : 'Email me a code'}
            </MarkedWords>
          </Button>
        </form>
        <OtherMethods
          mode={mode}
          {...(methods.social ? { social: (p: SocialProviderId) => void onSocial(p) } : {})}
          {...(methods.passkey ? { passkey: () => void onPasskey() } : {})}
          busy={methodBusy}
          disabled={busy === 'send'}
          lastUsed={lastUsed}
        />
      </SystemCard>
    );
  }

  // The code step is true whether or not a code went out (D475): with Clerk's Strict protection on,
  // an address or number with no account (or, signing up, one that has an account) reaches this step
  // too, and nothing is sent. So it says *if*, and the foot is the way out for a typo.
  const texted = channel === 'phone' ? typedPhone : null;
  return (
    <SystemCard
      foot={
        <>
          <span>{texted ? NOTHING_TEXTED : copy.nothing}</span>
          {texted ? <span /> : otherLink}
        </>
      }
    >
      {texted ? (
        <SystemCardHead kicker={copy.kicker} step="2 / 2" title="Check your texts">
          If the number ending in <b className="font-medium text-fg1">{phoneTail(texted)}</b> is on
          a Gli account, we’ve texted it a code. It works for 10 minutes.
        </SystemCardHead>
      ) : (
        <SystemCardHead kicker={copy.kicker} step="2 / 2" title="Check your email">
          If <b className="font-medium text-fg1">{trimmed}</b> {copy.sentIf}, a code is on its way.
          It works for 10 minutes.
        </SystemCardHead>
      )}
      <form
        noValidate
        className="contents"
        onSubmit={(e) => {
          e.preventDefault();
          void onVerify();
        }}
      >
        <AuthField label="Code" need={place === 'code' && failure ? words(failure) : null}>
          <CodeInput
            rootRef={codeRef}
            value={code}
            disabled={busy === 'verify'}
            onValueChange={(next) => {
              setCode(next);
              if (next !== refused) setFailure(null);
            }}
          />
        </AuthField>
        {formLine}
        <Button
          type="submit"
          variant="primary"
          disabled={code.length !== CODE_LENGTH || code === refused}
          loading={busy === 'verify'}
          className="h-[2.625rem] w-full"
        >
          {copy.verify}
        </Button>
      </form>
      <div className="flex gap-2">
        <Button
          size="sm"
          className="flex-1"
          disabled={busy === 'verify'}
          onClick={onDifferentEmail}
        >
          {channel === 'phone' ? 'Use a different number' : 'Use a different email'}
        </Button>
        <Button
          size="sm"
          className="flex-1"
          disabled={cooldown > 0 || busy === 'verify'}
          loading={busy === 'resend'}
          onClick={() => void onResend()}
        >
          {cooldown > 0 ? `Send a new code · ${formatCooldown(cooldown)}` : 'Send a new code'}
        </Button>
      </div>
    </SystemCard>
  );
}
