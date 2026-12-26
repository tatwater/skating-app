import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SETTLED_MS, useSettledPresses } from './settled-presses';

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
});
