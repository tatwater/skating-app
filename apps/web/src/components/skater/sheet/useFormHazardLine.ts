import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { formHazardLine } from '@skating/core';
import { useSignedInArgs } from '@/lib/signedInArgs';
import { useConnection } from '@/lib/useConnection';
import { answerOf, useSpareRead } from '../panels/useSpareRead';
import type { SheetBody } from './useSheetBody';

/**
 * What the form says where its lake has no hazard up to ask about, from all the lake's page knows: the spots
 * that are weak every season and the accident, asked for only once there's nothing else to show. `tells` is that
 * this report says someone went through, which needs no looking up. Nothing's on its way with no connection, or
 * from a read that failed, and the form is whole without either.
 */
export function useFormHazardLine(
  body: Pick<SheetBody, 'waterBodyId' | 'hazards' | 'hazardsUnread' | 'loading'> | null,
  tells: boolean,
): string | null {
  const offline = useConnection().status === 'offline';
  const unread = body?.hazardsUnread === true;
  const bare = body !== null && !unread && body.hazards.length === 0;
  const asked = bare ? { waterBodyId: body.waterBodyId as Id<'waterBodies'> } : 'skip';
  const featuresRead = useSpareRead(api.bodyFeatures.listForBody, asked);
  const accidentRead = useSpareRead(api.accidents.forBody, useSignedInArgs(asked));
  if (body === null) return null;
  const accident = answerOf(accidentRead);
  const failed = featuresRead instanceof Error || accidentRead instanceof Error;
  return formHazardLine(
    {
      hazards: unread ? undefined : body.hazards.length,
      features: answerOf(featuresRead)?.map(({ type }) => type),
      wentThrough: tells || (accident === undefined ? undefined : accident !== null),
    },
    // A lake that wouldn't load has none of it on its way.
    !offline && !failed && (bare || body.loading === true),
  );
}
