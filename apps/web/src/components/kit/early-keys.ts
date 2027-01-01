import type { KeyboardEvent } from 'react';

const MOVES = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End']);

type TriggerKeyEvent = KeyboardEvent<HTMLElement> & { preventBaseUIHandler: () => void };

/**
 * A trigger's `onKeyDown`, for a control that opens a list (the kit's Select and DropdownMenu): a
 * key that moves through the list goes to the list, when it lands on the trigger of an open one.
 *
 * Base UI moves focus into the list a frame after it opens. A key pressed before that (quick hands,
 * a slow machine) reaches the trigger, where Base UI spends it on the top or bottom of the list, so
 * Enter behind it takes the wrong one. This puts focus where it's headed and presses the key there.
 */
export function passEarlyKeys<E extends TriggerKeyEvent>(onKeyDown?: (event: E) => void) {
  return (event: E) => {
    onKeyDown?.(event);
    const trigger = event.currentTarget;
    const listId = trigger.getAttribute('aria-controls');
    if (event.defaultPrevented || !MOVES.has(event.key) || listId === null) return;
    const lit = trigger.ownerDocument
      .getElementById(listId)
      ?.querySelector<HTMLElement>('[data-highlighted]');
    if (!lit) return;
    event.preventBaseUIHandler();
    event.preventDefault();
    event.stopPropagation();
    lit.focus({ preventScroll: true });
    lit.dispatchEvent(new window.KeyboardEvent('keydown', event.nativeEvent));
  };
}
