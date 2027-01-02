import {
  type DraftPhoto,
  dayStartOf,
  emptySheet,
  endTimeRow,
  endTimesOverTheDay,
  freshnessRefusal,
  LOCATE_GIVE_UP_MS,
  openPostSheet,
  type PostSheet,
  type SheetReport,
  SKATE_WINDOW_WORDS,
  sectionSummary,
  selectedValues,
  sheetReducer,
  startTimeChips,
  sunTimes,
} from '@skating/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSheet, useSheet } from '@/lib/sheetStore';
import { installFakeStore, reloadPage, stubObjectUrls } from '@/lib/sheetStore.fixtures';
import { UnitsProvider } from '@/lib/units';
import { BOARD_NOW_NH } from '@/test/boardNow';
import { DayCalendar } from './DayCalendar';
import { EndTimePanel } from './EndTimePanel';
import { LakeNameSearch, NAME_SEARCH_DEBOUNCE_MS } from './LakeNameSearch';
import { REMOVE_PHOTO_HINT, SheetWords, titleHint } from './SheetWords';
import { ReportHazardButton, SheetSlotsProvider } from './sheetSlots';
import { WhichLakeCards } from './WhichLakeCards';
import { NUDGE_ADD, NUDGE_ADDED, NUDGE_DEBOUNCE_MS } from './WritingNudges';
import { whenWords } from './whenWords';

vi.mock('@/components/photoPipeline', () => import('@/lib/sheetPhotoPipeline.fake'));

const h = vi.hoisted(() => ({
  capture: vi.fn(),
  queries: new Map<string, unknown>(),
  /** The one-off lookup, as `useConvex().query`. */
  lookup: vi.fn(),
  toast: vi.fn(),
  phone: false,
}));
vi.mock('./sheetLayout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./sheetLayout')>()),
  useSheetPhone: () => h.phone,
}));
vi.mock('@/lib/analytics', () => ({ useAnalytics: () => ({ capture: h.capture }) }));
vi.mock('@/components/kit/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/kit/toast')>()),
  toast: h.toast,
}));
vi.mock('convex/react', () => ({
  useConvex: () => ({ query: h.lookup }),
  // Signed in: the gated reads (B07-2) ask at once.
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQuery: (ref: unknown, args: unknown) => {
    if (args === 'skip') return undefined;
    const answer = h.queries.get(getFunctionName(ref as never));
    return typeof answer === 'function' ? answer(args) : answer;
  },
}));

const NH = 'America/New_York';
const NOW = BOARD_NOW_NH;
let seq = 0;
const mint = () => `s-${++seq}`;

beforeEach(() => {
  window.localStorage.clear();
  stubObjectUrls();
  installFakeStore();
  reloadPage('user_1');
  h.capture.mockReset();
  h.queries.clear();
  h.phone = false;
});

describe('DayCalendar (5.6/5.7)', () => {
  function Harness({ onPick }: { onPick: (ms: number) => void }) {
    const [day, setDay] = useState(dayStartOf(NOW, NH));
    return (
      <DayCalendar
        dayStartMs={day}
        nowMs={NOW}
        timeZone={NH}
        onPick={(d) => {
          setDay(d.startMs);
          onPick(d.startMs);
        }}
      />
    );
  }

  it('opens two rows with only the last 7 days live, and picks one', async () => {
    const picked = vi.fn();
    render(<Harness onPick={picked} />);
    const chip = screen.getByRole('button', { name: /Today · Sat, Jan 16/ });
    fireEvent.click(chip);
    const days = within(
      await screen.findByRole('group', { name: 'Which day was it?' }),
    ).getAllByRole('button');
    expect(days).toHaveLength(14);
    expect(days.filter((d) => !(d as HTMLButtonElement).disabled)).toHaveLength(8);
    expect(screen.getByText('January 2027')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thursday, January 14' }));
    expect(picked).toHaveBeenCalledWith(dayStartOf(Date.UTC(2027, 0, 14, 15), NH));
    expect(await screen.findByRole('button', { name: /^Thu, Jan 14/ })).toBeInTheDocument();
  });

  it('refuses a day outside the window', async () => {
    render(<Harness onPick={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Today/ }));
    expect(await screen.findByRole('button', { name: 'Friday, January 8' })).toBeDisabled();
  });

  it('agrees with the ladder the server rule allows', () => {
    const row = endTimeRow({ openedAtMs: NOW, nowMs: NOW, timeZone: NH, sun: null });
    expect(row.pickerMinMs).toBe(NOW - 7 * 24 * 3600_000);
  });
});

describe('the title’s hint', () => {
  const at = (bodyName?: string, ms?: number) => {
    const report = openPostSheet('body', {}, NOW, () => 'r').reports[0] as SheetReport;
    const sheet =
      ms === undefined
        ? report.sheet
        : sheetReducer(report.sheet, {
            type: 'select',
            field: 'endTime',
            key: 'chosen',
            value: { ms, precision: 'minute' },
          });
    return { ...report, sheet, ...(bodyName === undefined ? {} : { bodyName }) };
  };

  it('names the report’s own lake, and its day there once that’s known', () => {
    expect(titleHint([at('Caspian Lake')], 'America/New_York')).toBe('Title — Caspian Lake');
    // 11 PM on the 16th there, already the 17th in UTC.
    const late = Date.UTC(2027, 0, 17, 4);
    expect(titleHint([at('Caspian Lake', late)], 'America/New_York')).toBe(
      'Title — Caspian Lake 1/16',
    );
  });

  it('names no lake before there is one, nor one of several', () => {
    const plain = 'Title — the lake and the day';
    expect(titleHint([at()], 'UTC')).toBe(plain);
    expect(titleHint([at('Caspian Lake'), at('Goose Pond')], 'UTC')).toBe(plain);
  });
});

describe('SheetWords — the words and photos', () => {
  function Connected({ editing = false }: { editing?: boolean }) {
    const post = useSheet();
    if (post === null) return null;
    const first = post.reports[0];
    if (first === undefined) return null;
    return (
      <SheetWords
        post={post}
        ordered={post.reports}
        editing={editing}
        activeReport={first}
        timeZone="UTC"
      />
    );
  }

  it('writes the title and the story into the Post, and keeps them out of analytics', () => {
    setSheet(openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint));
    render(<Connected />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Morey, first ice' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'How was it?' }), {
      target: { value: 'Glass.' },
    });
    let post: PostSheet | null = null;
    function Probe() {
      post = useSheet();
      return null;
    }
    render(<Probe />);
    expect(post).toMatchObject({ title: 'Morey, first ice', body: 'Glass.', dirty: true });
    expect(document.querySelector('[data-slot="sheet-words"]')).toHaveClass('ph-no-capture');
  });

  it('nudges under the story: a promise always, a figure only when one lake could be meant', () => {
    vi.useFakeTimers();
    try {
      const one = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint);
      setSheet(one);
      render(<Connected />);
      const story = screen.getByRole('textbox', { name: 'How was it?' });
      fireEvent.change(story, {
        target: { value: 'About 1.5" at the ramp. Should be good to go tomorrow.' },
      });
      act(() => vi.advanceTimersByTime(NUDGE_DEBOUNCE_MS));
      expect(screen.getByText(/can sound like a promise/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: NUDGE_ADD }));
      expect(story).toHaveFocus();
      expect(screen.getByText(NUDGE_ADDED)).toBeInTheDocument();

      const two = openPostSheet('body', { waterBodyId: 'b2', bodyName: 'Halls' }, NOW, mint);
      act(() =>
        setSheet({
          ...one,
          body: 'About 1.5" at the ramp. Should be good to go tomorrow.',
          reports: [...one.reports, ...two.reports],
        }),
      );
      act(() => vi.advanceTimersByTime(NUDGE_DEBOUNCE_MS));
      expect(screen.getByText(/can sound like a promise/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: NUDGE_ADD })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('adds photos from the device and counts them', async () => {
    setSheet(openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint));
    render(<Connected />);
    const input = screen.getByLabelText('Photos to add') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, {
        target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] },
      });
    });
    await waitFor(() =>
      expect(h.capture).toHaveBeenCalledWith('report_photos_added', { source: 'device', count: 1 }),
    );
    expect(document.querySelectorAll('[data-slot="photo-tile"]')).toHaveLength(1);
  });

  it.each([
    ['says nothing of where it was taken', [{}], 'move one or take it off the map.'],
    [
      'says where, and can’t be moved (D746)',
      [{ fileCoord: { lat: 43.7, lng: -72.3 } }],
      'take it off the map.',
    ],
    [
      'is one of each',
      [{ fileCoord: { lat: 43.7, lng: -72.3 } }, {}],
      'move one or take it off the map.',
    ],
  ])(
    'says the track placed photos, and what can be done with one that %s (D478)',
    (_, track, can) => {
      const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint);
      const first = post.reports[0];
      if (first === undefined) throw new Error('no report');
      const tile = (id: string, over: Partial<DraftPhoto>): DraftPhoto => ({
        id,
        fullUri: `${id}:full`,
        thumbUri: `${id}:thumb`,
        placeOnMap: false,
        ...over,
      });
      setSheet({
        ...post,
        reports: [
          {
            ...first,
            photos: [
              tile('own', { placeOnMap: true, coord: { lat: 43.6, lng: -72.1 } }),
              ...track.map((over, i) =>
                tile(`track-${i}`, {
                  placeOnMap: true,
                  placement: 'track',
                  coord: { lat: 43.6, lng: -72.1 },
                  ...over,
                }),
              ),
              tile('none', {}),
            ],
          },
        ],
      });
      render(<Connected />);
      expect(screen.getByRole('img', { name: 'Placed on the lake' })).toBeInTheDocument();
      expect(
        screen.getAllByRole('img', { name: 'Placed on the lake from your track' }),
      ).toHaveLength(track.length);
      expect(screen.getByRole('img', { name: 'Not placed on the lake' })).toBeInTheDocument();
      expect(document.querySelector('[data-slot="photo-track-hint"]')).toHaveTextContent(
        `Check they’re in the right spot. Open a photo’s menu to ${can}`,
      );
    },
  );

  it('says nothing about the track when it placed nothing', () => {
    setSheet(openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint));
    render(<Connected />);
    expect(document.querySelector('[data-slot="photo-track-hint"]')).toBeNull();
  });

  it('removes a kept photo from an edit, by its own button', () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint);
    const first = post.reports[0];
    if (first === undefined) throw new Error('no report');
    h.queries.set('photos:getUrls', [{ photoId: 'kept-1', thumbUrl: 'https://t/1.jpg' }]);
    setSheet({
      ...post,
      mode: { kind: 'edit', reportId: first.id },
      reports: [{ ...first, keptPhotoIds: ['kept-1'] }],
    });
    render(<Connected editing />);
    expect(document.querySelectorAll('[data-slot="photo-tile"]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove this photo' }));
    expect(document.querySelectorAll('[data-slot="photo-tile"]')).toHaveLength(0);
  });

  it('keeps a kept photo the read no longer serves as a quiet placeholder, its id kept', () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint);
    const first = post.reports[0];
    if (first === undefined) throw new Error('no report');
    // The read serves the first and the third; the second (a moderator took it down) is skipped.
    h.queries.set('photos:getUrls', [
      { photoId: 'kept-1', thumbUrl: 'https://t/1.jpg' },
      { photoId: 'kept-3', thumbUrl: 'https://t/3.jpg' },
    ]);
    setSheet({
      ...post,
      mode: { kind: 'edit', reportId: first.id },
      reports: [{ ...first, keptPhotoIds: ['kept-1', 'kept-2', 'kept-3'] }],
    });
    let sheet: PostSheet | null = null;
    function Probe() {
      sheet = useSheet();
      return null;
    }
    render(
      <>
        <Connected editing />
        <Probe />
      </>,
    );
    const tiles = [...document.querySelectorAll<HTMLElement>('[data-slot="photo-tile"]')];
    expect(tiles).toHaveLength(3);
    // Each served photo by its own id — never paired by position.
    expect(tiles[0]?.querySelector('img')?.getAttribute('src')).toBe('https://t/1.jpg');
    expect(tiles[2]?.querySelector('img')?.getAttribute('src')).toBe('https://t/3.jpg');
    // The withheld one: words, no image, nothing to press.
    const withheld = tiles[1];
    expect(withheld?.querySelector('img')).toBeNull();
    expect(withheld?.querySelector('[data-slot="photo-tile-withheld"]')).toHaveTextContent(
      'Not shown',
    );
    expect(withheld?.querySelector('button')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Remove this photo' })).toHaveLength(2);
    // Its id stays on the draft.
    expect((sheet as PostSheet | null)?.reports[0]?.keptPhotoIds).toEqual([
      'kept-1',
      'kept-2',
      'kept-3',
    ]);
  });

  it('the Remove hint is true for any photo: not shown with the report once saved, nothing about staff', async () => {
    // An ordinary photo leaves the report; one a flag or a decision holds is withdrawn instead (kept,
    // hidden, "Not shown" to its author) — neither "leaves the report" nor a word about staff fits both.
    expect(REMOVE_PHOTO_HINT).toBe('A photo you remove isn’t shown with the report once you save.');
    expect(REMOVE_PHOTO_HINT).not.toMatch(/leaves the report|deleted|moderat|staff|review/i);
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint);
    const first = post.reports[0];
    if (first === undefined) throw new Error('no report');
    h.queries.set('photos:getUrls', [{ photoId: 'kept-1', thumbUrl: 'https://t/1.jpg' }]);
    setSheet({
      ...post,
      mode: { kind: 'edit', reportId: first.id },
      reports: [{ ...first, keptPhotoIds: ['kept-1'] }],
    });
    render(<Connected editing />);
    await userEvent.hover(screen.getByRole('button', { name: 'Remove this photo' }));
    expect(await screen.findByText(REMOVE_PHOTO_HINT)).toBeInTheDocument();
  });

  it('draws no placeholder while the read is on its way', () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint);
    const first = post.reports[0];
    if (first === undefined) throw new Error('no report');
    setSheet({
      ...post,
      mode: { kind: 'edit', reportId: first.id },
      reports: [{ ...first, keptPhotoIds: ['kept-1'] }],
    });
    render(<Connected editing />);
    expect(document.querySelector('[data-slot="photo-tile-withheld"]')).toBeNull();
  });

  it('hands a tile’s mark to the photo menu when the second half mounts one', async () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint);
    setSheet({
      ...post,
      photos: [{ id: 'pool-1', fullUri: 'f', thumbUri: 't', placeOnMap: false }],
    });
    const menu = vi.fn(({ trigger }: { trigger: React.ReactNode }) => (
      <span data-testid="menu">{trigger}</span>
    ));
    render(
      <SheetSlotsProvider value={{ photoTileMenu: menu }}>
        <Connected />
      </SheetSlotsProvider>,
    );
    expect(within(screen.getByTestId('menu')).getByText('?')).toBeInTheDocument();
    expect(menu.mock.calls[0]?.[0]).toMatchObject({ reportId: null });
  });

  it('still mounts the menu on an assigned photo in a one-lake Post, which shows no number', () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint);
    const first = post.reports[0];
    if (first === undefined) throw new Error('no report');
    setSheet({
      ...post,
      reports: [
        { ...first, photos: [{ id: 'on-1', fullUri: 'f', thumbUri: 't', placeOnMap: false }] },
      ],
    });
    const menu = vi.fn(({ trigger }: { trigger: React.ReactNode }) => (
      <span data-testid="menu">{trigger}</span>
    ));
    render(
      <SheetSlotsProvider value={{ photoTileMenu: menu }}>
        <Connected />
      </SheetSlotsProvider>,
    );
    expect(menu).toHaveBeenCalledTimes(1);
    expect(menu.mock.calls[0]?.[0]).toMatchObject({ reportId: first.id });
    expect(
      within(screen.getByTestId('menu')).getByText(
        (_, el) => el?.getAttribute('data-slot') === 'photo-tile-mark',
      ),
    ).toBeInTheDocument();
  });

  it('gives a kept photo no menu and no mark', () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint);
    const first = post.reports[0];
    if (first === undefined) throw new Error('no report');
    h.queries.set('photos:getUrls', [{ photoId: 'kept-1', thumbUrl: 'https://t/1.jpg' }]);
    setSheet({
      ...post,
      mode: { kind: 'edit', reportId: first.id },
      reports: [{ ...first, keptPhotoIds: ['kept-1'] }],
    });
    const menu = vi.fn();
    render(
      <SheetSlotsProvider value={{ photoTileMenu: menu }}>
        <Connected editing />
      </SheetSlotsProvider>,
    );
    expect(menu).not.toHaveBeenCalled();
    expect(document.querySelector('[data-slot="photo-tile-mark"]')).toBeNull();
  });
});

