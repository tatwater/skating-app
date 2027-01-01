/**
 * **What the person last did: pressed something, or moved the focus on.** The focus lands on a mark for reasons of
 * its own: a card that closes hands it back to the pin it was opened from, and nobody asked for that pin's
 * name over the map, or for the map to go there. `:focus-visible` can't tell them apart: a browser may say
 * yes to a focus a script gave.
 *
 * One for the page, since a mark's layer is taken down and put back as pages change.
 */
let last = { keyed: false, at: Number.NEGATIVE_INFINITY };
let arrived = Number.NEGATIVE_INFINITY;

/** How long after a press, or a page opening, the focus may still be that one's doing, ms. */
const SETTLED = 1500;

const pressed = () => {
  last = { keyed: false, at: performance.now() };
};
const keyed = ({ key }: KeyboardEvent) => {
  if (key === 'Tab') last = { keyed: true, at: performance.now() };
  // These press or close something, and where the focus goes then is the page's doing. No other key moves it.
  else if (['Enter', ' ', 'Escape'].includes(key)) pressed();
};

let listening = 0;

/** Listens for as long as anything needs the answer. Returns how to stop. */
export function watchTouch(): () => void {
  listening += 1;
  if (listening === 1) {
    document.addEventListener('pointerdown', pressed, true);
    document.addEventListener('pointerup', pressed, true);
    document.addEventListener('keydown', keyed, true);
  }
  return () => {
    listening -= 1;
    if (listening > 0) return;
    document.removeEventListener('pointerdown', pressed, true);
    document.removeEventListener('pointerup', pressed, true);
    document.removeEventListener('keydown', keyed, true);
  };
}

/** Another page was opened: what it does with the focus is its own. */
export function pageArrived(): void {
  arrived = performance.now();
}

/** Whether the focus that has just landed was moved there by Tab. */
export const focusedByKey = (): boolean => last.keyed;

/**
 * Whether somebody went there: by Tab, or by a screen reader, which has neither a key nor a press to show
 * for it, but doesn't come right after one.
 */
export function wentThere(): boolean {
  const now = performance.now();
  return last.keyed || (now - last.at > SETTLED && now - arrived > SETTLED);
}
