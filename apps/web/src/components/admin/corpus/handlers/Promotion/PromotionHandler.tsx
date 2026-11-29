import type { Id } from '@skating/convex/dataModel';
import { hazardTypeLabel } from '@skating/core';

import { useInspectorContext } from '../../../inspector/inspectorContext';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { PassShapeMap } from '../../map/PassShapeMap';
import { PromotionInspector } from './PromotionInspector';
import { type PromotionItem, patternPath, pinBodyPath } from './promotionModel';
import { PROMOTION_WORDS as W } from './promotionWords';
import { usePromotionServer, usePromotionWrites } from './usePromotionWrites';

/** The head map's words. */
export const PROMOTION_MAP_WORDS = {
  loading: W.mapLoading,
  failed: W.mapFailed,
  noOutline: W.noShape,
} as const;

/**
 * **The Promotion candidates handler** (board 4.9; B01-7d), registered for the `promotion` lane
 * (`register.tsx`): the inspector drawn from the item (`PromotionInspector`), its write bound
 * (`usePromotionWrites` → `corpusPass.decideCandidate`), the head map over the pin's lake
 * (`PassShapeMap`, the lake read once), the way to the lake's Hazards tab, and — where a pattern holds
 * the pin (GR37) — the way to that pattern in Recurrence.
 */
export function PromotionHandler({ item, locked, now }: CorpusHandlerProps) {
  // The registry hands this handler only `promotion` items (its one key).
  const pin = item as PromotionItem;
  const { pane, timeZone, linkFor } = useInspectorContext();
  const server = usePromotionServer();
  const { decide, pending } = usePromotionWrites(pin, server);
  const body = pinBodyPath(pin.body.id);
  const pattern = pin.alsoPattern === null ? null : patternPath(pin.alsoPattern.id);
  const link = (path: string) => linkFor?.(path) ?? <a href={path}>{path}</a>;
  return (
    <PromotionInspector
      item={pin}
      locked={locked}
      now={now}
      map={(height) => (
        <PassShapeMap
          lakeId={pin.body.id as Id<'waterBodies'>}
          height={height}
          words={PROMOTION_MAP_WORDS}
          input={{
            shape: pin.rings,
            frame: 'lake',
            label: W.mapLegend(
              hazardTypeLabel(pin.type),
              pin.shape.radiusMeters ?? pin.shape.bufferMeters,
            ),
          }}
        />
      )}
      bodyLink={link(body)}
      {...(pattern !== null && { patternLink: link(pattern) })}
      onDecide={decide}
      pending={pending}
      pane={pane}
      {...(timeZone !== undefined ? { timeZone } : {})}
    />
  );
}
