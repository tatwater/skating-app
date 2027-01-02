import { act, fireEvent, render, within } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { failedRead } from '../../reads/readFailureFixtures';
import { centsWords } from '../frame/ledgerFrame';
import { EMPTY_LEDGER, FILLED_LEDGER } from '../ledger/ledgerFixtures';
import type { HealthSummaryView } from '../machineryTypes';
import { utcDayStart } from '../readClock';
import {
  BUSY_LANES,
  BUSY_METERS,
  BUSY_SUMMARY,
  BUSY_WEEK,
  HEALTH_NOW,
  OK_SUMMARY,
  OPEN_METEO_HISTORY,
} from './healthFixtures';
import * as H from './healthWords';

/**
 * **Machinery › Health's route and view together**: the real frame's sidebar, the real `HealthRoute`
 * and `HealthView`, with only the router, the role, the read layer, the write and the runs drawer's
 * own reads stood in. Every read is recorded by name with its arguments and answered from
 * `h.answers` in the contract's shapes, on the fixtures' clock; the console's one summary read is
 * handed in through its context, as the layout hands it.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  search: {} as Record<string, unknown>,
  navigated: [] as { search: Record<string, unknown>; replace?: boolean }[],
  can: (_c: string) => true,
  asked: [] as Asked[],
  /** Each render's set of reads asked, for counting subscriptions. */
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
      const now = new Set<string>();
      for (const [k, spec] of Object.entries(specs)) {
        now.add(`${k}:${spec === null ? 'off' : 'on'}`);
        if (spec === null) continue;
        const name = getFunctionName(spec.query);
        h.asked.push({ name, args: spec.args });
        reads[k] = h.answers[name]?.(spec.args);
      }
      h.renders.push(now);
      return { reads, retry: () => {}, live: true, failed: false, pending: false };
    },
  };
});

const toasts = vi.fn();
vi.doMock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));

const writes = { runNow: vi.fn() };
vi.doMock('./useHealthWrites', async (orig) => ({
  ...(await orig<typeof import('./useHealthWrites')>()),
  useLiveHealthWrites: () => writes,
}));
// The drawer's own reads are its tests'; here it shows what the page hands it.
vi.doMock('../crons/CronRunsDrawer', async (orig) => ({
  ...(await orig<typeof import('../crons/CronRunsDrawer')>()),
  CronRunsDrawer: (p: {
    job: string;
    tabs?: readonly string[];
    pipeline?: string;
    footOf?: (job: string) => ReactNode;
    onClose: () => void;
    onJobChange?: (job: string) => void;
  }) => (
    <div
      data-slot="stub-drawer"
      data-job={p.job}
      data-pipeline={p.pipeline}
      data-tabs={p.tabs?.join('|')}
    >
      <button type="button" onClick={p.onClose}>
        close
      </button>
      <button type="button" onClick={() => p.onJobChange?.('prompt unreported skates')}>
        tab
      </button>
      <div data-slot="stub-foot">{p.footOf?.(p.job)}</div>
    </div>
  ),
}));

const { HealthRoute } = await import('./HealthRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');
const { HealthSummaryFixture } = await import('../healthSummary');

const tree = (summary: HealthSummaryView | undefined, failed = false) => (
  <HealthSummaryFixture summary={summary} failed={failed}>
    <MachinerySidebarProvider>
      <HealthRoute />
    </MachinerySidebarProvider>
  </HealthSummaryFixture>
);
const mount = (summary: HealthSummaryView | 'none' | 'failed' = BUSY_SUMMARY) =>
  render(tree(typeof summary === 'string' ? undefined : summary, summary === 'failed'), {
    wrapper: KeysProvider,
  });
const asked = (name: string) => h.asked.filter((a) => a.name === name);
const last = (name: string) => asked(name).at(-1)?.args;
const must = <T,>(x: T | null | undefined, what: string): T => {
  if (x == null) throw new Error(`missing: ${what}`);
  return x;
};
const slot = (name: string) =>
  must(document.querySelector<HTMLElement>(`[data-slot="${name}"]`), name);
