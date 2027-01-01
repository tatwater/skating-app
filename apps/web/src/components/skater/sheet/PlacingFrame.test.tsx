import { emptySheet, type LatLng, type SheetReport, sheetReducer, type Where } from '@skating/core';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { lakeMapSpec } from '@/components/skater/map/mapSpec';
import { useSkaterMapStore } from '@/stores/skaterMapStore';
import type { ConsoleMode } from './ConsoleMode';
import type { InstrumentInput } from './instrumentFeatures';
import { useInstrumentHeld } from './instrumentLease';
import { LONG_LAKE, landmarkNamed } from './longLakeStoryData';
import { PlacingFrame, PlacingFrameView } from './PlacingFrame';
import { closeTopSheetLayer } from './sheetLayers';
import type { SheetBody } from './useSheetBody';

const h = vi.hoisted(() => ({
  coarse: true,
  pick: null as null | ((c: { lat: number; lng: number }) => void),
  input: null as unknown,
  body: null as unknown,
  maps: 0,
}));
vi.mock('@/lib/useCoarsePointer', () => ({ useCoarsePointer: () => h.coarse }));
// 1,000 px per degree, so a tap's distance from a mark reads off its coordinate.
vi.mock('./InstrumentMap', async () => {
  const { useEffect } = await import('react');
  return {
    InstrumentMap: ({
      input,
      label,
      onPick,
      onMap,
    }: {
      input: unknown;
      label: string;
      onPick: (c: { lat: number; lng: number }) => void;
      onMap?: (m: unknown) => void;
    }) => {
      h.pick = onPick;
      h.input = input;
      useEffect(() => {
        h.maps += 1;
        onMap?.({
          project: ([lng, lat]: [number, number]) => ({ x: lng * 1000, y: -lat * 1000 }),
          unproject: ([x, y]: [number, number]) => ({ lng: x / 1000, lat: -y / 1000 }),
          getContainer: () => ({ clientWidth: 390, clientHeight: 600 }),
          getCenter: () => ({ lng: -72.15, lat: 43.65 }),
          zoomIn: () => {},
          zoomOut: () => {},
        });
        return () => {
          h.maps -= 1;
        };
      }, [onMap]);
      return <section aria-label={label} />;
    },
  };
});
vi.mock('./InstrumentOverlay', () => ({ InstrumentOverlay: () => null }));
vi.mock('./useSheetBody', () => ({ useSheetBody: () => h.body }));
vi.mock('./useMovedSightings', () => ({ useMovedSightings: () => undefined }));

const LAUNCH: LatLng = { lat: 43.6, lng: -72.15 };
const LOT: LatLng = { lat: 43.7, lng: -72.15 };
const SPOT: LatLng = { lat: 43.65, lng: -72.12 };
const OTHER: LatLng = { lat: 43.66, lng: -72.11 };

const body = {
  waterBodyId: 'wb1',
  name: 'Mascoma Lake',
  polygon: {
    type: 'Polygon',
    coordinates: [
      [
        [-72.2, 43.6],
        [-72.1, 43.6],
        [-72.1, 43.7],
        [-72.2, 43.6],
      ],
    ],
  },
  silhouette: null,
  frame: null,
  bays: [],
  landmarks: [],
  putIns: [{ id: 'launch', coord: LAUNCH, name: 'State launch', kind: 'putIn' }],
  parking: [{ id: 'lot', coord: LOT, name: 'Town lot', kind: 'parking' }],
  hazards: [],
  recentCards: [],
  sunAt: () => null,
  timeZone: 'America/New_York',
} as unknown as SheetBody;
const report = {
  id: 'r1',
  photos: [],
  sheet: { ...emptySheet(0), waterBodyId: 'wb1' },
} as unknown as SheetReport;

const tap = (at: LatLng) => act(() => h.pick?.(at));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

function open(
  mode: ConsoleMode,
  over: {
    body?: SheetBody | null;
    report?: SheetReport;
    spotFor?: (c: LatLng) => LatLng | null;
  } = {},
) {
  const onClose = vi.fn();
  const view = render(
    <PlacingFrameView
      mode={mode}
      report={over.report ?? report}
      body={over.body === undefined ? body : over.body}
      container={null}
      onClose={onClose}
      {...(over.spotFor !== undefined ? { spotFor: over.spotFor } : {})}
    />,
  );
  return { onClose, view };
}
/** The page behind the sheet: a lake's, or one of its bays'. */
function behind(bodyId: string, subAreaId?: string) {
  const view = lakeMapSpec(bodyId, subAreaId);
  useSkaterMapStore.setState((s) => ({ specs: { ...s.specs, view } }));
}

