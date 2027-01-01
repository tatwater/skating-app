import { type Ref, useCallback, useLayoutEffect, useRef } from 'react';

/** How long something has to have been there before a finger can press it, ms. */
export const SETTLED_MS = 500;

/** A click comes this soon after its finger lifts, a browser's wait for a second tap included, ms. */
const LIFTED_MS = 1000;

/**
 * When a finger last came down, anywhere on the page, and when it lifted: `null` once the last press was
 * something else's, or a scroll. One listener for the page, since a finger can be down before what it
 * lands on is there.
 */
let finger: { down: number; lifted: number | null } | null = null;
if (typeof document !== 'undefined') {
  const hear = (event: PointerEvent) => {
    if (event.type === 'pointerdown') {
      finger = event.pointerType === 'touch' ? { down: performance.now(), lifted: null } : null;
    } else if (event.pointerType === 'touch' && finger !== null) {
      if (event.type === 'pointercancel') finger = null;
      else finger.lifted = performance.now();
    }
  };
  for (const type of ['pointerdown', 'pointerup', 'pointercancel'] as const) {
    document.addEventListener(type, hear, true);
  }
}

/**
 * When the finger behind this click came down, or `null` when there was none: a mouse, a key, the page's
 * own, or a screen reader, whose press can count as a click with no pointer before it. That one is never
 * taken for the finger that last scrolled the page.
 */
function fingerBehind(event: MouseEvent): number | null {
  if (finger === null || event.detail === 0) return null;
  if (finger.lifted !== null && performance.now() - finger.lifted > LIFTED_MS) return null;
  return finger.down;
}

/**
 * **A tap means what was there when the finger came down.** Something that slides in under a finger,
 * or fills in where a loading block was, is under a second tap before anyone could have read it: a
 * double tap on a lake's name opened the lake, then pressed the button that landed there.
 *
 * The ref goes on the container. A finger's press on anything inside that wasn't there `SETTLED_MS`
 * before the finger came down is swallowed: not passed through to what's behind, just nothing. That
 * goes for one that came down on the page and up on what had arrived over it: a browser gives the
 * click to what is there as the finger lifts. A mouse and a keyboard are left alone, and so is a
 * finger's drag.
 *
 * `whole`: counted from the container's arrival alone, for a dialog or a sheet with a form in it, where
 * what a press brings is often what the next one is for. `ref`: the container's own, if it has one.
 */
export function useSettledPresses({
  whole = false,
  ref,
}: {
  whole?: boolean;
  ref?: Ref<HTMLElement> | undefined;
} = {}): (node: HTMLElement | null) => (() => void) | undefined {
  return useCallback(
    (node: HTMLElement | null) => {
      if (node === null) return undefined;
      const unsettle = settle(node, whole);
      const release = typeof ref === 'function' ? ref(node) : undefined;
      if (ref && typeof ref !== 'function') ref.current = node;
      return () => {
        unsettle();
        if (typeof release === 'function') release();
        else if (typeof ref === 'function') ref(null);
        else if (ref) ref.current = null;
      };
    },
    [whole, ref],
  );
}

/** Swallows what a finger pressed too soon, in `node`. */
function settle(node: HTMLElement, whole: boolean): () => void {
  const arrived = new WeakMap<Node, number>([[node, performance.now()]]);
  const observer = new MutationObserver((changes) => {
    const now = performance.now();
    for (const { addedNodes } of changes) for (const added of addedNodes) arrived.set(added, now);
  });
  if (!whole) observer.observe(node, { childList: true, subtree: true });

  const onClick = (event: MouseEvent) => {
    const down = fingerBehind(event);
    if (down === null) return;
    for (let el = event.target as Node | null; el !== null; el = el.parentNode) {
      const since = arrived.get(el);
      if (since !== undefined && down - since < SETTLED_MS) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (el === node) return;
    }
  };
  // Captured here, over the page's own handlers: React hears a click at the document.
  node.addEventListener('click', onClick, true);
  return () => {
    observer.disconnect();
    node.removeEventListener('click', onClick, true);
  };
}

/** A double click's second press comes within this of the first, at a system's slowest setting, ms. */
const DOUBLE_CLICK_MS = 1000;

/** What a dialog's root hands its `onOpenChange`, as far as this reads it. */
interface Change {
  reason: string;
  event?: Event | undefined;
  cancel: () => void;
}

interface Opens {
  open?: boolean | undefined;
  // biome-ignore lint/suspicious/noExplicitAny: each root's details carry its own reasons; `Change` is what's read here
  onOpenChange?: ((open: boolean, details: any) => void) | undefined;
}

/**
 * **The press that opened it never closes it.** A double tap on a card opens its sheet, and the second
 * tap lands on the scrim while the sheet is still on its way: taken for a press outside, it closed what
 * the first had just opened. Around a root's props: a finger's press on the scrim within `SETTLED_MS` of
 * the opening does nothing, nor does a double click's second. A press after that, a key and Back close it
 * as ever.
 */
export function useOpeningPress<Props extends Opens>(props: Props): Props {
  const { open, onOpenChange } = props;
  const openedAt = useRef(Number.NEGATIVE_INFINITY);
  useLayoutEffect(() => {
    if (open) openedAt.current = performance.now();
  }, [open]);
  const guarded = (next: boolean, details: Change) => {
    if (next) openedAt.current = performance.now();
    else if (isOpeningPress(details, openedAt.current)) {
      details.cancel();
      return;
    }
    onOpenChange?.(next, details);
  };
  return { ...props, onOpenChange: guarded };
}

function isOpeningPress({ reason, event }: Change, openedAt: number): boolean {
  if (reason !== 'outside-press' && reason !== 'close-press') return false;
  // No press behind it: a key on the close button, or the page's own.
  if (!(event instanceof MouseEvent) || event.detail === 0) return false;
  const down = fingerBehind(event);
  if (down !== null) return down - openedAt < SETTLED_MS;
  return event.detail > 1 && performance.now() - openedAt < DOUBLE_CLICK_MS;
}
