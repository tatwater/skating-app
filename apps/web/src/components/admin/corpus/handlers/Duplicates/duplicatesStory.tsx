import { useState } from 'react';

import { InboxMapStill } from '../../../inbox/map/InboxMap';
import { useInspectorContext } from '../../../inspector/inspectorContext';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { HEAD_MAP_MAX_ZOOM } from '../../map/CorpusHeadMap';
import { OutlinePair } from '../../map/OutlinePair';
import { MOORE_RESERVOIR, MOORE_RESERVOIR_OSM } from '../../map/pairMapFixtures';
import type { PairSide } from '../../map/pairMapScene';
import { BOARD_PANE, STORY_AERIAL_RANGE, STORY_ZONE } from '../CorpusInspectorStory';
import { DUPLICATES_MAP_HEIGHT, DuplicatesInspector } from './DuplicatesInspector';
import { type DuplicatesItem, legendLabels, overlapCaption } from './duplicatesModel';

/**
 * Story support for the Duplicates handler (only stories import it): the pair's map as a still over
 * the board's real outlines (OSM's drawing of Moore Reservoir as A, NHD's as B), and the handler as a
 * board story's registry draws it — the real inspector, the still for the map, writes that land.
 */

export function StillPair({
  item,
  top,
  onTop,
}: {
  item: DuplicatesItem;
  top: PairSide;
  onTop: (t: PairSide) => void;
}) {
  return (
    <OutlinePair
      state={{
        a: { id: item.a.id, name: item.a.name, outline: MOORE_RESERVOIR_OSM },
        b: { id: item.b?.id ?? 'b', name: item.b?.name ?? '', outline: MOORE_RESERVOIR },
        labels: legendLabels(item),
        caption: overlapCaption(item),
      }}
      top={top}
      onTopChange={onTop}
      height={DUPLICATES_MAP_HEIGHT}
      renderMap={(view) => (
        <InboxMapStill
          view={view}
          width={BOARD_PANE.width}
          height={DUPLICATES_MAP_HEIGHT}
          aerial
          aerialRange={STORY_AERIAL_RANGE}
          maxZoom={HEAD_MAP_MAX_ZOOM}
        />
      )}
    />
  );
}

/** Board 4.1's inspector in a board story, its map a still. */
export function StoryDuplicates({ item, locked, now }: CorpusHandlerProps) {
  const { pane } = useInspectorContext();
  const pair = item as DuplicatesItem;
  const [top, setTop] = useState<PairSide>('a');
  return (
    <DuplicatesInspector
      item={pair}
      locked={locked}
      now={now}
      top={top}
      map={pair.b === null ? null : <StillPair item={pair} top={top} onTop={setTop} />}
      bodyLink={<a href={`/admin/body/${top === 'a' ? pair.a.id : pair.b?.id}`}>Open</a>}
      onDecide={async () => true}
      pending={null}
      pane={pane}
      timeZone={STORY_ZONE}
    />
  );
}
