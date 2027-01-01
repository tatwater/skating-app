import type { LatLng, SheetReport } from '@skating/core';
import { act, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSkaterMapStore } from '@/stores/skaterMapStore';

import type { HazardFlowMapState } from '../actions/useHazardMap';
import { lakeMapSpec } from '../map/mapSpec';
import type { InstrumentInput } from './instrumentFeatures';
import type { SheetBody } from './useSheetBody';

const h = vi.hoisted(() => ({
  input: null as unknown,
  pick: null as unknown,
  without: '' as unknown,
}));
vi.mock('./InstrumentMap', () => ({
  InstrumentMap: ({
    input,
    onPick,
    onMap,
    without,
  }: {
    input: unknown;
    onPick: unknown;
    without: unknown;
    onMap: (map: unknown) => void;
  }) => {
    h.input = input;
    h.pick = onPick;
    h.without = without;
    useEffect(
      () =>
        onMap({
          project: ([lng, lat]: [number, number]) => ({ x: lng * 1e5, y: lat * 1e5 }),
          unproject: ([x, y]: [number, number]) => ({ lng: x / 1e5, lat: y / 1e5 }),
          getContainer: () => ({ clientWidth: 600, clientHeight: 400 }),
          getZoom: () => 14,
          getCenter: () => ({ lat: 43.63, lng: -72.15 }),
          doubleClickZoom: { enable: () => {}, disable: () => {} },
          on: () => {},
          off: () => {},
        }),
      [onMap],
    );
    return null;
  },
}));
vi.mock('./InstrumentOverlay', () => ({ InstrumentOverlay: () => null }));
vi.mock('../actions/DrawingEditor', () => ({ DrawingEditor: () => null }));

import { chooseType, startDraft } from '../actions/hazardFlowModel';
import { draftOverlay } from '../actions/useHazardMap';
import { AccidentSpotFrame } from './AccidentSpotFrame';
import { HazardMapSheet } from './HazardSheetFrame';
import { framedBounds, lakeBounds } from './instrumentFeatures';

const BAY = { minLat: 43.6, maxLat: 43.62, minLng: -72.2, maxLng: -72.18 };
const IN_BAY = { lat: 43.61, lng: -72.19 };
const ACROSS = { lat: 43.66, lng: -72.12 };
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
        [-72.2, 43.7],
        [-72.2, 43.6],
      ],
    ],
  },
  bays: [{ id: 'bay1', name: 'Long Bay', bbox: BAY }],
  putIns: [],
  parking: [],
  hazards: [],
} as unknown as SheetBody;

/** The page behind the sheet: a lake's, or one of its bays'. */
const behind = (bodyId: string, subAreaId?: string) =>
  useSkaterMapStore.setState((s) => ({
    specs: { ...s.specs, view: lakeMapSpec(bodyId, subAreaId) },
  }));
/** The box the map would show of the lake, with what it has been given. */
const shows = () => {
  const { polygon, frame, chosen } = h.input as InstrumentInput;
  return framedBounds(lakeBounds(polygon), frame, chosen ?? []);
};
const THE_BAY = [
  [-72.2, 43.6],
  [-72.18, 43.62],
];
const THE_LAKE = [
  [-72.2, 43.6],
  [-72.1, 43.7],
];

const drawn = (at: LatLng | null): HazardFlowMapState => {
  const draft = chooseType(startDraft('wb1', true), 'thin_ice');
  const shape = { geometryKind: 'point_radius' as const, coord: at, radiusMeters: 50 };
  return {
    mode: null,
    draft: draftOverlay(shape, 'thin_ice'),
    drawing: { draft: { ...draft, shape }, edits: {} as never },
    postable: at !== null,
    capturing: true,
    onCapture: vi.fn(),
    onExitMode: vi.fn(),
    onLeave: vi.fn(),
  };
};
const sheet = (
  mapState: HazardFlowMapState | null,
  over: { subAreaId?: string; stacked?: boolean } = {},
) => (
  <HazardMapSheet
    body={body}
    stacked
    placing
    mapState={mapState}
    capturing
    onExit={vi.fn()}
    {...over}
  >
    {null}
  </HazardMapSheet>
);

beforeEach(() => behind('wb1', 'bay1'));

