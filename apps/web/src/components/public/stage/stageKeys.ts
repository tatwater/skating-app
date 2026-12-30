import { type RefObject, useEffect } from 'react';

const OPEN =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-modal="true"]';
/** A toast is a dialog by role too, but it lies beside the page and asks nothing of it. */
const TOAST = '[data-slot="toast"]';
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/** What Space presses. The other keys do nothing on one, so they still scroll the page. */
const PRESSABLE = 'a, button, summary, [role="button"]';
/** What moves by the arrows itself: a list, tabs, a slider, a button whose menu they open. */
const ARROWED = [
  ...['menu', 'menubar', 'listbox', 'tablist', 'radiogroup', 'tree', 'grid', 'toolbar'],
  ...['slider', 'spinbutton', 'combobox', 'scrollbar'],
]
  .map((role) => `[role="${role}"]`)
  .concat(
    ['menu', 'true', 'listbox', 'tree', 'grid'].map((kind) => `[aria-haspopup="${kind}"]`),
    'audio, video',
  )
  .join(', ');

/** Something is open over the page, and its keys are its own to answer. */
const openOver = () => [...document.querySelectorAll(OPEN)].some((el) => !el.closest(TOAST));

const plain = (event: KeyboardEvent) =>
  !event.defaultPrevented &&
  !event.isComposing &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey;

const scrolls = (el: HTMLElement | null) => el !== null && el.scrollHeight > el.clientHeight;

/** How far a key moves a page `height` tall; `null` for a key that doesn't scroll. */
export function scrollStep(key: string, shift: boolean, height: number): number | null {
  const screenful = height * 0.875;
  switch (key) {
    case 'ArrowDown':
      return 40;
    case 'ArrowUp':
      return -40;
    case 'PageDown':
      return screenful;
    case 'PageUp':
      return -screenful;
    case ' ':
      return shift ? -screenful : screenful;
    case 'Home':
      return Number.NEGATIVE_INFINITY;
    case 'End':
      return Number.POSITIVE_INFINITY;
    default:
      return null;
  }
}

/**
 * The stage's keys. **Escape** on a reading page goes home, unless something open or a field has the
 * better claim. And the **scrolling keys** work before anything has been pressed: the page scrolls
 * inside the stage rather than the window, and a browser only scrolls the window unasked.
 */
export function useStageKeys({
  reading,
  goHome,
  scrollers,
}: {
  reading: boolean;
  goHome: () => void;
  /** The scrollers a page may be in, the nearest first. */
  scrollers: ReadonlyArray<RefObject<HTMLElement | null>>;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : document.body;
      if (!plain(event) || target.closest(FIELD) || openOver()) return;
      if (event.key === 'Escape') {
        // Pressed inside a toast, it's the toast's: it closes on it.
        if (reading && !event.shiftKey && !target.closest(TOAST)) goHome();
        return;
      }
      const scroller = scrollers.map((ref) => ref.current).find(scrolls);
      // Focus already inside it: the browser's own scrolling, and better than ours.
      if (!scroller || scroller.contains(target) || target.closest(ARROWED)) return;
      if (event.key === ' ' && target.closest(PRESSABLE)) return;
      const step = scrollStep(event.key, event.shiftKey, scroller.clientHeight);
      if (step === null) return;
      event.preventDefault();
      scroller.scrollTop = Math.min(scroller.scrollHeight, Math.max(0, scroller.scrollTop + step));
    };
    // Before anything open can close itself on the same press and look as if it were never there.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [reading, goHome, scrollers]);
}
