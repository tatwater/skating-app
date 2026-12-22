import { render, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { StatusBar } from '@/components/kit/status-bar';

import { PASS_STATES } from '../corpus/pass/passFixtures';

const convex = vi.hoisted(() => ({
  results: new Map<string, unknown>(),
  calls: [] as unknown[],
  asked: [] as string[],
}));
const toasts = vi.hoisted(() => vi.fn());
vi.mock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));
vi.mock('convex/react', async () => {
  const { getFunctionName } = await import('convex/server');
  return {
    // A skipped read is never sent and never answers, as Convex's own `useQuery` does.
    useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
      if (args === 'skip') return undefined;
      convex.calls.push(args);
      convex.asked.push(getFunctionName(ref));
      return convex.results.get(getFunctionName(ref));
    },
    // The console's read layer (the sentinels' lows): each read asked as `useQuery` is.
    useQueries: (
      queries: Record<string, { query: Parameters<typeof getFunctionName>[0]; args: unknown }>,
    ) =>
      Object.fromEntries(
        Object.entries(queries).map(([name, q]) => {
          convex.calls.push(q.args);
          convex.asked.push(getFunctionName(q.query));
          return [name, convex.results.get(getFunctionName(q.query))];
        }),
      ),
  };
});

import { api } from '@skating/convex/api';
import { type Capability, can, metricDay, metricDayStart } from '@skating/core';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';

import { HealthSummaryFixture } from '../machinery/healthSummary';
import type { HealthSummaryView } from '../machinery/machineryTypes';

import { LiveMark } from './LiveMark';
import { OverviewHome } from './OverviewHome';
import { OverviewPage } from './OverviewPage';
import {
  HEALTH_SUMMARY,
  HOME,
  HOME_COST,
  HOME_MODERATOR,
  HOME_WITHOUT_SUPPORT,
  LAST_CHECKED_QUIET,
  NOW,
} from './overviewFixtures';
import { overviewHref } from './overviewLinks';
import { OverviewLamp, overviewStatus } from './overviewStatus';
import { FEED_LIMIT, useOverviewHome } from './useOverviewHome';

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('The render is missing what this test reads.');
  return value;
}

const rowNamed = (label: string) =>
  screen
    .getAllByText(label)
    .map((el) => el.closest('[data-slot="count-row"]'))
    .find((r): r is HTMLElement => r !== null);

// jsdom has no Web Animations; the kit skeleton's shimmer and Base UI's scroll area ask for it.
beforeAll(() => {
  if (!('animate' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: () => ({ cancel: () => {}, finished: Promise.resolve() }),
    });
  }
  if (!('getAnimations' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      value: () => [],
    });
  }
});

