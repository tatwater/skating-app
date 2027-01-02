import { useLayoutEffect, useState } from 'react';

import { useEntryKey } from './panelNavigation';

/** What a card's scroller was called on each history entry it was open at, this page load. */
const openings = new Map<string, { returnKey: string; name: string }>();

/**
 * What the router knows a card's scroller by, in a page's drawer or over its lake: **this opening of this
 * card**, its own on every entry it stays open at, so Back (from a report's map, or from a hazard pressed
 * in it) finds it where it was read to. A phone's sheet keeps its height by it too (`PhoneLakeSheet`).
 *
 * Unnamed, the scroller is known by its spot in the DOM, which is every card's. Latest opens a card
 * without moving the page (`resetScroll: false`), so the place the last card was read to was carried to
 * the next one's entry unseen, and put there on Back: part-way down a report nobody had scrolled. Over a
 * lake it was put back before the report had come, and stayed at the top. The card's own name wouldn't do
 * either, as the same report opened again is at its top.
 *
 * `leaving`: closed already and still sliding out, so this entry is another page's.
 */
export function useOpeningName(returnKey: string, leaving = false): string {
  const entry = useEntryKey();
  const [opening, setOpening] = useState(() => openingAt(entry, returnKey));
  const mine = leaving || opening.returnKey === returnKey ? opening : openingAt(entry, returnKey);
  if (mine !== opening) setOpening(mine);
  useLayoutEffect(() => {
    if (!leaving) openings.set(entry, mine);
  }, [entry, mine, leaving]);
  return mine.name;
}

function openingAt(entry: string, returnKey: string) {
  const known = openings.get(entry);
  return known?.returnKey === returnKey
    ? known
    : { returnKey, name: `panel:${returnKey}:${entry}` };
}
