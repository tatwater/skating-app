import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useConvexAuth, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useSignedInArgs } from '../../../lib/signedInArgs';

/** The newest accident on this lake while it's still news, as `accidents.forBody` answers. */
export type AccidentHereData = NonNullable<FunctionReturnType<typeof api.accidents.forBody>>;

/**
 * The accident this page tells of: `null` with none, and `undefined` until that's known. Nobody signed out is told of
 * one (B07), so for them it's none, and nothing waits for it. Of no lake it asks nothing.
 */
export function useAccidentHere(
  waterBodyId: string | undefined,
): AccidentHereData | null | undefined {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const accident = useQuery(
    api.accidents.forBody,
    useSignedInArgs(
      waterBodyId === undefined ? 'skip' : { waterBodyId: waterBodyId as Id<'waterBodies'> },
    ),
  );
  return isAuthenticated || isLoading ? accident : null;
}
