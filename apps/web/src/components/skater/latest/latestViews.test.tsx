import type { FeedCardData, FeedFilters } from '@skating/core';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MID_QUERY, PHONE_QUERY } from '@/lib/usePhoneLayout';
import { CARD_PAT } from '../panels/panelFixtures';
import { polyfillAnimate } from '../panels/panelTestMocks';
import { FeedColumn, type FeedColumnProps } from './FeedColumn';
import { FilterColumn } from './FilterColumn';
import { LatestFrame } from './LatestFrame';
import { MapBanner } from './LatestMapView';
import { MATCH, NOW, POST, REPORT } from './latestFixtures';
import { latestSections } from './latestModel';
import { RecommendedStrip } from './RecommendedStrip';
import { SEARCH_DEBOUNCE_MS, SearchReportsInput } from './SearchReportsInput';
import { WantedColumn } from './WantedColumn';
import { WeatherMatchCard, weatherMatchHref } from './WeatherMatchCard';

beforeAll(() => {
  polyfillAnimate();
  // jsdom has no font loading; the list-end tab re-fits once the fonts land.
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { ready: Promise.resolve() },
  });
});
afterEach(() => vi.useRealTimers());

const HOUR = 3_600_000;

/** Base UI's select takes a mouse click only when the press started on the option. */
async function pick(name: string) {
  const option = await screen.findByRole('option', { name });
  fireEvent.pointerDown(option, { pointerType: 'mouse' });
  fireEvent.click(option);
}

