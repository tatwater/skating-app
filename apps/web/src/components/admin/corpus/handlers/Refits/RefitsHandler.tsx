import { useInspectorContext } from '../../../inspector/inspectorContext';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { CorpusRefitMap } from '../../map/RefitMap';
import type { RefitShow } from '../../map/refitScene';
import { RefitsInspector } from './RefitsInspector';
import { MAP_WORDS, refitSceneLabels } from './refitParts';
import { type RefitsItem, refitBodyPath } from './refitsModel';
import { REFIT_WORDS as W } from './refitWords';
import { useRefitServer, useRefitWrites } from './useRefitWrites';

/**
 * **The Chord re-fits handler** (board 4.6), registered for the `chordRefits` lane (`register.tsx`):
 * the inspector drawn from the item (`RefitsInspector`), its one write bound (`useRefitWrites` →
 * `corpusRefits.settleRefit`), the map over the lake (`CorpusRefitMap`, the lake read once), and the
 * way into the bay's lake on the Body console.
 */
export function RefitsHandler({ item, locked, now }: CorpusHandlerProps) {
  // The registry hands this handler only `chordRefits` items (its one key).
  const refit = item as RefitsItem;
  const { pane, timeZone, linkFor } = useInspectorContext();
  const server = useRefitServer();
  const { decide, pending } = useRefitWrites(refit, server);
  const path = refitBodyPath(refit);
  return (
    <RefitsInspector
      item={refit}
      locked={locked}
      now={now}
      map={(show: RefitShow, height: number) => (
        <CorpusRefitMap
          lakeId={refit.body.id}
          height={height}
          words={MAP_WORDS}
          input={{
            drawn: refit.drawnOutline,
            refit: refit.refitOutline,
            shoreBefore: refit.shoreBefore,
            chords: refit.chords,
            show,
            labels: refitSceneLabels(refit, timeZone),
          }}
        />
      )}
      bodyLink={linkFor?.(path) ?? <a href={path}>{path}</a>}
      bodyLinkLabel={W.redrawInBody}
      onDecide={decide}
      pending={pending}
      pane={pane}
      {...(timeZone !== undefined ? { timeZone } : {})}
    />
  );
}
