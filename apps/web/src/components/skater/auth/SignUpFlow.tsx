import { useSignUp } from '@clerk/tanstack-react-start';
import { type ReactElement, useEffect, useMemo, useState } from 'react';
import { classifyClerkError, classifySsoError, failed, OK } from './authFlow';
import { clearHandedFailure, peekHandedFailure } from './authHandoff';
import { type AuthCodeClient, type AuthMethods, CodeFlow } from './CodeFlow';
import { finishSession } from './clerkSession';
import { strategyOf } from './socialProviders';
import { SSO_CALLBACK_PATH, SSO_COMPLETE_PATH } from './ssoPaths';

/**
 * Sign up (8.4), on Clerk's `useSignUp`: the same two steps as signing in. It creates the Clerk
 * account only; the profile fields and the blocking gates (18+, D41 and D294; the terms read to the
 * end, D295) come right after, on the way in, where *Record acceptance* sends them to the enforced
 * `consent.acceptTerms` (D298).
 *
 * **It can only finish if the Clerk instance doesn't require a password at sign-up.** With `password`
 * required, the code verifies and the attempt stops at `missing_requirements`. That reads as
 * `incomplete`, an honest dead end, rather than by inventing a password nobody asked for. The same
 * holds for any other field the instance requires (first and last name, say): the email path asks
 * for none, so a required one ends there too.
 *
 * **Sign up with Google** (or Apple) is `signUp.sso`: Clerk asks its bot check first (the `clerk-captcha`
 * element on this card), and a closed sign-up is refused here, before anyone leaves for the provider. A
 * provider account that already has a Gli account is signed in instead, on the way back.
 */
export function SignUpFlow({ otherLink }: { otherLink: ReactElement }) {
  const { signUp } = useSignUp();

  const client = useMemo<AuthCodeClient>(
    () => ({
      sendCode: async (emailAddress) => {
        const created = await signUp.create({ emailAddress });
        if (created.error) return failed(classifyClerkError(created.error));
        const { error } = await signUp.verifications.sendEmailCode();
        return error ? failed(classifyClerkError(error)) : OK;
      },
      resendCode: async () => {
        const { error } = await signUp.verifications.sendEmailCode();
        return error ? failed(classifyClerkError(error)) : OK;
      },
      verifyCode: async (code) => {
        const { error } = await signUp.verifications.verifyEmailCode({ code });
        if (error) return failed(classifyClerkError(error));
        return signUp.status === 'complete' ? finishSession(signUp) : failed('incomplete');
      },
      reset: () => signUp.reset(),
    }),
    [signUp],
  );

  const methods = useMemo<AuthMethods>(
    () => ({
      social: async (provider) => {
        await signUp.reset();
        const { error } = await signUp.sso({
          strategy: strategyOf(provider),
          redirectCallbackUrl: SSO_CALLBACK_PATH,
          redirectUrl: SSO_COMPLETE_PATH,
        });
        return error ? failed(classifySsoError(error)) : OK;
      },
    }),
    [signUp],
  );

  // A word from the way back from a provider (a sign-up that stopped part way), said once.
  const [handed] = useState(peekHandedFailure);
  useEffect(clearHandedFailure, []);

  return (
    <CodeFlow
      mode="sign-up"
      client={client}
      methods={methods}
      otherLink={otherLink}
      initialFailure={handed}
    />
  );
}