const slots = (name: string) => [
  ...document.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
const PAGE_READS = [
  'machineryHealth:week',
  'machineryHealth:meters',
  'machineryWeather:meterToday',
  'machineryWeather:meterHistory',
];

let weighted = 1_940;

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(HEALTH_NOW);
  writes.runNow.mockReset().mockResolvedValue(true);
  toasts.mockReset();
  weighted = 1_940;
  h.search = {};
  h.navigated = [];
  h.can = () => true;
  h.asked = [];
  h.renders = [];
  h.answers = {
    'ledger:totals': () => FILLED_LEDGER.totals,
    'machineryRuns:lanes': () => BUSY_LANES,
    'machineryHealth:week': () => BUSY_WEEK,
    'machineryHealth:meters': () => BUSY_METERS,
    'machineryWeather:meterToday': (args) => ({
      utcDayMs: args.now as number,
      calls: 900,
      weighted,
    }),
    'machineryWeather:meterHistory': () => OPEN_METEO_HISTORY,
  };
});
afterEach(() => vi.useRealTimers());

describe('the reads', () => {
  it('asks week, meters and both Open-Meteo reads by the UTC day, and never a summary of its own', () => {
    mount();
    const day = utcDayStart(HEALTH_NOW);
    expect(last('machineryHealth:week')).toEqual({ day });
    expect(last('machineryHealth:meters')).toEqual({ day });
    expect(last('machineryWeather:meterToday')).toEqual({ now: day });
    expect(last('machineryWeather:meterHistory')).toEqual({ now: day });
    expect(asked('machineryHealth:summary')).toEqual([]);
    expect(slot('health-quota-open-meteo')).toHaveTextContent('1,940');
    expect(slot('health-quota-ors')).toHaveTextContent('14');
    // The page asks nothing of its own for the passes a campaign owes: they ride the console's one read.
    expect(slot('health-kicker')).toHaveTextContent('62 crons on Convex · 5 by hand · live');
  });

  it('a viewer without machinery.read is asked nothing, and sees no page', () => {
    h.can = () => false;
    mount();
    for (const name of PAGE_READS) expect(asked(name)).toEqual([]);
    expect(asked('machineryRuns:lanes')).toEqual([]);
    expect(slot('health-loading')).toBeInTheDocument();
  });

  it('before the console’s summary lands, the page waits (its own reads already asked)', () => {
    mount('none');
    expect(slot('health-loading')).toBeInTheDocument();
    expect(asked('machineryHealth:week').length).toBeGreaterThan(0);
  });

  it('a console summary that failed with nothing held draws the page empty, never a shimmer', () => {
    mount('failed');
    expect(slot('health-failed')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="health-loading"]')).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('a failed read is a toast with Try again; the bars’ place stays empty, the rest drawn', () => {
    h.answers['machineryHealth:week'] = () => failedRead();
    h.answers['machineryHealth:meters'] = () => failedRead();
    h.answers['machineryWeather:meterToday'] = () => failedRead();
    h.answers['machineryWeather:meterHistory'] = () => failedRead();
    mount();
    const titles = toasts.mock.calls.map((c) => (c[0] as { title: string }).title);
    expect(titles).toEqual(
      expect.arrayContaining([
        H.WEEK_FAILED,
        H.METERS_FAILED,
        H.OPEN_METEO_FAILED,
        H.OPEN_METEO_HISTORY_FAILED,
      ]),
    );
    expect(slot('health-bars-failed')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="health-bars-loading"]')).toBeNull();
    // No number drawn as current for a read that failed — a dash, never a zero.
    expect(slot('health-quota-ors')).toHaveTextContent('—');
    expect(slot('health-quota-open-meteo')).toHaveTextContent('—');
    // The summary's sections are still drawn.
    expect(slots('health-look-row')).toHaveLength(7);
    expect(slots('health-cell')).toHaveLength(13);
  });

  it('the cost: over an open hour of churn the page holds one subscription per day-keyed read, and today’s meter and the quotas run at most once in ten minutes', () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    });
    vi.setSystemTime(HEALTH_NOW);
    // The meter's row moves on every request (an append running all hour).
    h.answers['machineryWeather:meterToday'] = (args) => ({
      utcDayMs: args.now as number,
      calls: 900,
      weighted: 1_940 + Math.floor((Date.now() - HEALTH_NOW) / 10_000),
    });
    // So do ORS's today row and the season's cut minutes (every drive time, every settled cut).
    h.answers['machineryHealth:meters'] = () => ({
      ...BUSY_METERS,
      ors: {
        ...BUSY_METERS.ors,
        today: BUSY_METERS.ors.today + Math.floor((Date.now() - HEALTH_NOW) / 10_000),
      },
    });
    mount();
    // A step a minute (the meter moves every ten seconds, so each step brings a new answer): the
    // pace is ten minutes, so a minute's step loses nothing, and the hour stays cheap on a busy runner.
    for (let s = 0; s < 3_600; s += 60) {
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
    }
    const distinct = (name: string) => new Set(asked(name).map((a) => JSON.stringify(a.args))).size;
    for (const name of [
      'machineryHealth:week',
      'machineryHealth:meters',
      'machineryWeather:meterHistory',
    ]) {
      expect(distinct(name)).toBe(1);
    }
    // Subscriptions to a paced read: each rise from let-go to asked is one execution.
    const risesOf = (key: string) => {
      let rises = 0;
      let was = false;
      for (const r of h.renders) {
        if (!r.has(`${key}:on`) && !r.has(`${key}:off`)) continue;
        const is = r.has(`${key}:on`);
        if (is && !was) rises++;
        was = is;
      }
      return rises;
    };
    // The first ask, then at most one each ten minutes the row moved: 7 an hour (60 at a minute's pace,
    // and one per request or cut unpaced).
    for (const key of ['today', 'meters']) {
      expect(risesOf(key)).toBeGreaterThan(1);
      expect(risesOf(key)).toBeLessThanOrEqual(7);
    }
    // And never a summary read of the page's own.
    expect(asked('machineryHealth:summary')).toEqual([]);
    // The ledger: no read of the page's own — only the frame's one totals read, paced (≤ 7 an hour).
    expect(new Set(h.asked.filter((a) => a.name.startsWith('ledger:')).map((a) => a.name))).toEqual(
      new Set(['ledger:totals']),
    );
    expect(risesOf('totals')).toBeGreaterThanOrEqual(1);
    expect(risesOf('totals')).toBeLessThanOrEqual(7);
  });
});

