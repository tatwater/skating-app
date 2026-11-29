import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { ReactNode } from 'react';

import { useTheme } from '@/components/theme-provider';
import type { MapItem } from '../../../body/map/mapDescriptors';
import { InboxMap } from '../../../inbox/map/InboxMap';
import type { InboxMapView } from '../../../inbox/map/inboxMapScene';
import { useInspectorContext } from '../../../inspector/inspectorContext';
import { read, useConsoleReadSet } from '../../../reads/consoleReads';
import {
  CorpusHeadMapView,
  HEAD_MAP_MAX_ZOOM,
  type HeadMapState,
  headMapState,
} from '../../map/CorpusHeadMap';

/** The band's height, px: a square-ish lake over the board's 420 wide pane, here a band. */
export const FEATURE_MAP_HEIGHT = 300;

/** What the head map adds over its lake: the feature's footprint, its key and its caption. */
export type FeatureMark = {
  footprint: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
  /** The key's words: the feature's kind. */
  key: string;
  /** *On the map since 28 Oct 2025*, in the map's corner. */
  caption: string;
};

/**
 * The head map's view with the feature drawn over its lake (board 4.10): its footprint as a known
 * feature draws on the console map — the hazard's field at full strength, no clock — on the Features
 * layer, its kind in the legend and *On the map since …* the caption. The frame stays the lake's.
 */
export function withFeature(view: InboxMapView, mark: FeatureMark): InboxMapView {
  if (mark.footprint === null) return { ...view, caption: mark.caption };
  const item: MapItem = {
    kind: 'outline',
    id: 'feature',
    layer: 'features',
    style: 'footprint',
    geometry: mark.footprint,
    field: { freshness: 'known', tone: 'hazard', provisional: false },
  };
  return {
    ...view,
    scene: {
      ...view.scene,
      items: [...view.scene.items, item],
      layers: { ...view.scene.layers, features: true },
    },
    legend: [...view.legend, { label: mark.key, stroke: { kind: 'outline', style: 'footprint' } }],
    caption: mark.caption,
  };
}

/**
 * **A known feature's head map** (board 4.10): its lake read once (`waterBodies.get`, the read every
 * Corpus head map makes — the item carries the feature's own footprint, never the lake), the feature
 * over it, and the summer aerial always on behind it with its flight date shown (the founder's rule
 * for every head map). Loading, failed (with *Try again*) and nothing to draw are the shared view's.
 */
export function FeatureHeadMap({
  bodyId,
  mark,
  height = FEATURE_MAP_HEIGHT,
}: {
  bodyId: Id<'waterBodies'>;
  mark: FeatureMark;
  height?: number;
}): ReactNode {
  const { reads, retry, pending } = useConsoleReadSet({
    body: read(api.waterBodies.get, { waterBodyId: bodyId }),
  });
  const { resolvedTheme } = useTheme();
  const { narrow = false } = useInspectorContext();
  const mode = resolvedTheme === 'light' ? 'light' : 'dark';
  const state: HeadMapState = headMapState(reads.body as never, [], false);
  return (
    <CorpusHeadMapView
      state={state}
      height={height}
      onRetry={retry}
      retrying={pending}
      renderMap={(view) => (
        <InboxMap
          view={withFeature(view, mark)}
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
