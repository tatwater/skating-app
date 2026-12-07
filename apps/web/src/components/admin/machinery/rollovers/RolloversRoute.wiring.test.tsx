import {
  machineryReadClock,
  ROLLOVER_JOBS,
  ROLLOVER_RECURRENCE_JOB,
  ROLLOVER_STANDING_JOB,
  rolloverCountdown,
} from '@skating/core';
import { act, fireEvent, render, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { AT_REST, NOW, OCT_DRY, OCT_SUMMARY, SEED } from './rolloversFixtures';
import type { RolloversSearch } from './rolloversSearch';
import * as R from './rolloversWords';

/**
 * **Rollovers, wired**: the real route, the real page under it and the real sidebar provider, with
 * only the router, the role, the read layer, the toast, the runs drawer and W-B's two slots stood in.
 * Every read is recorded by name with its arguments and answered from `h.answers`; nothing reaches a
 * deployment, and no press is made.
 */

type Asked = { name: string; args: Record<string, unknown> };
type DrawerProps = {
  job: string;
  open: boolean;
  tabs?: readonly string[];
  onClose: () => void;
  onJobChange?: (job: string) => void;
  footOf?: (job: string) => ReactNode;
  labelOf?: (job: string) => string;
  stripRangeOf?: (job: string, now: number) => { from: number; label: string };
};
const h = {
  can: (_c: string) => true,
  search: {} as RolloversSearch,
  asked: [] as Asked[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  drawer: [] as DrawerProps[],
  detail: [] as Record<string, unknown>[],
  presses: [] as {
    which: string;
    seasons: unknown;
    now: number;
    onSelect?: (s: { kind: 'season'; season: number }) => void;
  }[],
  narrow: false,
};

const navigate = vi.fn();
vi.doMock('@tanstack/react-router', () => ({
  useSearch: () => h.search,
  useNavigate: () => navigate,
  Link: ({ children, to, ...p }: { children?: ReactNode; to?: string }) => (
    <a {...p} href={to}>
      {children}
    </a>
  ),
  Outlet: () => null,
}));
vi.doMock('@/lib/useRole', () => ({ useRole: () => ({ can: (c: string) => h.can(c) }) }));
vi.doMock('@/components/admin/reads/consoleReads', async (orig) => {
  const actual = await orig<typeof import('@/components/admin/reads/consoleReads')>();
  return {
    ...actual,
    useConsoleReadSet: (specs: Record<string, { query: never; args: never } | null>) => {
      const reads: Record<string, unknown> = {};
      for (const [k, spec] of Object.entries(specs)) {
        if (spec === null) continue;
        const name = getFunctionName(spec.query);
        h.asked.push({ name, args: spec.args });
        reads[k] = h.answers[name]?.(spec.args);
      }
      return { reads, retry: () => {}, live: true, failed: false, pending: false };
    },
  };
});
vi.doMock('@/components/admin/shell/columnsFit', async (orig) => ({
  ...(await orig<typeof import('@/components/admin/shell/columnsFit')>()),
  useColumnsFit: () => !h.narrow,
}));
const toasts = vi.fn();
vi.doMock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));
vi.doMock('../crons/CronRunsDrawer', async (orig) => ({
  ...(await orig<typeof import('../crons/CronRunsDrawer')>()),
  CronRunsDrawer: (p: DrawerProps) => {
    h.drawer.push(p);
    return p.open ? (
      <div data-slot="drawer-stub" data-job={p.job}>
        {p.footOf?.(p.job)}
      </div>
    ) : null;
  },
}));
vi.doMock('./season/SeasonDetail', () => ({
  SeasonDetail: (p: Record<string, unknown> & { onPage: (n: number) => void }) => {
    h.detail.push(p);
    return (
      <button type="button" data-slot="detail-stub" onClick={() => p.onPage(3)}>
        page
      </button>
    );
  },
}));
vi.doMock('./season/RolloverPresses', () => ({
  RolloverPresses: (p: (typeof h.presses)[number]) => {
    h.presses.push(p);
    return <span data-slot="press-stub" data-which={p.which} />;
  },
}));

const { RolloversRoute } = await import('./RolloversRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');
const { HealthSummaryFixture } = await import('../healthSummary');

