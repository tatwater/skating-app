import type { LatLng, LngLat, Projection, Where } from '@skating/core';
import { act, renderHook } from '@testing-library/react';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { ConsoleMode } from './ConsoleMode';
import type { InstrumentPin } from './instrumentFeatures';
import { holdInstrument, useInstrumentHeld } from './instrumentLease';
import {
  instrumentRing,
  PIN_SNAP_PX,
  PIN_SNAP_TOUCH_PX,
  pickOnInstrument,
  snapPin,
} from './instrumentPick';
import { mapProjection, type ProjectingMap } from './instrumentProjection';

/** A flat fake map: 1,000 px per degree, the origin of x at 73°W and of y at 44°N. */
function fakeMap(width = 600, height = 400): ProjectingMap {
  const container = { clientWidth: width, clientHeight: height } as HTMLElement;
  return {
    project: ([lng, lat]) => ({ x: (lng + 73) * 1000, y: (44 - lat) * 1000 }),
    unproject: ([x, y]) => ({ lng: x / 1000 - 73, lat: 44 - y / 1000 }),
    getContainer: () => container,
    getCenter: () => ({ lng: -72.7, lat: 43.8 }),
  };
}

const projection: Projection = mapProjection(fakeMap());
// The origin at the frame's middle: (300, 200) px.
const ORIGIN = { lng: -72.7, lat: 43.8 };
/** A square lake, 100 px each way of the middle. */
const LAKE: { origin: LatLng; rings: LngLat[][] } = {
  origin: ORIGIN,
  rings: [
    [
      [-72.8, 43.7],
      [-72.6, 43.7],
      [-72.6, 43.9],
      [-72.8, 43.9],
      [-72.8, 43.7],
    ],
  ],
};
const coordAt = (x: number, y: number) => ({ lng: x / 1000 - 73, lat: 44 - y / 1000 });

describe('mapProjection', () => {
  it('turns the map into core’s projection: pixels both ways, the frame, the scale', () => {
    expect(projection.width).toBe(600);
    expect(projection.height).toBe(400);
    const [x, y] = projection.toXY([-72.7, 43.8]);
    expect(x).toBeCloseTo(300);
    expect(y).toBeCloseTo(200);
    const [lng, lat] = projection.fromXY([300, 200]);
    expect(lng).toBeCloseTo(-72.7);
    expect(lat).toBeCloseTo(43.8);
    // 100 px is a tenth of a degree of longitude at 43.8°N: about 8 km.
    expect(100 / projection.pxPerMeter).toBeGreaterThan(7_500);
    expect(100 / projection.pxPerMeter).toBeLessThan(8_500);
  });

  it('has no scale on a degenerate map', () => {
    const flat = { ...fakeMap(), unproject: () => ({ lng: -72.7, lat: 43.8 }) };
    expect(mapProjection(flat).pxPerMeter).toBe(0);
  });
});

describe('snapPin', () => {
  const pins: InstrumentPin[] = [
    { id: 'a', coord: coordAt(100, 100), name: 'Launch A', kind: 'putIn' },
    { id: 'b', coord: coordAt(110, 100), name: 'Lot B', kind: 'parking' },
  ];
  it('takes the nearest pin within reach', () => {
    expect(snapPin(pins, projection, [108, 101])?.id).toBe('b');
    expect(snapPin(pins, projection, [99, 100])?.id).toBe('a');
  });
  it('takes none past the reach', () => {
    expect(snapPin(pins, projection, [100, 100 + PIN_SNAP_PX + 1])).toBeNull();
  });
});

