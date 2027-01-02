import { useLayoutEffect, useState } from 'react';

import { useEntryKey } from './panelNavigation';

/**
 * What a card's scroller was called on each history entry it was open at, this page load. **The entry and the
 * card**, for the page being left is still up as the address becomes the next one's: kept by the entry alone,
 * a hazard gone back from wrote over the report's, which then opened at its top.
 */
const openings = new Map<string, string>();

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
 * `frame` is which of the two it's in: a report's full map, gone to from its drawer, is opened anew.
 * `lake` is a lake itself, whose scrollers have names of their own (`LakeTabs`): this is for its height.
 * `leaving`: closed already and still sliding out, so this entry is another page's.
 */
export function useOpeningName(
  frame: 'card' | 'drawer' | 'lake',
  returnKey: string,
  leaving = false,
): string {
  const entry = useEntryKey();
  const card = `${frame}:${returnKey}`;
  const [opening, setOpening] = useState(() => openingAt(entry, card));
  const mine = leaving || opening.card === card ? opening : openingAt(entry, card);
  if (mine !== opening) setOpening(mine);
  useLayoutEffect(() => {
    if (!leaving) openings.set(at(entry, mine.card), mine.name);
  }, [entry, mine, leaving]);
  return mine.name;
}

const at = (entry: string, card: string) => `${entry} ${card}`;

function openingAt(entry: string, card: string) {
  return { card, name: openings.get(at(entry, card)) ?? `panel:${card}:${entry}` };
}
