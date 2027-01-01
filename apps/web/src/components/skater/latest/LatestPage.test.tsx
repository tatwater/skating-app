import {
  ACCIDENT_STRIP_TITLE,
  type FeedFilters,
  LATEST_HEADS_WAIT_MS,
  leftOutItem,
} from '@skating/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSkaterMapStore } from '@/stores/skaterMapStore';
import { pinBoardClock } from '@/test/pinBoardClock';
import { takeWaterBodyOpenSource } from '../lake/openSource';
import {
  panelFakes,
  panelRouter,
  polyfillAnimate,
  resetPanelFakes,
  stubPhone,
} from '../panels/panelTestMocks';

import { SkaterFrame } from '../SkaterFrame';
import { convexReact, fakes, resetFakes } from '../testMocks';

const m = vi.hoisted(() => ({
  filters: {} as Record<string, unknown>,
  setFilters: (() => {}) as (next: Record<string, unknown>) => void,
  flags: {} as Record<string, boolean>,
  hosts: [] as Array<{
    reportId: string;
    host: { backTo: string; onClose: () => void; askedCm?: number };
  }>,
}));

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => panelRouter);
// The feed's paging is the hook's own, tested beside it and, over this page, in `LatestPageShrinks.test.tsx`.
vi.mock('@/lib/usePagesThatFit', () => ({ usePagesThatFit: convexReact.usePaginatedQuery }));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));
vi.mock('@/lib/featureFlags', () => ({
  useFeatureFlag: (flag: string, fallback: boolean) => m.flags[flag] ?? fallback,
}));
vi.mock('@/lib/feedFiltersStore', () => ({
  useFeedFilters: () => ({ value: m.filters, set: m.setFilters }),
}));
vi.mock('../panels/ReportPanel', () => ({
  ReportPanel: (props: {
    reportId: string;
    host: { backTo: string; onClose: () => void; askedCm?: number };
  }) => {
    m.hosts.push(props);
    return (
      <button type="button" onClick={props.host.onClose}>
        Back to {props.host.backTo}
      </button>
    );
  },
}));
vi.mock('../lake/InViewList', () => ({ InViewList: () => <p>In view</p> }));

import { LatestPage } from './LatestPage';
import { MATCH, POST, REPORT } from './latestFixtures';

// Admission to a section is judged by the page's own clock (D292): pinned to the fixtures' noon.
pinBoardClock();

beforeAll(() => {
  polyfillAnimate();
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { ready: Promise.resolve() },
  });
});

const setFilters = vi.fn();
beforeEach(() => {
  resetFakes();
  resetPanelFakes();
  m.filters = {};
  m.flags = {};
  m.hosts = [];
  setFilters.mockReset();
  m.setFilters = setFilters;
  useSkaterMapStore.setState({ specs: { view: null, flow: null } });
  fakes.paginated = { results: [POST], status: 'Exhausted', loadMore: vi.fn() };
  fakes.queries.set('reports:recommended', []);
  fakes.queries.set('weatherDiscovery:status', { available: true, asOfDayMs: Date.now() });
  fakes.queries.set('bounties:listOpen', []);
  fakes.queries.set('posts:listFavoritePosts', []);
  fakes.queries.set('accidents:strip', []);
});

/** The last navigation, with its `search` updater applied to `prev`. */
function lastNavigation(prev: Record<string, unknown> = {}) {
  const call = panelFakes.navigate.mock.calls.at(-1)?.[0] as {
    search?: unknown;
    [key: string]: unknown;
  };
  const search =
    typeof call.search === 'function'
      ? (call.search as (p: Record<string, unknown>) => unknown)(prev)
      : call.search;
  return { ...call, search };
}

const page = (search: Record<string, unknown> = {}) => render(<LatestPage search={search} />);
/** The page in the frame that scrolls it. */
const inFrame = (search: Record<string, unknown>) => (
  <SkaterFrame topBar={null} page="/latest">
    <LatestPage search={search} />
  </SkaterFrame>
);

