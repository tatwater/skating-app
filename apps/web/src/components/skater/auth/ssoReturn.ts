import { type AuthFailure, classifyClerkError, clerkCodes } from './authFlow';

/**
 * What the way back from a social sign-in knows, read off Clerk's two attempts once `<HandleSSOCallback />`
 * has given up on finishing: their statuses, and every error code they hold. Codes only, never
 * Clerk's text, so nothing about the person can reach the screen from here.
 */
export interface SsoReturnState {
  /** The side Clerk's callback sent the person to: the sign-in it couldn't finish, or the sign-up. */
  side: 'signIn' | 'signUp';
  signInStatus: string | null;
  signUpStatus: string | null;
  /** Every code on either attempt: the last request's errors and the provider verification's own. */
  codes: readonly string[];
}

/** The sign-in statuses that need a step this site doesn't have (a second factor, a new password). */
const SIGN_IN_STEPS: ReadonlySet<string> = new Set([
  'needs_second_factor',
  'needs_new_password',
  'needs_client_trust',
]);

/**
 * The words for a trip to a provider that didn't end signed in. The order matters: a closed sign-up
 * and a failed challenge are said as themselves wherever they turn up; a sign-up that wants a field
 * the provider didn't give, or a sign-in that wants a step we don't build, is `incomplete`; anything else
 * (backing out at the provider, the provider refusing, an account Clerk won't link) is the one plain line.
 */
export function ssoFailure(state: SsoReturnState): AuthFailure {
  const known = state.codes.map((code) => classifyClerkError({ code }));
  for (const word of ['sign_ups_closed', 'captcha', 'rate_limited'] as const) {
    if (known.includes(word)) return word;
  }
  if (state.side === 'signUp' && state.signUpStatus === 'missing_requirements') return 'incomplete';
  if (state.signInStatus !== null && SIGN_IN_STEPS.has(state.signInStatus)) return 'incomplete';
  return 'sso_failed';
}

/**
 * Where the person lands: a sign-up that can't happen yet, or a trip that began on the sign-in
 * card, is back on the sign-in card; a sign-up that stopped part way is back on the sign-up card.
 */
export function ssoLanding(
  side: SsoReturnState['side'],
  failure: AuthFailure,
): '/sign-in' | '/sign-up' {
  return side === 'signUp' && failure !== 'sign_ups_closed' ? '/sign-up' : '/sign-in';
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

/**
 * Whether Clerk's callback has nothing it will do: the provider verification failed (the person
 * backed out, or the provider refused) and neither attempt can go on. `<HandleSSOCallback />` has no
 * branch for this and would leave the screen loading for good, so the page answers it itself.
 */
export function ssoDeadEnd(input: {
  signInStatus: string | null;
  verificationStatus: string | null;
  verificationError: unknown;
  signInTransferable: boolean;
  signUpTransferable: boolean;
  signUpStatus: string | null;
  pendingChallenge: boolean;
  existingSession: boolean;
}): boolean {
  if (input.pendingChallenge || input.existingSession) return false;
  if (input.signInTransferable || input.signUpTransferable) return false;
  if (input.signInStatus === 'complete' || input.signUpStatus === 'complete') return false;
  if (input.verificationStatus === 'transferable' || input.verificationStatus === 'verified') {
    return false;
  }
  return clerkCodes(input.verificationError).length > 0;
}
