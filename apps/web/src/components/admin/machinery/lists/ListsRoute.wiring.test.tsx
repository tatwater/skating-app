import type { ListsJob } from '@skating/core';
import { machineryReadClock } from '@skating/core';
import { act, fireEvent, render, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ, failedRead } from '../../reads/readFailureFixtures';
import { fixedTimeClock } from '../../shell/timeWords';
import type { HealthSummaryView } from '../machineryTypes';
import {
  BUSY_SUMMARY,
  drainStrip,
  HEAD_BUSY,
  HEAD_DRIFT,
  HEAD_PARKED,
  HEAD_QUIET,
  LISTS_DAYS,
  LISTS_SUMMARY,
  LISTS_TODAY,
  NOW,
  PARKED_NONE,
  PARKED_SUMMARY,
  PARKED_THREE,
} from './listsFixtures';
import * as L from './listsWords';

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
 * **Lists, wired**: the real route, the real family scaffold under it and the real sidebar provider,
 * with only the router, the role, the read layer, the toast, Health's press and the runs pane stood
 * in. Every read is recorded by name with its arguments and answered from `h.answers`.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  search: {} as { job?: ListsJob; run?: string },
  asked: [] as Asked[],
  renders: [] as Set<string>[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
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

const { ListsRoute } = await import('./ListsRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');
const { HealthSummaryFixture } = await import('../healthSummary');

let summary: HealthSummaryView = LISTS_SUMMARY;
const tree = () => (
  <HealthSummaryFixture summary={summary}>
    <MachinerySidebarProvider>
      <ListsRoute />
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

const DRAIN: ListsJob = 'drain the bodies library queue';

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  toasts.mockReset();
  navigate.mockReset();
  runNow.mockReset();
  summary = LISTS_SUMMARY;
  h.can = () => true;
  h.search = {};
  h.asked = [];
  h.renders = [];
  h.answers = {
    'machineryFamily:days': () => LISTS_DAYS,
    'machineryFamily:today': () => LISTS_TODAY,
    'machineryLists:head': () => HEAD_QUIET,
    'machineryLists:parked': () => PARKED_NONE,
    'machineryCrons:strip': () => drainStrip(),
  };
});
afterEach(() => vi.useRealTimers());

describe('the reads', () => {
  it('asks its two reads on Machinery’s read clock, beside the scaffold’s', () => {
    mount();
    const now = machineryReadClock(NOW);
    expect(asked('machineryLists:head').at(-1)?.args).toEqual({ now });
    expect(asked('machineryLists:parked').at(-1)?.args).toEqual({ now });
    expect(asked('machineryFamily:days')).not.toEqual([]);
    expect(asked('machineryHealth:summary')).toEqual([]);
  });

  it('reads nothing for a viewer without machinery.read', () => {
    h.can = () => false;
    h.search = { job: DRAIN };
    mount();
    expect(asked('machineryLists:head')).toEqual([]);
    expect(asked('machineryLists:parked')).toEqual([]);
    expect(asked('machineryCrons:strip')).toEqual([]);
  });

  it('each rests ten minutes after an answer that moved, then is asked again', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(NOW);
    let n = 0;
    h.answers['machineryLists:head'] = () => (n === 0 ? HEAD_QUIET : HEAD_BUSY);
    const { rerender } = mount();
    const asks = () => asked('machineryLists:head').length;
    n = 1;
    rerender(tree());
    const resting = asks();
    expect(h.renders.some((r) => r.has('head:off'))).toBe(true);
    act(() => {
      vi.advanceTimersByTime(9 * 60_000);
    });
    expect(asks()).toBe(resting);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(asks()).toBeGreaterThan(resting);
  });

  it('the strip is the drain’s last six hours to the read clock', () => {
    h.search = { job: DRAIN };
    mount();
    const to = machineryReadClock(NOW);
    expect(asked('machineryCrons:strip').at(-1)?.args).toEqual({
      job: DRAIN,
      from: to - 6 * 3_600_000,
      to,
    });
    expect(slot('lists-strip', detail())).toBeInTheDocument();
  });

  it('a failed head is a toast with Try again, never inline, and its numbers read —', () => {
    h.answers['machineryLists:head'] = () => FAILED_READ;
    h.search = { job: DRAIN };
    mount();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: L.HEAD_FAILED,
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(document.body).not.toHaveTextContent(L.HEAD_FAILED);
    expect(slot('head-queue')).toHaveTextContent('—');
    expect(detail().querySelector('[data-slot="stat-waiting"]')).toBeNull();
  });

  it('a failed parked read is a toast, and Try again where the table would be', () => {
    const retry = vi.fn();
    h.answers['machineryLists:parked'] = () => failedRead(retry);
    h.search = { job: DRAIN };
    mount();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: L.PARKED_FAILED }));
    const failed = slot('family-read-failed', detail());
    expect(failed).toHaveTextContent(L.STAT_PARKED);
    fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });

  it('a failed strip is its own toast', () => {
    h.answers['machineryCrons:strip'] = () => FAILED_READ;
    h.search = { job: DRAIN };
    mount();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: L.STRIP_FAILED }));
  });
});

