import { useNetInfo } from '@react-native-community/netinfo';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { formHazardLine } from '@skating/core';
import { useQuery } from 'convex/react';
import { useSignedInArgs } from './signedInArgs';

/**
 * What the form says where its lake has no hazard up to ask about, from all the lake's page knows: the spots
 * that are weak every season and the accident, asked for only once there's nothing else to show. `tells` is that
 * this report says someone went through, which needs no looking up. With no signal none of it is coming.
 */
export function useFormHazardLine(
  body: { waterBodyId: string; hazards: readonly unknown[]; hazardsUnread?: true } | null,
  tells: boolean,
): string | null {
  const offline = useNetInfo().isConnected === false;
  const unread = body?.hazardsUnread === true;
  const asked =
    body !== null && !unread && body.hazards.length === 0
      ? { waterBodyId: body.waterBodyId as Id<'waterBodies'> }
      : 'skip';
  const features = useQuery(api.bodyFeatures.listForBody, asked);
  const accident = useQuery(api.accidents.forBody, useSignedInArgs(asked));
  if (body === null) return null;
  return formHazardLine(
    {
      hazards: unread ? undefined : body.hazards.length,
      features: features?.map(({ type }) => type),
      wentThrough: tells || (accident === undefined ? undefined : accident !== null),
    },
    !offline,
  );
}
