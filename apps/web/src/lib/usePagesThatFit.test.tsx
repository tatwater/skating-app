import { act, renderHook } from '@testing-library/react';
import type { PaginatedQueryReference } from 'convex/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  /** What the server makes of one ask. */
  serve: (() => undefined) as (args: Ask) => unknown,
  asks: [] as Ask[],
  captured: [] as unknown[],
  sentry: true,
}));
interface Ask {
  paginationOpts: { numItems: number; cursor: string | null; id: number; endCursor?: string };
  plain?: boolean;
  filter?: string;
}

vi.mock('@sentry/tanstackstart-react', () => ({
  captureException: (e: unknown) => m.captured.push(e),
}));
vi.mock('./env', () => ({
  isConfigured: {
    get sentry() {
      return m.sentry;
    },
  },
}));
vi.mock('convex/react', () => ({
  useQueries: (queries: Record<string, { args: Ask }>) =>
    Object.fromEntries(
      Object.entries(queries).map(([key, { args }]) => {
        if (!m.asks.some((a) => a.paginationOpts.id === args.paginationOpts.id)) m.asks.push(args);
        return [key, m.serve(args)];
      }),
    ),
}));

import { api } from '@skating/convex/api';
import { usePagesThatFit } from './usePagesThatFit';

const query = api.posts.listFeed as unknown as PaginatedQueryReference;
const TIMED_OUT = new Error('Function execution timed out (maximum duration: 1s)');

/** A list of `n` rows; a page holding any of `heavy` beside others can't be read, nor one of `broken` at all. */
function list(n: number, { heavy = [] as number[], broken = [] as number[], most = 100 } = {}) {
  return ({ paginationOpts: { numItems, cursor }, plain }: Ask) => {
    const from = cursor === null ? 0 : Number(cursor);
    const rows = Array.from({ length: Math.min(numItems, n - from) }, (_, i) => from + i);
    if (rows.length > most) return TIMED_OUT;
    if (rows.length > 1 && rows.some((r) => heavy.includes(r))) return TIMED_OUT;
    if (plain !== true && rows.some((r) => broken.includes(r))) return TIMED_OUT;
    const to = from + rows.length;
    return {
      page: rows.map((r) => (plain === true ? `plain ${r}` : r)),
      isDone: to >= n,
      continueCursor: String(to),
    };
  };
}

const named = (r: number) => ({ postId: `p${r}`, notLoaded: true });

const use = (
  args: Record<string, unknown> | 'skip' = {},
  onRefused?: (what: 'again' | 'more') => void,
) =>
  renderHook(
    ({ args }) =>
      usePagesThatFit(query, args as never, {
        initialNumItems: 20,
        ...(onRefused ? { onRefused } : {}),
      }),
    { initialProps: { args } },
  );
const sizes = () => m.asks.map((a) => (a.plain === true ? 'plain' : a.paginationOpts.numItems));

beforeEach(() => {
  m.serve = () => undefined;
  m.asks = [];
  m.captured = [];
  m.sentry = true;
});

