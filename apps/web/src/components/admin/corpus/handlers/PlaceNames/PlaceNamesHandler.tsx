import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { searchQueryArg } from '@skating/core';
import { useEffect, useState } from 'react';
import { LinkChip } from '../../../inbox/blocks/LinkChip';
import { useInspectorContext } from '../../../inspector/inspectorContext';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../../reads/consoleReads';
import type { CorpusHandlerProps } from '../../inspector/handlerRegistry';
import { embedOutline } from '../../map/headMapScene';
import { type FoundLake, PlaceNamesInspector } from './PlaceNamesInspector';
import { lakeChoices, type PlaceNameItem, placeItPath } from './placeNamesModel';
import { PLACE_NAME_WORDS as W } from './placeNameWords';
import { usePlaceNameServer, usePlaceNameWrites } from './usePlaceNameWrites';

/**
 * **The Place names handler** (board 4.7), registered for the `placeNames` lane (`register.tsx`): the
 * inspector drawn from the item (`PlaceNamesInspector`), its four writes bound
 * (`usePlaceNameWrites`), each lake card's outline (`waterBodies.get`, at most the item's eight
 * candidates and the lake it is on, GR25), and *Another lake*'s search over every body
 * (`waterBodies.searchByName`, bodies only, once typing rests).
 */

/** How long typing rests before *Another lake* asks the server (the palette's rest). */
const SEARCH_REST_MS = 150;
/** The most bodies *Another lake* lists. */
const SEARCH_HITS = 6;
/** The most lake cards whose outlines are read: the candidates' cap, the lake it is on, one found. */
const MAX_OUTLINES = 10;

type GetAnswer = { available: false } | { available: true; body: { polygon?: unknown } } | null;
type Hit = { waterBodyId: string; name: string; states: string[] };

/** `value`, once it has rested `ms` unchanged. */
function useResting(value: string, ms: number): string {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setRested(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return rested;
}

/** A card's outline from its read: loading, failed, or the shore (`null`: gone or none on file). */
export function outlineFrom(
  answer: Loadable<GetAnswer> | undefined,
): Loadable<GeoJSON.Polygon | GeoJSON.MultiPolygon | null> {
  if (answer === undefined || isFailed(answer)) return answer;
  if (answer === null || !answer.available) return null;
  return embedOutline(answer.body.polygon as never);
}

export function PlaceNamesHandler({ item, locked, now }: CorpusHandlerProps) {
  // The registry hands this handler only `placeNames` items (its one key).
  const name = item as PlaceNameItem;
  const { pane, linkFor } = useInspectorContext();
  const server = usePlaceNameServer();
  const { decide, pending } = usePlaceNameWrites(name, server);
  const [query, setQuery] = useState('');
  const [nameOf, setNameOf] = useState(name.id);
  // The lake *Another lake* found for this name: its card's outline is read with the rest.
  const [found, setFound] = useState<string | null>(null);
  // A new name starts its search afresh.
  if (nameOf !== name.id) {
    setNameOf(name.id);
    setQuery('');
    setFound(null);
  }
  const asked = searchQueryArg(useResting(query, SEARCH_REST_MS), SEARCH_HITS);
  const open = name.status === 'open' && name.decided === null;
  const choiceIds = lakeChoices(name).map((c) => c.id);
  const ids = [
    ...choiceIds,
    ...(found !== null && !choiceIds.includes(found) ? [found] : []),
  ].slice(0, MAX_OUTLINES);
  const specs = Object.fromEntries(
    ids.map((id, i) => [
      `l${i}`,
      read(api.waterBodies.get, { waterBodyId: id as Id<'waterBodies'> }),
    ]),
  );
  const { reads, retry } = useConsoleReadSet({
    ...specs,
    hits:
      open && asked !== 'skip'
        ? read(api.waterBodies.searchByName, { ...asked, bodiesOnly: true })
        : null,
  });
  const hitsRead = reads.hits as Loadable<Hit[]> | undefined;
  const hits: Loadable<FoundLake[]> | null =
    !open || asked === 'skip'
      ? null
      : hitsRead === undefined || isFailed(hitsRead)
        ? hitsRead
        : hitsRead.map((h) => ({ id: h.waterBodyId, name: h.name, states: h.states }));
  const path = placeItPath(name);
  return (
    <PlaceNamesInspector
      item={name}
      {...(path !== null && {
        bodyLink: (
          <LinkChip
            link={linkFor?.(path) ?? <a href={path}>{path}</a>}
            label={W.placeItInBody}
            slot="open-in-body"
          />
        ),
      })}
      locked={locked}
      now={now}
      outlineOf={(id) => {
        const i = ids.indexOf(id);
        return i < 0
          ? null
          : outlineFrom((reads as Record<string, unknown>)[`l${i}`] as Loadable<GetAnswer>);
      }}
      search={{ query, onQueryChange: setQuery, hits, onRetry: retry }}
      onFind={(lake) => setFound(lake.id)}
      onDecide={decide}
      pending={pending}
      pane={pane}
    />
  );
}
