import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useChromeStore } from '@/stores/chromeStore';
import { useSearchStore } from '@/stores/searchStore';

import { convexReact, fakes, resetFakes, router } from './testMocks';

vi.mock('convex/react', () => convexReact);
vi.mock('@tanstack/react-router', () => router);
vi.mock('@clerk/tanstack-react-start', () => ({ useAuth: () => fakes.auth }));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));

import { BOARD_NOON } from '@/test/boardNow';
import { pinBoardClock } from '@/test/pinBoardClock';
import {
  GlobalSearch,
  recentArgs,
  resolvePicks,
  useOpenSearch,
  useSearchOwnerBinding,
} from './GlobalSearch';
import { EmptyNote } from './GlobalSearchView';
import { resetWaterBodyOpenSource, takeWaterBodyOpenSource } from './lake/openSource';

const HOUR = 3_600_000;
const lake = {
  kind: 'body',
  _id: 'w1',
  waterBodyId: 'w1',
  name: 'Mascoma Lake',
  type: 'reservoir',
  states: ['NH'],
};
const bay = {
  kind: 'subArea',
  _id: 's1',
  waterBodyId: 'w1',
  name: 'Mascoma North',
  parentName: 'Mascoma Lake',
  type: 'reservoir',
  states: ['NH'],
};
const person = { userId: 'u1', username: 'mochs', displayName: 'Matt Ochs' };

beforeEach(() => {
  // jsdom has no Web Animations, and a slot waiting for its shape is the kit's skeleton, which shimmers.
  Element.prototype.animate ??= (() => ({ cancel() {}, startTime: 0 })) as never;
  resetFakes();
  localStorage.clear();
  useChromeStore.setState({ overlay: null });
  useSearchStore.setState({ owner: null, recents: [] });
});
afterEach(() => useChromeStore.setState({ overlay: null }));

pinBoardClock();

/** A lake picked by name says so, for its map to go to it even from its own page. */
const CHOSEN = { lakeChosen: expect.any(Number) };

describe('useSearchOwnerBinding', () => {
  it('binds the recents to the signed-in account once Clerk has loaded', () => {
    fakes.auth = { isLoaded: false, isSignedIn: false, userId: null };
    const { rerender } = renderHook(() => useSearchOwnerBinding());
    expect(useSearchStore.getState().owner).toBeNull();
    fakes.auth = { isLoaded: true, isSignedIn: true, userId: 'user_9' };
    rerender();
    expect(useSearchStore.getState().owner).toBe('user_9');
    fakes.auth = { isLoaded: true, isSignedIn: false, userId: null };
    rerender();
    expect(useSearchStore.getState().owner).toBeNull();
    fakes.auth = { isLoaded: true, isSignedIn: true, userId: undefined };
    rerender();
    expect(useSearchStore.getState().owner).toBeNull();
  });
});

describe('useOpenSearch', () => {
  it('opens search once and records where from', () => {
    const { result } = renderHook(() => useOpenSearch());
    act(() => result.current('hotkey'));
    act(() => result.current('top_bar'));
    expect(useChromeStore.getState().overlay).toBe('search');
    expect(fakes.capture).toHaveBeenCalledTimes(1);
    expect(fakes.capture).toHaveBeenCalledWith('search_opened', { surface: 'hotkey' });
  });
});