describe('OverviewHome', () => {
  it('draws every block from its view model, links and all', () => {
    render(<OverviewHome data={HOME} now={NOW} />);
    const safety = rowNamed('Safety');
    expect(within(must(safety)).getByText('1')).toHaveAttribute('data-tone', 'bad');
    expect(safety?.querySelector('a')).toHaveAttribute('href', '/admin/inbox?lane=safety');
    expect(within(must(rowNamed('Banned'))).getByText('0')).toHaveAttribute('data-tone', 'dim');
    expect(within(must(rowNamed('Chord re-fits'))).getByText('2')).toHaveAttribute(
      'data-tone',
      'warn',
    );
    const pass = must(rowNamed('Pre-Season Pass'));
    expect(within(pass).getByText('3 of 10 decided')).toHaveAttribute('data-tone', 'warn');
    expect(pass.querySelector('a')).toHaveAttribute('href', '/admin/corpus?lane=recurrence');
    expect(within(must(rowNamed('Suspended'))).getByText('until 19 Jan')).toBeInTheDocument();
    expect(screen.getByText('Oldest open 4 d · median age 1.5 d')).toBeInTheDocument();
    // Machinery: the five worst of every cron, the rest counted, and the two counts at the rule's end.
    expect(screen.getByText('And 54 more')).toBeInTheDocument();
    expect(screen.getByText('3 need a hand')).toHaveClass('text-bad');
    expect(screen.getByText('3 retrying')).toHaveClass('text-warn');
    expect(screen.getByText('19 open')).toBeInTheDocument();
    expect(screen.getByText('38 users')).toBeInTheDocument();
    expect(screen.getByText('Campaign 12 Jan')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ledger/ })).toHaveAttribute(
      'href',
      '/admin/machinery/ledger',
    );
    // The feed: the machine named as such, clock words on the pinned clock.
    const feed = within(screen.getByRole('region', { name: 'Audit feed' }));
    expect(feed.getByText('11:41')).toBeInTheDocument();
    expect(feed.getByText('Fri 22:14')).toBeInTheDocument();
    expect(feed.getAllByText('system').length).toBeGreaterThan(0);
  });

  it('a moderator reads support: the Support lane’s count and the appeals open', () => {
    render(<OverviewHome data={HOME_MODERATOR} now={NOW} />);
    const labels = [...document.querySelectorAll('[data-slot="count-label"]')].map(
      (l) => l.textContent,
    );
    expect(labels).toContain('Support');
    expect(labels).toContain('Appeals open');
  });

  it('leaves out what a viewer without support’s read cannot open, with no mark where it was', () => {
    render(<OverviewHome data={HOME_WITHOUT_SUPPORT} now={NOW} />);
    expect(screen.queryByText('Support')).toBeNull();
    expect(screen.queryByText('Appeals open')).toBeNull();
    expect(screen.getByText('17 open')).toBeInTheDocument();
  });

  it('the cost block: the season’s dollars from the ledger, its groups, the ledger link', () => {
    render(<OverviewHome data={HOME} now={NOW} />);
    const cost = must(document.querySelector<HTMLElement>('[data-slot="cost-section"]'));
    expect(cost).toHaveTextContent(must(must(HOME_COST).services[0]?.amount));
    expect(within(cost).getByRole('link', { name: /Ledger/ })).toBeInTheDocument();
    expect(
      [...cost.querySelectorAll<HTMLElement>('[data-slot="cost-service"]')].map(
        (e) => e.dataset.id,
      ),
    ).toContain('tooling');
  });

  it('the cost block withheld from a moderator: no dollar, no link, its columns kept', () => {
    render(<OverviewHome data={HOME_MODERATOR} now={NOW} />);
    expect(document.querySelector('[data-slot="cost-section"]')).toBeNull();
    expect(document.querySelector('[data-slot="monthly-spend"]')).toBeNull();
    expect(document.querySelector('[data-slot="cost-withheld"]')).not.toBeNull();
    expect(document.querySelector('[data-slot="cost-tile-withheld"]')).not.toBeNull();
    expect(document.body).not.toHaveTextContent('$');
    expect(screen.queryByRole('link', { name: /Ledger/ })).toBeNull();
  });

  it('the cost block’s failed read: the place empty — no zero, no Not recorded yet, no link', () => {
    render(<OverviewHome data={{ ...HOME, cost: 'failed' }} now={NOW} />);
    const cost = must(document.querySelector<HTMLElement>('[data-slot="cost-section"]'));
    expect(cost).toHaveAttribute('data-state', 'failed');
    expect(cost).not.toHaveTextContent('$');
    expect(cost).not.toHaveTextContent('Not recorded yet');
    expect(within(cost).queryByRole('link', { name: /Ledger/ })).toBeNull();
  });

  it('the cost block while it loads holds its place', () => {
    render(<OverviewHome data={{ ...HOME, cost: undefined }} now={NOW} />);
    expect(screen.getByRole('region', { name: 'By month (UTC)' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('draws no Inbox figure while the items’ backfill is still being prepared', () => {
    render(
      <OverviewHome data={{ ...HOME, inbox: { ...must(HOME.inbox), pending: true } }} now={NOW} />,
    );
    const card = must(
      screen.getByText('Still being prepared').closest<HTMLElement>('[data-slot="count-card"]'),
    );
    // One row, linking to the Inbox, with no number in it: no lane, no open total, no ages.
    expect(within(card).queryByText('Safety')).toBeNull();
    expect(within(card).queryByText(/open/)).toBeNull();
    const rows = [...card.querySelectorAll('[data-slot="count-row"]')];
    expect(rows.map((r) => r.querySelector('[data-slot="count-value"]')?.textContent)).toEqual([
      '',
    ]);
    expect(within(card).getByRole('link')).toHaveAttribute('href', '/admin/inbox');
  });

  it('draws no People figure while its backfills are still being prepared', () => {
    const people = must(HOME.people);
    render(<OverviewHome data={{ ...HOME, people: { ...people, pending: ['rows'] } }} now={NOW} />);
    const card = must(
      screen.getByText('Still being prepared').closest<HTMLElement>('[data-slot="count-card"]'),
    );
    // One row, linking to People, with no number in it; the account total (a rollup no backfill
    // touches) still stands at the rule's end.
    expect(within(card).queryByText('Staff')).toBeNull();
    expect(within(card).queryByText('Suspended')).toBeNull();
    const rows = [...card.querySelectorAll('[data-slot="count-row"]')];
    expect(rows.map((r) => r.querySelector('[data-slot="count-value"]')?.textContent)).toEqual([
      '',
    ]);
    expect(within(card).getByText('38 users')).toBeInTheDocument();
  });

  it('holds back only the flagged figure while the flags’ subjects are still being prepared', () => {
    const people = must(HOME.people);
    render(
      <OverviewHome
        data={{ ...HOME, people: { ...people, pending: ['flagSubjects'] } }}
        now={NOW}
      />,
    );
    const flagged = must(
      screen.getByText('Flagged people').closest<HTMLElement>('[data-slot="count-row"]'),
    );
    expect(within(flagged).getByText('Still being prepared')).toBeInTheDocument();
    expect(flagged.querySelector('[data-slot="count-value"]')?.textContent).toBe('');
    // The rest of the card rests on the rows alone, which are ready: their figures stand.
    const card = must(flagged.closest<HTMLElement>('[data-slot="count-card"]'));
    expect(within(card).getByText('Staff')).toBeInTheDocument();
    expect(within(card).getByText('Suspended')).toBeInTheDocument();
  });

  it('says when the appeals count stopped at its bound, as every other count does', () => {
    const people = must(HOME.people);
    render(
      <OverviewHome
        data={{ ...HOME, people: { ...people, appealsOpen: { count: 200, capped: true } } }}
        now={NOW}
      />,
    );
    expect(within(must(rowNamed('Appeals open'))).getByText('200+')).toHaveAttribute(
      'data-tone',
      'default',
    );
  });

  it('holds every block’s place while nothing has landed', () => {
    render(<OverviewHome data={{}} now={NOW} />);
    const cards = document.querySelectorAll('[data-slot="count-card"]');
    expect(cards).toHaveLength(4);
    for (const card of cards) expect(card).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('region', { name: 'By month (UTC)' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('routes every link through the page’s router, and opens a feed row’s target', async () => {
    const onOpenTarget = vi.fn();
    render(
      <OverviewHome
        data={HOME}
        now={NOW}
        onOpenTarget={onOpenTarget}
        // A link template: its content arrives from whatever renders through it.
        // biome-ignore lint/a11y/useAnchorContent: the content is cloned in
        linkTo={(to) => <a href={`#${to.kind}`} data-router="" />}
      />,
    );
    expect(screen.getByRole('link', { name: /Health/ })).toHaveAttribute('href', '#machinery');
    expect(rowNamed('Duplicates')?.querySelector('a')).toHaveAttribute('data-router', '');
    await userEvent.click(screen.getByText('Mascoma Lake'));
    expect(onOpenTarget).toHaveBeenCalledWith({
      type: 'waterbody',
      id: 'waterbody-a2',
      label: 'Mascoma Lake',
    });
  });

  it('opens an import row’s run in Machinery, and draws a run reporting on time as running', () => {
    render(
      <OverviewHome
        data={{
          machinery: {
            jobs: [
              {
                id: 'import',
                name: 'Corpus · load',
                state: 'running',
                at: NOW - 60_000,
                runId: 'k1/7',
              },
              { id: 'imagery-poll', name: 'Imagery poll', state: 'ok', at: NOW - 60_000 },
            ],
            more: 0,
            moreAllOk: true,
            counts: { needsHand: 0, retrying: 0 },
          },
        }}
        now={NOW}
      />,
    );
    const imports = must(rowNamed('Corpus · load'));
    expect(imports).toHaveAttribute('data-state', 'running');
    expect(within(imports).getByText('running')).toBeInTheDocument();
    const link = imports.closest('a') ?? imports.querySelector('a');
    expect(link).toHaveAttribute('href', '/admin/machinery/corpus?run=k1%2F7');
    // A job with no run of its own opens nothing.
    const poll = must(rowNamed('Imagery poll'));
    expect(poll.closest('a') ?? poll.querySelector('a')).toBeNull();
    // The foot opens Health, never the old Imports page.
    expect(screen.getByRole('link', { name: /Health/ })).toHaveAttribute(
      'href',
      '/admin/machinery/health',
    );
  });

  it('opens each cron row where that cron is looked after: its own page, else Health’s drawer (Ma96)', () => {
    const row = (id: string, name: string) => ({
      id,
      job: id,
      name,
      state: 'failed' as const,
      at: NOW - 60_000,
    });
    render(
      <OverviewHome
        data={{
          machinery: {
            jobs: [
              row('append daily weather archive', 'Append the daily weather archive'),
              row('pump live satellite imagery', 'Pump live satellite imagery'),
              row('sweep photo files', 'Sweep photo files'),
              row('prune cron records', 'Prune cron records'),
            ],
            more: 0,
            moreAllOk: true,
            counts: { needsHand: 4, retrying: 0 },
          },
        }}
        now={NOW}
      />,
    );
    const hrefOf = (name: string) => {
      const r = must(rowNamed(name));
      return (r.closest('a') ?? r.querySelector('a'))?.getAttribute('href');
    };
    expect(hrefOf('Append the daily weather archive')).toBe(
      '/admin/machinery/weather?job=append+daily+weather+archive',
    );
    expect(hrefOf('Pump live satellite imagery')).toBe('/admin/machinery/imagery?runs=pump');
    // Retention is built: its cron opens its page with the cron selected.
    expect(hrefOf('Sweep photo files')).toBe('/admin/machinery/retention?job=sweep+photo+files');
    expect(hrefOf('Prune cron records')).toBe('/admin/machinery/health?job=prune+cron+records');
  });

  it('says when every job is listed, and a cron with no tick recorded says so, never “not run”', () => {
    render(
      <OverviewHome
        data={{
          machinery: {
            jobs: [
              { id: 'x', name: 'Pump live satellite imagery', state: 'notRecorded', at: null },
            ],
            more: 0,
            moreAllOk: true,
            counts: { needsHand: 0, retrying: 0 },
          },
        }}
        now={NOW}
      />,
    );
    expect(screen.getByText('Every job is listed')).toBeInTheDocument();
    expect(screen.getByText('not recorded yet')).toBeInTheDocument();
    expect(screen.queryByText('not run')).toBeNull();
    // Nothing needs a hand or retries: no counts at the rule's end.
    expect(document.querySelector('[data-slot="machinery-counts"]')).toBeNull();
  });

  it('draws each word in its tone: red needs a person, amber retries on its own', () => {
    render(<OverviewHome data={HOME} now={NOW} />);
    const card = within(screen.getByRole('region', { name: 'Machinery' }));
    const rows = card
      .getAllByRole('listitem')
      .filter((r) => r.dataset.slot === 'count-row')
      .map((r) => {
        const detail = must(r.querySelector<HTMLElement>('[data-slot="count-detail"]'));
        const ink = detail.classList.contains('text-bad')
          ? 'bad'
          : detail.classList.contains('text-warn')
            ? 'warn'
            : 'other';
        return [r.dataset.state, detail.textContent, ink];
      });
    expect(rows).toEqual([
      ['stalled', 'stalled', 'bad'],
      ['failed', 'failed', 'bad'],
      ['parked', 'parked', 'bad'],
      ['late', 'late', 'warn'],
      ['retrying', 'retrying', 'warn'],
    ]);
    expect(card.getByText('Refresh hazard weather')).toBeInTheDocument();
  });
});

describe('overviewHref', () => {
  it('sends each target to its mode', () => {
    expect(overviewHref({ kind: 'inbox' })).toBe('/admin/inbox');
    expect(overviewHref({ kind: 'corpus', task: 'duplicates' })).toBe(
      '/admin/corpus?lane=duplicates',
    );
    expect(overviewHref({ kind: 'corpus', task: 'nameConflicts' })).toBe(
      '/admin/corpus?lane=name-conflicts',
    );
    // A row that isn't a lane opens the mode.
    expect(overviewHref({ kind: 'corpus', task: 'enrichment' })).toBe(
      '/admin/corpus?curation=enrichment',
    );
    expect(overviewHref({ kind: 'corpus' })).toBe('/admin/corpus');
    expect(overviewHref({ kind: 'people' })).toBe('/admin/people');
    expect(overviewHref({ kind: 'people', list: 'banned' })).toBe('/admin/people?lane=banned');
    expect(overviewHref({ kind: 'people', list: 'new' })).toBe('/admin/people?lane=newest');
    expect(overviewHref({ kind: 'audit', type: 'waterbody', id: 'w 1' })).toBe('/admin/body/w%201');
    expect(overviewHref({ kind: 'audit', type: 'user', id: 'u' })).toBe('/admin/people/u');
    expect(overviewHref({ kind: 'audit', type: 'comment', id: 'c' })).toBe('/admin/reports?item=c');
    expect(overviewHref({ kind: 'audit', type: 'contentFlag', id: 'f' })).toBe(
      '/admin/inbox?item=f',
    );
  });
});

describe('OverviewPage', () => {
  it('is controlled: a tab press asks, and only the chosen panel is mounted', async () => {
    const onValueChange = vi.fn();
    const { rerender } = render(
      <OverviewPage
        value="home"
        onValueChange={onValueChange}
        tabs={[
          { value: 'home', label: 'Home', panel: <p>Home panel</p> },
          { value: 'metrics', label: 'Metrics', panel: <p>Metrics panel</p> },
        ]}
        heads={[{ kicker: 'Needs a hand', tone: 'bad', badges: ['1 stalled', '2 failed'] }]}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
    expect(screen.getByText('Home panel')).toBeInTheDocument();
    expect(screen.queryByText('Metrics panel')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Metrics' }));
    expect(onValueChange).toHaveBeenCalledWith('metrics');
    // Nothing moves until the route says so.
    expect(screen.getByText('Home panel')).toBeInTheDocument();
    rerender(
      <OverviewPage
        value="metrics"
        onValueChange={onValueChange}
        tabs={[
          { value: 'home', label: 'Home', panel: <p>Home panel</p> },
          { value: 'metrics', label: 'Metrics', panel: <p>Metrics panel</p> },
        ]}
      />,
    );
    expect(screen.getByText('Metrics panel')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="heads"]')).toBeNull();
  });

  it('draws two states as two badges under their kicker', () => {
    render(
      <OverviewPage
        value="home"
        onValueChange={() => {}}
        tabs={[{ value: 'home', label: 'Home', panel: null }]}
        heads={[{ kicker: 'Needs a hand', tone: 'bad', badges: ['1 stalled', '2 failed'] }]}
      />,
    );
    const head = screen.getByRole('region', { name: 'Needs a hand' });
    expect(head.querySelectorAll('[data-slot="badge"]')).toHaveLength(2);
  });

  it('sets the word in the kit’s page type, its box the type’s own height', () => {
    render(
      <OverviewPage
        value="home"
        onValueChange={() => {}}
        tabs={[{ value: 'home', label: 'Home', panel: null }]}
      />,
    );
    const word = screen.getByRole('heading', { level: 1, name: 'Overview' });
    expect(word).toHaveAttribute('data-slot', 'page-word');
    // The tabs sit on the word's foot only while its line is its type: a merge that drops the
    // leading (the kit's base one precedes its size) lets the word ride half a line higher.
    expect(word.className.split(' ')).toEqual(
      expect.arrayContaining(['text-disp-lg', 'leading-none']),
    );
  });
});

describe('LiveMark', () => {
  it('says its state, and the quiet plate offers a refresh', async () => {
    const onRefresh = vi.fn();
    render(<LiveMark state="off" lastCheckedAt={LAST_CHECKED_QUIET} onRefresh={onRefresh} />);
    const mark = screen.getByRole('button', { name: /Not live/ });
    expect(mark).toHaveAttribute('data-state', 'off');
    await userEvent.click(mark);
    expect(await screen.findByText('11:53:34')).toBeInTheDocument();
    expect(screen.getByText('Refresh the page to catch up')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it('wears the kit’s live badge: lit while live, dim while checking, hollow when not live', () => {
    for (const [state, tone] of [
      ['live', 'default'],
      ['checking', 'dim'],
      ['off', 'off'],
    ] as const) {
      const { unmount } = render(<LiveMark state={state} lastCheckedAt={null} />);
      expect(document.querySelector('[data-slot="badge"]')).toHaveAttribute('data-tone', tone);
      unmount();
    }
  });

  it('shows the spinner while checking, and no time before it has ever heard', async () => {
    render(<LiveMark state="checking" lastCheckedAt={null} open />);
    expect(
      await screen.findByText('Checking', { selector: 'span:not([data-slot])' }),
    ).toBeVisible();
    expect(document.querySelector('[data-slot="live-spinner"]')).not.toBeNull();
    expect(document.querySelector('[data-slot="live-time"]')).toBeNull();
  });

  it('draws the live plate with the time alone', async () => {
    const onOpenChange = vi.fn();
    render(<LiveMark state="live" lastCheckedAt={NOW - 29_000} onOpenChange={onOpenChange} />);
    await userEvent.click(screen.getByRole('button', { name: /Live/ }));
    expect(await screen.findByText('11:59:31')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });
});

describe('the status bar’s integration points', () => {
  it('names safety, the machinery’s trouble and a pass not done, a group each', () => {
    render(<StatusBar status={overviewStatus(HOME)} lamp={<OverviewLamp state="off" />} />);
    expect(screen.getByText('1 safety')).toHaveAttribute('data-tone', 'bad');
    expect(screen.getByText('3 need a hand')).toHaveAttribute('data-tone', 'bad');
    expect(screen.getByText('3 retrying on their own')).toHaveAttribute('data-tone', 'warn');
    expect(screen.getByText('Pre-Season Pass not done')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Convex not live');
  });

  it('is quiet when nothing needs saying', () => {
    expect(overviewStatus({})).toEqual([]);
    expect(
      overviewStatus({
        inbox: {
          lanes: { ...must(HOME.inbox).lanes, safety: { count: 0, capped: false } },
          oldestOpenAt: null,
          medianOpenedAt: null,
          pending: false,
        },
        machinery: {
          jobs: [],
          more: 3,
          moreAllOk: true,
          counts: { needsHand: 0, retrying: 0 },
        },
        corpus: {
          ...must(HOME.corpus),
          preIcePass: {
            value: 'Done 14 Sep',
            tone: 'default',
            lane: 'recurrence',
            tab: 'promoted',
            overdue: false,
          },
        },
      }),
    ).toEqual([]);
    render(<OverviewLamp state="live" />);
    expect(screen.getByText('Convex live')).toBeInTheDocument();
  });

  it('lights the lamp in the live mark’s three states: lit, still, hollow', () => {
    for (const [state, lamp] of [
      ['live', 'live'],
      ['checking', 'idle'],
      ['off', 'off'],
    ] as const) {
      const { unmount } = render(<OverviewLamp state={state} />);
      expect(screen.getByRole('status')).toHaveAttribute('data-state', lamp);
      unmount();
    }
  });
});

/**
 * The console's one summary, as `ConsoleLayout` hands it down (`HealthSummaryContext`): the Overview
 * reads it and never asks the summary of its own.
 */
let shared: HealthSummaryView | undefined;
const ConsoleSummary = ({ children }: { children: ReactNode }) => (
  <HealthSummaryFixture summary={shared}>{children}</HealthSummaryFixture>
);
/** `renderHook` under the console's summary. */
function renderHome<Result, Props>(
  cb: (props: Props) => Result,
  options?: { initialProps: Props },
) {
  return renderHook(cb, { ...options, wrapper: ConsoleSummary });
}

describe('useOverviewHome', () => {
  beforeEach(() => {
    convex.results.clear();
    convex.calls.length = 0;
    convex.asked.length = 0;
    shared = undefined;
  });

  const admin = () => true;
  // The capability map itself, not a hand-kept list: what a moderator holds is what core says.
  const moderator = (cap: Capability) => can('moderator', cap);

  it('is undefined block by block until each read lands', () => {
    const { result } = renderHome(() => useOverviewHome({ season: 2026, now: NOW, can: admin }));
    expect(result.current).toEqual({
      inbox: undefined,
      people: undefined,
      corpus: undefined,
      machinery: undefined,
      watch: undefined,
      winter: undefined,
      imagery: undefined,
      firstSkate: undefined,
      lows: { kind: 'loading' },
      feed: undefined,
    });
    expect(convex.calls).toContainEqual({ limit: FEED_LIMIT });
    // The season tiles on the page's UTC day, so a new day re-runs the first-skate look.
    expect(convex.calls).toContainEqual({ season: 2026, now: metricDayStart(metricDay(NOW)) });
    // The Corpus task lanes are read on the minute; Machinery is the console's one read, never asked here.
    expect(convex.calls).toContainEqual({ now: Math.floor(NOW / 60_000) * 60_000 });
    expect(convex.asked).not.toContain(getFunctionName(api.machineryHealth.summary));
  });

  it('draws Machinery from the console’s one summary, follows it, and keeps the feed', () => {
    shared = HEALTH_SUMMARY;
    convex.results.set(getFunctionName(api.moderation.listActions), []);
    const { result, rerender } = renderHome(
      ({ now }: { now: number }) => useOverviewHome({ season: 2026, now, can: admin }),
      { initialProps: { now: NOW } },
    );
    const feed = result.current.feed;
    expect(result.current.machinery).toMatchObject({
      more: 54,
      counts: { needsHand: 3, retrying: 3 },
    });
    // The console's read moves on: the card follows it, asks nothing, and the feed stays put.
    // One red cron comes right (the counts are the frame's, over the crons' verdicts).
    const fixed = HEALTH_SUMMARY.crons.findIndex((c) => c.verdict.tone === 'red');
    shared = {
      ...HEALTH_SUMMARY,
      crons: HEALTH_SUMMARY.crons.map((c, i) =>
        i === fixed ? { ...c, verdict: { word: 'ok', tone: 'ok' } } : c,
      ),
      counts: { needsHand: 2, retrying: 3 },
    };
    rerender({ now: NOW + 10 * 60_000 });
    expect(result.current.machinery).toMatchObject({ counts: { needsHand: 2 } });
    expect(result.current.feed).toBe(feed);
    expect(convex.asked).not.toContain(getFunctionName(api.machineryHealth.summary));
  });

  it('says nothing of its own when the console’s read hasn’t answered (its failure is that read’s one toast)', () => {
    toasts.mockReset();
    convex.results.set(getFunctionName(api.machineryHealth.summary), new Error('refused'));
    const { result } = renderHome(() => useOverviewHome({ season: 2026, now: NOW, can: admin }));
    expect(result.current.machinery).toBeUndefined();
    expect(toasts).not.toHaveBeenCalled();
  });

  it('holds the season tiles through the day’s turn, never across a change of season', () => {
    const name = getFunctionName(api.seasonWatch.homeSummary);
    const summary = (season: number) => ({
      season,
      countsFrom: `${season}-10-01`,
      watch: null,
      winter: { state: 'not-yet' },
      imagery: { state: 'not-started', granules: 0, lastLandedAt: null, lastFrameAt: null },
      firstSkate: { first: null, lastWinter: null },
    });
    const tomorrow = NOW + 86_400_000;
    convex.results.set(name, summary(2026));
    const { result, rerender } = renderHome(
      ({ now, season }: { now: number; season: number }) =>
        useOverviewHome({ season, now, can: admin }),
      { initialProps: { now: NOW, season: 2026 } },
    );
    expect(result.current.winter).toEqual({ state: 'not-yet' });
    // The next day's read is a new subscription, still loading: the tiles keep the last.
    convex.results.delete(name);
    rerender({ now: tomorrow, season: 2026 });
    expect(result.current.winter).toEqual({ state: 'not-yet' });
    // Another season chosen: its tiles load, rather than showing this season's meanwhile.
    rerender({ now: tomorrow, season: 2025 });
    expect(result.current.winter).toBeUndefined();
    convex.results.set(name, summary(2025));
    rerender({ now: tomorrow, season: 2025 });
    // A past season with no watch record never waited: not recorded, never "Waiting" — nor "No
    // night has met the rule", which nothing recorded either.
    expect(result.current.watch).toBeNull();
    expect(result.current.imagery).toBeNull();
    expect(result.current.winter).toBeNull();
  });

  it('asks only for what the viewer may read; Machinery is left out for a moderator', () => {
    // Even were a summary in the tree, a moderator's card is withheld, never drawn.
    shared = HEALTH_SUMMARY;
    const { result } = renderHome(() =>
      useOverviewHome({ season: 2026, now: NOW, can: moderator }),
    );
    expect(convex.asked).not.toContain(getFunctionName(api.machineryHealth.summary));
    expect(result.current.machinery).toBe('withheld');
    // The sentinels' lows are a moderator's to read (D275), on the page's UTC day.
    expect(convex.asked).toContain(getFunctionName(api.sentinelLows.forSeason));
    expect(convex.calls).toContainEqual({ season: 2026, now: metricDayStart(metricDay(NOW)) });
  });

  it('draws the sentinels’ lows from their read; a viewer the read leaves out has no row and no read', () => {
    convex.results.set(getFunctionName(api.sentinelLows.forSeason), {
      state: 'none',
      season: 2026,
      countsFrom: '2026-10-01',
      roster: 3,
    });
    const { result } = renderHome(() => useOverviewHome({ season: 2026, now: NOW, can: admin }));
    expect(result.current.lows).toEqual({ kind: 'none' });
    convex.asked.length = 0;
    const { result: none } = renderHome(() =>
      useOverviewHome({ season: 2026, now: NOW, can: (cap) => cap !== 'season.summary' }),
    );
    expect(none.current.lows).toBe('withheld');
    expect(convex.asked).not.toContain(getFunctionName(api.sentinelLows.forSeason));
    render(<OverviewHome data={{ ...HOME, lows: 'withheld' }} now={NOW} />);
    expect(document.querySelector('[data-slot="sentinel-lows"]')).toBeNull();
  });

  it('holds the sentinels’ lows through the day’s turn, for the season asked for, never over a failure', () => {
    const lows = getFunctionName(api.sentinelLows.forSeason);
    convex.results.set(lows, { state: 'none', season: 2026, countsFrom: '2026-10-01', roster: 3 });
    const { result, rerender } = renderHome(
      (props: { season: number; now: number }) => useOverviewHome({ ...props, can: admin }),
      { initialProps: { season: 2026, now: NOW } },
    );
    expect(result.current.lows).toEqual({ kind: 'none' });
    // The next UTC day is a new read: until it lands, the row keeps what it drew.
    convex.results.delete(lows);
    rerender({ season: 2026, now: NOW + 86_400_000 });
    expect(result.current.lows).toEqual({ kind: 'none' });
    // Another season loads: never the last one's lows meanwhile.
    rerender({ season: 2025, now: NOW + 86_400_000 });
    expect(result.current.lows).toEqual({ kind: 'loading' });
    // A failure is said at once, and lets go of what was held.
    convex.results.set(lows, { state: 'none', season: 2025, countsFrom: '2025-10-01', roster: 3 });
    rerender({ season: 2025, now: NOW + 86_400_000 });
    convex.results.set(lows, new Error('the read failed'));
    rerender({ season: 2025, now: NOW + 2 * 86_400_000 });
    expect(result.current.lows).toMatchObject({ kind: 'failed' });
    convex.results.delete(lows);
    rerender({ season: 2025, now: NOW + 3 * 86_400_000 });
    expect(result.current.lows).toEqual({ kind: 'loading' });
  });

  it('adapts each read, the Corpus counts over the intake rows, and the feeds in time order', () => {
    convex.results.set(getFunctionName(api.console.overview), {
      inbox: { ...must(HOME.inbox).lanes, oldestOpenAt: 5, medianOpenedAt: 6, pending: true },
      people: { ...must(HOME.people), totalUsers: null },
    });
    convex.results.set(getFunctionName(api.waterBodies.reviewQueueCounts), {
      'name-conflict': { count: 3, capped: false, advisory: true },
      'duplicate-candidate': { count: 8, capped: false, advisory: false },
    });
    convex.results.set(getFunctionName(api.corpusTasks.lanes), {
      lanes: {
        duplicates: { open: 4, facets: {} },
        nameConflicts: { open: 3, facets: {} },
        classConflicts: { open: 0, facets: {} },
        orphanBays: { open: 1, facets: {} },
        chordRefits: { open: 2, facets: {} },
        placeNames: { open: 237, facets: {} },
        recurrence: { open: 0, facets: {} },
        promotion: { open: 0, facets: {} },
        knownFeatures: { open: 0, facets: {} },
      },
      pending: false,
    });
    convex.results.set(getFunctionName(api.console.corpusCounts), {
      duplicates: { count: 4, capped: false },
      chordRefits: { count: 2, capped: false },
      placeNames: { count: 237, capped: false },
      preIcePass: null,
      enrichment: null,
      campaignAt: 7,
    });
    shared = {
      ...HEALTH_SUMMARY,
      crons: HEALTH_SUMMARY.crons.slice(0, 2),
      counts: { needsHand: 0, retrying: 1 },
    };
    convex.results.set(getFunctionName(api.seasonWatch.homeSummary), {
      season: 2026,
      countsFrom: '2026-10-01',
      watch: null,
      winter: { state: 'not-yet' },
      imagery: { state: 'ended', granules: 4, lastLandedAt: null, lastFrameAt: 9 },
      firstSkate: { first: null, lastWinter: null },
    });
    convex.results.set(getFunctionName(api.moderation.listActions), [
      {
        id: 'x',
        action: 'hide',
        targetType: 'comment',
        targetId: 'c',
        reason: 'spam',
        createdAt: 1,
        actor: { userId: 'u', username: 'sarah', displayName: 'Sarah Berman' },
        undo: { kind: 'none' },
      },
    ]);
    convex.results.set(getFunctionName(api.console.systemFeed), [
      {
        id: 'import:r',
        at: 2,
        actor: null,
        action: 'Run failed',
        target: { type: 'importRun', id: 'r', label: 'VT canonical water' },
      },
    ]);
    const { result } = renderHome(() => useOverviewHome({ season: 2026, now: NOW, can: admin }));
    const r = result.current;
    expect(r.inbox?.oldestOpenAt).toBe(5);
    expect(r.inbox?.medianOpenedAt).toBe(6);
    expect(r.inbox?.pending).toBe(true);
    expect(r.people?.totalUsers).toBeNull();
    expect(r.corpus?.nameConflicts).toEqual({ count: 3, capped: false });
    // Pairs, not rows: the Duplicates lane's tasks replace the intake reasons' sum (B01-7b).
    expect(r.corpus?.duplicates).toEqual({ count: 4, capped: false });
    expect(r.corpus?.orphanBays).toEqual({ count: 1, capped: false });
    // B01-7c's two from their lanes, never `console.corpusCounts`' old counts.
    expect(r.corpus?.chordRefits).toEqual({ count: 2, capped: false });
    expect(r.corpus?.placeNames).toEqual({ count: 237, capped: false });
    expect(r.corpus?.preIcePass).toBeNull();
    // Every cron the summary sends, worst first: the hazard refresh's first failure is amber.
    expect(r.machinery).toEqual({
      jobs: [
        {
          id: 'refresh hazard weather',
          job: 'refresh hazard weather',
          name: 'Refresh hazard weather',
          state: 'retrying',
          at: HEALTH_SUMMARY.crons[0]?.facts.lastFailedAt,
        },
        {
          id: 'reconcile weather cell registry',
          job: 'reconcile weather cell registry',
          name: 'Reconcile the weather cell registry',
          state: 'ok',
          at: NOW - 2 * 60_000,
        },
      ],
      more: 0,
      moreAllOk: true,
      counts: { needsHand: 0, retrying: 1 },
    });
    expect(r.watch).toEqual({ state: 'waiting', countsFrom: new Date(2026, 9, 1).getTime() });
    expect(r.imagery).toMatchObject({ state: 'ended', lastFrameAt: 9 });
    expect(r.feed?.map((row) => [row.actor, row.action])).toEqual([
      [null, 'Run failed'],
      ['Sarah', 'Hid'],
    ]);
  });

  it('draws the pass’s row from the lanes read’s pass, never console.corpusCounts (B01-7d)', () => {
    convex.results.set(getFunctionName(api.waterBodies.reviewQueueCounts), {});
    convex.results.set(getFunctionName(api.console.corpusCounts), {
      duplicates: null,
      chordRefits: null,
      placeNames: null,
      preIcePass: null,
      enrichment: null,
      campaignAt: null,
    });
    const zero = { open: 0, facets: {} };
    convex.results.set(getFunctionName(api.corpusTasks.lanes), {
      lanes: {
        duplicates: zero,
        nameConflicts: zero,
        classConflicts: zero,
        orphanBays: zero,
        chordRefits: zero,
        placeNames: zero,
        recurrence: { open: 0, facets: {} },
        promotion: { open: 3, facets: {} },
        knownFeatures: zero,
      },
      pass: PASS_STATES.open,
      pending: false,
    });
    const { result } = renderHook(() =>
      useOverviewHome({ season: 2026, now: Date.UTC(2026, 9, 14), can: admin }),
    );
    expect(result.current.corpus?.preIcePass).toEqual({
      value: '3 of 10 decided',
      tone: 'warn',
      lane: 'promotion',
      tab: null,
      overdue: true,
    });
  });

  it('counts a built lane from its reason’s rows while the server is still filing its tasks', () => {
    convex.results.set(getFunctionName(api.waterBodies.reviewQueueCounts), {
      'name-conflict': { count: 50, capped: true, advisory: true },
      'class-conflict': { count: 9, capped: false, advisory: false },
    });
    convex.results.set(getFunctionName(api.console.corpusCounts), {
      duplicates: { count: 4, capped: false },
      chordRefits: { count: 2, capped: false },
      placeNames: { count: 237, capped: false },
      preIcePass: null,
      enrichment: null,
      campaignAt: 7,
    });
    // Before the backfill the task counts are short (here, none filed yet): never drawn as zero.
    const lanes = getFunctionName(api.corpusTasks.lanes);
    convex.results.set(lanes, {
      lanes: {
        duplicates: { open: 0, facets: {} },
        nameConflicts: { open: 0, facets: {} },
        classConflicts: { open: 0, facets: {} },
        orphanBays: { open: 0, facets: {} },
        chordRefits: { open: 0, facets: {} },
        placeNames: { open: 0, facets: {} },
        recurrence: { open: 0, facets: {} },
        promotion: { open: 0, facets: {} },
        knownFeatures: { open: 0, facets: {} },
      },
      pending: true,
    });
    const { result, rerender } = renderHome(
      (props: { now: number }) => useOverviewHome({ season: 2026, now: props.now, can: admin }),
      { initialProps: { now: NOW } },
    );
    expect(result.current.corpus?.nameConflicts).toEqual({ count: 50, capped: true });
    expect(result.current.corpus?.classConflicts).toEqual({ count: 9, capped: false });
    // No reason row holds re-fits or place names: their rows wait for the lanes.
    expect(result.current.corpus?.chordRefits).toBeNull();
    expect(result.current.corpus?.placeNames).toBeNull();

    // Once every task is filed, the lanes' own figures.
    convex.results.set(lanes, {
      lanes: {
        duplicates: { open: 295, facets: {} },
        nameConflicts: { open: 412, facets: {} },
        classConflicts: { open: 98, facets: {} },
        orphanBays: { open: 14, facets: {} },
        chordRefits: { open: 7, facets: {} },
        placeNames: { open: 238, facets: {} },
        recurrence: { open: 0, facets: {} },
        promotion: { open: 0, facets: {} },
        knownFeatures: { open: 0, facets: {} },
      },
      pending: false,
    });
    rerender({ now: NOW + 60_000 });
    expect(result.current.corpus?.nameConflicts).toEqual({ count: 412, capped: false });
    expect(result.current.corpus?.classConflicts).toEqual({ count: 98, capped: false });
    expect(result.current.corpus?.duplicates).toEqual({ count: 295, capped: false });
    expect(result.current.corpus?.orphanBays).toEqual({ count: 14, capped: false });
    expect(result.current.corpus?.chordRefits).toEqual({ count: 7, capped: false });
    expect(result.current.corpus?.placeNames).toEqual({ count: 238, capped: false });
  });
});
