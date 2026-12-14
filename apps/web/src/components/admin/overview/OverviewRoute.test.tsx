import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Overview as the app mounts it at `/admin`: the reads that exist, and every block no read
 * serves drawn as *Not recorded yet* — never a fixture, never a zero standing in for one.
 */

const mocks = vi.hoisted(() => ({
  results: new Map<string, unknown>(),
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  status: 'online' as 'online' | 'connecting' | 'offline',
  support: true,
  /** The viewer holds `machinery.read` (an admin); off, a moderator. */
  machinery: true,
  /**
   * A real role: when set, the viewer holds exactly what core's capability map gives it, and the
   * two switches above are ignored — what a moderator may read is core's word, not this file's.
   */
  role: null as 'admin' | 'moderator' | 'member' | null,
  /** Every query asked, by name, with its args (`'skip'` when not asked). */
  asked: [] as { name: string; args: unknown }[],
  /** Each distinct query set that subscribed to `ledger.totals` (one per subscription). */
  ledgerSets: new Set<object>(),
}));

vi.mock('convex/react', async () => {
  const { getFunctionName } = await import('convex/server');
  return {
    useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
      mocks.asked.push({ name: getFunctionName(ref), args });
      return args === 'skip' ? undefined : mocks.results.get(getFunctionName(ref));
    },
    useQueries: (
      queries: Record<string, { query: Parameters<typeof getFunctionName>[0]; args: unknown }>,
    ) => {
      if (Object.values(queries).some((q) => getFunctionName(q.query) === 'ledger:totals')) {
        mocks.ledgerSets.add(queries);
      }
      return Object.fromEntries(
        Object.entries(queries).map(([name, q]) => {
          mocks.asked.push({ name: getFunctionName(q.query), args: q.args });
          return [name, mocks.results.get(getFunctionName(q.query))];
        }),
      );
    },
  };
});
vi.mock('@tanstack/react-router', () => ({
  useSearch: () => mocks.search,
  useNavigate: () => mocks.navigate,
  Link: ({
    to,
    search,
    children,
    ...props
  }: {
    to: string;
    search?: Record<string, string>;
    children?: ReactNode;
  }) => (
    <a href={search === undefined ? to : `${to}?${new URLSearchParams(search)}`} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/useRole', async () => {
  const { can } = await import('@skating/core');
  return {
    useRole: () => ({
      can: (c: Parameters<typeof can>[1]) =>
        mocks.role !== null
          ? can(mocks.role, c)
          : c === 'inbox.support.read'
            ? mocks.support
            : c.startsWith('machinery.')
              ? mocks.machinery
              : true,
    }),
  };
});
vi.mock('@/lib/useConnection', () => ({
  useConnection: () => ({
    status: mocks.status,
    firstLoad: false,
    lastConnectedAt: 1_000,
    lastTriedAt: null,
  }),
}));

import { api } from '@skating/convex/api';
import { seasonRecordWindow } from '@skating/core';
import { getFunctionName } from 'convex/server';

import { centsWords } from '../machinery/frame/ledgerFrame';
import { HealthSummaryContext, useHealthSummaryRead } from '../machinery/healthSummary';
import { EMPTY_LEDGER, FILLED_LEDGER } from '../machinery/ledger/ledgerFixtures';
import { OverviewRoute } from './OverviewRoute';
import { liveStateOf } from './overviewStatus';

const count = (n: number) => ({ count: n, capped: false });

/** The console's one summary read, as `ConsoleLayout` mounts it above every page. */
function ConsoleRead({ children }: { children: ReactNode }) {
  const read = useHealthSummaryRead(true);
  return <HealthSummaryContext.Provider value={read}>{children}</HealthSummaryContext.Provider>;
}
/** The Overview under the console's read, as the app mounts it. */
const renderRoute = () =>
  render(
    <ConsoleRead>
      <OverviewRoute />
    </ConsoleRead>,
  );

beforeAll(() => {
  // jsdom has no Web Animations or font loading; the kit's skeletons and list-end tabs ask for them.
  for (const [name, value] of [
    ['animate', () => ({ cancel: () => {}, finished: Promise.resolve() })],
    ['getAnimations', () => []],
  ] as const) {
    if (!(name in Element.prototype)) {
      Object.defineProperty(Element.prototype, name, { configurable: true, value });
    }
  }
  if (!('fonts' in document)) {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve() },
    });
  }
});

