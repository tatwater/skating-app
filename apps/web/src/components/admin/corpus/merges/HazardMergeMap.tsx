import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { Season } from '@skating/core';
import type { ReactNode } from 'react';

import { RetryNote } from '@/components/kit/retry-note';
import { SkeletonBlock } from '@/components/kit/skeleton';
import { useTheme } from '@/components/theme-provider';
import type { BodyDoc } from '../../bodies/bodiesReads';
import { InboxMap } from '../../inbox/map/InboxMap';
import type { InboxMapView } from '../../inbox/map/inboxMapScene';
import { useInspectorContext } from '../../inspector/inspectorContext';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../reads/consoleReads';
import { useFailureToast } from '../../reads/useFailureToast';
import { HEAD_MAP_MAX_ZOOM } from '../map/CorpusHeadMap';
import { embedOutline } from '../map/headMapScene';
import { mergeMapScene } from './mergeMapScene';
import {
  drawnAlone,
  isApart,
  isPast,
  type MergeShapes,
  type MergeView,
  shortName,
} from './mergesModel';
import { MERGES_WORDS as W } from './mergesWords';

/** The board's band: 280 px across the inspector. */
export const MERGE_MAP_HEIGHT = 280;

type GetAnswer = { available: false } | { available: true; body: BodyDoc } | null;

/**
 * **A hazard merge's map** (Co2), its reads: the two pins' drawings (`hazardMerges.shapes`, one
 * bounded read of two hazards) and the lake's stored outline (`waterBodies.get`, the read every Body
 * tab makes). The pins decide it: their read failing is a toast with *Try again* (D268), and the band
 * says so in place too so it isn't an empty plate; the lake failing or gone draws the pins alone.
 */
export function HazardMergeMap({ view, current }: { view: MergeView; current: Season }): ReactNode {
  const lakeId = view.lake?.id ?? null;
  const { reads, retry, pending } = useConsoleReadSet({
    shapes: read(api.hazardMerges.shapes, { actionId: view.actionId }),
    lake:
      lakeId === null
        ? null
        : read(api.waterBodies.get, { waterBodyId: lakeId as Id<'waterBodies'> }),
  });
  const shapes = reads.shapes as Loadable<MergeShapes | null>;
  const lake = reads.lake as Loadable<GetAnswer>;
  const failure = isFailed(shapes) ? { ...shapes, pending } : null;
  useFailureToast(failure, W.mapFailed, `merge-map:${view.actionId}`);
  const { resolvedTheme } = useTheme();
  const { narrow = false } = useInspectorContext();
  const state = mergeMapState(view, current, shapes, lake);
  return (
    <HazardMergeMapView
      state={state}
      onRetry={retry}
      retrying={pending}
      renderMap={(scene) => (
        <InboxMap
          view={scene}
          mode={resolvedTheme === 'light' ? 'light' : 'dark'}
          height={MERGE_MAP_HEIGHT}
          viewOnly={narrow}
          maxZoom={HEAD_MAP_MAX_ZOOM}
        />
      )}
    />
  );
}

/**
 * The reads as the band's state: on its way, failed, nothing to draw (`null`: both drawings gone),
 * or the scene. The lake waits only while it is on its way; failed or gone, the pins draw alone.
 */
export function mergeMapState(
  view: MergeView,
  current: Season,
  shapes: Loadable<MergeShapes | null>,
  lake: Loadable<GetAnswer>,
): Loadable<InboxMapView | null> {
  if (shapes === undefined || isFailed(shapes)) return shapes;
  if (shapes === null) return null;
  if (lake === undefined && view.lake !== null) return undefined;
  const outline =
    lake === undefined || isFailed(lake) || !lake?.available
      ? null
      : embedOutline(lake.body.polygon);
  return mergeMapScene({
    lake: outline,
    kept: shapes.kept,
    folded: shapes.folded,
    mode: isApart(view) ? 'apart' : isPast(view, current) ? 'then' : 'merged',
    names: {
      kept: shortName(view.kept?.by ?? null),
      folded: shortName(view.folded?.by ?? null),
    },
    shows: { kept: drawnAlone(view.kept), folded: drawnAlone(view.folded) },
  });
}

/** The band's states, from props (a story draws each). */
export function HazardMergeMapView({
  state,
  onRetry,
  retrying = false,
  renderMap,
}: {
  state: Loadable<InboxMapView | null>;
  onRetry?: () => void;
  retrying?: boolean;
  renderMap: (view: InboxMapView) => ReactNode;
}): ReactNode {
  const size = { height: MERGE_MAP_HEIGHT };
  if (state === undefined) {
    return <SkeletonBlock data-slot="merge-map-loading" className="w-full" style={size} />;
  }
  if (isFailed(state)) {
    return (
      <div data-slot="merge-map-failed" className="flex items-center px-gutter" style={size}>
        <RetryNote onRetry={onRetry} pending={retrying}>
          {W.mapFailed}
        </RetryNote>
      </div>
    );
  }
  if (state === null) return null;
  return (
    <div data-slot="merge-map-band" className="w-full" style={size}>
      {renderMap(state)}
    </div>
  );
}
