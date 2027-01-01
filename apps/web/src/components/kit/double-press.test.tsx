import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DOUBLE_PRESS_MS, DOUBLE_PRESS_PX, useArrivals, useDoublePress } from './double-press';

/** The browser's clock, in the test's hands: what each event says of itself, whenever it's heard. */
let clock = 10_000;
beforeEach(() => {
  clock += 10_000;
  fireEvent.keyDown(document.body, { key: 'Shift' });
});

type At = { at?: number; x?: number; y?: number; by?: string };
const send = (type: 'pointerDown' | 'pointerUp' | 'mouseDown' | 'click', el: Element, how: At) => {
  const { at = 0, x = 100, y = 200, by = 'touch' } = how;
  const event = createEvent[type](el, {
    clientX: x,
    clientY: y,
    pointerType: by,
    ...(type === 'click' ? { detail: 1 } : {}),
  });
  Object.defineProperty(event, 'timeStamp', { value: clock + at });
  return fireEvent(el, event);
};
/** A whole press: whether anything on the page was let hear it. */
const press = (el: Element, how: At = {}) => {
  send('pointerDown', el, how);
  send('pointerUp', el, { ...how, at: (how.at ?? 0) + 40 });
  send('mouseDown', el, { ...how, at: (how.at ?? 0) + 41 });
  return send('click', el, { ...how, at: (how.at ?? 0) + 42 });
};

const heard = vi.fn();
beforeEach(() => heard.mockClear());

function Root({ open, children }: { open: boolean; children?: ReactNode }) {
  useDoublePress({ open });
  return open ? <div>{children}</div> : null;
}

/** A page with a card on it, and the question the card asks. */
function Page() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        card
      </button>
      <Root open={open}>
        <button type="button" onClick={heard} onMouseDown={heard}>
          Delete
        </button>
        <button type="button" onClick={() => setOpen(false)}>
          Close
        </button>
      </Root>
    </>
  );
}
const button = (name: string) => screen.getByRole('button', { name });

