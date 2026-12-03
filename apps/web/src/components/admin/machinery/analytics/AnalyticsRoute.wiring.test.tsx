import { ANALYTICS_ROLLUP_JOB, machineryReadClock } from '@skating/core';
import { act, fireEvent, render, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { dayClock } from '../crons/cronFormat';
import {
  ANALYTICS_DAYS,
  ANALYTICS_SUMMARY,
  ANALYTICS_TODAY,
  NOW,
  QUIET_CATALOG,
  QUIET_ROLLUP,
  QUIET_RUNS,
  WAITING_CATALOG,
  WAITING_RUNS,
} from './analyticsFixtures';
import type { AnalyticsSearch } from './analyticsSearch';
import * as A from './analyticsWords';

/**
 * **Analytics, wired**: the real route, the real page under it, the real scaffold's reads and the
 * real sidebar provider, with only the router, the role, the read layer, the toast, Health's press,
 * the rollup's runs read, the runs pane and W-B's two panes stood in. Every read is recorded by name
 * with its arguments and answered from `h.answers`.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  search: {} as AnalyticsSearch,
  asked: [] as Asked[],
  renders: [] as Set<string>[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  runs: [] as { job: string; filter: string; active: boolean }[],
  runRows: undefined as readonly unknown[] | undefined,
  narrow: false,
  tracking: [] as { catalog: unknown; now: number; metric: string | undefined }[],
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
      const set = new Set<string>();
      for (const [k, spec] of Object.entries(specs)) {
        set.add(`${k}:${spec === null ? 'off' : 'on'}`);
        if (spec === null) continue;
        const name = getFunctionName(spec.query);
        h.asked.push({ name, args: spec.args });
        reads[k] = h.answers[name]?.(spec.args);
      }
      h.renders.push(set);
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
const runNow = vi.fn(async () => true);
vi.doMock('../health/useHealthWrites', async (orig) => ({
  ...(await orig<typeof import('../health/useHealthWrites')>()),
  useLiveHealthWrites: () => ({ runNow }),
}));
vi.doMock('../crons/CronRunsDrawer', async (orig) => ({
  ...(await orig<typeof import('../crons/CronRunsDrawer')>()),
  useCronRunsRead: (job: string, filter: string, active: boolean) => {
    h.runs.push({ job, filter, active });
    return {
      rows: active ? (h.runRows ?? QUIET_RUNS) : undefined,
      status: 'done',
      loadMore: () => {},
    };
  },
}));
vi.doMock('../crons/CronRunsPane', () => ({
  CronRunsPane: (p: { job: string; openRun?: string }) => (
    <div data-slot="runs-stub" data-job={p.job} data-open-run={p.openRun ?? ''} />
  ),
}));
vi.doMock('./tracking/TrackingPane', () => ({
  TrackingPane: (p: {
    catalog: unknown;
    now: number;
    metric: string | undefined;
    onMetric: (m: string | undefined) => void;
  }) => {
    h.tracking.push({ catalog: p.catalog, now: p.now, metric: p.metric });
    return (
      <button type="button" data-slot="tracking-stub" onClick={() => p.onMetric('signups')}>
        14 days
      </button>
    );
  },
}));
vi.doMock('./tracking/ByHandPane', () => ({
  ByHandPane: (p: { which: string }) => <div data-slot="by-hand-stub" data-which={p.which} />,
}));

const { AnalyticsRoute } = await import('./AnalyticsRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');
const { HealthSummaryFixture } = await import('../healthSummary');

const tree = () => (
  <HealthSummaryFixture summary={ANALYTICS_SUMMARY}>
    <MachinerySidebarProvider>
      <AnalyticsRoute />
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
const DAY = 86_400_000;

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  toasts.mockReset();
  navigate.mockReset();
  runNow.mockClear();
  h.can = () => true;
  h.search = {};
  h.asked = [];
  h.renders = [];
  h.runs = [];
  h.runRows = undefined;
  h.narrow = false;
  h.tracking = [];
  h.answers = {
    'machineryAnalytics:catalog': () => QUIET_CATALOG,
    'machineryAnalytics:links': () => QUIET_ROLLUP,
    'machineryFamily:days': () => ANALYTICS_DAYS,
    'machineryFamily:today': () => ANALYTICS_TODAY,
  };
});
afterEach(() => vi.useRealTimers());

describe('the reads', () => {
  it('catalog once with no clock; the family’s days and today on the UTC day; no summary read', () => {
    mount();
    const day = Math.floor(machineryReadClock(NOW) / DAY) * DAY;
    expect(asked('machineryAnalytics:catalog').at(-1)?.args).toEqual({});
    expect(asked('machineryFamily:days').at(-1)?.args).toEqual({ family: 'analytics', day });
    expect(asked('machineryFamily:today').at(-1)?.args).toEqual({ family: 'analytics', day });
    expect(asked('machineryHealth:summary')).toEqual([]);
    // What we track: no rollup runs, no older run's parts.
    expect(h.runs.every((r) => !r.active)).toBe(true);
    expect(asked('machineryAnalytics:links')).toEqual([]);
  });

  it('catalog is handed to W-B’s pane with the read clock’s now and the URL’s metric', () => {
    h.search = { metric: 'signups' };
    mount();
    const last = must(h.tracking.at(-1), 'tracking');
    expect(last.catalog).toBe(QUIET_CATALOG);
    expect(last.now).toBe(machineryReadClock(NOW));
    expect(last.metric).toBe('signups');
  });

  it('reads nothing for a viewer without machinery.read', () => {
    h.can = () => false;
    h.search = { job: ANALYTICS_ROLLUP_JOB, run: QUIET_RUNS[2]?.id };
    mount();
    expect(asked('machineryAnalytics:catalog')).toEqual([]);
    expect(asked('machineryAnalytics:links')).toEqual([]);
    expect(asked('machineryFamily:days')).toEqual([]);
    expect(h.runs.every((r) => !r.active)).toBe(true);
  });

  it('catalog rests ten minutes after an answer that moved, then is asked again', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(NOW);
    let n = 0;
    h.answers['machineryAnalytics:catalog'] = () =>
      n === 0
        ? QUIET_CATALOG
        : { ...QUIET_CATALOG, coverage: { ...QUIET_CATALOG.coverage, states: 6 } };
    const { rerender } = mount();
    const asks = () => asked('machineryAnalytics:catalog').length;
    n = 1;
    rerender(tree());
    const resting = asks();
    expect(h.renders.some((r) => r.has('catalog:off'))).toBe(true);
    act(() => {
      vi.advanceTimersByTime(9 * 60_000);
    });
    expect(asks()).toBe(resting);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(asks()).toBeGreaterThan(resting);
  });

  it('a failed catalog is a toast with Try again; nothing it held is drawn, never a zero or Never', () => {
    let failing = false;
    h.answers['machineryAnalytics:catalog'] = () => (failing ? FAILED_READ : QUIET_CATALOG);
    const { rerender } = mount();
    expect(slot('tile-edh')).toHaveTextContent('Measured');
    failing = true;
    rerender(tree());
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: A.CATALOG_FAILED,
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(slot('tile-edh')).toHaveAttribute('aria-busy', 'true');
    expect(slot('tracking-sub')).toHaveTextContent(/^43 metrics$/);
    expect(slot('tracking-when')).toHaveTextContent(A.UNKNOWN);
    expect(h.tracking.at(-1)?.catalog).toBeUndefined();
    expect(document.body).not.toHaveTextContent(A.CATALOG_FAILED);
    expect(document.body).not.toHaveTextContent(/\b0 stale\b|Never/);
  });
});

describe('the rollup', () => {
  it('its runs are read while it is shown; its newest run’s parts come from catalog', () => {
    h.search = { job: ANALYTICS_ROLLUP_JOB };
    mount();
    expect(h.runs.at(-1)).toEqual({ job: ANALYTICS_ROLLUP_JOB, filter: 'all', active: true });
    expect(asked('machineryAnalytics:links')).toEqual([]);
    expect(document.querySelectorAll('[data-slot="rollup-part"]')).toHaveLength(27);
    expect(slot('stat-reported')).toHaveTextContent(/27\s*of 27/);
    expect(slot('runs-stub')).toHaveAttribute('data-job', ANALYTICS_ROLLUP_JOB);
  });

  it('a run the live runs read has finished ends catalog’s rest, so its parts never lag', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(NOW);
    h.search = { job: ANALYTICS_ROLLUP_JOB };
    h.runRows = WAITING_RUNS;
    let n = 0;
    h.answers['machineryAnalytics:catalog'] = () =>
      n === 0
        ? WAITING_CATALOG
        : n === 1
          ? { ...WAITING_CATALOG, coverage: { ...WAITING_CATALOG.coverage, states: 6 } }
          : QUIET_CATALOG;
    const { rerender } = mount();
    const asks = () => asked('machineryAnalytics:catalog').length;
    n = 1;
    rerender(tree());
    const resting = asks();
    rerender(tree());
    // Resting, and the runs read agrees with what catalog holds: nothing more is asked.
    expect(asks()).toBe(resting);
    // The run finishes reporting: the rest ends at once, not in ten minutes.
    n = 2;
    h.runRows = QUIET_RUNS;
    rerender(tree());
    rerender(tree());
    expect(asks()).toBeGreaterThan(resting);
    expect(document.querySelectorAll('[data-slot="rollup-part"]')).toHaveLength(27);
  });

  it('an older run the URL names: its links are read, its parts titled by its time, its log open', () => {
    const older = must(QUIET_RUNS[2], 'older run');
    h.search = { job: ANALYTICS_ROLLUP_JOB, run: older.id };
    mount();
    expect(asked('machineryAnalytics:links').at(-1)?.args).toEqual({ startedAt: older.startedAt });
    // In the viewer's clock, through the model's one formatter (CI runs this in four zones).
    expect(slot('rollup-parts')).toHaveTextContent(A.partsOfRun(dayClock(older.startedAt, NOW)));
    expect(slot('runs-stub')).toHaveAttribute('data-open-run', older.id);
  });

  it('the newest run named in the URL reads no links', () => {
    h.search = { job: ANALYTICS_ROLLUP_JOB, run: QUIET_RUNS[0]?.id };
    mount();
    expect(asked('machineryAnalytics:links')).toEqual([]);
  });

  it('a failed links read is a toast; the parts a skeleton, never an empty table', () => {
    h.answers['machineryAnalytics:links'] = () => FAILED_READ;
    h.search = { job: ANALYTICS_ROLLUP_JOB, run: QUIET_RUNS[2]?.id };
    mount();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: A.LINKS_FAILED }));
    expect(slot('rollup-parts-loading')).toHaveAttribute('aria-busy', 'true');
    expect(document.querySelector('[data-slot="rollup-part"]')).toBeNull();
    expect(slot('stat-parts')).toHaveTextContent(A.UNKNOWN);
  });

  it('*Run now* is Health’s press, for a viewer with machinery.crons', () => {
    h.search = { job: ANALYTICS_ROLLUP_JOB };
    mount();
    fireEvent.click(within(slot('family-actions')).getByRole('button', { name: /Run now/ }));
    expect(runNow).toHaveBeenCalledWith(ANALYTICS_ROLLUP_JOB);
  });

  it('no press without machinery.crons; the other four say why they can’t be pressed', () => {
    h.can = (c) => c === 'machinery.read';
    h.search = { job: ANALYTICS_ROLLUP_JOB };
    const { unmount } = mount();
    expect(document.querySelector('[data-slot="family-actions"]')).toBeNull();
    unmount();
    h.search = { job: 'sweep water-body coverage' };
    mount();
    expect(slot('family-actions')).toHaveTextContent(
      A.SCHEDULE_ONLY_REASON['sweep water-body coverage'],
    );
  });
});

describe('the list and the URL', () => {
  it('What we track by default; a row chosen pushes, a change while one is open replaces', () => {
    const { unmount } = mount();
    expect(slot('tracking-stub')).toBeInTheDocument();
    fireEvent.click(list().getByRole('option', { name: /Roll up operator metrics/ }));
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/admin/machinery/analytics',
      search: { job: ANALYTICS_ROLLUP_JOB },
    });
    unmount();
    h.search = { job: ANALYTICS_ROLLUP_JOB };
    mount();
    fireEvent.click(list().getByRole('option', { name: /Measure the 3DHP catalog/ }));
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/admin/machinery/analytics',
      search: { show: 'catalog' },
      replace: true,
    });
  });

  it('a By hand row draws W-B’s pane; What we track chosen is in the URL', () => {
    h.search = { show: 'backfill' };
    const { unmount } = mount();
    expect(slot('by-hand-stub')).toHaveAttribute('data-which', 'backfill');
    expect(document.querySelector('[data-slot="tracking-stub"]')).toBeNull();
    fireEvent.click(list().getByRole('option', { name: /What we track/ }));
    expect(navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: { show: 'tracking' }, replace: true }),
    );
    unmount();
  });

  it('opening a metric’s days pushes; the pane hands it back through the URL', () => {
    mount();
    fireEvent.click(slot('tracking-stub'));
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/admin/machinery/analytics',
      search: { metric: 'signups' },
    });
  });

  it('on a phone: the list alone, a row takes the page, Back to the jobs replaces to the list', () => {
    h.narrow = true;
    const { unmount } = mount();
    // The list alone: no detail drawn, so W-B's pane reads nothing for it.
    expect(document.querySelector('[data-slot="tracking-stub"]')).toBeNull();
    fireEvent.click(list().getByRole('option', { name: /Sweep body summaries/ }));
    // Pushed, so the browser's Back closes it.
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/admin/machinery/analytics',
      search: { job: 'sweep body summaries' },
    });
    unmount();
    h.search = { job: 'sweep body summaries' };
    mount();
    expect(slot('analytics-page')).toHaveAttribute('data-narrow');
    fireEvent.click(slot('back-to-list'));
    expect(navigate).toHaveBeenLastCalledWith({
      to: '/admin/machinery/analytics',
      search: {},
      replace: true,
    });
  });

  it('nothing red but Health’s verdicts', () => {
    h.search = { job: ANALYTICS_ROLLUP_JOB };
    mount();
    expect(document.querySelector('.text-bad, .bg-bad, [data-tone="bad"]')).toBeNull();
  });
});
