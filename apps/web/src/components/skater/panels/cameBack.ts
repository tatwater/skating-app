import { useLayoutEffect, useRef } from 'react';

import { useEntryKey } from './panelNavigation';

/** The link last followed out of a card, and the history entry it was followed from. */
let left: { entry: string; link: string } | null = null;

/**
 * For a link out of a card that's come back to (a report's full map, a hazard in it): Back, focus is on the
 * link that led away, so Tab goes on from there. `link` is its name on its page.
 */
export function useCameBack(link: string) {
  const ref = useRef<HTMLAnchorElement>(null);
  const entry = useEntryKey();
  const cameTo = useRef({ entry, link });
  useLayoutEffect(() => {
    if (left?.entry !== cameTo.current.entry || left.link !== cameTo.current.link) return;
    left = null;
    const el = ref.current;
    const active = document.activeElement;
    // Nobody has gone on to anything else: focus is on the page, or on the card as it opened.
    if (el && (active === null || active.contains(el))) el.focus({ preventScroll: true });
  }, []);
  const onClick = () => {
    left = { entry, link };
  };
  return { ref, onClick };
}
