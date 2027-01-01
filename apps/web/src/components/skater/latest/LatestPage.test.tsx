import { ACCIDENT_STRIP_TITLE, type FeedFilters, LATEST_HEADS_WAIT_MS } from '@skating/core';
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
  hosts: [] as Array<{ reportId: string; host: { backTo: string; onClose: () => void } }>,
}));

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => panelRouter);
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
  ReportPanel: (props: { reportId: string; host: { backTo: string; onClose: () => void } }) => {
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
    expect(set).toHaveBeenCalledTimes(2);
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
