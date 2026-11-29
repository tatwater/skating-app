import { useState } from 'react';

import { useInspectorContext } from '../../../inspector/inspectorContext';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { CorpusPairMap } from '../../map/CorpusPairMap';
import type { PairSide } from '../../map/pairMapScene';
import { bodyConsolePath } from '../bodyPath';
import { DUPLICATES_MAP_HEIGHT, DuplicatesInspector } from './DuplicatesInspector';
import { type DuplicatesItem, legendLabels, overlapCaption } from './duplicatesModel';
import { useDuplicateServer, useDuplicateWrites } from './useDuplicateWrites';

/**
 * **The Duplicates handler** (board 4.1), registered for the `duplicates` lane (`register.tsx`): the
 * inspector drawn from the item (`DuplicatesInspector`), its one write bound (`useDuplicateWrites` →
 * `corpusDuplicates.decideDuplicate`), the pair's map (`CorpusPairMap`, both outlines over the summer
 * aerial) with its *A on top / B on top* switch, and *Open A in Body* to the side on top's console.
 */
export function DuplicatesHandler({ item, locked, now }: CorpusHandlerProps) {
  // The registry hands this handler only `duplicates` items (its one key).
  const pair = item as DuplicatesItem;
  const { pane, timeZone, linkFor } = useInspectorContext();
  const server = useDuplicateServer();
  const { decide, pending } = useDuplicateWrites(pair, server);
  // The side on top is this task's: another task opens with A, its own body, on top.
  const [topOf, setTopOf] = useState<{ task: string; top: PairSide } | null>(null);
  const top: PairSide = topOf !== null && topOf.task === pair.taskId ? topOf.top : 'a';
  const onTop = top === 'b' && pair.b !== null ? pair.b : pair.a;
  const path = bodyConsolePath(onTop.id);
  return (
    <DuplicatesInspector
      item={pair}
      locked={locked}
      now={now}
      top={top}
      map={
        pair.b === null ? null : (
          <CorpusPairMap
            aId={pair.a.id}
            bId={pair.b.id}
            top={top}
            onTopChange={(next) => setTopOf({ task: pair.taskId, top: next })}
            height={DUPLICATES_MAP_HEIGHT}
            labels={legendLabels(pair)}
            caption={overlapCaption(pair)}
            {...(pane !== undefined ? { pane } : {})}
          />
        )
      }
      bodyLink={linkFor?.(path) ?? <a href={path}>{path}</a>}
      onDecide={decide}
      pending={pending}
      pane={pane}
      {...(timeZone !== undefined ? { timeZone } : {})}
    />
  );
}
