import { createContext, type RefObject, useContext, useEffect, useRef } from 'react';
import type { TamaguiElement } from 'tamagui';

/** Brings the start of something in the sheet back under its tabs, where it has gone off the top. */
export const SheetScroll = createContext<(box: TamaguiElement | null) => void>(() => {});

/**
 * For a question with one card after another in it: the next one (`key`) starts at its start, and not as far
 * down as they had gone in the last.
 */
export function useStartsAtItsStart(
  box: RefObject<TamaguiElement | null>,
  key: string | null,
): void {
  const show = useContext(SheetScroll);
  const was = useRef(key);
  useEffect(() => {
    const before = was.current;
    was.current = key;
    if (key !== null && before !== null && before !== key) show(box.current);
  }, [key, box, show]);
}

/** As long as somebody takes to press again in the same place, which nothing moves from under them. */
const SETTLE_MS = 500;

/** For a line that has just come up (`key`, and `null` for none) at the start of what was pressed in. */
export function useShowsItself(box: RefObject<TamaguiElement | null>, key: string | null): void {
  const show = useContext(SheetScroll);
  useEffect(() => {
    if (key === null) return;
    const timer = setTimeout(() => show(box.current), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [key, box, show]);
}
