import type { GeometryJob } from '@skating/core';
import { machineryReadClock } from '@skating/core';
import { act, fireEvent, render, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ, failedRead } from '../../reads/readFailureFixtures';
import { fixedTimeClock } from '../../shell/timeWords';
import { shortWhen } from '../crons/cronFormat';
import * as HW from '../health/healthWords';
import type { HealthSummaryView } from '../machineryTypes';
import {
  GEOMETRY_DAYS,
  GEOMETRY_SUMMARY,
  GEOMETRY_TODAY,
  NOW,
  OVERVIEW,
  PARKED,
  PARKED_OVERVIEW,
  PARKED_SUMMARY,
  RETRY_RUNNING_SUMMARY,
  RUNNING_OVERVIEW,
} from './geometryFixtures';
import * as G from './geometryWords';

/**
 * A cron's fixed time on the runner's own clock, as the page draws it. CI runs these tests in UTC
 * and in far zones, so an expected time is never written as one zone's.
 */
function localTimeOf(s: HealthSummaryView, job: string): { clock: string; weekday: string } {
  const schedule = s.crons.find((c) => c.job === job)?.schedule;
  if (schedule === undefined) return { clock: '', weekday: '' };
  const fixed =
    'daily' in schedule ? schedule.daily : 'weekly' in schedule ? schedule.weekly : null;
  return fixed === null ? { clock: '', weekday: '' } : fixedTimeClock(fixed, NOW);
}

/**
 * **Geometry, wired**: the real route, the real family scaffold under it and the real sidebar
 * provider, with only the router, the role, the read layer, the toast, Health's press and the runs
 * pane stood in. Every read is recorded by name with its arguments and answered from `h.answers`.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  search: {} as { job?: GeometryJob; run?: string },
  asked: [] as Asked[],
  renders: [] as Set<string>[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
};

const HERE = '/admin/machinery/geometry?job=retry+parked+body+geometry';
const navigate = vi.fn();
vi.doMock('@tanstack/react-router', () => ({
  useSearch: () => h.search,
  useNavigate: () => navigate,
  useLocation: (o?: { select?: (l: { href: string }) => unknown }) =>
    o?.select !== undefined ? o.select({ href: HERE }) : { href: HERE },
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
const toasts = vi.fn();
vi.doMock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));
const runNow = vi.fn();
vi.doMock('../health/useHealthWrites', async (orig) => ({
  ...(await orig<typeof import('../health/useHealthWrites')>()),
  useLiveHealthWrites: () => ({ runNow }),
}));
vi.doMock('../crons', async (orig) => ({
  ...(await orig<typeof import('../crons')>()),
  CronRunsPane: (p: { job: string }) => <div data-slot="runs-pane-stub" data-job={p.job} />,
}));

const { GeometryRoute } = await import('./GeometryRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');
const { HealthSummaryFixture } = await import('../healthSummary');

let summary: HealthSummaryView = GEOMETRY_SUMMARY;
const tree = () => (
  <HealthSummaryFixture summary={summary}>
    <MachinerySidebarProvider>
      <GeometryRoute />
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
const detail = () => slot('family-detail');
const list = () => must(document.querySelector<HTMLElement>('[role="listbox"]'), 'list');
const pressIn = (root: HTMLElement) =>
  within(root).getByRole('button', { name: new RegExp(G.RETRY_LABEL) });

const COMPUTE: GeometryJob = 'compute body geometry facts';
const RETRY: GeometryJob = 'retry parked body geometry';
const OVERVIEW_READ = 'machineryGeometry:overview';
const PARKED_READ = 'machineryGeometry:parked';

/** The page with three bodies parked. */
function parkedPage() {
  summary = PARKED_SUMMARY;
  h.answers[OVERVIEW_READ] = () => PARKED_OVERVIEW;
  h.answers[PARKED_READ] = () => PARKED;
}

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  toasts.mockReset();
  navigate.mockReset();
  runNow.mockReset().mockResolvedValue(undefined);
  summary = GEOMETRY_SUMMARY;
  h.can = () => true;
  h.search = {};
  h.asked = [];
  h.renders = [];
  h.answers = {
    'machineryFamily:days': () => GEOMETRY_DAYS,
    'machineryFamily:today': () => GEOMETRY_TODAY,
    [OVERVIEW_READ]: () => OVERVIEW,
    [PARKED_READ]: () => PARKED,
  };
});
afterEach(() => vi.useRealTimers());

