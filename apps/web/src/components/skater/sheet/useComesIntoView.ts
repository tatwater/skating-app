import { type MouseEvent, type RefObject, useEffect, useRef } from 'react';

/** As long as somebody takes to press again in the same place: nothing moves under them, and nothing new takes it. */
const SETTLE_MS = 500;
/** What they'd be typing in, which stays where it is. */
const TYPING = 'input, textarea, select, [contenteditable="true"]';

/**
 * Brings what has just come up into view: `key` says which it is, and `null` that there's nothing new. It
 * waits for a finger to be up and a moment after, so nothing moves while they press, and leaves the column
 * alone while they're typing.
 *
 * What it gives back goes on the box that has come up (`onClickCapture`): a press in the first moment was
 * aimed at whatever was there before, so it isn't an answer. The keyboard's are its own.
 */
export function useComesIntoView(
  box: RefObject<HTMLElement | null>,
  key: string | null,
): (e: MouseEvent) => void {
  const pointer = useRef({ down: false, at: Number.NEGATIVE_INFINITY });
  const settledAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    const down = () => {
      pointer.current = { down: true, at: performance.now() };
    };
    const up = () => {
      pointer.current = { down: false, at: performance.now() };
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
  useEffect(() => {
    if (key === null) return;
    settledAt.current = performance.now() + SETTLE_MS;
    let timer: ReturnType<typeof setTimeout>;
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
      if (box.current?.getBoundingClientRect().top !== was)
        settledAt.current = performance.now() + SETTLE_MS;
    };
    show();
    return () => clearTimeout(timer);
  }, [box, key]);
  return (e) => {
    if (e.detail === 0 || performance.now() >= settledAt.current) return;
    e.preventDefault();
    e.stopPropagation();
  };
}
