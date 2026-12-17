import { SIGN_IN_FAILED_COPY } from '@skating/core';
import { useEffect } from 'react';
import {
  OnboardingFrame,
  PrimaryButton,
  SecondaryButton,
  StepHeader,
} from '../src/components/onboarding/OnboardingFrame';
import { reportSignInRefused, retryConvexSignIn } from '../src/lib/convexSignIn';
import { useSignOut } from '../src/lib/useSignOut';

/**
 * The gate's `signInFailed` answer (core's `resolveEntryRoute`): Clerk has a session and Convex
 * refused it. On the way-in frame, with its two ways on: ask Convex again, or sign out. Each time it
 * opens it sends Sentry one event.
 */
export default function SignInFailedScreen() {
  const signOut = useSignOut();
  useEffect(() => {
    reportSignInRefused();
  }, []);
  const copy = SIGN_IN_FAILED_COPY;
  return (
    <OnboardingFrame
      foot={
        <>
          <PrimaryButton onPress={retryConvexSignIn}>{copy.retry}</PrimaryButton>
          <SecondaryButton onPress={() => void signOut()}>{copy.signOut}</SecondaryButton>
        </>
      }
    >
      <StepHeader kicker={copy.kicker} step={null} heading={copy.heading} lede={copy.lede} />
    </OnboardingFrame>
  );
}
