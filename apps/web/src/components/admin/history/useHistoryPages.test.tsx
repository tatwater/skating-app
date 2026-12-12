import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetConsoleReads } from '../reads/consoleReads';
import { type HistoryFilter, NO_FILTER } from './historyFilter';
import { useHistoryFilterUrl, useHistoryPages } from './useHistoryPages';

const mocks = vi.hoisted(() => ({
  /** Answers by the read's arguments, as JSON. */
  answers: new Map<string, unknown>(),
  asked: [] as string[],
  navigate: vi.fn(),
  search: {} as Record<string, unknown>,
  said: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useQueries: (queries: Record<string, { args: unknown }>) =>
    Object.fromEntries(
      Object.entries(queries).map(([key, { args }]) => {
        const id = JSON.stringify(args);
        mocks.asked.push(id);
        return [key, mocks.answers.get(id)];
      }),
    ),
}));
vi.mock('@tanstack/react-router', () => ({
  useSearch: () => mocks.search,
  useNavigate: () => mocks.navigate,
}));
vi.mock('../said', () => ({ sayRefusal: mocks.said }));

const BODY = 'body1' as Id<'waterBodies'>;
const ARGS = { waterBodyId: BODY, limit: 2 };
const row = (id: string, at: number) => ({ id, createdAt: at });
const page = (
  rows: { id: string; createdAt: number }[],
  next: { at: number; id: string } | null,
) => ({
  entries: rows,
  capped: next !== null,
  next,
});

function setup(filter: HistoryFilter, base: unknown) {
  return renderHook(
    ({ f }) =>
      useHistoryPages({
        query: api.bodyConsole.history,
        args: ARGS,
        base: base as never,
        rowsOf: (p) => p.entries as unknown as { id: string; createdAt: number }[],
        filter: f,
        setFilter: () => {},
        now: Date.UTC(2026, 9, 14),
        timeZone: 'UTC',
        failedId: 'history:body1',
      }),
    { initialProps: { f: filter } },
  );
}

beforeEach(() => {
  mocks.answers.clear();
  mocks.asked.length = 0;
  mocks.navigate.mockReset();
  mocks.said.mockReset();
  mocks.search = {};
  resetConsoleReads();
});

