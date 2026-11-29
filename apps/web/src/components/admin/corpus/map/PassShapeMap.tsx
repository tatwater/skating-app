import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { ReactNode } from 'react';

import { useTheme } from '@/components/theme-provider';

import type { BodyDoc } from '../../bodies/bodiesReads';
import { InboxMap } from '../../inbox/map/InboxMap';
import type { InboxMapView } from '../../inbox/map/inboxMapScene';
import { useInspectorContext } from '../../inspector/inspectorContext';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../reads/consoleReads';
import { HEAD_MAP_MAX_ZOOM } from './CorpusHeadMap';
import { embedOutline } from './headMapScene';
import { type PassMapInput, passMapScene } from './passMapScene';
import { RefitMapBand } from './RefitMap';

/**
 * **A pass task's head map, bound** (boards 4.8, 4.9): the lake read once (`waterBodies.get`, the
 * read every Corpus head map makes, GR25) and the item's shape over it and the summer aerial (D312,
 * every Corpus head map's, its flight date on its plate). A lake that fails or is gone, or an item
 * with no body (a read-only tab's pattern), draws the shape alone; no shape on file draws no map and
 * says so. `RefitMapBand` holds the states: loading, failed with *Try again*, none.
 */

/** The map's words: its states and the shape's legend. */
export type PassMapWords = { loading: string; failed: string; noOutline: string };

type GetAnswer = { available: false } | { available: true; body: BodyDoc } | null;

/** The view from the lake's read (or none to read) and the item's shape. */
export function passMapView(
  lake: Loadable<GetAnswer> | 'none',
  input: Omit<PassMapInput, 'lake'>,
): Loadable<InboxMapView | null> {
  if (lake === undefined) return undefined;
  const outline =
    lake === 'none' || isFailed(lake) || lake === null || !lake.available
      ? null
      : embedOutline(lake.body.polygon);
  return passMapScene({ ...input, lake: outline });
}

export function PassShapeMap({
  lakeId,
  input,
  height,
  words,
}: {
  /** The lake to read, or `null` (no body on the item: the shape alone). */
  lakeId: Id<'waterBodies'> | null;
  input: Omit<PassMapInput, 'lake'>;
  height: number;
  words: PassMapWords;
}): ReactNode {
  const { reads, retry, pending } = useConsoleReadSet({
    lake: lakeId === null ? null : read(api.waterBodies.get, { waterBodyId: lakeId }),
  });
  const { resolvedTheme } = useTheme();
  const { narrow = false } = useInspectorContext();
  const mode = resolvedTheme === 'light' ? 'light' : 'dark';
  return (
    <RefitMapBand
      view={passMapView(lakeId === null ? 'none' : (reads.lake as Loadable<GetAnswer>), input)}
      height={height}
      onRetry={retry}
      retrying={pending}
      words={words}
      renderMap={(view) => (
        <InboxMap
          view={view}
          mode={mode}
          height={height}
          viewOnly={narrow}
          aerial
          maxZoom={HEAD_MAP_MAX_ZOOM}
        />
      )}
    />
  );
}
