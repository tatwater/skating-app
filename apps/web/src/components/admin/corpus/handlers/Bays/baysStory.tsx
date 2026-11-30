import { InboxMapStill } from '../../../inbox/map/InboxMap';
import { useInspectorContext } from '../../../inspector/inspectorContext';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { HEAD_MAP_MAX_ZOOM } from '../../map/CorpusHeadMap';
import { BayMapView } from '../../map/CorpusPairMap';
import { HEBRON_BAY, HEBRON_MARSH, NEWFOUND_LAKE } from '../../map/pairMapFixtures';
import { bayMapScene } from '../../map/pairMapScene';
import { BOARD_PANE, STORY_AERIAL_RANGE, STORY_ZONE } from '../CorpusInspectorStory';
import { BAYS_MAP_HEIGHT, BaysInspector } from './BaysInspector';
import { HEBRON_PARENTS } from './baysFixtures';
import { type BaysItem, type Candidate, mapLabels } from './baysModel';

/**
 * Story support for the Orphan bays handler (only stories import it): the bay's map as a still over
 * the board's real outlines (Hebron Bay over Newfound Lake's cove, Hebron Marsh beyond it), and the
 * handler as a board story's registry draws it.
 */

export function StillBay({ item, picked }: { item: BaysItem; picked: Candidate | null }) {
  const view = bayMapScene({
    bay: { id: item.body.id, name: item.body.name, outline: HEBRON_BAY },
    holders: [
      { id: 'wbnewfound'.padEnd(32, '0'), name: 'Newfound Lake', outline: NEWFOUND_LAKE },
      { id: 'wbhebronmarsh'.padEnd(32, '0'), name: 'Hebron Marsh', outline: HEBRON_MARSH },
    ],
    picked: picked?.id ?? null,
    labels: mapLabels(item, picked),
  });
  return (
    <BayMapView
      view={view}
      height={BAYS_MAP_HEIGHT}
      renderMap={(v) => (
        <InboxMapStill
          view={v}
          width={BOARD_PANE.width}
          height={BAYS_MAP_HEIGHT}
          aerial
          aerialRange={STORY_AERIAL_RANGE}
          maxZoom={HEAD_MAP_MAX_ZOOM}
        />
      )}
    />
  );
}

/** Board 4.5's inspector in a board story, its map a still, Hebron Bay's candidates. */
export function StoryBays({ item, locked, now }: CorpusHandlerProps) {
  const { pane } = useInspectorContext();
  const bay = item as BaysItem;
  return (
    <BaysInspector
      item={bay}
      locked={locked}
      now={now}
      parents={bay.decided === null ? HEBRON_PARENTS : undefined}
      map={(picked) => <StillBay item={bay} picked={picked} />}
      bodyLink={<a href={`/admin/body/${bay.body.id}`}>Open</a>}
      onDecide={async () => true}
      pending={null}
      pane={pane}
      timeZone={STORY_ZONE}
    />
  );
}
