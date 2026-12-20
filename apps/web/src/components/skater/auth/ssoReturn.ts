import { type AuthFailure, classifyClerkError, clerkCodes } from './authFlow';
import { type AuthCard, cardPath } from './ssoPaths';

/**
 * What the way back from a social sign-in knows, read off Clerk's two attempts once
 * `<HandleSSOCallback />` has given up on finishing: their statuses, every error code they hold,
 * and whether the provider's own verification failed on either. Codes only, never Clerk's text, so
 * nothing about the person can reach the screen from here.
 */
export interface SsoReturnState {
  signInStatus: string | null;
  signUpStatus: string | null;
  /** Every code on either attempt: the last request's errors and the provider verification's own. */
  codes: readonly string[];
  /** The provider's verification failed on either attempt: the person backed out, or it said no. */
  verificationFailed: boolean;
  /**
   * Clerk's bot check is still wanted on either attempt (`protectCheck`): a sign-up with
   * `protect_check` missing, or a sign-in at `needs_protect_check`. A challenge this page couldn't
   * show, so it is the person check's word, never `incomplete`.
   */
  protectCheckLeft?: boolean;
}

/** The sign-in statuses that need a step this site doesn't have (a second factor, a new password). */
const SIGN_IN_STEPS: ReadonlySet<string> = new Set([
  'needs_second_factor',
  'needs_new_password',
  'needs_client_trust',
]);

/**
 * The words for a trip to a provider that didn't end signed in. The order matters: a closed sign-up
 * and a failed challenge are said as themselves wherever they turn up; a failed verification at the
 * provider is the one plain line, read before any status (a sign-up that backed out at the provider
 * also reads `missing_requirements`, and isn't missing anything we could ask for); Clerk's bot check
 * still wanted is the person check's word (`captcha`); a sign-up that wants a field the provider
 * didn't give, or a sign-in that wants a step we don't build, is
 * `incomplete`; anything else is the plain line too.
 */
export function ssoFailure(state: SsoReturnState): AuthFailure {
  const known = state.codes.map((code) => classifyClerkError({ code }));
  for (const word of ['sign_ups_closed', 'captcha', 'rate_limited'] as const) {
    if (known.includes(word)) return word;
  }
  if (state.verificationFailed) return 'sso_failed';
  if (state.protectCheckLeft === true) return 'captcha';
  if (state.signUpStatus === 'missing_requirements') return 'incomplete';
  if (state.signInStatus !== null && SIGN_IN_STEPS.has(state.signInStatus)) return 'incomplete';
  return 'sso_failed';
}

/**
 * Where the person lands: back on the card the trip started from, with its word — except
 * `incomplete`, which is said once, on the sign-in card: the sign-up card can't supply a missing
 * field either, and it would say the same line twice over the two cards.
 */
export function ssoLanding(from: AuthCard, failure: AuthFailure): '/sign-in' | '/sign-up' {
  return failure === 'incomplete' ? '/sign-in' : cardPath(from);
}

/** The shape of a Clerk resource this reads: a status, and the provider verification's error. */
interface AttemptLike {
  status: string | null;
  verificationError: unknown;
  errors: unknown;
}

/** Every code on one attempt. */
export function attemptCodes(attempt: AttemptLike): string[] {
  return [...clerkCodes(attempt.errors), ...clerkCodes(attempt.verificationError)];
}

/** One attempt's provider verification, as the dead-end check reads it. */
export interface VerificationLike {
  status: string | null | undefined;
  error: unknown;
}

const goingOn = (v: VerificationLike) => v.status === 'transferable' || v.status === 'verified';

/**
 * Whether a provider verification failed: it holds an error and can't go on. A transfer holds one
 * too (`external_account_not_found`, on every new account, since both cards start as a sign-in)
 * with the status `transferable`, and is the way on, not a failure. The one rule both the dead-end
 * check and the word read.
 */
export function verificationFailed(v: VerificationLike): boolean {
  return !goingOn(v) && clerkCodes(v.error).length > 0;
}

/**
 * Whether Clerk's callback has nothing it will do: a provider verification failed (the person
 * backed out, or the provider refused) on the sign-in or the sign-up, and neither attempt can go on.
 * `<HandleSSOCallback />` has no branch for a failed sign-in verification, and (before
 * `@clerk/react` 6.19.5, and in any clerk-js that answers otherwise) none for a sign-up's, and
 * would leave the screen loading for good, so the page answers it itself.
 */
export function ssoDeadEnd(input: {
  signInStatus: string | null;
  signUpStatus: string | null;
  signInVerification: VerificationLike;
  signUpVerification: VerificationLike;
  signInTransferable: boolean;
  signUpTransferable: boolean;
  pendingChallenge: boolean;
  existingSession: boolean;
}): boolean {
  if (input.pendingChallenge || input.existingSession) return false;
  if (input.signInTransferable || input.signUpTransferable) return false;
  if (input.signInStatus === 'complete' || input.signUpStatus === 'complete') return false;
  if (goingOn(input.signInVerification) || goingOn(input.signUpVerification)) return false;
  return (
    verificationFailed(input.signInVerification) || verificationFailed(input.signUpVerification)
  );
}
