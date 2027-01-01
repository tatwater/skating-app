import type { ConvexReactClient } from 'convex/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { holdClient } from './convexClient';
import {
  hasLeft,
  LOADS_WITHIN_MS,
  loadAgain,
  MOST_LOADS,
  notSignedOut,
  page,
  refuse,
  resetAfreshForTests,
  signedInHere,
  startAfresh,
  startSigningOut,
  staysTheirs,
  takeSignedOut,
} from './startAfresh';

// What goes out as whom, with Convex's real client, is `waitingWrites.test.tsx`'s.

const order: string[] = [];
const close = vi.fn(async () => void order.push('closed'));
const reload = vi.fn(() => void order.push('loaded'));
page.reload = reload;

const listen = window.addEventListener.bind(window);
const mine: (() => void)[] = [];
/** The page having loaded again: nothing of the last one's but what the tab keeps. */
function nextPage() {
  for (const stop of mine.splice(0)) stop();
  resetAfreshForTests();
  order.length = 0;
  close.mockClear();
  reload.mockClear();
}
function online(on: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => on });
  window.dispatchEvent(new Event(on ? 'online' : 'offline'));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(window, 'addEventListener').mockImplementation(
    (type: string, heard: EventListenerOrEventListenerObject, options?: unknown) => {
      listen(type, heard, options as AddEventListenerOptions);
      mine.push(() => window.removeEventListener(type, heard, options as AddEventListenerOptions));
    },
  );
  window.sessionStorage.clear();
  nextPage();
  holdClient({ sync: { close } } as unknown as ConvexReactClient);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'onLine');
});

describe('who has left', () => {
  it('nobody has until Convex has had somebody’s sign-in, so signing in isn’t a leaving', () => {
    expect(hasLeft(null)).toBe(false);
    expect(hasLeft('kate')).toBe(false);
    expect(staysTheirs({ isLoaded: false })).toBe(true);
    signedInHere('kate');
    expect(hasLeft('kate')).toBe(false);
    expect(staysTheirs({ isLoaded: true, userId: 'kate' })).toBe(true);
  });

  it('they have once it’s somebody else, or nobody, and nothing said only holds still', () => {
    signedInHere('kate');
    signedInHere('bo');
    expect(hasLeft('bo')).toBe(true);
    expect(hasLeft(null)).toBe(true);
    expect(staysTheirs({ isLoaded: true, userId: 'bo' })).toBe(false);
    expect(staysTheirs({ isLoaded: false, userId: undefined })).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });

  it('and once Clerk won’t have them, though it says they’re there', () => {
    signedInHere('kate');
    refuse();
    expect(hasLeft('kate')).toBe(true);
  });
});

describe('startAfresh', () => {
  it('hangs up at the press of Sign out, and loads the page only once Clerk is done', () => {
    startSigningOut('kate');
    expect(order).toEqual(['closed']);
    expect(staysTheirs({ isLoaded: true, userId: 'kate' })).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(reload).not.toHaveBeenCalled();
    startAfresh();
    vi.advanceTimersByTime(0);
    expect(order.at(-1)).toBe('loaded');
  });

  it('doesn’t load when Clerk couldn’t be asked', () => {
    startSigningOut('kate');
    notSignedOut();
    vi.advanceTimersByTime(60_000);
    expect(reload).not.toHaveBeenCalled();
    expect(staysTheirs({ isLoaded: true, userId: 'kate' })).toBe(false);
  });

  it('loads once, however many say so', () => {
    startAfresh({ signedOut: true });
    startAfresh();
    startSigningOut('kate');
    notSignedOut();
    vi.advanceTimersByTime(60_000);
    expect(order).toEqual(['closed', 'loaded']);
  });

  it('waits for a network: the browser’s own error is no page to leave them on', () => {
    online(false);
    startAfresh();
    vi.advanceTimersByTime(60_000);
    expect(order).toEqual(['closed']);
    online(true);
    expect(order).toEqual(['closed', 'loaded']);
  });

  it('isn’t stopped by a "leave this page?" from Convex or from us', () => {
    const asks = vi.fn((event: Event) => event.preventDefault());
    window.addEventListener('beforeunload', asks);
    const leave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(leave()).toBe(false);
    loadAgain();
    expect(leave()).toBe(true);
    expect(asks).toHaveBeenCalledOnce();
  });

  it('never loads for ever: so many times in so long, and again after that', () => {
    const go = () => {
      nextPage();
      startAfresh();
      vi.advanceTimersByTime(1000);
      return reload.mock.calls.length;
    };
    expect(Array.from({ length: MOST_LOADS + 2 }, go)).toEqual([
      ...Array.from({ length: MOST_LOADS }, () => 1),
      0,
      0,
    ]);
    // It's still closed, which is what keeps everybody safe.
    expect(close).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(LOADS_WITHIN_MS);
    expect(go()).toBe(1);
  });

  it('a pressed Sign out always loads, and isn’t one of those', () => {
    const signOut = () => {
      nextPage();
      startSigningOut('kate');
      startAfresh();
      vi.advanceTimersByTime(0);
      return reload.mock.calls.length;
    };
    for (let n = 0; n < MOST_LOADS + 2; n++) expect(signOut()).toBe(1);
    nextPage();
    startAfresh();
    vi.advanceTimersByTime(0);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('nor where it can’t count: that takes a press', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    startAfresh();
    vi.advanceTimersByTime(1000);
    expect(order).toEqual(['closed']);
  });

  it('leaves word for the next page that nobody here did it, for it to say once', () => {
    expect(takeSignedOut()).toBe(false);
    startAfresh({ signedOut: true });
    vi.advanceTimersByTime(0);
    nextPage();
    expect(takeSignedOut()).toBe(true);
    expect(takeSignedOut()).toBe(false);
    // And the loads are still counted.
    for (let n = 1; n < MOST_LOADS; n++) {
      startAfresh();
      vi.advanceTimersByTime(0);
      expect(reload).toHaveBeenCalledOnce();
      nextPage();
    }
    expect(takeSignedOut()).toBe(false);
    startAfresh({ signedOut: true });
    vi.advanceTimersByTime(0);
    expect(reload).not.toHaveBeenCalled();
  });

  it('reads past whatever else is under its name', () => {
    window.sessionStorage.setItem('gli-started-afresh', 'not json');
    expect(takeSignedOut()).toBe(false);
    window.sessionStorage.setItem('gli-started-afresh', '{"at":"x","signedOut":1}');
    expect(takeSignedOut()).toBe(false);
  });
});
