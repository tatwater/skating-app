import { useSignIn } from '@clerk/tanstack-react-start';
import { useEffect, useMemo } from 'react';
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
 * Its one advantage, the bot check before leaving, the callback page has too (`clerk-captcha` is in
 * `<HandleSSOCallback />`).
 *
 * **A stale attempt is reset before anyone presses a button.** Clerk's `useSignIn()` is bound to one
 * sign-in resource; `reset()` makes a new one, which arrives on the next render. `sso` on an attempt
 * that already has an id and no provider address to go to (one an emailed code started, say, before
 * a reload) does nothing and returns no error, so the reset happens when the card mounts and the
 * press uses the fresh attempt. `restart` does the same after a trip that failed to start, so the
 * next press is fresh too. (`CodeFlow` never trusts "no error" as "left": see `SSO_LEAVE_MS`.)
 *
 * `hold` keeps the attempt as it is: the sign-in card while it consumes a headless sign-in token.
 */
export function useSocialStart(
  from: AuthCard,
  hold = false,
): Pick<AuthMethods, 'social' | 'restart'> {
  const { signIn } = useSignIn();

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the card mounts
  useEffect(() => {
    if (!hold && signIn.id) void (async () => signIn.reset())().catch(() => undefined);
  }, []);

  return useMemo(
    () => ({
      social: async (provider) => {
        const { error } = await signIn.sso({
          strategy: strategyOf(provider),
          redirectCallbackUrl: ssoCallbackUrl(from),
          redirectUrl: SSO_COMPLETE_PATH,
        });
        return error ? failed(classifySsoError(error)) : OK;
      },
      restart: () => signIn.reset(),
    }),
    [signIn, from],
  );
}