describe('the lake’s name', () => {
  it('is over the map with its towns, once, and gives way to what the map is asking', () => {
    const placed = { ...body, place: { where: 'Enfield and Lebanon', states: 'NH' } };
    const at = (mapState: HazardFlowMapState | null) => (
      <HazardMapSheet
        body={placed as unknown as SheetBody}
        placing
        mapState={mapState}
        capturing
        onExit={vi.fn()}
      >
        {null}
      </HazardMapSheet>
    );
    const { rerender } = render(at(null));
    expect(screen.getAllByText('Mascoma Lake')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Mascoma Lake' }).closest('section')).toBe(
      screen.getByRole('region', { name: 'The lake' }),
    );
    expect(screen.getByText(/Enfield.*NH/)).toBeInTheDocument();
    rerender(at({ ...drawn(null), mode: { mode: 'Placing a spot', line: 'Click where it is' } }));
    expect(screen.queryByText('Mascoma Lake')).toBeNull();
  });
});

describe('what a hazard’s sheet says when its map can’t start', () => {
  /** What it says of a map that never came, and of one that was up a moment ago. */
  const said = () => h.without as { never: string; stopped: string };

  it('that it can’t be posted, until it’s one that was drawn already', () => {
    const { rerender } = render(sheet(null));
    expect(said().never).toMatch(/can’t be posted from here.*describe it in your report/);
    rerender(sheet(drawn(null)));
    expect(said().never).toMatch(/can’t be posted from here/);
    rerender(sheet(drawn(IN_BAY)));
    expect(h.without).toMatch(/you can still post it/);
    // A line's first point is drawn too, and is no hazard yet.
    rerender(sheet({ ...drawn(IN_BAY), postable: false }));
    expect(said().never).toMatch(/can’t be posted from here/);
  });

  it('to describe it in a report, when it isn’t in one', () => {
    render(sheet(null, { stacked: false }));
    expect(said().never).toMatch(/describe it in a report/);
  });

  it('to wait for a map that stopped, not to go and find another device', () => {
    render(sheet(drawn(null)));
    expect(said().stopped).toMatch(/waits for it to come back.*still here/);
    expect(said().stopped).not.toMatch(/another browser/);
  });
});

describe('what a sheet’s map opened over a bay’s page shows', () => {
  it('the bay, a hazard’s form inside the report as well', () => {
    render(sheet(null));
    expect(shows()).toEqual(THE_BAY);
    act(() => behind('wb1'));
    expect(shows()).toEqual(THE_LAKE);
    act(() => behind('wb2', 'bay1'));
    expect(shows()).toEqual(THE_LAKE);
  });

  it('the bay its address names, with no page behind it', () => {
    behind('wb1');
    render(sheet(null, { subAreaId: 'bay1' }));
    expect(shows()).toEqual(THE_BAY);
  });

  it('the bay the lake was found by, whatever page is behind it', () => {
    const at = (bayId?: string) => (
      <HazardMapSheet
        body={{ ...body, ...(bayId === undefined ? {} : { bayId }) }}
        stacked
        placing
        mapState={null}
        capturing
        onExit={vi.fn()}
      >
        {null}
      </HazardMapSheet>
    );
    behind('wb1', 'gone');
    const { rerender } = render(at());
    expect(shows()).toEqual(THE_LAKE);
    rerender(at('bay1'));
    expect(shows()).toEqual(THE_BAY);
    // One that isn't there any more is the lake's.
    rerender(at('gone'));
    expect(shows()).toEqual(THE_LAKE);
  });

  it('the lake, for something drawn before that isn’t in the bay', () => {
    const inBay = render(sheet(drawn(IN_BAY)));
    expect(shows()).toEqual(THE_BAY);
    inBay.unmount();
    render(sheet(drawn(ACROSS)));
    expect(shows()).toEqual(THE_LAKE);
  });

  it('the same as it did, for what’s put down on it', () => {
    const { rerender } = render(sheet(drawn(null)));
    act(() => (h.pick as (at: LatLng) => void)(ACROSS));
    rerender(sheet(drawn(ACROSS)));
    expect(shows()).toEqual(THE_BAY);
  });

  it('the bay for where someone went through, until it’s somewhere else', () => {
    const at = (coord?: LatLng) =>
      ({
        id: 'r1',
        photos: [],
        sheet: {
          waterBodyId: 'wb1',
          scalars: {},
        },
        ...(coord === undefined ? {} : { accidentSpot: { coord, key: 'k' } }),
      }) as unknown as SheetReport;
    const frame = (report: SheetReport) => (
      <AccidentSpotFrame
        report={report}
        body={body}
        container={null}
        onPlace={vi.fn()}
        onClose={vi.fn()}
      />
    );
    const { rerender } = render(frame(at()));
    expect(shows()).toEqual(THE_BAY);
    rerender(frame(at(ACROSS)));
    expect(shows()).toEqual(THE_LAKE);
  });
});
