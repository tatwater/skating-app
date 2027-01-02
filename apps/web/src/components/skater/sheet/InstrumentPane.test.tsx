import {
  dayStartOf,
  type FieldValue,
  type ReportSheetState,
  type SheetFieldKey,
  type SheetReport,
  selectedValues,
  sheetReducer,
  sheetSightingKey,
  sunTimes,
  type Where,
} from '@skating/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { getSheet, setSheet, useSheet } from '@/lib/sheetStore';
import { installFakeStore, openSheet, reloadPage, stubObjectUrls } from '@/lib/sheetStore.fixtures';
import { recordSheetTrack, resetSheetTracksForTests } from '@/lib/sheetTracks';
import { BOARD_NOW_NH } from '@/test/boardNow';
import { type ConsoleMode, ConsoleModeProvider, useConsoleMode } from './ConsoleMode';
import { InstrumentPane } from './InstrumentPane';
import type { SheetBody } from './useSheetBody';

vi.mock('@/components/photoPipeline', () => import('@/lib/sheetPhotoPipeline.fake'));
const h = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  pick: null as null | ((c: { lat: number; lng: number }) => void),
  onMap: null as null | ((map: unknown) => void),
}));
vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQuery: (ref: unknown, args: unknown) =>
    args === 'skip' ? undefined : h.queries.get(getFunctionName(ref as never)),
}));
vi.mock('./useSkateWeather', () => ({ useSkateWeather: () => [], useSkateWindowHours: () => [] }));
vi.mock('./InstrumentMap', () => ({
  InstrumentMap: ({
    label,
    without,
    onPick,
    onMap,
    input,
    children,
  }: {
    label: string;
    without: string;
    onPick: (c: { lat: number; lng: number }) => void;
    onMap: (map: unknown) => void;
    input: {
      hazards: { tone: string }[];
      track?: unknown[];
      photos: unknown[];
      spots?: { said: string }[];
      chosen?: { lat: number; lng: number }[];
    };
    children?: ReactNode;
  }) => {
    h.pick = onPick;
    h.onMap = onMap;
    return (
      <section
        aria-label={label}
        data-without={without}
        data-healing={input.hazards.filter((x) => x.tone === 'healing').length}
        data-hazards={input.hazards.length}
        data-track={input.track?.length ?? 0}
        data-photos={input.photos.length}
        data-chosen={input.chosen?.map((c) => `${c.lat},${c.lng}`).join(' ')}
        data-spots={input.spots?.map((s) => s.said).join('; ')}
      >
        {children}
      </section>
    );
  },
}));
// The overlay itself is `instrumentWiring.test.tsx`'s; here, only what the pane hands it.
vi.mock('./InstrumentOverlay', () => ({
  InstrumentOverlay: ({ highlightPinId }: { highlightPinId?: string | null }) => (
    <output data-testid="overlay-pointed">{highlightPinId ?? 'none'}</output>
  ),
}));

const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/kit/toast', async (load) => ({
  ...(await load<typeof import('@/components/kit/toast')>()),
  toast: toasts.toast,
}));

const POLY = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-72.2, 43.6],
      [-72.1, 43.6],
      [-72.1, 43.7],
      [-72.2, 43.6],
    ],
  ],
};
const body: SheetBody = {
  waterBodyId: 'b1',
  name: 'Mascoma Lake',
  place: { where: 'Enfield and Lebanon', states: 'NH' },
  polygon: POLY,
  silhouette: null,
  frame: null,
  bays: [],
  landmarks: [],
  putIns: [{ id: 'p1', coord: { lat: 43.61, lng: -72.15 }, name: 'Launch', kind: 'putIn' }],
  parking: [],
  hazards: [
    {
      id: 'h1',
      type: 'open_water',
      shape: { geometryKind: 'point', geometry: { type: 'Point', coordinates: [-72.15, 43.65] } },
      bbox: { minLat: 43.65, maxLat: 43.65, minLng: -72.15, maxLng: -72.15 },
      label: 'open water',
      healingState: 'healing_unsafe',
    } as unknown as SheetBody['hazards'][number],
  ],
  recentCards: [],
  sunAt: () => null,
  timeZone: 'America/New_York',
};

