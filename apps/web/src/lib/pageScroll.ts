import type { AnyRouter } from '@tanstack/react-router';

/**
 * Where a page stands when it's opened, and when it's come back to.
 *
 * The router restores each history entry's scroll, but knows a scroller by its spot in the DOM
 * unless it's named (`data-scroll-restoration-id`), and carries every scroller it can still find on
 * to the next entry. One frame draws every page, so its scroller was always found: About opened as
 * far down as Latest had been read. A page's scroller is therefore **named for its page**
 * (`pageScrollName`): a new page has nothing to carry and starts at its top, while an overlay's
 * entry or a changed `?report=` is the same page, and keeps its place. A page that lists more than one
 * thing adds which to the name, and starts a new list at the top itself (`usePagePlace`, in Latest).
 *
 * The router also restores once, as the page draws, and these pages stream in after that: Back put
 * Latest at the top of an empty column. `keepPagePlaces` holds the named scrollers to their places
 * while the page fills, until it has settled or the skater moves it.
 */

/** The router's own attribute: what a scroller is known by, in place of its spot in the DOM. */
const NAME = 'data-scroll-restoration-id';

/** The frame's scroller, on the page at `pathname`, and which of its lists is showing if it has more. */
export const pageScrollName = (pathname: string, place = '') =>
  place === '' ? `page:${pathname}` : `page:${pathname}:${place}`;

/** A page still filling after this long is left where it is: the skater is reading by now. */
export const GIVE_UP_MS = 8000;
/** This long with nothing new drawn, and the page is in. */
export const SETTLED_MS = 1500;

/** The skater's hand on the page: from here on its place is theirs. */
const HANDS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/**
 * Sent to a scroller about to go to something the skater is to find in it (`focusEl`, once a report
 * closes). As good as their hand, on a page already at its place: put back there, it would leave the
 * focus on a card nobody can see. One still filling isn't there yet, and goes on to it.
 */
export const PAGE_TAKEN = 'page-taken';

/** Each named scroller's place, on one entry. */
type Places = ReadonlyMap<string, number>;

const named = () => [...document.querySelectorAll<HTMLElement>(`[${NAME}]`)];
const nameOf = (el: HTMLElement) => el.getAttribute(NAME) as string;

/** An entry's key: the router's own, new for every push and the same on Back. */
const keyOf = (location: { href: string; state: { __TSR_key?: string } }) =>
  location.state.__TSR_key ?? location.href;

/** The signed-out stage, whose reading pages are the ones with links to their own sections. */
const STAGE = '[data-slot="signed-out-stage"]';

/**
 * What an entry never seen before starts from: where the page it came from stood. A section's link
 * is the exception on the stage: its place is the section, which the router has just put it at. (The
 * browser makes that entry, not the router, so it has a new key each time, on Forward too.)
 */
function carried(from: Places | undefined, toSection: boolean): Places {
  if (!from || !toSection) return from ?? new Map();
  const onStage = new Set(
    named()
      .filter((el) => el.closest(STAGE))
      .map(nameOf),
  );
  return new Map([...from].filter(([name]) => !onStage.has(name)));
}

/** Holds each page's named scrollers to where its entry was left, as its content arrives. */
export function keepPagePlaces(router: AnyRouter): () => void {
  const left = new Map<string, Places>();
  /** What's being held to: a page left before it filled was still on its way there. */
  let holding: Places = new Map();
  let release = () => {};

  const leave = (from: Parameters<typeof keyOf>[0]) => {
    const places = new Map(named().map((el) => [nameOf(el), el.scrollTop]));
    for (const [name, top] of holding) places.set(name, top);
    left.set(keyOf(from), places);
    release();
  };

  const hold = (places: Places) => {
    release();
    if (places.size === 0) return;
    holding = places;
    const place = () => {
      for (const el of named()) {
        const top = places.get(nameOf(el));
        if (top !== undefined && el.scrollTop !== top) el.scrollTop = top;
      }
    };
    const giveUp = setTimeout(() => release(), GIVE_UP_MS);
    let settled = setTimeout(() => release(), SETTLED_MS);
    // Before the frame that draws what arrived, so the page is never seen at its top first.
    const filling = new MutationObserver(() => {
      clearTimeout(settled);
      settled = setTimeout(() => release(), SETTLED_MS);
      place();
    });
    const onHand = () => release();
    const onTaken = ({ target }: Event) => {
      if (target instanceof HTMLElement && target.scrollTop === places.get(nameOf(target)))
        release();
    };
    release = () => {
      release = () => {};
      holding = new Map();
      filling.disconnect();
      clearTimeout(giveUp);
      clearTimeout(settled);
      for (const hand of HANDS) window.removeEventListener(hand, onHand, true);
      window.removeEventListener(PAGE_TAKEN, onTaken, true);
    };
    for (const hand of HANDS) {
      window.addEventListener(hand, onHand, { capture: true, passive: true });
    }
    window.addEventListener(PAGE_TAKEN, onTaken, true);
    // A scroller's new name too: a page says which of its lists is showing once it has drawn.
    filling.observe(document.body, { childList: true, subtree: true, attributeFilter: [NAME] });
    place();
  };

  const stops = [
    router.subscribe('onBeforeLoad', ({ fromLocation }) => {
      if (fromLocation) leave(fromLocation);
    }),
    router.subscribe('onRendered', ({ fromLocation, toLocation }) => {
      const from = fromLocation && left.get(keyOf(fromLocation));
      // A new entry on the same page (an overlay's, a report opened over it) starts where it was.
      const toSection = toLocation.hash !== '' && toLocation.hash !== fromLocation?.hash;
      hold(left.get(keyOf(toLocation)) ?? carried(from, toSection));
    }),
  ];
  return () => {
    release();
    for (const stop of stops) stop();
  };
}
