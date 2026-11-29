import { statusDate } from '../../../body/frame/bodyModel';
import { InboxMapStill } from '../../../inbox/map/InboxMap';
import { useInspectorContext } from '../../../inspector/inspectorContext';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { CorpusHeadMapView, HEAD_MAP_MAX_ZOOM, type HeadMapState } from '../../map/CorpusHeadMap';
import { MASCOMA_OUTLINE } from '../../map/lakeCardFixtures';
import { STORY_AERIAL_AT, STORY_ZONE } from '../CorpusInspectorStory';
import { FEATURE_MAP_HEIGHT, withFeature } from './FeatureHeadMap';
import { FeaturesInspector } from './FeaturesInspector';
import { type FeatureItem, typeWords } from './featuresModel';
import { FEATURE_WORDS as W } from './featureWords';

/**
 * Story support for the Known features handler (only stories import it): the head map as a still —
 * its lake's real shore (Mascoma's, the board's lakes having none on file here), the feature over it,
 * the summer aerial's stand-in with its date — and the handler as a board story's registry draws it:
 * the real inspector, writes that land.
 */

/** The head map's lake in a story: Mascoma's shore for every feature (a still can't read one). */
const LAKE: HeadMapState = {
  body: { id: 'wbmascoma', name: 'Mascoma Lake', outline: MASCOMA_OUTLINE },
  neighbors: [],
};

/** The map band as a still, `width` wide. */
export function StillFeatureMap({ item, width }: { item: FeatureItem; width: number }) {
  return (
    <CorpusHeadMapView
      state={LAKE}
      height={FEATURE_MAP_HEIGHT}
      renderMap={(view) => (
        <InboxMapStill
          view={withFeature(view, {
            footprint: item.footprint,
            key: typeWords(item.type),
            caption: W.onTheMapSince(statusDate(item.createdAt, STORY_ZONE)),
          })}
          width={width}
          height={FEATURE_MAP_HEIGHT}
          aerial
          aerialCapturedAt={STORY_AERIAL_AT}
          maxZoom={HEAD_MAP_MAX_ZOOM}
        />
      )}
    />
  );
}

/** Board 4.10's inspector in a board story: the pane at 1440 × 900 is 720 wide. */
export function StoryFeatures({ item, locked, now }: CorpusHandlerProps) {
  const { pane } = useInspectorContext();
  const feature = item as FeatureItem;
  return (
    <FeaturesInspector
      item={feature}
      locked={locked}
      now={now}
      map={<StillFeatureMap item={feature} width={720} />}
      bodyLink={<a href={`/admin/body/${feature.body.id}?tab=hazards`}>Open in Body</a>}
      onDecide={async () => true}
      pending={null}
      pane={pane}
      timeZone={STORY_ZONE}
    />
  );
}
