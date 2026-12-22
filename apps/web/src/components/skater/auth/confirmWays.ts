import type {
  SessionVerificationFirstFactor,
  SessionVerificationLevel,
  SessionVerificationResource,
  SessionVerificationSecondFactor,
  UserResource,
} from '@clerk/shared/types';
import {
  type AuthFailure,
  type AuthOutcome,
  classifyClerkError,
  FAILURE_COPY,
  failed,
  isPasskeyDismissed,
  OK,
} from './authFlow';
import { phoneTail } from './phoneNumber';

/**
 * **Confirming it's you** (D490): what the dialog knows about Clerk's reverification, reduced to
 * what its screens need, as the sign-in card reduces `useSignIn` (`AuthCodeClient`). Clerk asks a
 * signed-in person to confirm it's them before a change it guards (adding or removing a passkey, an
 * address, a number or a connected account, signing other devices out); the dialog asks in our
 * words, and `Verifier` is the one place that talks to Clerk's session for it.
 *
 * Clerk's session methods (clerk-js 6.44, `@clerk/shared` 4.54): `startVerification({ level })`
 * says what the check needs, `prepareFirstFactorVerification` sends a code,
 * `attemptFirstFactorVerification` checks it, the second-factor pair the same when a check needs a
 * second step, and `verifyWithPasskey({ level })` does the browser's passkey sheet and the check in
 * one. Each answers with the check's state, or throws Clerk's error, whose machine `code` alone is
 * read (`classifyClerkError`), never its words.
 */

/** Which step of Clerk's check: the first factor, or a second after it. */
export type ConfirmStage = 'first' | 'second';

/**
 * One way to confirm, as the dialog offers it. A code way names where the code goes, already in the
 * form the screen shows: the whole address (it's the person's own, and they're signed in), or a
 * number's last four digits, as sign-in shows one.
 */
export type ConfirmWay =
  | { kind: 'email'; id: string; to: string }
  | { kind: 'phone'; id: string; tail: string }
  | { kind: 'passkey' };

export type CodeWay = Extract<ConfirmWay, { kind: 'email' | 'phone' }>;

/** What the check needs next: a step and the ways it can be done, or nothing (it's done). */
export type ConfirmNext = { stage: ConfirmStage; ways: ConfirmWay[] } | 'done';

export type ConfirmResult = { ok: true; next: ConfirmNext } | { ok: false; failure: AuthFailure };

/** The calls the dialog makes of Clerk. Every answer is a word, never Clerk's text. */
export interface Verifier {
  /** Starts the check at Clerk's level and says what it needs. */
  start: (level: SessionVerificationLevel) => Promise<ConfirmResult>;
  /** Sends a code by this way. */
  send: (stage: ConfirmStage, way: CodeWay) => Promise<AuthOutcome>;
  /** Checks a code sent by this way. */
  attempt: (stage: ConfirmStage, way: CodeWay, code: string) => Promise<ConfirmResult>;
  /** The browser's passkey sheet, then the check. `null` when the person closed the sheet. */
  passkey: (stage: ConfirmStage) => Promise<ConfirmResult | null>;
  /**
   * Makes the checked session the active one again, as Clerk's own dialog does once a check is
   * complete, so the session's next token carries it. Best effort: the check itself is Clerk's
   * server's, and the action is tried again either way.
   */
  finish: () => Promise<void>;
}

/** Whether a factor is the account's sign-in address: Clerk marks it, or the user names it. */
function isPrimaryEmail(
  factor: { emailAddressId: string; primary?: boolean },
  user: UserResource | null | undefined,
): boolean {
  return factor.primary === true || factor.emailAddressId === user?.primaryEmailAddressId;
}

/** The last four digits of a number: the user's own copy, or what Clerk's masked one ends in. */
function tailOf(phoneNumberId: string, safe: string, user: UserResource | null | undefined) {
  const held = user?.phoneNumbers.find((p) => p.id === phoneNumberId)?.phoneNumber;
  return phoneTail(held ?? safe.replace(/\D/g, ''));
}

/**
 * **The ways Clerk offers that the dialog can do**, in the order it offers them: the emailed code,
 * then each number's texted code, then a passkey.
 *
 * - **Only the sign-in address's code.** Clerk can offer every verified address on the account, but
 *   our code email for any other address reads as a new address being added (`codePurpose`), which
 *   would be wrong here; the sign-in address's reads as a sign-in code, which the dialog says it is.
 * - **Never a password, a reset code or a company sign-in.** Gli has no passwords (D475), so no one
 *   can have one to type, and the instance has no company sign-in.
 * - **A second step's texted code and passkey**; never an authenticator app or a backup code, which
 *   the instance doesn't turn on, so no account can have one.
 */