let mode: { set: (m: ConsoleMode | null) => void; current: ConsoleMode | null } = {
  set: () => {},
  current: null,
};
let point: (id: string | null) => void = () => {};
function ModeHandle() {
  const { mode: m, setMode, setHighlightPinId } = useConsoleMode();
  mode = { set: setMode, current: m };
  point = setHighlightPinId;
  return null;
}

function Pane({ withBody = true, lake = body }: { withBody?: boolean; lake?: SheetBody }) {
  const post = useSheet();
  const report = post?.reports[0];
  if (!report) return null;
  return (
    <InstrumentPane
      report={report}
      ordered={post?.reports ?? []}
      body={withBody ? lake : null}
      inert={false}
    />
  );
}

function renderPane(withBody = true, lake?: SheetBody) {
  return render(
    <ConsoleModeProvider>
      <ModeHandle />
      <Pane withBody={withBody} {...(lake ? { lake } : {})} />
    </ConsoleModeProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  stubObjectUrls();
  installFakeStore();
  reloadPage('user_1');
  h.queries.clear();
  h.pick = null;
  resetSheetTracksForTests();
  setSheet(openSheet());
});

describe('InstrumentPane (5.1)', () => {
  it('names the lake and draws it with its hazards', () => {
    renderPane();
    // The Report's own name for its lake leads; the body's is the fallback.
    expect(screen.getByRole('heading', { name: 'Morey' })).toBeInTheDocument();
    const map = screen.getByRole('region', { name: /Morey, with your put-in/ });
    expect(map).toHaveAttribute('data-hazards', '1');
    // A healing hazard keeps its tone on the way to the marks.
    expect(map).toHaveAttribute('data-healing', '1');
  });

  it('says where the lake is under its name, out of the way while the map asks something', () => {
    renderPane();
    expect(screen.getByText('Enfield and Lebanon, NH')).toBeInTheDocument();
    act(() => mode.set({ kind: 'putIn', onPickPin: vi.fn(), onPickShore: vi.fn() }));
    expect(screen.queryByText('Enfield and Lebanon, NH')).toBeNull();
    expect(screen.getByText('Where did you get on?')).toBeInTheDocument();
  });

  it('has the map say what’s left to do without it, by the question that’s up', () => {
    renderPane();
    const without = () =>
      screen.getByRole('region', { name: /with your put-in/ }).getAttribute('data-without');
    expect(without()).toMatch(/fill in your report and post it/);
    act(() => mode.set({ kind: 'putIn', onPickPin: vi.fn(), onPickShore: vi.fn() }));
    expect(without()).toMatch(/pick your launch from the list/);
    const photo = { kind: 'place', photoId: 'p1', reportId: 'r1', onPlace: vi.fn() } as const;
    act(() => mode.set(photo));
    expect(without()).toMatch(/without a spot on the map/);
    // One that has a spot goes with it: never told it won't be on the map.
    act(() => mode.set({ ...photo, placed: { coord: { lat: 43.6, lng: -72.1 } } }));
    expect(without()).toMatch(/keeps the spot it already has/);
  });

  it('puts the question in the map once it’s up, so a wheel over it is the map’s', () => {
    renderPane();
    act(() => mode.set({ kind: 'putIn', onPickPin: vi.fn(), onPickShore: vi.fn() }));
    const inside = document.createElement('div');
    const map = { getCanvasContainer: () => inside, getContainer: () => inside };
    act(() => h.onMap?.(map));
    expect(inside).toHaveTextContent('Where did you get on?');
    // Gone with its map (a theme switch builds another), the question isn't.
    act(() => h.onMap?.(null));
    expect(screen.getByText('Where did you get on?')).toBeInTheDocument();
    expect(inside).toBeEmptyDOMElement();
  });

  it('tells the map everything they’ve chosen, whatever question is up, so it can be in view', () => {
    const at = { lat: 43.66, lng: -72.16 };
    const post = openSheet();
    setSheet({
      ...post,
      reports: post.reports.map((r) => ({
        ...r,
        photos: [{ id: 'ph', coord: { lat: 43.62, lng: -72.12 }, placeOnMap: true } as never],
        sheet: [
          { type: 'setScalar' as const, key: 'putInId' as const, value: 'p1' },
          {
            type: 'select' as const,
            field: 'sightings' as const,
            key: 'open',
            value: { type: 'open' as const, where: { point: { coord: at } } },
          },
        ].reduce(sheetReducer, r.sheet),
      })),
    });
    renderPane();
    const chosen = () =>
      screen.getByRole('region', { name: /with your put-in/ }).getAttribute('data-chosen');
    const all = '43.61,-72.15 43.66,-72.16 43.62,-72.12';
    expect(chosen()).toBe(all);
    act(() => mode.set({ kind: 'putIn', onPickPin: vi.fn(), onPickShore: vi.fn() }));
    expect(chosen()).toBe(all);
    // *See on map* is a hazard anywhere on the lake, a bay's page behind or not.
    act(() => mode.set({ kind: 'look', hazardId: 'h1', label: 'Open water' }));
    expect(chosen()).toBe(`${all} 43.65,-72.15`);
    act(() => mode.set(null));
    act(() =>
      setSheet({
        ...post,
        reports: post.reports.map((r) => ({
          ...r,
          sheet: sheetReducer(r.sheet, { type: 'setScalar', key: 'point', value: at }),
        })),
      }),
    );
    expect(chosen()).toBe('43.66,-72.16');
  });

  it('waits for the outline', () => {
    renderPane(false);
    expect(screen.getByText('Drawing the lake…')).toBeInTheDocument();
  });

  it('is the day they picked before they say when: a time tapped on the ruler is on that day', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BOARD_NOW_NH });
    const now = Date.now();
    const DAY = 24 * 3_600_000;
    const post = openSheet();
    setSheet({
      ...post,
      reports: post.reports.map((r) => ({
        ...r,
        sheet: { ...r.sheet, openedAtMs: now, endDayMs: now - 3 * DAY },
      })),
    });
    renderPane();
    fireEvent.click(screen.getAllByRole('button', { name: /^End about/ })[0] as HTMLElement);
    const [end] = selectedValues(getSheet()?.reports[0]?.sheet as ReportSheetState, 'endTime');
    expect(dayStartOf(end?.ms as number, body.timeZone)).toBe(
      dayStartOf(now - 3 * DAY, body.timeZone),
    );
    expect(getSheet()?.reports[0]?.sheet.endDayMs).toBeUndefined();
    vi.useRealTimers();
  });

  it('is the last day there was daylight on, until they say a time or a day (D785)', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-02T00:30:00-05:00') });
    onTestFinished(() => void vi.useRealTimers());
    setSheet(openSheet());
    const lake = {
      ...body,
      sunAt: (ms: number) => sunTimes(ms, 43.65, -72.15, body.timeZone),
    };
    const { unmount } = renderPane(true, lake);
    // January 1's own day: its sun, no *now*, and a time tapped on it is on it.
    expect(screen.getByText(/^SUNRISE 7:/)).toBeInTheDocument();
    expect(screen.queryByText(/^NOW /)).toBeNull();
    expect(getSheet()?.reports[0]?.sheet.endDayMs).toBeUndefined();
    fireEvent.click(screen.getAllByRole('button', { name: /^End about/ })[0] as HTMLElement);
    const [end] = selectedValues(getSheet()?.reports[0]?.sheet as ReportSheetState, 'endTime');
    expect(dayStartOf(end?.ms as number, body.timeZone)).toBe(
      Date.parse('2027-01-01T00:00:00-05:00'),
    );
    unmount();
    // Theirs wins: January 2, with *now* on it.
    const post = openSheet();
    setSheet({
      ...post,
      reports: post.reports.map((r) => ({
        ...r,
        sheet: { ...r.sheet, endDayMs: Date.parse('2027-01-02T12:00:00-05:00') },
      })),
    });
    renderPane(true, lake);
    expect(screen.getByText('NOW 12:30')).toBeInTheDocument();
  });

  it('an end moved on the ruler takes along a length they gave, and leaves a start they gave', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BOARD_NOW_NH });
    const HOUR = 3_600_000;
    const end = BOARD_NOW_NH - 3 * HOUR;
    const value = { ms: end, precision: 'minute' as const };
    const start = { startMs: end - HOUR, ms: HOUR };
    const post = openSheet();
    const withStart = (action: Parameters<typeof sheetReducer>[1]) =>
      setSheet({
        ...post,
        reports: post.reports.map((r) => ({
          ...r,
          sheet: [
            { type: 'select' as const, field: 'endTime' as const, key: 'chosen', value },
            action,
          ].reduce(sheetReducer, r.sheet),
        })),
      });
    const times = () => {
      const sheet = getSheet()?.reports[0]?.sheet as ReportSheetState;
      return [sheet.scalars.skateStartTime, selectedValues(sheet, 'endTime')[0]?.ms];
    };
    withStart({ type: 'giveLength', ...start });
    renderPane();
    const step = () =>
      fireEvent.keyDown(screen.getByRole('slider', { name: 'End time' }), { key: 'PageDown' });
    step();
    const back = end - 15 * 60_000;
    expect(times()).toEqual([back - HOUR, back]);
    act(() => withStart({ type: 'setScalar', key: 'skateStartTime', value: end - HOUR }));
    step();
    expect(times()).toEqual([end - HOUR, back]);
    vi.useRealTimers();
  });

  it('keeps the ruler’s NOW at the time it is', () => {
    vi.useFakeTimers({ now: BOARD_NOW_NH });
    const said = () => screen.getByText(/^NOW /).textContent;
    renderPane();
    const was = said();
    act(() => void vi.advanceTimersByTime(3 * 60_000));
    expect(said()).not.toBe(was);
    vi.useRealTimers();
  });

  it('draws the linked track', () => {
    h.queries.set('gpsActivities:listMine', [
      {
        activityId: 'a1',
        path: {
          type: 'LineString',
          coordinates: [
            [-72.1, 43.6],
            [-72.2, 43.7],
          ],
        },
      },
    ]);
    setSheet({
      ...openSheet(),
      reports: (openSheet().reports as SheetReport[]).map((r) => ({ ...r, activityId: 'a1' })),
    });
    renderPane();
    expect(screen.getByRole('region', { name: /with your put-in/ })).toHaveAttribute(
      'data-track',
      '2',
    );
  });

  it('draws a skate older than the newest activities from the points this tab holds for it', () => {
    // `listMine` reads the newest twenty; the watch card offers up to thirty, so a skate it offers
    // can be missing from that page while its timed points are held here.
    h.queries.set('gpsActivities:listMine', [{ activityId: 'newer', path: null }]);
    recordSheetTrack('a1', [
      { lat: 43.6, lng: -72.1, t: 1 },
      { lat: 43.65, lng: -72.15, t: 2 },
      { lat: 43.7, lng: -72.2, t: 3 },
    ]);
    setSheet({
      ...openSheet(),
      reports: (openSheet().reports as SheetReport[]).map((r) => ({ ...r, activityId: 'a1' })),
    });
    renderPane();
    expect(screen.getByRole('region', { name: /with your put-in/ })).toHaveAttribute(
      'data-track',
      '3',
    );
  });

  it('names the watch beside the lake for a skate from a watch, in the maker’s own spelling', () => {
    h.queries.set('deliveries:myWatchSkates', [{ activityId: 'a1', credit: 'Garmin fēnix 8' }]);
    setSheet({
      ...openSheet(),
      reports: (openSheet().reports as SheetReport[]).map((r) => ({ ...r, activityId: 'a1' })),
    });
    renderPane();
    const credit = screen.getByText('Garmin fēnix 8');
    expect(credit).toHaveAttribute('data-slot', 'device-credit');
    expect(credit).not.toHaveClass('uppercase');
    expect(screen.getByRole('heading', { name: 'Morey' })).toBeInTheDocument();
  });

  it('names no watch for a track that isn’t one of the person’s watch skates, or no track', () => {
    h.queries.set('deliveries:myWatchSkates', [{ activityId: 'a2', credit: 'Garmin fēnix 8' }]);
    setSheet({
      ...openSheet(),
      reports: (openSheet().reports as SheetReport[]).map((r) => ({ ...r, activityId: 'a1' })),
    });
    const { unmount } = renderPane();
    expect(screen.queryByText('Garmin fēnix 8')).toBeNull();
    unmount();
    setSheet(openSheet());
    renderPane();
    expect(document.querySelector('[data-slot="device-credit"]')).toBeNull();
  });

  it('asks a where question over the lake with its hazards still on it, and takes a click as its answer', () => {
    renderPane();
    const onChange = vi.fn();
    const onExit = vi.fn();
    act(() =>
      mode.set({
        kind: 'where',
        label: 'Snow covered',
        question: 'Where was it snow-covered?',
        where: undefined,
        onChange,
        onExit,
      }),
    );
    expect(screen.getByText('Where was it snow-covered?')).toBeInTheDocument();
    const map = screen.getByRole('region', { name: /with your put-in/ });
    // They may be about to mark one that's up already.
    expect(map).toHaveAttribute('data-hazards', '1');
    act(() => h.pick?.({ lat: 43.65, lng: -72.15 }));
    expect(onChange).toHaveBeenCalledTimes(1);
    // A sub-mode is left by a click, never Esc.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByText('Where was it snow-covered?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onExit).toHaveBeenCalled();
    expect(mode.current).toBeNull();
  });

  it('keeps a spot on the map once its question is done, and off it while another asks', () => {
    const where = { point: { coord: { lat: 43.65, lng: -72.15 }, radiusMeters: 75 } };
    const post = openSheet();
    const [report] = post.reports;
    if (!report) throw new Error('a report');
    let sheet = report.sheet;
    const add = (action: Parameters<typeof sheetReducer>[1]) => {
      sheet = sheetReducer(sheet, action);
    };
    const select = <K extends SheetFieldKey>(field: K, key: string, value: FieldValue<K>) =>
      add({ type: 'select', field, key, value } as Parameters<typeof sheetReducer>[1]);
    select('iceTypes', 'black_ice', { type: 'black_ice', where });
    select('surfaceTags', 'rough', { type: 'rough', where });
    select('sightings', 'open', { type: 'open', where });
    select('thickness', 't1', { method: 'measured', valueCm: 7.62, where });
    select('thickness', 't2', { method: 'poke', supportable: false, where });
    select('thickness', 't3', { method: 'measured', where });
    // A part of the lake is no spot on it.
    select('thickness', 't4', { method: 'measured', valueCm: 5.08, where: { sector: 'N' } });
    setSheet({ ...post, reports: [{ ...report, sheet }] });
    renderPane();
    const map = screen.getByRole('region', { name: /with your put-in/ });
    expect(map).toHaveAttribute(
      'data-spots',
      'Black ice; Rough; Open water; 3″; Didn’t hold; Thickness',
    );
    act(() => mode.set({ kind: 'putIn', onPickPin: vi.fn(), onPickShore: vi.fn() }));
    expect(map.dataset.spots ?? '').toBe('');
  });

  it('leaves the places given already on the map while another is asked for, but not the one being moved', () => {
    const at = (lat: number) => ({ point: { coord: { lat, lng: -72.15 }, radiusMeters: 75 } });
    const post = openSheet();
    const [report] = post.reports;
    if (!report) throw new Error('a report');
    const sheet = [at(43.65), at(43.64)].reduce(
      (state, where, i) =>
        sheetReducer(state, {
          type: 'select',
          field: 'sightings',
          key: `open${i}`,
          value: { type: 'open', where },
        }),
      report.sheet,
    );
    setSheet({ ...post, reports: [{ ...report, sheet }] });
    renderPane();
    const spots = () => screen.getByRole('region', { name: /with your put-in/ }).dataset.spots;
    const ask = (where: ReturnType<typeof at> | undefined) =>
      act(() =>
        mode.set({
          kind: 'where',
          label: 'Open water',
          question: 'Where was the open water?',
          where,
          onChange: vi.fn(),
        }),
      );
    ask(undefined);
    expect(spots()).toBe('Open water; Open water');
    ask(at(43.64));
    expect(spots()).toBe('Open water');
  });

  it('puts nothing where a sighting was once its hazard has been moved from there', () => {
    const sighting = {
      type: 'open',
      where: { point: { coord: { lat: 43.65, lng: -72.15 }, radiusMeters: 75 } },
    } as const;
    const post = openSheet();
    const [report] = post.reports;
    if (!report) throw new Error('a report');
    const sheet = sheetReducer(report.sheet, {
      type: 'select',
      field: 'sightings',
      key: 'open',
      value: sighting,
    });
    h.queries.set('reports:get', { movedSightings: [sheetSightingKey(sighting)] });
    // Only of the report being edited: a new one's answers are where they were put.
    setSheet({ ...post, reports: [{ ...report, sheet }] });
    const view = renderPane();
    const spots = () => screen.getByRole('region', { name: /with your put-in/ }).dataset.spots;
    expect(spots()).toBe('Open water');
    view.unmount();
    setSheet({
      ...post,
      mode: { kind: 'edit', reportId: 'r1' } as never,
      reports: [{ ...report, sheet }],
    });
    renderPane();
    expect(spots()).toBe('');
  });

  it('hands the overlay the pin a chip is pointing at, mode or no mode', () => {
    renderPane();
    const pointed = () => screen.getByTestId('overlay-pointed');
    expect(pointed()).toHaveTextContent('none');
    act(() => point('p1'));
    expect(pointed()).toHaveTextContent('p1');
    act(() => mode.set({ kind: 'putIn', onPickPin: vi.fn(), onPickShore: vi.fn() }));
    expect(pointed()).toHaveTextContent('p1');
    act(() => point(null));
    expect(pointed()).toHaveTextContent('none');
  });

  it('asks the card’s own question', () => {
    renderPane();
    act(() =>
      mode.set({
        kind: 'where',
        label: 'Open water',
        question: 'Where was the open water?',
        where: undefined,
        onChange: vi.fn(),
      }),
    );
    expect(screen.getByText('Where was the open water?')).toBeInTheDocument();
  });

  it('offers the ring only while there is one: in a bay the map has gone to, its parts are beside the map', () => {
    renderPane(true, { ...body, bays: [{ id: 'mill', name: 'Mill Cove', polygon: POLY }] });
    const ask = (where?: Where) =>
      act(() =>
        mode.set({
          kind: 'where',
          label: 'Black ice',
          question: 'Where was the black ice?',
          where,
          onChange: vi.fn(),
        }),
      );
    ask();
    expect(screen.getByText(/on the ring/)).toBeInTheDocument();
    ask({ subAreaId: 'mill' });
    expect(screen.queryByText(/ring/)).toBeNull();
    expect(
      screen.getByText('Click the spot on the lake, or pick a part of the bay beside the map'),
    ).toBeInTheDocument();
  });

  it('asks where you got on, and where a photo was taken', () => {
    renderPane();
    const onPickShore = vi.fn();
    act(() => mode.set({ kind: 'putIn', onPickPin: vi.fn(), onPickShore }));
    expect(screen.getByText('Where did you get on?')).toBeInTheDocument();
    act(() => h.pick?.({ lat: 43.61, lng: -72.15 }));
    // The shore nearest the press.
    expect(onPickShore).toHaveBeenCalledWith({ lat: expect.closeTo(43.6, 5), lng: -72.15 });
    act(() => h.pick?.({ lat: 43.5, lng: -72.15 }));
    expect(onPickShore).toHaveBeenCalledTimes(1);
    expect(toasts.toast).toHaveBeenCalledWith({
      title: 'That’s too far from the lake. Pick a spot on the shore.',
    });
    const onPlace = vi.fn();
    act(() => mode.set({ kind: 'place', photoId: 'ph', reportId: 'r1', onPlace }));
    expect(screen.getByText('Where was this photo taken?')).toBeInTheDocument();
    act(() => h.pick?.({ lat: 43.62, lng: -72.15 }));
    expect(onPlace).toHaveBeenCalled();
    act(() => mode.set(null));
    act(() => h.pick?.({ lat: 43.62, lng: -72.15 }));
    expect(onPlace).toHaveBeenCalledTimes(1);
  });
});