describe('LakeNameSearch — the keyboard path', () => {
  it('/ focuses it; arrows move; Enter picks; a bay picks its lake', async () => {
    const user = userEvent.setup();
    h.queries.set('waterBodies:searchByName', [
      {
        kind: 'body',
        _id: 'b1',
        waterBodyId: 'b1',
        name: 'Mascoma Lake',
        type: 'lake',
        states: ['NH'],
      },
      {
        kind: 'subArea',
        _id: 's1',
        waterBodyId: 'b1',
        name: 'Mascoma North',
        parentName: 'Mascoma Lake',
        type: 'bay',
        states: ['NH'],
      },
    ]);
    const onPick = vi.fn();
    render(<LakeNameSearch onPick={onPick} />);
    await user.keyboard('/');
    const box = screen.getByRole('searchbox', { name: 'Find a lake by name' });
    expect(box).toHaveFocus();
    await user.type(box, 'masc');
    await screen.findByRole('button', { name: /Mascoma North/ });
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{ArrowDown}{Enter}');
    expect(onPick).toHaveBeenCalledWith({
      waterBodyId: 'b1',
      name: 'Mascoma Lake',
      bayId: 's1',
    });
    await user.click(screen.getByRole('button', { name: /^Mascoma Lake/ }));
    expect(onPick).toHaveBeenLastCalledWith({ waterBodyId: 'b1', name: 'Mascoma Lake' });
  });

  describe('what a row says', () => {
    const ACRE = 4046.8564224;
    const pond = (
      id: string,
      towns: string[],
      states: string[],
      more: { counties?: string[]; acres?: number; inactive?: boolean } = {},
    ) => ({
      kind: 'body',
      _id: id,
      waterBodyId: id,
      name: 'Long Pond',
      type: 'reservoir',
      states,
      towns,
      counties: more.counties ?? [],
      ...(more.acres === undefined ? {} : { surfaceAreaSqM: more.acres * ACRE }),
      ...(more.inactive ? { inactive: true } : {}),
    });
    /** The rows, once the one named `last` is up. */
    const rowsFor = async (last: RegExp) => {
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'long' } });
      await screen.findByRole('button', { name: last });
      return screen.getAllByRole('button');
    };

    it('says where each is and how big, so two lakes of one name can be told apart', async () => {
      let asked: unknown;
      const hits = [
        pond('b1', ['Lincoln'], ['ME'], { acres: 715 }),
        pond('b2', ['Greensboro', 'Westmore'], ['VT']),
        pond('b3', [], ['NH', 'VT'], { acres: 97 }),
        // A bay says its lake and where that is: the size on file is the bay's own.
        {
          ...pond('b4', ['Northwood'], [], { acres: 12 }),
          kind: 'subArea',
          name: 'Long Cove',
          parentName: 'Big',
        },
        pond('b5', [], []),
        pond('b6', ['Belgrade', 'Rome', 'Mount Vernon'], ['ME'], {
          counties: ['Kennebec County'],
          acres: 2552,
        }),
      ];
      h.queries.set('waterBodies:searchByName', (args: unknown) => {
        asked = args;
        return hits;
      });
      render(<LakeNameSearch onPick={vi.fn()} />);
      const rows = await rowsFor(/Kennebec/);
      expect(asked).toMatchObject({ towns: true });
      expect(rows.map((b) => b.textContent)).toEqual([
        'Long PondLincoln, ME · 715 acres · Reservoir',
        'Long PondGreensboro and Westmore, VT · Reservoir',
        'Long PondNH, VT · 97 acres · Reservoir',
        'Long CoveBig· Northwood',
        // Neither place nor size on file: what it is, once.
        'Long PondReservoir',
        'Long PondKennebec County, ME · 2,552 acres · Reservoir',
      ]);
    });

    it('says a lake is inactive as the search plate does, and a bay’s state with its town or alone', async () => {
      const bay = (id: string, name: string, towns: string[]) => ({
        ...pond(id, towns, ['NH'], { acres: 12 }),
        kind: 'subArea',
        name,
        parentName: 'Big',
      });
      const hits = [
        pond('b7', ['Lincoln'], ['ME'], { acres: 628, inactive: true }),
        pond('b9', [], ['ME'], { acres: 40, inactive: true }),
        bay('b10', 'Near Cove', ['Northwood']),
        bay('b8', 'Far Cove', []),
      ];
      h.queries.set('waterBodies:searchByName', () => hits);
      render(<LakeNameSearch onPick={vi.fn()} />);
      const rows = await rowsFor(/Far Cove/);
      // The inactive lakes are under the rest, and their list's label says it for each row.
      expect(rows.map((b) => b.textContent)).toEqual([
        'Near CoveBig· Northwood, NH',
        'Far CoveBig· NH',
        'Long PondLincoln, ME · 628 acres · Reservoir',
        'Long PondME · 40 acres · Reservoir',
      ]);
      const inactive = screen.getByRole('list', { name: 'Inactive lakes' });
      expect(within(inactive).getAllByRole('button')).toEqual(rows.slice(2));
      expect(within(screen.getByRole('list', { name: 'Lakes' })).getAllByRole('button')).toEqual(
        rows.slice(0, 2),
      );
    });

    it('has no list for inactive lakes with none found, and no other with only those', async () => {
      h.queries.set('waterBodies:searchByName', () => [pond('b1', ['Lincoln'], ['ME'])]);
      const { unmount } = render(<LakeNameSearch onPick={vi.fn()} />);
      await rowsFor(/Lincoln/);
      expect(screen.queryByText('Inactive lakes')).toBeNull();
      unmount();
      h.queries.set('waterBodies:searchByName', () => [
        pond('b2', ['Rome'], ['ME'], { inactive: true }),
      ]);
      render(<LakeNameSearch onPick={vi.fn()} />);
      await rowsFor(/Rome/);
      expect(screen.getAllByRole('list')).toHaveLength(1);
      expect(screen.getByRole('list', { name: 'Inactive lakes' })).toBeTruthy();
    });

    it('walks from the active lakes into the inactive ones with the arrow keys, and picks by what is shown', async () => {
      const hits = [
        pond('b1', ['Rome'], ['ME'], { inactive: true }),
        pond('b2', ['Lincoln'], ['ME']),
        pond('b3', ['Jay'], ['ME'], { inactive: true }),
      ];
      h.queries.set('waterBodies:searchByName', () => hits);
      const onPick = vi.fn();
      render(<LakeNameSearch onPick={onPick} />);
      const rows = await rowsFor(/Jay/);
      expect(rows.map((b) => b.textContent)).toEqual([
        'Long PondLincoln, ME · Reservoir',
        'Long PondRome, ME · Reservoir',
        'Long PondJay, ME · Reservoir',
      ]);
      const box = screen.getByRole('searchbox');
      expect(rows[0]?.hasAttribute('data-active')).toBe(true);
      fireEvent.keyDown(box, { key: 'ArrowDown' });
      expect(rows[1]?.hasAttribute('data-active')).toBe(true);
      fireEvent.keyDown(box, { key: 'Enter' });
      expect(onPick).toHaveBeenLastCalledWith({ waterBodyId: 'b1', name: 'Long Pond' });
      fireEvent.click(rows[2] as HTMLElement);
      expect(onPick).toHaveBeenLastCalledWith({ waterBodyId: 'b3', name: 'Long Pond' });
    });

    it('calls a lake with no name what the search plate calls it, and picks it by its own', async () => {
      const hits = [{ ...pond('b1', ['Lincoln'], ['ME'], { acres: 4 }), name: '' }];
      h.queries.set('waterBodies:searchByName', () => hits);
      const onPick = vi.fn();
      render(<LakeNameSearch onPick={onPick} />);
      const [row] = await rowsFor(/Unnamed water/);
      expect(row?.textContent).toBe('Unnamed waterLincoln, ME · 4 acres · Reservoir');
      fireEvent.click(row as HTMLElement);
      // The words are for the eye: nothing stored is made from them.
      expect(onPick).toHaveBeenCalledWith({ waterBodyId: 'b1', name: '' });
    });

    it('keeps the state and the size apart from the place, which is all that is cut short', async () => {
      const hits = [pond('b1', ['Lincoln'], ['ME'], { acres: 715 }), pond('b3', [], ['NH', 'VT'])];
      h.queries.set('waterBodies:searchByName', () => hits);
      render(<LakeNameSearch onPick={vi.fn()} />);
      const [first, second] = await rowsFor(/NH, VT/);
      const part = (row: HTMLElement | undefined, slot: string) =>
        row?.querySelector(`[data-slot="${slot}"]`);
      expect(part(first, 'lake-name-where')).toHaveTextContent(/^Lincoln$/);
      expect(part(first, 'lake-name-where')).toHaveClass('truncate');
      expect(part(first, 'lake-name-keep')?.textContent).toBe(', ME · 715 acres');
      expect(part(first, 'lake-name-keep')).toHaveClass('flex-none');
      // What the lake is has room on a desk only.
      expect(part(first, 'lake-name-kind')?.textContent).toBe(' · Reservoir');
      expect(part(first, 'lake-name-kind')).toHaveClass('in-data-phone:hidden');
      // No town or county to say: the states are still the part kept whole.
      expect(part(second, 'lake-name-where')).toBeNull();
      expect(part(second, 'lake-name-keep')?.textContent).toBe('NH, VT');
    });

    it('says the size in the reader’s own units', async () => {
      const hits = [pond('b1', ['Lincoln'], ['ME'], { acres: 715 })];
      h.queries.set('waterBodies:searchByName', () => hits);
      render(
        <UnitsProvider units="metric">
          <LakeNameSearch onPick={vi.fn()} />
        </UnitsProvider>,
      );
      const [row] = await rowsFor(/Long Pond/);
      expect(row?.textContent).toBe('Long PondLincoln, ME · 289 hectares · Reservoir');
    });
  });

  describe('while the results are for what was typed before', () => {
    const hit = (id: string, name: string) => ({
      kind: 'body',
      _id: id,
      waterBodyId: id,
      name,
      type: 'lake',
      states: ['NH'],
    });
    const box = () => screen.getByRole('searchbox', { name: 'Find a lake by name' });
    const type = (value: string) => fireEvent.change(box(), { target: { value } });
    const press = (key: string) => fireEvent.keyDown(box(), { key });
    const rest = () => act(() => vi.advanceTimersByTime(NAME_SEARCH_DEBOUNCE_MS));
    /** What the server has answered so far, by query. */
    let answers: Record<string, unknown[]>;
    const onPick = vi.fn();
    /** The field with *masc* typed and its two lakes under it. */
    const found = () => {
      render(<LakeNameSearch onPick={onPick} />);
      type('masc');
      rest();
      expect(screen.getAllByRole('button')).toHaveLength(2);
    };
    beforeEach(() => {
      vi.useFakeTimers();
      onPick.mockReset();
      answers = { masc: [hit('b1', 'Mascoma Lake'), hit('b2', 'Mascot Pond')] };
      h.queries.set('waterBodies:searchByName', (args: { query: string }) => answers[args.query]);
    });
    afterEach(() => vi.useRealTimers());

    it('Enter picks nothing until the new ones are up, then picks from those', () => {
      found();
      type('sunapee');
      press('Enter');
      expect(onPick).not.toHaveBeenCalled();
      // Asked for, and not answered yet.
      rest();
      press('Enter');
      expect(onPick).not.toHaveBeenCalled();
      answers.sunapee = [hit('b3', 'Lake Sunapee')];
      type('sunapee ');
      rest();
      press('Enter');
      expect(onPick).toHaveBeenCalledExactlyOnceWith({ waterBodyId: 'b3', name: 'Lake Sunapee' });
    });

    it('Enter picks nothing from a field just emptied, or cut to a letter', () => {
      found();
      type('m');
      press('Enter');
      type('');
      press('Enter');
      expect(onPick).not.toHaveBeenCalled();
    });

    it('arrows don’t choose a place in a list that’s about to go', () => {
      found();
      answers.masco = [hit('b1', 'Mascoma Lake'), hit('b4', 'Mascoutah Pond')];
      type('masco');
      press('ArrowDown');
      rest();
      press('Enter');
      expect(onPick).toHaveBeenCalledExactlyOnceWith({ waterBodyId: 'b1', name: 'Mascoma Lake' });
    });

    it('a lake tabbed to isn’t picked from the keyboard either, and one pressed on still is', () => {
      found();
      type('sunapee');
      const row = screen.getByRole('button', { name: /Mascot Pond/ });
      // The click a browser makes of Enter or Space on a button counts no presses.
      fireEvent.click(row, { detail: 0 });
      expect(onPick).not.toHaveBeenCalled();
      fireEvent.click(row, { detail: 1 });
      expect(onPick).toHaveBeenCalledExactlyOnceWith({ waterBodyId: 'b2', name: 'Mascot Pond' });
    });

    it('says it’s searching once the wait has lasted, not at each letter, until the answer lands', () => {
      found();
      const spinner = () =>
        document.querySelector<HTMLElement>('[data-slot="search-spinner"]') as HTMLElement;
      const status = () => screen.getByRole('status');
      expect(spinner()).toHaveClass('invisible');
      expect(status()).toBeEmptyDOMElement();
      // A quick answer never shows it: masc's own is still held.
      type('mas');
      act(() => vi.advanceTimersByTime(100));
      type('masc');
      act(() => vi.advanceTimersByTime(1_000));
      expect(spinner()).toHaveClass('invisible');
      // Typing on, each letter inside the wait: one wait, said once.
      type('sun');
      act(() => vi.advanceTimersByTime(150));
      type('suna');
      act(() => vi.advanceTimersByTime(140));
      expect(spinner()).toHaveClass('invisible');
      act(() => vi.advanceTimersByTime(10));
      expect(spinner()).not.toHaveClass('invisible');
      expect(status()).toHaveTextContent('Searching');
      type('sunapee');
      expect(spinner()).not.toHaveClass('invisible');
      rest();
      // Asked, and not answered: still searching, and Enter is still dropped.
      act(() => vi.advanceTimersByTime(5_000));
      press('Enter');
      expect(onPick).not.toHaveBeenCalled();
      expect(spinner()).not.toHaveClass('invisible');
      answers.sunapee = [hit('b3', 'Lake Sunapee')];
      type('sunapee ');
      rest();
      expect(spinner()).toHaveClass('invisible');
      expect(status()).toBeEmptyDOMElement();
    });

    it('says no lake has that name only about what’s in the field', () => {
      answers.zzz = [];
      found();
      type('zzz');
      rest();
      expect(screen.getByText(/No lake by that name/)).toBeInTheDocument();
      type('masc');
      expect(screen.queryByText(/No lake by that name/)).toBeNull();
      rest();
      expect(screen.getByText('Mascoma Lake')).toBeInTheDocument();
    });

    it('says nothing is searching for under two letters, which ask nothing', () => {
      found();
      type('m');
      act(() => vi.advanceTimersByTime(5_000));
      expect(document.querySelector('[data-slot="search-spinner"]')).toHaveClass('invisible');
    });

    it('a space at the end asks for nothing new, so Enter still picks', () => {
      found();
      type('masc ');
      press('Enter');
      expect(onPick).toHaveBeenCalledExactlyOnceWith({ waterBodyId: 'b1', name: 'Mascoma Lake' });
    });
  });

  describe('a lake whose whole name was typed', () => {
    const body = (id: string, name: string, more: object = {}) => ({
      kind: 'body',
      _id: id,
      waterBodyId: id,
      name,
      type: 'lake',
      states: ['NY'],
      towns: ['Santa Clara'],
      centroid: { lat: 44, lng: -74 },
      ...more,
    });
    const listed = () =>
      screen.getAllByRole('list').map((list) => [
        list.getAttribute('aria-label') ??
          document.getElementById(list.getAttribute('aria-labelledby') as string)?.textContent,
        within(list)
          .getAllByRole('button')
          .map((b) => b.querySelector('span')?.textContent),
      ]);

    it('is over an active one that shares a word, and is what Enter picks', async () => {
      const user = userEvent.setup();
      h.queries.set('waterBodies:searchByName', [
        body('b1', 'Lower Saint Regis Lake'),
        body('b2', 'Upper Saint Regis Lake', { inactive: true }),
        body('b3', 'Saint Regis Pond', { inactive: true }),
      ]);
      const onPick = vi.fn();
      render(<LakeNameSearch onPick={onPick} />);
      await user.type(screen.getByRole('searchbox'), 'Upper St. Regis Lake');
      await screen.findByRole('button', { name: /Upper Saint/ });
      expect(listed()).toEqual([
        ['Inactive lakes', ['Upper Saint Regis Lake']],
        ['Other lakes', ['Lower Saint Regis Lake']],
        ['Other inactive lakes', ['Saint Regis Pond']],
      ]);
      await user.keyboard('{Enter}');
      expect(onPick).toHaveBeenCalledExactlyOnceWith({
        waterBodyId: 'b2',
        name: 'Upper Saint Regis Lake',
      });
    });

    it('is the one near the post’s other lakes, of several', async () => {
      const user = userEvent.setup();
      h.queries.set('waterBodies:searchByName', [
        body('far', 'Square Pond', { centroid: { lat: 41, lng: -72 } }),
        body('near', 'Square Pond', { centroid: { lat: 44.4, lng: -74.2 } }),
      ]);
      const onPick = vi.fn();
      render(<LakeNameSearch onPick={onPick} near={[{ lat: 44.5, lng: -74.3 }]} />);
      await user.type(screen.getByRole('searchbox'), 'square pond');
      await screen.findAllByRole('button', { name: /Square Pond/ });
      await user.keyboard('{Enter}');
      expect(onPick).toHaveBeenCalledExactlyOnceWith({ waterBodyId: 'near', name: 'Square Pond' });
    });
  });

  it('says when nothing matches', async () => {
    h.queries.set('waterBodies:searchByName', []);
    render(<LakeNameSearch onPick={vi.fn()} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    expect(await screen.findByText(/No lake by that name/)).toBeInTheDocument();
  });

  describe('more of them than fit', () => {
    const pond = (i: number) => ({
      kind: 'body',
      _id: `p${i}`,
      waterBodyId: `p${i}`,
      name: `Long Pond ${i}`,
      type: 'lake',
      states: ['VT'],
      towns: [],
    });
    /** As the search answers: a wider page may put one it left out among the first. */
    const answer = (found: number) =>
      h.queries.set('waterBodies:searchByName', ({ limit }: { limit: number }) => {
        const all = Array.from({ length: found }, (_, i) => pond(i + 1));
        return limit > 7
          ? [...all.slice(8, 9), ...all.filter((_, i) => i !== 8)]
          : all.slice(0, limit);
      });
    const names = () =>
      within(screen.getByRole('list', { name: 'Lakes' }))
        .getAllByRole('button')
        .map((b) => /Long Pond \d+/.exec(b.textContent ?? '')?.[0]);
    const six = [1, 2, 3, 4, 5, 6].map((i) => `Long Pond ${i}`);

    it('shows six, then the rest under them, with the field focused again', async () => {
      const user = userEvent.setup();
      answer(10);
      render(<LakeNameSearch onPick={vi.fn()} />);
      await user.type(screen.getByRole('searchbox'), 'long');
      const more = await screen.findByRole('button', { name: 'Show more lakes' });
      expect(names()).toEqual(six);
      await user.click(more);
      expect(names()).toEqual([...six, ...[9, 7, 8, 10].map((i) => `Long Pond ${i}`)]);
      expect(screen.getByRole('searchbox')).toHaveFocus();
      expect(screen.queryByRole('button', { name: 'Show more lakes' })).toBeNull();
      expect(screen.queryByText(/Add its town or state/)).toBeNull();
      // Typing on is a new search, back to its first six.
      await user.type(screen.getByRole('searchbox'), ' p');
      await screen.findByRole('button', { name: 'Show more lakes' });
    });

    it('goes on by the down arrow too', async () => {
      const user = userEvent.setup();
      answer(10);
      const onPick = vi.fn();
      render(<LakeNameSearch onPick={onPick} />);
      await user.type(screen.getByRole('searchbox'), 'long');
      await screen.findByRole('button', { name: 'Show more lakes' });
      await user.keyboard('{ArrowDown>6/}');
      expect(names()).toHaveLength(10);
      await user.keyboard('{ArrowDown}{Enter}');
      expect(onPick).toHaveBeenCalledExactlyOnceWith({ waterBodyId: 'p9', name: 'Long Pond 9' });
    });

    it('keeps the keyboard on its lake when the rest come in over it', async () => {
      const user = userEvent.setup();
      // The first page ends in two inactive ponds, and the wider one has more active lakes: they go
      // under the active ones, over the row the keyboard is on.
      const inactive = new Set([2, 3, 10]);
      h.queries.set('waterBodies:searchByName', ({ limit }: { limit: number }) =>
        Array.from({ length: 10 }, (_, i) => ({
          ...pond(i + 1),
          ...(inactive.has(i + 1) ? { inactive: true } : {}),
        })).slice(0, limit),
      );
      const onPick = vi.fn();
      render(<LakeNameSearch onPick={onPick} />);
      await user.type(screen.getByRole('searchbox'), 'long');
      await screen.findByRole('button', { name: 'Show more lakes' });
      const lit = () =>
        /Long Pond \d+/.exec(document.querySelector('[data-active]')?.textContent ?? '')?.[0];
      // Down to the last row up, an inactive pond, and once more for the rest.
      await user.keyboard('{ArrowDown>5/}');
      expect(lit()).toBe('Long Pond 3');
      await user.keyboard('{ArrowDown}');
      expect(names()).toEqual([1, 4, 5, 6, 7, 8, 9].map((i) => `Long Pond ${i}`));
      expect(lit()).toBe('Long Pond 3');
      await user.keyboard('{Enter}');
      expect(onPick).toHaveBeenLastCalledWith({ waterBodyId: 'p3', name: 'Long Pond 3' });
      // On from there, and back up into the active ones.
      await user.keyboard('{ArrowDown}');
      expect(lit()).toBe('Long Pond 10');
      await user.keyboard('{ArrowUp>3/}');
      expect(lit()).toBe('Long Pond 9');
    });

    it('offers no more when six is all there are', async () => {
      const user = userEvent.setup();
      answer(6);
      render(<LakeNameSearch onPick={vi.fn()} />);
      await user.type(screen.getByRole('searchbox'), 'long');
      await waitFor(() => expect(names()).toEqual(six));
      expect(screen.queryByRole('button', { name: 'Show more lakes' })).toBeNull();
    });

    it('says how to narrow it once a full page isn’t enough', async () => {
      const user = userEvent.setup();
      answer(40);
      render(<LakeNameSearch onPick={vi.fn()} />);
      await user.type(screen.getByRole('searchbox'), 'long');
      await user.click(await screen.findByRole('button', { name: 'Show more lakes' }));
      expect(names()).toHaveLength(20);
      expect(screen.getByText(/Add its town or state/)).toBeInTheDocument();
    });
  });

  describe('the lake they’re at', () => {
    const locate = vi.fn();
    const MOREY = { waterBodyId: 'b1', name: 'Lake Morey' };
    const at = { coords: { latitude: 44.123456, longitude: -72.654321 } };
    /** What the browser says of its own permission; `null` is one that can't be asked. */
    let may: PermissionState | null = 'granted';
    const browser = (geolocation: unknown = { getCurrentPosition: locate }) =>
      vi.stubGlobal('navigator', {
        ...Object.fromEntries(['userAgent', 'platform'].map((k) => [k, Reflect.get(navigator, k)])),
        geolocation,
        permissions: {
          query: async () => {
            if (may === null) throw new TypeError('not one of ours');
            return { state: may };
          },
        },
      });
    const settle = () => act(async () => {});
    const row = () => screen.queryByRole('button', { name: 'Use the lake I’m at' });
    const press = async () => {
      fireEvent.click(row() as HTMLElement);
      await settle();
    };
    const open = async (onPick = vi.fn()) => {
      const drawn = render(<LakeNameSearch onPick={onPick} />);
      await settle();
      return { onPick, ...drawn };
    };
    beforeEach(() => {
      may = 'granted';
      locate.mockReset();
      locate.mockImplementation((ok: (p: unknown) => void) => ok(at));
      h.lookup.mockReset();
      h.lookup.mockResolvedValue(MOREY);
      h.toast.mockReset();
      h.queries.set('waterBodies:searchByName', []);
      browser();
    });
    afterEach(() => vi.unstubAllGlobals());

    it.each(['granted', 'prompt', null] as const)(
      'is offered, and reads and sends nothing until it’s pressed (%s)',
      async (state) => {
        may = state;
        await open();
        expect(row()).toBeInTheDocument();
        // Nor does using the rest of the search.
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'morey' } });
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
        await settle();
        expect(locate).not.toHaveBeenCalled();
        expect(h.lookup).not.toHaveBeenCalled();
        await press();
        expect(locate).toHaveBeenCalledOnce();
        expect(h.lookup).toHaveBeenCalledOnce();
      },
    );

    it('isn’t offered where the browser can’t say where anyone is', async () => {
      browser(null);
      await open();
      expect(row()).toBeNull();
      expect(locate).not.toHaveBeenCalled();
    });

    it('sends about where they are, once, and offers the lake there to be picked', async () => {
      const { onPick } = await open();
      await press();
      const [ref, args] = h.lookup.mock.calls[0] as [never, unknown];
      expect(getFunctionName(ref)).toBe('waterBodies:resolveBodyForCoord');
      // About 100 m: no finer than it takes to know the lake.
      expect(args).toEqual({ coord: { lat: 44.123, lng: -72.654 } });
      expect(h.lookup).toHaveBeenCalledOnce();
      // Found, not chosen: they see which lake it is first.
      expect(onPick).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: /Lake Morey/ }));
      expect(onPick).toHaveBeenCalledExactlyOnceWith(MOREY);
      expect(h.toast).not.toHaveBeenCalled();
    });

    it('keeps the position out of storage, the console, analytics and the page', async () => {
      const said = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) =>
        vi.spyOn(console, k).mockImplementation(() => {}),
      );
      await open();
      await press();
      h.lookup.mockRejectedValue(new Error('no'));
      await press();
      const kept = JSON.stringify([
        said.map((spy) => spy.mock.calls),
        h.capture.mock.calls,
        h.toast.mock.calls,
        { ...window.localStorage },
        { ...window.sessionStorage },
        document.body.innerHTML,
      ]);
      for (const spy of said) spy.mockRestore();
      expect(kept).toContain('Couldn’t look up');
      expect(kept).not.toMatch(/44\.12|72\.65/);
    });

    it('says it’s finding it, and a second press asks nothing more', async () => {
      let answer = (_: unknown) => {};
      h.lookup.mockImplementation(() => new Promise((ok) => (answer = ok)));
      await open();
      await press();
      const busy = screen.getByRole('button', { name: 'Finding the lake you’re at…' });
      expect(busy).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(busy);
      await settle();
      expect(locate).toHaveBeenCalledOnce();
      expect(h.lookup).toHaveBeenCalledOnce();
      await act(async () => answer(MOREY));
      expect(row()).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Lake Morey/ })).toBeInTheDocument();
    });

    it('says so when there’s no lake there', async () => {
      h.lookup.mockResolvedValue(null);
      await open();
      await press();
      expect(
        screen.getByText('We couldn’t find a lake where you are. Search by name instead.'),
      ).toBeInTheDocument();
      expect(h.toast).not.toHaveBeenCalled();
    });

    it.each(['prompt', 'denied'] as const)(
      'refused, now or before, says so in a toast each time it’s pressed, and sends nothing (%s)',
      async (state) => {
        may = state;
        locate.mockImplementation((_ok: unknown, no: (e: unknown) => void) => {
          may = 'denied';
          no({ code: 1 });
        });
        await open();
        (row() as HTMLElement).focus();
        await press();
        expect(h.toast).toHaveBeenCalledExactlyOnceWith({
          title: 'Your browser isn’t sharing your location with this site.',
          description: 'Search for the lake by name instead.',
          tone: 'bad',
        });
        // The row stays, with the keyboard on it, and pressing again gets the same answer.
        expect(row()).toHaveFocus();
        await press();
        expect(h.toast).toHaveBeenCalledTimes(2);
        expect(h.lookup).not.toHaveBeenCalled();
      },
    );

    it('with no position to be had, or no answer, says which in a toast and can be pressed again', async () => {
      locate.mockImplementationOnce((_ok: unknown, no: (e: unknown) => void) => no({ code: 3 }));
      await open();
      await press();
      expect(h.toast.mock.lastCall?.[0].title).toBe('Couldn’t get your location.');
      h.lookup.mockRejectedValueOnce(new Error('offline'));
      await press();
      expect(h.toast.mock.lastCall?.[0].title).toBe('Couldn’t look up the lake you’re at.');
      await press();
      expect(screen.getByRole('button', { name: /Lake Morey/ })).toBeInTheDocument();
      expect(h.toast).toHaveBeenCalledTimes(2);
    });

    it('typing instead, or leaving, before the browser answers sends nothing', async () => {
      let answer = (_: unknown) => {};
      locate.mockImplementation((ok: (p: unknown) => void) => {
        answer = ok;
      });
      const { unmount } = await open();
      await press();
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'm' } });
      await act(async () => answer(at));
      expect(h.lookup).not.toHaveBeenCalled();
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
      expect(row()).toBeInTheDocument();
      await press();
      unmount();
      await act(async () => answer(at));
      expect(h.lookup).not.toHaveBeenCalled();
      expect(h.toast).not.toHaveBeenCalled();
    });

    it('a prompt nobody answers gives up, and a yes after that sends nothing', async () => {
      let answer = (_: unknown) => {};
      locate.mockImplementation((ok: (p: unknown) => void) => {
        answer = ok;
      });
      await open();
      vi.useFakeTimers();
      try {
        await press();
        act(() => vi.advanceTimersByTime(LOCATE_GIVE_UP_MS));
      } finally {
        vi.useRealTimers();
      }
      expect(h.toast).toHaveBeenCalledOnce();
      await act(async () => answer(at));
      expect(h.lookup).not.toHaveBeenCalled();
      expect(row()).toBeInTheDocument();
    });
  });

  it('brings itself into view once when it opens, gently unless motion is reduced', () => {
    vi.useFakeTimers();
    h.queries.set('waterBodies:searchByName', []);
    const into = vi.fn();
    const had = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    Element.prototype.scrollIntoView = into;
    try {
      render(<LakeNameSearch onPick={vi.fn()} />);
      const type = (value: string) => {
        fireEvent.change(screen.getByRole('searchbox'), { target: { value } });
        act(() => vi.advanceTimersByTime(NAME_SEARCH_DEBOUNCE_MS));
      };
      type('m');
      expect(into).not.toHaveBeenCalled();
      type('ma');
      expect(screen.getByText(/No lake by that name/)).toBeInTheDocument();
      expect(into).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', behavior: 'smooth' });
      // Typing on doesn't move the page again.
      type('mas');
      expect(into).toHaveBeenCalledTimes(1);
      // Cleared and started over with motion reduced, it goes straight there.
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced') }));
      type('');
      expect(screen.queryByText(/No lake by that name/)).toBeNull();
      type('ma');
      expect(into).toHaveBeenLastCalledWith({ block: 'nearest', behavior: 'auto' });
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      if (had) Object.defineProperty(Element.prototype, 'scrollIntoView', had);
      else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    }
  });

  it('leaves / alone while the author is typing elsewhere', async () => {
    const user = userEvent.setup();
    render(
      <>
        <textarea aria-label="Story" />
        <LakeNameSearch onPick={vi.fn()} />
      </>,
    );
    await user.click(screen.getByRole('textbox', { name: 'Story' }));
    await user.keyboard('/');
    expect(screen.getByRole('textbox', { name: 'Story' })).toHaveValue('/');
  });
});

