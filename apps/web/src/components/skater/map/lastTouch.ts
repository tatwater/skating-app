/**
 * **What the person last did: pressed something, or moved the focus on.** The focus lands on a mark for reasons of
 * its own: a card that closes hands it back to the pin it was opened from, and nobody asked for that pin's
 * name over the map, or for the map to go there. `:focus-visible` can't tell them apart: a browser may say
 * yes to a focus a script gave.
 *
 * One for the page, since a mark's layer is taken down and put back as pages change.
 */
let last = { keyed: false, at: Number.NEGATIVE_INFINITY };
/** Where the mouse was last, and whether it has lain there since Tab was pressed. */
let mouse = { x: Number.NaN, y: Number.NaN, still: false };
let arrived = Number.NEGATIVE_INFINITY;
/** The window itself: whether another has the keys, and when this one last got them back. */
let away = false;
let back = Number.NEGATIVE_INFINITY;

/** How long after a press, or a page opening, the focus may still be that one's doing, ms. */
const SETTLED = 1500;

const moved = ({ clientX: x, clientY: y }: PointerEvent) => {
  if (x !== mouse.x || y !== mouse.y) mouse = { x, y, still: false };
};
const pressed = () => {
  last = { keyed: false, at: performance.now() };
  mouse.still = false;
};
const keyed = ({ key }: KeyboardEvent) => {
  if (key === 'Tab') {
    last = { keyed: true, at: performance.now() };
    mouse.still = true;
  }
  // These press or close something, and where the focus goes then is the page's doing. No other key moves it.
  else if (['Enter', ' ', 'Escape'].includes(key)) pressed();
};

// A browser gives the focus again to what had it, as its window comes back from behind another.
const left = () => {
  away = true;
  last = { ...last, keyed: false };
};
const returned = () => {
  away = false;
  back = performance.now();
};

let listening = 0;

/** Listens for as long as anything needs the answer. Returns how to stop. */
export function watchTouch(): () => void {
  listening += 1;
  if (listening === 1) {
    document.addEventListener('pointerdown', pressed, true);
    document.addEventListener('pointerup', pressed, true);
    document.addEventListener('pointermove', moved, true);
    document.addEventListener('keydown', keyed, true);
    window.addEventListener('blur', left);
    window.addEventListener('focus', returned);
  }
  return () => {
    listening -= 1;
    if (listening > 0) return;
    document.removeEventListener('pointerdown', pressed, true);
    document.removeEventListener('pointerup', pressed, true);
    document.removeEventListener('pointermove', moved, true);
    document.removeEventListener('keydown', keyed, true);
    window.removeEventListener('blur', left);
    window.removeEventListener('focus', returned);
    away = false;
  };
}

/** Another page was opened, by the browser's own Back too: what it does with the focus is its own, until the next Tab. */
export function pageArrived(): void {
  arrived = performance.now();
  last = { ...last, keyed: false };
}

/** Whether the focus that has just landed only came back with the window, and not by Tab since. */
export const cameWithWindow = (): boolean =>
  !last.keyed && (away || performance.now() - back <= SETTLED);

/** Whether the focus that has just landed was moved there by Tab. */
export const focusedByKey = (): boolean => last.keyed;

/**
 * Whether the mouse has lain still since Tab was pressed: a mark it has come onto or off then slid under it as the
 * map moved, and nobody pointed at it.
 */
export const mouseLiesStill = (at: { clientX: number; clientY: number }): boolean =>
  mouse.still && at.clientX === mouse.x && at.clientY === mouse.y;

/**
 * Whether somebody went there: by Tab, or by a screen reader, which has neither a key nor a press to show
 * for it, but doesn't come right after one.
 */
export function wentThere(): boolean {
  const now = performance.now();
  return last.keyed || (now - last.at > SETTLED && now - arrived > SETTLED && !cameWithWindow());
}
