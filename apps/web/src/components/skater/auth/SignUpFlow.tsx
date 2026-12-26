import { useSignUp } from '@clerk/tanstack-react-start';
import { type ReactElement, useEffect, useMemo, useState } from 'react';
import { classifyClerkError, failed, OK } from './authFlow';
import { clearHandedFailure, peekHandedFailure } from './authHandoff';
import { type AuthCodeClient, type AuthMethods, CodeFlow } from './CodeFlow';
import { finishSession } from './clerkSession';
import { useGoingTo } from './goingTo';
import { heldSignUp, noteCodeStep, useHeldCode } from './heldCode';
import { useLastUsedWay } from './lastUsed';
import { reportUnshownChallenge, signUpWantsProtectCheck } from './protectCheck';
import { useSocialStart } from './socialStart';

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
 * for none, so a required one ends there too. **Except Clerk's bot check:** a sign-up left with
 * `protect_check` missing is a challenge this page couldn't show, said as the person check it is
 * (`captcha`) and reported (`protectCheck`).
 *
 * **Continue with Google** (or Apple) starts as a sign-in (`useSocialStart`): a provider account
 * that already has a Gli account is signed in, and a new one becomes a sign-up on the way back, or
 * is refused there while sign-ups are closed and comes back here with the closed line.
 *
 * **Reloaded on the code step, it comes back to it** (`heldCode`), while Clerk still holds the code.
 */
export function SignUpFlow({ otherLink }: { otherLink: ReactElement }) {
  const { signUp } = useSignUp();
  const { held, letGo } = useHeldCode(() => heldSignUp(signUp));

  const client = useMemo<AuthCodeClient>(
    () => ({
      sendCode: async (emailAddress) => {
        const created = await signUp.create({ emailAddress });
        if (created.error) return failed(classifyClerkError(created.error));
        const { error } = await signUp.verifications.sendEmailCode();
        if (error) return failed(classifyClerkError(error));
        noteCodeStep(signUp.id);
        return OK;
      },
      resendCode: async () => {
        const { error } = await signUp.verifications.sendEmailCode();
        return error ? failed(classifyClerkError(error)) : OK;
      },
      verifyCode: async (code) => {
        const { error } = await signUp.verifications.verifyEmailCode({ code });
        if (error) return failed(classifyClerkError(error));
        if (signUp.status === 'complete') return finishSession(signUp);
        if (signUpWantsProtectCheck(signUp)) {
          reportUnshownChallenge('sign-up', 'email');
          return failed('captcha');
        }
        return failed('incomplete');
      },
      reset: () => {
        letGo();
        return signUp.reset();
      },
    }),
    [signUp, letGo],
  );

  const methods: AuthMethods = useSocialStart('sign-up');
  const lastUsed = useLastUsedWay();
  const goingTo = useGoingTo();

  // A word from the way back from a provider (a closed sign-up, a trip that didn't finish), once.
  const [handed] = useState(() => peekHandedFailure('sign-up'));
  useEffect(clearHandedFailure, []);

  return (
    <CodeFlow
      mode="sign-up"
      client={client}
      methods={methods}
      held={held}
      otherLink={otherLink}
      initialFailure={handed}
      lastUsed={lastUsed}
      goingTo={goingTo}
    />
  );
}