it('opens on the bay whose page is behind it, and on the lake otherwise', () => {
  const bbox = { minLat: 43.6, maxLat: 43.62, minLng: -72.2, maxLng: -72.18 };
  const bayed = { ...body, bays: [{ id: 'bay1', name: 'Long Bay', bbox }] };
  const framed = () => (h.input as InstrumentInput).frame;
  behind('wb1', 'bay1');
  const { view } = open(photoMode().mode, { body: bayed });
  expect(framed()).toEqual(bbox);
  // The lake's own page, or another lake's bay.
  act(() => behind('wb1'));
  expect(framed()).toBeUndefined();
  act(() => behind('wb2', 'bay1'));
  expect(framed()).toBeUndefined();
  view.unmount();
});

it('opens on the bay the lake was found by, whatever page is behind it', () => {
  const bbox = { minLat: 43.6, maxLat: 43.62, minLng: -72.2, maxLng: -72.18 };
  h.body = { ...body, bays: [{ id: 'bay1', name: 'Long Bay', bbox }] };
  behind('wb1');
  const opened = (bayId?: string) => {
    const { unmount } = render(
      <PlacingFrame
        mode={photoMode().mode}
        report={{ ...report, ...(bayId === undefined ? {} : { bayId }) }}
        container={null}
        onClose={vi.fn()}
      />,
    );
    const { frame } = h.input as InstrumentInput;
    unmount();
    return frame;
  };
  expect(opened('bay1')).toEqual(bbox);
  expect(opened()).toBeUndefined();
});

it('opens on what was picked before, when that isn’t in the bay', () => {
  const bbox = { minLat: 43.6, maxLat: 43.62, minLng: -72.2, maxLng: -72.18 };
  const bayed = {
    ...body,
    bays: [{ id: 'bay1', name: 'Long Bay', bbox }],
    putIns: [
      { id: 'near', coord: { lat: 43.61, lng: -72.19 }, name: 'Near', kind: 'putIn' as const },
      { id: 'far', coord: { lat: 43.68, lng: -72.11 }, name: 'Far', kind: 'putIn' as const },
    ],
  };
  behind('wb1', 'bay1');
  const framed = (mode: ConsoleMode) => {
    const { view } = open(mode, { body: bayed });
    const { frame } = h.input as InstrumentInput;
    view.unmount();
    return frame;
  };
  const place = (lat: number, lng: number) =>
    photoMode({ placed: { coord: { lat, lng } } } as Partial<ConsoleMode>).mode;
  expect(framed(place(43.61, -72.19))).toEqual(bbox);
  expect(framed(place(43.68, -72.11))).toBeUndefined();
  const putIn = (pinId: string) =>
    ({ kind: 'putIn', placed: { pinId }, onPickPin: vi.fn(), onPickShore: vi.fn() }) as never;
  expect(framed(putIn('near'))).toEqual(bbox);
  expect(framed(putIn('far'))).toBeUndefined();
  expect(framed(putIn('gone'))).toEqual(bbox);
  const where = (w: object) =>
    ({
      kind: 'where',
      label: 'Black ice',
      question: 'Where was the black ice?',
      where: w,
      onChange: vi.fn(),
    }) as never;
  // A part of the lake is the lake's to show, and one of the bay the bay's.
  expect(framed(where({ sector: 'N' }))).toBeUndefined();
  expect(framed(where({ sector: 'N', subAreaId: 'bay1' }))).toEqual(bbox);
  const far = { coord: { lat: 43.68, lng: -72.11 } };
  expect(framed(where({ point: far }))).toBeUndefined();
  // Asked to show a hazard, wherever on the lake it is.
  expect(framed({ kind: 'look', hazardId: 'h1', label: 'Pressure ridge' })).toBeUndefined();
});

it('draws the hazards that are up whatever is being placed, open water among it', () => {
  const up = {
    ...body,
    hazards: [
      {
        id: 'h1',
        type: 'open_hole',
        bbox: { minLat: 43.65, maxLat: 43.65, minLng: -72.15, maxLng: -72.15 },
        healingState: 'none',
      },
    ],
    hazardShapes: { type: 'FeatureCollection', features: [] },
  } as unknown as SheetBody;
  const where = {
    kind: 'where',
    label: 'Open water',
    question: 'Where was the open water?',
    where: undefined,
    onChange: vi.fn(),
  } as const;
  for (const mode of [where, photoMode().mode]) {
    const { view } = open(mode, { body: up });
    const { hazards, hazardShapes } = h.input as InstrumentInput;
    expect(hazards.map((each) => [each.id, each.tone])).toEqual([['h1', 'danger']]);
    expect(hazardShapes).toBeDefined();
    view.unmount();
  }
});

