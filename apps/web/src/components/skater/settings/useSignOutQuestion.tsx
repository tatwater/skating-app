import type { ReactNode } from 'react';

import { SignOutDialog } from './SignOutGuard';
import { useGuardedSignOut } from './useGuardedSignOut';

/**
 * *Sign out* on a page that isn't the app's own (the way in, a sign-in that didn't work), asking first as
 * everywhere else, and the question to draw there. A draft can't be opened from one, so that isn't offered.
 */
export function useSignOutQuestion(
  options: { onLeaving?: () => void } = {},
): [signOut: () => void, question: ReactNode] {
  const guard = useGuardedSignOut(options);
  return [guard.request, <SignOutDialog key="sign-out" {...guard.dialog} />];
}