describe('LatestPage', () => {
  it('draws the three columns: filters, the feed, Recommended and Wanted (4.1, 4.16)', () => {
    fakes.queries.set('reports:recommended', [
      { waterBodyId: 'wb1', cards: [{ ...REPORT, reportId: 'rec1' }] },
    ]);
    fakes.queries.set('bounties:listOpen', [
      {
        _id: 'b1',
        waterBodyId: 'w1',
        waterBodyName: 'Mascoma Lake',
        subAreaName: 'Mascoma North',
        requester: { displayName: 'Rob Tremblay' },
        fulfillingCount: 0,
        createdAt: 1,
        expiresAt: Date.now() + 5 * 86_400_000 + 60_000,
      },
    ]);
    page();
    expect(screen.getByRole('heading', { name: 'Filters' })).toBeInTheDocument();
    expect(screen.getByText('Mascoma South, first real day')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Recommended' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Wanted near you' })).toBeInTheDocument();
    // The wanted read is bounded and sorted by the viewer's home, server-side.
    expect(fakes.calls.find((c) => c.name === 'bounties:listOpen')?.args).toEqual({
      sortByHome: true,
      limit: 24,
    });
    // Flags off: no search box, and the feed reads with the saved filters only.
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(fakes.paginatedArgs.at(-1)).toEqual('skip');
    expect(fakes.paginatedArgs.at(-2)).toEqual({ filters: {} });
  });

  it('subtracts recommended reports from the feed (D50)', () => {
    fakes.queries.set('reports:recommended', [{ waterBodyId: 'wb1', cards: [REPORT] }]);
    page();
    expect(screen.queryByText('Mascoma South, first real day')).toBeNull();
    expect(screen.getByText(/No reports yet/)).toBeInTheDocument();
  });

  it('writes a filter to the saved store and counts which control, never the value', () => {
    m.filters = { qualityFloor: 'good' };
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Great' }));
    expect(setFilters).toHaveBeenCalledWith({ qualityFloor: 'great' });
    expect(fakes.capture).toHaveBeenCalledWith('latest_filter_changed', { filter: 'quality' });
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(setFilters).toHaveBeenLastCalledWith({});
  });

  it('counts the no-snow-cover box as snow_cover', () => {
    page();
    fireEvent.click(screen.getByRole('checkbox', { name: 'No snow cover' }));
    expect(setFilters).toHaveBeenCalledWith({ noSnow: true });
    expect(fakes.capture).toHaveBeenCalledWith('latest_filter_changed', { filter: 'snow_cover' });
  });

  it('opens a report in the drawer, from the feed, without resetting scroll', () => {
    page();
    fireEvent.click(screen.getByRole('link', { name: /^Report on Mascoma South/ }));
    expect(fakes.capture).toHaveBeenCalledWith('latest_report_opened');
    expect(lastNavigation({ post: 'new' })).toMatchObject({
      to: '/latest',
      search: { post: 'new', report: 'rep1' },
      state: { panelSource: 'latest' },
      resetScroll: false,
    });
  });

  it('keeps the feed’s scroll under the open report, and closes back to it with Esc', () => {
    const { rerender } = render(inFrame({}));
    const scroller = screen.getByRole('main');
    const feed = screen.getByRole('region', { name: 'Latest' });
    scroller.scrollTop = 640;

    rerender(inFrame({ report: 'rep1' }));
    expect(m.hosts.at(-1)).toMatchObject({ reportId: 'rep1', host: { backTo: 'Latest' } });
    expect(screen.getByLabelText('Latest')).toBe(feed);
    expect(feed).toHaveAttribute('inert');
    expect(scroller.scrollTop).toBe(640);
    // The report is the page's drawer, beside the columns rather than over the center one.
    const opened = screen.getByRole('button', { name: 'Back to Latest' });
    expect(opened.closest('[data-slot="panel-drawer-host"]')).not.toBeNull();
    expect(opened.closest('[data-slot="latest-page"]')).toBeNull();
    // The selected report is marked in the feed under the card.
    expect(document.querySelector('[aria-current="true"]')).not.toBeNull();

    // Opened from the feed: Back is one step back in history.
    panelFakes.state = { panelSource: 'latest' };
    panelFakes.canGoBack = true;
    rerender(inFrame({ report: 'rep1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to Latest' }));
    expect(panelFakes.back).toHaveBeenCalledTimes(1);

    rerender(inFrame({}));
    expect(screen.getByLabelText('Latest')).toBe(feed);
    expect(scroller.scrollTop).toBe(640);
    expect(feed).not.toHaveAttribute('inert');
  });

  it('opens a report with the thickness its card was read against (D715)', () => {
    m.filters = { thicknessFloorCm: 8 };
    page({ report: REPORT.reportId });
    expect(m.hosts.at(-1)?.host.askedCm).toBe(8);
  });

  it('says a report plainly that wasn’t opened from one of the filter’s cards', () => {
    m.filters = { thicknessFloorCm: 8 };
    page({ report: 'somebody-sent-me-this' });
    expect(m.hosts.at(-1)?.host.askedCm).toBeUndefined();
  });

  it('goes back one step a close, however often it’s asked, and none once it’s closed', () => {
    panelFakes.state = { panelSource: 'latest' };
    panelFakes.canGoBack = true;
    const { rerender } = page({ report: 'rep1' });
    const close = () => m.hosts.at(-1)?.host.onClose();
    close();
    close();
    expect(panelFakes.back).toHaveBeenCalledTimes(1);
    // A delete that was on its way is answered once the page is back at the list.
    const late = m.hosts.at(-1)?.host.onClose;
    rerender(<LatestPage search={{}} />);
    late?.();
    expect(panelFakes.back).toHaveBeenCalledTimes(1);
    // The next report's close is its own, however soon.
    rerender(<LatestPage search={{ report: 'rep2' }} />);
    close();
    expect(panelFakes.back).toHaveBeenCalledTimes(2);
  });

  it('closes a deep-linked report by dropping the param with replace', () => {
    page({ report: 'rep1' });
    fireEvent.click(screen.getByRole('button', { name: 'Back to Latest' }));
    expect(panelFakes.back).not.toHaveBeenCalled();
    expect(lastNavigation({ report: 'rep1', post: 'new' })).toMatchObject({
      to: '/latest',
      search: { report: undefined, post: 'new' },
      replace: true,
      resetScroll: false,
    });
  });

  it('interleaves the matched lakes under a weather filter, and opens one marked as from Latest', () => {
    m.filters = { weather: { thresholdF: 20, minNights: 3 } } satisfies FeedFilters;
    fakes.queries.set('weatherDiscovery:listBodyResults', {
      results: [MATCH],
      exhausted: false,
      asOfDayMs: null,
    });
    page();
    expect(screen.getByText(/Showing the 1 most recently matched lakes/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /^Weather match: Smith Pond/ }));
    expect(lastNavigation()).toMatchObject({ to: '/water/$id', params: { id: 'wb2' }, search: {} });
    expect(takeWaterBodyOpenSource('/water/wb2')).toBe('latest');
  });

  it('opens a matched bay with its sub-area', () => {
    m.filters = { weather: { thresholdF: 20, minNights: 3 } } satisfies FeedFilters;
    fakes.queries.set('weatherDiscovery:listBodyResults', {
      results: [{ ...MATCH, place: { kind: 'subArea', subAreaId: 's1', name: 'North Bay' } }],
      exhausted: true,
      asOfDayMs: null,
    });
    page();
    fireEvent.click(screen.getByRole('link', { name: /^Weather match:/ }));
    expect(lastNavigation()).toMatchObject({ search: { sub: 's1' } });
  });

  it('skips the lakes when the skater asked for reports only', () => {
    m.filters = { weather: { thresholdF: 20, minNights: 3 }, onlyReports: true };
    page();
    expect(fakes.calls.some((c) => c.name === 'weatherDiscovery:listBodyResults')).toBe(false);
  });

  it('says there is no weather data yet, and turns the filter off (4.13)', () => {
    m.filters = { weather: { thresholdF: 20, minNights: 3 }, onlyReports: true };
    fakes.queries.set('weatherDiscovery:status', { available: false, asOfDayMs: null });
    fakes.paginated = { results: [], status: 'Exhausted', loadMore: vi.fn() };
    page();
    expect(screen.getByText(/No weather data yet this season, so/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Turn off the weather filter' }));
    expect(setFilters).toHaveBeenCalledWith({});
    expect(fakes.capture).toHaveBeenCalledWith('latest_filter_changed', {
      filter: 'weather_match',
    });
  });

  it('fills an empty season with recent cold weather (4.10)', () => {
    fakes.paginated = { results: [], status: 'Exhausted', loadMore: vi.fn() };
    fakes.queries.set('weatherDiscovery:listBodyResults', (args: { filters: FeedFilters }) =>
      args.filters.weather?.thresholdF === 20 && args.filters.weather.minNights === 3
        ? { results: [MATCH], exhausted: true, asOfDayMs: null }
        : undefined,
    );
    page();
    expect(screen.getByRole('heading', { name: 'Recent cold weather' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open the map' }));
    expect(fakes.push).toHaveBeenCalledWith('/');
  });

  it('loads more when a filtered page came back empty (4.11)', () => {
    m.filters = { thicknessFloorCm: 15 };
    const loadMore = vi.fn();
    fakes.paginated = { results: [], status: 'CanLoadMore', loadMore };
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(loadMore).toHaveBeenCalledWith(20);
  });

  it('holds the first draw until the favorites answer: they decide each section’s head (D292)', () => {
    fakes.queries.delete('posts:listFavoritePosts');
    page();
    expect(screen.getByText('Loading reports')).toBeInTheDocument();
  });

  it('leads Today with a favorite from the up-front read, though no page has brought it yet', () => {
    const fav = {
      ...POST,
      postId: 'fav1',
      title: 'The favorite',
      latestSkateEndTime: POST.latestSkateEndTime - 3_600_000,
      isFavorite: true,
      reports: [{ ...REPORT, reportId: 'favr', isFavorite: true }],
    };
    fakes.paginated = { results: [POST], status: 'CanLoadMore', loadMore: vi.fn() };
    fakes.queries.set('posts:listFavoritePosts', [fav]);
    page();
    const titles = screen.getAllByText(/^(The favorite|Mascoma South, first real day)$/);
    expect(titles.map((t) => t.textContent)).toEqual([
      'The favorite',
      'Mascoma South, first real day',
    ]);
  });

  it('calls today’s report yesterday’s once the page has been open over midnight (D678)', () => {
    const beforeMidnight = new Date(2027, 0, 16, 23, 59, 30).getTime();
    vi.useFakeTimers({ now: beforeMidnight });
    const at = (postId: string, hour: number) => ({
      ...POST,
      postId,
      title: postId,
      latestSkateEndTime: new Date(2027, 0, 16, hour).getTime(),
      reports: [{ ...REPORT, reportId: `${postId}-r` }],
    });
    fakes.paginated = {
      results: [at('the afternoon', 15), at('the morning', 9)],
      status: 'Exhausted',
      loadMore: vi.fn(),
    };
    page();
    const list = () =>
      screen
        .getAllByText(/^(Today|Yesterday|the afternoon|the morning)$/)
        .map((el) => el.textContent);
    expect(list()).toEqual(['Today', 'the afternoon', 'the morning']);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(list()).toEqual(['Yesterday', 'the afternoon', 'the morning']);
  });

  it('draws the loaded posts once the wait runs out, though the favorites never answered', () => {
    // The clock stays pinned to the board; only the timers are added.
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    fakes.queries.delete('posts:listFavoritePosts');
    page();
    expect(screen.getByText('Loading reports')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(LATEST_HEADS_WAIT_MS);
    });
    expect(screen.getByText('Mascoma South, first real day')).toBeInTheDocument();
  });

  it('lifts nothing that answers after the wait ran out: the sections already drew', () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    fakes.paginated = { results: [POST], status: 'CanLoadMore', loadMore: vi.fn() };
    fakes.queries.delete('posts:listFavoritePosts');
    const view = page();
    act(() => {
      vi.advanceTimersByTime(LATEST_HEADS_WAIT_MS);
    });
    // The favorites answer late, naming one the pages haven't brought.
    fakes.queries.set('posts:listFavoritePosts', [
      {
        ...POST,
        postId: 'late',
        title: 'The late favorite',
        latestSkateEndTime: POST.latestSkateEndTime - 3_600_000,
        isFavorite: true,
        reports: [{ ...REPORT, reportId: 'late-r', isFavorite: true }],
      },
    ]);
    view.rerender(<LatestPage search={{}} />);
    expect(screen.queryByText('The late favorite')).not.toBeInTheDocument();
    expect(screen.getByText('Mascoma South, first real day')).toBeInTheDocument();
  });

  it('lifts no favorite Post when the favorites read fails, and Latest stays up', () => {
    fakes.queries.set('posts:listFavoritePosts', () => new Error('read limit'));
    page();
    expect(screen.getByText('Mascoma South, first real day')).toBeInTheDocument();
    expect(screen.queryByText('Loading reports')).not.toBeInTheDocument();
  });

  it('holds the first draw until the recommended strip answers: it decides what is lifted', () => {
    fakes.queries.delete('reports:recommended');
    page();
    expect(screen.getByText('Loading reports')).toBeInTheDocument();
  });

  it('asks for the favorites once per filter set, not once per render', () => {
    const view = page();
    view.rerender(<LatestPage search={{}} />);
    expect(fakes.unstableQueries).toBe(0);
  });

  it('reads no favorites under a search or one skater’s list: each says newest first', () => {
    m.flags['latest-skater-filter'] = true;
    m.flags['latest-text-search'] = true;
    page({ q: 'narrows' });
    page({ skater: 'bob' });
    expect(fakes.calls.some((c) => c.name === 'posts:listFavoritePosts')).toBe(false);
  });

  it('shows the first page loading (4.15)', () => {
    fakes.paginated = { results: [], status: 'LoadingFirstPage', loadMore: vi.fn() };
    page();
    expect(screen.getByText('Loading reports')).toBeInTheDocument();
  });

  it('changes home in Settings', () => {
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Change home' }));
    expect(fakes.push).toHaveBeenCalledWith('/settings/home');
  });

  it('opens a wanted place’s bounty over its lake, counted as from Latest', () => {
    fakes.queries.set('bounties:listOpen', [
      {
        _id: 'b1',
        waterBodyId: 'w1',
        waterBodyName: 'Crystal Lake',
        requester: null,
        fulfillingCount: 1,
        createdAt: 1,
        expiresAt: Date.now() + 86_400_000 * 2,
      },
    ]);
    page();
    fireEvent.click(screen.getByRole('button', { name: /Open the bounty at Crystal Lake/ }));
    expect(fakes.capture).toHaveBeenCalledWith('wanted_bounty_opened');
    expect(lastNavigation()).toMatchObject({
      to: '/bounty/$id',
      params: { id: 'b1' },
      state: { panelSource: 'latest' },
    });
  });

  it('opens a recommended report in the drawer too', () => {
    fakes.queries.set('reports:recommended', [{ waterBodyId: 'wb1', cards: [REPORT] }]);
    page();
    fireEvent.click(screen.getByRole('link', { name: /^Recommended: Mascoma Lake/ }));
    expect(lastNavigation()).toMatchObject({ search: { report: 'rep1' } });
  });
});

describe('LatestPage · in groups (D675)', () => {
  const INCH = 2.54;
  const HOUR = 3_600_000;
  /** One report, `hours` old, as the server sends it under the filter. */
  const made = (id: string, hours: number, group: string, over: object = {}) => ({
    ...POST,
    postId: id,
    title: id,
    latestSkateEndTime: POST.latestSkateEndTime - hours * HOUR,
    reports: [{ ...REPORT, reportId: id, filterFit: { group }, ...over }],
  });
  const lowSpot = {
    filterFit: {
      group: 'someUnder',
      thickest: { valueCm: 3 * INCH, method: 'measured' },
      thinnest: { valueCm: 1.75 * INCH, method: 'measured', place: 'near the inlet' },
    },
  };
  const FIRST = [
    made('quiet', 0, 'leavesOut'),
    made('thick', 1, 'gives'),
    made('mixed', 2, 'someUnder', lowSpot),
  ];
  const NEXT = [made('thick two', 30, 'gives'), made('quiet two', 31, 'leavesOut')];
  /** Each heading over the posts under it. */
  const drawn = () =>
    [...document.querySelectorAll('[data-slot="latest-groups"] > [data-slot="section"]')].map(
      (group) => [
        group.querySelector('h2')?.textContent,
        ...[...group.querySelectorAll('h3')].map((h) => h.textContent),
      ],
    );
  const AT_LEAST_3 = { thicknessFloorCm: 3 * INCH };
  const press = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
  const loadMore = vi.fn();
  const scrolled = vi.fn();
  beforeEach(() => {
    loadMore.mockReset();
    // jsdom has no layout, so nothing to scroll into view.
    Element.prototype.scrollIntoView = scrolled;
    m.filters = AT_LEAST_3;
    fakes.paginated = { results: FIRST, status: 'CanLoadMore', loadMore };
  });

  it('puts what gives the thickness first, then what has a thin spot, then what says nothing', () => {
    page();
    expect(drawn()).toEqual([
      ['Every thickness given is 3 in or more', 'thick'],
      ['Some readings are, or may be, under 3 in', 'mixed'],
      ['No thickness given', 'quiet'],
    ]);
    expect(screen.getByText('3 in, and 1.75 in near the inlet')).toBeInTheDocument();
    // The card is one link, so its name has to say it too.
    expect(
      screen.getByRole('link', { name: /3 in, and 1\.75 in near the inlet/ }),
    ).toBeInTheDocument();
  });

  it('is one list with none of its headings when the server doesn’t say where a report goes', () => {
    // The server from before this, for the minutes a deploy takes: it sends the cards alone.
    const unsaid = FIRST.map(({ reports, ...rest }) => ({
      ...rest,
      reports: reports.map(({ filterFit: _fit, ...report }) => report),
    }));
    fakes.paginated = { results: unsaid, status: 'CanLoadMore', loadMore };
    page();
    expect(drawn()).toEqual([]);
    expect(screen.queryByText(/No thickness given|Every thickness/)).toBeNull();
    expect([...document.querySelectorAll('h3')].map((h) => h.textContent)).toEqual([
      'quiet',
      'thick',
      'mixed',
    ]);
    // Nor does the column promise a heading.
    expect(screen.queryByText(/under a heading/)).toBeNull();
    press(/^Load more$/);
    expect(loadMore).toHaveBeenCalledWith(20);
  });

  it('keeps the recency sections where no detail is asked for', () => {
    m.filters = { recencyHours: 168 };
    page();
    expect(drawn()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Load more' })).toBeInTheDocument();
  });

  it('lifts no favorite over a newer report, and reads none up front', () => {
    page();
    expect(fakes.calls.some((c) => c.name === 'posts:listFavoritePosts')).toBe(false);
  });

  it('still waits for the strips above to say what they took', () => {
    fakes.queries.delete('accidents:strip');
    page();
    expect(screen.getByText('Loading reports')).toBeInTheDocument();
  });

  it('a group’s own Load more reads on, and puts nothing over what was read', () => {
    const view = page();
    press(/^Load more: No thickness given/);
    expect(loadMore).toHaveBeenCalledWith(20);
    fakes.paginated = { results: [...FIRST, ...NEXT], status: 'CanLoadMore', loadMore };
    view.rerender(<LatestPage search={{}} />);
    expect(drawn()).toEqual([
      ['Every thickness given is 3 in or more', 'thick'],
      ['Some readings are, or may be, under 3 in', 'mixed'],
      ['No thickness given', 'quiet', 'quiet two'],
    ]);
    // What came for the first group waits at its foot, and lets itself in without another read.
    press(/^Show 1 more: Every thickness/);
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(drawn()[0]).toEqual(['Every thickness given is 3 in or more', 'thick', 'thick two']);
  });

  it('marks only the group that asked as loading, and holds the others’ feet meanwhile', () => {
    const view = page();
    press(/^Load more: Every thickness/);
    // One of them has something waiting, and a press on it would take the page from the group that asked.
    fakes.paginated = { results: [...FIRST, ...NEXT], status: 'LoadingMore', loadMore };
    view.rerender(<LatestPage search={{}} />);
    const buttons = screen.getAllByRole('button', { name: /^(Load|Show)/ });
    expect(buttons.map((b) => b.textContent?.split(':')[0])).toEqual([
      'Load more',
      'Load more',
      'Show 1 more',
    ]);
    expect(buttons.map((b) => b.getAttribute('aria-busy'))).toEqual(['true', null, null]);
    expect(buttons[1]).toBeDisabled();
    expect(buttons[2]).toBeDisabled();
  });

  it('says so in the button when a page had nothing for its group', () => {
    const view = page();
    const answer = (results: typeof FIRST, status: string) => {
      fakes.paginated = { results, status, loadMore };
      view.rerender(<LatestPage search={{}} />);
    };
    const labels = () =>
      screen
        .getAllByRole('button', { name: /^(Load|Show|No more)/ })
        .map((b) => b.textContent?.split(':')[0]);
    press(/^Load more: Every thickness/);
    answer(FIRST, 'LoadingMore');
    expect(labels()).toEqual(['Load more', 'Load more', 'Load more']);
    // Nothing at all in the page, and the press isn't lost on whoever can't see the button.
    answer(FIRST, 'CanLoadMore');
    expect(labels()).toEqual(['No more found. Look further back', 'Load more', 'Load more']);
    expect(screen.getByRole('status')).toHaveTextContent('No more found.');
    // Pressed again, it asks again; what comes for another group waits there and isn't this one's.
    press(/^No more found/);
    expect(loadMore).toHaveBeenCalledTimes(2);
    answer([...FIRST, made('quiet two', 40, 'leavesOut')], 'CanLoadMore');
    expect(labels()).toEqual(['No more found. Look further back', 'Load more', 'Show 1 more']);
    // And once there's something for it, it's a plain button again.
    press(/^No more found/);
    answer([...FIRST, ...NEXT], 'CanLoadMore');
    expect(labels()[0]).toBe('Load more');
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('starts a list over when its filters come back, as its pages do', () => {
    fakes.paginated = { results: [...FIRST, ...NEXT], status: 'CanLoadMore', loadMore };
    const view = page();
    press(/^Load more: No thickness given/);
    m.filters = { thicknessFloorCm: 4 * INCH };
    view.rerender(<LatestPage search={{}} />);
    // Back again, at its first page, and the next one comes for the last group.
    m.filters = AT_LEAST_3;
    fakes.paginated = { results: FIRST, status: 'CanLoadMore', loadMore };
    view.rerender(<LatestPage search={{}} />);
    press(/^Load more: No thickness given/);
    fakes.paginated = { results: [...FIRST, ...NEXT], status: 'CanLoadMore', loadMore };
    view.rerender(<LatestPage search={{}} />);
    expect(drawn()[0]).toEqual(['Every thickness given is 3 in or more', 'thick']);
    expect(screen.getByRole('button', { name: /^Show 1 more: Every/ })).toBeInTheDocument();
  });

  it('warns of a report that waits behind the first group’s own foot', () => {
    const view = page();
    press(/^Load more: No thickness given/);
    const late = made('late', 40, 'gives', { suitability: 'dont_go' });
    fakes.paginated = { results: [...FIRST, late], status: 'Exhausted', loadMore };
    view.rerender(<LatestPage search={{}} />);
    expect(screen.getByText('1 report further down has a warning: Don’t go.')).toBeInTheDocument();
    press(/^Show it/);
    expect(document.activeElement).toHaveTextContent('Show 1 more: Every thickness given');
  });

  it('keeps the room each foot had once everything is in, and says so', () => {
    const view = page();
    press(/^Load more: No thickness given/);
    fakes.paginated = { results: FIRST, status: 'Exhausted', loadMore };
    view.rerender(<LatestPage search={{}} />);
    expect(screen.queryByRole('button', { name: /^Load more/ })).toBeNull();
    expect(screen.getAllByText('That’s all of these')).toHaveLength(3);
  });

  it('forgets where a group stopped once the filters change', () => {
    const view = page();
    press(/^Load more: No thickness given/);
    m.filters = { thicknessFloorCm: 4 * INCH };
    fakes.paginated = { results: [...FIRST, ...NEXT], status: 'Exhausted', loadMore };
    view.rerender(<LatestPage search={{}} />);
    expect(drawn()[0]).toEqual(['Every thickness given is 4 in or more', 'thick', 'thick two']);
    expect(screen.getByText('That’s everything')).toBeInTheDocument();
  });

  it('keeps an empty first group, and says so', () => {
    fakes.paginated = { results: [FIRST[0]], status: 'CanLoadMore', loadMore };
    const view = page();
    expect(drawn()[0]).toEqual(['Every thickness given is 3 in or more']);
    expect(screen.getAllByText('None in the reports loaded so far.')).toHaveLength(2);
    fakes.paginated = { results: [FIRST[0]], status: 'Exhausted', loadMore };
    view.rerender(<LatestPage search={{}} />);
    expect(screen.getAllByText('None.')).toHaveLength(2);
  });

  it('says over the first group what the later ones warn of, and goes to the first', () => {
    fakes.paginated = {
      results: [
        made('thick', 0, 'gives', { suitability: 'dont_go' }),
        made('warned', 1, 'leavesOut', { suitability: 'dont_go' }),
      ],
      status: 'CanLoadMore',
      loadMore,
    };
    page();
    expect(screen.getByText('1 report further down has a warning: Don’t go.')).toBeInTheDocument();
    press(/^Show it/);
    expect(document.activeElement).toHaveAttribute('data-panel-trigger', 'report:warned');
  });

  it('counts a warning still waiting behind a group’s own foot, and goes there', () => {
    const view = page();
    press(/^Load more: Every thickness/);
    fakes.paginated = {
      results: [...FIRST, made('late warning', 40, 'leavesOut', { wentThrough: true })],
      status: 'Exhausted',
      loadMore,
    };
    view.rerender(<LatestPage search={{}} />);
    expect(screen.queryByText('That’s everything')).toBeNull();
    press(/^Show it/);
    expect(document.activeElement).toHaveTextContent('Show 1 more: No thickness given');
  });

  it('says over the list how many the thickness left out, and how many of them warn', () => {
    const thinIce = { underTwo: true, throughout: true, found: '1″' };
    const out = [
      { reportId: 'o1', thinIce },
      { reportId: 'o2', suitability: 'dont_go' as const },
      { reportId: 'o3' },
    ];
    const results = [...FIRST, leftOutItem(out)];
    fakes.paginated = { results, status: 'Exhausted', loadMore };
    const view = page();
    const LINE =
      '3 more reports are left out: no reading in them is known to reach 3 in. 2 of them have a warning: Don’t go and thin ice.';
    expect(screen.getByText(LINE)).toBeInTheDocument();
    expect(drawn().map((g) => g.length)).toEqual([2, 2, 2]);
    expect(fakes.paginatedArgs).toContainEqual({
      filters: { ...AT_LEAST_3, countLeftOut: true },
    });
    // And where that left nothing at all.
    fakes.paginated = { results: results.slice(3), status: 'Exhausted', loadMore };
    view.rerender(<LatestPage search={{}} />);
    expect(screen.getByText(LINE.replace(' more', ''))).toBeInTheDocument();
    expect(document.querySelector('[data-slot="latest-groups"]')).toBeNull();
  });

  it('splits a post whose lakes are under two headings, and says so under each', () => {
    const [thick, , quiet] = [FIRST[1], FIRST[2], FIRST[0]];
    fakes.paginated = {
      results: [{ ...thick, reports: [thick?.reports[0], quiet?.reports[0]] }],
      status: 'Exhausted',
      loadMore,
    };
    page();
    expect(drawn().map((g) => g.length)).toEqual([2, 1, 2]);
    expect(screen.getAllByText('1 more lake from this post under another heading')).toHaveLength(2);
  });
});

describe('LatestPage · a drive time with no home (D677)', () => {
  const NO_HOME = /You haven’t set a home yet/;
  beforeEach(() => {
    m.filters = { radiusMinutes: 60 };
    fakes.queries.set('profiles:current', {});
  });

  it('says why it leaves nothing out, and leads to setting one', () => {
    const notFavorite = { ...POST, reports: [{ ...REPORT, isFavorite: false }] };
    fakes.paginated = { results: [notFavorite], status: 'Exhausted', loadMore: vi.fn() };
    page();
    expect(screen.getByText('Mascoma South, first real day')).toBeInTheDocument();
    expect(screen.getByText('No home set yet')).toBeInTheDocument();
    const notice = screen.getByText(NO_HOME).closest('[data-slot]') as HTMLElement;
    expect(notice).toHaveTextContent(/so these are from any distance/);
    fireEvent.click(within(notice).getByRole('button', { name: 'Set home' }));
    expect(fakes.push).toHaveBeenCalledWith('/settings/home');
  });

  it('doesn’t ask for a drive time there’s nowhere to measure from, and keeps the choice', () => {
    m.filters = {
      radiusMinutes: 60,
      qualityFloor: 'good',
      weather: { thresholdF: 20, minNights: 3 },
    };
    page();
    const asked = () =>
      JSON.stringify([fakes.paginatedArgs, fakes.calls.map((c) => [c.name, c.args])]);
    expect(asked()).toContain('"qualityFloor":"good"');
    expect(asked()).toContain('weatherDiscovery:listBodyResults');
    expect(asked()).not.toContain('radiusMinutes');
    // Another filter touched, and the drive time is still theirs for when there is a home.
    fireEvent.click(screen.getByRole('button', { name: 'Great' }));
    expect(setFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ radiusMinutes: 60, qualityFloor: 'great' }),
    );
    expect(fakes.capture).toHaveBeenCalledTimes(1);
  });

  it('asks for it with a home', () => {
    fakes.queries.set('profiles:current', { homeCoord: { lat: 44, lng: -72 } });
    page();
    expect(fakes.paginatedArgs).toContainEqual({ filters: { radiusMinutes: 60 } });
  });

  it('never says an empty list is for want of a match, with only a drive time picked', () => {
    fakes.paginated = { results: [], status: 'Exhausted', loadMore: vi.fn() };
    page();
    expect(screen.queryByText(/match/)).toBeNull();
    expect(screen.getByText(/No reports yet/)).toBeInTheDocument();
  });

  it('says over an empty list only why, since nothing there is from any distance', () => {
    fakes.paginated = { results: [], status: 'Exhausted', loadMore: vi.fn() };
    page();
    const notice = screen.getByText(NO_HOME).closest('[data-slot]') as HTMLElement;
    expect(notice).toHaveTextContent('We can’t tell how far any lake is without one.');
    expect(notice).not.toHaveTextContent(/any distance/);
    expect(within(notice).getByRole('button', { name: 'Set home' })).toBeInTheDocument();
  });

  it('says nothing of it over the feed until a drive time is picked', () => {
    m.filters = {};
    page();
    expect(screen.queryByText(NO_HOME)).toBeNull();
    expect(screen.getByText('No home set yet')).toBeInTheDocument();
  });

  it('says nothing with a home, a place they’re traveling from, or before we know', () => {
    const coord = { lat: 44, lng: -72 };
    for (const profile of [
      { homeCoord: coord },
      { travelBase: { coord, until: Date.now() + 86_400_000 } },
      null,
      undefined,
    ]) {
      fakes.queries.set('profiles:current', profile);
      const view = page();
      expect(screen.queryByText(NO_HOME)).toBeNull();
      expect(screen.getByText('From your home')).toBeInTheDocument();
      view.unmount();
    }
  });

  it('never claims on the map that it shows lakes within it', () => {
    page({ view: 'map' });
    expect(screen.getByRole('status')).not.toHaveTextContent(/within/);
  });
});

describe('LatestPage · a page that had nothing', () => {
  const loadMore = vi.fn();
  const MORE = /^(Load more|No more found)/;
  const label = () => screen.getByRole('button', { name: MORE }).textContent;
  it('says so under the list and on an empty one, and not of a list asked another way', () => {
    for (const results of [[POST], []]) {
      m.filters = { noSnow: true };
      // Not the groups: a server from before them, so one list.
      fakes.paginated = { results, status: 'CanLoadMore', loadMore };
      const view = page();
      expect(label()).toBe('Load more');
      fireEvent.click(screen.getByRole('button', { name: MORE }));
      expect(label()).toBe('No more found. Look further back');
      m.filters = { noSnow: true, qualityFloor: 'good' };
      view.rerender(<LatestPage search={{}} />);
      expect(label()).toBe('Load more');
      // Nor of the first one come back to, which has asked for nothing since.
      m.filters = { noSnow: true };
      view.rerender(<LatestPage search={{}} />);
      expect(label()).toBe('Load more');
      view.unmount();
    }
  });
});

describe('LatestPage · the empty states’ ways out', () => {
  beforeEach(() => {
    fakes.paginated = { results: [], status: 'Exhausted', loadMore: vi.fn() };
  });

  it('clears every filter when nothing this season matches them', () => {
    m.filters = { noSnow: true };
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Clear all filters' }));
    expect(setFilters).toHaveBeenCalledWith({});
  });

  it('clears an empty search', () => {
    m.flags['latest-text-search'] = true;
    page({ q: 'zzz' });
    const plate = document.querySelector('[data-slot="latest-empty"]') as HTMLElement;
    fireEvent.click(within(plate).getByRole('button', { name: 'Clear search' }));
    expect(lastNavigation({ q: 'zzz' })).toMatchObject({ search: { q: undefined }, replace: true });
  });

  it('shows everyone again when one skater’s reports can’t be shown', () => {
    m.flags['latest-skater-filter'] = true;
    fakes.queries.set('posts:listFeed', { page: [], isDone: true, skaterUnavailable: true });
    page({ skater: 'private' });
    fireEvent.click(screen.getByRole('button', { name: 'Show everyone’s reports' }));
    expect(lastNavigation({ skater: 'private' })).toMatchObject({
      search: { skater: undefined },
      replace: true,
    });
  });
});

describe('LatestPage · text search (latest-text-search)', () => {
  it('ignores ?q= while the flag is off', () => {
    page({ q: 'narrows' });
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(fakes.calls.some((c) => c.name === 'posts:searchFeed')).toBe(false);
  });

  it('searches, counts the matches when no filter is on, and clears', () => {
    m.flags['latest-text-search'] = true;
    fakes.queries.set('posts:searchFeed', { matched: 3, truncated: false, page: [] });
    page({ q: 'narrows' });
    expect(screen.getByRole('searchbox', { name: 'Search reports' })).toHaveValue('narrows');
    expect(fakes.paginatedArgs.at(-1)).toEqual({ query: 'narrows', filters: {} });
    expect(screen.getByText('3 reports mention “narrows”, newest first')).toBeInTheDocument();
    const line = document.querySelector('[data-slot="latest-result-line"]') as HTMLElement;
    fireEvent.click(within(line).getByRole('button', { name: 'Clear search' }));
    expect(lastNavigation({ q: 'narrows' })).toMatchObject({
      search: { q: undefined },
      replace: true,
    });
  });

  it('starts what it lists at the top: a search, one skater’s posts, and everything again', () => {
    m.flags['latest-text-search'] = true;
    m.flags['latest-skater-filter'] = true;
    const { rerender } = render(inFrame({}));
    const scroller = screen.getByRole('main');
    for (const search of [{ q: 'narrows' }, { q: 'narrows', skater: 'u1' }, { skater: 'u1' }, {}]) {
      scroller.scrollTop = 640;
      rerender(inFrame(search));
      expect(scroller.scrollTop).toBe(0);
    }
  });

  it('starts the list over when its reader changes a filter, and not when more of it or a saved filter comes', () => {
    m.filters = { qualityFloor: 'good' };
    fakes.paginated = { results: [POST], status: 'CanLoadMore', loadMore: vi.fn() };
    const { rerender } = render(inFrame({}));
    const scroller = screen.getByRole('main');
    for (const press of ['Great', 'Clear all']) {
      scroller.scrollTop = 640;
      fireEvent.click(screen.getByRole('button', { name: press }));
      expect(scroller.scrollTop, press).toBe(0);
    }
    scroller.scrollTop = 640;
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(scroller.scrollTop).toBe(640);
    // The saved ones, read a moment after the page drew: Back had just put it at its place.
    m.filters = { noSnow: true };
    rerender(inFrame({}));
    expect(scroller.scrollTop).toBe(640);
  });

  it('stays where it is when a box says the same number again, as it does on losing the focus', () => {
    const set = vi.fn((next: Record<string, unknown>) => {
      m.filters = next;
    });
    m.setFilters = set;
    const { rerender } = render(inFrame({}));
    const scroller = screen.getByRole('main');
    const say = (...typed: string[]) => {
      const box = screen.getByRole('textbox', { name: 'Thickness at least' });
      fireEvent.focus(box);
      for (const value of typed) fireEvent.change(box, { target: { value } });
      scroller.scrollTop = 640;
      fireEvent.blur(box);
      rerender(inFrame({}));
    };
    say('5');
    expect(scroller.scrollTop).toBe(0);
    expect(m.filters).toHaveProperty('thicknessFloorCm');
    say('50', '5');
    // Nor is it saved again.
    expect(set).toHaveBeenCalledTimes(1);
    expect(scroller.scrollTop).toBe(640);
  });

  it('says it is showing the closest hundred, and never counts under a filter', () => {
    m.flags['latest-text-search'] = true;
    m.filters = { qualityFloor: 'good' };
    fakes.queries.set('posts:searchFeed', { matched: 100, truncated: true, page: [] });
    const { rerender } = page({ q: 'ice' });
    expect(
      screen.getByText(/Showing the closest 100 reports that mention “ice”/),
    ).toBeInTheDocument();
    fakes.queries.set('posts:searchFeed', { matched: 40, truncated: false, page: [] });
    rerender(<LatestPage search={{ q: 'ice' }} />);
    expect(
      screen.getByText('Reports that mention “ice” under your filters, newest first'),
    ).toBeInTheDocument();
  });

  it('has its own empty state', () => {
    m.flags['latest-text-search'] = true;
    fakes.paginated = { results: [], status: 'Exhausted', loadMore: vi.fn() };
    page({ q: 'zzz' });
    expect(screen.getByText(/No reports mention that/)).toBeInTheDocument();
  });

  it('keeps loading when a filtered search’s first page comes back empty with more to read', () => {
    m.flags['latest-text-search'] = true;
    m.filters = { qualityFloor: 'good' };
    const loadMore = vi.fn();
    fakes.paginated = { results: [], status: 'CanLoadMore', loadMore };
    page({ q: 'narrows' });
    expect(screen.queryByText(/No reports mention that/)).toBeNull();
    expect(screen.getByText(/No matching reports on this page of the search/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(loadMore).toHaveBeenCalledWith(20);
    const plate = document.querySelector('[data-slot="latest-empty"]') as HTMLElement;
    expect(within(plate).getByRole('button', { name: 'Clear search' })).toBeInTheDocument();
  });

  it('puts debounced typing in the URL with replace', () => {
    vi.useFakeTimers();
    m.flags['latest-text-search'] = true;
    page();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search reports' }), {
      target: { value: 'bridge' },
    });
    act(() => vi.advanceTimersByTime(300));
    vi.useRealTimers();
    expect(lastNavigation()).toMatchObject({ search: { q: 'bridge' }, replace: true });
  });
});

describe('LatestPage · skater filter (latest-skater-filter)', () => {
  it('ignores ?skater= while the flag is off', () => {
    page({ skater: 'sberman' });
    expect(fakes.paginatedArgs.at(-2)).toEqual({ filters: {} });
  });

  it('narrows the feed to one person and says so', () => {
    m.flags['latest-skater-filter'] = true;
    fakes.queries.set('posts:listFeed', { page: [], isDone: true });
    page({ skater: 'sberman' });
    expect(fakes.paginatedArgs.at(-2)).toEqual({ filters: {}, skater: 'sberman' });
    expect(screen.getByText('Reports by @sberman, newest first')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show everyone' }));
    expect(lastNavigation({ skater: 'sberman' })).toMatchObject({ search: { skater: undefined } });
  });

  it('says when that person’s reports can’t be shown (skaterUnavailable)', () => {
    m.flags['latest-skater-filter'] = true;
    fakes.queries.set('posts:listFeed', { page: [], isDone: true, skaterUnavailable: true });
    page({ skater: 'private' });
    expect(screen.getByText(/reports aren’t available here/)).toBeInTheDocument();
    expect(screen.queryByText('Reports by @private, newest first')).toBeNull();
  });

  it('carries the skater into a search', () => {
    m.flags['latest-skater-filter'] = true;
    m.flags['latest-text-search'] = true;
    fakes.queries.set('posts:searchFeed', {
      matched: 0,
      truncated: false,
      skaterUnavailable: true,
    });
    page({ skater: 'gone', q: 'x' });
    expect(fakes.paginatedArgs.at(-1)).toEqual({ query: 'x', filters: {}, skater: 'gone' });
    expect(screen.getByText(/reports aren’t available here/)).toBeInTheDocument();
  });
});

describe('LatestPage · on the map (4.4)', () => {
  it('declares the Latest map spec, shows the In view list and the banner', () => {
    m.filters = { weather: { thresholdF: 20, minNights: 3 }, radiusMinutes: 60 };
    page({ view: 'map' });
    expect(useSkaterMapStore.getState().specs.view?.id).toBe('latest');
    expect(useSkaterMapStore.getState().specs.view?.visible).toBe(true);
    expect(screen.getByText('In view')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      /Showing lakes with 3\+ nights below 20°F · within 60 min/,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(setFilters).toHaveBeenCalledWith({ radiusMinutes: 60 });
    fireEvent.click(screen.getByRole('button', { name: 'Back to Latest' }));
    expect(lastNavigation({ view: 'map' })).toMatchObject({ search: { view: undefined } });
  });

  it('is the map itself on a phone: the banner and its way back, no list over it', () => {
    const restore = stubPhone();
    try {
      page({ view: 'map' });
      expect(useSkaterMapStore.getState().specs.view?.visible).toBe(true);
      expect(screen.queryByText('In view')).toBeNull();
      expect(screen.getByRole('status')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Back to Latest' }));
      expect(lastNavigation({ view: 'map' })).toMatchObject({ search: { view: undefined } });
    } finally {
      restore();
    }
  });

  it('is reached from the weather box', () => {
    m.filters = { weather: { thresholdF: 20, minNights: 3 } };
    fakes.queries.set('weatherDiscovery:listBodyResults', { results: [], exhausted: true });
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Show on the map' }));
    expect(lastNavigation()).toMatchObject({ search: { view: 'map' } });
  });

  it('takes its map with it when it leaves', () => {
    const { unmount } = page({ view: 'map' });
    unmount();
    expect(useSkaterMapStore.getState().specs.view).toBeNull();
  });
});

describe('Went through the ice, above the rest (D503)', () => {
  const ACCIDENT_CARD = {
    ...REPORT,
    waterBodyId: 'wb-example',
    bodyName: 'Example Pond',
    subAreaName: undefined,
    author: { username: 'pexample', displayName: 'Pat Example' },
    wentThrough: true,
  };
  const strip = () => document.querySelector('[data-slot="latest-accidents"]');
  beforeEach(() => window.localStorage.clear());

  it('leads with the card, and takes its report out of the list below', () => {
    fakes.queries.set('accidents:strip', [ACCIDENT_CARD]);
    page();
    expect(screen.getByRole('heading', { name: ACCIDENT_STRIP_TITLE })).toBeInTheDocument();
    expect(screen.queryByText('Mascoma South, first real day')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: /^Went through the ice: Example Pond/ }));
    expect(lastNavigation()).toMatchObject({ to: '/latest', search: { report: 'rep1' } });
  });

  it('names the other hazards its author marked there, and to a screen reader', () => {
    fakes.queries.set('accidents:strip', [{ ...ACCIDENT_CARD, hazardTypes: ['open_water'] }]);
    page();
    const card = screen.getByRole('link', { name: /^Went through.*Open water \/ lead/ });
    expect(within(card).getByText('Open water / lead')).toBeInTheDocument();
  });

  it('hidden, it’s out of the strip on this device and back in its place in the list', () => {
    fakes.queries.set('accidents:strip', [ACCIDENT_CARD]);
    const { unmount } = page();
    fireEvent.click(screen.getByRole('button', { name: 'Hide: Example Pond' }));
    expect(strip()).toBeNull();
    expect(screen.getByText('Mascoma South, first real day')).toBeInTheDocument();
    unmount();
    page();
    expect(strip()).toBeNull();
  });

  it('says nothing at all when there’s nothing to show', () => {
    page();
    expect(strip()).toBeNull();
    expect(document.body.textContent).not.toMatch(/went through|nobody|no accidents/i);
  });

  it('never praises the same lake beside it, hidden here or not', () => {
    fakes.queries.set('accidents:strip', [ACCIDENT_CARD]);
    fakes.queries.set('reports:recommended', [
      { waterBodyId: 'wb-example', cards: [{ ...REPORT, reportId: 'rec1' }] },
    ]);
    page();
    expect(screen.queryByRole('heading', { name: 'Recommended' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hide: Example Pond' }));
    expect(screen.queryByRole('heading', { name: 'Recommended' })).toBeNull();
  });

  it('is asked for only once the reader is known to be signed in', () => {
    fakes.isAuthenticated = false;
    page();
    expect(fakes.calls.some((c) => c.name === 'accidents:strip')).toBe(false);
  });
});
