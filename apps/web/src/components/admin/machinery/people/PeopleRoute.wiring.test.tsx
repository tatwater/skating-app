import type { PeopleJob } from '@skating/core';
import { machineryReadClock } from '@skating/core';
import { act, fireEvent, render, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../reads/readFailureFixtures';
import { fixedTimeClock } from '../../shell/timeWords';
import { dayWords } from '../crons/cronFormat';
import type { HealthSummaryView } from '../machineryTypes';
import {
  FACTS,
  FACTS_CLERK,
  NOW,
  PARKED_NONE,
  PARKED_ONE,
  PARKED_SUMMARY,
  PEOPLE_DAYS,
  PEOPLE_SUMMARY,
  PEOPLE_TODAY,
  RESETS,
  RESETS_NO_PEOPLE,
  RESETS_NONE,
} from './peopleFixtures';
import * as P from './peopleWords';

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
 * **People, wired**: the real route, the real family scaffold under it and the real sidebar provider,
 * with only the router, the role, the read layer, the toast, Health's press and the runs pane stood
 * in. Every read is recorded by name with its arguments and answered from `h.answers`.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  search: {} as { job?: PeopleJob; run?: string },
  summary: PEOPLE_SUMMARY,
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

const { PeopleRoute } = await import('./PeopleRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');
const { HealthSummaryFixture } = await import('../healthSummary');

const tree = () => (
  <HealthSummaryFixture summary={h.summary}>
    <MachinerySidebarProvider>
      <PeopleRoute />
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

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  toasts.mockReset();
  navigate.mockReset();
  runNow.mockClear();
  h.can = () => true;
  h.search = {};
  h.summary = PEOPLE_SUMMARY;
  h.asked = [];
  h.renders = [];
  h.answers = {
    'machineryFamily:days': () => PEOPLE_DAYS,
    'machineryFamily:today': () => PEOPLE_TODAY,
    'machineryPeople:facts': () => FACTS,
    'machineryPeople:resets': () => RESETS,
    'machineryPeople:parked': () => PARKED_NONE,
  };
});
afterEach(() => vi.useRealTimers());

describe('the reads', () => {
  it('asks its three reads on Machinery’s read clock, beside the scaffold’s', () => {
    mount();
    const now = machineryReadClock(NOW);
    expect(asked('machineryPeople:facts').at(-1)?.args).toEqual({ now });
    expect(asked('machineryPeople:resets').at(-1)?.args).toEqual({ now });
    expect(asked('machineryPeople:parked').at(-1)?.args).toEqual({ now });
    expect(asked('machineryFamily:days')).not.toEqual([]);
    expect(asked('machineryHealth:summary')).toEqual([]);
  });

  it('reads nothing for a viewer without machinery.read', () => {
    h.can = () => false;
    mount();
    expect(asked('machineryPeople:facts')).toEqual([]);
    expect(asked('machineryPeople:resets')).toEqual([]);
    expect(asked('machineryPeople:parked')).toEqual([]);
  });

  it('each rests ten minutes after an answer that moved, then is asked again', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(NOW);
    let n = 0;
    h.answers['machineryPeople:facts'] = () =>
      n === 0 ? FACTS : { ...FACTS, suspended: { n: 3, capped: false } };
    const { rerender } = mount();
    const asks = () => asked('machineryPeople:facts').length;
    n = 1;
    rerender(tree());
    const resting = asks();
    expect(h.renders.some((r) => r.has('facts:off'))).toBe(true);
    act(() => {
      vi.advanceTimersByTime(9 * 60_000);
    });
    expect(asks()).toBe(resting);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(asks()).toBeGreaterThan(resting);
  });

  it('a failed parked read is a toast with *Try again*, and *Try again* where the table would be', () => {
    h.answers['machineryPeople:parked'] = () => FAILED_READ;
    h.summary = PARKED_SUMMARY;
    h.search = { job: 'reset lapsed suspensions' };
    mount();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: P.PARKED_FAILED,
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(within(detail()).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(detail().querySelector('[data-slot="people-parked-note"]')).toBeNull();
    expect(document.body).not.toHaveTextContent(P.PARKED_FAILED);
  });

  it('the facts’ and the resets’ failures are their own toasts; nothing of them drawn', () => {
    h.answers['machineryPeople:facts'] = () => FAILED_READ;
    h.answers['machineryPeople:resets'] = () => FAILED_READ;
    h.search = { job: 'reset lapsed suspensions' };
    mount();
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: P.FACTS_FAILED }));
    expect(toasts).toHaveBeenCalledWith(expect.objectContaining({ title: P.RESETS_FAILED }));
    expect(detail().querySelector('[data-slot="people-resets"]')).toBeNull();
    expect(detail().querySelector('[data-slot="stat-nextToLapse"]')).toBeNull();
    expect(slot('head-suspended')).toHaveTextContent('—');
  });
});

