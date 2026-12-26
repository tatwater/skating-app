import { useClerk, useSignIn } from '@clerk/tanstack-react-start';
import { useEffect, useMemo, useRef, useState } from 'react';
import { classifySsoError, failed, OK } from './authFlow';
import type { AuthMethods } from './CodeFlow';
import { strategyOf } from './socialProviders';
import { type AuthCard, SSO_COMPLETE_PATH, ssoCallbackUrl } from './ssoPaths';

/**
 * **Leaving for Google or Apple, from either card**, as a sign-in (`signIn.sso`). An existing
 * account gets in from either card; a new one is turned into a sign-up on the way back by Clerk's
 * callback (or refused there while sign-ups are closed), and the callback page brings a refused or
 * failed trip back to the card it started from (`from`). The sign-up card's own `signUp.sso` isn't
 * used: it is refused before leaving while sign-ups are Restricted, which would tell someone who
 * already has an account through Google to "sign in instead" when Clerk could simply sign them in.
 * Its one advantage, the bot check before leaving, the callback page has too: Clerk challenges a
 * suspicious sign-up there, in `<HandleSSOCallback />`.
 *
 * **A stale attempt is reset before anyone presses a button.** Clerk's `useSignIn()` is bound to one
 * sign-in resource; `reset()` makes a new one, which arrives on the next render. `sso` on an attempt
 * that already has an id and no provider address to go to (one an emailed code or a passkey try
 * started, or one left from before a reload) does nothing and returns no error. So the reset runs
 * once Clerk has loaded (before that `useSignIn()` hands out a stand-in with no id, and the card has
 * usually mounted by then), and `restart` does the same after a trip that didn't start or a passkey
 * try that didn't sign in, so the next press is fresh.
 *
 * **Leaving is read off Clerk's own attempt**, not the page's events (iOS Safari fires none until
 * the provider's page arrives): `sso` sends the browser to the attempt's
 * `firstFactorVerification.externalVerificationRedirectURL` while that verification is
 * `unverified`, so `ok` here means that address is set and the page is on its way. No address means
 * nothing is going to happen, which is `sso_failed` at once. A retry inside the same press isn't
 * made: the fresh attempt only arrives on the next render, and the next press uses it.
 *
 * **`ready` says when a press can leave**: Clerk has loaded and that first reset is done. The card
 * holds a press made sooner until then (`CodeFlow`), or it would go out on the stale attempt.
 *
 * `hold` keeps the attempt as it is: the sign-in card while it consumes a headless sign-in token.
 */
export function useSocialStart(
  from: AuthCard,
  hold = false,
): Pick<AuthMethods, 'social' | 'restart' | 'ready'> {
  const { signIn } = useSignIn();
  const { loaded } = useClerk();
  const checked = useRef(false);
  const [ready, setReady] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as Clerk's attempt arrives
  useEffect(() => {
    if (hold || !loaded || checked.current) return;
    checked.current = true;
    void (async () => {
      if (signIn.id) await signIn.reset();
    })()
      .catch(() => undefined)
      .finally(() => setReady(true));
  }, [loaded, hold]);

  return useMemo(
    () => ({
      social: async (provider) => {
        const { error } = await signIn.sso({
          strategy: strategyOf(provider),
          redirectCallbackUrl: ssoCallbackUrl(from),
          redirectUrl: SSO_COMPLETE_PATH,
        });
        if (error) return failed(classifySsoError(error));
        return isLeaving(signIn.firstFactorVerification) ? OK : failed('sso_failed');
      },
      restart: () => signIn.reset(),
      ready,
    }),
    [signIn, from, ready],
  );
}

/** Whether Clerk is sending the browser to the provider: the address it navigates to is set. */
export function isLeaving(
  verification: { status: string | null; externalVerificationRedirectURL: URL | null } | null,
): boolean {
  return (
    verification?.status === 'unverified' && verification.externalVerificationRedirectURL != null
  );
}