it('shows where they’ve said something was already while they place the next, and not for any other question', () => {
  const said = (lat: number) =>
    ({
      type: 'open',
      where: { point: { coord: { lat, lng: -72.15 }, radiusMeters: 75 } },
    }) as const;
  const sheet = [said(43.65), said(43.64)].reduce(
    (state, value, i) =>
      sheetReducer(state, { type: 'select', field: 'sightings', key: `open${i}`, value }),
    report.sheet,
  );
  const spots = (mode: ConsoleMode) => {
    const { view } = open(mode, { report: { ...report, sheet } });
    const { spots: shown = [] } = h.input as InstrumentInput;
    view.unmount();
    return shown.map((spot) => [spot.said, spot.point.coord.lat]);
  };
  const where = (at?: Where) =>
    ({
      kind: 'where',
      label: 'Open water',
      question: 'Where was the open water?',
      where: at,
      onChange: vi.fn(),
    }) as ConsoleMode;
  expect(spots(where())).toEqual([
    ['Open water', 43.65],
    ['Open water', 43.64],
  ]);
  // The one that's being moved is drawn as the answer, wherever it's moved to.
  expect(spots(where(said(43.64).where))).toEqual([['Open water', 43.65]]);
  expect(spots(photoMode().mode)).toEqual([]);
});

function photoMode(over: Partial<ConsoleMode> = {}) {
  const onPlace = vi.fn();
  const onClear = vi.fn();
  const mode = {
    kind: 'place',
    photoId: 'ph',
    reportId: 'r1',
    onPlace,
    onClear,
    ...over,
  } as ConsoleMode;
  return { mode, onPlace, onClear };
}

beforeEach(() => {
  h.coarse = true;
  h.pick = null;
  h.maps = 0;
});

