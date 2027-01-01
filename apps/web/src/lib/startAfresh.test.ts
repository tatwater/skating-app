import type { ConvexReactClient } from 'convex/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { holdClient } from './convexClient';
import {
  ASK_AGAIN_MS,
  hasLeft,
  LOADS_WITHIN_MS,
  loadAgain,
  MOST_LOADS,
  notSignedOut,
  noWayToSignOut,
  page,
  refuse,
  resetAfreshForTests,
  SETTLES_MS,
  signedInHere,
  startAfresh,
  startSigningOut,
  staysTheirs,
  takeSignedOut,
  takeStillSignedIn,
} from './startAfresh';

// What goes out as whom, with Convex's real client, is `waitingWrites.test.tsx`'s.

const order: string[] = [];
const close = vi.fn(async () => void order.push('closed'));
const reload = vi.fn(() => void order.push('loaded'));
page.reload = reload;

/** The page having loaded again: nothing of the last one's but what the tab keeps. */
function nextPage() {
  resetAfreshForTests();
  order.length = 0;
  close.mockClear();
  reload.mockClear();
  holdClient({
    sync: { close },
    connectionState: () => ({ isWebSocketConnected: false }),
  } as unknown as ConvexReactClient);
}
function online(on: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => on });
  window.dispatchEvent(new Event(on ? 'online' : 'offline'));
}

beforeEach(() => {
  vi.useFakeTimers();
  window.sessionStorage.clear();
  nextPage();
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

  it('from then on nothing tells Convex "nobody": what’s waiting would go out as that', () => {
    const clearAuth = vi.fn();
    const client = { sync: { close }, clearAuth } as unknown as ConvexReactClient;
    holdClient(client);
    client.clearAuth();
    expect(clearAuth).toHaveBeenCalledOnce();
    signedInHere('kate');
    client.clearAuth();
    expect(clearAuth).toHaveBeenCalledOnce();
    // The one that a crash's *Try again* brings, from its own first sign-in on.
    const next = { sync: { close }, clearAuth } as unknown as ConvexReactClient;
    holdClient(next);
    signedInHere('kate');
    next.clearAuth();
    expect(clearAuth).toHaveBeenCalledOnce();
  });

  it('and once Clerk won’t have them, though it says they’re there', () => {
    signedInHere('kate');
    refuse();
    expect(hasLeft('kate')).toBe(true);
  });
});

describe('a Sign out that didn’t go through', () => {
  /** Pressed by her, and as far as Clerk says done: the page after it. */
  const press = () => {
    startSigningOut('kate', 'sess_1');
    startAfresh();
    vi.advanceTimersByTime(SETTLES_MS);
    nextPage();
  };

  it('is told to her on the next page, once', () => {
    press();
    expect(takeStillSignedIn('kate', 'sess_1')).toBe(true);
    expect(takeStillSignedIn('kate', 'sess_1')).toBe(false);
    nextPage();
    expect(takeStillSignedIn('kate', 'sess_1')).toBe(false);
  });

  it.each([
    ['somebody else', 'bo', 'sess_2'],
    ['her, signed in again on purpose', 'kate', 'sess_3'],
    ['her, with no session to go by', 'kate', null],
  ])('is never told to %s, then or later', (_, who, session) => {
    press();
    expect(takeStillSignedIn(who, session)).toBe(false);
    expect(takeStillSignedIn('kate', 'sess_1')).toBe(false);
  });

  it('isn’t told by the page she pressed it on, nor again when that page has said so itself', () => {
    startSigningOut('kate', 'sess_1');
    expect(takeStillSignedIn('kate', 'sess_1')).toBe(false);
    notSignedOut();
    nextPage();
    expect(takeStillSignedIn('kate', 'sess_1')).toBe(false);
  });

  it('nor after Clerk has said that nobody’s there', () => {
    press();
    expect(takeStillSignedIn(null, null)).toBe(false);
    expect(takeStillSignedIn('kate', 'sess_1')).toBe(false);
  });

  it('isn’t told where nothing was pressed, or nothing readable was kept', () => {
    signedInHere('kate');
    startAfresh();
    nextPage();
    expect(takeStillSignedIn('kate', 'sess_1')).toBe(false);
    for (const kept of ['not json', 'null', '{}']) {
      window.sessionStorage.setItem('gli-signing-out', kept);
      expect(takeStillSignedIn('kate', 'sess_1')).toBe(false);
    }
  });

  it('a page that can’t keep the mark still signs out', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    startSigningOut('kate', 'sess_1');
    expect(close).toHaveBeenCalledOnce();
  });

  it('there’s no way to only when the browser has no network and nothing is connected', () => {
    const connected = (isWebSocketConnected: boolean) =>
      holdClient({
        connectionState: () => ({ isWebSocketConnected }),
      } as unknown as ConvexReactClient);
    connected(false);
    expect(noWayToSignOut()).toBe(false);
    online(false);
    expect(noWayToSignOut()).toBe(true);
    // A browser that's wrong about its network.
    connected(true);
    expect(noWayToSignOut()).toBe(false);
    // Nor by the one a crash left behind, while the page's own is still connecting.
    connected(false);
    expect(noWayToSignOut()).toBe(false);
  });
});

