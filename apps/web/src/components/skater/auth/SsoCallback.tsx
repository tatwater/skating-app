import { HandleSSOCallback, useClerk, useSignIn, useSignUp } from '@clerk/tanstack-react-start';
import { useEffect, useRef, useState } from 'react';
import { useAnalytics } from '../../../lib/analytics';
import { Button } from '../../kit/button';
import { CellLoader } from '../../kit/meter';
import { type AuthFailure, clerkCodes } from './authFlow';
import { handOffFailure } from './authHandoff';
import {
  reportUnshownChallenge,
  signInWantsProtectCheck,
  signUpWantsProtectCheck,
} from './protectCheck';
import { SystemCard } from './SystemStage';
import { SOCIAL_PROVIDERS, type SocialProviderId } from './socialProviders';
import { type AuthCard, cardPath } from './ssoPaths';
import { attemptCodes, ssoDeadEnd, ssoFailure, ssoLanding, verificationFailed } from './ssoReturn';

/** How long the page waits on Clerk before it offers a way back. A challenge can take longer. */
export const SSO_SLOW_MS = 12_000;

/** Where this page can send someone, by the router (no reload: the handed word must survive). */
export type SsoNavigate = (to: '/sign-in' | '/sign-up') => void;

/** The provider a Clerk strategy names (`oauth_google` → `google`), if it's one the cards offer. */
export function providerOfStrategy(strategy: unknown): SocialProviderId | null {
  return SOCIAL_PROVIDERS.find((provider) => provider.strategy === strategy)?.id ?? null;
}

/**
 * **The way back from a social sign-in** (Google, Apple) (`/sso-callback`). Clerk's `<HandleSSOCallback />` does the work: it
 * runs Clerk's sign-up challenge if one is pending (Clerk draws it in a dialog over the page),
 * finishes a sign-in, turns a first-time provider account into a sign-up, signs an existing
 * account in when the trip began on the sign-up card, and makes the session active. This page only
 * draws the wait and answers the two ways it gives up:
 *
 * - **Back to a card, with a word.** When Clerk sends the person to sign in or sign up, the page
 *   reads both attempts' codes once they've settled, picks a word (`ssoFailure`) and hands it to
 *   the card the trip started from (`from`; `authHandoff`), so the card says "isn't taking new
 *   accounts yet" or "didn't finish" on its usual line, in its usual words. `incomplete` is said on
 *   the sign-in card alone. Clerk's own error text never reaches the screen.
 * - **No answer at all.** Backing out at the provider leaves a failed verification Clerk's component
 *   may have no branch for, and an address typed by hand has no attempt; the page sends both back
 *   itself, and after {@link SSO_SLOW_MS} offers the link anyway.
 *
 * On success it counts the sign-in (`sign_in_completed`, by provider) and otherwise does nothing:
 * as with the code (`finishSession`), the session turning active is what moves `AuthGate`, which
 * sends a skater home and a new account to the way in. A sign-in Clerk finishes on its own goes
 * straight home and never passes here, so it isn't counted. A session that still has a task can't
 * be finished here, so it goes back to sign in as `incomplete`.
 */
