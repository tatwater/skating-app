import { useState } from 'react';
import { LinkChip } from '../../../inbox/blocks/LinkChip';
import { useInspectorContext } from '../../../inspector/inspectorContext';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import {
  CARMI_OUTLINE,
  CHAMPLAIN_OUTLINE,
  FAIRLEE_OUTLINE,
  MASCOMA_OUTLINE,
  MEMPHREMAGOG_OUTLINE,
  MOREY_OUTLINE,
} from '../../map/lakeCardFixtures';
import { type FoundLake, type LakeSearch, PlaceNamesInspector } from './PlaceNamesInspector';
import { LAKE_IDS } from './placeNamesFixtures';
import { type PlaceNameItem, placeItPath } from './placeNamesModel';
import { PLACE_NAME_WORDS as W } from './placeNameWords';

/**
 * Story support for the Place names handler (only stories import it): each lake card's outline the
 * board's real shore, *Another lake*'s search answered from a fixed list, and the handler as a board
 * story's registry draws it — the real inspector, writes that land.
 */

const OUTLINES: Record<string, GeoJSON.Polygon> = {
  [LAKE_IDS.champlain]: CHAMPLAIN_OUTLINE,
  [LAKE_IDS.carmi]: CARMI_OUTLINE,
  [LAKE_IDS.memphremagog]: MEMPHREMAGOG_OUTLINE,
  [LAKE_IDS.morey]: MOREY_OUTLINE,
  [LAKE_IDS.fairlee]: FAIRLEE_OUTLINE,
  [LAKE_IDS.mascoma]: MASCOMA_OUTLINE,
};

/** A lake card's outline in a story: the board's shore, or none on file. */
export const storyOutline = (id: string) => OUTLINES[id] ?? null;

/** The bodies *Another lake* finds in a story. */
const FOUND: readonly FoundLake[] = [
  { id: 'wbpleasant'.padEnd(32, '0'), name: 'Pleasant Lake', states: ['NH'] },
  { id: 'wbpleasantpond'.padEnd(32, '0'), name: 'Pleasant Pond', states: ['ME'] },
];

/** *Another lake* in a story: typing two letters finds the fixed bodies whose name holds them. */
export function useStorySearch(): LakeSearch {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  return {
    query,
    onQueryChange: setQuery,
    hits: q.length < 2 ? null : FOUND.filter((f) => f.name.toLowerCase().includes(q)),
  };
}

/** Board 4.7's inspector in a board story. */
export function StoryPlaceNames({ item, locked, now }: CorpusHandlerProps) {
  const { pane } = useInspectorContext();
  const search = useStorySearch();
  const path = placeItPath(item as PlaceNameItem);
  return (
    <PlaceNamesInspector
      item={item as PlaceNameItem}
      {...(path !== null && {
        bodyLink: (
          <LinkChip link={<a href={path}>{path}</a>} label={W.placeItInBody} slot="open-in-body" />
        ),
      })}
      locked={locked}
      now={now}
      outlineOf={storyOutline}
      search={search}
      onDecide={async () => true}
      pending={null}
      pane={pane}
    />
  );
}
