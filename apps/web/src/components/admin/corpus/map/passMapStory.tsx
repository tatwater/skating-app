import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

import { InboxMapStill } from '../../inbox/map/InboxMap';
import { STORY_AERIAL_RANGE } from '../handlers/CorpusInspectorStory';
import { HEAD_MAP_MAX_ZOOM } from './CorpusHeadMap';
import type { PassMapWords } from './PassShapeMap';
import { type PassMapInput, passMapScene } from './passMapScene';
import { RefitMapBand } from './RefitMap';

/**
 * Story support for the Pre-Season Pass's head maps (only stories import it): the shape over its lake
 * and the summer aerial as a still (the automated browser loads no tiles), at its box's width.
 */
export function StillPassMap({
  input,
  height,
  words,
}: {
  input: PassMapInput;
  height: number;
  words: PassMapWords;
}) {
  return (
    <RefitMapBand
      view={passMapScene(input)}
      height={height}
      words={words}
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
