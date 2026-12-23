import { WATCH_WORDS } from '@skating/core';
import { renderHook } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useWatchConnection,
  type WatchConnectionStatus,
  watchPostingClosedWords,
  watchView,
} from './watchConnection';

const h = vi.hoisted(() => ({
  auth: { isLoading: false, isAuthenticated: true },
  answer: undefined as unknown,
  calls: [] as Array<{ name: string; args: unknown }>,
}));

vi.mock('convex/react', () => ({
  useConvexAuth: () => h.auth,
  useQuery: (ref: unknown, args: unknown) => {
    if (args === 'skip') return undefined;
    h.calls.push({ name: getFunctionName(ref as never), args });
    return h.answer;
  },
}));

const status = (over: Partial<WatchConnectionStatus> = {}): WatchConnectionStatus => ({
  provider: 'garmin',
  brand: 'Garmin',
  available: true,
  connected: false,
  connectedAt: null,
  accountName: null,
  refusal: null,
  invited: true,
  ...over,
});

beforeEach(() => {
  h.auth = { isLoading: false, isAuthenticated: true };
  h.answer = undefined;
  h.calls = [];
});

describe('watchView', () => {
  it('is today’s row while loading, signed out, or for anyone not invited', () => {
    expect(watchView(undefined)).toEqual({ kind: 'soon' });
    expect(watchView(null)).toEqual({ kind: 'soon' });
    expect(
      watchView(status({ invited: false, refusal: WATCH_WORDS.notInvited('Garmin') })),
    ).toEqual({ kind: 'soon' });
  });

  it('stays as it was for a refusal other than the invitation (a minor, an account leaving)', () => {
    expect(watchView(status({ refusal: WATCH_WORDS.minor }))).toEqual({ kind: 'soon' });
  });

  it('offers a connect to an invitee, saying whether the maker is wired yet', () => {
    expect(watchView(status())).toEqual({ kind: 'ready', available: true });
    expect(watchView(status({ available: false }))).toEqual({ kind: 'ready', available: false });
  });

  it('is connected whatever the invitation says now', () => {
    expect(
      watchView(
        status({
          connected: true,
          invited: false,
          connectedAt: 5,
          accountName: 'kd',
          refusal: WATCH_WORDS.notInvited('Garmin'),
        }),
      ),
    ).toEqual({ kind: 'connected', since: 5, accountName: 'kd' });
  });
});

describe('watchPostingClosedWords', () => {
  const closed = WATCH_WORDS.postingClosed('Garmin');

  it('finds the posting switch, whole or after a lake’s name', () => {
    expect(watchPostingClosedWords(closed)).toBe(closed);
    expect(watchPostingClosedWords(`Mascoma Lake: ${closed}`)).toBe(closed);
  });

  it('is null for any other refusal', () => {
    expect(watchPostingClosedWords('That report is too long.')).toBeNull();
  });
});

describe('useWatchConnection', () => {
  it('asks nothing while signed out', () => {
    h.auth = { isLoading: false, isAuthenticated: false };
    const { result } = renderHook(() => useWatchConnection('garmin'));
    expect(h.calls).toEqual([]);
    expect(result.current).toEqual({ view: { kind: 'soon' }, status: undefined, loading: true });
  });

  it('keeps the last answer when the sign-in lapses, as it does offline', () => {
    h.answer = status({ connected: true, connectedAt: 1 });
    const { result, rerender } = renderHook(() => useWatchConnection('garmin'));
    expect(result.current.view.kind).toBe('connected');
    h.auth = { isLoading: false, isAuthenticated: false };
    h.answer = undefined;
    rerender();
    expect(result.current.view.kind).toBe('connected');
    expect(result.current.loading).toBe(false);
    // Back again, and the new answer takes over.
    h.auth = { isLoading: false, isAuthenticated: true };
    h.answer = status({ connected: false });
    rerender();
    expect(result.current.view.kind).toBe('ready');
  });

  it('reads the person’s status for the maker, loading until it answers', () => {
    const { result, rerender } = renderHook(() => useWatchConnection('garmin'));
    expect(h.calls).toEqual([{ name: 'connections:status', args: { provider: 'garmin' } }]);
    expect(result.current.loading).toBe(true);
    h.answer = status({ connected: true, connectedAt: 1 });
    rerender();
    expect(result.current.loading).toBe(false);
    expect(result.current.view.kind).toBe('connected');
  });
});