describe('startAfresh', () => {
  it('hangs up at the press of Sign out, and loads the page only once Clerk is done', async () => {
    startSigningOut('kate');
    expect(order).toEqual(['closed']);
    expect(staysTheirs({ isLoaded: true, userId: 'kate' })).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reload).not.toHaveBeenCalled();
    startAfresh();
    await vi.advanceTimersByTimeAsync(SETTLES_MS);
    expect(order.at(-1)).toBe('loaded');
  });

  it('hangs up the one that a crash left finishing its sending, too', () => {
    const closeNext = vi.fn(async () => {});
    holdClient({ sync: { close: closeNext } } as unknown as ConvexReactClient);
    startSigningOut('kate');
    expect(close).toHaveBeenCalledOnce();
    expect(closeNext).toHaveBeenCalledOnce();
  });

  it('doesn’t load when Clerk couldn’t be asked', async () => {
    startSigningOut('kate');
    notSignedOut();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reload).not.toHaveBeenCalled();
    expect(staysTheirs({ isLoaded: true, userId: 'kate' })).toBe(false);
  });

  it('hangs up at once, and loads only when the history has settled', async () => {
    startAfresh();
    await vi.advanceTimersByTimeAsync(SETTLES_MS - 1);
    expect(order).toEqual(['closed']);
    await vi.advanceTimersByTimeAsync(1);
    expect(order).toEqual(['closed', 'loaded']);
  });

  it('loads once, however many say so', async () => {
    startAfresh({ signedOut: true });
    startAfresh();
    startSigningOut('kate');
    notSignedOut();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(order).toEqual(['closed', 'loaded']);
  });

  describe('with no network, by the browser’s word', () => {
    const ask = vi.fn(async () => new Response());
    beforeEach(() => {
      ask.mockReset();
      vi.stubGlobal('fetch', ask);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('waits for one: the browser’s own error is no page to leave them on', async () => {
      ask.mockRejectedValue(new TypeError('Failed to fetch'));
      online(false);
      startAfresh();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(order).toEqual(['closed']);
      online(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(order).toEqual(['closed', 'loaded']);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(reload).toHaveBeenCalledOnce();
    });

    it('loads all the same where the browser is wrong: the site answers', async () => {
      ask.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(new Response());
      online(false);
      startAfresh();
      await vi.advanceTimersByTimeAsync(SETTLES_MS);
      expect(order).toEqual(['closed']);
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
      expect(order).toEqual(['closed', 'loaded']);
      // Of the site itself, and never of a copy the browser kept.
      expect(ask).toHaveBeenLastCalledWith(
        '/favicon.ico',
        expect.objectContaining({ method: 'HEAD', cache: 'no-store' }),
      );
    });
  });

  it('isn’t stopped by a "leave this page?" from Convex or from us', () => {
    const asks = vi.fn((event: Event) => event.preventDefault());
    window.addEventListener('beforeunload', asks);
    const leave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(leave()).toBe(false);
    loadAgain();
    expect(leave()).toBe(true);
    expect(asks).toHaveBeenCalledOnce();
    window.removeEventListener('beforeunload', asks);
  });

  it('never loads for ever: so many times in so long, and again after that', async () => {
    const go = async () => {
      nextPage();
      startAfresh();
      await vi.advanceTimersByTimeAsync(1000);
      return reload.mock.calls.length;
    };
    const loads: number[] = [];
    for (let n = 0; n < MOST_LOADS + 2; n++) loads.push(await go());
    expect(loads).toEqual([...Array.from({ length: MOST_LOADS }, () => 1), 0, 0]);
    // It's still closed, which is what keeps everybody safe.
    expect(close).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(LOADS_WITHIN_MS);
    expect(await go()).toBe(1);
  });

  it('a pressed Sign out always loads, and isn’t one of those', async () => {
    const signOut = async () => {
      nextPage();
      startSigningOut('kate');
      startAfresh();
      await vi.advanceTimersByTimeAsync(SETTLES_MS);
      return reload.mock.calls.length;
    };
    for (let n = 0; n < MOST_LOADS + 2; n++) expect(await signOut()).toBe(1);
    nextPage();
    startAfresh();
    await vi.advanceTimersByTimeAsync(SETTLES_MS);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('nor where it can’t count: that takes a press', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    startAfresh();
    await vi.advanceTimersByTimeAsync(1000);
    expect(order).toEqual(['closed']);
  });

  it('leaves word for the next page that nobody here did it, for it to say once', async () => {
    expect(takeSignedOut()).toBe(false);
    startAfresh({ signedOut: true });
    await vi.advanceTimersByTimeAsync(SETTLES_MS);
    nextPage();
    expect(takeSignedOut()).toBe(true);
    expect(takeSignedOut()).toBe(false);
    // And the loads are still counted.
    for (let n = 1; n < MOST_LOADS; n++) {
      startAfresh();
      await vi.advanceTimersByTimeAsync(SETTLES_MS);
      expect(reload).toHaveBeenCalledOnce();
      nextPage();
    }
    expect(takeSignedOut()).toBe(false);
    startAfresh({ signedOut: true });
    await vi.advanceTimersByTimeAsync(SETTLES_MS);
    expect(reload).not.toHaveBeenCalled();
  });

  it('reads past whatever else is under its name', () => {
    window.sessionStorage.setItem('gli-started-afresh', 'not json');
    expect(takeSignedOut()).toBe(false);
    window.sessionStorage.setItem('gli-started-afresh', '{"at":"x","signedOut":1}');
    expect(takeSignedOut()).toBe(false);
  });
});