describe('GlobalSearch', () => {
  it('opens from / and from the field, recording each surface', async () => {
    render(<GlobalSearch />);
    fireEvent.keyDown(document.body, { key: '/' });
    expect(useChromeStore.getState().overlay).toBe('search');
    expect(fakes.capture).toHaveBeenLastCalledWith('search_opened', { surface: 'hotkey' });
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveFocus());
    act(() => useChromeStore.getState().setOverlay(null));
    fireEvent.click(await screen.findByRole('button', { name: 'Search lakes, bays, and skaters' }));
    expect(fakes.capture).toHaveBeenLastCalledWith('search_opened', { surface: 'top_bar' });
  });

  it('searches lakes, bays and skaters, then opens a pick and records it without the text', async () => {
    const now = BOARD_NOON;
    fakes.queries.set('waterBodies:searchByName', [lake, bay]);
    fakes.queries.set('profiles:searchProfiles', [person]);
    fakes.queries.set('reports:recentCardsForBodies', [
      { waterBodyId: 'w1', skateEndTime: now - HOUR, subAreaName: 'Mascoma North' },
    ]);
    act(() => useChromeStore.getState().setOverlay('search'));
    render(<GlobalSearch />);
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'ma' } });
    await screen.findByText('Bays');
    // Asked for each lake's towns and counties, which its row says.
    expect(fakes.calls.find((c) => c.name === 'waterBodies:searchByName')?.args).toEqual({
      query: 'ma',
      limit: 6,
      towns: true,
    });
    expect(fakes.calls.find((c) => c.name === 'reports:recentCardsForBodies')?.args).toEqual({
      waterBodyIds: ['w1'],
    });
    expect(screen.getByText('Lakes')).toBeInTheDocument();
    expect(screen.getByText('Skaters')).toBeInTheDocument();
    expect(screen.getAllByText('1 report today')).toHaveLength(2);

    fireEvent.click(screen.getByRole('option', { name: /Matt Ochs/ }));
    expect(fakes.capture).toHaveBeenLastCalledWith('search_result_opened', {
      result_kind: 'skater',
      rank: 3,
      query_length_bucket: '1-2',
    });
    for (const [, props] of fakes.capture.mock.calls) {
      expect(JSON.stringify(props ?? {})).not.toContain('ma"');
    }
    expect(useSearchStore.getState().recents[0]).toEqual({ kind: 'skater', id: 'mochs' });
    expect(fakes.push).toHaveBeenCalledWith('/u/mochs');
    expect(useChromeStore.getState().overlay).toBeNull();
  });

  it('a lake picked from search arrives counted as a search, and a skater pick labels no lake', async () => {
    resetWaterBodyOpenSource();
    fakes.queries.set('waterBodies:searchByName', [lake]);
    fakes.queries.set('profiles:searchProfiles', [person]);
    fakes.queries.set('reports:recentCardsForBodies', []);
    act(() => useChromeStore.getState().setOverlay('search'));
    const { unmount } = render(<GlobalSearch />);
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'ma' } });
    fireEvent.click(await screen.findByRole('option', { name: /Mascoma Lake/ }));
    expect(fakes.push).toHaveBeenLastCalledWith('/water/w1', CHOSEN);
    expect(takeWaterBodyOpenSource('/water/w1', { entryPath: null })).toBe('search');
    unmount();

    act(() => useChromeStore.getState().setOverlay('search'));
    render(<GlobalSearch />);
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'ma' } });
    fireEvent.click(await screen.findByRole('option', { name: /Matt Ochs/ }));
    expect(takeWaterBodyOpenSource('/water/w1', { entryPath: null })).toBe('map');
  });

  it('tells a finger to tap the water it can’t find', async () => {
    const wasMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      ...wasMedia(query),
      matches: query === '(pointer: coarse)',
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as typeof window.matchMedia;
    render(<EmptyNote noResultsFor="mud pond" loading={false} />);
    expect(screen.getByText(/Tap it on the Explore map/)).toBeInTheDocument();
    window.matchMedia = wasMedia;
  });

  it('says so when nothing matches, once per query, and never sends the text', async () => {
    fakes.queries.set('waterBodies:searchByName', []);
    fakes.queries.set('profiles:searchProfiles', []);
    act(() => useChromeStore.getState().setOverlay('search'));
    render(<GlobalSearch />);
    const box = await screen.findByRole('combobox');
    fireEvent.change(box, { target: { value: 'mud pond' } });
    await screen.findByText(/No lakes, bays, or skaters match “mud pond”/);
    expect(screen.getByText(/Click it on the Explore map/)).toBeInTheDocument();

    // ⚠ **The plate is a render; the event is an effect, so it lands a commit later.** And
    // `findBy*` turns the act environment *off* for the wait (Testing Library's `asyncWrapper`),
    // so the debounce's state update commits outside `act`: React then flushes passive effects in
    // its own scheduler task, which the one `setTimeout(0)` drain that follows the wait is not
    // guaranteed to outlast. Asserting the capture straight after the text is therefore a race
    // against React's flush — green on a quiet machine, red under a full-suite load, which is how
    // it turned CI red with nothing to do with the code under review (#104).
    const sent = () => fakes.capture.mock.calls.filter(([name]) => name === 'search_no_results');
    await waitFor(() => expect(sent()).toHaveLength(1));
    // Once per *query*: the effect keys on the term, so further renders of the same one send
    // nothing. Trailing space, so the text changes while the trimmed query does not.
    fireEvent.change(box, { target: { value: 'mud pond ' } });
    await act(async () => {});
    expect(sent()).toEqual([['search_no_results', { query_length_bucket: '6-11' }]]);
  });

  it('draws each lake’s and bay’s shape once it is answered, shows it loading until then, and pins one with none', async () => {
    const shape = {
      rings: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
        ],
      ],
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
    };
    const pond = { ...lake, _id: 'w2', waterBodyId: 'w2', name: 'Mascoma Pond' };
    const marsh = { ...lake, _id: 'w3', waterBodyId: 'w3', name: 'Mascoma Marsh' };
    type Asked = { hits: { kind: string; id: string }[] };
    let answering = false;
    fakes.queries.set('waterBodies:searchByName', (args: { query: string }) =>
      args.query === 'mas' ? [lake, pond, bay] : args.query === 'masc' ? [lake, marsh] : undefined,
    );
    fakes.queries.set('profiles:searchProfiles', []);
    fakes.queries.set('reports:recentCardsForBodies', []);
    // The pond has no shape to draw; the marsh's is never answered.
    fakes.queries.set('search:hitOutlines', (args: Asked) =>
      answering && !args.hits.some((h) => h.id === 'w3')
        ? args.hits.map((h) => (h.id === 'w2' ? null : shape))
        : undefined,
    );
    const slots = (name: string) => document.querySelectorAll(`[data-slot="${name}"]`).length;
    act(() => useChromeStore.getState().setOverlay('search'));
    const { rerender } = render(<GlobalSearch />);
    const box = await screen.findByRole('combobox');
    fireEvent.change(box, { target: { value: 'mas' } });
    await screen.findByRole('option', { name: /Mascoma Pond/ });
    // One read for the lot, by kind and id, signed in or not.
    expect(fakes.calls.find((c) => c.name === 'search:hitOutlines')?.args).toEqual({
      hits: [
        { kind: 'sub_area', id: 's1' },
        { kind: 'water_body', id: 'w1' },
        { kind: 'water_body', id: 'w2' },
      ],
    });
    expect(slots('global-search-mark-wait')).toBe(3);
    expect(slots('global-search-pin')).toBe(0);

    answering = true;
    rerender(<GlobalSearch />);
    expect(slots('global-search-outline')).toBe(2);
    expect(slots('global-search-pin')).toBe(1);
    expect(slots('global-search-mark-wait')).toBe(0);
    // Each answer is on its own row: the pin is the pond's, whatever order they were asked in.
    const mark = (name: RegExp) => screen.getByRole('option', { name }).firstElementChild;
    expect(mark(/^Mascoma Pond/)).toHaveAttribute('data-slot', 'global-search-pin');
    expect(mark(/^Mascoma Lake/)).toHaveAttribute('data-slot', 'global-search-outline');
    expect(mark(/^Mascoma North/)).toHaveAttribute('data-slot', 'global-search-outline');
    // The shape has nearly the row's height.
    expect(document.querySelector('[data-slot="global-search-outline"]')).toHaveAttribute(
      'viewBox',
      '0 0 44 40',
    );

    // Another letter: the lake still listed keeps its shape while the new hit's is fetched.
    fireEvent.change(box, { target: { value: 'masc' } });
    await screen.findByRole('option', { name: /Mascoma Marsh/ });
    expect(slots('global-search-outline')).toBe(1);
    expect(slots('global-search-mark-wait')).toBe(1);

    // Closed and opened again, the plate starts from nothing known.
    answering = false;
    act(() => useChromeStore.getState().setOverlay(null));
    act(() => useChromeStore.getState().setOverlay('search'));
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'mas' } });
    await screen.findByRole('option', { name: /Mascoma Pond/ });
    expect(slots('global-search-outline')).toBe(0);
    expect(slots('global-search-mark-wait')).toBe(3);
  });

  it('draws an answer the client still holds when the plate is opened again', async () => {
    // Convex hands back the very same result for a question asked again before the server has
    // dropped it: one array, whichever render asks.
    const held = [
      {
        rings: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        ],
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      },
    ];
    fakes.queries.set('waterBodies:searchByName', [lake]);
    fakes.queries.set('profiles:searchProfiles', []);
    fakes.queries.set('reports:recentCardsForBodies', []);
    fakes.queries.set('search:hitOutlines', held);
    const slots = (name: string) => document.querySelectorAll(`[data-slot="${name}"]`).length;
    act(() => useChromeStore.getState().setOverlay('search'));
    render(<GlobalSearch />);
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'mas' } });
    await screen.findByRole('option', { name: /Mascoma Lake/ });
    expect(slots('global-search-outline')).toBe(1);

    act(() => useChromeStore.getState().setOverlay(null));
    act(() => useChromeStore.getState().setOverlay('search'));
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'mas' } });
    await screen.findByRole('option', { name: /Mascoma Lake/ });
    expect(slots('global-search-outline')).toBe(1);
    expect(slots('global-search-mark-wait')).toBe(0);
  });

  it('keeps the last results up while the next query loads', async () => {
    fakes.queries.set('waterBodies:searchByName', (args: { query: string }) =>
      args.query === 'mas' ? [lake] : undefined,
    );
    fakes.queries.set('profiles:searchProfiles', (args: { query: string }) =>
      args.query === 'mas' ? [] : undefined,
    );
    act(() => useChromeStore.getState().setOverlay('search'));
    render(<GlobalSearch />);
    const box = await screen.findByRole('combobox');
    fireEvent.change(box, { target: { value: 'mas' } });
    await screen.findByText('Lakes');
    fireEvent.change(box, { target: { value: 'masc' } });
    await waitFor(() =>
      expect(fakes.calls.some((c) => (c.args as { query?: string }).query === 'masc')).toBe(true),
    );
    expect(screen.getByText('Lakes')).toBeInTheDocument();
    expect(screen.queryByText(/No lakes, bays/)).toBeNull();
  });

  it.each(['bar', 'phone'] as const)(
    'Enter opens nothing from the last results, then opens the new ones (%s)',
    async (layout) => {
      const sunapee = { ...lake, _id: 'w2', waterBodyId: 'w2', name: 'Lake Sunapee' };
      let answered = false;
      fakes.queries.set('waterBodies:searchByName', (args: { query: string }) =>
        args.query === 'mas' ? [lake] : answered ? [sunapee] : undefined,
      );
      fakes.queries.set('profiles:searchProfiles', []);
      fakes.queries.set('reports:recentCardsForBodies', []);
      act(() => useChromeStore.getState().setOverlay('search'));
      const { rerender } = render(<GlobalSearch layout={layout} />);
      const box = await screen.findByRole('combobox');
      const enter = () => fireEvent.keyDown(box, { key: 'Enter' });
      const highlighted = () => document.querySelector('[role="option"][data-highlighted]');
      fireEvent.change(box, { target: { value: 'mas' } });
      await waitFor(() => expect(highlighted()).toHaveTextContent('Mascoma Lake'));

      // Typed, and not asked yet.
      fireEvent.change(box, { target: { value: 'sunap' } });
      enter();
      // Asked, and not answered yet: the last results are still up.
      await waitFor(() =>
        expect(fakes.calls.some((c) => (c.args as { query?: string }).query === 'sunap')).toBe(
          true,
        ),
      );
      expect(highlighted()).toHaveTextContent('Mascoma Lake');
      enter();
      expect(fakes.push).not.toHaveBeenCalled();
      expect(useChromeStore.getState().overlay).toBe('search');

      answered = true;
      rerender(<GlobalSearch layout={layout} />);
      await waitFor(() => expect(highlighted()).toHaveTextContent('Lake Sunapee'));
      enter();
      expect(fakes.push).toHaveBeenCalledExactlyOnceWith('/water/w2', CHOSEN);
    },
  );

  it.each(['bar', 'phone'] as const)(
    'an arrow pressed over the last results lights nothing in the new ones (%s)',
    async (layout) => {
      const named = (id: string, name: string) => ({ ...lake, _id: id, waterBodyId: id, name });
      const before = [named('w1', 'Mascoma Lake'), named('w2', 'Mascuppic Lake')];
      const after = [named('w3', 'Mascot Pond'), named('w4', 'Mascot Lake')];
      let answered = false;
      fakes.queries.set('waterBodies:searchByName', (args: { query: string }) =>
        args.query === 'mas' ? before : answered ? after : undefined,
      );
      fakes.queries.set('profiles:searchProfiles', []);
      fakes.queries.set('reports:recentCardsForBodies', []);
      act(() => useChromeStore.getState().setOverlay('search'));
      const { rerender } = render(<GlobalSearch layout={layout} />);
      const box = await screen.findByRole('combobox');
      // Typed, as the field tells it from an autofill: that is what puts the light back on row one.
      const type = (value: string) =>
        fireEvent.input(box, { target: { value }, inputType: 'insertText' });
      const press = (key: string) => fireEvent.keyDown(box, { key });
      const highlighted = () => document.querySelector('[role="option"][data-highlighted]');
      type('mas');
      await waitFor(() => expect(highlighted()).toHaveTextContent('Mascoma Lake'));
      press('ArrowDown');
      await waitFor(() => expect(highlighted()).toHaveTextContent('Mascuppic Lake'));

      // Typing on starts again at the first row, and an arrow doesn't leave it for one of the old.
      type('masco');
      await waitFor(() => expect(highlighted()).toHaveTextContent('Mascoma Lake'));
      press('ArrowDown');
      press('ArrowUp');
      press('ArrowDown');
      answered = true;
      rerender(<GlobalSearch layout={layout} />);
      await waitFor(() => expect(highlighted()).toHaveTextContent('Mascot Pond'));
      press('Enter');
      expect(fakes.push).toHaveBeenCalledExactlyOnceWith('/water/w3', CHOSEN);
    },
  );

  it('the mouse over the last results lights nothing in the new ones', async () => {
    const named = (id: string, name: string) => ({ ...lake, _id: id, waterBodyId: id, name });
    let answered = false;
    fakes.queries.set('waterBodies:searchByName', (args: { query: string }) =>
      args.query === 'mas'
        ? [named('w1', 'Mascoma Lake'), named('w2', 'Mascuppic Lake')]
        : answered
          ? [named('w3', 'Mascot Pond'), named('w4', 'Mascot Lake')]
          : undefined,
    );
    fakes.queries.set('profiles:searchProfiles', []);
    fakes.queries.set('reports:recentCardsForBodies', []);
    act(() => useChromeStore.getState().setOverlay('search'));
    const { rerender } = render(<GlobalSearch />);
    const box = await screen.findByRole('combobox');
    const highlighted = () => document.querySelector('[role="option"][data-highlighted]');
    const over = (name: string) => {
      const row = screen.getByRole('option', { name: new RegExp(name) });
      fireEvent.pointerEnter(row, { pointerType: 'mouse' });
      fireEvent.mouseMove(row);
    };
    fireEvent.input(box, { target: { value: 'mas' }, inputType: 'insertText' });
    await waitFor(() => expect(highlighted()).toHaveTextContent('Mascoma Lake'));
    over('Mascuppic Lake');
    await waitFor(() => expect(highlighted()).toHaveTextContent('Mascuppic Lake'));
    fireEvent.input(box, { target: { value: 'masco' }, inputType: 'insertText' });
    await waitFor(() => expect(highlighted()).toHaveTextContent('Mascoma Lake'));
    over('Mascuppic Lake');
    answered = true;
    rerender(<GlobalSearch />);
    await waitFor(() => expect(highlighted()).toHaveTextContent('Mascot Pond'));
  });

  it('Enter opens nothing from results the field was just emptied of', async () => {
    fakes.queries.set('waterBodies:searchByName', [lake]);
    fakes.queries.set('profiles:searchProfiles', []);
    fakes.queries.set('reports:recentCardsForBodies', []);
    act(() => useChromeStore.getState().setOverlay('search'));
    render(<GlobalSearch />);
    const box = await screen.findByRole('combobox');
    fireEvent.change(box, { target: { value: 'mas' } });
    await screen.findByText('Lakes');
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(fakes.push).not.toHaveBeenCalled();
    expect(useChromeStore.getState().overlay).toBe('search');
  });

  it('shows the recents with no query, resolved in one read', async () => {
    useSearchStore.setState({
      owner: 'user_1',
      recents: [
        { kind: 'water_body', id: 'w1' },
        { kind: 'sub_area', id: 'w1/s1' },
        { kind: 'skater', id: 'placasse' },
      ],
    });
    fakes.queries.set('search:resolveRecents', [
      {
        kind: 'water_body',
        id: 'w1',
        waterBodyId: 'w1',
        name: 'Mascoma Lake',
        type: 'reservoir',
        states: ['NH'],
        towns: ['Enfield', 'Lebanon'],
        counties: ['Grafton County'],
        surfaceAreaSqM: 1143 * 4046.8564224,
      },
      {
        kind: 'sub_area',
        id: 's1',
        waterBodyId: 'w1',
        name: 'Mascoma North',
        parentName: 'Mascoma Lake',
        outline: {
          rings: [
            [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 0],
            ],
          ],
          bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        },
      },
      {
        kind: 'skater',
        id: 'placasse',
        username: 'placasse',
        displayName: 'Pat Lacasse',
        trustClass: 'new',
      },
    ]);
    act(() => useChromeStore.getState().setOverlay('search'));
    render(<GlobalSearch />);
    await screen.findByText('Recent');
    expect(screen.getByText('Mascoma North')).toBeInTheDocument();
    expect(screen.getByText('@placasse')).toBeInTheDocument();
    // A recent bay draws the shape its read brought; the lake here was sent none, and has a pin.
    const mark = (name: RegExp) => screen.getByRole('option', { name }).firstElementChild;
    expect(mark(/^Mascoma North/)).toHaveAttribute('data-slot', 'global-search-outline');
    expect(mark(/^Mascoma Lake/)).toHaveAttribute('data-slot', 'global-search-pin');
    // A recent lake reads as its search hit did: where it is, how big, and what it is apart.
    const sub = screen.getByText('Enfield and Lebanon').parentElement as HTMLElement;
    expect(sub).toHaveTextContent('Enfield and Lebanon, NH · 1,143 acres · Reservoir');
    expect(sub.querySelector('[data-slot="global-search-sub-keep"]')).toHaveTextContent(
      ', NH · 1,143 acres',
    );
    expect(sub.querySelector('[data-slot="global-search-sub-wide"]')).toHaveTextContent(
      '· Reservoir',
    );
    // One call for every pick; a bay goes by its own sub-area id.
    expect(fakes.calls.filter((c) => c.name === 'search:resolveRecents')[0]?.args).toEqual({
      picks: [
        { kind: 'water_body', id: 'w1' },
        { kind: 'sub_area', id: 's1' },
        { kind: 'skater', id: 'placasse' },
      ],
    });
    expect(fakes.calls.some((c) => c.name === 'waterBodies:get')).toBe(false);
    fireEvent.click(screen.getByText('Mascoma North'));
    expect(fakes.push).toHaveBeenCalledWith('/water/w1?sub=s1', CHOSEN);
    // A Recent pick is not a search: it reports no query length.
    expect(fakes.capture).toHaveBeenLastCalledWith('search_result_opened', {
      result_kind: 'sub_area',
      rank: 2,
      query_length_bucket: 'recent',
    });
  });

  describe.each(['bar', 'phone'] as const)('over the recents (%s)', (layout) => {
    const open = async () => {
      useSearchStore.setState({
        owner: 'user_1',
        recents: [
          { kind: 'water_body', id: 'w1' },
          { kind: 'water_body', id: 'w2' },
        ],
      });
      const row = (id: string, name: string) => ({ ...lake, kind: 'water_body', id, name });
      fakes.queries.set('search:resolveRecents', [
        { ...row('w1', 'Mascoma Lake'), waterBodyId: 'w1' },
        { ...row('w2', 'Lake Sunapee'), waterBodyId: 'w2' },
      ]);
      act(() => useChromeStore.getState().setOverlay('search'));
      render(<GlobalSearch layout={layout} />);
      const box = await screen.findByRole('combobox');
      await waitFor(() => expect(highlighted()).toHaveTextContent('Mascoma Lake'));
      return { box, press: (key: string) => fireEvent.keyDown(box, { key }) };
    };
    const highlighted = () => document.querySelector('[role="option"][data-highlighted]');
    // One letter asks nothing, so the recents stay up under it, once the field has rested.
    const typeOne = async (box: HTMLElement) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        fireEvent.input(box, { target: { value: 's' }, inputType: 'insertText' });
        act(() => void vi.advanceTimersByTime(1_000));
      } finally {
        vi.useRealTimers();
      }
      expect(screen.getByText('Recent')).toBeInTheDocument();
    };

    it('Enter and the arrows do nothing in the field with one letter typed', async () => {
      const { box, press } = await open();
      await typeOne(box);
      press('Enter');
      press('ArrowDown');
      expect(highlighted()).toHaveTextContent('Mascoma Lake');
      press('Enter');
      expect(fakes.push).not.toHaveBeenCalled();
      expect(useChromeStore.getState().overlay).toBe('search');
    });

    it('no row reads as chosen, and the foot offers no key for one, until Enter would open one', async () => {
      const { box } = await open();
      const litLook = () =>
        document.querySelectorAll('[role="option"].data-highlighted\\:bg-raise');
      const foot = () => screen.queryByText('Open')?.closest('.invisible') ?? null;
      expect(litLook()).toHaveLength(2);
      expect(box).toHaveAttribute('aria-activedescendant');
      expect(foot()).toBeNull();
      await typeOne(box);
      expect(litLook()).toHaveLength(0);
      expect(box).not.toHaveAttribute('aria-activedescendant');
      // The hints keep their room, so Esc doesn't move; the phone's search has no foot.
      if (layout === 'bar') expect(foot()).toContainElement(screen.getByText('Move'));
      else expect(screen.queryByText('Open')).toBeNull();
      // Two letters ask, and the recents stay up under them until the answer lands.
      fireEvent.input(box, { target: { value: 'su' }, inputType: 'insertText' });
      expect(litLook()).toHaveLength(0);
      fakes.queries.set('waterBodies:searchByName', [lake]);
      fakes.queries.set('profiles:searchProfiles', []);
      fakes.queries.set('reports:recentCardsForBodies', []);
      await screen.findByText('Lakes');
      expect(litLook()).toHaveLength(1);
      expect(box).toHaveAttribute('aria-activedescendant');
      expect(foot()).toBeNull();
    });

    it('a press on a row still opens it with one letter typed', async () => {
      const { box } = await open();
      await typeOne(box);
      fireEvent.click(screen.getByRole('option', { name: /Sunapee/ }));
      expect(fakes.push).toHaveBeenCalledExactlyOnceWith('/water/w2', CHOSEN);
    });

    it('one opened while two letters are being asked about is still a recent, not a result', async () => {
      const { box } = await open();
      fireEvent.input(box, { target: { value: 'su' }, inputType: 'insertText' });
      await waitFor(() =>
        expect(fakes.calls.some((c) => c.name === 'waterBodies:searchByName')).toBe(true),
      );
      fireEvent.click(screen.getByRole('option', { name: /Sunapee/ }));
      expect(fakes.capture).toHaveBeenLastCalledWith(
        'search_result_opened',
        expect.objectContaining({ query_length_bucket: 'recent' }),
      );
    });

    it('Enter in the empty field opens the lit one, and the arrows move it', async () => {
      const { press } = await open();
      press('ArrowDown');
      await waitFor(() => expect(highlighted()).toHaveTextContent('Lake Sunapee'));
      press('Enter');
      expect(fakes.push).toHaveBeenCalledExactlyOnceWith('/water/w2', CHOSEN);
    });
  });

  it('prompts for a name when there are no recents yet', async () => {
    act(() => useChromeStore.getState().setOverlay('search'));
    render(<GlobalSearch />);
    expect(
      await screen.findByText('Type the name of a lake, a bay, or a skater.'),
    ).toBeInTheDocument();
  });
});