describe('History’s pages', () => {
  it('with no filter is the page’s own read, and Older appends the next page', () => {
    const base = page([row('a', 30), row('b', 20)], { at: 20, id: 'b' });
    mocks.answers.set(
      JSON.stringify({ ...ARGS, before: { at: 20, id: 'b' } }),
      page([row('c', 10)], null),
    );
    const { result, rerender } = setup(NO_FILTER, base);
    expect(result.current.on).toBe(false);
    expect(result.current.view).toEqual({ rows: [row('a', 30), row('b', 20)], capped: true });
    // The whole wasn't read: no total.
    expect(result.current.total).toBeNull();
    act(() => result.current.older?.());
    rerender({ f: NO_FILTER });
    expect(result.current.view).toEqual({
      rows: [row('a', 30), row('b', 20), row('c', 10)],
      capped: false,
    });
    expect(result.current.older).toBeNull();
  });

  it('holds the rows drawn while an Older page is on its way', () => {
    const base = page([row('a', 30)], { at: 30, id: 'a' });
    const { result, rerender } = setup(NO_FILTER, base);
    act(() => result.current.older?.());
    rerender({ f: NO_FILTER });
    expect(result.current.view).toEqual({ rows: [row('a', 30)], capped: true });
    expect(result.current.olderPending).toBe(true);
    expect(result.current.older).toBeNull();
  });

  it('a filter reads its own first page; the whole’s count stands beside it', () => {
    const base = page([row('a', 30), row('b', 20)], null);
    const filter: HistoryFilter = { ...NO_FILTER, what: 'names', who: 'machine' };
    mocks.answers.set(
      JSON.stringify({ ...ARGS, group: 'names', actor: 'machine' }),
      page([row('b', 20)], null),
    );
    const { result } = setup(filter, base);
    expect(result.current.on).toBe(true);
    expect(result.current.view).toEqual({ rows: [row('b', 20)], capped: false });
    expect(result.current.total).toBe(2);
  });

  it('a filter changed starts over from the newest', () => {
    const base = page([row('a', 30)], { at: 30, id: 'a' });
    mocks.answers.set(JSON.stringify({ ...ARGS, before: { at: 30, id: 'a' } }), page([], null));
    const { result, rerender } = setup(NO_FILTER, base);
    act(() => result.current.older?.());
    rerender({ f: NO_FILTER });
    expect(mocks.asked).toContain(JSON.stringify({ ...ARGS, before: { at: 30, id: 'a' } }));
    mocks.asked.length = 0;
    rerender({ f: { ...NO_FILTER, what: 'access' } });
    rerender({ f: { ...NO_FILTER, what: 'access' } });
    expect(new Set(mocks.asked)).toEqual(new Set([JSON.stringify({ ...ARGS, group: 'access' })]));
    expect(result.current.view).toBeUndefined();
  });

  it('a read that fails is a toast with Try again', () => {
    mocks.answers.set(JSON.stringify({ ...ARGS, group: 'places' }), new Error('down'));
    const { result } = setup({ ...NO_FILTER, what: 'places' }, page([], null));
    expect(result.current.view).toMatchObject({ failed: true });
    expect(mocks.said).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'The history didn’t load.',
        id: 'history:body1',
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
  });

  it('a row written meanwhile is on one page, never on none', () => {
    const { result, rerender } = renderHook(
      ({ b }) =>
        useHistoryPages({
          query: api.bodyConsole.history,
          args: ARGS,
          base: b as never,
          rowsOf: (p) => p.entries as unknown as { id: string; createdAt: number }[],
          filter: NO_FILTER,
          setFilter: () => {},
          now: 0,
          timeZone: 'UTC',
          failedId: 'x',
        }),
      { initialProps: { b: page([row('a', 30), row('b', 20)], { at: 20, id: 'b' }) as unknown } },
    );
    mocks.answers.set(
      JSON.stringify({ ...ARGS, before: { at: 20, id: 'b' } }),
      page([row('c', 10)], null),
    );
    act(() => result.current.older?.());
    rerender({ b: page([row('a', 30), row('b', 20)], { at: 20, id: 'b' }) });
    expect(result.current.view).toEqual({
      rows: [row('a', 30), row('b', 20), row('c', 10)],
      capped: false,
    });
    // A new row pushes b off the first page: the next page re-reads from a, holding c meanwhile.
    rerender({ b: page([row('n', 40), row('a', 30)], { at: 30, id: 'a' }) });
    expect(mocks.asked).toContain(JSON.stringify({ ...ARGS, before: { at: 30, id: 'a' } }));
    expect(result.current.view).toEqual({
      rows: [row('n', 40), row('a', 30), row('c', 10)],
      capped: false,
    });
    expect(result.current.older).toBeNull();
    expect(result.current.olderPending).toBe(false);
    mocks.answers.set(
      JSON.stringify({ ...ARGS, before: { at: 30, id: 'a' } }),
      page([row('b', 20), row('c', 10)], null),
    );
    rerender({ b: page([row('n', 40), row('a', 30)], { at: 30, id: 'a' }) });
    expect(result.current.view).toEqual({
      rows: [row('n', 40), row('a', 30), row('b', 20), row('c', 10)],
      capped: false,
    });
    // A row gone from the first page: the next page's held rows never repeat one shown above.
    mocks.answers.delete(JSON.stringify({ ...ARGS, before: { at: 20, id: 'b' } }));
    rerender({ b: page([row('a', 30), row('b', 20)], { at: 20, id: 'b' }) });
    expect(mocks.asked).toContain(JSON.stringify({ ...ARGS, before: { at: 20, id: 'b' } }));
    expect(result.current.view).toEqual({
      rows: [row('a', 30), row('b', 20), row('c', 10)],
      capped: false,
    });
  });

  it('a page above that now reaches the end drops the pages under it', () => {
    const { result, rerender } = renderHook(
      ({ b }) =>
        useHistoryPages({
          query: api.bodyConsole.history,
          args: ARGS,
          base: b as never,
          rowsOf: (p) => p.entries as unknown as { id: string; createdAt: number }[],
          filter: NO_FILTER,
          setFilter: () => {},
          now: 0,
          timeZone: 'UTC',
          failedId: 'x',
        }),
      { initialProps: { b: page([row('a', 30)], { at: 30, id: 'a' }) as unknown } },
    );
    mocks.answers.set(
      JSON.stringify({ ...ARGS, before: { at: 30, id: 'a' } }),
      page([row('b', 20)], null),
    );
    act(() => result.current.older?.());
    rerender({ b: page([row('a', 30)], { at: 30, id: 'a' }) });
    expect(result.current.view).toEqual({ rows: [row('a', 30), row('b', 20)], capped: false });
    rerender({ b: page([row('a', 30)], null) });
    rerender({ b: page([row('a', 30)], null) });
    expect(result.current.view).toEqual({ rows: [row('a', 30)], capped: false });
    expect(result.current.older).toBeNull();
  });

  it('a Who the server couldn’t read as anyone’s is dropped from the filter', () => {
    const setFilter = vi.fn();
    const filter: HistoryFilter = { ...NO_FILTER, who: 'forged' };
    mocks.answers.set(JSON.stringify({ ...ARGS, actor: 'forged' }), {
      ...page([row('a', 30)], null),
      whoDropped: true,
    });
    renderHook(() =>
      useHistoryPages({
        query: api.bodyConsole.history,
        args: ARGS,
        base: page([], null) as never,
        rowsOf: (p) => p.entries as unknown as { id: string; createdAt: number }[],
        filter,
        setFilter,
        now: 0,
        timeZone: 'UTC',
        failedId: 'x',
      }),
    );
    expect(setFilter).toHaveBeenCalledWith({ ...NO_FILTER, who: null });
  });

  it('asks nothing for a viewer who can’t read History', () => {
    const { result } = renderHook(() =>
      useHistoryPages({
        query: api.bodyConsole.history,
        args: null,
        base: null,
        rowsOf: () => [],
        filter: { ...NO_FILTER, what: 'names' },
        setFilter: () => {},
        now: 0,
        timeZone: 'UTC',
        failedId: 'x',
      }),
    );
    expect(result.current.view).toBeUndefined();
    expect(mocks.asked).toEqual([]);
  });
});

describe('the filter in the address', () => {
  it('reads the valid params and writes a new filter in place of the old', () => {
    mocks.search = { hwhat: 'places', hwho: 'u1', tab: 'names' };
    const { result } = renderHook(() =>
      useHistoryFilterUrl(['names', 'places', 'access', 'standing', 'hazards', 'record']),
    );
    expect(result.current.filter).toEqual({ ...NO_FILTER, what: 'places', who: 'u1' });
    act(() => result.current.setFilter({ ...NO_FILTER, when: 'season' }));
    const call = mocks.navigate.mock.calls[0]?.[0] as {
      replace: boolean;
      search: (prev: Record<string, unknown>) => Record<string, unknown>;
    };
    expect(call.replace).toBe(true);
    expect(call.search({ tab: 'names', hwhat: 'places', hwho: 'u1' })).toEqual({
      tab: 'names',
      hwhen: 'season',
    });
  });
});
