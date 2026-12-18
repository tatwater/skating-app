import type { RetentionJob } from '@skating/core';
import { act, fireEvent, render, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { BUSY_SUMMARY, OK_SUMMARY } from '../health/healthFixtures';
import type { HealthSummaryView } from '../machineryTypes';
import { utcDayStart } from '../readClock';
import { SCHEDULE_ONLY } from '../words/machineryWords';
import {
  FAMILY_DAYS,
  FAMILY_SUMMARY,
  FAMILY_TODAY,
  FIXTURE_SPEC,
  NOW,
  ZONE,
} from './familyFixtures';
import type { FamilyPageSpec } from './familyModel';
import * as F from './familyWords';

/**
 * **The scaffold, wired**: the real layout's sidebar, the real `FamilyPage`, `useFamilyPage` and the
 * view, with only the router, the role, the read layer, Health's press and the runs pane stood in.
 * Every read is recorded by name with its arguments and answered from `h.answers`; the console's one
 * summary comes from the layout's context, never a read of the page's own.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  asked: [] as Asked[],
  renders: [] as Set<string>[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
};

vi.doMock('@tanstack/react-router', () => ({
  useSearch: () => ({}),
  useNavigate: () => () => {},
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
  CronRunsPane: (p: { job: string; filters?: boolean; openRun?: string }) => (
    <div
      data-slot="runs-pane-stub"
      data-job={p.job}
      data-filters={String(p.filters)}
      data-open-run={p.openRun ?? ''}
    />
  ),
}));

const { FamilyPage } = await import('./FamilyPage');
const { MachinerySidebarProvider } = await import('../MachineryRoute');
const { HealthSummaryFixture } = await import('../healthSummary');

const onSelect = vi.fn();
type Props = {
  spec?: FamilyPageSpec<RetentionJob>;
  selected?: RetentionJob | null;
  summary?: HealthSummaryView | undefined;
  failed?: boolean;
  openRun?: string;
};
const tree = (p: Props = {}) => {
  const { spec = FIXTURE_SPEC, selected = null, failed = false, openRun } = p;
  // An explicit `summary: undefined` is the summary not in yet, not the default.
  const summary = 'summary' in p ? p.summary : FAMILY_SUMMARY;
  return (
    <HealthSummaryFixture summary={summary} failed={failed}>
      <MachinerySidebarProvider>
        <FamilyPage
          spec={spec}
          selected={selected}
          onSelect={onSelect}
          now={NOW}
          timeZone={ZONE}
          {...(openRun !== undefined && { openRun })}
        />
      </MachinerySidebarProvider>
    </HealthSummaryFixture>
  );
};
const mount = (p: Props = {}) => render(tree(p), { wrapper: KeysProvider });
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
  runNow.mockReset().mockResolvedValue(true);
  onSelect.mockReset();
  h.can = () => true;
  h.asked = [];
  h.renders = [];
  h.answers = {
    'machineryFamily:days': () => FAMILY_DAYS,
    'machineryFamily:today': () => FAMILY_TODAY,
  };
});
afterEach(() => vi.useRealTimers());

describe('the reads', () => {
  it('asks the two day reads by family and UTC day, and never a summary of its own', () => {
    mount();
    const day = utcDayStart(NOW);
    expect(asked('machineryFamily:days').at(-1)?.args).toEqual({ family: 'retention', day });
    expect(asked('machineryFamily:today').at(-1)?.args).toEqual({ family: 'retention', day });
    expect(asked('machineryHealth:summary')).toEqual([]);
    expect(slot('family-kicker')).toHaveTextContent('18 crons · on Convex');
    expect(slot('family-needs-hand')).toHaveTextContent('1 needs a hand');
    expect(slot('family-retrying')).toHaveTextContent('2 retrying on their own');
  });

  it('reads nothing for a viewer without machinery.read', () => {
    h.can = () => false;
    mount();
    expect(asked('machineryFamily:days')).toEqual([]);
    expect(asked('machineryFamily:today')).toEqual([]);
  });

  it('today rests ten minutes after an answer that moved, then is asked again', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(NOW);
    let n = 0;
    h.answers['machineryFamily:today'] = () => ({
      ...FAMILY_TODAY,
      today: { ...FAMILY_TODAY.today, work: n === 0 ? FAMILY_TODAY.today.work : [] },
    });
    const { rerender } = mount();
    const asks = () => asked('machineryFamily:today').length;
    n = 1;
    rerender(tree());
    const resting = asks();
    expect(h.renders.at(-1)?.has('today:off')).toBe(true);
    act(() => {
      vi.advanceTimersByTime(9 * 60_000);
    });
    expect(asks()).toBe(resting);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(asks()).toBeGreaterThan(resting);
  });

  it('a failed day read is a toast with *Try again*, and its totals aren’t drawn as current', () => {
    h.answers['machineryFamily:days'] = () => FAILED_READ;
    mount();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: F.DAYS_FAILED,
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(slot('stat-month', detail())).toHaveTextContent('—');
    expect(
      document.querySelectorAll('[data-slot="week-bar"]:not([data-tone="none"])'),
    ).toHaveLength(0);
    // Never inline.
    expect(document.body).not.toHaveTextContent(F.DAYS_FAILED);
  });

  it('a failed today read is its own toast', () => {
    h.answers['machineryFamily:today'] = () => FAILED_READ;
    mount();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: F.TODAY_FAILED }));
    expect(slot('stat-month', detail())).toHaveTextContent('—');
  });
});

describe('the page', () => {
  it('opens on the most urgent cron, its runs with the three filters', () => {
    mount();
    expect(detail()).toHaveAttribute('data-job', 'sweep orphan photos');
    expect(slot('detail-state', detail())).toHaveTextContent('Failed');
    expect(slot('detail-schedule', detail())).toHaveTextContent('Daily · next tomorrow 02:30');
    expect(slot('runs-pane-stub', detail())).toHaveAttribute('data-filters', 'true');
  });

  it('the URL’s cron, and its run, when given', () => {
    mount({ selected: 'expire bounties', openRun: 'r1' });
    expect(detail()).toHaveAttribute('data-job', 'expire bounties');
    expect(slot('runs-pane-stub', detail())).toHaveAttribute('data-open-run', 'r1');
  });

  it('a press on a row selects it', () => {
    mount();
    // One list for the family's three groups: one Tab stop.
    const lists = document.querySelectorAll<HTMLElement>('[role="listbox"]');
    expect(lists).toHaveLength(1);
    fireEvent.click(
      within(must(lists[0], 'list')).getByRole('option', { name: /Expire access alerts/ }),
    );
    expect(onSelect).toHaveBeenCalledWith('expire access alerts');
  });

  it('a cron with nothing to do yet says so, and its runs aren’t read', () => {
    mount({ selected: 'purge last season notifications' });
    expect(slot('family-nothing-yet', detail())).toHaveTextContent(F.NOTHING_TO_DO_YET);
    expect(detail().querySelector('[data-slot="runs-pane-stub"]')).toBeNull();
    expect(detail()).not.toHaveTextContent('No runs yet');
  });

  it('a schedule-only cron says so with its reason in words, no button', () => {
    mount();
    const bar = slot('family-actions', detail());
    expect(slot('schedule-only', bar)).toHaveTextContent(`${SCHEDULE_ONLY} · It deletes for good`);
    expect(within(bar).queryByRole('button')).toBeNull();
  });

  it('a run-now cron is Health’s press, for a viewer who may run crons', () => {
    const spec: FamilyPageSpec<RetentionJob> = {
      ...FIXTURE_SPEC,
      actionOf: () => ({ kind: 'runNow', job: 'roll up operator metrics', label: 'Run now' }),
    };
    mount({ spec });
    const bar = within(detail()).getByRole('toolbar', { name: F.BAR });
    fireEvent.click(within(bar).getByRole('button', { name: /Run now/ }));
    expect(runNow).toHaveBeenCalledWith('roll up operator metrics');
  });

  it('a family may add a refusal to Health’s gate, never lift it', () => {
    const specWith = (refusal?: string | null): FamilyPageSpec<RetentionJob> => ({
      ...FIXTURE_SPEC,
      actionOf: () => ({
        kind: 'runNow',
        job: 'retry parked notifications',
        label: 'Retry parked now',
        ...(refusal !== undefined && { refusal: refusal as string }),
      }),
    });
    const press = () =>
      within(within(detail()).getByRole('toolbar', { name: F.BAR })).getByRole('button', {
        name: /Retry parked now/,
      });
    // Health's gate off (nothing parked): off, the family's word or not, and a null lifts nothing.
    for (const refusal of [undefined, null, 'Busy right now']) {
      const { unmount } = mount({ spec: specWith(refusal), summary: OK_SUMMARY });
      expect(press()).toHaveAttribute('aria-disabled', 'true');
      unmount();
    }
    // Health's gate live (work parked): the family's own refusal turns it off; none leaves it live.
    const live = mount({ spec: specWith(), summary: BUSY_SUMMARY });
    expect(press()).not.toHaveAttribute('aria-disabled', 'true');
    live.unmount();
    mount({ spec: specWith('Busy right now'), summary: BUSY_SUMMARY });
    expect(press()).toHaveAttribute('aria-disabled', 'true');
  });

  it('no press for a viewer without machinery.crons; a custom action is the family’s', () => {
    h.can = (c) => c !== 'machinery.crons';
    const spec: FamilyPageSpec<RetentionJob> = {
      ...FIXTURE_SPEC,
      actionOf: (job) =>
        job === 'sweep orphan photos'
          ? { kind: 'runNow', job: 'roll up operator metrics', label: 'Run now' }
          : { kind: 'custom', render: () => <p data-slot="own-bar">own</p> },
    };
    const { unmount } = mount({ spec });
    expect(within(detail()).queryByRole('toolbar')).toBeNull();
    unmount();
    mount({ spec, selected: 'expire bounties' });
    expect(slot('own-bar', detail())).toHaveTextContent('own');
  });

  it('the summary not in yet is a skeleton; failed with none held, the head alone', () => {
    const { unmount } = mount({ summary: undefined });
    expect(slot('family-loading')).toHaveAttribute('aria-busy', 'true');
    unmount();
    mount({ summary: undefined, failed: true });
    expect(slot('family-head')).toHaveTextContent('Retention');
    // The family's own count: a failed read never reads as an empty family.
    expect(slot('family-kicker')).toHaveTextContent('18 crons');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });
});
