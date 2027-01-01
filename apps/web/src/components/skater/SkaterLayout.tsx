import type { ReactNode } from 'react';

import { useHazardDraftOwnerBinding } from '@/lib/hazardDraftOwner';

import { UndoProvider, useUndoServer } from '../admin/shell/undo';
import { SkaterRequestLakeHost } from './actions/RequestLakePane';
import { MapFrame } from './map/MapFrame';
import { SkaterShell } from './SkaterShell';
import { ReportSheetHost } from './sheet/ReportSheetHost';

/**
 * The skater layout's body (B03 §1.0, D242; bound by `routes/_skater.tsx`): the skater shell around
 * the map frame, which owns the one persistent region map (§1.8), so moving between skater pages
 * never remounts it; a page (`children`, the route's outlet) brings only its own column. It also
 * holds what belongs to no one page: the request-a-lake dialog the map's click opens, and the
 * hazard draft's owner binding (the signed-in Clerk user), and the console's Undo, for a moderator who
 * takes something down where it stands: the card that did it goes with what it hid.
 *
 * Its own module, loaded on demand (`lib/skaterChunks`), so a signed-out visitor on the public home
 * page never downloads the skater app.
 */
export function SkaterLayout({ children }: { children: ReactNode }) {
  useHazardDraftOwnerBinding();
  const undo = useUndoServer();
  return (
    <UndoProvider server={undo}>
      <SkaterShell>
        <MapFrame>{children}</MapFrame>
        <SkaterRequestLakeHost />
        <ReportSheetHost />
      </SkaterShell>
    </UndoProvider>
  );
}