describe('FilterColumn', () => {
  const renderColumn = (
    filters: FeedFilters,
    weather: { available: boolean; asOfDayMs: number | null } = { available: true, asOfDayMs: NOW },
  ) => {
    const onChange = vi.fn();
    const onShowOnMap = vi.fn();
    render(
      <FilterColumn
        filters={filters}
        onChange={onChange}
        weather={weather}
        onShowOnMap={onShowOnMap}
        homeLink={<button type="button">Change home</button>}
      />,
    );
    return { onChange, onShowOnMap };
  };

  it('counts what is on and clears it all', () => {
    const { onChange } = renderColumn({ qualityFloor: 'good', recencyHours: 24 });
    expect(screen.getByRole('heading', { name: 'Filters · 2' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(onChange).toHaveBeenCalledWith({});
  });

  it('has no clear-all when nothing is on, and says a report without the detail still shows', () => {
    renderColumn({});
    expect(screen.getByRole('heading', { name: 'Filters' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
    expect(
      screen.getByText(/^A report that leaves one of these out still shows\.$/),
    ).toBeInTheDocument();
  });

  it('takes the thickness on Enter, with the box still theirs, and only once', () => {
    const { onChange } = renderColumn({});
    const box = screen.getByLabelText('Thickness at least');
    act(() => box.focus());
    fireEvent.change(box, { target: { value: '5' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ thicknessFloorCm: 5 * 2.54 });
    expect(box).toHaveFocus();
  });

  it('leaves the list alone when the thickness is entered again as it was', () => {
    const { onChange } = renderColumn({ thicknessFloorCm: 5 * 2.54 });
    const box = screen.getByLabelText('Thickness at least');
    act(() => box.focus());
    fireEvent.change(box, { target: { value: '5.' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    act(() => box.blur());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('sets quality and posted from their segments, and Any drops them', () => {
    const { onChange } = renderColumn({ qualityFloor: 'good' });
    fireEvent.click(screen.getByRole('button', { name: 'Great' }));
    expect(onChange).toHaveBeenLastCalledWith({ qualityFloor: 'great' });
    fireEvent.click(screen.getByRole('button', { name: 'Any' }));
    expect(onChange).toHaveBeenLastCalledWith({});
    fireEvent.click(screen.getByRole('button', { name: '48 h' }));
    expect(onChange).toHaveBeenLastCalledWith({ qualityFloor: 'good', recencyHours: 48 });
  });

  it('clears posted from Any time', () => {
    const { onChange } = renderColumn({ recencyHours: 24 });
    fireEvent.click(screen.getByRole('button', { name: 'Any time' }));
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it('picks a drive time, and Any distance drops it', async () => {
    const { onChange } = renderColumn({});
    fireEvent.click(screen.getByRole('combobox', { name: 'Drive time' }));
    await pick('Within 60 minutes');
    expect(onChange).toHaveBeenLastCalledWith({ radiusMinutes: 60 });
  });

  it('drops the drive time from Any distance', async () => {
    const { onChange } = renderColumn({ radiusMinutes: 30 });
    expect(screen.getByRole('combobox', { name: 'Drive time' })).toHaveTextContent(
      'Within 30 minutes',
    );
    fireEvent.click(screen.getByRole('combobox', { name: 'Drive time' }));
    await pick('Any distance');
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it('keeps ideal ice split into ice types and surface tags', () => {
    const { onChange } = renderColumn({ iceTypes: ['black_ice'] });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Glass' }));
    expect(onChange).toHaveBeenLastCalledWith({ iceTypes: ['black_ice'], surfaceTags: ['glass'] });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Black ice' }));
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it('commits a thickness floor in inches, stored in cm, and blank drops it', () => {
    const { onChange } = renderColumn({});
    const input = screen.getByRole('textbox', { name: 'Thickness at least' });
    fireEvent.change(input, { target: { value: '4' } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith({ thicknessFloorCm: 10.16 });
  });

  it('takes a decimal comma in the thickness floor, and never as a thousand of anything', () => {
    const { onChange } = renderColumn({});
    const input = screen.getByRole('textbox', { name: 'Thickness at least' });
    fireEvent.change(input, { target: { value: '3,' } });
    expect(input).toHaveValue('3.');
    fireEvent.change(input, { target: { value: '3.5' } });
    // One comma or point to a number, and nothing that could be a thousand.
    fireEvent.change(input, { target: { value: '3.5,2' } });
    expect(input).toHaveValue('3.5');
    fireEvent.change(input, { target: { value: '1,000' } });
    expect(input).toHaveValue('3.5');
    fireEvent.change(input, { target: { value: '2,5' } });
    expect(input).toHaveValue('2.5');
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith({ thicknessFloorCm: 6.35 });
  });

  it('shows a saved thickness in inches and drops it when cleared', () => {
    const { onChange } = renderColumn({ thicknessFloorCm: 10.16 });
    const input = screen.getByRole('textbox', { name: 'Thickness at least' });
    expect(input).toHaveValue('4');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it('toggles no snow cover', () => {
    const { onChange } = renderColumn({ noSnow: true });
    fireEvent.click(screen.getByRole('checkbox', { name: 'No snow cover' }));
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it('turns no snow cover on, and reports-only off', () => {
    const { onChange } = renderColumn({
      weather: { thresholdF: 20, minNights: 3 },
      onlyReports: true,
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'No snow cover' }));
    expect(onChange).toHaveBeenLastCalledWith({
      weather: { thresholdF: 20, minNights: 3 },
      onlyReports: true,
      noSnow: true,
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Only show reports' }));
    expect(onChange).toHaveBeenLastCalledWith({ weather: { thresholdF: 20, minNights: 3 } });
  });

  it('turns the weather filter on at three nights', async () => {
    const { onChange } = renderColumn({});
    fireEvent.click(screen.getByRole('combobox', { name: 'Weather' }));
    await pick('Below 20°F');
    expect(onChange).toHaveBeenLastCalledWith({ weather: { minNights: 3, thresholdF: 20 } });
  });

  it('draws the weather box when on: its date, nights, no snow since, reports only, the map', async () => {
    const filters: FeedFilters = {
      weather: { thresholdF: 20, minNights: 3, noSnowSince: true },
    };
    const { onChange, onShowOnMap } = renderColumn(filters, {
      available: true,
      asOfDayMs: Date.UTC(2027, 0, 15, 12),
    });
    const box = screen.getByRole('group', { name: 'Weather' });
    expect(within(box).getByText(/^As of Jan 1[45]$/)).toBeInTheDocument();
    expect(within(box).getByText(/never the ice/)).toBeInTheDocument();
    fireEvent.click(within(box).getByRole('checkbox', { name: 'No snow since the first night' }));
    expect(onChange).toHaveBeenLastCalledWith({ weather: { thresholdF: 20, minNights: 3 } });
    fireEvent.click(within(box).getByRole('checkbox', { name: 'Only show reports' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...filters, onlyReports: true });
    fireEvent.click(within(box).getByRole('button', { name: 'Show on the map' }));
    expect(onShowOnMap).toHaveBeenCalled();
    fireEvent.click(within(box).getByRole('combobox', { name: 'At least' }));
    await pick('5 nights in a row');
    expect(onChange).toHaveBeenLastCalledWith({ weather: { ...filters.weather, minNights: 5 } });
  });

  it('turns weather off from Any weather, taking the reports-only hatch with it', async () => {
    const { onChange } = renderColumn({
      weather: { thresholdF: 20, minNights: 3 },
      onlyReports: true,
      qualityFloor: 'good',
    });
    fireEvent.click(screen.getByRole('combobox', { name: 'Nights below' }));
    await pick('Any weather');
    expect(onChange).toHaveBeenLastCalledWith({ qualityFloor: 'good' });
  });

  it('turns the no-snow-since box back on', () => {
    const { onChange } = renderColumn({ weather: { thresholdF: 10, minNights: 2 } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'No snow since the first night' }));
    expect(onChange).toHaveBeenLastCalledWith({
      weather: { thresholdF: 10, minNights: 2, noSnowSince: true },
    });
  });

  it('disables weather out of season and says why (4.13)', () => {
    renderColumn(
      { weather: { thresholdF: 20, minNights: 3 } },
      { available: false, asOfDayMs: null },
    );
    expect(screen.getByRole('combobox', { name: 'Nights below' })).toHaveAttribute('data-disabled');
    expect(screen.getByText('No weather data yet this season.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show on the map' })).toBeNull();
  });

  it('disables the off weather select too, with the same reason', () => {
    renderColumn({}, { available: false, asOfDayMs: null });
    expect(screen.getByRole('combobox', { name: 'Weather' })).toHaveAttribute('data-disabled');
    expect(screen.getByText('No weather data yet this season.')).toBeInTheDocument();
  });

  it('puts the search on top when the page passes one', () => {
    render(
      <FilterColumn
        filters={{}}
        onChange={vi.fn()}
        weather={undefined}
        onShowOnMap={vi.fn()}
        homeLink={null}
        search={<input aria-label="Search reports" />}
      />,
    );
    expect(screen.getByRole('textbox', { name: 'Search reports' })).toBeInTheDocument();
  });
});

describe('SearchReportsInput', () => {
  it('waits for typing to rest 300 ms, then commits the trimmed words', () => {
    vi.useFakeTimers();
    const onCommit = vi.fn();
    render(<SearchReportsInput value={undefined} onCommit={onCommit} />);
    const input = screen.getByRole('searchbox', { name: 'Search reports' });
    fireEvent.change(input, { target: { value: 'narr' } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1));
    fireEvent.change(input, { target: { value: ' narrows ' } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1));
    expect(onCommit).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('narrows');
  });

  it('clears from its button and from Esc, and follows the URL', () => {
    vi.useFakeTimers();
    const onCommit = vi.fn();
    const { rerender } = render(<SearchReportsInput value="narrows" onCommit={onCommit} />);
    const input = screen.getByRole('searchbox', { name: 'Search reports' });
    expect(input).toHaveValue('narrows');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onCommit).toHaveBeenCalledWith(undefined);
    rerender(<SearchReportsInput value={undefined} onCommit={onCommit} />);
    expect(input).toHaveValue('');

    rerender(<SearchReportsInput value="bridge" onCommit={onCommit} />);
    expect(input).toHaveValue('bridge');
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(outer).not.toHaveBeenCalled();
    expect(input).toHaveValue('');
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(onCommit).toHaveBeenLastCalledWith(undefined);
    // An empty field lets Esc through to whatever is above it.
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(outer).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', outer);
  });

  it('keeps a trailing space the URL already agrees with', () => {
    vi.useFakeTimers();
    const onCommit = vi.fn();
    const { rerender } = render(<SearchReportsInput value={undefined} onCommit={onCommit} />);
    const input = screen.getByRole('searchbox', { name: 'Search reports' });
    fireEvent.change(input, { target: { value: 'black ' } });
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    rerender(<SearchReportsInput value="black" onCommit={onCommit} />);
    expect(input).toHaveValue('black ');
  });
});

function feedProps(over: Partial<FeedColumnProps> = {}): FeedColumnProps {
  return {
    state: 'feed',
    sections: latestSections([POST], new Set(), [MATCH], true, NOW, { lift: true }),
    now: NOW,
    canLoadMore: false,
    loadingMore: false,
    onLoadMore: vi.fn(),
    exhausted: true,
    bodiesShown: null,
    recentCold: undefined,
    firstPostEnd: POST.latestSkateEndTime,
    reportHref: (id) => `/latest?report=${id}`,
    onOpenReport: vi.fn(),
    onOpenLake: vi.fn(),
    onClearFilters: vi.fn(),
    onWeatherOff: vi.fn(),
    onOpenMap: vi.fn(),
    onClearSearch: vi.fn(),
    onClearSkater: vi.fn(),
    ...over,
  };
}

describe('FeedColumn', () => {
  it('draws the sections, the posts and the matched lakes, and ends the list', () => {
    const props = feedProps();
    render(<FeedColumn {...props} />);
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(screen.getByText('Mascoma South, first real day')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Weather match: Smith Pond/ })).toBeInTheDocument();
    expect(screen.getByText('That’s everything')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /^Report on Mascoma South/ }));
    expect(props.onOpenReport).toHaveBeenCalledWith('rep1');
  });

  it('ends a list in groups with the posts that came without their reports, each to be asked for again', () => {
    const onTryAgain = vi.fn();
    const bare = {
      ...POST,
      postId: 'big',
      title: 'Every pond in town',
      reports: [],
      notLoaded: { reportId: 'r9', bodyName: 'Goose Pond', others: true },
    };
    const props = feedProps({
      sections: [],
      groups: [{ key: 'gives', label: 'Give a thickness', rows: [], held: [] }],
      notLoaded: [bare],
      onTryAgain,
      leftOut: '1 post didn’t load here.',
    });
    const { rerender } = render(<FeedColumn {...props} />);
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual([
      'Give a thickness',
      'Didn’t load here',
      'Every pond in town',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onTryAgain).toHaveBeenCalledWith('big');
    expect(props.onOpenReport).not.toHaveBeenCalled();
    rerender(<FeedColumn {...props} retryingIds={['big']} />);
    expect(screen.getByRole('button', { name: /Try again/ })).toHaveAttribute('aria-busy', 'true');
  });

  it('offers Load more, a skeleton while it loads, and the matched-lakes cap', () => {
    const props = feedProps({ canLoadMore: true, exhausted: false, bodiesShown: 2 });
    const { rerender } = render(<FeedColumn {...props} />);
    expect(screen.getByText(/Showing the 2 most recently matched lakes/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(props.onLoadMore).toHaveBeenCalled();
    // With no home to measure from, narrowing it would show nobody another lake.
    expect(screen.getByText(/Narrow the drive time/)).toBeInTheDocument();
    rerender(<FeedColumn {...props} homeUnset />);
    expect(screen.queryByText(/Narrow the drive time/)).toBeNull();
    expect(screen.queryByText('That’s everything')).toBeNull();
    rerender(<FeedColumn {...props} canLoadMore={false} loadingMore />);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('says when it is showing last season (D63)', () => {
    render(<FeedColumn {...feedProps({ firstPostEnd: NOW - 400 * 24 * HOUR })} />);
    expect(screen.getByText(/^From the .* season$/)).toBeInTheDocument();
  });

  it('draws the header it is given (a search line)', () => {
    render(<FeedColumn {...feedProps({ header: <p>3 reports mention “x”</p> })} />);
    expect(screen.getByText('3 reports mention “x”')).toBeInTheDocument();
  });

  it('loads in the boards’ shapes (4.15)', () => {
    render(<FeedColumn {...feedProps({ state: 'loading' })} />);
    expect(screen.getByText('Loading reports')).toBeInTheDocument();
  });

  it.each([
    [
      'skater-unavailable',
      /reports aren’t available here/,
      'Show everyone’s reports',
      'onClearSkater',
    ],
    ['search-empty', /No reports mention that/, 'Clear search', 'onClearSearch'],
    [
      'search-on-page',
      /No matching reports on this page of the search/,
      'Clear search',
      'onClearSearch',
    ],
    [
      'no-weather-data',
      /No weather data yet this season/,
      'Turn off the weather filter',
      'onWeatherOff',
    ],
    [
      'no-lake-match',
      /No lake matches that weather yet/,
      'Turn off the weather filter',
      'onWeatherOff',
    ],
    [
      'nothing-on-page',
      /Load more to keep looking further back/,
      'Clear all filters',
      'onClearFilters',
    ],
    [
      'nothing-matches',
      /No reports this season match these filters/,
      'Clear all filters',
      'onClearFilters',
    ],
    ['no-reports', /^No reports yet\. They show up here/, 'Open the map', 'onOpenMap'],
  ] as const)('%s says so, with its way out', (state, line, action, handler) => {
    const props = feedProps({ state, canLoadMore: true });
    render(<FeedColumn {...props} />);
    expect(screen.getByText(line)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: action }));
    expect(props[handler]).toHaveBeenCalled();
  });

  it.each(['nothing-on-page', 'search-on-page'] as const)(
    '%s offers Load more, since it can look further back',
    (state) => {
      const props = feedProps({ state, canLoadMore: true });
      render(<FeedColumn {...props} />);
      fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
      expect(props.onLoadMore).toHaveBeenCalled();
    },
  );

  it('fills an empty season with recent cold weather (4.10), or says there is none (4.18)', () => {
    const props = feedProps({ state: 'no-reports', recentCold: [MATCH] });
    const { rerender } = render(<FeedColumn {...props} />);
    expect(screen.getByRole('heading', { name: 'Recent cold weather' })).toBeInTheDocument();
    expect(screen.getByText('3 nights below 20°F')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /Smith Pond/ }));
    expect(props.onOpenLake).toHaveBeenCalledWith('wb2', null);
    rerender(<FeedColumn {...props} recentCold={[]} />);
    expect(screen.getByText(/no lake has had a run of cold nights/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Recent cold weather' })).toBeNull();
  });
});

describe('WeatherMatchCard', () => {
  it('links the lake, or the bay the match was read at', () => {
    expect(weatherMatchHref({ waterBodyId: 'wb 1', focusSubAreaId: null })).toBe('/water/wb%201');
    expect(weatherMatchHref({ waterBodyId: 'wb1', focusSubAreaId: 's1' })).toBe(
      '/water/wb1?sub=s1',
    );
  });

  it('names the weather, never the ice, with the hike-in, the star and the caveat', () => {
    const onOpen = vi.fn();
    render(
      <WeatherMatchCard
        data={{
          ...MATCH,
          isFavorite: true,
          oneSampleForALargeBody: true,
          otherBayNames: ['Shelburne Bay'],
        }}
        now={NOW}
        onOpen={onOpen}
      />,
    );
    const card = screen.getByRole('link');
    expect(card).toHaveAttribute('href', '/water/wb2');
    expect(within(card).getByText('Weather match')).toBeInTheDocument();
    expect(within(card).getByRole('img', { name: 'Favorite' })).toBeInTheDocument();
    expect(within(card).getByText('Hike-in')).toBeInTheDocument();
    expect(within(card).getByText(/one point near the middle/)).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/safe|skateable|good to go/i);
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith('wb2', null);
  });
});

describe('RecommendedStrip', () => {
  it('is absent with nothing to recommend', () => {
    const { container } = render(
      <RecommendedStrip bundles={[]} now={NOW} reportHref={String} onOpenReport={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
    render(
      <RecommendedStrip bundles={undefined} now={NOW} reportHref={String} onOpenReport={vi.fn()} />,
    );
  });

  it('labels itself a filter-breaker and opens the newest report of each lake', () => {
    const onOpen = vi.fn();
    render(
      <RecommendedStrip
        bundles={[
          {
            waterBodyId: 'wb1',
            cards: [
              { ...REPORT, silhouette: CARD_PAT.silhouette },
              { ...REPORT, reportId: 'rep2' },
            ],
          },
          { waterBodyId: 'wb9', cards: [] },
        ]}
        now={NOW}
        reportHref={(id) => `/latest?report=${id}`}
        onOpenReport={onOpen}
      />,
    );
    expect(screen.getByText(/outside your usual filters/)).toBeInTheDocument();
    const card = screen.getByRole('link', {
      name: /^Recommended: Mascoma Lake, 2 reports · Great · Today/,
    });
    expect(card).toHaveAttribute('href', '/latest?report=rep1');
    expect(within(card).getByRole('img', { name: 'Favorite' })).toBeInTheDocument();
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith('rep1');
  });

  it('opens every report a lake counts — the second is gone from the feed, so it lives here', () => {
    const onOpen = vi.fn();
    const second = {
      ...REPORT,
      reportId: 'rep2',
      skateEndTime: NOW - 5 * 60 * 60 * 1000,
      author: { username: 'mjones', displayName: 'Morgan Jones' },
    };
    render(
      <RecommendedStrip
        bundles={[{ waterBodyId: 'wb1', cards: [REPORT, second] }]}
        now={NOW}
        reportHref={(id) => `/latest?report=${id}`}
        onOpenReport={onOpen}
      />,
    );
    expect(
      screen.getByRole('link', { name: /^Recommended: Mascoma Lake, 2 reports/ }),
    ).toHaveAttribute('href', '/latest?report=rep1');
    const other = screen.getByRole('link', { name: 'Also from Morgan Jones · 5 h' });
    expect(other).toHaveAttribute('href', '/latest?report=rep2');
    expect(other).toHaveClass('ph-no-capture');
    expect(within(other).getByText('Morgan Jones')).toHaveClass('ph-no-capture');
    fireEvent.click(other);
    expect(onOpen).toHaveBeenCalledWith('rep2');
    // One link per counted report, never a dropped one.
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });

  it('names the hazards marked there on the card, on each other report, and to a screen reader', () => {
    render(
      <RecommendedStrip
        bundles={[
          {
            waterBodyId: 'wb1',
            cards: [
              { ...REPORT, hazardTypes: ['open_water'] },
              { ...REPORT, reportId: 'rep2', hazardTypes: ['wet_crack'] },
            ],
          },
        ]}
        now={NOW}
        reportHref={String}
        onOpenReport={vi.fn()}
      />,
    );
    const card = screen.getByRole('link', { name: /^Recommended.*Open water \/ lead/ });
    expect(within(card).getByText('Open water / lead')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /^Also from.*Wet \/ working crack/ }),
    ).toBeInTheDocument();
  });

  it('marks thin ice on the card and on each of the lake’s other reports', () => {
    const thinIce = { underTwo: true, throughout: true, found: '1.5″' };
    render(
      <RecommendedStrip
        bundles={[
          {
            waterBodyId: 'wb1',
            cards: [
              { ...REPORT, thinIce },
              {
                ...REPORT,
                reportId: 'rep2',
                thinIce: { underTwo: false, throughout: false, found: '2″' },
              },
            ],
          },
        ]}
        now={NOW}
        reportHref={String}
        onOpenReport={vi.fn()}
      />,
    );
    const card = screen.getByRole('link', { name: /^Recommended: .*\. Thin ice: 1\.5″$/ });
    expect(within(card).getByText('Thin ice: 1.5″')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Also from .*Thin ice: 2″$/ })).toBeInTheDocument();
  });

  it('marks a report where someone went through, on the card and the lake’s others', () => {
    const thinIce = { underTwo: true, throughout: true, found: '1.5″' };
    render(
      <RecommendedStrip
        bundles={[
          {
            waterBodyId: 'wb1',
            cards: [
              { ...REPORT, thinIce, wentThrough: true },
              { ...REPORT, reportId: 'rep2', wentThrough: true },
            ],
          },
        ]}
        now={NOW}
        reportHref={String}
        onOpenReport={vi.fn()}
      />,
    );
    expect(
      screen.getByRole('link', {
        name: /^Recommended: .*\. Went through the ice\. Thin ice: 1\.5″$/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /^Also from .*Went through the ice$/ }),
    ).toBeInTheDocument();
  });

  it('says one report, and leaves out a quality it was not given', () => {
    render(
      <RecommendedStrip
        bundles={[
          {
            waterBodyId: 'wb1',
            cards: [
              { ...REPORT, skateQuality: undefined, isFavorite: false } as unknown as FeedCardData,
            ],
          },
        ]}
        now={NOW}
        reportHref={String}
        onOpenReport={vi.fn()}
      />,
    );
    expect(
      screen.getByRole('link', { name: 'Recommended: Mascoma Lake, 1 report · Today' }),
    ).toBeInTheDocument();
  });
});

describe('WantedColumn', () => {
  const place = {
    key: 'w1|Mascoma North',
    bountyId: 'b1',
    place: 'Mascoma North',
    lake: 'Mascoma Lake',
    count: 3,
    firstAsker: { displayName: 'Rob Tremblay' },
    expiresAt: NOW + 5 * 24 * HOUR + 60_000,
    answered: 0,
  };

  it('is absent entirely when nobody wants a look (4.17)', () => {
    const { container, rerender } = render(
      <WantedColumn places={[]} now={NOW} onOpenBounty={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(<WantedColumn places={undefined} now={NOW} onOpenBounty={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('says so instead when it has a pane to itself, but not before the answer is in', () => {
    const { container, rerender } = render(
      <WantedColumn places={undefined} now={NOW} onOpenBounty={vi.fn()} ownPane />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(<WantedColumn places={[]} now={NOW} onOpenBounty={vi.fn()} ownPane />);
    expect(screen.getByRole('region', { name: 'Wanted near you' })).toHaveTextContent(
      'Nobody’s asking for a report right now.',
    );
  });

  it('takes one line a place over the feed, each opening its bounty', () => {
    const onOpen = vi.fn();
    render(
      <WantedColumn
        places={[place, { ...place, key: 'k2', bountyId: 'b2', lake: null, count: 1 }]}
        now={NOW}
        onOpenBounty={onOpen}
        compact
      />,
    );
    const lines = screen.getAllByRole('button', {
      name: 'Open the bounty at Mascoma North on the map',
    });
    expect(lines.map((l) => l.textContent)).toEqual([
      'Mascoma North · Mascoma Lake3 open bounties',
      'Mascoma North1 open bounty',
    ]);
    fireEvent.click(lines[1] as HTMLElement);
    expect(onOpen).toHaveBeenCalledWith('b2');
  });

  it('draws a place with its asks, who asked first, and opens the bounty (4.16)', () => {
    const onOpen = vi.fn();
    render(
      <WantedColumn
        places={[
          {
            ...place,
            firstAsker: { displayName: 'Rob Tremblay', profileImageUrl: 'https://img/rt.jpg' },
          },
          {
            ...place,
            key: 'k2',
            bountyId: 'b2',
            place: 'Crystal Lake',
            lake: null,
            count: 1,
            firstAsker: null,
          },
        ]}
        now={NOW}
        onOpenBounty={onOpen}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Wanted near you' })).toBeInTheDocument();
    expect(screen.getByText('open bounties', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Rob Tremblay')).toBeInTheDocument();
    expect(screen.getAllByText('Expires in 5 days · No reports yet')).toHaveLength(2);
    expect(screen.getByText(/open\s+bounty$/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Open the bounty at Mascoma North on the map' }),
    );
    expect(onOpen).toHaveBeenCalledWith('b1');
  });
});

describe('MapBanner', () => {
  it('says what the map dims by, goes back, and clears the weather', () => {
    const onBack = vi.fn();
    const onClear = vi.fn();
    const { rerender } = render(
      <MapBanner
        line="Showing lakes with 3+ nights below 20°F"
        weatherOn
        onBack={onBack}
        onClearWeather={onClear}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Showing lakes with 3+ nights below 20°F');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Latest' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onBack).toHaveBeenCalled();
    expect(onClear).toHaveBeenCalled();
    rerender(<MapBanner line="x" weatherOn={false} onBack={onBack} onClearWeather={onClear} />);
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });
});

describe('LatestFrame', () => {
  const original = window.matchMedia;
  /** Only this width's media query answers `true` (none: `xl`, which jsdom's own 1024 px isn't). */
  function setWidth(query: string | null) {
    window.matchMedia = ((asked: string) => ({
      matches: asked === query,
      media: asked,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
  }
  beforeEach(() => setWidth(null));
  afterEach(() => {
    window.matchMedia = original;
  });

  it('leads with an accident at every width: over Recommended, or atop the feed (D503)', () => {
    for (const width of [null, MID_QUERY, PHONE_QUERY]) {
      setWidth(width);
      const { unmount } = render(
        <LatestFrame
          filters={<p>f</p>}
          feed={<p>the feed</p>}
          accidents={<p>someone went through</p>}
          recommended={<p>recommended</p>}
          aside={<p>wanted</p>}
        />,
      );
      const where =
        width === null
          ? screen.getByRole('complementary', { name: 'Recommended and wanted' })
          : screen.getByRole('region', { name: 'Latest' });
      const first = within(where).getByText('someone went through');
      expect(screen.getAllByText('someone went through')).toHaveLength(1);
      for (const later of ['the feed', 'recommended', 'wanted']) {
        const node = within(where).queryByText(later);
        if (node === null) continue;
        expect(first.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      unmount();
    }
  });

  it('lays out three named columns, and makes the feed inert under an open report', () => {
    const { rerender } = render(
      <LatestFrame
        filters={<p>f</p>}
        feed={<button type="button">in the feed</button>}
        aside={<p>a</p>}
      />,
    );
    expect(screen.getByRole('complementary', { name: 'Filters' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Latest' })).toBeInTheDocument();
    expect(
      screen.getByRole('complementary', { name: 'Recommended and wanted' }),
    ).toBeInTheDocument();
    const column = screen.getByRole('region', { name: 'Latest' });
    expect(column).not.toHaveAttribute('inert');
    rerender(
      <LatestFrame
        filters={<p>f</p>}
        feed={<button type="button">in the feed</button>}
        aside={<p>a</p>}
        report={<p>the card</p>}
      />,
    );
    expect(screen.getByLabelText('Latest')).toBe(column);
    expect(column).toHaveAttribute('inert');
    // The drawer hangs off the page's host, beside the columns — never one of the flex row's items.
    const host = document.querySelector('[data-slot="panel-drawer-host"]') as HTMLElement;
    expect(host).toHaveTextContent('the card');
    expect(document.querySelector('[data-slot="latest-page"]')).not.toHaveTextContent('the card');
  });

  function frameAt(query: string | null) {
    setWidth(query);
    render(
      <LatestFrame
        filters={<p>f</p>}
        feed={<p>the feed</p>}
        recommended={<p>the strip</p>}
        aside={<p>wanted</p>}
      />,
    );
    const feed = within(screen.getByRole('region', { name: 'Latest' }));
    /** What leads the feed, in order. */
    const inFeed = ['the strip', 'wanted', 'the feed'].filter((t) => feed.queryByText(t) !== null);
    for (const text of ['the strip', 'wanted']) expect(screen.getAllByText(text)).toHaveLength(1);
    return { inFeed, right: screen.queryByRole('complementary', { name: /anted$/ }) };
  }

  it('never lets the right column take its strips with it (D50): one copy, wherever it shows', () => {
    const wide = frameAt(null);
    expect(wide.inFeed).toEqual(['the feed']);
    expect(wide.right).toHaveAccessibleName('Recommended and wanted');
    cleanup();
    // Between md and xl there's no right column and no phone bar: both lead the feed.
    const mid = frameAt(MID_QUERY);
    expect(mid.inFeed).toEqual(['the strip', 'wanted', 'the feed']);
    expect(mid.right).toBeNull();
    cleanup();
    // On a phone Recommended leads the feed, and Wanted has its own tab.
    const onPhone = frameAt(PHONE_QUERY);
    expect(onPhone.inFeed).toEqual(['the strip', 'the feed']);
    expect(onPhone.right).toHaveAccessibleName('Wanted');
  });

  it('is a region, never a second main: the frame around every page is that', () => {
    render(<LatestFrame filters={<p>f</p>} feed={<p>the feed</p>} aside={<p>a</p>} />);
    expect(screen.queryByRole('main')).toBeNull();
  });
});
