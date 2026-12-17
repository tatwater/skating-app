/**
 * **Reads a signed-in reader may make, skipped until Convex knows the caller** (B07-2, D467). The
 * server answers a report, a photo address or a person's name with nothing when the call carries no
 * identity (`lib/signedIn` in convex), and a query sent while the sign-in token is still loading
 * carries none. Skipped until `useConvexAuth` says the caller is signed in, such a read stays
 * `undefined`, so it draws as loading, never as "no reports yet".
 */

import { useConvexAuth } from 'convex/react';

/** `args` once Convex has the caller signed in, else `'skip'`. */
export function useSignedInArgs<A>(args: A | 'skip'): A | 'skip' {
  const { isAuthenticated } = useConvexAuth();
  return isAuthenticated ? args : 'skip';
}

/** One empty record, so a skipped `useQueries` never re-subscribes on a fresh `{}` each render. */
const NO_QUERIES: Record<string, never> = {};

/** A `useQueries` record once Convex has the caller signed in, else no queries at all. */
export function useSignedInQueries<Q extends Record<string, unknown>>(
  queries: Q,
): Q | Record<string, never> {
  const { isAuthenticated } = useConvexAuth();
  return isAuthenticated ? queries : NO_QUERIES;
}
