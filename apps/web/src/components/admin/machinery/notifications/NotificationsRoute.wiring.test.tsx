import type { NotificationsJob } from '@skating/core';
import { machineryReadClock } from '@skating/core';
import { act, fireEvent, render, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import {
  DAYS,
  DIGEST_TICK,
  NOTIFICATIONS_SUMMARY,
  NOW,
  PARKED_SUMMARY,
  QUEUE,
  TICKS,
  TODAY,
  UNREPORTED_TICK,
} from './notificationsFixtures';
import * as N from './notificationsWords';
import { FOUND_STAFF, staffMatch } from './ref/refFixtures';
import * as R from './ref/refWords';

/**
 * **Notifications, wired**: the real route, the real page under it and the real sidebar provider,
 * with only the router, the role, the read layer, the toast, Health's press, the flush's runs read,
 * the drawer, the log and W-B's two slots stood in. Every read is recorded by name with its
 * arguments and answered from `h.answers`.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  search: {} as {
    job?: NotificationsJob;
    run?: string;
    tab?: 'staff';
    mail?: string;
  },
  asked: [] as Asked[],
  renders: [] as Set<string>[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
  runs: { job: '', filter: '', active: false },
  /** The flush's runs read's status (`error`: its first page failed, no rows). */
  runsStatus: 'done' as 'done' | 'error',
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
vi.doMock('@/components/admin/shell/ConsoleShell', async (orig) => ({
  ...(await orig<typeof import('@/components/admin/shell/ConsoleShell')>()),
  ConsoleStatus: ({ groups }: { groups: readonly ReactNode[] }) => (
    <div data-slot="status-stub">{groups}</div>
  ),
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
    h.runs = { job, filter, active };
    if (h.runsStatus === 'error') return { rows: [], status: 'error', loadMore: () => {} };
    return { rows: active ? TICKS : undefined, status: 'done', loadMore: () => {} };
  },
  CronRunsDrawer: (p: { job: string; open: boolean; footOf?: (job: string) => ReactNode }) => (
    <div data-slot="drawer-stub" data-job={p.job} data-open={String(p.open)}>
      {p.footOf?.(p.job)}
    </div>
  ),
  LiveCronRunLog: (p: { run: { id: string } }) => <div data-slot="log-stub" data-run={p.run.id} />,
}));
vi.doMock('./staff/StaffMailPane', () => ({
  StaffMailPane: (p: { selected?: string }) => (
    <div data-slot="staff-pane-stub" data-selected={p.selected ?? ''} />
  ),
}));
vi.doMock('./staff/SendTestAction', () => ({
  SendTestAction: (p: { onSent: (id: string) => void }) => (
    <button type="button" data-slot="send-test-stub" onClick={() => p.onSent('mail1')}>
      Send a test to me
    </button>
  ),
}));

const { NotificationsRoute } = await import('./NotificationsRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');
const { HealthSummaryFixture } = await import('../healthSummary');

let summary = NOTIFICATIONS_SUMMARY;
const tree = () => (
  <HealthSummaryFixture summary={summary}>
    <MachinerySidebarProvider>
      <NotificationsRoute />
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
const DAY = 86_400_000;

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  toasts.mockReset();
  navigate.mockReset();
  runNow.mockClear();
  summary = NOTIFICATIONS_SUMMARY;
  h.can = () => true;
  h.search = {};
  h.runsStatus = 'done';
  h.asked = [];
  h.renders = [];
  h.answers = {
    'machineryNotifications:queue': () => QUEUE,
    'machineryNotifications:today': () => TODAY,
    'machineryNotifications:days': () => DAYS,
  };
});
afterEach(() => vi.useRealTimers());

