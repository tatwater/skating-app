import { useAuth, useClerk } from '@clerk/tanstack-react-start';
import { api } from '@skating/convex/api';
import { useConvexAuth, useQuery } from 'convex/react';
import { useEffect, useRef } from 'react';
import { askClerk } from '../lib/askClerk';

/**
 * **A tab signed out from elsewhere finds out at once** (B08 §21). *Sign out everywhere else* leaves
 * a time in Convex (`sessionNudges`), which every signed-in tab watches; when it moves past the one
 * this session first saw, the tab asks Clerk about itself. Clerk says it's over, and the gate takes
 * it to sign-in (`AuthGate`); anything else, and nothing happens. The time is never read as an
 * answer: it only says when to ask.
 *
 * The first time a session sees is its starting point: it was there before this tab was, and Clerk
 * answered for the session as the tab loaded. Renders nothing.
 */
export function SessionWatch() {
  const clerk = useClerk();
  const { sessionId } = useAuth();
  // Only while Convex has the sign-in too: before that it would answer for nobody.
  const { isAuthenticated } = useConvexAuth();
  const at = useQuery(api.sessionNudges.mine, isAuthenticated ? {} : 'skip');
  const seen = useRef<{ session: string; at: number | null } | null>(null);
  useEffect(() => {
    if (at === undefined || !sessionId) return;
    const from = seen.current?.session === sessionId ? seen.current : null;
    if (from === null) {
      seen.current = { session: sessionId, at };
      return;
    }
    if (at === null || (from.at !== null && at <= from.at)) return;
    seen.current = { session: sessionId, at };
    void askClerk(clerk);
  }, [at, sessionId, clerk]);
  return null;
}