beforeEach(() => {
  mocks.search = {};
  mocks.navigate.mockReset();
  mocks.status = 'online';
  mocks.support = true;
  mocks.machinery = true;
  mocks.role = null;
  mocks.asked = [];
  mocks.ledgerSets = new Set();
  mocks.results.clear();
  // The ledger as the founder first opens it: nothing entered.
  mocks.results.set(getFunctionName(api.ledger.totals), EMPTY_LEDGER.totals);
  mocks.results.set(getFunctionName(api.console.overview), {
    inbox: {
      safety: count(1),
      accessReports: count(0),
      requests: count(2),
      placesAsked: count(0),
      drawnBodies: count(0),
      contentFlags: count(3),
      support: count(1),
      oldestOpenAt: null,
      medianOpenedAt: null,
      pending: false,
    },
    people: {
      moderators: count(2),
      admins: count(1),
      newThisWeek: count(4),
      suspended: count(0),
      nextSuspensionEnds: null,
      banned: count(0),
      flaggedPeople: count(1),
      appealsOpen: count(0),
      leaving: count(0),
      totalUsers: null,
      pending: [],
    },
  });
  mocks.results.set(getFunctionName(api.waterBodies.reviewQueueCounts), {
    'duplicate-candidate': { count: 5, capped: false, advisory: false },
  });
  mocks.results.set(getFunctionName(api.corpusTasks.lanes), {
    lanes: {
      duplicates: { open: 3, facets: {} },
      nameConflicts: { open: 12, facets: {} },
      classConflicts: { open: 4, facets: {} },
      orphanBays: { open: 2, facets: {} },
      chordRefits: { open: 0, facets: {} },
      placeNames: { open: 0, facets: {} },
      recurrence: { open: 0, facets: {} },
      promotion: { open: 0, facets: {} },
      knownFeatures: { open: 0, facets: {} },
    },
    pending: false,
  });
  mocks.results.set(getFunctionName(api.console.corpusCounts), {
    duplicates: count(3),
    chordRefits: count(0),
    placeNames: count(0),
    preIcePass: null,
    enrichment: null,
    campaignAt: null,
  });
  mocks.results.set(getFunctionName(api.moderation.listActions), [
    {
      id: 'a1',
      action: 'hide',
      targetType: 'comment',
      targetId: 'c1',
      reason: 'spam',
      createdAt: 1_000,
      actor: { userId: 'u', username: 'sarah', displayName: 'Sarah Berman' },
      undo: { kind: 'none' },
    },
    {
      id: 'a2',
      action: 'set_standing',
      targetType: 'waterbody',
      targetId: 'w1',
      reason: 'dormant',
      createdAt: 900,
      actor: { userId: 'u', username: 'sarah', displayName: 'Sarah Berman' },
      undo: { kind: 'none' },
    },
  ]);
});

const statTile = (label: string) => {
  const el = screen.getByText(label, { selector: '[data-slot="stat-label"]' }).parentElement;
  if (el === null) throw new Error(`No tile labeled ${label}`);
  return el;
};

