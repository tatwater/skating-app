import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useQuery } from 'convex/react';

import type { PanelLake } from './panelNavigation';

/** The bay a card was opened from, while the card is about that bay's own lake. */
export interface BayBehind {
  /** What the map keeps selected and the way back carries; absent when there is no such bay. */
  subAreaId?: string;
  /** The bay's name for "Back to …": `null` with no bay, `undefined` until it's read. */
  name: string | null | undefined;
}

const NO_BAY: BayBehind = { name: null };

/**
 * A card opened from a bay (`/water/$id?sub=`) keeps the bay behind it: the map's shading, the bar's
 * name and the way back. `behind` is the lake the card opened over (`usePanelDoor`). A card about
 * another lake, or a bay that's gone, keeps none.
 */
export function useBayBehind(behind: PanelLake | null, bodyId: string | undefined): BayBehind {
  const subAreaId = behind?.bodyId === bodyId ? behind?.subAreaId : undefined;
  const bays = useQuery(
    api.subAreas.listForBody,
    subAreaId === undefined ? 'skip' : { waterBodyId: bodyId as Id<'waterBodies'> },
  );
  if (subAreaId === undefined) return NO_BAY;
  if (bays === undefined) return { subAreaId, name: undefined };
  const bay = bays.find((b) => b._id === subAreaId && !b.removed);
  return bay === undefined ? NO_BAY : { subAreaId, name: bay.name };
}
