import * as Sentry from '@sentry/tanstackstart-react';
import { isConfigured } from '@/lib/env';

/**
 * **Clerk wanted its bot check and this page couldn't show it** (Clerk Protect's *Challenge
 * suspicious sign-ups*). Clerk shows its challenge inside a custom flow like ours when the page
 * meets its requirements (the hooks, recent enough SDKs, its UI prefetch, a CSP that lets it in,
 * `<HandleSSOCallback />` on the way back from a provider). When the page doesn't, the attempt stops
 * short: a sign-up stays `missing_requirements` with `protect_check` among its missing fields, and a
 * sign-in sits at `needs_protect_check` (which Clerk says a sign-in never meets under this
 * protection; read anyway, since it costs nothing).
 *
 * To the person that is the same question as every other person check, so it gets the `captcha`
 * line, never *We couldn’t finish setting up your sign-in*, which would send them round a loop no
 * new code ends. And it is reported, because it means the page stopped meeting Clerk's terms.
 */

/**
 * A sign-up stopped on Clerk's check: not complete, with `protect_check` still missing. Clerk's
 * resource always carries the list; read as optional so a stand-in without one reads as nothing
 * missing rather than throwing.
 */
export function signUpWantsProtectCheck(signUp: {
  status: string | null;
  missingFields?: readonly string[];
}): boolean {
  return signUp.status !== 'complete' && (signUp.missingFields ?? []).includes('protect_check');
}

/** A sign-in stopped on Clerk's check. */
export function signInWantsProtectCheck(signIn: { status: string | null }): boolean {
  return signIn.status === 'needs_protect_check';
}

/** Which card the attempt was on, and which way in it took. */
export type ProtectCheckFlow = 'sign-in' | 'sign-up';
export type ProtectCheckPath = 'email' | 'phone' | 'passkey' | 'sso';

/**
 * One warning to Sentry per stopped attempt, tagged with the card and the way in. Nothing else: no
 * address, no user, no Clerk id (the app sets no Sentry user, and the privacy hooks every event goes
 * through still apply).
 */
export function reportUnshownChallenge(flow: ProtectCheckFlow, path: ProtectCheckPath): void {
  if (!isConfigured.sentry) return;
  Sentry.captureMessage('Clerk required its bot check and the page could not show it', {
    level: 'warning',
    tags: { flow: `auth-${flow}`, path },
  });
}
