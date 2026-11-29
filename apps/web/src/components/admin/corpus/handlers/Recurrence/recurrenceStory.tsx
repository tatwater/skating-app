import { useInspectorContext } from '../../../inspector/inspectorContext';
import { isTaskView } from '../../corpusTypes';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { CRYSTAL_OUTLINE, MASCOMA_OUTLINE } from '../../map/passMapFixtures';
import { PATTERN_MIN_SPAN_M } from '../../map/passMapScene';
import { StillPassMap } from '../../map/passMapStory';
import { STORY_ZONE } from '../CorpusInspectorStory';
import { RECURRENCE_MAP_WORDS } from './RecurrenceHandler';
import { RecurrenceInspector } from './RecurrenceInspector';
import { patternBodyPath, type RecurrenceItem } from './recurrenceModel';
import { RECURRENCE_WORDS as W } from './recurrenceWords';

/**
 * Story support for the Recurrence handler (only stories import it): the head map as a still over the
 * pattern's real shore, and the handler as a board story's registry draws it — the real inspector,
 * the still for the map, writes that land.
 */

/** The fixtures' lakes by name: the shore a still draws. */
const SHORES: Record<string, GeoJSON.Polygon> = {
  'Mascoma Lake': MASCOMA_OUTLINE,
  'Crystal Lake': CRYSTAL_OUTLINE,
};

export function StillRecurrenceMap({ item, height }: { item: RecurrenceItem; height: number }) {
  return (
    <StillPassMap
      height={height}
      words={RECURRENCE_MAP_WORDS}
      input={{
        lake: isTaskView(item) ? (SHORES[item.lake] ?? null) : null,
        shape: item.representative?.rings ?? null,
        label: W.shapeItWouldKeep,
        minSpan: PATTERN_MIN_SPAN_M,
      }}
    />
  );
}

/** Board 4.8's inspector in a board story, its map a still. */
export function StoryRecurrence({ item, locked, now }: CorpusHandlerProps) {
  const { pane } = useInspectorContext();
  const pattern = item as RecurrenceItem;
  const path = isTaskView(pattern) ? patternBodyPath(pattern.body.id) : null;
  return (
    <RecurrenceInspector
      item={pattern}
      locked={locked}
      now={now}
      map={(height) => <StillRecurrenceMap item={pattern} height={height} />}
      {...(path !== null && { bodyLink: <a href={path}>{path}</a>, bodyLinkLabel: W.openInBody })}
      onDecide={async () => true}
      pending={null}
      pane={pane}
      timeZone={STORY_ZONE}
    />
  );
}
