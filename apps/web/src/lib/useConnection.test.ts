import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const convex = vi.hoisted(() => ({
  state: { isWebSocketConnected: false, hasEverConnected: false, connectionRetries: 0 },
}));
vi.mock('convex/react', () => ({
  useConvexConnectionState: () => convex.state,
}));
const sentry = vi.hoisted(() => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('@sentry/tanstackstart-react', () => sentry);

import type { ConvexReactClient } from 'convex/react';

import { holdClient } from './convexClient';
import { sending } from './sends';
import {
  connectionStatus,
  FIRST_LOAD_GRACE_MS,
  RECONNECT_GRACE_MS,
  RETRY_STAMP_MS,
  retryConnection,
  STAYED_UP_MS,
  STILL_THERE_MS,
  useBrowserOnline,
  useConnection,
} from './useConnection';

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}

describe('connectionStatus', () => {
  const base = {
    browserOnline: true,
    socketConnected: false,
    hasEverConnected: true,
    catchingUp: false,
    wasOffline: false,
    downForMs: 0,
  };
  it('trusts a live socket over the browser flag', () => {
    expect(connectionStatus({ ...base, socketConnected: true, browserOnline: false })).toBe(
      'online',
    );
  });
  it('is offline at once when the browser has no network', () => {
    expect(connectionStatus({ ...base, browserOnline: false })).toBe('offline');
  });
  it('waits out the reconnect grace mid-session', () => {
    expect(connectionStatus({ ...base, downForMs: RECONNECT_GRACE_MS - 1 })).toBe('connecting');
    expect(connectionStatus({ ...base, downForMs: RECONNECT_GRACE_MS })).toBe('offline');
  });
  it('gives the first load the longer grace', () => {
    const first = { ...base, hasEverConnected: false };
    expect(connectionStatus({ ...first, downForMs: RECONNECT_GRACE_MS })).toBe('connecting');
    expect(connectionStatus({ ...first, downForMs: FIRST_LOAD_GRACE_MS })).toBe('offline');
  });
});