describe('a double press', () => {
  for (const by of ['touch', 'mouse', 'pen']) {
    it(`is one press, whatever its second lands on (${by})`, () => {
      render(<Page />);
      press(button('card'), { by });
      expect(press(button('Delete'), { by, at: DOUBLE_PRESS_MS - 1, x: 110, y: 190 })).toBe(false);
      expect(heard).not.toHaveBeenCalled();
      // And out on the page around it, where a scrim would be.
      expect(press(document.body, { by, at: DOUBLE_PRESS_MS - 1 })).toBe(false);
    });
  }

  it('is two presses later on, or anywhere else', () => {
    render(<Page />);
    press(button('card'));
    press(button('Delete'), { at: 120, x: 100 + DOUBLE_PRESS_PX });
    expect(heard).toHaveBeenCalledTimes(2);
    press(button('Delete'), { at: DOUBLE_PRESS_MS });
    expect(heard).toHaveBeenCalledTimes(4);
  });

  it('is one press when the first closes something, too', () => {
    render(
      <>
        <Page />
        <button type="button" onClick={heard} onMouseDown={heard}>
          under it
        </button>
      </>,
    );
    press(button('card'));
    press(button('Close'), { at: 5000 });
    expect(press(button('under it'), { at: 5000 + DOUBLE_PRESS_MS - 1, x: 110 })).toBe(false);
    expect(heard).not.toHaveBeenCalled();
    press(button('under it'), { at: 5200, x: 100 + DOUBLE_PRESS_PX });
    expect(heard).toHaveBeenCalledTimes(2);
    press(button('under it'), { at: 5000 + DOUBLE_PRESS_MS });
    expect(heard).toHaveBeenCalledTimes(4);
  });

  it('is two where a key closed it', () => {
    const { rerender } = render(<Root open />);
    press(document.body);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    rerender(<Root open={false} />);
    expect(press(document.body, { at: 100 })).toBe(true);
  });

  it('is told by when it was made, on a phone too slow to hear it then', () => {
    render(<Page />);
    press(button('card'));
    // Heard a second after, and made in time to be the same one.
    vi.spyOn(performance, 'now').mockReturnValue(clock + 1500);
    press(button('Delete'), { at: 300 });
    expect(heard).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('is nothing to do with a press held since before the thing came, which is nothing as it lifts', () => {
    const { rerender } = render(<Root open={false} />);
    send('pointerDown', document.body, {});
    rerender(
      <Root open>
        <button type="button" onClick={heard}>
          Delete
        </button>
      </Root>,
    );
    send('pointerUp', document.body, { at: 2000 });
    expect(send('click', button('Delete'), { at: 2001 })).toBe(false);
    expect(heard).not.toHaveBeenCalled();
  });

  it('needs something to have opened or closed by it', () => {
    render(<Page />);
    press(document.body);
    expect(press(document.body, { at: 100 })).toBe(true);
    press(button('card'), { at: 5000 });
    press(button('Close'), { at: 5100, x: 300 });
    expect(press(document.body, { at: 5200 })).toBe(true);
  });

  it('leaves a key and a screen reader alone', () => {
    render(<Page />);
    press(button('card'));
    // Enter on a button: a click nobody counted.
    fireEvent.click(button('Delete'));
    expect(heard).toHaveBeenCalledTimes(1);
    // Counted, with no press before it, long after the finger that last touched the page.
    send('click', button('Delete'), { at: 3000 });
    expect(heard).toHaveBeenCalledTimes(2);
    // And with one that says no place.
    press(button('Delete'), { at: 100, x: 0, y: 0 });
    expect(heard).toHaveBeenCalledTimes(4);
  });

  it('takes nothing from a press in what a key opened, or after a scroll', () => {
    const question = (
      <button type="button" onClick={heard}>
        Delete
      </button>
    );
    const { rerender } = render(<Root open={false} />);
    press(document.body);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    rerender(<Root open>{question}</Root>);
    press(button('Delete'), { at: 100 });
    expect(heard).toHaveBeenCalledTimes(1);
    rerender(<Root open={false} />);
    send('pointerDown', document.body, { at: 5000 });
    fireEvent.pointerCancel(document.body, { pointerType: 'touch' });
    rerender(<Root open>{question}</Root>);
    send('click', button('Delete'), { at: 5100 });
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('is told of by a root nobody holds open, and passes on what it hears', () => {
    const onOpenChange = vi.fn();
    let say: ((open: boolean, details: unknown) => void) | undefined;
    function Own() {
      say = useDoublePress<{ onOpenChange: (open: boolean, details: unknown) => void }>({
        onOpenChange,
      }).onOpenChange;
      return null;
    }
    render(<Own />);
    press(document.body);
    say?.(true, 'pressed');
    expect(press(document.body, { at: 100 })).toBe(false);
    say?.(false, 'gone');
    expect(onOpenChange.mock.calls).toEqual([
      [true, 'pressed'],
      [false, 'gone'],
    ]);
    // It went by the press at 100.
    expect(press(document.body, { at: 200 })).toBe(false);
    expect(press(document.body, { at: 100 + DOUBLE_PRESS_MS })).toBe(true);
  });
});

describe('a double press in a drawer that stays open', () => {
  function Drawer({ late }: { late: boolean }) {
    return (
      <div ref={useArrivals()}>
        <button type="button" onClick={heard}>
          there already
        </button>
        {late && (
          <p>
            <button type="button" onClick={heard}>
              brought
            </button>
          </p>
        )}
      </div>
    );
  }

  it('is nothing on what the first one brought, and two presses on what was there', async () => {
    const { rerender } = render(<Drawer late={false} />);
    await act(async () => {});
    press(button('there already'));
    // The observer hears in a microtask.
    await act(async () => rerender(<Drawer late />));
    press(button('brought'), { at: 200 });
    expect(heard).toHaveBeenCalledTimes(1);
    press(button('there already'), { at: 250 });
    expect(heard).toHaveBeenCalledTimes(2);
    press(button('brought'), { at: 300, y: 260 });
    expect(heard).toHaveBeenCalledTimes(3);
  });
});
