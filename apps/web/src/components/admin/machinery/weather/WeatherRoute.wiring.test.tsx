import { machineryReadClock } from '@skating/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { FAILED_READ, failedRead } from '../../reads/readFailureFixtures';
import { LOWS_BOARD } from '../../season/sentinelLowsFixtures';
import { EMPTY_LEDGER, FILLED_LEDGER } from '../ledger/ledgerFixtures';
import { utcDayStart } from '../readClock';
import {
  BUSY_REPAIR_PAGE,
  METER_HISTORY,
  METER_TODAY,
  NORMAL_PAGE,
  NOW,
  RUNNING_PAGE,
  SHUT_PAGE,
} from './weatherFixtures';

/**
 * **Machinery › Weather's route and view together**: the real layout's sidebar, the real
 * `WeatherRoute` and `WeatherView`, with only the router, the role, the read layer, the writes and
 * the run log's paginated read stood in. Every read is recorded by name with its arguments and
 * answered from `h.answers` in the contract's shapes (`machineryWeather`'s views), on the fixtures'
 * clock.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  search: {} as Record<string, unknown>,
  navigated: [] as { search: Record<string, unknown>; replace?: boolean }[],
  can: (_c: string) => true,
  asked: [] as Asked[],
  /** Each render's set of reads, on or off, for counting subscriptions. */
  renders: [] as Set<string>[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
};

