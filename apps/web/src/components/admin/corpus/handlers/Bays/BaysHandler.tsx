import { api } from '@skating/convex/api';

import { useInspectorContext } from '../../../inspector/inspectorContext';
import { read, useConsoleReadSet } from '../../../reads/consoleReads';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { CorpusBayMap } from '../../map/CorpusPairMap';
import { bodyConsolePath } from '../bodyPath';
import { BAYS_MAP_HEIGHT, BaysInspector } from './BaysInspector';
import { type BaysItem, mapHolderIds, mapLabels } from './baysModel';
import { useBayServer, useBayWrites } from './useBayWrites';

/**
 * **The Orphan bays handler** (board 4.5), registered for the `orphanBays` lane (`register.tsx`): the
 * inspector drawn from the item and `corpusBays.bayParents` (every body that could hold the bay,
 * each answered as the write would; read only while the task is open), its four writes bound
 * (`useBayWrites`), the map band over the summer aerial (the bay, the candidate picked and the
 * item's holders), and *Open in Body →* to the bay's console.
 */
export function BaysHandler({ item, locked, now }: CorpusHandlerProps) {
  // The registry hands this handler only `orphanBays` items (its one key).
  const bay = item as BaysItem;
  const { pane, timeZone, linkFor } = useInspectorContext();
  const open = bay.decided === null && locked === null;
  const { reads, retry } = useConsoleReadSet({
    parents: open ? read(api.corpusBays.bayParents, { taskId: bay.taskId }) : null,
  });
  const server = useBayServer();
  const { decide, pending } = useBayWrites(bay, server);
  const path = bodyConsolePath(bay.body.id);
  return (
    <BaysInspector
      item={bay}
      locked={locked}
      now={now}
      parents={reads.parents}
      onRetryParents={retry}
      map={(picked) => (
        <CorpusBayMap
          bayId={bay.body.id}
          holderIds={mapHolderIds(bay, picked)}
          picked={picked?.id ?? null}
          height={BAYS_MAP_HEIGHT}
          labels={mapLabels(bay, picked)}
        />
      )}
      bodyLink={linkFor?.(path) ?? <a href={path}>{path}</a>}
      onDecide={decide}
      pending={pending}
      pane={pane}
      {...(timeZone !== undefined ? { timeZone } : {})}
    />
  );
}
