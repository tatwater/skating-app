import { type RequestForQueries, useQueries } from 'convex/react';
import type { FunctionArgs, FunctionReference, FunctionReturnType } from 'convex/server';
import { useMemo } from 'react';

/**
 * The web's `useSpareRead`: a read the page is whole without. Refused, or asked of a server that hasn't got it yet (the app can be
 * out before its functions are), it's an `Error` here, where `useQuery` throws it and the page with it.
 * `undefined` is still being read. It's asked on, so an answer that comes later is taken.
 */
export function useSpareRead<Q extends FunctionReference<'query'>>(
  query: Q,
  args: FunctionArgs<Q> | 'skip',
): FunctionReturnType<Q> | Error | undefined {
  // By what's asked, not the object: a new record each render would subscribe again each time.
  const key = args === 'skip' ? null : JSON.stringify(args);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `query` is a new proxy at every reading of `api`, and a caller asks one thing.
  const queries = useMemo(
    (): RequestForQueries => (key === null ? {} : { read: { query, args: JSON.parse(key) } }),
    [key],
  );
  return useQueries(queries).read;
}

/** Its answer, or `undefined` for one that failed: what's said from it is left unsaid. */
export const answerOf = <T>(read: T | Error | undefined): T | undefined =>
  read instanceof Error ? undefined : read;
