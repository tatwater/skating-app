import { type ClipboardEvent, useLayoutEffect, useRef, useState } from 'react';

/**
 * **A capped box for words, as it fills.** The browser cuts a paste at the box's `maxLength` and says
 * nothing, so this counts what didn't fit, for `CharactersLeft` to say. And it keeps the end of what's
 * `around` the box (its count, its send button) in view while someone writes, in a window as short as
 * a phone's with its keyboard up.
 *
 * `around` goes on the element that holds the box and what's under it; `onPaste` on the box; `changed`
 * is called with each new value.
 */
export function useRoomToWrite<E extends HTMLElement = HTMLDivElement>(max: number) {
  const around = useRef<E>(null);
  const [cut, setCut] = useState(0);
  const [changes, setChanges] = useState(0);
  /** A paste the box hasn't taken yet: how long it is, and how much was there that it doesn't replace. */
  const pasting = useRef<{ length: number; kept: number } | null>(null);

  // After each change, once it's drawn.
  useLayoutEffect(() => {
    if (changes > 0 && around.current !== null) keepEndInView(around.current);
  }, [changes]);

  return {
    around,
    /** How many characters of the last paste didn't fit: 0 once anything else is typed. */
    cut,
    onPaste: (event: ClipboardEvent<HTMLElement>) => {
      const box = event.currentTarget as HTMLTextAreaElement;
      const length = event.clipboardData.getData('text').replace(/\r\n?/g, '\n').length;
      const kept = box.value.length - (box.selectionEnd - box.selectionStart);
      // A picture has no words, and the box takes nothing of it.
      if (length === 0) return;
      pasting.current = { length, kept };
      // The box takes it at once or not at all (the same words over themselves are no change): what's
      // typed later isn't this paste's.
      setTimeout(() => {
        pasting.current = null;
      });
      // A full box takes none of it, and has no change to tell.
      if (kept >= max) {
        pasting.current = null;
        setCut(length);
        setChanges((n) => n + 1);
      }
    },
    changed: (value: string) => {
      const paste = pasting.current;
      pasting.current = null;
      setCut(paste === null ? 0 : Math.max(0, paste.length - (value.length - paste.kept)));
      setChanges((n) => n + 1);
    },
  };
}

/**
 * Scrolls what `el` is in just far enough for its bottom edge, and never the other way. In a window
 * shorter than the box, someone changing its first line would have that scrolled away at each key: unless
 * they're at the end of the words, it stops at the top edge.
 */
function keepEndInView(el: HTMLElement) {
  let pane = el.parentElement;
  while (pane !== null && !/auto|scroll/.test(getComputedStyle(pane).overflowY)) {
    pane = pane.parentElement;
  }
  if (pane === null) return;
  // A phone's keyboard can lie over the page without the page being any shorter.
  const screen = window.visualViewport;
  const { top, bottom } = pane.getBoundingClientRect();
  const floor = Math.min(bottom, screen ? screen.offsetTop + screen.height : window.innerHeight);
  const box = el.getBoundingClientRect();
  const words = el.querySelector('textarea');
  const atEnd = words === null || words.selectionEnd === words.value.length;
  const under = Math.min(box.bottom + ROOM_UNDER_PX - floor, atEnd ? Infinity : box.top - top);
  if (under > 0) pane.scrollTop += under;
}

/** So the last line doesn't sit on the edge. */
const ROOM_UNDER_PX = 8;