describe('the page', () => {
  it('the head: five numbers and People →, which opens the People mode', () => {
    mount();
    expect(slot('head-suspended')).toHaveTextContent(
      P.nextEnds(dayWords(FACTS.nextEndsAt ?? 0, NOW)),
    );
    expect(slot('head-clerk')).toHaveTextContent('In step');
    fireEvent.click(slot('people-link'));
    expect(navigate).toHaveBeenCalledWith({ to: '/admin/people', search: {} });
  });

  it('a viewer without people.read is never pointed at People', () => {
    h.can = (c: string) => c !== 'people.read';
    mount();
    expect(document.querySelector('[data-slot="people-link"]')).toBeNull();
    expect(slot('head-suspended')).toHaveTextContent(
      P.nextEnds(dayWords(FACTS.nextEndsAt ?? 0, NOW)),
    );
  });

  it('a press on a row puts its cron in the URL', () => {
    mount();
    fireEvent.click(within(list()).getByRole('option', { name: /Repair People rows drift/ }));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/admin/machinery/people',
        search: { job: 'repair people rows drift' },
      }),
    );
  });

  it('Reset this week names the person; Open in People → opens their page', () => {
    h.search = { job: 'reset lapsed suspensions' };
    mount();
    const sec = slot('people-resets', detail());
    expect(sec).toHaveTextContent('Jamie Moreau');
    expect(sec).toHaveTextContent('@jm_ice');
    // The name is masked from analytics.
    expect(sec.querySelector('[data-slot="person-name"] .ph-no-capture')).toHaveTextContent(
      'Jamie Moreau',
    );
    fireEvent.click(within(sec).getByRole('button', { name: P.OPEN_IN_PEOPLE }));
    expect(navigate).toHaveBeenCalledWith({
      to: '/admin/people/$id',
      params: { id: 'k4ymjamie0c2d' },
      search: {},
    });
  });

  it('a week past the history read: the count a floor, and none is not nobody', () => {
    h.search = { job: 'reset lapsed suspensions' };
    h.answers['machineryPeople:resets'] = () => ({ ...RESETS, scanCapped: true });
    const some = mount();
    let sec = slot('people-resets', detail());
    expect(slot('section-slug', sec)).toHaveTextContent(/1\+$/);
    expect(slot('people-resets-short', sec)).toHaveTextContent(P.NEWEST_HISTORY_READ);
    some.unmount();
    h.answers['machineryPeople:resets'] = () => ({ ...RESETS_NONE, scanCapped: true });
    mount();
    sec = slot('people-resets', detail());
    expect(slot('people-resets-empty', sec)).toHaveTextContent(P.NONE_IN_NEWEST);
    expect(sec).not.toHaveTextContent(P.NOBODY_RESET);
    expect(slot('section-slug', sec)).toHaveTextContent(/0\+$/);
  });

  it('more resets than listed: the newest are listed, and it says so', () => {
    h.search = { job: 'reset lapsed suspensions' };
    h.answers['machineryPeople:resets'] = () => ({ ...RESETS, count: { n: 1, capped: true } });
    mount();
    const sec = slot('people-resets', detail());
    expect(slot('people-resets-short', sec)).toHaveTextContent(P.moreThanListed(1));
    expect(slot('people-resets-short', sec)).not.toHaveTextContent(P.NEWEST_HISTORY_READ);
  });

  it('for a viewer the read keeps from people: Someone, no handle and no link', () => {
    h.answers['machineryPeople:resets'] = () => RESETS_NO_PEOPLE;
    h.search = { job: 'reset lapsed suspensions' };
    mount();
    const sec = slot('people-resets', detail());
    expect(sec).toHaveTextContent(P.SOMEONE);
    expect(sec).not.toHaveTextContent('@');
    expect(within(sec).queryByRole('button', { name: P.OPEN_IN_PEOPLE })).toBeNull();
  });

  it('the sweep, quiet: runs on schedule only, with its reason', () => {
    h.search = { job: 'reset lapsed suspensions' };
    mount();
    const bar = slot('family-actions', detail());
    expect(slot('schedule-only', bar)).toHaveTextContent('It runs every 15 minutes on its own.');
    expect(within(bar).queryByRole('button')).toBeNull();
  });

  it('a parked reset: the note, the lockup, the table, and Retry parked now presses Health’s retry', async () => {
    h.answers['machineryPeople:parked'] = () => PARKED_ONE;
    h.summary = PARKED_SUMMARY;
    h.search = { job: 'reset lapsed suspensions' };
    mount();
    expect(slot('people-parked-note', detail())).toHaveTextContent('Luc can already use the app');
    expect(slot('people-parked-error', detail())).toHaveTextContent('3 / 3 tries spent');
    expect(slot('family-parked', detail())).toHaveTextContent('Luc Pelletier');
    const bar = slot('family-actions', detail());
    expect(bar).toHaveAccessibleName(P.RETRY_NOUN);
    const press = within(bar).getByRole('button', { name: /Retry parked now/ });
    await act(async () => {
      fireEvent.click(press);
    });
    expect(runNow).toHaveBeenCalledWith('retry parked suspension resets');
  });

  it('the daily retry with nothing parked: the press drawn off, with why', () => {
    h.search = { job: 'retry parked suspension resets' };
    mount();
    const bar = slot('family-actions', detail());
    const press = within(bar).getByRole('button', { name: /Retry parked now/ });
    expect(press).toHaveAttribute('aria-disabled', 'true');
  });

  it('the Clerk check: its tally both ways, counts only, and no person anywhere', () => {
    h.answers['machineryPeople:facts'] = () => FACTS_CLERK;
    h.search = { job: 'reconcile clerk ban locks' };
    mount();
    const tally = slot('people-clerk-tally', detail());
    expect(slot('tally-banned', tally)).toHaveTextContent('Dev seed people, skipped');
    expect(slot('tally-locked', tally)).toHaveTextContent('Unlock asked for');
    expect(detail().querySelector('[data-slot="person-lockup"]')).toBeNull();
    expect(slot('schedule-only', detail())).toHaveTextContent(
      `once a day, at ${localTimeOf(PEOPLE_SUMMARY, 'reconcile clerk ban locks').clock}`,
    );
  });
});