describe('usePagesThatFit', () => {
  it('reads a list that fits as it always was: a page, then the next when asked', () => {
    m.serve = list(25);
    const { result } = use();
    expect(result.current).toMatchObject({ status: 'CanLoadMore' });
    expect(result.current.results).toHaveLength(20);
    act(() => result.current.loadMore(20));
    expect(result.current.status).toBe('Exhausted');
    expect(result.current.results).toHaveLength(25);
    expect(sizes()).toEqual([20, 20]);
    expect(m.captured).toEqual([]);
    // Nothing more to load: asking does nothing.
    act(() => result.current.loadMore(20));
    expect(m.asks).toHaveLength(2);
  });

  it('asks for a smaller page where the first is too much, and the rest is a Load more away', () => {
    m.serve = list(20, { most: 6 });
    const { result } = use();
    expect(sizes()).toEqual([20, 10, 5]);
    expect(result.current.results).toEqual([0, 1, 2, 3, 4]);
    expect(result.current.status).toBe('CanLoadMore');
    expect(m.captured).toEqual([TIMED_OUT, TIMED_OUT]);
    // Twice what worked, not the twenty that didn't; and what was up stays up.
    act(() => result.current.loadMore(20));
    expect(sizes()).toEqual([20, 10, 5, 10, 5]);
    expect(result.current.results).toHaveLength(10);
  });

  it('takes the server sending a page back to be split as the same thing, and nothing to report', () => {
    const fits = list(20, {});
    m.serve = (ask) =>
      ask.paginationOpts.numItems > 5
        ? { page: [], isDone: false, continueCursor: '20', pageStatus: 'SplitRequired' }
        : fits(ask);
    const { result } = use();
    expect(result.current.results).toHaveLength(5);
    expect(result.current.status).toBe('CanLoadMore');
    expect(m.captured).toEqual([]);
  });

  it('gets one post that can’t be read at all by its name, and goes on past it', () => {
    m.serve = list(4, { heavy: [0], broken: [0] });
    const { result } = use();
    expect(sizes()).toEqual([20, 10, 5, 2, 1, 'plain']);
    expect(result.current.results).toEqual(['plain 0']);
    act(() => result.current.loadMore(20));
    expect(result.current.results).toEqual(['plain 0', 1, 2]);
  });

  it('throws only when there is nothing at all to show, and never asks for ever', () => {
    m.serve = () => TIMED_OUT;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => use()).toThrow(TIMED_OUT);
    quiet.mockRestore();
    expect(new Set(m.asks.map((a) => a.paginationOpts.id)).size).toBeLessThanOrEqual(12);
  });

  it('keeps what it has when a later page can’t be read, and lets the reader try again', () => {
    let down = true;
    const whole = list(25);
    m.serve = (ask) => (ask.paginationOpts.cursor !== null && down ? TIMED_OUT : whole(ask));
    const { result } = use();
    act(() => result.current.loadMore(20));
    expect(result.current.results).toHaveLength(20);
    expect(result.current.status).toBe('CanLoadMore');
    const before = m.asks.length;
    down = false;
    act(() => result.current.loadMore(20));
    expect(m.asks).toHaveLength(before + 1);
    expect(result.current.results).toHaveLength(21);
  });

  it('keeps a page up while a smaller one is fetched, when a live page outgrows its read', () => {
    m.serve = list(20);
    const { result, rerender } = use();
    expect(result.current.results).toHaveLength(20);
    const small = list(20, { most: 10 });
    let waiting = true;
    m.serve = (ask) => (ask.paginationOpts.numItems <= 10 && waiting ? undefined : small(ask));
    rerender({ args: {} });
    expect(result.current.results).toHaveLength(20);
    expect(result.current.status).toBe('LoadingMore');
    // Nothing to ask for until it's in.
    const before = m.asks.length;
    act(() => result.current.loadMore(20));
    expect(m.asks).toHaveLength(before);
    waiting = false;
    rerender({ args: {} });
    expect(result.current.results).toHaveLength(10);
    expect(result.current.status).toBe('CanLoadMore');
  });

  it('starts again from the top when its place in the list is gone', () => {
    m.serve = list(40);
    const { result, rerender } = use();
    act(() => result.current.loadMore(20));
    expect(result.current.results).toHaveLength(40);
    let lost = true;
    const whole = list(40);
    m.serve = (ask) => {
      if (ask.paginationOpts.cursor === null) return whole(ask);
      const answer = lost ? new Error('InvalidCursor: gone') : whole(ask);
      lost = false;
      return answer;
    };
    rerender({ args: {} });
    expect(result.current.results).toHaveLength(20);
    expect(m.captured).toEqual([]);
  });

  it('starts over on new arguments, and reads nothing while skipped', () => {
    m.serve = list(20, { most: 10 });
    const { result, rerender } = use('skip');
    expect(result.current).toMatchObject({ status: 'LoadingFirstPage', results: [] });
    expect(m.asks).toEqual([]);
    rerender({ args: { filter: 'a' } });
    expect(result.current.results).toHaveLength(10);
    rerender({ args: { filter: 'b' } });
    expect(m.asks.at(-1)?.filter).toBe('b');
    expect(sizes()).toEqual([20, 10, 20, 10]);
  });

  describe('a post that came without what’s in it, asked for again', () => {
    /** Three posts, one to a page after the first couldn't be read: the first by its name alone. */
    const three = (down: () => boolean) => (ask: Ask) => {
      const at = Number(ask.paginationOpts.cursor ?? 0);
      if (at > 0) return { page: [{ postId: `p${at}` }], isDone: at === 2, continueCursor: '2' };
      if (ask.plain === true) return { page: [named(0)], isDone: false, continueCursor: '1' };
      return down() ? TIMED_OUT : { page: [{ postId: 'p0' }], isDone: false, continueCursor: '1' };
    };

    it('takes its own place once it’s read, and what came after it stays', () => {
      let down = true;
      const still = vi.fn();
      m.serve = three(() => down);
      const { result } = use({}, still);
      act(() => result.current.loadMore(20));
      act(() => result.current.loadMore(20));
      expect(result.current.results).toEqual([named(0), { postId: 'p1' }, { postId: 'p2' }]);
      down = false;
      act(() => result.current.tryAgain('p0'));
      expect(result.current.results).toEqual([
        { postId: 'p0' },
        { postId: 'p1' },
        { postId: 'p2' },
      ]);
      expect(result.current.status).toBe('Exhausted');
      expect(still).not.toHaveBeenCalled();
      // Whole now: there's nothing to ask for again.
      const before = m.asks.length;
      act(() => result.current.tryAgain('p0'));
      expect(m.asks).toHaveLength(before);
    });

    it('stays as it is while that’s on its way, and says so once when it’s no better', () => {
      const still = vi.fn();
      let waiting = false;
      const serve = three(() => true);
      m.serve = (ask) =>
        waiting && ask.plain !== true && ask.paginationOpts.cursor === null
          ? undefined
          : serve(ask);
      const { result, rerender } = use({}, still);
      act(() => result.current.loadMore(20));
      act(() => result.current.loadMore(20));
      const all = [named(0), { postId: 'p1' }, { postId: 'p2' }];
      waiting = true;
      act(() => result.current.tryAgain('p0'));
      expect(result.current).toMatchObject({ results: all, trying: ['p0'], status: 'LoadingMore' });
      waiting = false;
      rerender({ args: {} });
      expect(result.current).toMatchObject({ results: all, trying: [] });
      expect(still).toHaveBeenCalledTimes(1);
      // And it can be asked for again.
      act(() => result.current.tryAgain('p0'));
      expect(still.mock.calls).toEqual([['again'], ['again']]);
    });

    it('says nothing when it’s read, and then can’t be much later', () => {
      let down = true;
      const told = vi.fn();
      m.serve = three(() => down);
      const { result, rerender } = use({}, told);
      down = false;
      act(() => result.current.tryAgain('p0'));
      expect(result.current.results[0]).toEqual({ postId: 'p0' });
      down = true;
      rerender({ args: {} });
      expect(result.current.results[0]).toEqual(named(0));
      expect(told).not.toHaveBeenCalled();
    });

    it('can be tried while another page loads, and after one that didn’t come', () => {
      let down = true;
      const serve = three(() => down);
      let later: unknown;
      m.serve = (ask) => (ask.paginationOpts.cursor !== null ? later : serve(ask));
      const { result, rerender } = use();
      act(() => result.current.loadMore(20));
      expect(result.current.status).toBe('LoadingMore');
      down = false;
      act(() => result.current.tryAgain('p0'));
      expect(result.current.results).toEqual([{ postId: 'p0' }]);
      // Again from the start, with a next page that never comes.
      down = true;
      later = TIMED_OUT;
      rerender({ args: { filter: 'b' } });
      act(() => result.current.loadMore(20));
      expect(result.current.failed).toBe(true);
      down = false;
      act(() => result.current.tryAgain('p0'));
      expect(result.current).toMatchObject({ results: [{ postId: 'p0' }], failed: false });
    });
  });

  describe('while the list is live', () => {
    /** Rows by their place. Newer ones come in at the top, where a page that has no end of its own starts. */
    const live = (rows: () => string[], broken: string[] = [], most = 100) => {
      const pages = new Map<number, string>();
      return ({ paginationOpts: { id, numItems, cursor, endCursor }, plain }: Ask) => {
        const all = rows();
        const from = cursor === null ? 0 : all.indexOf(cursor) + 1;
        const end = endCursor ?? pages.get(id);
        const to = end !== undefined ? all.indexOf(end) + 1 : Math.min(all.length, from + numItems);
        const page = all.slice(from, to);
        const last = page[page.length - 1] as string;
        pages.set(id, last);
        if (page.length > most)
          return {
            page: [],
            isDone: false,
            continueCursor: last,
            pageStatus: 'SplitRequired',
            splitCursor: page[Math.floor(page.length / 2) - 1],
          };
        if (page.some((r) => broken.includes(r) && !(plain === true && r === last)))
          return TIMED_OUT;
        return {
          page: page.map((r) =>
            plain === true && r === last ? { postId: r, notLoaded: true } : { postId: r },
          ),
          isDone: to >= all.length,
          continueCursor: last,
        };
      };
    };
    const ids = (results: unknown[]) => results.map((r) => (r as { postId: string }).postId);

    it('tries a post again beside one posted since, and loses neither', () => {
      let rows = ['b', 'c', 'd'];
      const broken = ['b'];
      m.serve = live(() => rows, broken);
      const { result, rerender } = use();
      act(() => result.current.loadMore(20));
      act(() => result.current.loadMore(20));
      expect(result.current.results[0]).toEqual({ postId: 'b', notLoaded: true });
      rows = ['a', ...rows];
      rerender({ args: {} });
      // The new one was never tried without its reports, so it has them.
      expect(result.current.results.slice(0, 2)).toEqual([
        { postId: 'a' },
        { postId: 'b', notLoaded: true },
      ]);
      act(() => result.current.tryAgain('b'));
      expect(ids(result.current.results)).toEqual(['a', 'b', 'c', 'd']);
      broken.pop();
      act(() => result.current.tryAgain('b'));
      expect(result.current.results).toEqual(['a', 'b', 'c', 'd'].map((postId) => ({ postId })));
    });

    it('keeps a reader’s place far down when what was posted since is too much for the first page', () => {
      let rows = Array.from({ length: 60 }, (_, i) => `p${i}`);
      m.serve = live(() => rows, [], 20);
      const { result, rerender } = use();
      act(() => result.current.loadMore(20));
      act(() => result.current.loadMore(20));
      expect(result.current.results).toHaveLength(60);
      rows = ['new', ...rows];
      rerender({ args: {} });
      expect(ids(result.current.results)).toEqual(rows);
      expect(result.current.status).toBe('Exhausted');
    });
  });

  it('says so once when the next page doesn’t come, and waits for the reader', () => {
    const told = vi.fn();
    const whole = list(25);
    m.serve = (ask) => (ask.paginationOpts.cursor !== null ? TIMED_OUT : whole(ask));
    const { result, rerender } = use({}, told);
    expect(result.current.failed).toBe(false);
    act(() => result.current.loadMore(20));
    expect(told.mock.calls).toEqual([['more']]);
    expect(result.current).toMatchObject({ failed: true, status: 'CanLoadMore' });
    const before = m.asks.length;
    rerender({ args: {} });
    expect(m.asks).toHaveLength(before);
    m.serve = whole;
    act(() => result.current.loadMore(20));
    expect(result.current.failed).toBe(false);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('says nothing to Sentry where there is none', () => {
    m.sentry = false;
    m.serve = list(20, { most: 10 });
    use();
    expect(m.captured).toEqual([]);
  });
});