describe('Quotas & spend (the frame’s ledger totals)', () => {
  const fly = FILLED_LEDGER.totals.thisMonth.find((c) => c.column === 'fly');

  it('an editor: the spend title, Cost ledger →, typed limits, and Fly’s dollars this month', () => {
    mount();
    const quotas = slot('health-quotas');
    expect(quotas).toHaveTextContent('Quotas & spend');
    expect(slot('health-cost-ledger')).toHaveAttribute('href', '/admin/machinery/ledger');
    expect(slot('health-quota-open-meteo')).toHaveTextContent('Of 10,000 free a day');
    expect(slot('health-quota-ors')).toHaveTextContent('Of 2,000 free a day');
    expect(slot('health-quota-fly')).toHaveTextContent(centsWords(fly?.countedCents ?? -1));
    expect(slot('health-quota-fly')).toHaveTextContent('Fly · October');
    expect(slot('health-quotas-fresh')).toHaveTextContent('last changed');
  });

  it('an admin without ledger editing: the dollars, and no Enter one', () => {
    h.answers['ledger:totals'] = () => EMPTY_LEDGER.totals;
    h.can = (c) => c !== 'machinery.ledger';
    mount();
    expect(slot('health-quotas')).toHaveTextContent('Quotas & spend');
    expect(slot('health-quota-ors')).toHaveTextContent('No free limit entered');
    expect(document.querySelector('[data-slot="meter-enter-limit"]')).toBeNull();
  });

  it('a moderator (no machinery.read): the ledger is never asked, nothing toasted, no dollar', () => {
    h.can = (c) => c !== 'machinery.read';
    mount();
    expect(asked('ledger:totals')).toEqual([]);
    expect(toasts).not.toHaveBeenCalled();
    expect(document.body).not.toHaveTextContent('$');
  });

  it('the empty ledger: no limit typed (said, with Enter one for an editor), no $0 anywhere', () => {
    h.answers['ledger:totals'] = () => EMPTY_LEDGER.totals;
    mount();
    const quotas = slot('health-quotas');
    expect(quotas).not.toHaveTextContent('$');
    expect(slot('health-quota-open-meteo')).toHaveTextContent('No free limit entered · Enter one');
    expect(slot('health-quota-ors')).toHaveTextContent('No free limit entered');
    expect(document.querySelector('[data-slot="health-meter"]')).toBeNull();
    expect(document.querySelector('[data-slot="health-quotas-fresh"]')).toBeNull();
    expect(slot('health-quota-fly')).toHaveTextContent('38');
  });

  it('a failed totals read: the quantities alone, nothing said of a limit or a dollar', () => {
    h.answers['ledger:totals'] = () => failedRead();
    mount();
    expect(slot('health-quotas')).not.toHaveTextContent('$');
    expect(slot('health-quota-open-meteo')).toHaveTextContent('1,940');
    expect(document.querySelector('[data-slot="meter-of"]')).toBeNull();
  });
});