export function SsoCallback({ navigate, from }: { navigate: SsoNavigate; from: AuthCard }) {
  const clerk = useClerk();
  const analytics = useAnalytics();
  const { signIn, errors: signInErrors } = useSignIn();
  const { signUp, errors: signUpErrors } = useSignUp();
  const [gaveUp, setGaveUp] = useState<'signIn' | 'signUp' | null>(null);
  const [slow, setSlow] = useState(false);
  // Set once, so a second answer (Clerk's and the dead-end check's) can't send the person twice.
  const leaving = useRef(false);
  const [left, setLeft] = useState(false);

  const leave = (failure: AuthFailure | null, to: '/sign-in' | '/sign-up') => {
    if (leaving.current) return;
    leaving.current = true;
    setLeft(true);
    if (failure !== null) handOffFailure(failure, to === '/sign-up' ? 'sign-up' : 'sign-in');
    navigate(to);
  };

  // Clerk's bot check still wanted on either attempt: a challenge this page couldn't show, said as
  // the person check and reported once, as the person leaves.
  const protectCheckLeft = () => signUpWantsProtectCheck(signUp) || signInWantsProtectCheck(signIn);
  const leaveWith = (failure: AuthFailure, unshown: boolean) => {
    if (unshown && failure === 'captcha' && !leaving.current) reportUnshownChallenge(from, 'sso');
    leave(failure, ssoLanding(from, failure));
  };

  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SSO_SLOW_MS);
    return () => window.clearTimeout(timer);
  }, []);

  // Clerk gave up on finishing: read why, from the render after, once its last request has landed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: decided once, when Clerk gives up
  useEffect(() => {
    if (gaveUp === null) return;
    const unshown = protectCheckLeft();
    const failure = ssoFailure({
      signInStatus: signIn.status,
      signUpStatus: signUp.status,
      codes: [
        ...attemptCodes({
          status: signIn.status,
          errors: signInErrors.raw,
          verificationError: signIn.firstFactorVerification.error,
        }),
        ...attemptCodes({
          status: signUp.status,
          errors: signUpErrors.raw,
          verificationError: signUp.verifications.externalAccount.error,
        }),
      ],
      verificationFailed:
        verificationFailed(signIn.firstFactorVerification) ||
        verificationFailed(signUp.verifications.externalAccount),
      protectCheckLeft: unshown,
    });
    leaveWith(failure, unshown);
  }, [gaveUp]);

  // What Clerk's component leaves hanging: no attempt to finish, or a provider verification that
  // failed (backing out there). Asked once Clerk has loaded the attempts.
  // biome-ignore lint/correctness/useExhaustiveDependencies: decided once, when Clerk has loaded
  useEffect(() => {
    if (!clerk.loaded) return;
    if (!signIn.id && !signUp.id) {
      leave(null, cardPath(from));
      return;
    }
    const signInVerification = {
      status: signIn.firstFactorVerification.status,
      error: signIn.firstFactorVerification.error,
    };
    const signUpVerification = {
      status: signUp.verifications.externalAccount.status,
      error: signUp.verifications.externalAccount.error,
    };
    const dead = ssoDeadEnd({
      signInStatus: signIn.status,
      signUpStatus: signUp.status,
      signInVerification,
      signUpVerification,
      signInTransferable: signIn.isTransferable,
      signUpTransferable: signUp.isTransferable,
      pendingChallenge: signIn.protectCheck !== null || signUp.protectCheck !== null,
      existingSession: signIn.existingSession !== undefined || signUp.existingSession !== undefined,
    });
    if (dead) {
      const unshown = protectCheckLeft();
      const failure = ssoFailure({
        signInStatus: signIn.status,
        signUpStatus: signUp.status,
        codes: [...clerkCodes(signInVerification.error), ...clerkCodes(signUpVerification.error)],
        verificationFailed: true,
        protectCheckLeft: unshown,
      });
      leaveWith(failure, unshown);
    }
  }, [clerk.loaded]);

  return (
    <SystemCard>
      <CellLoader label="Signing in" className="self-center" />
      {slow && !left && (
        <p className="m-0 text-center text-[0.8125rem] text-fg2 leading-[1.45]">
          This is taking longer than it should.{' '}
          <Button variant="link" size="xs" onClick={() => leave('sso_failed', cardPath(from))}>
            {from === 'sign-up' ? 'Back to sign up' : 'Back to sign in'}
          </Button>
        </p>
      )}
      <HandleSSOCallback
        navigateToApp={({ session, decorateUrl }) => {
          if (session?.currentTask) {
            leave('incomplete', '/sign-in');
            return;
          }
          const method = providerOfStrategy(
            signIn.firstFactorVerification.strategy ??
              signUp.verifications.externalAccount.strategy,
          );
          if (method) analytics.capture('sign_in_completed', { method });
          // Safari's cookie refresh is a full page load, so it can't race `AuthGate`; any other
          // move is the session turning active.
          const url = decorateUrl('/');
          if (url.startsWith('http')) window.location.href = url;
        }}
        navigateToSignIn={() => setGaveUp('signIn')}
        navigateToSignUp={() => setGaveUp('signUp')}
      />
    </SystemCard>
  );
}