describe('ReportHazardButton — the stacked hazard’s mount point (5.10)', () => {
  it('is inert until the flow is mounted', () => {
    render(<ReportHazardButton waterBodyId="b1" reportId="r1" />);
    expect(screen.getByRole('button', { name: /Report a new hazard/ })).toBeDisabled();
  });

  it('opens the mounted flow over the report and records where it started', () => {
    const stackedHazard = vi.fn(({ onClose }: { onClose: () => void }) => (
      <button type="button" onClick={onClose}>
        Stacked
      </button>
    ));
    render(
      <SheetSlotsProvider value={{ stackedHazard }}>
        <ReportHazardButton waterBodyId="b1" reportId="r1" />
      </SheetSlotsProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Report a new hazard/ }));
    expect(h.capture).toHaveBeenCalledWith('hazard_flow_started', { entry: 'report_sheet' });
    expect(stackedHazard.mock.calls[0]?.[0]).toMatchObject({ waterBodyId: 'b1', reportId: 'r1' });
    fireEvent.click(screen.getByRole('button', { name: 'Stacked' }));
    expect(screen.queryByRole('button', { name: 'Stacked' })).not.toBeInTheDocument();
  });
});

describe('EndTimePanel — the day and the ladder (5.6/5.7)', () => {
  function Panel({
    sunset,
    wentIn = false,
    lake = 'b1',
    photoEnd,
    startsOn,
    editing = false,
    sunAt,
  }: {
    sunset?: number;
    /** The lake's own sun, for the small hours. */
    sunAt?: (ms: number) => { sunriseMs: number; sunsetMs: number } | null;
    wentIn?: boolean;
    lake?: string | null;
    photoEnd?: number | null;
    /** The day the lake before it was seen. */
    startsOn?: number;
    editing?: boolean;
  }) {
    const [report, setReport] = useState<SheetReport>(() => ({
      id: 'r1',
      idempotencyKey: 'k1',
      sheet: {
        ...emptySheet(Date.now(), lake ?? undefined),
        collapsed: { ...emptySheet(0).collapsed },
        ...(wentIn ? { scalars: { ...emptySheet(0, 'b1').scalars, accident: { who: [] } } } : {}),
        ...(startsOn !== undefined ? { endDayMs: startsOn } : {}),
      },
      ...(startsOn !== undefined ? { startedWith: { endDayMs: startsOn } } : {}),
      photos: [],
      keptPhotoIds: [],
      bundleCandidateIds: [],
      unbundledHazardIds: [],
    }));
    latest = report;
    const dispatch = (action: Parameters<typeof sheetReducer>[1]) =>
      setReport((r) => ({ ...r, sheet: sheetReducer(r.sheet, action) }));
    panelDispatch = dispatch;
    return (
      <EndTimePanel
        report={report}
        body={
          sunAt !== undefined
            ? ({ sunAt } as never)
            : sunset === undefined
              ? null
              : ({ sunAt: () => sunAround(sunset) } as never)
        }
        dispatch={dispatch}
        setReport={(u) => setReport(u)}
        gaps={new Set()}
        editing={editing}
        timeZone={NH}
        photoEnd={photoEnd}
      />
    );
  }
  const sunAround = (sunset: number) => ({ sunriseMs: sunset - 9 * 3600_000, sunsetMs: sunset });
  let latest: SheetReport | undefined;
  let panelDispatch: ((action: Parameters<typeof sheetReducer>[1]) => void) | undefined;

  /** The founder's phone: the primary pointer is a finger, so "now" is on offer. */
  function coarsePointer() {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query === '(pointer: coarse)',
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        }) as unknown as MediaQueryList,
    );
  }
  // Only the clock is faked (never the timers — the async utils need those real): a typed
  // "6:15 AM" must sit in the past whatever hour the suite runs at.
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('preselects nothing once someone went through: that time stands for this one (D503)', () => {
    coarsePointer();
    render(<Panel wentIn />);
    expect(selectedValues((latest as SheetReport).sheet, 'endTime')).toEqual([]);
  });

  const ends = () => selectedValues((latest as SheetReport).sheet, 'endTime').map((v) => v.ms);

  it('under a finger, guesses nothing until there is a lake', () => {
    coarsePointer();
    render(<Panel lake={null} />);
    expect(ends()).toEqual([]);
  });

  it('under a finger, a photo’s day wins over the last lake’s, and the sheet’s own guess doesn’t', () => {
    coarsePointer();
    const yesterday = NOW - 27 * 3_600_000;
    const { rerender } = render(<Panel startsOn={NOW - 3 * 24 * 3_600_000} />);
    expect(ends()).toEqual([]);
    rerender(<Panel startsOn={NOW - 3 * 24 * 3_600_000} photoEnd={yesterday} />);
    expect(ends()).toEqual([yesterday]);
  });

  it('under a finger, a photo’s own time wins over the guess, and never over the author', () => {
    coarsePointer();
    const taken = NOW - 27 * 3_600_000;
    const { rerender } = render(<Panel />);
    expect(ends()).toEqual([Math.floor(NOW / 60_000) * 60_000]);
    rerender(<Panel photoEnd={taken} />);
    expect(ends()).toEqual([taken]);
    // Two days of them, and nobody can say.
    rerender(<Panel photoEnd={null} />);
    expect(ends()).toEqual([]);
    rerender(<Panel photoEnd={taken} />);
    expect(ends()).toEqual([taken]);
    // Reset takes the time off rather than giving it again, and leaves the day it was on.
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(ends()).toEqual([]);
    expect(screen.queryByRole('button', { name: /^Today/ })).toBeNull();
    fireEvent.click(
      screen.getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M$/ })[0] as HTMLElement,
    );
    expect(dayStartOf(ends()[0] as number, NH)).toBe(dayStartOf(taken, NH));
    const chose = ends();
    rerender(<Panel photoEnd={taken - 60_000} />);
    expect(ends()).toEqual(chose);
  });

  /** They look at something else and come back `ms` later. */
  const backAfter = (ms: number) => {
    vi.setSystemTime(Date.now() + ms);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
  };
  const nowChip = () => screen.getByRole('button', { name: /· now/ });
  const clockOf = (ms: number) =>
    new Intl.DateTimeFormat('en-US', { timeZone: NH, hour: 'numeric', minute: '2-digit' }).format(
      ms,
    );

  it('under a finger, now is now again when they come back, and the guess stays the minute it was', () => {
    coarsePointer();
    render(<Panel />);
    const guessed = ends();
    const said = clockOf(NOW);
    expect(nowChip()).toHaveTextContent(`${said} · now`);
    expect(nowChip()).toHaveAttribute('aria-pressed', 'true');
    backAfter(20 * 60_000);
    expect(nowChip()).toHaveTextContent(`${clockOf(NOW + 20 * 60_000)} · now`);
    expect(nowChip()).toHaveAttribute('aria-pressed', 'false');
    // An end that moved up by itself would read fresher than what they saw.
    expect(ends()).toEqual(guessed);
    expect(screen.getByRole('button', { name: said })).toHaveAttribute('aria-pressed', 'true');
    // And said to be theirs, it's the minute it was, exactly.
    fireEvent.click(screen.getByRole('button', { name: said }));
    expect(selectedValues((latest as SheetReport).sheet, 'endTime')).toEqual([
      { ms: guessed[0], precision: 'minute' },
    ]);
  });

  it('under a finger, now is the minute it’s pressed', () => {
    coarsePointer();
    render(<Panel />);
    vi.setSystemTime(NOW + 7 * 60_000);
    fireEvent.click(nowChip());
    const pressed = Math.floor((NOW + 7 * 60_000) / 60_000) * 60_000;
    expect(ends()).toEqual([pressed]);
    expect(nowChip()).toHaveTextContent(`${clockOf(pressed)} · now`);
    expect(nowChip()).toHaveAttribute('aria-pressed', 'true');
  });

  it('under a finger, now keeps time while the sheet is open, and an answer given as now doesn’t', () => {
    // On the minute, and in the dark, so nothing is guessed.
    const from = Math.floor(NOW / 60_000) * 60_000;
    vi.useFakeTimers({ now: from });
    const pass = (minutes: number) => act(() => void vi.advanceTimersByTime(minutes * 60_000));
    const row = () =>
      screen.getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M/ }).map((b) => b.textContent);
    coarsePointer();
    render(<Panel sunset={from - 3 * 3_600_000} />);
    const rest = row().slice(1);
    pass(10);
    expect(row()).toEqual([`${clockOf(from + 10 * 60_000)} · now`, ...rest]);
    fireEvent.click(nowChip());
    const given = from + 10 * 60_000;
    expect(ends()).toEqual([given]);
    pass(5);
    // Still the minute they gave, in the same place, and nothing calls it now.
    expect(ends()).toEqual([given]);
    expect(row().slice(0, 3)).toEqual([clockOf(given), ...rest]);
    expect(screen.getByRole('button', { name: clockOf(given) })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Pressed again it's what it says.
    fireEvent.click(screen.getByRole('button', { name: clockOf(given) }));
    expect(ends()).toEqual([given]);
    // Another answer, and now is on offer again.
    fireEvent.click(screen.getByRole('button', { name: rest[0] as string }));
    expect(nowChip()).toHaveTextContent(`${clockOf(from + 15 * 60_000)} · now`);
  });

  it('under a finger, now stays on offer beside the sheet’s own guess while the sheet is open', () => {
    const from = Math.floor(NOW / 60_000) * 60_000;
    vi.useFakeTimers({ now: from });
    coarsePointer();
    render(<Panel />);
    const guessed = ends();
    act(() => void vi.advanceTimersByTime(15 * 60_000));
    expect(ends()).toEqual(guessed);
    expect(nowChip()).toHaveTextContent(`${clockOf(from + 15 * 60_000)} · now`);
    fireEvent.click(nowChip());
    expect(ends()).toEqual([from + 15 * 60_000]);
  });

  it('under a finger, coming back in the evening keeps the morning beside now and the guess', () => {
    coarsePointer();
    render(<Panel sunset={NOW + 3_600_000} />);
    const guessed = clockOf(ends()[0] as number);
    backAfter(4 * 3_600_000);
    // The end's own chips come first; Started's follow.
    const clocks = screen
      .getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M/ })
      .map((b) => b.textContent)
      .slice(0, 3);
    // The sun rose nine hours before it set here, so its morning is 7:00.
    expect(clocks).toEqual(['3:52 PM · now', guessed, '7:00 AM']);
  });

  it('on a desk, coming back brings later half hours, and still no "now"', () => {
    render(<Panel />);
    const first = () =>
      screen.getAllByRole('button', { name: /^\d{1,2}:(00|30) [AP]M$/ })[0]?.textContent;
    const was = first();
    backAfter(2 * 3_600_000);
    expect(first()).not.toBe(was);
    expect(screen.queryByRole('button', { name: /· now/ })).toBeNull();
    expect(ends()).toEqual([]);
  });

  it('the guess goes when the lake turns out to be in the dark', () => {
    coarsePointer();
    const { rerender } = render(<Panel />);
    expect(ends()).toHaveLength(1);
    rerender(<Panel sunset={NOW - 3 * 3_600_000} />);
    expect(ends()).toEqual([]);
  });

  describe('in the small hours, before the sun is up at the lake (D785)', () => {
    const MORNING = Date.parse('2027-01-02T00:30:00-05:00');
    const lakeSun = (ms: number) => sunTimes(ms, 43.65, -72.15, NH);
    const dayChip = () => document.querySelector('[data-attr="sheet-day"]')?.textContent;

    it('shows yesterday and its times, and chooses nothing', () => {
      vi.setSystemTime(MORNING);
      render(<Panel sunAt={lakeSun} />);
      expect(dayChip()).toContain('Fri, Jan 1');
      expect(ends()).toEqual([]);
      expect((latest as SheetReport).sheet.endDayMs).toBeUndefined();
      const [first] = screen.getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M$/ });
      fireEvent.click(first as HTMLElement);
      expect(dayStartOf(ends()[0] as number, NH)).toBe(Date.parse('2027-01-01T00:00:00-05:00'));
    });

    it('is today’s once the sun is up, unless they picked the day it showed', async () => {
      vi.setSystemTime(MORNING);
      const { unmount } = render(<Panel sunAt={lakeSun} />);
      backAfter(9 * 3_600_000);
      expect(dayChip()).toContain('Today · Sat, Jan 2');
      unmount();
      vi.setSystemTime(MORNING);
      render(<Panel sunAt={lakeSun} />);
      // The day after the one that's shown is there to pick too; the one it shows is the last but one.
      fireEvent.click((await openDays()).at(-2) as HTMLElement);
      expect(dayStartOf((latest as SheetReport).sheet.endDayMs as number, NH)).toBe(
        Date.parse('2027-01-01T00:00:00-05:00'),
      );
      backAfter(9 * 3_600_000);
      expect(dayChip()).toContain('Fri, Jan 1');
    });

    it('is today when they pick it', async () => {
      vi.setSystemTime(MORNING);
      render(<Panel sunAt={lakeSun} />);
      fireEvent.click((await openDays()).at(-1) as HTMLElement);
      expect(dayChip()).toContain('Today · Sat, Jan 2');
      expect(ends()).toEqual([]);
    });

    it('keeps the day when a time on it is taken off', () => {
      vi.setSystemTime(MORNING);
      render(<Panel sunAt={lakeSun} />);
      act(() =>
        panelDispatch?.({
          type: 'select',
          field: 'endTime',
          key: 'chosen',
          value: { ms: Date.parse('2027-01-01T13:07:00-05:00'), precision: 'minute' },
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
      expect(ends()).toEqual([]);
      expect(screen.getByText(/The day is still Friday, Jan 1/)).toBeInTheDocument();
      backAfter(9 * 3_600_000);
      expect(dayChip()).toContain('Fri, Jan 1');
    });
  });

  it('on a desk, a photo’s time is left to the author', () => {
    render(<Panel photoEnd={NOW - 3_600_000} />);
    expect(ends()).toEqual([]);
  });

  it('under a finger, preselects the minute in daylight, and lets go of it for another day', async () => {
    coarsePointer();
    render(<Panel />);
    const [end] = selectedValues((latest as SheetReport).sheet, 'endTime');
    expect(end?.precision).toBe('minute');
    expect(screen.getByRole('button', { name: /· now/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Today/ }));
    const days = within(
      await screen.findByRole('group', { name: 'Which day was it?' }),
    ).getAllByRole('button');
    const yesterday = days.filter((d) => !(d as HTMLButtonElement).disabled).at(-2) as HTMLElement;
    fireEvent.click(yesterday);
    // They've said which day, and not when: the guess was of today, and the question is still open.
    expect(ends()).toEqual([]);
    expect((latest as SheetReport).sheet.fields.endTime.touched).toBe(false);
    // The ladder moved with the day: the same clocks, none of them "now", none of them chosen.
    expect(screen.queryByRole('button', { name: /· now/ })).not.toBeInTheDocument();
    const chips = screen.getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M$/ });
    expect(chips.map((c) => c.getAttribute('aria-pressed'))).not.toContain('true');
    fireEvent.click(chips[0] as HTMLElement);
    expect(ends()[0]).toBeLessThan((end?.ms ?? 0) - 12 * 3_600_000);
    expect((latest as SheetReport).sheet.endDayMs).toBeUndefined();
  });

  it('under a finger, today picked again has the guess back', async () => {
    coarsePointer();
    render(<Panel />);
    const guessed = ends();
    // The day it's on already changes nothing.
    fireEvent.click((await openDays()).at(-1) as HTMLElement);
    expect(ends()).toEqual(guessed);
    fireEvent.click((await openDays()).at(-3) as HTMLElement);
    expect(ends()).toEqual([]);
    fireEvent.click((await openDays()).at(-1) as HTMLElement);
    expect(ends()).toEqual(guessed);
  });

  it('under a finger, today picked over a photo’s day is not guessed off it', async () => {
    coarsePointer();
    render(<Panel photoEnd={NOW - 3 * 24 * 3_600_000} />);
    expect(ends()).toHaveLength(1);
    fireEvent.click((await openDays()).at(-1) as HTMLElement);
    expect(ends()).toEqual([]);
    expect(screen.getByRole('button', { name: /^Today/ })).toBeInTheDocument();
  });

  it('on a desk, offers no "now" and preselects nothing — a few half hours and Another time', () => {
    render(<Panel />);
    expect(selectedValues((latest as SheetReport).sheet, 'endTime')).toEqual([]);
    expect(screen.queryByRole('button', { name: /· now/ })).not.toBeInTheDocument();
    // One short row: three half hours and the picker. Nothing to wrap.
    const timeChips = screen
      .getAllByRole('button')
      .filter((b) => /^\d{1,2}:\d{2} [AP]M$/.test(b.textContent ?? ''));
    expect(timeChips).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Another time' })).toBeInTheDocument();
  });

  it('under a finger, yesterday picked in the evening offers that day’s light, and no time of tonight’s', async () => {
    coarsePointer();
    const sunset = NOW - 3 * 3_600_000;
    render(<Panel sunset={sunset} />);
    fireEvent.click((await openDays()).at(-2) as HTMLElement);
    const chips = screen
      .getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M/ })
      .map((b) => b.textContent);
    expect(chips).toHaveLength(3);
    expect(chips).not.toContain(clockOf(NOW));
    expect(chips).toEqual(endTimesOverTheDay(sunAround(sunset), NH).map((c) => clockOf(c.ms)));
  });

  it('under a finger in the evening, the time that steps out of a narrow row is never the morning’s', () => {
    coarsePointer();
    const stepsOut = () =>
      screen
        .getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M/ })
        // The row beside End, and not the one beside Started.
        .slice(0, 3)
        .map((chip) => /@max-/.test(chip.parentElement?.className ?? ''));
    const { unmount } = render(<Panel sunset={NOW - 3 * 3_600_000} />);
    expect(stepsOut()).toEqual([false, true, false]);
    unmount();
    // By day it's the earliest.
    render(<Panel />);
    expect(stepsOut()).toEqual([false, false, true]);
  });

  it('on a desk, picking a day answers which day, and never when', async () => {
    render(<Panel />);
    fireEvent.click(screen.getByRole('button', { name: /^Today/ }));
    const days = within(
      await screen.findByRole('group', { name: 'Which day was it?' }),
    ).getAllByRole('button');
    const yesterday = days.filter((d) => !(d as HTMLButtonElement).disabled).at(-2) as HTMLElement;
    fireEvent.click(yesterday);
    expect(ends()).toEqual([]);
    // Folded, the question says the day and no time.
    expect(sectionSummary((latest as SheetReport).sheet, 'endTime', NH)).toMatch(
      /^\w{3}, \w{3} \d{1,2}$/,
    );
    // That day is up, with its half hours to choose from.
    expect(screen.queryByRole('button', { name: /^Today/ })).toBeNull();
    const chips = screen.getAllByRole('button', { name: /^\d{1,2}:(00|30) [AP]M$/ });
    fireEvent.click(chips[0] as HTMLElement);
    const [chosen] = selectedValues((latest as SheetReport).sheet, 'endTime');
    expect(chosen?.precision).toBe('half_hour');
    expect(NOW - (chosen?.ms ?? 0)).toBeGreaterThan(12 * 3_600_000);
    expect(screen.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument();
  });

  it('under a finger, guesses the time on the day the report was started with, and no other', () => {
    coarsePointer();
    render(<Panel />);
    const guess = ends();
    expect(guess).toHaveLength(1);
    act(() => panelDispatch?.({ type: 'pickEndDay', ms: NOW - 86_400_000 }));
    expect(ends()).toEqual([]);
    act(() => panelDispatch?.({ type: 'pickEndDay', ms: NOW }));
    expect(ends()).toEqual(guess);
  });

  it('an end set off the chips is said under them, and Reset has the guess back', () => {
    coarsePointer();
    render(<Panel />);
    // The ruler's drag lands on a half minute no chip offers.
    act(() => {
      panelDispatch?.({
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { ms: Date.now() - 47 * 60_000 + 30_000, precision: 'minute' },
      });
    });
    // Its chips stay where they are, none of them pressed but the one for any other time.
    expect(screen.getByRole('button', { name: /· now/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getAllByRole('button', { name: 'Another time' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Another time' })[0]).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    // Back to the default: the pinned minute is selected again.
    const [end] = selectedValues((latest as SheetReport).sheet, 'endTime');
    expect(end?.precision).toBe('minute');
    expect(screen.getByRole('button', { name: /· now/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(`Your end time is ${clockOf(NOW)} again.`)).toBeInTheDocument();
    // Said while it's so.
    fireEvent.click(
      screen.getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M$/ })[0] as HTMLElement,
    );
    expect(screen.queryByText(/^Your end time is/)).toBeNull();
  });

  it('Reset beside End leaves the day and the start as they were, and says so', async () => {
    render(<Panel />);
    setTimes(threeBack + 60_000, threeBack - 90 * 60_000);
    fireEvent.click((await openDays()).at(-2) as HTMLElement);
    const began = start();
    // Moved to another day the end is on none of its chips, and they're up all the same.
    const chips = () => screen.getAllByRole('button', { name: /^\d{1,2}:(00|30) [AP]M$/ });
    expect(chips().length).toBeGreaterThanOrEqual(3);
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset' })[0] as HTMLElement);
    expect(ends()).toEqual([]);
    expect(start()).toBe(began);
    expect(screen.queryByRole('button', { name: /^Today/ })).toBeNull();
    expect(
      screen.getByText(/^Your end time is off\. The day is still \w+, \w+ \d+\.$/),
    ).toBeInTheDocument();
    // Said of the day it named, and not of one picked since.
    fireEvent.click((await openDays()).at(-3) as HTMLElement);
    expect(ends()).toEqual([]);
    expect(screen.queryByText(/^Your end time is off/)).toBeNull();
    fireEvent.click((await openDays()).at(-2) as HTMLElement);
    fireEvent.click(chips()[0] as HTMLElement);
    expect(dayStartOf(ends()[0] as number, NH)).toBe(dayStartOf(began as number, NH));
    expect(screen.queryByText(/^Your end time is off/)).toBeNull();
  });

  it('Reset beside Started takes the start off, and says the length went with it', () => {
    render(<Panel />);
    setTimes(threeBack, threeBack - 47 * 60_000);
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset' }).at(-1) as HTMLElement);
    expect(start()).toBeUndefined();
    expect(ends()).toEqual([threeBack]);
    expect(screen.getByText('Your start time is off, and how long with it.')).toBeInTheDocument();
    // Said of the end it was beside, and old news once there's another.
    setTimes(threeBack - 30 * 60_000);
    expect(screen.queryByText('Your start time is off, and how long with it.')).toBeNull();
  });

  it('a length they gave goes along with every end, and a start they gave stays', () => {
    render(<Panel />);
    setTimes(threeBack);
    fireEvent.click(screen.getByRole('button', { name: 'How long' }));
    const box = screen.getByLabelText('How long you were on the ice, in minutes');
    fireEvent.change(box, { target: { value: '90' } });
    const chip = () =>
      screen.getAllByRole('button', { name: /^\d{1,2}:(00|30) [AP]M$/ })[0] as HTMLElement;
    fireEvent.click(chip());
    const [end] = ends() as [number];
    expect(end).not.toBe(threeBack);
    expect(start()).toBe(end - 90 * 60_000);
    expect(box).toHaveValue('90');
    // Said to be nothing: it's what they gave.
    expect(screen.queryByText(/^Your start is now/)).toBeNull();
    setTimes(threeBack, threeBack - 60 * 60_000);
    fireEvent.click(chip());
    expect(start()).toBe(threeBack - 60 * 60_000);
  });

  it('End’s help speaks of the ruler only where there is one', async () => {
    const help = async () => {
      const view = render(<Panel />);
      fireEvent.click(screen.getByRole('button', { name: 'End' }));
      const words = (await screen.findByText(/day’s ruler|clock at the lake/)).textContent;
      view.unmount();
      return words;
    };
    expect(await help()).toMatch(/ruler/);
    h.phone = true;
    expect(await help()).toBe('When you got off the ice, by the clock at the lake.');
  });

  it('Another time is a time-only input on the chosen day', () => {
    coarsePointer();
    render(<Panel />);
    // Two rows offer "Another time"; the end row's comes first.
    fireEvent.click(screen.getAllByRole('button', { name: 'Another time' })[0] as HTMLElement);
    const input = screen.getByLabelText('The minute you got off the ice');
    expect(input).toHaveAttribute('type', 'time');
    fireEvent.change(input, { target: { value: '06:15' } });
    const [end] = selectedValues((latest as SheetReport).sheet, 'endTime');
    expect(end).toBeDefined();
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: NH,
      hour: 'numeric',
      minute: '2-digit',
      hour12: false,
    }).format(end?.ms);
    expect(parts).toBe('06:15');
  });

  it('after dark, asks which day and when, and preselects nothing', () => {
    coarsePointer();
    render(<Panel sunset={Date.now() - 3 * 3600_000} />);
    expect(screen.getByText(/It's after dark/)).toBeInTheDocument();
    expect(selectedValues((latest as SheetReport).sheet, 'endTime')).toEqual([]);
  });

  it('after dark, the question is under the times, so it takes nothing out from over them as it goes', () => {
    render(<Panel sunset={NOW - 3 * 3_600_000} />);
    const chip = screen.getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M$/ })[0] as HTMLElement;
    const asked = screen.getByText(/It's after dark/);
    expect(chip.compareDocumentPosition(asked)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.click(chip);
    expect(screen.queryByText(/It's after dark/)).toBeNull();
  });

  it('after dark, Reset doesn’t ask again which day it was, with the day chosen above it', () => {
    render(<Panel sunset={NOW - 3 * 3_600_000} />);
    fireEvent.click(
      screen.getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M$/ })[0] as HTMLElement,
    );
    setTimes(NOW - 95 * 60_000);
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset' })[0] as HTMLElement);
    expect(screen.getByText(/^Your end time is off/)).toBeInTheDocument();
    expect(screen.queryByText(/It's after dark/)).toBeNull();
  });

  it('opening How long leaves the start’s own box open', () => {
    render(<Panel />);
    fireEvent.click(
      screen.getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M$/ })[0] as HTMLElement,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Another time' }).at(-1) as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'How long' }));
    expect(screen.getByLabelText('The minute you got on the ice')).toBeInTheDocument();
    expect(screen.getByLabelText(/^How long you were/)).toBeInTheDocument();
  });

  it('after dark, a skate from that morning is one of the times to press', () => {
    // Lit for the nine hours up to three hours ago.
    const sunset = NOW - 3 * 3_600_000;
    render(<Panel sunset={sunset} />);
    const chips = screen
      .getAllByRole('button')
      .filter((b) => /^\d{1,2}:(00|30) [AP]M$/.test(b.textContent ?? ''));
    expect(chips).toHaveLength(3);
    fireEvent.click(chips[2] as HTMLElement);
    const [end] = selectedValues((latest as SheetReport).sheet, 'endTime');
    expect(end?.precision).toBe('half_hour');
    // An hour or so before the middle of the light.
    const hoursBeforeSunset = (sunset - (end?.ms ?? 0)) / 3_600_000;
    expect(hoursBeforeSunset).toBeGreaterThanOrEqual(5.5);
    expect(hoursBeforeSunset).toBeLessThan(6);
  });

  it('offers the half hours before the end as start chips, and one sets the start', () => {
    coarsePointer();
    render(<Panel />);
    const [end] = selectedValues((latest as SheetReport).sheet, 'endTime');
    const expected = startTimeChips(end?.ms as number, NH);
    const clock = new Intl.DateTimeFormat('en-US', {
      timeZone: NH,
      hour: 'numeric',
      minute: '2-digit',
    });
    // The deepest chip's clock is the start row's alone — the end ladder stops a chip earlier.
    const deepest = expected[2] as number;
    fireEvent.click(screen.getByRole('button', { name: clock.format(deepest) }));
    expect((latest as SheetReport).sheet.scalars.skateStartTime).toBe(deepest);
    // How long reads back from it.
    expect(screen.getByRole('button', { name: /\d h \d{2}/ })).toBeInTheDocument();
  });

  /** The calendar's live days, oldest first. */
  const openDays = async () => {
    fireEvent.click(document.querySelector('[data-attr="sheet-day"]') as HTMLElement);
    return within(await screen.findByRole('group', { name: 'Which day was it?' }))
      .getAllByRole('button')
      .filter((d) => !(d as HTMLButtonElement).disabled) as HTMLElement[];
  };
  const start = () => (latest as SheetReport).sheet.scalars.skateStartTime;
  const at = (ms: number | undefined) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone: NH,
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(ms);

  it('another day takes the start along: the same two clocks, the same length', async () => {
    render(<Panel />);
    const end = Math.floor(NOW / 1_800_000) * 1_800_000 - 1_800_000;
    act(() => {
      panelDispatch?.({
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { ms: end, precision: 'half_hour' },
      });
      panelDispatch?.({ type: 'setScalar', key: 'skateStartTime', value: end - 2 * 3_600_000 });
    });
    fireEvent.click((await openDays()).at(-3) as HTMLElement);
    expect(ends()).toEqual([end - 48 * 3_600_000]);
    expect(start()).toBe(end - 50 * 3_600_000);
    expect(screen.getByRole('button', { name: '2 h 00' })).toBeInTheDocument();
    // And back again.
    fireEvent.click((await openDays()).at(-1) as HTMLElement);
    expect(ends()).toEqual([end]);
    expect(start()).toBe(end - 2 * 3_600_000);
    // An end taken off and given again on another day doesn't leave the start behind either.
    fireEvent.click((await openDays()).at(-3) as HTMLElement);
    act(() => panelDispatch?.({ type: 'deselect', field: 'endTime', key: 'chosen' }));
    fireEvent.click((await openDays()).at(-1) as HTMLElement);
    fireEvent.click(
      screen.getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M$/ })[0] as HTMLElement,
    );
    expect((ends()[0] as number) - (start() as number)).toBeLessThan(24 * 3_600_000);
  });

  it('an end sent past midnight, to the oldest day and back is no skate of 25 hours', async () => {
    vi.setSystemTime(Date.UTC(2027, 0, 17, 2, 0)); // 9 PM on the lake, Saturday
    render(<Panel />);
    const boxes = () => screen.getAllByRole('button', { name: 'Another time' });
    const open = 'The minute you got off the ice';
    const endAt = (value: string) => {
      if (screen.queryByLabelText(open) === null) fireEvent.click(boxes()[0] as HTMLElement);
      fireEvent.change(screen.getByLabelText(open), { target: { value } });
    };
    endAt('16:00');
    fireEvent.click(boxes().at(-1) as HTMLElement);
    fireEvent.change(screen.getByLabelText('The minute you got on the ice'), {
      target: { value: '14:30' },
    });
    expect(screen.getByRole('button', { name: '1 h 30' })).toBeInTheDocument();
    expect(screen.queryByText(/^That’s on /)).toBeNull();
    endAt('00:30');
    fireEvent.click((await openDays())[0] as HTMLElement);
    // Half an hour past midnight, so the afternoon before it: another day, and it says which.
    expect([at(start()), at(ends()[0])]).toEqual(['Fri 2:30 PM', 'Sat 12:30 AM']);
    expect(screen.getByText('That’s on Friday, Jan 8.')).toBeInTheDocument();
    fireEvent.click((await openDays()).at(-1) as HTMLElement);
    endAt('16:00');
    expect([at(start()), at(ends()[0])]).toEqual(['Sat 2:30 PM', 'Sat 4:00 PM']);
    expect(screen.getByRole('button', { name: '1 h 30' })).toBeInTheDocument();
    expect(screen.queryByText(/^That’s on /)).toBeNull();
  });

  it('says so when a new end moves the start they typed to another day, until it isn’t so', () => {
    vi.setSystemTime(Date.UTC(2027, 0, 17, 0, 0)); // 7 PM on the lake, Saturday
    render(<Panel />);
    const others = () => screen.getAllByRole('button', { name: 'Another time' });
    fireEvent.click(others()[0] as HTMLElement);
    const endAt = (value: string) =>
      fireEvent.change(screen.getByLabelText('The minute you got off the ice'), {
        target: { value },
      });
    const startAt = (value: string) =>
      fireEvent.change(screen.getByLabelText('The minute you got on the ice'), {
        target: { value },
      });
    endAt('13:00');
    fireEvent.click(others().at(-1) as HTMLElement);
    startAt('14:00');
    expect(at(start())).toBe('Fri 2:00 PM');
    expect(screen.getByText('That’s on Friday, Jan 15.')).toBeInTheDocument();
    // Typed a digit at a time, it's one move, and said until the last of them.
    const words = 'Your start is now 2:00 PM today, not yesterday.';
    endAt('16:00');
    endAt('16:03');
    expect(at(start())).toBe('Sat 2:00 PM');
    expect(screen.getByText(words).closest('[role="status"]')).not.toBeNull();
    // A start they give again is theirs.
    startAt('14:05');
    expect(screen.queryByText(/^Your start is now/)).toBeNull();
  });

  it('says nothing of a start that went along with the day they picked', async () => {
    render(<Panel />);
    const end = Math.floor(NOW / 1_800_000) * 1_800_000 - 1_800_000;
    act(() => {
      panelDispatch?.({
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { ms: end, precision: 'half_hour' },
      });
      panelDispatch?.({ type: 'setScalar', key: 'skateStartTime', value: end - 3_600_000 });
    });
    fireEvent.click((await openDays()).at(-2) as HTMLElement);
    expect(start()).toBe(end - 25 * 3_600_000);
    expect(screen.queryByText(/^Your start is now/)).toBeNull();
  });

  it('under a finger, Reset leaves the day, and the guess is back once today is', async () => {
    coarsePointer();
    render(<Panel />);
    const [now] = ends() as [number];
    act(() =>
      panelDispatch?.({ type: 'setScalar', key: 'skateStartTime', value: now - 3_600_000 }),
    );
    fireEvent.click((await openDays()).at(-3) as HTMLElement);
    fireEvent.click(screen.getAllByRole('button', { name: 'Another time' })[0] as HTMLElement);
    fireEvent.change(screen.getByLabelText('The minute you got off the ice'), {
      target: { value: '16:07' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Another time' })[0] as HTMLElement);
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset' })[0] as HTMLElement);
    expect(ends()).toEqual([]);
    expect(screen.queryByRole('button', { name: /^Today/ })).toBeNull();
    fireEvent.click((await openDays()).at(-1) as HTMLElement);
    fireEvent.click(nowChip());
    expect(ends()).toEqual([now]);
    expect(start()).toBeLessThan(now);
    expect(start()).toBeGreaterThan(now - 24 * 3_600_000);
  });

  it('on the oldest day offers times that can post, and says from when', async () => {
    render(<Panel />);
    fireEvent.click((await openDays())[0] as HTMLElement);
    expect(ends()).toEqual([]);
    fireEvent.click(
      screen.getAllByRole('button', { name: /^\d{1,2}:\d{2} [AP]M$/ })[0] as HTMLElement,
    );
    const [end] = ends() as [number];
    expect(freshnessRefusal(end, NOW)).toBeNull();
    const limit = document.querySelector('[data-slot="end-limit"]') as HTMLElement;
    const from = new Intl.DateTimeFormat('en-US', {
      timeZone: NH,
      hour: 'numeric',
      minute: '2-digit',
    }).format(Math.ceil((NOW - 7 * 24 * 3_600_000) / 60_000) * 60_000);
    expect(limit).toHaveTextContent(`so on this day it has to be ${from} or later.`);
    expect(limit).not.toHaveTextContent(/too long ago/);
    // A time from before then is kept as it was typed, and said to be too old.
    fireEvent.click(screen.getAllByRole('button', { name: 'Another time' })[0] as HTMLElement);
    fireEvent.change(screen.getByLabelText('The minute you got off the ice'), {
      target: { value: '00:05' },
    });
    expect(at(ends()[0])).toMatch(/12:05 AM$/);
    expect(document.querySelector('[data-slot="end-limit"]')).toHaveTextContent(
      /^That’s too long ago\./,
    );
    // Any other day says nothing about it.
    fireEvent.click((await openDays()).at(-2) as HTMLElement);
    expect(document.querySelector('[data-slot="end-limit"]')).toBeNull();
  });

  it('the oldest day keeps the times they gave, says they’re too old, and offers ones that aren’t', async () => {
    render(<Panel />);
    // Two hours ago, a week ago, is out of the week by two hours.
    const end = Math.floor(NOW / 60_000) * 60_000 - 2 * 3_600_000;
    act(() => {
      panelDispatch?.({
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { ms: end, precision: 'minute' },
      });
      panelDispatch?.({ type: 'setScalar', key: 'skateStartTime', value: end - 90 * 60_000 });
    });
    const days = await openDays();
    fireEvent.click(days[0] as HTMLElement);
    const week = 7 * 24 * 3_600_000;
    expect(ends()).toEqual([end - week]);
    expect(start()).toBe(end - week - 90 * 60_000);
    expect(document.querySelector('[data-slot="end-limit"]')).toHaveTextContent(
      /^That’s too long ago\. Reports can be posted up to a week .* or later\.$/,
    );
    // Their time is still up, with the day's own beside it, and folded away it still says so.
    expect(screen.getAllByRole('button', { name: 'Reset' }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /^When/ }));
    expect(screen.getByRole('button', { name: /^When/ })).toHaveTextContent('Too long ago');
    fireEvent.click(screen.getByRole('button', { name: /^When/ }));
    fireEvent.click(
      screen.getAllByRole('button', { name: /^\d{1,2}:(00|30) [AP]M$/ })[0] as HTMLElement,
    );
    expect(freshnessRefusal(ends()[0] as number, NOW)).toBeNull();
    expect(document.querySelector('[data-slot="end-limit"]')).not.toHaveTextContent(/too long ago/);
  });

  it('a time that hasn’t come yet is kept as typed, and said so', () => {
    vi.setSystemTime(Date.UTC(2027, 0, 16, 16, 52, 20)); // 11:52:20 AM on the lake
    render(<Panel />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Another time' })[0] as HTMLElement);
    const box = screen.getByLabelText('The minute you got off the ice');
    fireEvent.change(box, { target: { value: '12:08' } });
    expect(at(ends()[0])).toMatch(/12:08 PM$/);
    expect(box).toBeInvalid();
    expect(box).toHaveAccessibleDescription(whenWords('on_ice').notYet);
    // The minute it is, is no slip.
    fireEvent.change(box, { target: { value: '11:52' } });
    expect(at(ends()[0])).toMatch(/11:52 AM$/);
    expect(box).toBeValid();
    fireEvent.change(box, { target: { value: '15:00' } });
    fireEvent.click(screen.getByRole('button', { name: /^When/ }));
    expect(screen.getByRole('button', { name: /^When/ })).toHaveTextContent('Not yet');
  });

  it('a time rounded up a few minutes stands as typed, and says what the report will say', () => {
    vi.setSystemTime(Date.UTC(2027, 0, 16, 16, 52, 20)); // 11:52:20 AM on the lake
    render(<Panel />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Another time' })[0] as HTMLElement);
    const box = screen.getByLabelText('The minute you got off the ice');
    fireEvent.change(box, { target: { value: '12:00' } });
    expect(at(ends()[0])).toMatch(/12:00 PM$/);
    expect(box).toBeValid();
    expect(screen.getByText(whenWords('on_ice').ahead('12:00 PM'))).toBeInTheDocument();
    // Off the ladder it stays up with the picker closed.
    fireEvent.click(screen.getAllByRole('button', { name: 'Another time' })[0] as HTMLElement);
    expect(screen.getByText(whenWords('on_ice').ahead('12:00 PM'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^When/ }));
    expect(screen.getByRole('button', { name: /^When/ })).not.toHaveTextContent('Not yet');
  });

  it('How long says one length, in the box and beside it', () => {
    render(<Panel />);
    const end = Math.floor(NOW / 60_000) * 60_000 - 3 * 3_600_000;
    const endAt = (ms: number) =>
      act(() =>
        panelDispatch?.({
          type: 'select',
          field: 'endTime',
          key: 'chosen',
          value: { ms, precision: 'minute' },
        }),
      );
    endAt(end);
    fireEvent.click(screen.getByRole('button', { name: 'How long' }));
    let box = screen.getByLabelText('How long you were on the ice, in minutes');
    const typed = (value: string) => fireEvent.change(box, { target: { value } });
    typed('90');
    expect(box).toHaveValue('90');
    expect(screen.getByRole('button', { name: '1 h 30' })).toBeInTheDocument();
    // The end moves an hour back, and the start stays where it was.
    endAt(end - 3_600_000);
    expect(screen.getByRole('button', { name: '0 h 30' })).toBeInTheDocument();
    expect(box).toHaveValue('30');
    // One that can't be is said to be, and leaves nothing of the digits before it.
    typed('9');
    typed('9x');
    expect(box).toHaveValue('9x');
    expect(box).toBeInvalid();
    expect(start()).toBeUndefined();
    // Closed and opened again, it isn't back with nothing said of it.
    fireEvent.click(screen.getByRole('button', { name: 'How long' }));
    fireEvent.click(screen.getByRole('button', { name: 'How long' }));
    box = screen.getByLabelText('How long you were on the ice, in minutes');
    expect(box).toHaveValue('');
    typed('9x');
    typed('');
    expect(box).toBeValid();
    typed('0');
    expect(screen.getByText('Enter a duration greater than zero.')).toBeInTheDocument();
    // A start set another way is the answer.
    act(() =>
      panelDispatch?.({ type: 'setScalar', key: 'skateStartTime', value: end - 2 * 3_600_000 }),
    );
    expect(box).toHaveValue('60');
    expect(screen.queryByText('Enter a duration greater than zero.')).toBeNull();
    // An end before the start is no length, and that's said where it happened.
    endAt(end - 4 * 3_600_000);
    expect(box).toHaveValue('');
    expect(screen.getByText(SKATE_WINDOW_WORDS.backward)).toBeInTheDocument();
    expect(start()).toBe(end - 2 * 3_600_000);
    // Folded, it still has something to put right.
    const when = screen.getByRole('button', { name: /^When/ });
    fireEvent.click(when);
    expect(when).toHaveTextContent('Check the times');
    fireEvent.click(when);
    endAt(end);
    expect(screen.queryByText(SKATE_WINDOW_WORDS.backward)).toBeNull();
    expect(when).not.toHaveTextContent('Check the times');
  });

  /** An end three hours back, to the minute. */
  const threeBack = Math.floor(NOW / 60_000) * 60_000 - 3 * 3_600_000;
  const setTimes = (endMs: number, startMs?: number, precision: 'minute' | 'gps' = 'minute') =>
    act(() => {
      const value = { ms: endMs, precision };
      panelDispatch?.({ type: 'select', field: 'endTime', key: 'chosen', value });
      if (startMs !== undefined)
        panelDispatch?.({ type: 'setScalar', key: 'skateStartTime', value: startMs });
    });

  it('a length of a day or more stays as typed, and is said to be too long until it isn’t', () => {
    render(<Panel />);
    setTimes(threeBack);
    fireEvent.click(screen.getByRole('button', { name: 'How long' }));
    const box = screen.getByLabelText('How long you were on the ice, in minutes');
    const typed = (value: string) => fireEvent.change(box, { target: { value } });
    typed('1500');
    expect(box).toHaveValue('1500');
    expect(box).toBeInvalid();
    expect(box).toHaveAccessibleDescription(SKATE_WINDOW_WORDS.too_long);
    // Kept, so *Post* has it to refuse.
    expect(start()).toBe(threeBack - 1500 * 60_000);
    typed('1440');
    expect(screen.getByText(SKATE_WINDOW_WORDS.too_long)).toBeInTheDocument();
    typed('1439');
    expect(box).toBeValid();
    expect(screen.queryByText(SKATE_WINDOW_WORDS.too_long)).toBeNull();
  });

  it('pressing How long opens and closes its box, and never takes a typed start off', () => {
    render(<Panel />);
    setTimes(threeBack);
    fireEvent.click(screen.getAllByRole('button', { name: 'Another time' }).at(-1) as HTMLElement);
    const clockThen = new Intl.DateTimeFormat('en-GB', {
      timeZone: NH,
      hour: '2-digit',
      minute: '2-digit',
    }).format(threeBack - 47 * 60_000);
    fireEvent.change(screen.getByLabelText('The minute you got on the ice'), {
      target: { value: clockThen },
    });
    const typed = start();
    expect(typed).toBe(threeBack - 47 * 60_000);
    const chip = screen.getByRole('button', { name: '0 h 47' });
    const box = () => screen.queryByLabelText('How long you were on the ice, in minutes');
    for (const open of [true, false, true, false]) {
      fireEvent.click(chip);
      expect(box() !== null).toBe(open);
      expect(start()).toBe(typed);
    }
    // *Reset* is what takes it off, once its own box is closed.
    fireEvent.click(screen.getAllByRole('button', { name: 'Another time' }).at(-1) as HTMLElement);
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset' }).at(-1) as HTMLElement);
    expect(start()).toBeUndefined();
  });

  it('a track of a day or more is said to be, and its start can be left out', () => {
    render(<Panel />);
    setTimes(threeBack, threeBack - 25 * 3_600_000, 'gps');
    expect(screen.getByText('25 h 00')).toBeInTheDocument();
    expect(screen.getByText(SKATE_WINDOW_WORDS.too_long)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Leave out the start' }));
    expect(start()).toBeUndefined();
    expect(screen.queryByText(SKATE_WINDOW_WORDS.too_long)).toBeNull();
    // The end is the track's still.
    expect(ends()).toEqual([threeBack]);
  });

  describe('a look from off the ice', () => {
    const from = (value: 'on_ice' | 'shore' | 'secondhand') =>
      act(() => panelDispatch?.({ type: 'select', field: 'observedFrom', key: value, value }));

    it('asks one time, and brings the skate’s questions back with what was in them', () => {
      render(<Panel />);
      setTimes(threeBack, threeBack - 90 * 60_000);
      expect(screen.queryByText('When did you look?')).toBeNull();
      from('shore');
      expect(screen.getByText('When did you look?')).toBeInTheDocument();
      expect(screen.getByText('Time')).toBeInTheDocument();
      for (const gone of ['End', 'Started', 'How long'])
        expect(screen.queryByText(gone)).toBeNull();
      expect(screen.queryByRole('button', { name: '1 h 30' })).toBeNull();
      from('secondhand');
      expect(screen.getByText('When was it seen?')).toBeInTheDocument();
      from('on_ice');
      expect(screen.getByRole('button', { name: '1 h 30' })).toBeInTheDocument();
      expect(ends()).toEqual([threeBack]);
      expect(start()).toBe(threeBack - 90 * 60_000);
    });

    it('says nothing is wrong with a start that isn’t asked for', () => {
      render(<Panel />);
      setTimes(threeBack, threeBack + 60_000);
      const when = screen.getByRole('button', { name: /^When/ });
      fireEvent.click(when);
      expect(when).toHaveTextContent('Check the times');
      from('shore');
      expect(when).not.toHaveTextContent('Check the times');
    });

    it('calls the time what it is, in every line about it', () => {
      vi.setSystemTime(Date.UTC(2027, 0, 16, 16, 52, 20));
      render(<Panel />);
      from('shore');
      fireEvent.click(screen.getByRole('button', { name: 'Another time' }));
      const box = screen.getByLabelText('The minute you looked');
      fireEvent.change(box, { target: { value: '15:00' } });
      expect(box).toHaveAccessibleDescription(
        'It isn’t that late yet. Put in the time you looked.',
      );
      fireEvent.change(box, { target: { value: '12:00' } });
      expect(screen.getByText(/so change it if you looked sooner\.$/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Another time' }));
      fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
      expect(screen.getByText('The time is off.')).toBeInTheDocument();
    });

    it('never says off or on the ice, whichever way it was seen', () => {
      for (const said of ['shore', 'secondhand'] as const) {
        const words = whenWords(said);
        const all = [
          words.question,
          words.label,
          ...Object.values(words.tip),
          words.minute,
          words.afterDark,
          words.notYet,
          words.ahead('9:00 AM'),
          words.tooOld,
          words.earliest('9:00 AM'),
          words.reset,
        ];
        for (const line of all) expect(line).not.toMatch(/the ice|got off|come off|\bend\b/i);
      }
    });
  });

  it('an edit of an old report is not held to the week', () => {
    render(<Panel editing />);
    const old = NOW - 40 * 24 * 3_600_000;
    act(() =>
      panelDispatch?.({
        type: 'select',
        field: 'endTime',
        key: 'chosen',
        value: { ms: old, precision: 'half_hour' },
      }),
    );
    expect(document.querySelector('[data-slot="end-limit"]')).toBeNull();
  });

  it('a typed start is time-only, its date inferred: a later clock reading is last night', () => {
    coarsePointer();
    render(<Panel />);
    const [end] = selectedValues((latest as SheetReport).sheet, 'endTime');
    fireEvent.click(screen.getAllByRole('button', { name: 'Another time' })[1] as HTMLElement);
    const input = screen.getByLabelText('The minute you got on the ice');
    expect(input).toHaveAttribute('type', 'time');
    fireEvent.change(input, { target: { value: '23:30' } });
    const start = (latest as SheetReport).sheet.scalars.skateStartTime;
    expect(start).toBeDefined();
    expect(start as number).toBeLessThan(end?.ms as number);
    expect((end?.ms as number) - (start as number)).toBeLessThan(25 * 3600_000);
  });
});

describe('WhichLakeCards — three ways to a lake', () => {
  it('gives the search a card of its own, headed and described like the other two', () => {
    render(
      <WhichLakeCards
        ordinal={1}
        gpxEnabled={false}
        photosBusy={false}
        onPhotos={vi.fn()}
        search={<input aria-label="Find a lake by name" />}
      />,
    );
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual([
      'From your devices',
      'From your photos',
      'From a search',
    ]);
    const card = screen.getByRole('region', { name: 'From a search' });
    expect(within(card).getByRole('heading', { level: 3, name: 'From a search' })).toBeVisible();
    expect(within(card).getByText('Find any lake we track by name')).toBeVisible();
    expect(within(card).getByRole('textbox', { name: 'Find a lake by name' })).toBeVisible();
    expect(screen.getByText('Activities you recorded on lakes we track')).toBeVisible();
  });

  it('puts the search first on a phone, in the document too, and keeps what it holds across the width', () => {
    h.phone = true;
    const cards = () => (
      <WhichLakeCards
        ordinal={1}
        gpxEnabled={false}
        photosBusy={false}
        onPhotos={vi.fn()}
        search={<input aria-label="Find a lake by name" />}
      />
    );
    const order = () =>
      screen.getAllByRole('region').map((r) => r.getAttribute('aria-label')?.replace('From ', ''));
    const { rerender } = render(cards());
    expect(order()).toEqual(['a search', 'your devices', 'your photos']);
    const field = screen.getByRole('textbox', { name: 'Find a lake by name' });
    fireEvent.change(field, { target: { value: 'masc' } });
    h.phone = false;
    rerender(cards());
    expect(order()).toEqual(['your devices', 'your photos', 'a search']);
    expect(screen.getByRole('textbox', { name: 'Find a lake by name' })).toBe(field);
    expect(field).toHaveValue('masc');
  });
});

describe('WhichLakeCards — the photo drop', () => {
  it('takes dropped photos, and a dragged-over zone says so', () => {
    const onPhotos = vi.fn();
    render(
      <WhichLakeCards
        ordinal={1}
        gpxEnabled={false}
        photosBusy={false}
        onPhotos={onPhotos}
        search={null}
      />,
    );
    const zone = document.querySelector('[data-mount="photos"]') as HTMLElement;
    fireEvent.dragOver(zone);
    expect(zone).toHaveAttribute('data-dragging');
    fireEvent.dragLeave(zone);
    expect(zone).not.toHaveAttribute('data-dragging');
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    fireEvent.drop(zone, { dataTransfer: { files: [file] } });
    expect(onPhotos).toHaveBeenCalledWith([file]);
    fireEvent.click(screen.getByRole('button', { name: /Photos/ }));
  });
});

describe('SheetWords — the rest of the strip', () => {
  function Connected({ editing = false }: { editing?: boolean }) {
    const post = useSheet();
    const first = post?.reports[0];
    if (post === null || first === undefined) return null;
    return (
      <SheetWords
        post={post}
        ordered={post.reports}
        editing={editing}
        activeReport={first}
        timeZone="UTC"
      />
    );
  }

  it('in an edit, adds new photos to the Report and removes one again', async () => {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint);
    const first = post.reports[0];
    if (first === undefined) throw new Error('no report');
    setSheet({ ...post, mode: { kind: 'edit', reportId: first.id } });
    render(<Connected editing />);
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Photos to add'), {
        target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] },
      });
    });
    await waitFor(() =>
      expect(document.querySelectorAll('[data-slot="photo-tile"]')).toHaveLength(1),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove this photo' }));
    expect(document.querySelectorAll('[data-slot="photo-tile"]')).toHaveLength(0);
  });

  it('offers Google Photos when it is mounted, with photos in the strip or none', async () => {
    setSheet(openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint));
    const googlePhotos = vi.fn(({ onPhotos }: { onPhotos: (d: never[]) => void }) => (
      <button type="button" onClick={() => onPhotos([])}>
        From Google Photos
      </button>
    ));
    render(
      <SheetSlotsProvider value={{ googlePhotos }}>
        <Connected />
      </SheetSlotsProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'From Google Photos' }));
    expect(googlePhotos).toHaveBeenCalled();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Photos to add'), {
        target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] },
      });
    });
    await waitFor(() =>
      expect(document.querySelectorAll('[data-slot="photo-tile"]')).toHaveLength(1),
    );
    // Still there, after the tiles and the add button.
    const strip = document.querySelector('[data-slot="photo-strip"]') as HTMLElement;
    const google = screen.getByRole('button', { name: 'From Google Photos' });
    const kids = [...strip.children];
    expect(kids.indexOf(google)).toBeGreaterThan(
      kids.indexOf(screen.getByRole('button', { name: 'Add photos' })),
    );
  });

  it('ignores a pick with no images in it', async () => {
    setSheet(openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, NOW, mint));
    render(<Connected />);
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Photos to add'), {
        target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] },
      });
    });
    expect(h.capture).not.toHaveBeenCalled();
  });
});
