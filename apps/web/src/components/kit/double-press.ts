import { useCallback, useLayoutEffect } from 'react';

/** Two presses this close in time and in place are one double press: ms, and px. The system's own are near these. */
export const DOUBLE_PRESS_MS = 500;
export const DOUBLE_PRESS_PX = 30;

/** A click comes this soon after its press lifts, a browser's wait for a second tap included, ms. */
const LIFTED_MS = 1000;

/** A press of a mouse, a pen or a finger, by the browser's own clock: when it happened, not when it was heard. */
interface Press {
  at: number;
  x: number;
  y: number;
  lifted: number | null;
  /** Made on a sheet still on its way in. */
  early: boolean;
}

/** The last press on the page. `null` once a key has been pressed since, or a finger's has become a scroll. */
let last: Press | null = null;
/** The press by which a sheet or a question last opened or closed. `null` when it wasn't by one. */
let turner: Press | null = null;
/** What has come up inside an open drawer since it opened, and the press before it came. */
const broughtBy = new WeakMap<Node, Press>();

const isSecondOf = (press: Press, first: Press) =>
  press === first ||
  (press.at - first.at < DOUBLE_PRESS_MS &&
    Math.hypot(press.x - first.x, press.y - first.y) < DOUBLE_PRESS_PX);

/** The press behind this event. None: a key, the page's own, or a screen reader, whose click can be counted too. */
function pressBehind(event: MouseEvent): Press | null {
  if (last === null || (event.type === 'click' && event.detail === 0)) return null;
  const late = last.lifted !== null && event.timeStamp - last.lifted > LIFTED_MS;
  return late ? null : last;
}

/** On whatever comes in from an edge (by `translate`), whatever it calls its slot. */
export const SLIDES_IN = { 'data-slides-in': '' } as const;

/**
 * Whether this is a sheet still sliding in, or what's round it. Nothing in it is where it will be: a press
 * aimed at a button lands beside the sheet, or on whatever is going by. Everything a sheet puts on the page is
 * in one portal: itself, its scrim, and Base UI's own ground under that, which reaches over the bars round the
 * page. One on its way out passes presses to the page.
 */
function comingIn(target: EventTarget | null): boolean {
  const sheet = (target as Element | null)
    ?.closest?.('[data-base-ui-portal]')
    ?.querySelector(':scope > * > [data-slides-in]');
  if (!sheet) return false;
  return (
    sheet.hasAttribute('data-starting-style') ||
    (sheet.getAnimations?.() ?? []).some(
      (each) => (each as CSSTransition).transitionProperty === 'translate',
    )
  );
}

function broughtUnder(press: Press, target: EventTarget | null): boolean {
  if (press.early || (turner !== null && isSecondOf(press, turner))) return true;
  for (let el = target as Node | null; el instanceof Element; el = el.parentNode) {
    const by = broughtBy.get(el);
    if (by !== undefined && isSecondOf(press, by)) return true;
  }
  return false;
}

/**
 * **A double press is one press.** A double tap on a card opens its report, and the second tap lands on
 * whatever has come up under the finger: the scrim, which closed it again, or a button nobody had read. One
 * on the scrim closes it, and the second lands on the page that was under it. So a press close behind the one
 * that opened or closed something, in time and in place, is nothing, whatever it's on. Anything else works at
 * once: a press anywhere else, a key, a screen reader's press. Except on a sheet that's still sliding in,
 * where a press is nothing wherever it is, until the sheet has stopped.
 *
 * Heard here before anything else on the page hears it, so there's one rule for the scrim, a button and a
 * link. Only the press: a finger's drag is a drag from the start. It's told by the presses' own times, since
 * a slow phone is often still drawing what the first one opened when the second comes.
 */
if (typeof document !== 'undefined') {
  const hear = (event: PointerEvent) => {
    const { timeStamp: at, clientX: x, clientY: y } = event;
    if (event.type === 'pointerdown') {
      // At no place in particular, it's a screen reader's or a script's.
      last = x === 0 && y === 0 ? null : { at, x, y, lifted: null, early: comingIn(event.target) };
    } else if (event.type === 'pointercancel') last = null;
    else if (last !== null) last.lifted = at;
  };
  for (const type of ['pointerdown', 'pointerup', 'pointercancel'] as const) {
    document.addEventListener(type, hear, true);
  }
  document.addEventListener(
    'keydown',
    () => {
      last = null;
    },
    true,
  );
  const hold = (event: MouseEvent) => {
    const press = pressBehind(event);
    if (press === null || !broughtUnder(press, event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  // A mouse's press picks a word and opens a select before it's a click.
  for (const type of ['mousedown', 'click'] as const) document.addEventListener(type, hold, true);
}

interface Opens {
  open?: boolean | undefined;
  // biome-ignore lint/suspicious/noExplicitAny: each root's details are its own, and only passed on
  onOpenChange?: ((open: boolean, details: any) => void) | undefined;
}

const turned = () => {
  turner = last;
};

/** Around the props of a sheet's or a question's root: notes the press it opens by, and the one it closes by. */
export function useDoublePress<Props extends Opens>(props: Props): Props {
  const { open, onOpenChange } = props;
  useLayoutEffect(() => {
    if (!open) return;
    turned();
    return turned;
  }, [open]);
  if (open !== undefined) return props;
  // One nobody holds open says so itself.
  return {
    ...props,
    onOpenChange: (next: boolean, details: unknown) => {
      turned();
      onOpenChange?.(next, details);
    },
  };
}

/** The ref of a drawer, which stays open as what's in it changes: a lake in the place of a list of them. */
export function useArrivals(): (node: HTMLElement | null) => (() => void) | undefined {
  return useCallback((node: HTMLElement | null) => {
    if (node === null) return undefined;
    const observer = new MutationObserver((changes) => {
      if (last === null) return;
      for (const { addedNodes } of changes)
        for (const added of addedNodes) broughtBy.set(added, last);
    });
    observer.observe(node, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
}