describe('the reads', () => {
  it('asks the overview on Machinery’s read clock, beside the scaffold’s; the summary is the console’s', () => {
    mount();
    expect(asked(OVERVIEW_READ).at(-1)?.args).toEqual({ now: machineryReadClock(NOW) });
    expect(asked('machineryFamily:days')).not.toEqual([]);
    expect(asked('machineryHealth:summary')).toEqual([]);
  });

  it('asks the parked list only while the overview says something is parked', () => {
    mount();
    expect(asked(PARKED_READ)).toEqual([]);
    expect(h.renders.some((r) => r.has('parked:off'))).toBe(true);
  });

  it('with bodies parked, asks the parked list on the read clock', () => {
    parkedPage();
    mount();
    expect(asked(PARKED_READ).at(-1)?.args).toEqual({ now: machineryReadClock(NOW) });
  });

  it('reads nothing for a viewer without machinery.read', () => {
    h.can = () => false;
    parkedPage();
    mount();
    expect(asked(OVERVIEW_READ)).toEqual([]);
    expect(asked(PARKED_READ)).toEqual([]);
  });

  it('the overview rests ten minutes after an answer that moved, then is asked again', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(NOW);
    let n = 0;
    h.answers[OVERVIEW_READ] = () => (n === 0 ? OVERVIEW : RUNNING_OVERVIEW);
    const { rerender } = mount();
    const asks = () => asked(OVERVIEW_READ).length;
    n = 1;
    rerender(tree());
    const resting = asks();
    expect(h.renders.some((r) => r.has('overview:off'))).toBe(true);
    act(() => {
      vi.advanceTimersByTime(9 * 60_000);
    });
    expect(asks()).toBe(resting);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(asks()).toBeGreaterThan(resting);
  });

  it('a failed overview is a toast with Try again, never inline, and the head reads —', () => {
    h.answers[OVERVIEW_READ] = () => FAILED_READ;
    mount();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: G.OVERVIEW_FAILED,
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(document.body).not.toHaveTextContent(G.OVERVIEW_FAILED);
    for (const key of ['due', 'parked', 'notComputed', 'drift', 'missing']) {
      expect(slot(`head-${key}`)).toHaveTextContent(G.UNKNOWN);
    }
  });

  it('a failed parked read is a toast, and Try again where the section would be', () => {
    parkedPage();
    const retry = vi.fn();
    h.answers[PARKED_READ] = () => failedRead(retry);
    h.search = { job: COMPUTE };
    mount();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: G.PARKED_FAILED }));
    expect(document.body).not.toHaveTextContent(G.PARKED_FAILED);
    const failed = slot('family-read-failed', detail());
    fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
    expect(detail().querySelector('[data-slot="parked-row"]')).toBeNull();
  });
});

