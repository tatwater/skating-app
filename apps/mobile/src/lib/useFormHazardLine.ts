import { useNetInfo } from '@react-native-community/netinfo';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { formHazardLine } from '@skating/core';
import { type RequestForQueries, useQueries } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useMemo } from 'react';
import { useSignedInQueries } from './signedInArgs';

/**
 * What the form says where its lake has no hazard up to ask about, from all the lake's page knows: the spots
 * that are weak every season and the accident, asked for only once there's nothing else to show. `tells` is that
 * this report says someone went through, which needs no looking up. Nothing's on its way with no signal, or from
 * a read that failed, and the form is whole without either: `useQueries` hands a failure back, where `useQuery`
 * throws it.
 */
export function useFormHazardLine(
  body: { waterBodyId: string; hazards: readonly unknown[]; hazardsUnread?: true } | null,
  tells: boolean,
): string | null {
  const offline = useNetInfo().isConnected === false;
  const unread = body?.hazardsUnread === true;
  const bare = body !== null && !unread && body.hazards.length === 0 ? body.waterBodyId : null;
  const asked = useMemo((): RequestForQueries => {
    if (bare === null) return {};
    const args = { waterBodyId: bare as Id<'waterBodies'> };
    return {
      features: { query: api.bodyFeatures.listForBody, args },
      accident: { query: api.accidents.forBody, args },
    };
  }, [bare]);
  const read = useQueries(useSignedInQueries(asked));
  if (body === null) return null;
  const features: FunctionReturnType<typeof api.bodyFeatures.listForBody> | Error | undefined =
    read.features;
  const accident: FunctionReturnType<typeof api.accidents.forBody> | Error | undefined =
    read.accident;
  const failed = features instanceof Error || accident instanceof Error;
  return formHazardLine(
    {
      hazards: unread ? undefined : body.hazards.length,
      features: features instanceof Error ? undefined : features?.map(({ type }) => type),
      wentThrough:
        tells ||
        (accident === undefined || accident instanceof Error ? undefined : accident !== null),
    },
    !offline && !failed,
  );
}