export function waysOf(
  stage: ConfirmStage,
  factors: readonly (SessionVerificationFirstFactor | SessionVerificationSecondFactor)[] | null,
  user: UserResource | null | undefined,
): ConfirmWay[] {
  const emails: ConfirmWay[] = [];
  const phones: ConfirmWay[] = [];
  let passkey = false;
  for (const factor of factors ?? []) {
    if (factor.strategy === 'email_code' && stage === 'first' && 'emailAddressId' in factor) {
      if (!isPrimaryEmail(factor, user)) continue;
      const held = user?.emailAddresses.find((e) => e.id === factor.emailAddressId)?.emailAddress;
      emails.push({ kind: 'email', id: factor.emailAddressId, to: held ?? factor.safeIdentifier });
    } else if (factor.strategy === 'phone_code' && 'phoneNumberId' in factor) {
      if (phones.some((p) => p.kind === 'phone' && p.id === factor.phoneNumberId)) continue;
      phones.push({
        kind: 'phone',
        id: factor.phoneNumberId,
        tail: tailOf(factor.phoneNumberId, factor.safeIdentifier, user),
      });
    } else if (factor.strategy === 'passkey') {
      passkey = true;
    }
  }
  return [...emails.slice(0, 1), ...phones, ...(passkey ? [{ kind: 'passkey' as const }] : [])];
}

/** What a check's state asks for next. */
export function nextOf(
  verification: SessionVerificationResource,
  user: UserResource | null | undefined,
): ConfirmNext {
  switch (verification.status) {
    case 'complete':
      return 'done';
    case 'needs_second_factor':
      return { stage: 'second', ways: waysOf('second', verification.supportedSecondFactors, user) };
    default:
      return { stage: 'first', ways: waysOf('first', verification.supportedFirstFactors, user) };
  }
}

/** The slice of Clerk the verifier reads: its session, its user, and `setActive`. */
export interface ClerkForVerifier {
  session:
    | {
        id: string;
        startVerification: (params: {
          level: SessionVerificationLevel;
        }) => Promise<SessionVerificationResource>;
        prepareFirstFactorVerification: (
          params:
            | { strategy: 'email_code'; emailAddressId: string }
            | { strategy: 'phone_code'; phoneNumberId: string },
        ) => Promise<SessionVerificationResource>;
        attemptFirstFactorVerification: (params: {
          strategy: 'email_code' | 'phone_code';
          code: string;
        }) => Promise<SessionVerificationResource>;
        prepareSecondFactorVerification: (params: {
          strategy: 'phone_code';
          phoneNumberId: string;
        }) => Promise<SessionVerificationResource>;
        attemptSecondFactorVerification: (params: {
          strategy: 'phone_code';
          code: string;
        }) => Promise<SessionVerificationResource>;
        verifyWithPasskey: (params: {
          level: 'first_factor' | 'second_factor';
        }) => Promise<SessionVerificationResource>;
      }
    | null
    | undefined;
  user: UserResource | null | undefined;
  setActive: (params: { session: string }) => Promise<void>;
}

/**
 * The verifier, bound to Clerk. Read at each call, not at the bind: Clerk swaps its session and
 * user objects as they change.
 */
export function clerkVerifier(clerk: ClerkForVerifier): Verifier {
  const answer = async (
    call: () => Promise<SessionVerificationResource>,
  ): Promise<ConfirmResult> => {
    try {
      return { ok: true, next: nextOf(await call(), clerk.user) };
    } catch (error) {
      return { ok: false, failure: classifyClerkError(error) };
    }
  };
  const session = () => {
    if (!clerk.session) throw new Error('signed out');
    return clerk.session;
  };
  return {
    start: (level) => answer(() => session().startVerification({ level })),
    send: async (stage, way) => {
      try {
        const s = session();
        if (stage === 'second') {
          // A second step's code is only ever texted: an email isn't a second factor.
          await s.prepareSecondFactorVerification({
            strategy: 'phone_code',
            phoneNumberId: way.id,
          });
        } else if (way.kind === 'email') {
          await s.prepareFirstFactorVerification({
            strategy: 'email_code',
            emailAddressId: way.id,
          });
        } else {
          await s.prepareFirstFactorVerification({ strategy: 'phone_code', phoneNumberId: way.id });
        }
        return OK;
      } catch (error) {
        return failed(classifyClerkError(error));
      }
    },
    attempt: (stage, way, code) =>
      answer(() =>
        stage === 'second'
          ? session().attemptSecondFactorVerification({ strategy: 'phone_code', code })
          : session().attemptFirstFactorVerification({
              strategy: way.kind === 'email' ? 'email_code' : 'phone_code',
              code,
            }),
      ),
    passkey: async (stage) => {
      try {
        const level = stage === 'second' ? 'second_factor' : 'first_factor';
        return { ok: true, next: nextOf(await session().verifyWithPasskey({ level }), clerk.user) };
      } catch (error) {
        return isPasskeyDismissed(error) ? null : { ok: false, failure: passkeyFailure(error) };
      }
    },
    finish: async () => {
      const id = clerk.session?.id;
      if (id === undefined) return;
      await clerk.setActive({ session: id }).catch(() => undefined);
    },
  };
}

