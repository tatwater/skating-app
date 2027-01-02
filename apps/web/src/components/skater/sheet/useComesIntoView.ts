import { type MouseEvent, type RefObject, useEffect, useRef } from 'react';

/** As long as somebody takes to press again in the same place: nothing moves under them, and nothing new takes it. */
const SETTLE_MS = 500;
/** As far as a finger strays between two presses in one place, px. */
const SAME_PLACE_PX = 32;
/** What they'd be typing in, which stays where it is. */
const TYPING = 'input, textarea, select, [contenteditable="true"]';

/**
 * After the column has moved by itself, a press in the same place as the last is nobody's for a moment: what's
 * there now is something else. The keyboard's are its own. What it gives back ends it sooner.
 */
export function notAgainAt({ x, y }: { x: number; y: number }): () => void {
  const swallow = (e: globalThis.MouseEvent) => {
    if (e.detail === 0 || Math.hypot(e.clientX - x, e.clientY - y) > SAME_PLACE_PX) return;
    e.preventDefault();
    e.stopPropagation();
  };
  document.addEventListener('click', swallow, true);
  const end = () => {
    clearTimeout(timer);
    document.removeEventListener('click', swallow, true);
  };
  const timer = setTimeout(end, SETTLE_MS);
  return end;
}

/**
 * Brings what has just come up into view: `key` says which it is, and `null` that there's nothing new. It
 * waits for a finger to be up and a moment after, so nothing moves while they press, and leaves the column
 * alone while they're typing.
 *
 * What it gives back goes on the box that has come up (`onClickCapture`): a press in the first moment was
 * aimed at whatever was there before, so it isn't an answer. Nor is one in the same place as the last, for a
 * moment after the column has moved: what's there now is something else. The keyboard's are its own. With
 * `stays`, the box is one that may have been there all along, so only a press after it has moved is held back.
 * Where there's more of the box than the column shows, it's its start that is seen (`top`, which is at it).
 */
export function useComesIntoView(
  box: RefObject<HTMLElement | null>,
  key: string | null,
  { stays = false, top }: { stays?: boolean; top?: RefObject<HTMLElement | null> } = {},
): (e: MouseEvent) => void {
  const pointer = useRef({ down: false, at: Number.NEGATIVE_INFINITY, x: 0, y: 0 });
  const settledAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      pointer.current = { down: true, at: performance.now(), x: e.clientX, y: e.clientY };
    };
    const up = () => {
      pointer.current = { ...pointer.current, down: false, at: performance.now() };
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
    };
  }, []);
  const known = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const there = known.current !== null && known.current === box.current;
    known.current = box.current;
    if (key === null) return;
    if (!(stays && there)) settledAt.current = performance.now() + SETTLE_MS;
    let timer: ReturnType<typeof setTimeout>;
    let taken = () => {};
    const show = () => {
      const { down, at } = pointer.current;
      const left = at + SETTLE_MS - performance.now();
      if (down || left > 0) {
        timer = setTimeout(show, Math.max(left, 50));
        return;
      }
      if (document.activeElement?.matches(TYPING)) return;
      const was = box.current?.getBoundingClientRect().top;
      box.current?.scrollIntoView?.({ block: 'nearest' });
      top?.current?.scrollIntoView?.({ block: 'nearest' });
      if (box.current?.getBoundingClientRect().top === was) return;
      settledAt.current = performance.now() + SETTLE_MS;
      taken = notAgainAt(pointer.current);
    };
    show();
    return () => {
      clearTimeout(timer);
      taken();
    };
  }, [box, key, stays, top]);
  return (e) => {
    if (e.detail === 0 || performance.now() >= settledAt.current) return;
    e.preventDefault();
    e.stopPropagation();
  };
}