describe('recentArgs and resolvePicks', () => {
  it('sends a bay by its sub-area id and leaves out a pair that no longer parses', () => {
    const { sent, args } = recentArgs([
      { kind: 'water_body', id: 'w1' },
      { kind: 'sub_area', id: 'broken' },
      { kind: 'sub_area', id: 'w1/s1' },
      { kind: 'skater', id: 'kd' },
    ]);
    expect(sent.map((p) => p.id)).toEqual(['w1', 'w1/s1', 'kd']);
    expect(args).toEqual([
      { kind: 'water_body', id: 'w1' },
      { kind: 'sub_area', id: 's1' },
      { kind: 'skater', id: 'kd' },
    ]);
  });

  it('resolves the rows in the order sent, and drops a null or a mismatch', () => {
    const sent = [
      { kind: 'water_body', id: 'w1' },
      { kind: 'water_body', id: 'gone' },
      { kind: 'sub_area', id: 'w1/s1' },
      { kind: 'skater', id: 'kd' },
      { kind: 'skater', id: 'photo' },
      { kind: 'skater', id: 'odd' },
    ] as const;
    const outline = { rings: [], bbox: [0, 0, 1, 1] } as never;
    const resolved = resolvePicks(sent, [
      {
        kind: 'water_body',
        id: 'w1',
        waterBodyId: 'w1',
        name: 'Mascoma Lake',
        type: 'reservoir',
        states: [],
        towns: ['Enfield'],
        counties: ['Grafton County'],
        surfaceAreaSqM: 40_000,
        inactive: true,
        outline,
      },
      null,
      {
        kind: 'sub_area',
        id: 's1',
        waterBodyId: 'w1',
        name: 'Mascoma North',
        parentName: 'Mascoma Lake',
        outline,
      },
      { kind: 'skater', id: 'kd', username: 'kd', displayName: 'Kate Donovan', trustClass: 'new' },
      {
        kind: 'skater',
        id: 'photo',
        username: 'photo',
        displayName: 'P',
        profileImageUrl: 'https://x/p.png',
        trustClass: 'new',
      },
      { kind: 'sub_area', id: 'x', waterBodyId: 'w1', name: 'X', parentName: 'Y' },
    ]);
    expect([...resolved.keys()]).toEqual([
      'water_body:w1',
      'sub_area:w1/s1',
      'skater:kd',
      'skater:photo',
    ]);
    expect(resolved.get('water_body:w1')).toEqual({
      kind: 'water_body',
      name: 'Mascoma Lake',
      type: 'reservoir',
      states: [],
      towns: ['Enfield'],
      counties: ['Grafton County'],
      surfaceAreaSqM: 40_000,
      inactive: true,
      outline,
    });
    // A bay's outline comes with it too, so its recent row draws its shape.
    expect(resolved.get('sub_area:w1/s1')).toEqual({
      kind: 'sub_area',
      name: 'Mascoma North',
      parentName: 'Mascoma Lake',
      outline,
    });
    expect(resolved.get('skater:photo')).toMatchObject({ imageUrl: 'https://x/p.png' });
    expect(resolvePicks(sent, undefined).size).toBe(0);
  });
});