describe('the Overview at /admin', () => {
  it('opens Home, from the reads that exist', () => {
    renderRoute();
    expect(screen.getByRole('tab', { name: 'Home', selected: true })).toBeInTheDocument();
    const safety = screen.getByText('Safety').closest('[data-slot="count-row"]') as HTMLElement;
    expect(within(safety).getByText('1')).toBeInTheDocument();
    // The heads row counts the Inbox the read returned (1 + 2 + 3 + 1).
    expect(screen.getByText('7 in the inbox')).toBeInTheDocument();
    const feed = within(screen.getByRole('region', { name: 'Audit feed' }));
    expect(feed.getByText('Comment')).toBeInTheDocument();
    expect(feed.getByText('Body')).toBeInTheDocument();
  });

  it('draws whatever the server records as null as not recorded — no fixture, no zero', () => {
    // A summary that answers no cron (nothing recorded to read yet).
    mocks.results.set(getFunctionName(api.machineryHealth.summary), {
      answeredAt: 0,
      crons: [],
      running: [],
      counts: { needsHand: 0, retrying: 0 },
    });
    mocks.results.set(getFunctionName(api.seasonWatch.homeSummary), {
      season: 2026,
      countsFrom: '2026-10-01',
      watch: null,
      winter: {
        state: 'not-yet',
        nights: null,
        window: null,
        needs: null,
        through: null,
        freezeC: 0,
      },
      imagery: { state: 'not-started', granules: 0, lastLandedAt: null, lastFrameAt: null },
      firstSkate: null,
    });
    renderRoute();
    for (const label of ['First skated', 'Cost · this season']) {
      expect(statTile(label)).toHaveTextContent('—Not recorded yet');
    }
    // A waiting watch, imagery not started and a winter nothing has counted are facts, not absences.
    expect(statTile('Ice watch')).toHaveTextContent('Waiting');
    expect(statTile('Imagery')).toHaveTextContent('Not started');
    expect(statTile('Winter, region-wide')).not.toHaveTextContent(/\d+ of the last/);
    const machinery = screen.getByRole('region', { name: 'Machinery' });
    expect(within(machinery).getByText('Not recorded yet')).toBeInTheDocument();
    expect(screen.getByText('Spend by month lands here')).toBeInTheDocument();
    // Nothing links to a page that doesn't exist yet.
    expect(screen.queryByRole('link', { name: /Ledger/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Health/ })).toBeNull();
    // Nothing from the stories' fixtures.
    for (const fixture of ['Mascoma Lake', '$75.80', 'Rob Tremblay', 'Campaign']) {
      expect(screen.queryByText(fixture, { exact: false })).toBeNull();
    }
    // The Corpus rows the server records as null are left out, not zeroed; a measured zero shows.
    expect(screen.queryByText('Pre-Season Pass')).toBeNull();
    expect(screen.queryByText('Awaiting enrichment')).toBeNull();
    expect(screen.getByText('Chord re-fits')).toBeInTheDocument();
  });

  it('sends each link to the mode that does the work, or the old page until it lands', () => {
    renderRoute();
    const row = (label: string) =>
      (screen.getByText(label).closest('[data-slot="count-row"]') as HTMLElement).querySelector(
        'a',
      );
    // Flags (B01-5e) and requests (B01-5c) are decided in the Inbox now.
    expect(row('Safety')).toHaveAttribute('href', '/admin/inbox?lane=safety');
    expect(row('Requests')).toHaveAttribute('href', '/admin/inbox?lane=requests');
    // A built task lane opens in the Corpus mode; the dissent bodies have no row (B01-7b).
    expect(row('Duplicates')).toHaveAttribute('href', '/admin/corpus?lane=duplicates');
    expect(row('Name conflicts')).toHaveAttribute('href', '/admin/corpus?lane=name-conflicts');
    expect(row('Class conflicts')).toHaveAttribute('href', '/admin/corpus?lane=class-conflicts');
    expect(screen.queryByText('Contested as water')).toBeNull();
    expect(document.querySelector('a[href="/admin/water/review"]')).toBeNull();
    // People has landed: its lists open as its lanes.
    expect(row('Banned')).toHaveAttribute('href', '/admin/people?lane=banned');
    expect(row('New this week')).toHaveAttribute('href', '/admin/people?lane=newest');
  });

  it('opens a feed row on its old page', async () => {
    renderRoute();
    await userEvent.click(screen.getByText('Body'));
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/admin/body/w1' });
    await userEvent.click(screen.getByText('Comment'));
    // A decision on a comment: the Inbox's Decided lane (B01-5e).
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/admin/inbox',
      search: { lane: 'decided' },
    });
  });

  it('opens Metrics from the URL, every figure unread', () => {
    mocks.search = { tab: 'metrics' };
    renderRoute();
    expect(screen.getByRole('tab', { name: 'Metrics', selected: true })).toBeInTheDocument();
    for (const label of ['Open flags', 'Oldest open flag', 'Flags resolved', 'Open tickets']) {
      expect(statTile(label)).toHaveTextContent('—Not recorded yet');
    }
    expect(screen.queryByText('Nothing open')).toBeNull();
    expect(screen.queryByText('None resolved this season')).toBeNull();
  });

  it('draws Metrics from its reads, only on the days the page draws', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const now = Date.UTC(2026, 10, 13, 15);
      vi.setSystemTime(now);
      const { days, opensOn } = seasonRecordWindow(2026, now);
      const keepingUp = (on: string[]) => ({
        season: 2026,
        opensOn,
        days: on,
        keepingUp: {
          openFlags: { total: 3, safety: 1 },
          oldestOpenFlag: null,
          resolvedWeek: null,
          resolveSeason: null,
          queueByDay: on.map(() => null),
          support: null,
        },
      });
      mocks.search = { tab: 'metrics' };
      mocks.results.set(getFunctionName(api.metrics.keepingUp), keepingUp(days));
      const { unmount } = renderRoute();
      expect(statTile('Open flags')).toHaveTextContent('3');
      unmount();
      // A read from either side of midnight waits until it matches the page's days.
      mocks.results.set(getFunctionName(api.metrics.keepingUp), keepingUp(days.slice(1)));
      renderRoute();
      expect(statTile('Open flags')).toHaveTextContent('—Not recorded yet');
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves the support half of Metrics out for a viewer who may not read it', () => {
    mocks.search = { tab: 'metrics' };
    mocks.support = false;
    renderRoute();
    expect(screen.queryByText('Open tickets')).toBeNull();
  });

  it('a moderator reads the support half of Metrics; a role below it does not', () => {
    mocks.search = { tab: 'metrics' };
    mocks.role = 'moderator';
    const { unmount } = renderRoute();
    expect(statTile('Open tickets')).toBeInTheDocument();
    expect(screen.getByText('Open support tickets')).toBeInTheDocument();
    unmount();
    mocks.role = 'member';
    renderRoute();
    expect(screen.queryByText('Open tickets')).toBeNull();
    expect(screen.queryByText('Open support tickets')).toBeNull();
  });

  it('writes the tab into the URL, Home as no param', async () => {
    renderRoute();
    await userEvent.click(screen.getByRole('tab', { name: 'Metrics' }));
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/admin', search: { tab: 'metrics' } });
  });

  it.each([
    ['online', 'Live'],
    ['connecting', 'Checking'],
    ['offline', 'Not live'],
  ] as const)('wears the live mark %s as %s', (status, words) => {
    mocks.status = status;
    renderRoute();
    expect(screen.getByRole('button', { name: new RegExp(`^${words} —`) })).toBeInTheDocument();
  });
});