vi.doMock('@tanstack/react-router', () => ({
  useSearch: () => h.search,
  useNavigate: () => (opts: { search: Record<string, unknown>; replace?: boolean }) => {
    h.navigated.push(opts);
  },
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

const writes = { runNow: vi.fn(), repairGapsNow: vi.fn() };
vi.doMock('./useWeatherWrites', async (orig) => ({
  ...(await orig<typeof import('./useWeatherWrites')>()),
  useLiveWeatherWrites: () => writes,
}));
vi.doMock('../crons/CronRunsDrawer', async (orig) => ({
  ...(await orig<typeof import('../crons/CronRunsDrawer')>()),
  LiveCronRunLog: ({ run }: { run: { id: string } }) => (
    <div data-slot="live-run-log" data-run={run.id} />
  ),
}));

const { WeatherRoute } = await import('./WeatherRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');

const mount = () =>
  render(
    <MachinerySidebarProvider>
      <WeatherRoute />
    </MachinerySidebarProvider>,
    { wrapper: KeysProvider },
  );
const asked = (name: string) => h.asked.filter((a) => a.name === name);
const last = (name: string) => asked(name).at(-1)?.args;
const must = <T,>(x: T | null | undefined, what: string): T => {
  if (x == null) throw new Error(`missing: ${what}`);
  return x;
};
const slot = (name: string) =>
  must(document.querySelector<HTMLElement>(`[data-slot="${name}"]`), name);

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(NOW);
  for (const f of Object.values(writes)) f.mockReset().mockResolvedValue(true);
  toasts.mockReset();
  h.search = {};
  h.navigated = [];
  h.can = () => true;
  h.asked = [];
  h.renders = [];
  h.answers = {
    'ledger:totals': () => FILLED_LEDGER.totals,
    'machineryRuns:lanes': () => ({ corpus: { state: 'ok', at: 1 } }),
    'machineryWeather:page': () => NORMAL_PAGE,
    'machineryWeather:meterToday': () => METER_TODAY,
    'machineryWeather:meterHistory': () => METER_HISTORY,
    'sentinelLows:forSeason': () => LOWS_BOARD,
  };
});
afterEach(() => vi.useRealTimers());

describe('the reads', () => {
  it('reads the page on the read clock, the meter by the UTC day, and the lows for the gate’s season', () => {
    mount();
    expect(last('machineryWeather:page')).toEqual({ now: machineryReadClock(NOW) });
    expect(last('machineryWeather:meterToday')).toEqual({ now: utcDayStart(NOW) });
    expect(last('machineryWeather:meterHistory')).toEqual({ now: utcDayStart(NOW) });
    expect(last('sentinelLows:forSeason')).toEqual({ season: 2026, now: expect.any(Number) });
    expect(slot('stat-meter')).toHaveTextContent('4,118');
    expect(slot('stat-sentinels')).toHaveTextContent('Clouds');
  });

  it('an idle hour asks each read a handful of times, not sixty (the free plan)', () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    });
    vi.setSystemTime(NOW);
    mount();
    for (let m = 0; m < 60; m++) {
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
    }
    const distinct = (name: string) => new Set(asked(name).map((a) => JSON.stringify(a.args))).size;
    // The page and the lanes: one subscription per ten-minute clock (seven over the hour at most).
    expect(distinct('machineryWeather:page')).toBeLessThanOrEqual(7);
    expect(distinct('machineryRuns:lanes')).toBeLessThanOrEqual(7);
    // The meter's two reads and the lows: one subscription all day.
    expect(distinct('machineryWeather:meterToday')).toBe(1);
    expect(distinct('machineryWeather:meterHistory')).toBe(1);
    expect(distinct('sentinelLows:forSeason')).toBe(1);
  });

  it('today’s meter rests a minute after each change it brings, then is asked again', () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    });
    vi.setSystemTime(NOW);
    let weighted = METER_TODAY.weighted;
    h.answers['machineryWeather:meterToday'] = () => ({ ...METER_TODAY, weighted });
    const { rerender } = mount();
    const asks = () => asked('machineryWeather:meterToday').length;
    const before = asks();
    weighted += 12;
    rerender(
      <MachinerySidebarProvider>
        <WeatherRoute />
      </MachinerySidebarProvider>,
    );
    // The change is drawn, and the read is let go.
    expect(slot('stat-meter')).toHaveTextContent(
      Math.round(METER_TODAY.weighted + 12).toLocaleString('en-US'),
    );
    const resting = asks();
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    weighted += 12;
    expect(asks()).toBe(resting);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(asks()).toBeGreaterThan(resting);
    expect(before).toBeGreaterThan(0);
  });

  it('a gate with no season label asks the lows for the current one', () => {
    h.answers['machineryWeather:page'] = () => ({
      ...NORMAL_PAGE,
      gate: { ...NORMAL_PAGE.gate, season: '' },
    });
    mount();
    expect(last('sentinelLows:forSeason')).toEqual({ now: expect.any(Number) });
  });

  it('without the lows’ capability, they aren’t read, and the head says they aren’t shown', () => {
    h.can = (c) => c !== 'season.summary';
    mount();
    expect(asked('sentinelLows:forSeason')).toHaveLength(0);
    expect(slot('stat-sentinels')).toHaveTextContent('Not shown');
  });

  it('a viewer without machinery.read reads nothing', () => {
    h.can = () => false;
    mount();
    expect(h.asked).toEqual([]);
  });

  it('a failed meter read is a toast with Try again, and no count is drawn as current', () => {
    const retry = vi.fn();
    h.answers['machineryWeather:meterToday'] = () => failedRead(retry);
    h.answers['machineryWeather:meterHistory'] = () => FAILED_READ;
    mount();
    const titles = toasts.mock.calls.map((c) => (c[0] as { title: string }).title);
    expect(titles).toEqual(
      expect.arrayContaining([
        'Today’s Open-Meteo count didn’t load.',
        'The meter’s past days didn’t load.',
      ]),
    );
    const today = toasts.mock.calls
      .map((c) => c[0] as { title: string; action: { onAction: () => void } })
      .find((t) => t.title.startsWith('Today’s'));
    today?.action.onAction();
    expect(retry).toHaveBeenCalledTimes(1);
    // No number, and no history line that would read as days with nothing recorded.
    expect(slot('stat-meter')).not.toHaveTextContent('4,118');
    expect(document.querySelector('[data-slot="meter-history"]')).toBeNull();
  });

  it('a meter that answered once and then fails is not drawn as current', () => {
    const view = mount();
    expect(slot('stat-meter')).toHaveTextContent('4,118');
    h.answers['machineryWeather:meterToday'] = () => FAILED_READ;
    view.rerender(
      <MachinerySidebarProvider>
        <WeatherRoute />
      </MachinerySidebarProvider>,
    );
    expect(slot('stat-meter')).not.toHaveTextContent('4,118');
    expect(toasts).toHaveBeenCalled();
  });

  it('a failed page says so in its own place', () => {
    h.answers['machineryWeather:page'] = () => FAILED_READ;
    mount();
    expect(slot('weather-error')).toHaveTextContent('The weather crons didn’t load.');
  });
});