describe('the page', () => {
  it('the head’s five numbers above the list', () => {
    mount();
    const head = slot('lists-head');
    for (const key of ['queue', 'parked', 'drift', 'found', 'lap']) {
      expect(slot(`head-${key}`, head)).toBeInTheDocument();
    }
    expect(slot('head-drift', head)).toHaveTextContent('3½ days');
    expect(slot('head-lap', head)).toHaveTextContent('5 of 13');
  });

  it('every cron runs on schedule only: no button on any bar', () => {
    for (const job of [
      DRAIN,
      'turn the bodies library season',
      'repair bodies library drift',
      'repair inbox items drift',
      'repair corpus tasks drift',
    ] as const) {
      h.search = { job };
      const { unmount } = mount();
      const bar = slot('family-actions', detail());
      expect(slot('schedule-only', bar)).toHaveTextContent(/^Runs on schedule only · /);
      expect(within(bar).queryByRole('button')).toBeNull();
      unmount();
    }
    expect(runNow).not.toHaveBeenCalled();
  });

  it('with bodies parked, the drain’s bar names the daily retry on the viewer’s clock', () => {
    summary = PARKED_SUMMARY;
    h.answers['machineryLists:head'] = () => HEAD_PARKED;
    h.answers['machineryLists:parked'] = () => PARKED_THREE;
    h.search = { job: DRAIN };
    mount();
    expect(slot('schedule-only', detail())).toHaveTextContent(
      `daily at ${localTimeOf(PARKED_SUMMARY, 'retry parked recurring work').clock}`,
    );
    expect(slot('stat-parked', detail())).toHaveTextContent('3');
  });

  it('Parked lists the bodies by name, and Open in Body goes to the body', () => {
    summary = PARKED_SUMMARY;
    h.answers['machineryLists:head'] = () => HEAD_PARKED;
    h.answers['machineryLists:parked'] = () => PARKED_THREE;
    h.search = { job: DRAIN };
    mount();
    const parked = slot('family-parked', detail());
    expect(parked).toHaveTextContent('Lake Champlain');
    expect(parked).toHaveTextContent('Not listed yet');
    const opens = within(parked).getAllByRole('button', { name: L.OPEN_IN_BODY });
    expect(opens).toHaveLength(3);
    fireEvent.click(must(opens[0], 'open'));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: '/admin/body/$id', params: { id: 'wb_champlain' } }),
    );
  });

  it('nothing parked: no Parked section, What queues a body still says', () => {
    h.search = { job: DRAIN };
    mount();
    expect(detail().querySelector('[data-slot="family-parked"]')).toBeNull();
    expect(slot('lists-queues', detail())).toHaveTextContent('A corpus load');
  });

  it('the busy drain draws its progress', () => {
    summary = BUSY_SUMMARY;
    h.answers['machineryLists:head'] = () => HEAD_BUSY;
    h.search = { job: DRAIN };
    mount();
    expect(slot('lists-progress', detail())).toHaveTextContent('30 of 312 refreshed');
    expect(slot('stat-pace', detail())).toHaveTextContent('10');
  });

  it('the Corpus tasks drift: what was out of step, and Corpus → goes to the Corpus', () => {
    h.answers['machineryLists:head'] = () => HEAD_DRIFT;
    h.search = { job: 'repair corpus tasks drift' };
    mount();
    const sec = slot('lists-out-of-step', detail());
    expect(sec.querySelectorAll('[data-slot="drift-row"]')).toHaveLength(5);
    fireEvent.click(slot('corpus-link', sec));
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ to: '/admin/corpus' }));
  });

  it('the season turn outside July: its note, idle until 1 July', () => {
    h.search = { job: 'turn the bodies library season' };
    mount();
    expect(slot('lists-season-note', detail())).toHaveTextContent(/reads nothing/);
    expect(
      within(list()).getByRole('option', { name: /Turn the Bodies library season/i }),
    ).toHaveTextContent('idle until 1 July');
  });

  it('a press on a row puts its cron in the URL', () => {
    mount();
    fireEvent.click(within(list()).getByRole('option', { name: /Repair Inbox items drift/i }));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/admin/machinery/lists',
        search: { job: 'repair inbox items drift' },
      }),
    );
  });

  it('a row’s sub-line from the head read, and the hourly quiet tick', () => {
    mount();
    const row = within(list()).getByRole('option', { name: /Drain the Bodies library queue/i });
    expect(row).toHaveTextContent('nothing queued · quiet ticks recorded hourly');
  });
});
