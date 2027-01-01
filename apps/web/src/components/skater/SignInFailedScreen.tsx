import { useEffect } from 'react';

import { reportSignInRefused, retryConvexSignIn } from '@/lib/convexSignIn';

import { RegionBackdrop } from './RegionBackdrop';
import { BACKDROP_FILL, SignInFailedView } from './SystemScreens';
import { useSignOutQuestion } from './settings/useSignOutQuestion';

/**
 * The gate's `signInFailed` answer: Clerk has a session and Convex refused it (core's
 * `resolveEntryRoute`). Drawn in place of the page, at the URL the person asked for, so a *Try again*
 * that works lands them where they were going. Each time it opens it sends Sentry one event.
 */
export function SignInFailedScreen() {
  const [signOut, question] = useSignOutQuestion();
  useEffect(() => {
    reportSignInRefused();
  }, []);
  return (
    <>
      <SignInFailedView
        backdrop={<RegionBackdrop className={BACKDROP_FILL} />}
        onRetry={retryConvexSignIn}
        onSignOut={signOut}
      />
      {question}
    </>
  );
}
