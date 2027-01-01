import { api } from '@skating/convex/api';

import { useSignedInArgs } from '@/lib/signedInArgs';
import { useRole } from '@/lib/useRole';

import { PanelLoading, PanelUnavailable } from './InsetCard';
import { TakenDown } from './TakenDown';
import { answerOf, useSpareRead } from './useSpareRead';

/**
 * A hazard `hazards.get` answers with nothing. Everybody reads that it isn't available, and never "it's gone":
 * it may be hidden by a moderator, and "removed from view" must not reach a skater as "no longer there" (D3).
 * Staff read who hid it, and where it can be restored, as on a report's page.
 */
export function HazardGone({ hazardId }: { hazardId: string }) {
  const { can, isLoading } = useRole();
  const staff = can('content.read');
  const toldRead = useSpareRead(
    api.moderation.hazardTakedown,
    useSignedInArgs(staff ? { hazardId } : 'skip'),
  );
  // Never the words for a missing hazard first, and the true ones after.
  if (isLoading || (staff && toldRead === undefined)) return <PanelLoading />;
  const told = answerOf(toldRead);
  if (told) return <TakenDown thing="hazard" told={told} />;
  return (
    <PanelUnavailable title="Hazard not found">
      This marker isn’t available. The link may be broken, or it may have been removed from the map.
    </PanelUnavailable>
  );
}
