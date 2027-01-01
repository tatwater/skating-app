import { fireEvent, render, screen } from '@testing-library/react';
import type { KeyboardEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { passEarlyKeys } from './early-keys';

/** A trigger over an open list, as Base UI leaves them for the frame before focus moves. */
function setUp({
  lit = true,
  open = true,
  onKeyDown,
}: {
  lit?: boolean;
  open?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
} = {}) {
  const baseUi = vi.fn();
  const list = vi.fn();
  const page = vi.fn();
  const pass = passEarlyKeys(onKeyDown);
  render(
    // biome-ignore lint/a11y/noStaticElementInteractions: it only listens, as the page does.
    <div onKeyDown={(e) => page(e.key, (e.target as HTMLElement).id)}>
      <button
        type="button"
        aria-controls={open ? 'list' : undefined}
        onKeyDown={(e) => {
          let prevented = false;
          pass(Object.assign(e, { preventBaseUIHandler: () => (prevented = true) }));
          if (!prevented) baseUi(e.key);
        }}
      >
        Open
      </button>
      <div
        id="list"
        role="menu"
        tabIndex={-1}
        onKeyDown={(e) => {
          e.stopPropagation();
          list(e.key, e.shiftKey, (e.target as HTMLElement).textContent);
        }}
      >
        <div role="menuitem" tabIndex={-1}>
          One
        </div>
        <div role="menuitem" tabIndex={-1} data-highlighted={lit ? '' : undefined}>
          Two
        </div>
      </div>
    </div>,
  );
  return { trigger: screen.getByRole('button'), baseUi, list, page };
}

describe('passEarlyKeys', () => {
  it.each(['ArrowDown', 'ArrowUp', 'Home', 'End'])('hands %s to the lit item', (key) => {
    const { trigger, baseUi, list, page } = setUp();
    fireEvent.keyDown(trigger, { key, shiftKey: true });
    expect(list).toHaveBeenCalledExactlyOnceWith(key, true, 'Two');
    expect(screen.getByText('Two')).toHaveFocus();
    expect(baseUi).not.toHaveBeenCalled();
    expect(page).not.toHaveBeenCalled();
  });

  it.each([
    ['a key that moves nothing', 'Enter', {}],
    ['a closed list', 'ArrowDown', { open: false }],
    ['a list with nothing lit', 'ArrowDown', { lit: false }],
    [
      'a key the caller took',
      'ArrowDown',
      { onKeyDown: (e: KeyboardEvent<HTMLElement>) => e.preventDefault() },
    ],
  ])('leaves %s alone', (_, key, options) => {
    const { trigger, baseUi, list } = setUp(options);
    fireEvent.keyDown(trigger, { key });
    expect(baseUi).toHaveBeenCalledExactlyOnceWith(key);
    expect(list).not.toHaveBeenCalled();
  });
});