describe('the cost block (the Cost ledger’s totals)', () => {
  it('an empty ledger: Not recorded yet, no zero, no ledger link', () => {
    renderRoute();
    expect(screen.getByText('Spend by month lands here')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('$0.00');
    expect(screen.queryByRole('link', { name: /Ledger/ })).toBeNull();
  });

  it('a filled ledger: the season’s dollars, the groups, Last changed, and the link opens the ledger', () => {
    mocks.results.set(getFunctionName(api.ledger.totals), FILLED_LEDGER.totals);
    renderRoute();
    const counted = FILLED_LEDGER.totals.totals?.countedCents ?? -1;
    expect(document.body).toHaveTextContent(centsWords(counted));
    expect(document.querySelector('[data-slot="cost-fresh"]')).toHaveTextContent('Last changed');
    expect(screen.getByRole('link', { name: /Ledger/ })).toHaveAttribute(
      'href',
      '/admin/machinery/ledger',
    );
    expect(statTile('Cost · this season')).toHaveTextContent(centsWords(counted));
  });

  it('a moderator: the ledger is never asked, no toast, no dollar, the block withheld', () => {
    mocks.role = 'moderator';
    mocks.results.set(getFunctionName(api.ledger.totals), FILLED_LEDGER.totals);
    renderRoute();
    const ledger = mocks.asked.filter((a) => a.name.startsWith('ledger:'));
    expect(ledger.every((a) => a.args === 'skip')).toBe(true);
    expect(document.body).not.toHaveTextContent('$');
    expect(document.querySelector('[data-slot="cost-section"]')).toBeNull();
    expect(document.querySelector('[data-slot="cost-withheld"]')).not.toBeNull();
    expect(document.querySelector('[data-slot="cost-tile-withheld"]')).not.toBeNull();
    expect(screen.queryByRole('link', { name: /Ledger/ })).toBeNull();
  });

  it('asks one ledger read — totals, no clock in its args — and no second summary', () => {
    renderRoute();
    const names = new Set(
      mocks.asked.filter((a) => a.name.startsWith('ledger:')).map((a) => a.name),
    );
    expect([...names]).toEqual(['ledger:totals']);
    for (const a of mocks.asked.filter((x) => x.name === 'ledger:totals')) {
      expect(a.args).toEqual({});
    }
  });
});

describe('the cost block’s cost', () => {
  it('over an open hour of rollup patches, the Overview holds at most seven totals subscriptions', () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    });
    try {
      const start = Date.UTC(2026, 9, 14, 14);
      vi.setSystemTime(start);
      // A month row patched every five minutes — far worse than the rollup's six hours.
      const answer = () => ({
        ...FILLED_LEDGER.totals,
        computedAt: Math.floor((Date.now() - start) / 300_000),
      });
      mocks.results.set(getFunctionName(api.ledger.totals), answer());
      const view = renderRoute();
      for (let m = 0; m < 60; m++) {
        mocks.results.set(getFunctionName(api.ledger.totals), answer());
        act(() => {
          vi.advanceTimersByTime(60_000);
        });
        view.rerender(
          <ConsoleRead>
            <OverviewRoute />
          </ConsoleRead>,
        );
      }
      // The first ask, then at most one each ten minutes the answer moved.
      expect(mocks.ledgerSets.size).toBeGreaterThan(1);
      expect(mocks.ledgerSets.size).toBeLessThanOrEqual(7);
      const names = new Set(mocks.asked.map((a) => a.name).filter((n) => n.startsWith('ledger:')));
      expect([...names]).toEqual(['ledger:totals']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('liveStateOf', () => {
  it('reads the connection in the live mark’s states', () => {
    expect(liveStateOf('online')).toBe('live');
    expect(liveStateOf('connecting')).toBe('checking');
    expect(liveStateOf('offline')).toBe('off');
  });
});
