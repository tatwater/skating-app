import { type MouseEvent, useEffect, useLayoutEffect, useRef } from 'react';

/**
 * How long after a button takes the place of another a finger has to land to press it: past the second
 * half of a double tap, short of a person reading it and pressing on purpose.
 */
export const POST_SETTLE_MS = 600;

/**
 * **A press that was meant for what's there now.** A foot whose buttons change under a finger (Done
 * becomes Post, Post becomes the question's answers) would take the second half of a double tap on the one
 * for an answer to the other. That press is ignored rather than the button disabled, so it can still be
 * reached. What counts is when the finger landed, not when a busy page got around to the press, and when
 * the button could be seen, not when it was asked for: until it's drawn, no finger was meant for it.
 *
 * `inFoot` names what's there; `guarded` is whether it's something to hold back a stray press from.
 */
export function useMeantPress(inFoot: string, guarded: boolean) {
  const shownAt = useRef(Number.NEGATIVE_INFINITY);
  const landedAt = useRef<number | null>(null);
  const was = useRef(inFoot);
  useLayoutEffect(() => {
    const swapped = was.current !== inFoot && guarded;
    was.current = inFoot;
    if (!swapped) return;
    shownAt.current = Number.POSITIVE_INFINITY;
    requestAnimationFrame(() => {
      shownAt.current = performance.now();
    });
  }, [inFoot, guarded]);
  useEffect(() => {
    // Anywhere on the page: the finger may have come down on the last button, before this one was there.
    const land = (event: PointerEvent) => {
      landedAt.current = event.timeStamp;
    };
    // Each press answers for itself: after its click, the next with no finger seen goes by its own time.
    const lift = () => {
      landedAt.current = null;
    };
    window.addEventListener('pointerdown', land, true);
    window.addEventListener('click', lift);
    return () => {
      window.removeEventListener('pointerdown', land, true);
      window.removeEventListener('click', lift);
    };
  }, []);
  return (act: () => void) => (event: MouseEvent) => {
    // A key or a screen reader's press has no finger behind it, and is always meant.
    const pressed = event.detail === 0 ? null : (landedAt.current ?? event.timeStamp);
    if (pressed === null || pressed >= shownAt.current + POST_SETTLE_MS) act();
  };
}
