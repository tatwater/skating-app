import { type FocusEvent, type PointerEvent, useRef } from 'react';

/**
 * The first focus of a box that already holds words (an edit's, or some left half written) goes after
 * them, where the writing goes on: the browser puts it before the first. A press in the words is the
 * person's own choice of place.
 */
export function useCaretAtEnd() {
  /** The box it was done for: one drawn again, in a dialog opened again, is another. */
  const placed = useRef<EventTarget | null>(null);
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      placed.current = event.currentTarget;
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      const box = event.currentTarget as HTMLTextAreaElement;
      if (placed.current === box) return;
      placed.current = box;
      box.setSelectionRange(box.value.length, box.value.length);
      box.scrollTop = box.scrollHeight;
    },
  };
}
