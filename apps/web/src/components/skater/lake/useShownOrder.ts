import { inShownOrder, keepOrder } from '@skating/core';
import { useEffect, useRef } from 'react';

/**
 * A list in the order it was first shown in, for as long as it's open (D757): an answer, or the lake's news,
 * never moves a row somebody may be about to press. What comes in later goes at the end. Opened again, or on
 * another `place`, it's in the order it's given.
 */
export function useShownOrder<T>(
  items: readonly T[],
  idOf: (item: T) => string,
  place: string,
): T[] {
  const shown = useRef<{ place: string; ids: readonly string[] }>({ place, ids: [] });
  const was = shown.current.place === place ? shown.current.ids : [];
  const ordered = inShownOrder(items, was, idOf);
  useEffect(() => {
    // One that's gone keeps its place, in case it's back.
    shown.current = { place, ids: keepOrder(was, ordered.map(idOf)) };
  });
  return ordered;
}