const tree = () => (
  <HealthSummaryFixture summary={OCT_SUMMARY}>
    <MachinerySidebarProvider>
      <RolloversRoute />
    </MachinerySidebarProvider>
  </HealthSummaryFixture>
);
const mount = () => render(tree(), { wrapper: KeysProvider });
const asked = (name: string) => h.asked.filter((a) => a.name === name);
const must = <T,>(x: T | null | undefined, what: string): T => {
  if (x == null) throw new Error(`missing: ${what}`);
  return x;
};
const slot = (name: string, root: ParentNode = document) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`), name);
const list = () => within(must(document.querySelector<HTMLElement>('[role="listbox"]'), 'list'));
const PATH = '/admin/machinery/rollovers';
const SEASONS = 'machineryRollovers:seasons';

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(NOW);
  toasts.mockReset();
  navigate.mockReset();
  h.can = () => true;
  h.search = {};
  h.asked = [];
  h.drawer = [];
  h.detail = [];
  h.presses = [];
  h.narrow = false;
  h.answers = { [SEASONS]: () => AT_REST };
});
afterEach(() => vi.useRealTimers());

describe('the reads', () => {
  it('seasons, once, with the current season and no clock; no summary read of its own', () => {
    mount();
    const season = rolloverCountdown(machineryReadClock(NOW)).current;
    expect(season).toBe(2026);
    expect(asked(SEASONS).at(-1)?.args).toEqual({ season: 2026 });
    expect(asked('machineryHealth:summary')).toEqual([]);
    // The page ticks each second; the read's argument holds, so the subscription is one.
    act(() => vi.advanceTimersByTime(5_000));
    const args = new Set(asked(SEASONS).map((a) => JSON.stringify(a.args)));
    expect(args).toEqual(new Set([JSON.stringify({ season: 2026 })]));
    // The going-dormant pages are W-B's, one at a time: nothing here reads them.
    expect(asked('machineryRollovers:dormantPage')).toEqual([]);
  });

  it('reads nothing for a viewer without machinery.read', () => {
    h.can = () => false;
    mount();
    expect(asked(SEASONS)).toEqual([]);
  });

  it('a failed seasons is a toast with Try again; nothing it held is drawn as current', () => {
    let failing = false;
    h.answers[SEASONS] = () => (failing ? FAILED_READ : AT_REST);
    const { rerender } = mount();
    expect(slot('tile-july')).toHaveTextContent('Didn’t run');
    failing = true;
    rerender(tree());
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: R.SEASONS_FAILED,
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(slot('tile-july')).toHaveTextContent(R.UNKNOWN);
    expect(
      [...document.querySelectorAll<HTMLElement>('[data-slot="job-duration"]')].map(
        (d) => d.dataset.state,
      ),
    ).toEqual(['failed', 'failed']);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(document.querySelector('[data-slot="detail-stub"]')).toBeNull();
    expect(document.body).not.toHaveTextContent(R.SEASONS_FAILED);
    expect(document.body).not.toHaveTextContent(new RegExp(`${R.NOT_MEASURED}|${R.EMPTY_LIST}`));
    // W-B's presses are told the read failed (null), never handed an old answer.
    expect(h.presses.at(-1)?.seasons).toBeNull();
  });
});

describe('the list, the detail and the URL', () => {
  it('the coming July by default; W-B’s detail handed its row, the clock and the URL’s page', () => {
    h.search = { page: 2 };
    mount();
    const last = must(h.detail.at(-1), 'detail');
    expect(last.selection).toEqual({ kind: 'season', season: 2027 });
    expect(last.row).toBe(AT_REST.seasons[0]);
    expect(last.walk).toBeNull();
    expect(last.page).toBe(2);
    expect(last.now).toBe(NOW);
    fireEvent.click(slot('detail-stub'));
    expect(navigate).toHaveBeenLastCalledWith({
      to: PATH,
      search: { page: 3 },
      replace: true,
    });
    expect(slot('detail-title')).toHaveTextContent('Into 2027–28');
  });

  it('a dry run chosen by its id is handed as the walk with its season’s row; a seed as the seed', () => {
    h.search = { walk: OCT_DRY.runId };
    const { unmount } = mount();
    // Its season's row too: the detail's *Use counts from* is that season's window.
    expect(h.detail.at(-1)).toMatchObject({ row: AT_REST.seasons[0], walk: OCT_DRY, seed: null });
    unmount();
    h.search = { walk: SEED.runId };
    const second = mount();
    expect(h.detail.at(-1)).toMatchObject({
      selection: { kind: 'walk', runId: SEED.runId },
      row: null,
      walk: null,
      seed: SEED,
    });
    expect(slot('detail-title')).toHaveTextContent(R.SEED_TITLE);
    second.unmount();
    // A walk the read doesn't hold: neither, and the detail says so (never a guess).
    h.search = { walk: 'k17unknown' };
    mount();
    expect(h.detail.at(-1)).toMatchObject({ row: null, walk: null, seed: null });
  });

  it('the detail mounts only once seasons has answered; never while loading or failed', () => {
    h.answers[SEASONS] = () => undefined;
    const { unmount } = mount();
    expect(h.detail).toEqual([]);
    expect(slot('season-detail-loading')).toBeTruthy();
    unmount();
    h.answers[SEASONS] = () => FAILED_READ;
    mount();
    expect(h.detail).toEqual([]);
  });

  it('paging back to the first page drops it from the URL; a press’s landing selects its season, the page dropped', () => {
    h.search = { season: 2027, page: 3 };
    mount();
    const onPage = must(h.detail.at(-1), 'detail').onPage as (n: number) => void;
    act(() => onPage(0));
    expect(navigate).toHaveBeenLastCalledWith({
      to: PATH,
      search: { season: 2027 },
      replace: true,
    });
    act(() => h.presses.at(-2)?.onSelect?.({ kind: 'season', season: 2027 }));
    expect(navigate).toHaveBeenLastCalledWith({
      to: PATH,
      search: { season: 2027 },
      replace: true,
    });
  });

  it('a row chosen pushes; a change while one is open replaces', () => {
    const { unmount } = mount();
    fireEvent.click(list().getByRole('option', { name: /Not run/ }));
    expect(navigate).toHaveBeenLastCalledWith({ to: PATH, search: { season: 2026 } });
    unmount();
    h.search = { season: 2026 };
    mount();
    fireEvent.click(list().getByRole('option', { name: /Seed/ }));
    expect(navigate).toHaveBeenLastCalledWith({
      to: PATH,
      search: { walk: SEED.runId },
      replace: true,
    });
  });

  it('on a phone, Back to the seasons drops the row', () => {
    h.narrow = true;
    h.search = { season: 2026 };
    mount();
    fireEvent.click(slot('back-to-list'));
    expect(navigate).toHaveBeenLastCalledWith({ to: PATH, search: {}, replace: true });
  });
});

describe('the job rows and the drawer', () => {
  it('one press slot a row, W-B’s, handed the read and the clock', () => {
    mount();
    const last = h.presses.slice(-2);
    expect(last.map((p) => p.which)).toEqual(['standing', 'recurrence']);
    expect(last.every((p) => p.seasons === AT_REST && p.now === NOW)).toBe(true);
    const rows = [...document.querySelectorAll<HTMLElement>('[data-slot="job-row"]')];
    expect(
      rows.map((r) => r.querySelector('[data-slot="press-stub"]')?.getAttribute('data-which')),
    ).toEqual(['standing', 'recurrence']);
  });

  it('Runs opens the drawer on the row’s cron (pushed); the drawer is shut without ?job=', () => {
    mount();
    expect(h.drawer.at(-1)?.open).toBe(false);
    const recurrence = must(
      document.querySelector<HTMLElement>('[data-slot="job-row"][data-job="recurrence"]'),
      'row',
    );
    fireEvent.click(within(recurrence).getByRole('button', { name: /Runs/ }));
    expect(navigate).toHaveBeenLastCalledWith({
      to: PATH,
      search: { job: ROLLOVER_RECURRENCE_JOB },
    });
  });

  it('?job= opens the drawer there: two tabs, 35 days, Runs on schedule only and why', () => {
    h.search = { job: ROLLOVER_STANDING_JOB, season: 2027 };
    mount();
    const d = must(h.drawer.at(-1), 'drawer');
    expect(d).toMatchObject({ open: true, job: ROLLOVER_STANDING_JOB, tabs: ROLLOVER_JOBS });
    expect(d.labelOf?.(ROLLOVER_RECURRENCE_JOB)).toBe(R.CRON_TAB.recurrence);
    expect(d.stripRangeOf?.(ROLLOVER_STANDING_JOB, NOW)).toEqual({
      from: NOW - 35 * 86_400_000,
      label: 'The last 35 days',
    });
    expect(slot('drawer-stub')).toHaveTextContent(
      `Runs on schedule only · ${R.SCHEDULE_ONLY_REASON.standing}`,
    );
    act(() => d.onJobChange?.(ROLLOVER_RECURRENCE_JOB));
    expect(navigate).toHaveBeenLastCalledWith({
      to: PATH,
      search: { season: 2027, job: ROLLOVER_RECURRENCE_JOB },
      replace: true,
    });
    act(() => d.onClose());
    expect(navigate).toHaveBeenLastCalledWith({
      to: PATH,
      search: { season: 2027 },
      replace: true,
    });
  });

  it('?run= opens that run’s log in the drawer; a tab change or closing drops it', () => {
    h.search = { job: ROLLOVER_STANDING_JOB, run: 'r1', season: 2027 };
    mount();
    const d = must(h.drawer.at(-1), 'drawer');
    expect(d).toMatchObject({ open: true, job: ROLLOVER_STANDING_JOB, openRun: 'r1' });
    act(() => d.onJobChange?.(ROLLOVER_RECURRENCE_JOB));
    expect(navigate).toHaveBeenLastCalledWith({
      to: PATH,
      search: { season: 2027, job: ROLLOVER_RECURRENCE_JOB },
      replace: true,
    });
    act(() => d.onClose());
    expect(navigate).toHaveBeenLastCalledWith({
      to: PATH,
      search: { season: 2027 },
      replace: true,
    });
  });

  it('no ?run=, no run named to the drawer', () => {
    h.search = { job: ROLLOVER_STANDING_JOB };
    mount();
    expect(must(h.drawer.at(-1), 'drawer')).not.toHaveProperty('openRun');
  });
});
