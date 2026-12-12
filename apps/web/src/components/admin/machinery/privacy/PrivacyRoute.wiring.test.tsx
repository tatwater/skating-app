import type { PrivacyJob } from '@skating/core';
import { machineryReadClock } from '@skating/core';
import { act, fireEvent, render, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import type { HealthSummaryView } from '../machineryTypes';
import {
  HEAD,
  NO_SETTLEMENTS,
  NOTHING_PARKED,
  NOW,
  PARKED,
  PARKED_SUMMARY,
  PRIVACY_DAYS,
  PRIVACY_SUMMARY,
  PRIVACY_TODAY,
  SETTLEMENTS,
} from './privacyFixtures';
import * as P from './privacyWords';

/**
 * **Privacy, wired**: the real route, the real family scaffold under it and the real sidebar
 * provider, with only the router, the role, the read layer, the toast, Health's press and the runs
 * pane stood in. Every read is recorded by name with its arguments and answered from `h.answers`.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  search: {} as { job?: PrivacyJob; run?: string },
  summary: PRIVACY_SUMMARY as HealthSummaryView,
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
const runNow = vi.fn(async () => true);
vi.doMock('../health/useHealthWrites', async (orig) => ({
  ...(await orig<typeof import('../health/useHealthWrites')>()),
  useLiveHealthWrites: () => ({ runNow }),
}));
vi.doMock('../crons', async (orig) => ({
  ...(await orig<typeof import('../crons')>()),
  CronRunsPane: (p: { job: string }) => <div data-slot="runs-pane-stub" data-job={p.job} />,
}));

const { PrivacyRoute } = await import('./PrivacyRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');
const { HealthSummaryFixture } = await import('../healthSummary');

const tree = () => (
  <HealthSummaryFixture summary={h.summary}>
    <MachinerySidebarProvider>
      <PrivacyRoute />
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
  runNow.mockClear();
  h.can = () => true;
  h.search = {};
  h.summary = PRIVACY_SUMMARY;
  h.asked = [];
  h.renders = [];
  h.answers = {
    'machineryFamily:days': () => PRIVACY_DAYS,
    'machineryFamily:today': () => PRIVACY_TODAY,
    'machineryPrivacy:head': () => HEAD,
    'machineryPrivacy:settlements': () => NO_SETTLEMENTS,
    'erasure:parked': () => NOTHING_PARKED,
  };
});
afterEach(() => vi.useRealTimers());

describe('the reads', () => {
  it('asks its three reads (two on Machinery’s read clock) beside the scaffold’s', () => {
    mount();
    const now = machineryReadClock(NOW);
    expect(asked('machineryPrivacy:head').at(-1)?.args).toEqual({ now });
    expect(asked('machineryPrivacy:settlements').at(-1)?.args).toEqual({ now });
    expect(asked('erasure:parked').at(-1)?.args).toEqual({});
    expect(asked('machineryFamily:days')).not.toEqual([]);
    expect(asked('machineryHealth:summary')).toEqual([]);
  });

  it('reads nothing of its own for a viewer without machinery.read', () => {
    h.can = () => false;
    mount();
    expect(asked('machineryPrivacy:head')).toEqual([]);
    expect(asked('machineryPrivacy:settlements')).toEqual([]);
    expect(asked('erasure:parked')).toEqual([]);
  });

  it('each rests ten minutes after an answer that moved, then is asked again', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(NOW);
    let n = 0;
    h.answers['machineryPrivacy:head'] = () =>
      n === 0 ? HEAD : { ...HEAD, due: { n: 1, capped: false } };
    const { rerender } = mount();
    const asks = () => asked('machineryPrivacy:head').length;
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

  it('the head’s failure: a toast with Try again, and Try again where By kind would be', () => {
    h.answers['machineryPrivacy:head'] = () => FAILED_READ;
    h.search = { job: 'erase withdrawn content' };
    mount();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: P.HEAD_FAILED,
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(detail().querySelector('[data-slot="privacy-by-kind"]')).toBeNull();
    expect(slot('family-read-failed', detail())).toHaveTextContent(P.BY_KIND);
    expect(detail().querySelector('[data-slot="stat-dueNow"]')).toBeNull();
    expect(slot('head-waiting')).toHaveTextContent('—');
    expect(document.body).not.toHaveTextContent(P.HEAD_FAILED);
  });

  it('the parked read’s failure, with items parked: its toast, and Try again in Parked’s place', () => {
    h.summary = PARKED_SUMMARY;
    h.answers['erasure:parked'] = () => FAILED_READ;
    h.search = { job: 'erase withdrawn content' };
    mount();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: P.PARKED_FAILED }));
    expect(slot('family-read-failed', detail())).toHaveTextContent(P.STAT_PARKED);
    expect(detail().querySelector('[data-slot="family-parked"]')).toBeNull();
    expect(detail().querySelector('[data-slot="privacy-parked-lockup"]')).toBeNull();
  });

  it('the settlements’ failure is its own toast', () => {
    h.answers['machineryPrivacy:settlements'] = () => FAILED_READ;
    h.search = { job: 'settle photos erasure let go of' };
    mount();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: P.SETTLEMENTS_FAILED }));
    expect(slot('family-read-failed', detail())).toHaveTextContent(P.OWED);
    expect(detail().querySelector('[data-slot="stat-owed"]')).toBeNull();
  });
});

describe('the page', () => {
  it('the head’s numbers, and Retention → goes next door', () => {
    mount();
    expect(slot('head-waiting')).toHaveTextContent('9');
    expect(slot('head-consent')).toHaveTextContent('First purge in 2032');
    fireEvent.click(slot('retention-link'));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: '/admin/machinery/retention' }),
    );
  });

  it('the erasure, all well: Due now, By kind, What stays; schedule only with its reason', () => {
    h.search = { job: 'erase withdrawn content' };
    mount();
    expect(slot('stat-dueNow', detail())).toHaveTextContent('0');
    expect(detail().querySelectorAll('[data-slot="kind-row"]')).toHaveLength(7);
    expect(slot('privacy-stays', detail())).toHaveTextContent('The history row');
    const bar = slot('family-actions', detail());
    expect(slot('schedule-only', bar)).toHaveTextContent(
      `Runs on schedule only · ${P.SCHEDULE_ONLY_REASON['erase withdrawn content']}`,
    );
    expect(within(bar).queryByRole('button')).toBeNull();
  });

  it('two items parked: Parked in red, the lockup, the table with Copy id, and Retry parked now', () => {
    h.summary = PARKED_SUMMARY;
    h.answers['erasure:parked'] = () => PARKED;
    h.search = { job: 'erase withdrawn content' };
    mount();
    expect(slot('stat-parked', detail())).toHaveTextContent('2');
    expect(slot('privacy-parked-lockup', detail())).toHaveTextContent('3 / 3 tries spent');
    const table = slot('family-parked', detail());
    expect(table.querySelectorAll('[data-slot="parked-row"]')).toHaveLength(2);
    expect(within(table).getAllByRole('button', { name: 'Copy id' })).toHaveLength(2);
    const bar = slot('family-actions', detail());
    expect(bar).toHaveAccessibleName(P.RETRY_NOUN);
    const press = within(bar).getByRole('button', { name: new RegExp(P.RETRY_LABEL) });
    expect(press).not.toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(press);
    expect(runNow).toHaveBeenCalledWith('retry parked erasure work');
  });

  it('each Parked counts to its own list’s cap; the daily retry’s says either', () => {
    h.summary = PARKED_SUMMARY;
    h.answers['machineryPrivacy:settlements'] = () => SETTLEMENTS;
    h.answers['erasure:parked'] = () => ({ ...PARKED, settlementsCapped: true, capped: true });
    const count = () => slot('section-slug', slot('family-parked', detail())).textContent;
    h.search = { job: 'erase withdrawn content' };
    const { unmount } = mount();
    expect(count()).toMatch(/2$/);
    unmount();
    h.search = { job: 'settle photos erasure let go of' };
    const settle = mount();
    expect(count()).toMatch(/1\+$/);
    settle.unmount();
    h.search = { job: 'retry parked erasure work' };
    mount();
    expect(count()).toMatch(/3\+$/);
  });

  it('the daily retry with nothing parked: its press is off, with Health’s reason', () => {
    h.search = { job: 'retry parked erasure work' };
    mount();
    const bar = slot('family-actions', detail());
    expect(within(bar).getByRole('button', { name: new RegExp(P.RETRY_LABEL) })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('the settlement: its four steps, Owed and the parked uploader, ids only', () => {
    h.summary = PARKED_SUMMARY;
    h.answers['machineryPrivacy:settlements'] = () => SETTLEMENTS;
    h.answers['erasure:parked'] = () => PARKED;
    h.search = { job: 'settle photos erasure let go of' };
    mount();
    expect(detail().querySelectorAll('[data-slot="flow-step"]')).toHaveLength(4);
    expect(slot('privacy-flow', detail())).toHaveTextContent('Uploader k2m9…d4c');
    expect(detail().querySelectorAll('[data-slot="owed-row"]')).toHaveLength(3);
    expect(slot('family-parked', detail())).toHaveTextContent('At reading their hazards');
    expect(slot('stat-owed', detail())).toHaveTextContent('3');
  });

  it('the purge: its note, cannot be undone, schedule only', () => {
    h.search = { job: 'purge due consent records' };
    mount();
    expect(slot('privacy-consent', detail())).toHaveTextContent(P.CANNOT_BE_UNDONE);
    expect(slot('stat-firstDue', detail())).toHaveTextContent('2032');
    expect(within(slot('family-actions', detail())).queryByRole('button')).toBeNull();
  });

  it('a press on a row puts its cron in the URL; the rows’ sub-lines', () => {
    mount();
    const list = must(document.querySelector<HTMLElement>('[role="listbox"]'), 'list');
    expect(
      within(list).getByRole('option', { name: /Purge due consent records/ }),
    ).toHaveTextContent('nothing due until 2032');
    expect(
      within(list).getByRole('option', { name: /Retry parked erasure work/ }),
    ).toHaveTextContent(P.NOTHING_PARKED);
    fireEvent.click(within(list).getByRole('option', { name: /Prune terms readings/ }));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/admin/machinery/privacy',
        search: { job: 'prune terms readings' },
      }),
    );
  });
});
