import { useCallback } from 'react';

/** How long something has to have been there before a finger can press it, ms. */
export const SETTLED_MS = 500;

/**
 * When a finger last came down, anywhere on the page: `null` once the last press was something
 * else's. One listener for the page, since a finger can be down before what it lands on is there.
 */
let down: number | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    (event) => {
      down = event.pointerType === 'touch' ? performance.now() : null;
    },
    true,
  );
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
 */
export function useSettledPresses(): (node: HTMLElement | null) => (() => void) | undefined {
  return useCallback((node: HTMLElement | null) => {
    if (node === null) return undefined;
    const arrived = new WeakMap<Node, number>([[node, performance.now()]]);
    const observer = new MutationObserver((changes) => {
      const now = performance.now();
      for (const { addedNodes } of changes) for (const added of addedNodes) arrived.set(added, now);
    });
    observer.observe(node, { childList: true, subtree: true });

    const onClick = (event: MouseEvent) => {
      // No press behind it: a key, or the page's own.
      if (down === null || event.detail === 0) return;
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
  }, []);
}
