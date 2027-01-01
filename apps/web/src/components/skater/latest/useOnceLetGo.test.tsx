import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useOnceLetGo } from './useOnceLetGo';

const said = vi.fn();

/** A field that says something as it's left, by a press, for one of the things beside it. */
function Beside() {
  const onceLetGo = useOnceLetGo();
  return (
    <>
      <input aria-label="field" onBlur={() => onceLetGo(said)} />
      <article data-slot="feed-card">
        <button type="button">on the card</button>
      </article>
      <a href="/latest">the next page</a>
      <button type="button">a button</button>
    </>
  );
}

const leave = () => fireEvent.blur(screen.getByLabelText('field'));
const pressed = (name: string, init?: MouseEventInit) => {
  fireEvent.mouseDown(screen.getByText(name), init);
  leave();
};

beforeEach(() => {
  vi.useFakeTimers();
  said.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('useOnceLetGo', () => {
  it.each([
    ['let go', 'on the card', 'mouseup'],
    ['let go on the next page', 'the next page', 'mouseup'],
    ['dragged away', 'the next page', 'dragend'],
    ['taken over by a menu', 'on the card', 'contextmenu'],
  ])('waits for a press that’s %s', (_, name, end) => {
    render(<Beside />);
    pressed(name);
    expect(said).not.toHaveBeenCalled();
    act(() => void window.dispatchEvent(new Event(end)));
    // Not before the click, which comes with the letting go.
    expect(said).not.toHaveBeenCalled();
    act(() => vi.runAllTimers());
    expect(said).toHaveBeenCalledOnce();
    // And the next one left by a key is heard at once.
    leave();
    expect(said).toHaveBeenCalledTimes(2);
  });

  it('waits for nothing else', () => {
    render(<Beside />);
    leave();
    expect(said).toHaveBeenCalledTimes(1);
    // It may change the filters itself.
    pressed('a button');
    expect(said).toHaveBeenCalledTimes(2);
    // Another of the mouse's buttons opens nothing here.
    pressed('on the card', { button: 2 });
    expect(said).toHaveBeenCalledTimes(3);
  });

  it('loses nothing when the press leaves the page', () => {
    const { unmount } = render(<Beside />);
    pressed('the next page');
    unmount();
    expect(said).toHaveBeenCalledOnce();
  });
});
