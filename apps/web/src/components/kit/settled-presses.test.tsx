import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SETTLED_MS, useOpeningPress, useSettledPresses } from './settled-presses';

function Sheet({ late = false, onPress }: { late?: boolean; onPress: () => void }) {
  const settled = useSettledPresses();
  return (
    <div ref={settled}>
      <button type="button" onClick={onPress}>
        first
      </button>
      {late && (
        <button type="button" onClick={onPress}>
          late
        </button>
      )}
    </div>
  );
}

const press = (name: string, pointerType: string) => {
  const el = screen.getByText(name);
  fireEvent.pointerDown(el, { pointerType });
  fireEvent.pointerUp(el, { pointerType });
  fireEvent.click(el, { detail: 1 });
};
/** The mutation observer hears of what arrived in a microtask. */
const later = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('useSettledPresses', () => {
  it('swallows a finger’s press on what has only just arrived', async () => {
    const onPress = vi.fn();
    render(<Sheet onPress={onPress} />);
    await later(150);
    press('first', 'touch');
    expect(onPress).not.toHaveBeenCalled();
    await later(SETTLED_MS);
    press('first', 'touch');
    expect(onPress).toHaveBeenCalledOnce();
  });

  it('counts from each thing’s own arrival', async () => {
    const onPress = vi.fn();
    const { rerender } = render(<Sheet onPress={onPress} />);
    await later(SETTLED_MS + 1);
    rerender(<Sheet late onPress={onPress} />);
    await later(100);
    press('late', 'touch');
    expect(onPress).not.toHaveBeenCalled();
    press('first', 'touch');
    expect(onPress).toHaveBeenCalledOnce();
    await later(SETTLED_MS);
    press('late', 'touch');
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it('swallows one that came down on the page and up on what arrived over it', async () => {
    const onPress = vi.fn();
    const { rerender } = render(
      <div>
        <p>the map</p>
      </div>,
    );
    fireEvent.pointerDown(screen.getByText('the map'), { pointerType: 'touch' });
    rerender(
      <div>
        <Sheet onPress={onPress} />
      </div>,
    );
    fireEvent.click(screen.getByText('first'), { detail: 1 });
    expect(onPress).not.toHaveBeenCalled();
  });

  it('leaves a mouse and a keyboard alone', async () => {
    const onPress = vi.fn();
    render(<Sheet onPress={onPress} />);
    press('first', 'mouse');
    fireEvent.pointerDown(document.body, { pointerType: 'touch' });
    // Enter on a button is a click with no press before it.
    fireEvent.click(screen.getByText('first'));
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it('leaves a screen reader alone, whose click counts as one with no pointer before it', async () => {
    const onPress = vi.fn();
    // A finger has touched the page, and another scrolled it.
    fireEvent.pointerDown(document.body, { pointerType: 'touch' });
    fireEvent.pointerUp(document.body, { pointerType: 'touch' });
    await later(2000);
    render(<Sheet onPress={onPress} />);
    fireEvent.click(screen.getByText('first'), { detail: 1 });
    expect(onPress).toHaveBeenCalledOnce();
    fireEvent.pointerDown(document.body, { pointerType: 'touch' });
    fireEvent.pointerCancel(document.body, { pointerType: 'touch' });
    fireEvent.click(screen.getByText('first'), { detail: 1 });
    expect(onPress).toHaveBeenCalledTimes(2);
  });
});

describe('useSettledPresses, counted from the whole', () => {
  it('lets a press reach what came later, and keeps the container’s own ref', async () => {
    const onPress = vi.fn();
    const own = { current: null as HTMLElement | null };
    const released = vi.fn();
    const called = vi.fn(() => released);
    function Dialog({ late = false, called: fnRef = false }) {
      const settled = useSettledPresses({ whole: true, ref: fnRef ? called : own });
      return (
        <div ref={settled}>
          {late && (
            <button type="button" onClick={onPress}>
              late
            </button>
          )}
        </div>
      );
    }
    const { container, rerender, unmount } = render(<Dialog />);
    expect(own.current).toBe(container.firstChild);
    await later(SETTLED_MS + 1);
    rerender(<Dialog late />);
    await later(20);
    press('late', 'touch');
    expect(onPress).toHaveBeenCalledOnce();
    rerender(<Dialog late called />);
    expect(own.current).toBeNull();
    expect(called).toHaveBeenCalledWith(container.firstChild);
    unmount();
    expect(released).toHaveBeenCalledOnce();
  });
});

describe('useOpeningPress', () => {
  const close = (reason: string, detail: number) => {
    const details = {
      reason,
      event: new MouseEvent('click', { detail }),
      cancel: vi.fn(),
    };
    return details;
  };
  const opened = () => {
    const onOpenChange = vi.fn();
    const { result, rerender } = renderHook(({ open }) => useOpeningPress({ open, onOpenChange }), {
      initialProps: { open: false },
    });
    rerender({ open: true });
    const ask = (details: ReturnType<typeof close>) => {
      onOpenChange.mockClear();
      result.current.onOpenChange?.(false, details);
      // A press that isn't heard is canceled, or the dialog would close itself.
      expect(details.cancel).toHaveBeenCalledTimes(onOpenChange.mock.calls.length ? 0 : 1);
      return onOpenChange.mock.calls.length === 1;
    };
    return { ask, onOpenChange, result };
  };

  it('takes no finger’s press until it has been there a moment', async () => {
    const { ask } = opened();
    await later(120);
    fireEvent.pointerDown(document.body, { pointerType: 'touch' });
    expect(ask(close('outside-press', 1))).toBe(false);
    expect(ask(close('close-press', 1))).toBe(false);
    // Held until long after: it still came down with the opening.
    await later(SETTLED_MS);
    expect(ask(close('outside-press', 1))).toBe(false);
    fireEvent.pointerDown(document.body, { pointerType: 'touch' });
    expect(ask(close('outside-press', 1))).toBe(true);
  });

  it('takes a mouse’s press at once, but not a double click’s second', async () => {
    const { ask } = opened();
    fireEvent.pointerDown(document.body, { pointerType: 'mouse' });
    await later(80);
    expect(ask(close('outside-press', 2))).toBe(false);
    expect(ask(close('outside-press', 1))).toBe(true);
    await later(1000);
    expect(ask(close('outside-press', 2))).toBe(true);
  });

  it('takes a key at once, on Close or anywhere', () => {
    const { ask, result, onOpenChange } = opened();
    fireEvent.pointerDown(document.body, { pointerType: 'touch' });
    expect(ask(close('escape-key', 0))).toBe(true);
    expect(ask(close('close-press', 0))).toBe(true);
    // Opening is passed on as it is.
    result.current.onOpenChange?.(true, close('trigger-press', 1));
    expect(onOpenChange).toHaveBeenLastCalledWith(true, expect.anything());
  });
});