describe('the reads', () => {
  it('the queue on the read clock, today and the days on its UTC day; the flush’s runs', () => {
    mount();
    const now = machineryReadClock(NOW);
    const day = Math.floor(now / DAY) * DAY;
    expect(asked('machineryNotifications:queue').at(-1)?.args).toEqual({ now });
    expect(asked('machineryNotifications:today').at(-1)?.args).toEqual({ day });
    expect(asked('machineryNotifications:days').at(-1)?.args).toEqual({ day });
    expect(h.runs).toEqual({ job: 'flush notification queue', filter: 'all', active: true });
    // The console's one summary, never a second.
    expect(asked('machineryHealth:summary')).toEqual([]);
  });

  it('reads nothing for a viewer without machinery.read', () => {
    h.can = () => false;
    mount();
    expect(asked('machineryNotifications:queue')).toEqual([]);
    expect(asked('machineryNotifications:today')).toEqual([]);
    expect(asked('machineryNotifications:days')).toEqual([]);
    expect(h.runs.active).toBe(false);
  });

  it('the queue rests ten minutes after an answer that moved, then is asked again', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(NOW);
    let n = 0;
    h.answers['machineryNotifications:queue'] = () => (n === 0 ? QUEUE : { ...QUEUE, settling: 2 });
    const { rerender } = mount();
    const asks = () => asked('machineryNotifications:queue').length;
    n = 1;
    rerender(tree());
    const resting = asks();
    expect(h.renders.some((r) => r.has('queue:off'))).toBe(true);
    act(() => {
      vi.advanceTimersByTime(9 * 60_000);
    });
    expect(asks()).toBe(resting);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(asks()).toBeGreaterThan(resting);
  });

  it.each([
    ['machineryNotifications:queue', N.QUEUE_FAILED, 'tile-queue'],
    ['machineryNotifications:today', N.TODAY_FAILED, 'tile-inboxes'],
  ])(
    'a failed %s is a toast with *Try again*, its tile a dash, never inline',
    (name, title, tile) => {
      h.answers[name] = () => FAILED_READ;
      mount();
      expect(toasts).toHaveBeenCalledWith(
        expect.objectContaining({
          title,
          action: expect.objectContaining({ label: 'Try again' }),
        }),
      );
      expect(slot(tile)).toHaveTextContent(N.UNKNOWN);
      expect(document.body).not.toHaveTextContent(title);
    },
  );

  it('a read that fails after an answer stops drawing what it held as current', () => {
    let failing = false;
    h.answers['machineryNotifications:today'] = () => (failing ? FAILED_READ : TODAY);
    const { rerender } = mount();
    expect(slot('tile-inboxes')).toHaveTextContent(/5\s*rows/);
    failing = true;
    rerender(tree());
    expect(slot('tile-inboxes')).toHaveTextContent(N.UNKNOWN);
    expect(slot('tile-inboxes')).not.toHaveTextContent(/5\s*rows/);
  });

  it('a failed days read is a toast; the tiles say no 30-day line', () => {
    h.answers['machineryNotifications:days'] = () => FAILED_READ;
    mount();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: N.DAYS_FAILED }));
    expect(document.querySelector('[data-slot="tile-month"]')).toBeNull();
  });
});