describe('pickOnInstrument', () => {
  const where = (w: Where | undefined) => {
    const onChange = vi.fn();
    const mode: ConsoleMode = {
      kind: 'where',
      label: 'Snow covered',
      question: 'Where was it snow-covered?',
      where: w,
      onChange,
    };
    return { mode, onChange };
  };
  const onRefuse = vi.fn();
  const ctx = {
    projection,
    silhouette: LAKE,
    pins: [] as InstrumentPin[],
    landmarks: [],
    outline: null,
    onRefuse,
  };

  it('does nothing with no mode open', () => {
    expect(() => pickOnInstrument(null, ORIGIN, ctx)).not.toThrow();
  });

  it('a press on the ring names a part of the lake, in place of a spot, and a second takes it back', () => {
    const r = instrumentRing(projection, LAKE)?.r ?? 0;
    const below = coordAt(300, 200 + r);
    const first = where({ extent: 'patches', point: { coord: ORIGIN, radiusMeters: 75 } });
    pickOnInstrument(first.mode, below, ctx);
    expect(first.onChange).toHaveBeenCalledWith({ extent: 'patches', sector: 'S' });
    const again = where({ sector: 'S', extent: 'patches' });
    pickOnInstrument(again.mode, below, ctx);
    expect(again.onChange).toHaveBeenCalledWith({ extent: 'patches' });
  });

  it('a tap on the lake is the spot tapped at any zoom, never a side of it', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 8, noNaN: true }),
        fc.double({ min: 1, max: 199, noNaN: true }),
        fc.double({ min: 1, max: 199, noNaN: true }),
        (zoom, dx, dy) => {
          // The same lake, this many times closer: its shore is soon far past the frame.
          const near = 2 ** zoom;
          const zoomed: Projection = {
            ...projection,
            toXY: ([lng, lat]) => [
              300 + (lng - ORIGIN.lng) * 1000 * near,
              200 - (lat - ORIGIN.lat) * 1000 * near,
            ],
          };
          const { mode, onChange } = where({ sector: 'N' });
          const coord = coordAt(200 + dx, 100 + dy);
          pickOnInstrument(mode, coord, { ...ctx, projection: zoomed });
          expect(onChange).toHaveBeenCalledWith({
            point: { coord, radiusMeters: expect.any(Number) },
          });
        },
      ),
    );
  });

  it('refuses a tap well off the lake, unless it lands on a place the lake has a name for', () => {
    const outline = { type: 'Polygon' as const, coordinates: LAKE.rings };
    const off = coordAt(300, 330);
    const { mode, onChange } = where(undefined);
    pickOnInstrument(mode, off, { ...ctx, outline });
    expect(onChange).not.toHaveBeenCalled();
    expect(onRefuse).toHaveBeenCalledWith('That’s off the lake. Pick a spot on the water.');
    const beach = {
      _id: 'b',
      name: 'Town Beach',
      kind: 'beach' as const,
      point: off,
      aliases: [],
      prominence: 1,
    };
    pickOnInstrument(mode, off, { ...ctx, outline, landmarks: [beach] });
    expect(onChange.mock.calls[0]?.[0]).toMatchObject({ point: { landmarkId: 'b' } });
    onRefuse.mockClear();
  });

  it('for open water only water will do, however near a landmark’s name the tap is', () => {
    const outline = { type: 'Polygon' as const, coordinates: LAKE.rings };
    const off = coordAt(300, 330);
    const beach = {
      _id: 'b',
      name: 'Town Beach',
      kind: 'beach' as const,
      point: off,
      aliases: [],
      prominence: 1,
    };
    const { mode, onChange } = where(undefined);
    pickOnInstrument({ ...mode, marksWater: true } as ConsoleMode, off, {
      ...ctx,
      outline,
      landmarks: [beach],
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(onRefuse).toHaveBeenCalledWith('That’s off the lake. Pick a spot on the water.');
    onRefuse.mockClear();
  });

  it('a lake too long for its parts has no ring: out there is only off the lake', () => {
    // The square is 22 km tall and 16 km wide.
    const outline = { type: 'Polygon' as const, coordinates: LAKE.rings };
    const r = instrumentRing(projection, LAKE)?.r ?? 0;
    const { mode, onChange } = where(undefined);
    pickOnInstrument(mode, coordAt(300, 200 + r), { ...ctx, outline });
    expect(onChange).not.toHaveBeenCalled();
    expect(onRefuse).toHaveBeenCalledWith('That’s off the lake. Pick a spot on the water.');
    onRefuse.mockClear();
  });

  it('in a bay whose shape is known there’s no ring to press: the map is on the bay', () => {
    const r = instrumentRing(projection, LAKE)?.r ?? 0;
    const below = coordAt(300, 200 + r);
    const bay = {
      id: 'b1',
      name: 'Mill Cove',
      polygon: { type: 'Polygon' as const, coordinates: LAKE.rings },
    };
    const known = where({ subAreaId: 'b1' });
    pickOnInstrument(known.mode, below, { ...ctx, bays: [bay] });
    expect(known.onChange.mock.calls[0]?.[0]).not.toHaveProperty('sector');
    const shapeless = where({ subAreaId: 'b1' });
    pickOnInstrument(shapeless.mode, below, { ...ctx, bays: [{ id: 'b1', name: 'Mill Cove' }] });
    expect(shapeless.onChange).toHaveBeenCalledWith({ subAreaId: 'b1', sector: 'S' });
  });

  it('a spot that’s pressed somewhere else keeps the size it was given', () => {
    const { mode, onChange } = where({ point: { coord: ORIGIN, radiusMeters: 400 } });
    pickOnInstrument(mode, coordAt(310, 200), ctx);
    expect(onChange).toHaveBeenCalledWith({
      point: { coord: coordAt(310, 200), radiusMeters: 400 },
    });
  });

  it('places a point when the map has not loaded (no ring to read)', () => {
    const { mode, onChange } = where(undefined);
    pickOnInstrument(mode, ORIGIN, { ...ctx, projection: undefined });
    expect(onChange.mock.calls[0]?.[0]).toHaveProperty('point');
  });

  it('has no ring without a lake to go round', () => {
    expect(instrumentRing(projection, null)).toBeNull();
    expect(instrumentRing(projection, { ...LAKE, rings: [] })).toBeNull();
  });

  it('snaps a put-in click to a launch, else takes the shore', () => {
    const onPickPin = vi.fn();
    const onPickShore = vi.fn();
    const mode: ConsoleMode = { kind: 'putIn', onPickPin, onPickShore };
    const pins: InstrumentPin[] = [
      { id: 'p', coord: coordAt(100, 100), name: 'Launch', kind: 'putIn' },
    ];
    pickOnInstrument(mode, coordAt(104, 103), { ...ctx, pins });
    expect(onPickPin).toHaveBeenCalledWith('p', 'putIn');
    pickOnInstrument(mode, coordAt(200, 200), { ...ctx, pins });
    expect(onPickShore).toHaveBeenCalledWith(coordAt(200, 200));
    pickOnInstrument(mode, coordAt(100, 100), { ...ctx, pins, projection: undefined });
    expect(onPickShore).toHaveBeenCalledTimes(2);
  });

  it('a put-in is on the shore, and nowhere near the lake is refused in words (D508)', () => {
    const onPickShore = vi.fn();
    const mode: ConsoleMode = { kind: 'putIn', onPickPin: vi.fn(), onPickShore };
    const corner = (x: number, y: number) => {
      const { lng, lat } = coordAt(x, y);
      return [lng, lat];
    };
    const outline = {
      type: 'Polygon' as const,
      coordinates: [
        [corner(100, 100), corner(300, 100), corner(300, 300), corner(100, 300), corner(100, 100)],
      ],
    };
    // Out on the water: the shore nearest there.
    pickOnInstrument(mode, coordAt(110, 200), { ...ctx, outline });
    const shore = onPickShore.mock.calls[0]?.[0] as { lat: number; lng: number };
    expect(shore.lng).toBeCloseTo(coordAt(100, 200).lng, 5);
    expect(shore.lat).toBeCloseTo(coordAt(100, 200).lat, 5);
    expect(onRefuse).not.toHaveBeenCalled();
    pickOnInstrument(mode, coordAt(20, 200), { ...ctx, outline });
    expect(onPickShore).toHaveBeenCalledTimes(1);
    expect(onRefuse).toHaveBeenCalledWith(
      'That’s too far from the lake. Pick a spot on the shore.',
    );
  });

  // Between the two reaches: a thumb means the launch it covers, a pointer means where it is.
  it('reaches further for a pin under a finger', () => {
    const onPickPin = vi.fn();
    const onPickShore = vi.fn();
    const mode: ConsoleMode = { kind: 'putIn', onPickPin, onPickShore };
    const pins: InstrumentPin[] = [
      { id: 'p', coord: coordAt(100, 100), name: 'Launch', kind: 'putIn' },
    ];
    pickOnInstrument(mode, coordAt(119, 100), { ...ctx, pins });
    expect(onPickShore).toHaveBeenCalledTimes(1);
    pickOnInstrument(mode, coordAt(119, 100), { ...ctx, pins, reach: PIN_SNAP_TOUCH_PX });
    expect(onPickPin).toHaveBeenCalledWith('p', 'putIn');
  });

  it('a lot is one the lake lists: a miss answers nothing', () => {
    const onPickPin = vi.fn();
    const pins: InstrumentPin[] = [
      { id: 'lot', coord: coordAt(100, 100), name: 'Parking', kind: 'parking' },
    ];
    pickOnInstrument({ kind: 'lot', onPickPin }, coordAt(300, 300), { ...ctx, pins });
    expect(onPickPin).not.toHaveBeenCalled();
    pickOnInstrument({ kind: 'lot', onPickPin }, coordAt(102, 100), { ...ctx, pins });
    expect(onPickPin).toHaveBeenCalledWith('lot');
  });

  it('places a photo where the click is', () => {
    const onPlace = vi.fn();
    pickOnInstrument({ kind: 'place', photoId: 'x', reportId: 'r1', onPlace }, ORIGIN, ctx);
    expect(onPlace).toHaveBeenCalledWith(ORIGIN);
  });
});

describe('instrumentLease', () => {
  it('holds the slot while any stacked sheet holds it, and a release counts once', () => {
    const { result } = renderHook(() => useInstrumentHeld());
    expect(result.current).toBe(false);
    let a = () => {};
    let b = () => {};
    act(() => {
      a = holdInstrument();
      b = holdInstrument();
    });
    expect(result.current).toBe(true);
    act(() => {
      a();
      a();
    });
    expect(result.current).toBe(true);
    act(() => b());
    expect(result.current).toBe(false);
  });
});
