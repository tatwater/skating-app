import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SLOW_ANSWER_MS, STILL_TRYING, StillWaiting, WAITING_FOR_SIGNAL } from './StillWaiting';

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  act(() => void window.dispatchEvent(new Event(online ? 'online' : 'offline')));
}
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const said = () => screen.getByRole('status').textContent;

beforeEach(() => {
  vi.useFakeTimers();
  setOnline(true);
});
afterEach(() => {
  vi.useRealTimers();
  setOnline(true);
});

describe('StillWaiting', () => {
  it('says nothing of a send that’s answered in the usual time', () => {
    const { rerender } = render(<StillWaiting waiting={false} />);
    expect(said()).toBe('');
    rerender(<StillWaiting waiting />);
    pass(SLOW_ANSWER_MS - 1);
    expect(said()).toBe('');
    rerender(<StillWaiting waiting={false} />);
    pass(SLOW_ANSWER_MS);
    expect(said()).toBe('');
  });

  it('says so at once with no signal, in a region that was there to be heard', () => {
    setOnline(false);
    const { rerender } = render(<StillWaiting waiting={false} />);
    const region = screen.getByRole('status');
    // Offline is the notice's to say: this is only for something that's waiting.
    expect(region).toBeEmptyDOMElement();
    rerender(<StillWaiting waiting />);
    expect(screen.getByRole('status')).toBe(region);
    expect(said()).toBe(WAITING_FOR_SIGNAL);
  });

  it('says so if the signal goes while it waits, and not for long once it’s back', () => {
    const { rerender } = render(<StillWaiting waiting />);
    pass(1000);
    setOnline(false);
    expect(said()).toBe(WAITING_FOR_SIGNAL);
    pass(SLOW_ANSWER_MS * 3);
    setOnline(true);
    pass(SLOW_ANSWER_MS - 1);
    expect(said()).toBe(WAITING_FOR_SIGNAL);
    pass(1);
    expect(said()).toBe(STILL_TRYING);
    rerender(<StillWaiting waiting={false} />);
    expect(said()).toBe('');
  });

  it('doesn’t call it the connection when nobody knows that it is', () => {
    render(<StillWaiting waiting />);
    pass(SLOW_ANSWER_MS);
    expect(said()).toBe(STILL_TRYING);
    setOnline(false);
    expect(said()).toBe(WAITING_FOR_SIGNAL);
  });

  it('starts over with the next thing sent', () => {
    const { rerender } = render(<StillWaiting waiting />);
    pass(SLOW_ANSWER_MS);
    rerender(<StillWaiting waiting={false} />);
    rerender(<StillWaiting waiting />);
    expect(said()).toBe('');
    pass(SLOW_ANSWER_MS);
    expect(said()).toBe(STILL_TRYING);
  });
});
