import type { RetentionJob } from '@skating/core';
import { machineryReadClock } from '@skating/core';
import { act, fireEvent, render, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { FAMILY_SUMMARY } from '../family/familyFixtures';
import {
  DELETIONS,
  DELETIONS_NO_PEOPLE,
  LEGAL_HOLDS,
  NOW,
  RETENTION_DAYS,
  RETENTION_TODAY,
  WAITING,
} from './retentionFixtures';
import * as R from './retentionWords';

/**
 * **Retention, wired**: the real route, the real family scaffold under it and the real sidebar
 * provider, with only the router, the role, the read layer, the toast, Health's press and the runs
 * pane stood in. Every read is recorded by name with its arguments and answered from `h.answers`.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  search: {} as { job?: RetentionJob; run?: string },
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
vi.doMock('../health/useHealthWrites', async (orig) => ({
  ...(await orig<typeof import('../health/useHealthWrites')>()),
  useLiveHealthWrites: () => ({ runNow: vi.fn() }),
}));
vi.doMock('../crons', async (orig) => ({
  ...(await orig<typeof import('../crons')>()),
  CronRunsPane: (p: { job: string; narrow?: boolean; emptyLabel?: Record<string, string> }) => (
    <div
      data-slot="runs-pane-stub"
      data-job={p.job}
      data-narrow={String(p.narrow)}
      data-empty-worked={p.emptyLabel?.worked ?? ''}
    />
  ),
}));

const { RetentionRoute } = await import('./RetentionRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');
const { HealthSummaryFixture } = await import('../healthSummary');

const tree = () => (
  <HealthSummaryFixture summary={FAMILY_SUMMARY}>
    <MachinerySidebarProvider>
      <RetentionRoute />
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

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  toasts.mockReset();
  navigate.mockReset();
  h.can = () => true;
  h.search = {};
  h.asked = [];
  h.renders = [];
  h.answers = {
    'machineryFamily:days': () => RETENTION_DAYS,
    'machineryFamily:today': () => RETENTION_TODAY,
    'machineryRetention:waiting': () => WAITING,
    'machineryRetention:deletions': () => DELETIONS,
  };
});
afterEach(() => vi.useRealTimers());

describe('the reads', () => {
  it('asks its two reads on Machinery’s read clock, beside the scaffold’s', () => {
    mount();
    const now = machineryReadClock(NOW);
    expect(asked('machineryRetention:waiting').at(-1)?.args).toEqual({ now });
    expect(asked('machineryRetention:deletions').at(-1)?.args).toEqual({ now });
    expect(asked('machineryFamily:days')).not.toEqual([]);
    expect(asked('machineryHealth:summary')).toEqual([]);
  });

  it('reads nothing for a viewer without machinery.read', () => {
    h.can = () => false;
    mount();
    expect(asked('machineryRetention:waiting')).toEqual([]);
    expect(asked('machineryRetention:deletions')).toEqual([]);
  });

  it('each rests ten minutes after an answer that moved, then is asked again', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(NOW);
    let n = 0;
    h.answers['machineryRetention:deletions'] = () =>
      n === 0 ? DELETIONS : { ...DELETIONS, overdue: { n: 1, capped: false } };
    const { rerender } = mount();
    const asks = () => asked('machineryRetention:deletions').length;
    n = 1;
    rerender(tree());
    const resting = asks();
    expect(h.renders.some((r) => r.has('deletions:off'))).toBe(true);
    act(() => {
      vi.advanceTimersByTime(9 * 60_000);
    });
    expect(asks()).toBe(resting);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(asks()).toBeGreaterThan(resting);
  });

  it('a failed read is a toast with *Try again*, never inline, and nothing of it is drawn', () => {
    h.answers['machineryRetention:deletions'] = () => FAILED_READ;
    h.search = { job: 'finalize account deletions' };
    mount();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: R.DELETIONS_FAILED,
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(detail().querySelector('[data-slot="deletions"]')).toBeNull();
    expect(detail().querySelector('[data-slot="stat-waiting"]')).toBeNull();
    expect(document.body).not.toHaveTextContent(R.DELETIONS_FAILED);
  });

  it('legal holds are never asked for a viewer who can’t hold', () => {
    h.can = (c) => c !== 'inbox.support.hold';
    h.search = { job: 'clear old support conversations' };
    mount();
    expect(asked('supportHold:list')).toEqual([]);
  });

  it('an admin’s legal holds are drawn under the support clear-out', () => {
    h.answers['supportHold:list'] = () => LEGAL_HOLDS;
    h.search = { job: 'clear old support conversations' };
    mount();
    expect(asked('supportHold:list')).not.toEqual([]);
    expect(slot('legal-holds', detail())).toHaveTextContent(R.LEGAL_HOLDS);
  });

  it('a server one deploy older has no legal holds to read: their toast, and the rest of the page stands', () => {
    // The web ships minutes before its backend; an older server has no `supportHold.list`, which
    // the read layer hands back as a failed read.
    h.answers['supportHold:list'] = () => FAILED_READ;
    h.search = { job: 'clear old support conversations' };
    mount();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: R.HOLDS_FAILED }));
    expect(detail()).toHaveAttribute('data-job', 'clear old support conversations');
    expect(detail().querySelector('[data-slot="legal-holds"]')).toBeNull();
    expect(slot('family-actions', detail())).toHaveAccessibleName(R.BAR_NOUN);
    expect(document.body).not.toHaveTextContent(R.HOLDS_FAILED);
  });

  it('the waiting read’s failure is its own toast', () => {
    h.answers['machineryRetention:waiting'] = () => FAILED_READ;
    h.search = { job: 'purge removed photos' };
    mount();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: R.WAITING_FAILED }));
    expect(detail().querySelector('[data-slot="stat-waiting"]')).toBeNull();
  });
});

describe('the page', () => {
  it('the URL’s cron; the bar is this sweep’s, schedule only with its reason; runs say why empty', () => {
    h.search = { job: 'expire bounties' };
    mount();
    expect(detail()).toHaveAttribute('data-job', 'expire bounties');
    const bar = slot('family-actions', detail());
    expect(bar).toHaveAccessibleName(R.BAR_NOUN);
    expect(slot('schedule-only', bar)).toHaveTextContent(
      `Runs on schedule only · ${R.SCHEDULE_ONLY_REASON['expire bounties']}`,
    );
    expect(within(bar).queryByRole('button')).toBeNull();
    expect(slot('runs-pane-stub', detail())).toHaveAttribute(
      'data-empty-worked',
      'Nothing changed in the last 30 days',
    );
  });

  it('a press on a row puts its cron in the URL', () => {
    mount();
    fireEvent.click(
      within(must(document.querySelector<HTMLElement>('[role="listbox"]'), 'list')).getByRole(
        'option',
        { name: /Expire access alerts/ },
      ),
    );
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/admin/machinery/retention',
        search: { job: 'expire access alerts' },
      }),
    );
  });

  it('Account deletions with handles, and Leaving goes to People’s lane', () => {
    h.search = { job: 'finalize account deletions' };
    mount();
    const sec = slot('deletions', detail());
    expect(sec).toHaveTextContent('@river_otter');
    fireEvent.click(within(sec).getByRole('button', { name: /Leaving/ }));
    expect(navigate).toHaveBeenCalledWith({ to: '/admin/people', search: { lane: 'leaving' } });
  });

  it('for a viewer the read keeps from people: no handle and no link', () => {
    h.answers['machineryRetention:deletions'] = () => DELETIONS_NO_PEOPLE;
    h.search = { job: 'finalize account deletions' };
    mount();
    const sec = slot('deletions', detail());
    expect(sec).not.toHaveTextContent('@');
    expect(within(sec).queryByRole('button', { name: /Leaving/ })).toBeNull();
  });

  it('a row’s sub-line from the waiting read', () => {
    mount();
    const row = within(
      must(document.querySelector<HTMLElement>('[role="listbox"]'), 'list'),
    ).getByRole('option', { name: /Purge removed photos/ });
    expect(row).toHaveTextContent('2 waiting');
  });
});
