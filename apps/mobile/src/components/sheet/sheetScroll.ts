import { createContext, type RefObject, useContext, useEffect, useRef } from 'react';
import type { TamaguiElement } from 'tamagui';

interface Column {
  /** Brings the start of something in the sheet back under its tabs, where it has gone off the top. */
  show: (box: TamaguiElement | null) => void;
  /** How far down it is. */
  at: () => number;
  /** How long since a finger was on it, in ms: none while one is. */
  untouched: () => number;
}
export const SheetScroll = createContext<Column>({
  show: () => {},
  at: () => 0,
  untouched: () => Number.POSITIVE_INFINITY,
});

/**
 * For a question with one card after another in it: the next one (`key`) starts at its start, and not as far
 * down as they had gone in the last.
 */
export function useStartsAtItsStart(
  box: RefObject<TamaguiElement | null>,
  key: string | null,
): void {
  const { show } = useContext(SheetScroll);
  const was = useRef(key);
  useEffect(() => {
    const before = was.current;
    was.current = key;
    if (key !== null && before !== null && before !== key) show(box.current);
  }, [key, box, show]);
}

/** As long as somebody takes to press again in the same place, which nothing moves from under them. */
const SETTLE_MS = 500;

/**
 * For a line that has just come up (`key`, and `null` for none) at the start of what was pressed in. It waits for
 * the finger to be up and a moment after, and stays away once they've scrolled.
 */
export function useShowsItself(box: RefObject<TamaguiElement | null>, key: string | null): void {
  const { show, at, untouched } = useContext(SheetScroll);
  useEffect(() => {
    if (key === null) return;
    const from = at();
    let timer: ReturnType<typeof setTimeout>;
    const settle = (left: number) => {
      timer = setTimeout(() => {
        const still = SETTLE_MS - untouched();
        if (still > 0) settle(still);
        else if (Math.abs(at() - from) < 1) show(box.current);
      }, left);
    };
    settle(SETTLE_MS);
    return () => clearTimeout(timer);
  }, [key, box, show, at, untouched]);
}
