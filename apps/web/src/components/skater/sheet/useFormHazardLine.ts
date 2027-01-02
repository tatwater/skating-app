import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { formHazardLine } from '@skating/core';
import { useQuery } from 'convex/react';
import { useAccidentHere } from '../lake/useAccidentHere';
import type { SheetBody } from './useSheetBody';

/**
 * What the form says where its lake has no hazard up to ask about, from all the lake's page knows: the spots
 * that are weak every season and the accident, asked for only once there's nothing else to show. `tells` is that
 * this report says someone went through, which needs no looking up.
 */
export function useFormHazardLine(
  body: Pick<SheetBody, 'waterBodyId' | 'hazards' | 'hazardsUnread' | 'loading'> | null,
  tells: boolean,
): string | null {
  const unread = body?.hazardsUnread === true;
  const bare = body !== null && !unread && body.hazards.length === 0;
  const features = useQuery(
    api.bodyFeatures.listForBody,
    bare ? { waterBodyId: body.waterBodyId as Id<'waterBodies'> } : 'skip',
  );
  const accident = useAccidentHere(bare ? body.waterBodyId : undefined);
  if (body === null) return null;
  return formHazardLine(
    {
      hazards: unread ? undefined : body.hazards.length,
      features: features?.map(({ type }) => type),
      wentThrough: tells || (accident === undefined ? undefined : accident !== null),
    },
    // A lake that wouldn't load has none of it on its way.
    bare || body.loading === true,
  );
}
