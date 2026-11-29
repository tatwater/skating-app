import { hazardTypeLabel } from '@skating/core';

import { useInspectorContext } from '../../../inspector/inspectorContext';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { CRYSTAL_OUTLINE, FAIRLEE_OUTLINE, MOREY_OUTLINE } from '../../map/passMapFixtures';
import { StillPassMap } from '../../map/passMapStory';
import { STORY_ZONE } from '../CorpusInspectorStory';
import { PROMOTION_MAP_WORDS } from './PromotionHandler';
import { PromotionInspector } from './PromotionInspector';
import { type PromotionItem, patternPath, pinBodyPath } from './promotionModel';
import { PROMOTION_WORDS as W } from './promotionWords';

/**
 * Story support for the Promotion candidates handler (only stories import it): the head map as a
 * still over the pin's real shore, and the handler as a board story's registry draws it.
 */

const SHORES: Record<string, GeoJSON.Polygon> = {
  'Crystal Lake': CRYSTAL_OUTLINE,
  'Lake Morey': MOREY_OUTLINE,
  'Lake Fairlee': FAIRLEE_OUTLINE,
};

export function StillPromotionMap({ item, height }: { item: PromotionItem; height: number }) {
  return (
    <StillPassMap
      height={height}
      words={PROMOTION_MAP_WORDS}
      input={{
        lake: SHORES[item.lake] ?? null,
        shape: item.rings,
        frame: 'lake',
        label: W.mapLegend(
          hazardTypeLabel(item.type),
          item.shape.radiusMeters ?? item.shape.bufferMeters,
        ),
      }}
    />
  );
}

/** Board 4.9's inspector in a board story, its map a still. */
export function StoryPromotion({ item, locked, now }: CorpusHandlerProps) {
  const { pane } = useInspectorContext();
  const pin = item as PromotionItem;
  const pattern = pin.alsoPattern === null ? null : patternPath(pin.alsoPattern.id);
  return (
    <PromotionInspector
      item={pin}
      locked={locked}
      now={now}
      map={(height) => <StillPromotionMap item={pin} height={height} />}
      bodyLink={<a href={pinBodyPath(pin.body.id)}>Open in Body</a>}
      {...(pattern !== null && { patternLink: <a href={pattern}>Recurrence</a> })}
      onDecide={async () => true}
      pending={null}
      pane={pane}
      timeZone={STORY_ZONE}
    />
  );
}