describe('the page', () => {
  it('the head’s five counts above the list', () => {
    mount();
    const head = slot('geometry-head-stats');
    for (const key of ['due', 'parked', 'notComputed', 'drift', 'missing']) {
      expect(slot(`head-${key}`, head)).toBeInTheDocument();
    }
    expect(slot('head-notComputed', head)).toHaveTextContent('24,953');
  });

  it('nothing parked: the computation runs on schedule only, and what a body’s facts hold', () => {
    h.search = { job: COMPUTE };
    mount();
    const bar = slot('family-actions', detail());
    expect(slot('schedule-only', bar)).toHaveTextContent(G.COMPUTE_REASON);
    expect(within(bar).queryByRole('button')).toBeNull();
    expect(slot('geometry-facts-hold', detail())).toBeInTheDocument();
  });

  it('the drift check and the weekly walk run on schedule only, each with its reason', () => {
    // Both as strings: a `string | RegExp` argument here once flipped `toHaveTextContent`'s
    // overloads for the whole program (every `/…/` call in the app's tests failed to type).
    for (const [job, words] of [
      ['repair body geometry drift', G.driftReason(40)],
      [
        'find bodies missing geometry',
        G.missingReason(
          localTimeOf(summary, 'find bodies missing geometry').weekday,
          localTimeOf(summary, 'find bodies missing geometry').clock,
        ),
      ],
    ] as const) {
      h.search = { job };
      const { unmount } = mount();
      const bar = slot('family-actions', detail());
      expect(slot('schedule-only', bar)).toHaveTextContent(words);
      expect(within(bar).queryByRole('button')).toBeNull();
      unmount();
    }
  });

  it('the retry with nothing parked: its press is off with Health’s reason, as on every family', () => {
    h.search = { job: RETRY };
    mount();
    const press = pressIn(slot('family-actions', detail()));
    expect(press).toHaveAttribute('aria-disabled', 'true');
    expect(
      must(document.getElementById(must(press.getAttribute('aria-describedby'), 'why')), 'tip'),
    ).toHaveTextContent(HW.NOTHING_PARKED);
    fireEvent.click(press);
    expect(runNow).not.toHaveBeenCalled();
  });

  it('with bodies parked, Parked lists them by name; Open in Body opens the body with the way back', () => {
    parkedPage();
    h.search = { job: COMPUTE };
    mount();
    const rows = detail().querySelectorAll('[data-slot="parked-row"]');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Lake Winnipesaukee');
    const opens = within(detail()).getAllByRole('button', { name: G.OPEN_IN_BODY });
    fireEvent.click(must(opens[0], 'open'));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/admin/body/$id',
        params: { id: must(PARKED.bodies[0], 'body').waterBodyId },
        search: { from: HERE },
      }),
    );
  });

  it('with bodies parked, the computation’s bar is Retry parked now, and a press runs the retry', () => {
    parkedPage();
    h.search = { job: COMPUTE };
    mount();
    const bar = slot('family-actions', detail());
    expect(bar).toHaveTextContent(G.RETRY_NOUN);
    fireEvent.click(pressIn(bar));
    expect(runNow).toHaveBeenCalledWith(RETRY);
  });

  it('while the retry runs, its press is off and says why; nothing is sent', () => {
    parkedPage();
    summary = RETRY_RUNNING_SUMMARY;
    h.search = { job: RETRY };
    mount();
    const press = pressIn(slot('family-actions', detail()));
    expect(press).toHaveAttribute('aria-disabled', 'true');
    expect(
      must(document.getElementById(must(press.getAttribute('aria-describedby'), 'why')), 'tip'),
    ).toHaveTextContent(G.RETRY_BUSY);
    fireEvent.click(press);
    expect(runNow).not.toHaveBeenCalled();
  });

  it('a press on a row puts its cron in the URL', () => {
    mount();
    fireEvent.click(within(list()).getByRole('option', { name: /Repair body geometry drift/i }));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/admin/machinery/geometry',
        search: { job: 'repair body geometry drift' },
      }),
    );
  });

  it('the rows’ sub-lines from today’s work and the overview', () => {
    parkedPage();
    mount();
    expect(
      within(list()).getByRole('option', { name: /Compute body geometry facts/i }),
    ).toHaveTextContent(G.computedToday(6));
    expect(
      within(list()).getByRole('option', { name: /Retry parked body geometry/i }),
    ).toHaveTextContent(
      G.triedAt(3, shortWhen(PARKED_OVERVIEW.lastRuns.retry?.startedAt ?? 0, NOW), 0),
    );
  });

  it('says nothing about the ice, and no dollar', () => {
    parkedPage();
    mount();
    expect(document.body).not.toHaveTextContent('$');
    expect(document.body).not.toHaveTextContent(/\b(safe|skateable|good to go)\b/i);
  });
});
