import { haversineMeters, type LatLng, launchesHereWords, launchesToList } from '@skating/core';
import { create } from 'zustand';

/**
 * The put-in a tap on the map asked Getting there to show, by where it is (the map's pins carry no
 * id). Set as the map goes there and taken by the tab once its card is drawn; not in the address,
 * which says only which tab.
 */
export const usePutInAsked = create<{ at: LatLng | null }>(() => ({ at: null }));

export function askForPutIn(at: LatLng): void {
  usePutInAsked.setState({ at: { lat: at.lat, lng: at.lng } });
}

/** A pin and its card come from the same row, so they're the same spot but for rounding. */
const SAME_SPOT_M = 5;

/** The put-in standing where one was asked for. */
export function putInAt<P extends { coord: LatLng }>(
  putIns: readonly P[],
  at: LatLng,
): P | undefined {
  return putIns.find((p) => haversineMeters(p.coord, at) <= SAME_SPOT_M);
}

/**
 * Does Getting there have a card for this one? The map marks every spot skaters' reports say they got on at,
 * and the tab draws those only where the lake has no launch of its own; a bay open on the page leaves out the
 * launches outside it. So the map can mark a put-in the tab has nothing to say of.
 */
export function hasPutInCard(
  access:
    | { putIns: readonly { id: string; sameAs?: string; ownThings?: true; coord: LatLng }[] }
    | undefined,
  putIn: { coord: LatLng; source: string },
): boolean {
  if (access === undefined) return false;
  return access.putIns.length === 0
    ? putIn.source === 'derived'
    : putInAt(launchesToList(access.putIns), putIn.coord) !== undefined;
}

/** What the map says of one that stands for several. It knows of those the lake's answer has, as their cards do. */
export function togetherAt(
  access:
    | { putIns: readonly { sameAs?: string; launchesHere?: number; coord: LatLng }[] }
    | undefined,
  putIn: { coord: LatLng },
): { together?: string } {
  const at = putInAt(
    (access?.putIns ?? []).filter((p) => p.sameAs === undefined),
    putIn.coord,
  );
  const together = at && launchesHereWords(at);
  return together === undefined ? {} : { together };
}

/** How long a card asked for is kept in place while the ones above it finish loading, ms. */
const HELD_MS = 4000;

/**
 * Brings `card` into view and keeps it there while its list still grows (photos and alerts land after
 * their cards), until the skater does anything of their own. Returns the way to let go early.
 */
export function holdInView(card: HTMLElement | null): () => void {
  if (!card) return () => {};
  const show = () => card.scrollIntoView?.({ block: 'start' });
  show();
  const list = card.parentElement;
  if (!list || typeof ResizeObserver === 'undefined') return () => {};
  const growth = new ResizeObserver(show);
  const own = ['pointerdown', 'wheel', 'keydown'] as const;
  const letGo = () => {
    clearTimeout(timer);
    growth.disconnect();
    for (const type of own) document.removeEventListener(type, letGo, true);
  };
  const timer = setTimeout(letGo, HELD_MS);
  growth.observe(list);
  for (const type of own) document.addEventListener(type, letGo, { capture: true, passive: true });
  return letGo;
}
