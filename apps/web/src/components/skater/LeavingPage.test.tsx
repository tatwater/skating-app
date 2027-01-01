import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ hold: vi.fn() }));
vi.mock('./OfflineBoundary', () => ({
  FirstLoadHold: ({ children }: { children: ReactNode }) => {
    m.hold();
    return children;
  },
}));
vi.mock('../Splash', () => ({ Splash: () => <p>splash</p> }));
vi.mock('./RegionBackdrop', () => ({ RegionBackdrop: () => <i data-testid="region" /> }));

import { page } from '@/lib/startAfresh';

import { GONE_BY_MS, LeavingPage, SIGNED_OUT_BY_MS, SignOutUnsure } from './LeavingPage';

const reload = vi.spyOn(page, 'reload').mockImplementation(() => {});
const answers = vi.spyOn(page, 'answers').mockImplementation(async () => navigator.onLine);

function setOnline(on: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => on });
  act(() => void window.dispatchEvent(new Event(on ? 'online' : 'offline')));
}
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const press = () =>
  act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Reload the page' })));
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
  it('only holds while the page loads again, and has something to press if it doesn’t', async () => {
    render(<LeavingPage why="left">hold</LeavingPage>);
    pass(GONE_BY_MS - 1);
    expect(title()).toBeNull();
    expect(screen.getByText('hold')).toBeInTheDocument();
    pass(1);
    expect(title()).toBe('Reload the page to go on');
    await press();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('gives Clerk its time to sign them out, and the load its own after that', () => {
    const { rerender } = render(<LeavingPage why="signingOut">hold</LeavingPage>);
    pass(SIGNED_OUT_BY_MS - 1);
    expect(title()).toBeNull();
    pass(1);
    expect(title()).toBe('Still signing you out');
    rerender(<LeavingPage why="signedOut">hold</LeavingPage>);
    expect(title()).toBeNull();
    pass(GONE_BY_MS);
    expect(title()).toBe('Reload the page to finish');
  });

  it('says at once that they’re still signed in when Clerk couldn’t be asked', () => {
    render(<LeavingPage why="notSignedOut">hold</LeavingPage>);
    expect(title()).toBe('You’re still signed in');
  });

  it('says at once that it waits for a network, and doesn’t load without one', async () => {
    render(<LeavingPage why="left">hold</LeavingPage>);
    setOnline(false);
    expect(title()).toBe('You’re offline');
    await press();
    expect(reload).not.toHaveBeenCalled();
    setOnline(true);
    expect(title()).toBeNull();
  });

  it('loads when it’s pressed where the browser is wrong about having no network', async () => {
    setOnline(false);
    render(<LeavingPage why="left">hold</LeavingPage>);
    answers.mockResolvedValueOnce(true);
    await press();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('after a press of Sign out never says that they’re in, or out, or that somebody changed', () => {
    setOnline(false);
    const { container } = render(<LeavingPage why="signedOut">hold</LeavingPage>);
    expect(title()).toBe('You may still be signed in');
    expect(screen.getByText(/wait until it has/)).toBeInTheDocument();
    expect(screen.queryByText('Signed in')).toBeNull();
    expect(screen.queryByText(/has changed/)).toBeNull();
    // Nothing on it is fetched: there's no network to fetch it over.
    for (const picture of container.querySelectorAll('img')) {
      expect(picture.getAttribute('src')).toMatch(/^data:/);
    }
    expect(screen.queryByTestId('region')).toBeNull();
    setOnline(true);
    expect(title()).toBeNull();
  });

  it('says the same of somebody Clerk won’t have as of anybody gone', () => {
    render(<LeavingPage why="refused">hold</LeavingPage>);
    pass(GONE_BY_MS);
    expect(title()).toBe('Reload the page to go on');
  });
});

describe('SignOutUnsure', () => {
  it('only holds for a while, then says what isn’t known and has something to press', async () => {
    render(<SignOutUnsure />);
    pass(SIGNED_OUT_BY_MS - 1);
    expect(screen.getByText('splash')).toBeInTheDocument();
    expect(title()).toBeNull();
    pass(1);
    expect(screen.queryByText('splash')).toBeNull();
    expect(title()).toBe('Checking whether you’re signed out');
    expect(screen.getByText(/you may still be signed in/)).toBeInTheDocument();
    answers.mockResolvedValueOnce(false);
    await press();
    expect(reload).not.toHaveBeenCalled();
    await press();
    expect(reload).toHaveBeenCalledOnce();
    // The first load's own offline screen comes before either.
    expect(m.hold).toHaveBeenCalled();
  });
});