describe('Run now (machinery.crons)', () => {
  it('a parked row carries Run now on its retry, and a press sends it', () => {
    mount();
    const row = must(
      slots('health-look-row').find((r) => r.dataset.key === 'flush notification queue'),
      'flush row',
    );
    const button = within(row).getByRole('button', { name: 'Run now' });
    fireEvent.click(button);
    expect(writes.runNow).toHaveBeenCalledWith('retry parked notifications');
  });

  it('a moderator without machinery.crons sees the page, and no Run now anywhere', () => {
    h.can = (c) => c !== 'machinery.crons';
    h.search = { job: 'retry parked notifications' };
    mount();
    expect(slots('health-look-row')).toHaveLength(7);
    expect(document.querySelector('[data-slot="health-run-now"]')).toBeNull();
    expect(slot('stub-drawer')).toBeInTheDocument();
    expect(slot('stub-foot')).toBeEmptyDOMElement();
  });
});

describe('the runs drawer', () => {
  it('opens on ?job= with its family’s crons as tabs, Run now in its foot for the six', () => {
    h.search = { job: 'retry parked notifications' };
    mount();
    const drawer = slot('stub-drawer');
    expect(drawer.dataset.pipeline).toBe('Notifications');
    expect(drawer.dataset.tabs).toBe(
      'flush notification queue|retry parked notifications|prompt unreported skates|invite watch skates',
    );
    fireEvent.click(within(slot('stub-foot')).getByRole('button', { name: 'Run now' }));
    expect(writes.runNow).toHaveBeenCalledWith('retry parked notifications');
  });

  it('drawn refused when nothing is parked for it (the summary knows), and never sent', () => {
    h.search = { job: 'retry parked notifications' };
    mount(OK_SUMMARY);
    const button = within(slot('stub-foot')).getByRole('button', { name: 'Run now' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
    expect(writes.runNow).not.toHaveBeenCalled();
  });

  it('a cron that isn’t one of the six has no foot', () => {
    h.search = { job: 'sweep orphan photos' };
    mount();
    expect(slot('stub-drawer').dataset.pipeline).toBe('Retention');
    expect(slot('stub-foot')).toBeEmptyDOMElement();
  });

  it('a tab moves the URL in place, and closing clears it', () => {
    h.search = { job: 'retry parked notifications' };
    mount();
    fireEvent.click(within(slot('stub-drawer')).getByRole('button', { name: 'tab' }));
    expect(h.navigated.at(-1)).toMatchObject({
      search: { job: 'prompt unreported skates' },
      replace: true,
    });
    fireEvent.click(within(slot('stub-drawer')).getByRole('button', { name: 'close' }));
    expect(h.navigated.at(-1)?.search).toEqual({});
  });

  it('no job, no drawer', () => {
    mount();
    expect(document.querySelector('[data-slot="stub-drawer"]')).toBeNull();
  });
});

describe('where rows go', () => {
  it('a built family’s rows link its page; any other row opens its runs here', () => {
    mount();
    const links = slots('health-go').map((a) => a.getAttribute('href'));
    expect(links).toContain('/admin/machinery/weather');
    // Notifications has its page now (B01-8g-2): its rows open it, never Health's drawer.
    expect(links).toContain('/admin/machinery/notifications');
    expect(links).not.toContain('/admin/machinery/health');
    expect(links).toContain('/admin/machinery/enrichment');
    expect(slots('health-family-link').map((a) => a.textContent)).toEqual([
      'Weather→',
      'Imagery→',
      'Notifications→',
      'Rollovers→',
      'Analytics→',
      'Retention→',
      // The four last families' pages (B01-8i).
      'Privacy→',
      'Lists→',
      'People→',
      'Geometry→',
      'Lake cams→',
    ]);
  });
});