describe('retryConnection', () => {
  it('reloads only when the browser says it has a network', () => {
    const reload = vi.fn();
    expect(retryConnection(false, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(retryConnection(true, reload)).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('tries the connection and loads nothing while something they sent is waiting', async () => {
    const reload = vi.fn();
    const found = vi.fn();
    window.addEventListener('online', found);
    let land = () => {};
    const sent = sending('comment', new Promise<void>((done) => (land = done)));
    expect(retryConnection(false, reload)).toBe(false);
    expect(found).not.toHaveBeenCalled();
    expect(retryConnection(true, reload)).toBe(true);
    expect(found).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    land();
    await sent;
    retryConnection(true, reload);
    expect(reload).toHaveBeenCalledOnce();
    expect(found).toHaveBeenCalledOnce();
    window.removeEventListener('online', found);
  });
});

describe('useBrowserOnline', () => {
  afterEach(() => setOnline(true));
  it('follows the online and offline events', () => {
    setOnline(true);
    const { result } = renderHook(() => useBrowserOnline());
    expect(result.current).toBe(true);
    act(() => setOnline(false));
    expect(result.current).toBe(false);
  });
});

describe('useConnection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-16T12:00:00Z'));
    setOnline(true);
    convex.state = { isWebSocketConnected: false, hasEverConnected: false, connectionRetries: 0 };
  });
  afterEach(() => {
    vi.useRealTimers();
    setOnline(true);
  });

  it('starts connecting, never offline, and reads online once the socket opens', () => {
    const { result, rerender } = renderHook(() => useConnection());
    expect(result.current.status).toBe('connecting');
    expect(result.current.firstLoad).toBe(true);
    convex.state = { isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 };
    rerender();
    expect(result.current.status).toBe('online');
    expect(result.current.firstLoad).toBe(false);
    expect(result.current.lastConnectedAt).toBe(Date.now());
  });

  it('turns a first load offline when the grace runs out, and stamps tries every thirty seconds', () => {
    const { result } = renderHook(() => useConnection());
    act(() => {
      vi.advanceTimersByTime(FIRST_LOAD_GRACE_MS + 5);
    });
    expect(result.current.status).toBe('offline');
    expect(result.current.firstLoad).toBe(true);
    const first = result.current.lastTriedAt;
    expect(first).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(RETRY_STAMP_MS);
    });
    expect(result.current.lastTriedAt).toBe((first as number) + RETRY_STAMP_MS);
  });

  it('remembers when the socket dropped and reads offline after the reconnect grace', () => {
    convex.state = { isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 };
    const { result, rerender } = renderHook(() => useConnection());
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    const droppedAt = Date.now();
    convex.state = { isWebSocketConnected: false, hasEverConnected: true, connectionRetries: 0 };
    rerender();
    expect(result.current.status).toBe('connecting');
    expect(result.current.lastConnectedAt).toBe(droppedAt);
    act(() => {
      vi.advanceTimersByTime(RECONNECT_GRACE_MS + 5);
    });
    expect(result.current.status).toBe('offline');
    expect(result.current.firstLoad).toBe(false);
    convex.state = { isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 };
    rerender();
    expect(result.current.status).toBe('online');
    expect(result.current.lastTriedAt).toBeNull();
  });

  it('a server that takes the call and hangs up each time is offline, steadily, from the first drop', () => {
    convex.state = { isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 };
    const { result, rerender } = renderHook(() => useConnection());
    const droppedAt = Date.now();
    const seen: string[] = [];
    for (let tries = 1; tries <= 8; tries++) {
      convex.state = { ...convex.state, isWebSocketConnected: false, connectionRetries: tries };
      rerender();
      act(() => void vi.advanceTimersByTime(3_000));
      seen.push(result.current.status);
      convex.state = { ...convex.state, isWebSocketConnected: true };
      rerender();
      act(() => void vi.advanceTimersByTime(50));
      seen.push(result.current.status);
    }
    // Nothing was heard after the drop, so what's on screen is from then.
    expect(result.current.lastConnectedAt).toBe(droppedAt);
    expect(seen.slice(seen.indexOf('offline')).every((status) => status === 'offline')).toBe(true);
    expect(seen.filter((status) => status === 'offline').length).toBeGreaterThan(8);
    convex.state = { ...convex.state, connectionRetries: 0 };
    rerender();
    expect(result.current.status).toBe('online');
  });

  it('is back when the line has stayed up, though one thing sent before is slow to be answered', () => {
    convex.state = { isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 };
    const { result, rerender } = renderHook(() => useConnection());
    convex.state = { ...convex.state, isWebSocketConnected: false, connectionRetries: 3 };
    rerender();
    act(() => void vi.advanceTimersByTime(60_000));
    expect(result.current.status).toBe('offline');
    convex.state = { ...convex.state, isWebSocketConnected: true };
    rerender();
    act(() => void vi.advanceTimersByTime(STAYED_UP_MS - 1));
    expect(result.current.status).toBe('offline');
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current.status).toBe('online');
    expect(result.current.lastConnectedAt).toBe(Date.now());
    // The next drop is a new one, with its own time to come back in.
    convex.state = { ...convex.state, isWebSocketConnected: false, connectionRetries: 4 };
    rerender();
    expect(result.current.status).toBe('connecting');
  });

  it('finds out that Convex has hung up though it was never told, and that it’s back', () => {
    let up = true;
    holdClient({
      connectionState: () => ({ isWebSocketConnected: up }),
    } as unknown as ConvexReactClient);
    convex.state = { isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 };
    const { result, rerender } = renderHook(() => useConnection());
    act(() => void vi.advanceTimersByTime(60_000));
    expect(result.current.status).toBe('online');
    up = false;
    act(() => void vi.advanceTimersByTime(STILL_THERE_MS));
    expect(result.current.status).toBe('connecting');
    act(() => void vi.advanceTimersByTime(RECONNECT_GRACE_MS + 1));
    expect(result.current.status).toBe('offline');
    // Told at last, as it opens a new line.
    convex.state = { ...convex.state, isWebSocketConnected: false, connectionRetries: 1 };
    rerender();
    expect(result.current.status).toBe('offline');
    up = true;
    convex.state = { ...convex.state, isWebSocketConnected: true, connectionRetries: 0 };
    rerender();
    expect(result.current.status).toBe('online');
  });

  it('reads offline at once when the browser loses its network, and reports nothing to Sentry', () => {
    convex.state = { isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 };
    const { result, rerender } = renderHook(() => useConnection());
    convex.state = { isWebSocketConnected: false, hasEverConnected: true, connectionRetries: 0 };
    act(() => setOnline(false));
    rerender();
    expect(result.current.status).toBe('offline');
    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });
});
