import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

import { InboxMapStill } from '../../../inbox/map/InboxMap';
import { useInspectorContext } from '../../../inspector/inspectorContext';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { HEAD_MAP_MAX_ZOOM } from '../../map/CorpusHeadMap';
import { RefitMapBand } from '../../map/RefitMap';
import { type RefitShow, refitMapScene } from '../../map/refitScene';
import { STORY_AERIAL_RANGE, STORY_ZONE } from '../CorpusInspectorStory';
import { RefitsInspector } from './RefitsInspector';
import { MAP_WORDS, refitSceneLabels } from './refitParts';
import { WINNIPESAUKEE_OUTLINE } from './refitsFixtures';
import { type RefitsItem, refitBodyPath } from './refitsModel';
import { REFIT_WORDS as W } from './refitWords';

/**
 * Story support for the Chord re-fits handler (only stories import it): the map as a still over the
 * board's real shore (Lake Winnipesaukee's southern shore for Alton Bay; a bay alone elsewhere), and
 * the handler as a board story's registry draws it — the real inspector, the still for the map,
 * writes that land.
 */

/** The re-fit's map as a still, at its box's measured width. */
export function StillRefitMap({
  item,
  show,
  height,
}: {
  item: RefitsItem;
  show: RefitShow;
  height: number;
}) {
  const view = refitMapScene({
    lake: item.body.name === 'Lake Winnipesaukee' ? WINNIPESAUKEE_OUTLINE : null,
    drawn: item.drawnOutline,
    refit: item.refitOutline,
    shoreBefore: item.shoreBefore,
    chords: item.chords,
    show,
    labels: refitSceneLabels(item, STORY_ZONE),
  });
  return (
    <RefitMapBand
      view={view}
      height={height}
      words={MAP_WORDS}
      renderMap={(v) => (
        <Measured>
          {(width) => (
            <InboxMapStill
              view={v}
              width={width}
              height={height}
              aerial
              aerialRange={STORY_AERIAL_RANGE}
              maxZoom={HEAD_MAP_MAX_ZOOM}
            />
          )}
        </Measured>
      )}
    />
  );
}

/** Its box's width, measured (and re-measured as it changes). */
function Measured({ children }: { children: (width: number) => ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const read = () => setWidth(el.clientWidth);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="w-full">
      {width > 0 && children(width)}
    </div>
  );
}

/** Board 4.6's inspector in a board story, its map a still. */
export function StoryRefits({
  item,
  locked,
  now,
  initiallyExpanded = false,
}: CorpusHandlerProps & { initiallyExpanded?: boolean }) {
  const { pane } = useInspectorContext();
  const refit = item as RefitsItem;
  const path = refitBodyPath(refit);
  return (
    <RefitsInspector
      item={refit}
      locked={locked}
      now={now}
      map={(show, height) => <StillRefitMap item={refit} show={show} height={height} />}
      bodyLink={<a href={path}>{path}</a>}
      bodyLinkLabel={W.redrawInBody}
      onDecide={async () => true}
      pending={null}
      pane={pane}
      timeZone={STORY_ZONE}
      initiallyExpanded={initiallyExpanded}
    />
  );
}

/** Board 4.6's `?map=1`: the inspector with the viewer open. */
export const StoryRefitsExpanded = (props: CorpusHandlerProps) => (
  <StoryRefits {...props} initiallyExpanded />
);
