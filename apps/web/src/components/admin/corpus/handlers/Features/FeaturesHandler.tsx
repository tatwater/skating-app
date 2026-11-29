import type { Id } from '@skating/convex/dataModel';

import { statusDate } from '../../../body/frame/bodyModel';
import { LinkChip } from '../../../inbox/blocks/LinkChip';
import { useInspectorContext } from '../../../inspector/inspectorContext';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { OPEN_IN_BODY } from '../../words/corpusWords';
import { FEATURE_MAP_HEIGHT, FeatureHeadMap } from './FeatureHeadMap';
import { FeaturesInspector } from './FeaturesInspector';
import { type FeatureItem, featureBodyPath, typeWords } from './featuresModel';
import { FEATURE_WORDS as W } from './featureWords';
import { useFeatureServer, useFeatureWrites } from './useFeatureWrites';

/**
 * **The Known features handler** (board 4.10), registered for the `knownFeatures` lane
 * (`register.tsx`): the inspector drawn from the item (`FeaturesInspector`), its two writes bound
 * (`useFeatureWrites` → `bodyFeatures.demote`, `reactivate`), the map band (`FeatureHeadMap`: its
 * lake once, the feature over the summer aerial), and *Open in Body →* to the lake's Hazards tab with
 * the feature lit.
 */
export function FeaturesHandler({ item, locked, now }: CorpusHandlerProps) {
  // The registry hands this handler only `knownFeatures` items (its one key).
  const feature = item as FeatureItem;
  const { pane, timeZone, linkFor } = useInspectorContext();
  const server = useFeatureServer();
  const { decide, pending } = useFeatureWrites(feature, server);
  const path = featureBodyPath(feature.body.id, feature.feature);
  return (
    <FeaturesInspector
      item={feature}
      locked={locked}
      now={now}
      map={
        <FeatureHeadMap
          bodyId={feature.body.id as Id<'waterBodies'>}
          height={FEATURE_MAP_HEIGHT}
          mark={{
            footprint: feature.footprint,
            key: typeWords(feature.type),
            caption: W.onTheMapSince(statusDate(feature.createdAt, timeZone)),
          }}
        />
      }
      bodyLink={
        <LinkChip
          link={linkFor?.(path) ?? <a href={path}>{path}</a>}
          label={OPEN_IN_BODY.replace(/ →$/, '')}
          slot="open-in-body"
        />
      }
      onDecide={decide}
      pending={pending}
      pane={pane}
      {...(timeZone !== undefined ? { timeZone } : {})}
    />
  );
}
