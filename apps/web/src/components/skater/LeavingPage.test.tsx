import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./RegionBackdrop', () => ({ RegionBackdrop: () => null }));

import { page } from '@/lib/startAfresh';

import { GONE_BY_MS, LeavingPage, SIGNED_OUT_BY_MS } from './LeavingPage';

const reload = vi.spyOn(page, 'reload').mockImplementation(() => {});

function setOnline(on: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => on });
  act(() => void window.dispatchEvent(new Event(on ? 'online' : 'offline')));
}
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const press = () => fireEvent.click(screen.getByRole('button', { name: 'Reload the page' }));
const title = () => screen.queryByRole('heading')?.textContent ?? null;

beforeEach(() => {
  vi.useFakeTimers();
  reload.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'onLine');
});

describe('LeavingPage', () => {
  it('only holds while the page loads again, and has something to press if it doesn’t', () => {
    render(<LeavingPage why="left">hold</LeavingPage>);
    pass(GONE_BY_MS - 1);
    expect(title()).toBeNull();
    expect(screen.getByText('hold')).toBeInTheDocument();
    pass(1);
    expect(title()).toBe('Reload the page to go on');
    press();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('gives Clerk its time to sign them out, and the load its own after that', () => {
    const { rerender } = render(<LeavingPage why="signingOut">hold</LeavingPage>);
    pass(SIGNED_OUT_BY_MS - 1);
    expect(title()).toBeNull();
    pass(1);
    expect(title()).toBe('Still signing you out');
    rerender(<LeavingPage why="left">hold</LeavingPage>);
    expect(title()).toBeNull();
    pass(GONE_BY_MS);
    expect(title()).toBe('Reload the page to go on');
  });

  it('says at once that they’re still signed in when Clerk couldn’t be asked', () => {
    render(<LeavingPage why="notSignedOut">hold</LeavingPage>);
    expect(title()).toBe('You’re still signed in');
  });

  it('says at once that it waits for a network, and doesn’t load without one', () => {
    render(<LeavingPage why="left">hold</LeavingPage>);
    setOnline(false);
    expect(title()).toBe('You’re offline');
    press();
    expect(reload).not.toHaveBeenCalled();
    setOnline(true);
    expect(title()).toBeNull();
  });

  it('says the same of somebody Clerk won’t have as of anybody gone', () => {
    render(<LeavingPage why="refused">hold</LeavingPage>);
    pass(GONE_BY_MS);
    expect(title()).toBe('Reload the page to go on');
  });
});