describe('the crons', () => {
  it('lists the seven, the most urgent selected by default', () => {
    h.answers['machineryWeather:page'] = () => RUNNING_PAGE;
    mount();
    const list = screen.getByRole('listbox', { name: 'Weather crons' });
    expect(within(list).getAllByRole('option')).toHaveLength(7);
    expect(slot('detail-title')).toHaveTextContent('Append daily weather archive');
    expect(slot('detail-state')).toHaveTextContent('Running · step 9');
    // This run's log, the open chain's.
    expect(slot('live-run-log').dataset.run).toBe('append-open');
    // The runs pane, reading the selected cron's runs.
    expect(slot('cron-runs-pane')).toBeTruthy();
    expect(last('machineryCrons:runsPage')?.job).toBe('append daily weather archive');
  });

  it('a `?run=` link opens that run’s log in the runs pane', () => {
    const append = must(
      NORMAL_PAGE.crons.find((c) => c.job === 'append daily weather archive'),
      'append',
    );
    const run = must(append.lastRun, 'append run');
    h.search = { job: append.job, run: run.id };
    h.answers['machineryCrons:runsPage'] = () => ({
      page: [run],
      isDone: true,
      continueCursor: 'c1',
    });
    mount();
    const pane = slot('cron-runs-pane');
    expect(
      [...pane.querySelectorAll<HTMLElement>('[data-slot="live-run-log"]')].map(
        (l) => l.dataset.run,
      ),
    ).toContain(run.id);
  });

  it('selects the cron the URL names; a press on a row is a navigation to it', () => {
    h.search = { job: 'repair weather archive gaps' };
    mount();
    expect(slot('detail-title')).toHaveTextContent('Repair weather archive gaps');
    const list = screen.getByRole('listbox', { name: 'Weather crons' });
    fireEvent.click(must(within(list).getAllByRole('option')[0], 'row'));
    expect(h.navigated.at(-1)).toEqual({
      to: '/admin/machinery/weather',
      search: { job: 'refresh nws alerts' },
      replace: true,
    });
  });

  it('the Weather lane joins the sidebar, its tail from the page read', () => {
    mount();
    const nav = screen.getByRole('navigation', { name: 'Machinery' });
    const lane = within(nav).getByRole('link', { name: /^Weather/ });
    expect(lane).toHaveAttribute('href', '/admin/machinery/weather');
    expect(lane).toHaveTextContent('Convex');
    expect(lane).toHaveTextContent('ok 11 min');
  });

  it('elsewhere in Machinery, the lane reads the lanes read’s weather key', async () => {
    h.answers['machineryRuns:lanes'] = () => ({
      corpus: { state: 'ok', at: 1 },
      weather: { seasonOpen: false, crons: SHUT_PAGE.crons, health: { word: 'ok', tone: 'ok' } },
    });
    const { useMachinerySidebar } = await import('../MachineryRoute');
    function Elsewhere() {
      return <>{useMachinerySidebar('corpus')}</>;
    }
    render(
      <MachinerySidebarProvider>
        <Elsewhere />
      </MachinerySidebarProvider>,
      { wrapper: KeysProvider },
    );
    const nav = screen.getByRole('navigation', { name: 'Machinery' });
    expect(within(nav).getByRole('link', { name: /^Weather/ })).toHaveTextContent('off season');
  });

  it('the lanes read’s verdict counts the work its crons don’t carry: parked reads parked', async () => {
    h.answers['machineryRuns:lanes'] = () => ({
      corpus: { state: 'ok', at: 1 },
      weather: {
        seasonOpen: true,
        crons: SHUT_PAGE.crons,
        health: { word: 'parked', tone: 'red' },
      },
    });
    const { useMachinerySidebar } = await import('../MachineryRoute');
    function Elsewhere() {
      return <>{useMachinerySidebar('corpus')}</>;
    }
    render(
      <MachinerySidebarProvider>
        <Elsewhere />
      </MachinerySidebarProvider>,
      { wrapper: KeysProvider },
    );
    const nav = screen.getByRole('navigation', { name: 'Machinery' });
    expect(within(nav).getByRole('link', { name: /^Weather/ })).toHaveTextContent('parked');
  });
});

