import type { Id } from '@skating/convex/dataModel';

import { useInspectorContext } from '../../../inspector/inspectorContext';
import { isTaskView } from '../../corpusTypes';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { PassShapeMap } from '../../map/PassShapeMap';
import { PATTERN_MIN_SPAN_M } from '../../map/passMapScene';
import { RecurrenceInspector } from './RecurrenceInspector';
import { patternBodyPath, type RecurrenceItem } from './recurrenceModel';
import { RECURRENCE_WORDS as W } from './recurrenceWords';
import { useRecurrenceServer, useRecurrenceWrites } from './useRecurrenceWrites';

/** The head map's words. */
export const RECURRENCE_MAP_WORDS = {
  loading: W.mapLoading,
  failed: W.mapFailed,
  noOutline: W.noShape,
} as const;

/**
 * **The Recurrence handler** (board 4.8; B01-7d), registered for the `recurrence` lane
 * (`register.tsx`): a pass task's pattern, or a read-only tab's (no task) — the inspector drawn from
 * the item (`RecurrenceInspector`), its writes bound (`useRecurrenceWrites`), the head map over the
 * pattern's lake (`PassShapeMap`, the lake read once; a read-only tab's pattern carries no body, so
 * its shape is drawn alone), and the way into the lake's Hazards tab on the Body console.
 */
export function RecurrenceHandler({ item, locked, now }: CorpusHandlerProps) {
  // The registry hands this handler only `recurrence` items (its one key).
  const pattern = item as RecurrenceItem;
  const { pane, timeZone, linkFor } = useInspectorContext();
  const server = useRecurrenceServer();
  const { decide, pending } = useRecurrenceWrites(pattern, server);
  const task = isTaskView(pattern);
  const path = task ? patternBodyPath(pattern.body.id) : null;
  return (
    <RecurrenceInspector
      item={pattern}
      locked={locked}
      now={now}
      map={(height) => (
        <PassShapeMap
          lakeId={task ? (pattern.body.id as Id<'waterBodies'>) : null}
          height={height}
          words={RECURRENCE_MAP_WORDS}
          input={{
            shape: pattern.representative?.rings ?? null,
            label: W.shapeItWouldKeep,
            minSpan: PATTERN_MIN_SPAN_M,
          }}
        />
      )}
      {...(path !== null && {
        bodyLink: linkFor?.(path) ?? <a href={path}>{path}</a>,
        bodyLinkLabel: W.openInBody,
      })}
      onDecide={decide}
      pending={pending}
      pane={pane}
      {...(timeZone !== undefined ? { timeZone } : {})}
    />
  );
}