describe('the page', () => {
  it('the head, the four cards from the summary, and the digest hour in the status bar', () => {
    mount();
    // The viewer's zone, named once (the route reads the browser's); the day counter's tiles keep
    // the UTC day and say so on their own labels.
    expect(slot('zone-note').textContent).toMatch(/^Times in \S+$/);
    expect(document.querySelector('[data-slot="utc-note"]')).toBeNull();
    expect(slot('tile-inboxes')).toHaveTextContent(N.TILE_INBOXES);
    expect(N.TILE_INBOXES).toMatch(/today, UTC$/);
    const cards = [...document.querySelectorAll<HTMLElement>('[data-slot="cron-card"]')];
    expect(cards.map((c) => c.dataset.job)).toEqual([
      'flush notification queue',
      'retry parked notifications',
      'prompt unreported skates',
      'invite watch skates',
    ]);
    expect(slot('cron-sub', must(cards[0], 'flush'))).toHaveTextContent(N.QUIET_HOURLY);
    expect(slot('digest-hour')).toHaveTextContent(N.DIGEST_HOUR);
  });

  it('*Runs* on a card puts its cron in the URL; the URL’s job opens the drawer there', () => {
    mount();
    fireEvent.click(
      within(slot('cron-strip')).getByRole('button', { name: /Runs · Prompt unreported skates/ }),
    );
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ search: { job: 'prompt unreported skates' } }),
    );
    expect(slot('drawer-stub')).toHaveAttribute('data-open', 'false');
  });

  it('the drawer on the prompt says why it can’t be pressed', () => {
    h.search = { job: 'prompt unreported skates' };
    mount();
    const drawer = slot('drawer-stub');
    expect(drawer).toHaveAttribute('data-open', 'true');
    expect(drawer).toHaveTextContent(N.SCHEDULE_ONLY_REASON['prompt unreported skates']);
  });

  it('*Retry parked now* is Health’s press, on the retry’s card, for a viewer with machinery.crons', () => {
    summary = PARKED_SUMMARY;
    mount();
    const retry = must(
      document.querySelector<HTMLElement>(
        '[data-job="retry parked notifications"] [data-slot="retry-now"]',
      ),
      'retry',
    );
    fireEvent.click(retry);
    expect(runNow).toHaveBeenCalledWith('retry parked notifications');
    expect(
      document.querySelector('[data-job="flush notification queue"] [data-slot="retry-now"]'),
    ).toBeNull();
  });

  it('no press for a viewer without machinery.crons, nor a test send without the capability', () => {
    h.can = (c) => c === 'machinery.read';
    mount();
    expect(document.querySelector('[data-slot="retry-now"]')).toBeNull();
    expect(document.querySelector('[data-slot="send-test-stub"]')).toBeNull();
  });

  it('the newest tick by default; a press on another puts it in the URL', () => {
    mount();
    expect(slot('tick-detail')).toHaveAttribute('data-run', TICKS[0]?.id);
    fireEvent.click(
      within(must(document.querySelector<HTMLElement>('[role="listbox"]'), 'list')).getByRole(
        'option',
        { name: /Digest, helpful, comment/ },
      ),
    );
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ search: { run: DIGEST_TICK.id } }),
    );
  });

  it('the URL’s tick, its log read by its own run', () => {
    h.search = { run: UNREPORTED_TICK.id };
    mount();
    const detail = slot('tick-detail');
    expect(detail).toHaveAttribute('data-run', UNREPORTED_TICK.id);
    expect(slot('detail-badge', detail)).toHaveAttribute('data-tone', 'warn');
    expect(slot('log-stub', detail)).toHaveAttribute('data-run', UNREPORTED_TICK.id);
  });

  it('a runs read that failed claims no ticks: no list rows, no *No ticks*', () => {
    h.runsStatus = 'error';
    mount();
    expect(slot('tick-list')).toHaveAttribute('data-status', 'error');
    expect(document.querySelector('[role="option"]')).toBeNull();
    expect(document.body).not.toHaveTextContent(N.NO_TICKS);
    expect(document.querySelector('[data-slot="no-ticks-hint"]')).toBeNull();
  });

  it('a URL tick not loaded yet is never swapped for the newest', () => {
    h.search = { run: 'flush-older-than-the-pages' };
    mount();
    expect(document.querySelector('[data-slot="tick-detail"]')).toBeNull();
    expect(slot('no-tick')).toHaveTextContent(N.TICK_NOT_LOADED);
  });

  it('*To staff* draws W-B’s pane; a test sent opens it on its record', () => {
    h.search = { tab: 'staff', mail: 'm0' };
    mount();
    expect(slot('staff-pane-stub')).toHaveAttribute('data-selected', 'm0');
    expect(document.querySelector('[data-slot="tick-detail"]')).toBeNull();
    fireEvent.click(slot('send-test-stub'));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ search: { tab: 'staff', mail: 'mail1' } }),
    );
  });

  it('the tabs keep the URL', () => {
    h.search = { run: DIGEST_TICK.id };
    mount();
    fireEvent.click(slot('tab-staff'));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ search: { run: DIGEST_TICK.id, tab: 'staff' } }),
    );
  });
});

describe('the REF box', () => {
  it('sits at the tabs’ end, asks nothing until Find, and opens a staff record on *To staff*', () => {
    h.search = { run: DIGEST_TICK.id };
    h.answers['machineryNotifications:lookupEmailRef'] = () => FOUND_STAFF;
    mount();
    const row = slot('tabs-row');
    const box = slot('ref-lookup', row);
    expect(asked('machineryNotifications:lookupEmailRef')).toEqual([]);
    fireEvent.change(slot('ref-input', box), { target: { value: '4c1d90ae' } });
    fireEvent.click(slot('ref-find', box));
    expect(asked('machineryNotifications:lookupEmailRef').at(-1)?.args).toEqual({
      code: '4c1d90ae',
    });
    fireEvent.click(within(slot('ref-card')).getByRole('button', { name: R.OPEN_STAFF_MAIL }));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        search: { run: DIGEST_TICK.id, tab: 'staff', mail: staffMatch().id },
      }),
    );
  });

  it('is not drawn for a viewer without machinery.read', () => {
    h.can = () => false;
    mount();
    expect(document.querySelector('[data-slot="ref-lookup"]')).toBeNull();
  });
});