describe('the bar', () => {
  it('Run now sends the selected cron', () => {
    h.search = { job: 'refresh nws alerts' };
    mount();
    const bar = screen.getByRole('toolbar', { name: 'This cron' });
    fireEvent.click(within(bar).getByRole('button', { name: /Run now/ }));
    expect(writes.runNow).toHaveBeenCalledWith('refresh nws alerts');
  });

  it('Repair gaps now, on an archive append, sends its own write, told where it was pressed', async () => {
    h.search = { job: 'append daily weather archive' };
    mount();
    const bar = screen.getByRole('toolbar', { name: 'This cron' });
    fireEvent.click(within(bar).getByRole('button', { name: /Repair gaps now/ }));
    await vi.waitFor(() =>
      expect(writes.repairGapsNow).toHaveBeenCalledWith('append daily weather archive'),
    );
    expect(writes.runNow).not.toHaveBeenCalled();
  });

  it.each(['refresh nws alerts', 'refresh hazard weather', 'repair weather archive gaps'] as const)(
    'no Repair gaps now on %s: only the appends offer it',
    (job) => {
      h.search = { job };
      mount();
      const bar = screen.getByRole('toolbar', { name: 'This cron' });
      expect(within(bar).getByRole('button', { name: /Run now/ })).toBeInTheDocument();
      expect(within(bar).queryByRole('button', { name: /Repair gaps now/ })).toBeNull();
    },
  );

  it.each([
    ['reconcile weather cell registry', 'It runs on Sundays and after each corpus load.'],
    ['watch for the imagery season to open', 'The season watch runs on its own each morning.'],
  ] as const)('%s runs on schedule only: said plainly, no button at all', (job, why) => {
    h.search = { job };
    mount();
    const bar = screen.getByRole('toolbar', { name: 'This cron' });
    expect(within(bar).queryAllByRole('button')).toHaveLength(0);
    expect(within(bar).getByText(`Runs on schedule only · ${why}`)).toBeInTheDocument();
    expect(writes.runNow).not.toHaveBeenCalled();
    expect(writes.repairGapsNow).not.toHaveBeenCalled();
  });

  it('a cron the server refuses is drawn disabled and never sent', () => {
    h.answers['machineryWeather:page'] = () => BUSY_REPAIR_PAGE;
    h.search = { job: 'repair weather archive gaps' };
    mount();
    const bar = screen.getByRole('toolbar', { name: 'This cron' });
    const run = within(bar).getByRole('button', { name: /Run now/ });
    expect(run).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(run);
    expect(writes.runNow).not.toHaveBeenCalled();
  });

  it('Repair gaps now follows the repair’s own refusal', () => {
    h.answers['machineryWeather:page'] = () => BUSY_REPAIR_PAGE;
    h.search = { job: 'append daily weather archive' };
    mount();
    const bar = screen.getByRole('toolbar', { name: 'This cron' });
    expect(within(bar).getByRole('button', { name: /Repair gaps now/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('a reader without machinery.weather sees the page without the bar', () => {
    h.can = (c) => c !== 'machinery.weather';
    mount();
    expect(screen.getByRole('listbox', { name: 'Weather crons' })).toBeInTheDocument();
    expect(screen.queryByRole('toolbar', { name: 'This cron' })).toBeNull();
  });
});

describe('the meter’s typed limit (the frame’s ledger totals)', () => {
  it('drawn against the Open-Meteo day limit typed in the ledger — no 7,000 mark', () => {
    mount();
    expect(slot('stat-meter')).toHaveTextContent('Of 10,000 free a day');
    expect(slot('stat-meter')).not.toHaveTextContent('7,000');
    expect(slot('weather-meter')).toBeInTheDocument();
  });

  it('none typed: the count alone, no bar, and Enter one to the ledger’s Rates for an editor', () => {
    h.answers['ledger:totals'] = () => EMPTY_LEDGER.totals;
    mount();
    expect(slot('stat-meter')).toHaveTextContent('4,118');
    expect(slot('stat-meter')).toHaveTextContent('No free limit entered · Enter one');
    expect(document.querySelector('[data-slot="weather-meter"]')).toBeNull();
    expect(slot('meter-enter-limit')).toHaveAttribute('href', '/admin/machinery/ledger');
  });

  it('none typed, and an admin without ledger editing: said, with no link', () => {
    h.answers['ledger:totals'] = () => EMPTY_LEDGER.totals;
    h.can = (c) => c !== 'machinery.ledger';
    mount();
    expect(slot('stat-meter')).toHaveTextContent('No free limit entered');
    expect(document.querySelector('[data-slot="meter-enter-limit"]')).toBeNull();
  });

  it('a failed totals read: the count alone and nothing said of a limit (its toast is the frame’s)', () => {
    h.answers['ledger:totals'] = () => FAILED_READ;
    mount();
    expect(slot('stat-meter')).toHaveTextContent('4,118');
    expect(document.querySelector('[data-slot="meter-of"]')).toBeNull();
  });

  it('the cost: over an open hour the page adds no ledger read — only the frame’s totals, paced', () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    });
    vi.setSystemTime(NOW);
    // The rollup patches the month every few minutes (worse than its six hours).
    h.answers['ledger:totals'] = () => ({
      ...FILLED_LEDGER.totals,
      computedAt: Math.floor(Date.now() / 300_000),
    });
    mount();
    for (let m = 0; m < 60; m++) {
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
    }
    const ledgerReads = new Set(
      h.asked.filter((a) => a.name.startsWith('ledger:')).map((a) => a.name),
    );
    expect([...ledgerReads]).toEqual(['ledger:totals']);
    let rises = 0;
    let was = false;
    for (const r of h.renders) {
      if (!r.has('totals:on') && !r.has('totals:off')) continue;
      const is = r.has('totals:on');
      if (is && !was) rises++;
      was = is;
    }
    expect(rises).toBeGreaterThanOrEqual(1);
    expect(rises).toBeLessThanOrEqual(7);
  });
});
