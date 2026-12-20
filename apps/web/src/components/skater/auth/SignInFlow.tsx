import { useSignIn } from '@clerk/tanstack-react-start';
import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CellLoader } from '../../kit/meter';
import {
  type AuthFailure,
  type AuthOutcome,
  classifyClerkError,
  classifyPasskeyError,
  classifyPhoneError,
  endedInTransfer,
  failed,
  isPasskeyDismissed,
  OK,
  ticketFromSearch,
  withoutTicket,
} from './authFlow';
import { clearHandedFailure, peekHandedFailure } from './authHandoff';
import { type AuthCodeClient, type AuthMethods, type AuthPhoneClient, CodeFlow } from './CodeFlow';
import { finishSession } from './clerkSession';
import { useLastUsedWay } from './lastUsed';
import { usePasskeySupport } from './passkeySupport';
import {
  type ProtectCheckPath,
  reportUnshownChallenge,
  signInWantsProtectCheck,
} from './protectCheck';
import { SystemCard } from './SystemStage';
import { useSocialStart } from './socialStart';

/**
 * Sign in (8.1–8.3, 8.15), on Clerk's `useSignIn`: an emailed or texted code, Google, Apple or a
 * passkey. Never a password: the instance has password enabled but not as a first factor, so a
 * password can never complete a sign-in and nothing here offers one.
 *
 * **The headless test path keeps working.** `/sign-in?__clerk_ticket=<token>` is how Playwright gets a
 * session (`POST /v1/sign_in_tokens`, A06h's recipe). The prebuilt `<SignIn>` consumed that parameter
 * on its own, so replacing it means consuming it here. A ticket isn't a sign-in a person made, so it
 * fires no analytics.
 *
 * **Google, Apple and passkeys** sit under the email form. A social sign-in leaves the site (`signIn.sso`) and comes
 * back through `/sso-callback`; a passkey stays on the page (`signIn.passkey`, the discoverable
 * flow: the browser lists the passkeys it holds for Gli), offered only where the browser has them.
 * A failure met on the way back from a provider arrives here as a word (`authHandoff`).
 *
 * **A phone number** added in Settings is a way in too: the first field takes one, and the code
 * comes by text (`signIn.phoneCode`). Under Bulk protection a number no account has is said as such,
 * pointing to the email; under Strict (D475) the code step shows anyway and nothing is texted, so the
 * step's words hold either way.
 */
export function SignInFlow({ otherLink }: { otherLink: ReactElement }) {
  const { signIn } = useSignIn();

  // Not signed in after a step that went through: Clerk's bot check this page couldn't show (said as
  // the person check, and reported), or a step the card can't take.
  const unfinished = useCallback(
    (path: ProtectCheckPath): AuthOutcome => {
      if (!signInWantsProtectCheck(signIn)) return failed('incomplete');
      reportUnshownChallenge('sign-in', path);
      return failed('captcha');
    },
    [signIn],
  );

  // A right code: signed in, a transfer the card never asked for, or a step it can't take.
  const afterCode = useCallback(
    async (path: ProtectCheckPath): Promise<AuthOutcome> =>
      endedInTransfer(signIn.firstFactorVerification)
        ? failed('not_on_account')
        : signIn.status === 'complete'
          ? finishSession(signIn)
          : unfinished(path),
    [signIn, unfinished],
  );

  const client = useMemo<AuthCodeClient>(
    () => ({
      sendCode: async (emailAddress) => {
        const { error } = await signIn.emailCode.sendCode({ emailAddress });
        return error ? failed(classifyClerkError(error)) : OK;
      },
      resendCode: async () => {
        const { error } = await signIn.emailCode.sendCode();
        return error ? failed(classifyClerkError(error)) : OK;
      },
      verifyCode: async (code) => {
        const { error } = await signIn.emailCode.verifyCode({ code });
        return error ? failed(classifyClerkError(error)) : afterCode('email');
      },
      reset: () => signIn.reset(),
    }),
    [signIn, afterCode],
  );

  const phone = useMemo<AuthPhoneClient>(
    () => ({
      sendCode: async (phoneNumber) => {
        const { error } = await signIn.phoneCode.sendCode({ phoneNumber });
        return error ? failed(classifyPhoneError(error)) : OK;
      },
      resendCode: async () => {
        const { error } = await signIn.phoneCode.sendCode();
        return error ? failed(classifyPhoneError(error)) : OK;
      },
      verifyCode: async (code) => {
        const { error } = await signIn.phoneCode.verifyCode({ code });
        return error ? failed(classifyClerkError(error)) : afterCode('phone');
      },
    }),
    [signIn, afterCode],
  );

  // Read once. Not client-only: Clerk's SSR state answers a signed-out request `isLoaded`, so
  // `AuthGate` renders this page on the server, where there is no `window` and no ticket to read.
  // (A ticket load then hydrates over a mismatch; that is the headless test path alone.)
  const [ticket] = useState(() =>
    typeof window === 'undefined' ? null : ticketFromSearch(window.location.search),
  );

  const passkeys = usePasskeySupport();
  const lastUsed = useLastUsedWay();
  const social = useSocialStart('sign-in', ticket !== null);
  const methods = useMemo<AuthMethods>(
    () => ({
      ...social,
      ...(passkeys
        ? {
            passkey: async () => {
              const { error } = await signIn.passkey({ flow: 'discoverable' });
              if (error)
                return isPasskeyDismissed(error) ? null : failed(classifyPasskeyError(error));
              return signIn.status === 'complete' ? finishSession(signIn) : unfinished('passkey');
            },
          }
        : {}),
    }),
    [signIn, passkeys, social, unfinished],
  );

  // A word from the way back from a provider, said once and then let go.
  const [handed] = useState(() => peekHandedFailure('sign-in'));
  useEffect(clearHandedFailure, []);
  const [ticketFailure, setTicketFailure] = useState<AuthFailure | null>(null);
  const [ticketPending, setTicketPending] = useState(ticket !== null);
  // Tokens are single-use, and StrictMode runs an effect twice.
  const consumed = useRef(false);

  useEffect(() => {
    if (ticket === null || consumed.current) return;
    consumed.current = true;
    window.history.replaceState(window.history.state, '', withoutTicket(window.location));
    void (async () => {
      let outcome: AuthOutcome;
      try {
        const { error } = await signIn.ticket({ ticket });
        outcome =
          !error && signIn.status === 'complete' ? await finishSession(signIn) : failed('ticket');
      } catch {
        outcome = failed('ticket');
      }
      if (!outcome.ok) {
        setTicketFailure('ticket');
        setTicketPending(false);
      }
    })();
  }, [ticket, signIn]);

  if (ticketPending) {
    return (
      <SystemCard>
        <CellLoader label="Signing in" className="self-center" />
      </SystemCard>
    );
  }
  return (
    <CodeFlow
      mode="sign-in"
      client={client}
      phone={phone}
      methods={methods}
      otherLink={otherLink}
      initialFailure={ticketFailure ?? handed}
      lastUsed={lastUsed}
    />
  );
}