describe('PlacingFrame', () => {
  it('a tap drops, another moves, and only Done tells the report', () => {
    const { mode, onPlace } = photoMode();
    const { onClose } = open(mode);
    expect(screen.getByRole('dialog', { name: 'Where was this photo taken?' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Nothing picked yet');
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    tap(SPOT);
    expect(screen.getByRole('status')).toHaveTextContent('Spot picked');
    tap(OTHER);
    expect((h.input as InstrumentInput).photos).toEqual([{ id: 'ph', coord: OTHER }]);
    expect(onPlace).not.toHaveBeenCalled();
    press('Done');
    expect(onPlace).toHaveBeenCalledTimes(1);
    expect(onPlace).toHaveBeenCalledWith(OTHER);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a spot its question can’t take leaves the one before it, and one it moves is where it moved', () => {
    const { mode, onPlace } = photoMode();
    open(mode, { spotFor: (c) => (c.lat > 43.655 ? null : { ...c, lng: -72.1 }) });
    tap(OTHER);
    expect(screen.getByRole('status')).toHaveTextContent('Nothing picked yet');
    tap(SPOT);
    tap(OTHER);
    press('Done');
    expect(onPlace).toHaveBeenCalledWith({ lat: SPOT.lat, lng: -72.1 });
  });

  // The three ways out, each over a spot already placed: none may lose or move it.
  it.each([
    ['Cancel', () => press('Cancel')],
    ['Escape', () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })],
    ['the browser’s Back', () => act(() => void closeTopSheetLayer())],
  ])('%s leaves what was there as it was', (_way, leave) => {
    const { mode, onPlace, onClear } = photoMode({ placed: { coord: SPOT } });
    const { onClose } = open(mode);
    tap(OTHER);
    leave();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPlace).not.toHaveBeenCalled();
    expect(onClear).not.toHaveBeenCalled();
  });

  it('opens on what was placed; Clear then Done takes it off', () => {
    const { mode, onPlace, onClear } = photoMode({ placed: { coord: SPOT } });
    open(mode);
    expect((h.input as InstrumentInput).photos).toEqual([{ id: 'ph', coord: SPOT }]);
    press('Clear');
    expect(onClear).not.toHaveBeenCalled();
    press('Done');
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onPlace).not.toHaveBeenCalled();
  });

  it('a put-in is the launch under the finger, or the shore', () => {
    const onPickPin = vi.fn();
    const onPickShore = vi.fn();
    const mode: ConsoleMode = { kind: 'putIn', onPickPin, onPickShore };
    const { view } = open(mode);
    // The lots aren't an answer to this one.
    expect((h.input as InstrumentInput).pins.map((p) => p.id)).toEqual(['launch']);
    tap({ lat: LAUNCH.lat, lng: LAUNCH.lng + 0.019 });
    expect(screen.getByRole('status')).toHaveTextContent('State launch');
    press('Done');
    expect(onPickPin).toHaveBeenCalledWith('launch', 'putIn');
    view.unmount();
    // The same place under a mouse is the shore beside it.
    h.coarse = false;
    open(mode);
    tap({ lat: LAUNCH.lat, lng: LAUNCH.lng + 0.019 });
    press('Done');
    expect(onPickShore).toHaveBeenCalledTimes(1);
  });

  it('a spot marked from reports is where it was picked, though a new report moves it before Done', () => {
    const onPickPin = vi.fn();
    const onPickShore = vi.fn();
    const mode: ConsoleMode = { kind: 'putIn', onPickPin, onPickShore };
    const withSpot = (coord: LatLng) => ({
      ...body,
      spots: [
        { id: `unlisted:${coord.lat},${coord.lng}`, coord, name: 'x', kind: 'putIn' as const },
      ],
    });
    const { view } = open(mode, { body: withSpot(SPOT) });
    tap(SPOT);
    view.rerender(
      <PlacingFrameView
        mode={mode}
        report={report}
        body={withSpot(OTHER)}
        container={null}
        onClose={vi.fn()}
      />,
    );
    press('Done');
    expect(onPickPin).not.toHaveBeenCalled();
    expect(onPickShore).toHaveBeenCalledWith(SPOT);
  });

  it('a lot is chosen on the lots alone', () => {
    const onPickPin = vi.fn();
    open({ kind: 'lot', onPickPin });
    expect((h.input as InstrumentInput).pins.map((p) => p.id)).toEqual(['lot']);
    tap(SPOT);
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    tap(LOT);
    expect(screen.getByRole('status')).toHaveTextContent('Town lot');
    press('Done');
    expect(onPickPin).toHaveBeenCalledWith('lot');
  });

  it('a where takes a point or a part of the lake, and keeps how much of it was said', () => {
    const onChange = vi.fn();
    open({
      kind: 'where',
      label: 'Black ice',
      question: 'Where was the black ice?',
      where: { sector: 'N', extent: 'patches' } as Where,
      onChange,
    });
    expect(screen.getByRole('dialog', { name: 'Where was the black ice?' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('North end');
    press('Clear');
    tap(SPOT);
    expect(onChange).not.toHaveBeenCalled();
    press('Done');
    expect(onChange).toHaveBeenCalledWith({
      extent: 'patches',
      point: expect.objectContaining({ coord: SPOT }),
    });
  });

  it('a whole part of the lake is asked for by name, takes the spot’s place, and is taken back', () => {
    const onChange = vi.fn();
    open({
      kind: 'where',
      label: 'Black ice',
      question: 'Where was the black ice?',
      where: undefined,
      onChange,
    });
    expect(screen.queryByRole('group', { name: 'Which part of the lake' })).toBeNull();
    tap(SPOT);
    expect(screen.getByRole('status')).toHaveTextContent('Spot picked');
    press('A part of the lake');
    expect(screen.getByRole('button', { name: 'A part of the lake' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    press('South end');
    expect(screen.getByRole('status')).toHaveTextContent('South end');
    press('South end');
    expect(screen.getByRole('status')).toHaveTextContent('Nothing picked yet');
    press('West side');
    press('Done');
    expect(onChange).toHaveBeenCalledWith({ sector: 'W' });
  });

  it('a bay chosen before the map was opened is what’s picked so far, and a part of it is of it', () => {
    open(
      {
        kind: 'where',
        label: 'Black ice',
        question: 'Where was the black ice?',
        where: { subAreaId: 'south' },
        onChange: vi.fn(),
      },
      { body: { ...body, bays: [{ id: 'south', name: 'Mascoma South' }] } as SheetBody },
    );
    expect(screen.getByRole('status')).toHaveTextContent('Mascoma South');
    expect(screen.queryByText('Nothing picked yet')).toBeNull();
    press('A part of the lake');
    press('North end');
    expect(screen.getByRole('status')).toHaveTextContent('North end of Mascoma South');
  });

  it('looking at a hazard asks nothing: no foot, only Close', () => {
    const { onClose } = open({ kind: 'look', hazardId: 'h1', label: 'Pressure ridge' });
    expect(screen.getByText('Where it was reported.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    press('Close');
    expect(onClose).toHaveBeenCalled();
  });

  it('holds the instrument’s place while it is up, with one map of its own', () => {
    const { result } = renderHook(() => useInstrumentHeld());
    expect(result.current).toBe(false);
    const { view } = open(photoMode().mode);
    expect(result.current).toBe(true);
    expect(h.maps).toBe(1);
    act(() => view.unmount());
    expect(result.current).toBe(false);
    expect(h.maps).toBe(0);
  });

  it('waits for the lake’s outline, and can be left meanwhile', () => {
    const { onClose } = open(photoMode().mode, { body: null });
    expect(screen.getByText('Drawing the lake…')).toBeInTheDocument();
    press('Cancel');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('open water on a lake too long for its parts', () => {
  const landmark = landmarkNamed('Burlington');
  const named: Where = {
    point: {
      coord: landmark.point,
      radiusMeters: 75,
      name: landmark.name,
      landmarkId: landmark._id,
      byName: true,
    },
  };
  const WATER: LatLng = { lat: 44.476, lng: -73.235 };
  const ask = (where: Where | undefined, onChange = vi.fn()) => {
    const mode: ConsoleMode = {
      kind: 'where',
      label: 'Open water',
      question: 'Where was the open water?',
      marksWater: true,
      where,
      onChange,
    };
    return { onChange, ...open(mode, { body: LONG_LAKE }) };
  };

  it('a landmark is where to look: the water’s still to mark, and then how much of it', () => {
    const { onChange } = ask(named);
    expect(screen.getByText('Tap the water you mean by Burlington.')).toBeInTheDocument();
    expect(screen.getByText('Nothing picked yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'A part of the lake' })).toBeNull();
    tap(WATER);
    expect(screen.getByText('Near Burlington')).toBeInTheDocument();
    press('Bigger');
    press('Done');
    expect(onChange).toHaveBeenCalledWith({
      point: {
        coord: WATER,
        radiusMeters: 100,
        name: 'Burlington',
        landmarkId: landmark._id,
      },
    });
  });

  it('in a bay or not, the landmark isn’t the water; a part of the lake beside it is an answer', () => {
    const { onChange } = ask({ ...named, subAreaId: 'malletts' });
    expect(screen.getByText('Tap the water you mean by Burlington.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    press('A part of the lake');
    press('North end');
    press('Done');
    expect(onChange).toHaveBeenCalledWith({ ...named, subAreaId: 'malletts', sector: 'N' });
  });

  it('asks for the water in a bay too long to mean all of', () => {
    ask({ subAreaId: 'inland' });
    expect(screen.getByText('Tap the water you mean in Inland Sea.')).toBeInTheDocument();
  });

  it('backed out of without marking, the landmark is as it was', () => {
    const { onChange, onClose } = ask(named);
    tap(WATER);
    press('Cancel');
    expect(onChange).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says when the water is too far off to go by the landmark’s name, until it isn’t', () => {
    ask(named);
    tap({ lat: 44.3, lng: -73.33 });
    expect(screen.getByText(/too far from Burlington/)).toBeInTheDocument();
    // Put right, it's by the one they chose.
    tap(WATER);
    expect(screen.queryByText(/too far from Burlington/)).toBeNull();
    expect(screen.getByText('Near Burlington')).toBeInTheDocument();
  });

  it('a part picked in the spot’s place isn’t told the spot was too far off', () => {
    ask({ ...named, sector: 'E' });
    press('A part of the lake');
    tap({ lat: 44.3, lng: -73.33 });
    expect(screen.getByText(/too far from Burlington/)).toBeInTheDocument();
    press('Near shore');
    expect(screen.queryByText(/too far from Burlington/)).toBeNull();
  });

  it('a spot cleared leaves the landmark chosen, and its water to mark', () => {
    ask(named);
    tap({ lat: 44.3, lng: -73.33 });
    press('Clear');
    expect(screen.queryByText(/too far from Burlington/)).toBeNull();
    expect(screen.getByText('Nothing picked yet')).toBeInTheDocument();
    tap(WATER);
    expect(screen.getByText('Near Burlington')).toBeInTheDocument();
  });

  it('a part of it said before they stopped being offered is there to change', () => {
    ask({ sector: 'E' });
    press('A part of the lake');
    expect(screen.getByRole('button', { name: 'East side' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByRole('button', { name: 'West side' })).toBeNull();
  });
});
