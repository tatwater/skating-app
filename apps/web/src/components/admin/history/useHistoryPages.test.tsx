import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { BODY_HISTORY_OFFERED } from '@skating/core';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetConsoleReads } from '../reads/consoleReads';
import { HistoryFilterPanel, HistoryOlderFoot } from './HistoryFilterParts';
import {
  filteredHead,
  HISTORY_WORDS,
  type HistoryFilter,
  NO_FILTER,
  shownWords,
} from './historyFilter';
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

  // The server ends a page by weight, not by count: a page of heavy rows is shorter than the limit and
  // still says where the next starts; a filter that read its whole allowance finding nothing is an
  // empty page that does too. Neither is the end of the list, and neither is "nothing matches".
  it('a short page and an empty capped page still lead on: Older reads past them', () => {
    const ARGS50 = { ...ARGS, limit: 50 };
    const filter: HistoryFilter = { ...NO_FILTER, what: 'names' };
    const at = (before?: { at: number; id: string }) =>
      JSON.stringify({ ...ARGS50, group: 'names', ...(before && { before }) });
    mocks.answers.set(at(), page([row('a', 30), row('b', 30)], { at: 30, id: 'b' }));
    mocks.answers.set(at({ at: 30, id: 'b' }), page([], { at: 25, id: '' }));
    mocks.answers.set(at({ at: 25, id: '' }), page([row('c', 20)], null));
    const { result, rerender } = renderHook(() =>
      useHistoryPages({
        query: api.bodyConsole.history,
        args: ARGS50,
        base: page([], null) as never,
        rowsOf: (p) => p.entries as unknown as { id: string; createdAt: number }[],
        filter,
        setFilter: () => {},
        now: 0,
        timeZone: 'UTC',
        failedId: 'x',
      }),
    );
    expect(result.current.view).toEqual({ rows: [row('a', 30), row('b', 30)], capped: true });
    expect(result.current.older).not.toBeNull();
    act(() => result.current.older?.());
    rerender();
    // The empty page adds nothing, says the list goes on, and offers Older again.
    expect(result.current.view).toEqual({ rows: [row('a', 30), row('b', 30)], capped: true });
    expect(result.current.olderPending).toBe(false);
    expect(result.current.older).not.toBeNull();
    act(() => result.current.older?.());
    rerender();
    expect(result.current.view).toEqual({
      rows: [row('a', 30), row('b', 30), row('c', 20)],
      capped: false,
    });
    expect(result.current.older).toBeNull();
  });

  it('an empty capped first page is neither a count nor "nothing matches": it says how many it shows', () => {
    const filter: HistoryFilter = { ...NO_FILTER, what: 'names' };
    mocks.answers.set(JSON.stringify({ ...ARGS, group: 'names' }), page([], { at: 25, id: '' }));
    const { result } = setup(filter, page([], null));
    expect(result.current.view).toEqual({ rows: [], capped: true });
    expect(result.current.older).not.toBeNull();
    expect(filteredHead({ shown: 0, capped: true, total: null, filtered: true })).toBeNull();
    render(<HistoryOlderFoot shown={0} onOlder={result.current.older} pending={false} />);
    expect(screen.getByText(shownWords(0))).toBeTruthy();
    expect(screen.getByRole('button', { name: HISTORY_WORDS.older })).toBeTruthy();
    expect(screen.queryByText(HISTORY_WORDS.noMatch)).toBeNull();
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

  it.each([
    ['a body', api.bodyConsole.history, 'waterBodyId'],
    ['a person', api.people.history, 'userId'],
  ] as const)(
    'on %s, another subject starts over: no cursor, no held page, never a render of the last one’s rows',
    (_, query, idKey) => {
      const argsOf = (id: string) => ({ [idKey]: id, limit: 2 });
      const one = page([row('a', 30), row('b', 20)], { at: 20, id: 'b' });
      const two = page([row('x', 50), row('y', 40)], { at: 40, id: 'y' });
      mocks.answers.set(
        JSON.stringify({ ...argsOf('one'), before: { at: 20, id: 'b' } }),
        page([row('c', 10)], null),
      );
      const seen: { id: string; rows: string[] }[] = [];
      const { result, rerender } = renderHook(
        ({ id, b }) => {
          const pages = useHistoryPages({
            query: query as typeof api.bodyConsole.history,
            args: argsOf(id) as never,
            base: b as never,
            rowsOf: (p) => p.entries as unknown as { id: string; createdAt: number }[],
            filter: NO_FILTER,
            setFilter: () => {},
            now: 0,
            timeZone: 'UTC',
            failedId: 'x',
          });
          const view = pages.view;
          seen.push({
            id,
            rows: view === undefined || 'failed' in view ? [] : view.rows.map((r) => r.id),
          });
          return pages;
        },
        { initialProps: { id: 'one', b: one as unknown } },
      );
      act(() => result.current.older?.());
      rerender({ id: 'one', b: one });
      expect(result.current.view).toEqual({
        rows: [row('a', 30), row('b', 20), row('c', 10)],
        capped: false,
      });
      seen.length = 0;
      mocks.asked.length = 0;
      rerender({ id: 'two', b: two });
      rerender({ id: 'two', b: two });
      // Every render on the second subject drew its own rows alone.
      expect(seen.length).toBeGreaterThan(0);
      for (const r of seen) expect(r).toEqual({ id: 'two', rows: ['x', 'y'] });
      expect(result.current.view).toEqual({ rows: [row('x', 50), row('y', 40)], capped: true });
      // The first subject's cursor was never asked of the second.
      expect(mocks.asked.some((a) => a.includes('"before"'))).toBe(false);
      expect(result.current.older).not.toBeNull();
    },
  );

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

describe('A range, through the address', () => {
  const FROM = HISTORY_WORDS.rangeFrom;
  const TO = HISTORY_WORDS.rangeTo;

  function UrlPanel({ subject }: { subject: string }) {
    const { filter, setFilter } = useHistoryFilterUrl(BODY_HISTORY_OFFERED, subject);
    return (
      <HistoryFilterPanel
        filter={filter}
        groups={BODY_HISTORY_OFFERED}
        who={[]}
        machine={false}
        onChange={setFilter}
      />
    );
  }

  function drawn(start: Record<string, unknown>) {
    mocks.search = start;
    // The address as the router keeps it: each write replaces it, and the page draws from it again.
    mocks.navigate.mockImplementation(
      (to: { search: (prev: Record<string, unknown>) => Record<string, unknown> }) => {
        mocks.search = to.search(mocks.search);
      },
    );
    const view = render(<UrlPanel subject="b1" />);
    return { ...view, redraw: (subject = 'b1') => view.rerender(<UrlPanel subject={subject} />) };
  }

  it('keeps its day fields open until both days are in, then puts the whole range in the address', () => {
    const { redraw } = drawn({ tab: 'names', hwhen: 'season' });
    expect(screen.queryByLabelText(FROM)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'A range' }));
    redraw();
    // The address can't hold half a range: it says any time, and the page holds the range open.
    expect(mocks.search).toEqual({ tab: 'names' });
    expect(screen.getByRole('button', { name: 'A range' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText(FROM), { target: { value: '2026-11-01' } });
    redraw();
    expect(mocks.search).toEqual({ tab: 'names' });
    expect(screen.getByLabelText(FROM)).toHaveValue('2026-11-01');
    fireEvent.change(screen.getByLabelText(TO), { target: { value: '2026-12-01' } });
    redraw();
    expect(mocks.search).toEqual({
      tab: 'names',
      hwhen: 'range',
      hfrom: '2026-11-01',
      hto: '2026-12-01',
    });
    expect(screen.getByLabelText(FROM)).toHaveValue('2026-11-01');
    expect(screen.getByLabelText(TO)).toHaveValue('2026-12-01');
    // Another choice of When lets the range go.
    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));
    redraw();
    expect(mocks.search).toEqual({ tab: 'names', hwhen: 'last30' });
    expect(screen.queryByLabelText(FROM)).toBeNull();
  });

  it('a half-made range gives way to an address that changes under it, and to another subject', () => {
    const { redraw } = drawn({ tab: 'names' });
    fireEvent.click(screen.getByRole('button', { name: 'A range' }));
    redraw();
    expect(screen.getByLabelText(FROM)).toBeInTheDocument();
    // Another body's page doesn't inherit it.
    redraw('b2');
    expect(screen.queryByLabelText(FROM)).toBeNull();
    redraw('b1');
    expect(screen.getByLabelText(FROM)).toBeInTheDocument();
    // Back to an entry that says this season.
    mocks.search = { tab: 'names', hwhen: 'season' };
    redraw();
    expect(screen.queryByLabelText(FROM)).toBeNull();
    expect(screen.getByRole('button', { name: 'This season' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