/** A passkey's refusal: the waits keep their own line, anything else is the passkey not going. */
function passkeyFailure(error: unknown): AuthFailure {
  const failure = classifyClerkError(error);
  return failure === 'rate_limited' ? failure : 'passkey_failed';
}

/** The failures said under the code field, in sign-in's words. Every other is a toast (D268). */
export const CODE_FIELD_FAILURES: ReadonlySet<AuthFailure> = new Set([
  'wrong_code',
  'expired_code',
  'too_many_tries',
]);

/**
 * **The dialog's words** (D490): relaxed, in sign-in's voice. Constants and the destination alone,
 * so nothing Clerk returns can reach the screen.
 */
export const CONFIRM_COPY = {
  title: 'Confirm it’s you',
  why: 'Some changes in Settings need a quick check that it’s really you.',
  secondStep: 'One more step.',
  /** The emailed code: the email arrives as a sign-in code (ours, `verification_code`), so it says so. */
  email: {
    sending: (to: string) => ['Sending a code to', to, '…'] as const,
    sent: (to: string) =>
      [
        'We’ve emailed a code to',
        to,
        '. It comes as your Gli sign-in code and works for 10 minutes.',
      ] as const,
    unsent: (to: string) => ['We’ll send a code to', to, '.'] as const,
  },
  phone: {
    sending: (tail: string) => ['Texting a code to the number ending in', tail, '…'] as const,
    sent: (tail: string) =>
      ['We’ve texted a code to the number ending in', tail, '. It works for 10 minutes.'] as const,
    unsent: (tail: string) => ['We’ll text a code to the number ending in', tail, '.'] as const,
  },
  /** A passkey leads whenever the account has one and this browser can use it, as Clerk's own does. */
  passkey:
    'Confirm with your passkey. Your device may ask for your fingerprint, face or screen lock.',
  /** The browser's passkey sheet closed before it finished: said under the line, not as a toast. */
  passkeyStopped: (others: boolean) =>
    others
      ? 'The passkey check didn’t finish. Try your passkey again, or get a code instead.'
      : 'The passkey check didn’t finish. Try your passkey again.',
  none: 'There’s no way to confirm it’s you in this browser. Try another browser, or write to support@skate.report and we’ll help.',
  confirm: 'Confirm',
  cancel: 'Cancel',
  close: 'Close',
  usePasskeyLead: 'Use your passkey',
  /** Another code by the way in use, naming it, since the other way is offered under it. */
  emailAgain: 'Email a new code',
  textAgain: 'Text a new code',
  /**
   * The other ways, each worded as a change of way: with a code in hand, *Text me a code* read as what
   * to press next (the founder, 2026-12-22).
   */
  usePasskey: 'Use a passkey instead',
  emailInstead: 'Email me a code instead',
  textInstead: 'Text me a code instead',
  /** With more than one number on the account, each button names its own. */
  textTo: (tail: string) => `Text ···${tail} instead`,
} as const;

/** Why the dialog couldn't go on, as a toast: a send, a check, the start, a passkey. */
export function confirmFailureWords(
  failure: AuthFailure,
  what: 'send' | 'attempt' | 'start' | 'passkey' | 'passkey-only',
): string {
  if (failure === 'rate_limited' || failure === 'unreachable') return FAILURE_COPY[failure];
  switch (what) {
    case 'send':
      return 'We couldn’t send a code just now. Try again in a moment.';
    case 'attempt':
      return 'We couldn’t check that code just now. Try again in a moment.';
    case 'start':
      return 'We couldn’t start the check that it’s you. Try again in a moment.';
    case 'passkey':
      return 'That passkey didn’t go through. Try again, or use a code instead.';
    case 'passkey-only':
      return 'That passkey didn’t go through. Try again.';
  }
}
