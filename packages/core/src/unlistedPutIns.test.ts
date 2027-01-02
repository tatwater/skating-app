import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { destinationPoint, type LatLng } from './geometry';
import { isUnlistedPutIn, LOT_AT_SHORE_M, unlistedAt, unlistedPutIns } from './unlistedPutIns';

const CENTER = { lat: 43.9, lng: -72.15 };
const corner = (bearing: number) => {
  const { lat, lng } = destinationPoint(CENTER, bearing, 1_000);
  return [lng, lat];
};
/** A square lake, its south shore 707 m below the middle. */
const LAKE: Polygon = {
  type: 'Polygon',
  coordinates: [[corner(45), corner(135), corner(225), corner(315), corner(45)]],
};
const SOUTH_SHORE = destinationPoint(CENTER, 180, 1_000 * Math.SQRT1_2);
/** So many meters off the south shore, and so many along it. */
const off = (meters: number, along = 0): LatLng =>
  destinationPoint(destinationPoint(SOUTH_SHORE, 180, meters), 90, along);

const offered = (over: Partial<Parameters<typeof unlistedPutIns>[0]> = {}) =>
  unlistedPutIns({
    markers: [],
    putIns: [],
    parking: [],
    outline: LAKE,
    ...over,
  });

describe('unlistedPutIns (D745)', () => {
  it('offers what the map marks from skaters’ reports, named as the map names it', () => {
    const called = 'Cummings Beach launch';
    const markers = [
      { cluster: true as const, coord: SOUTH_SHORE, called },
      { coord: off(0, 400), called: 'Town Docks' },
    ];
    const [spot, ...rest] = offered({ markers });
    expect(rest).toEqual([]);
    expect(spot).toMatchObject({ coord: SOUTH_SHORE, name: called });
    expect(spot && isUnlistedPutIn(spot.id)).toBe(true);
    expect(isUnlistedPutIn('k57abc')).toBe(false);
    expect(offered({ markers: [{ cluster: true, coord: SOUTH_SHORE }] })[0]?.name).toBe('Put-in');
  });

  it('never offers an author the spot they placed back as a launch with a name', () => {
    const spot = { cluster: true as const, coord: SOUTH_SHORE, called: 'South side launch' };
    const own = off(1);
    expect(offered({ markers: [{ ...spot, reportCount: 1 }], own })).toEqual([]);
    // Two reports are at it, so it's more than theirs, and another's alone isn't theirs at all.
    expect(offered({ markers: [{ ...spot, reportCount: 2 }], own })).toHaveLength(1);
    expect(offered({ markers: [{ ...spot, reportCount: 1 }], own: off(0, 50) })).toHaveLength(1);
    // One they placed by a lot's chip still has the lot's name.
    const lot = { id: 'lot-1', coord: off(40), name: 'Fishing Access' };
    expect(
      offered({ markers: [{ ...spot, reportCount: 1 }], parking: [lot], own }).map((p) => p.name),
    ).toEqual(['By Fishing Access']);
  });

  it('offers a lot right at the shore, as the shore beside it', () => {
    const near = { id: 'lot-1', coord: off(LOT_AT_SHORE_M - 20), name: 'Fishing Access' };
    const unnamed = { id: 'lot-2', coord: off(40, 400) };
    const far = { id: 'lot-3', coord: off(LOT_AT_SHORE_M + 20, -400), name: 'Town Hall' };
    const out = offered({ parking: [near, unnamed, far] });
    expect(out.map((p) => p.name)).toEqual(['By Fishing Access', 'By the parking lot']);
    expect(out[0]?.coord.lat).toBeCloseTo(SOUTH_SHORE.lat, 4);
  });

  it('calls a lot what everything else does', () => {
    const lot = (name: string | undefined, called: string) =>
      offered({ parking: [{ id: 'lot', coord: off(40), name, called }] })[0]?.name;
    expect(lot('Public Parking', 'Public Parking, by Doe Point')).toBe(
      'By Public Parking, near Doe Point',
    );
    expect(lot(undefined, 'Parking lot')).toBe('By the parking lot');
    expect(lot(undefined, 'Northeast side parking, south')).toBe(
      'By the northeast side parking, south',
    );
    expect(lot(undefined, 'East side parking')).toBe('By the east side parking');
    expect(lot(undefined, 'Alton Bay parking')).toBe('By the Alton Bay parking');
    // Where they get on is by the lot, and is never called parking.
    expect(lot(undefined, 'Bay Point parking, by Surfside Burger Bar')).toBe(
      'By the Bay Point parking, near Surfside Burger Bar',
    );
    expect(lot('Fishing Access', 'Fishing Access, by Doe Point')).toBe(
      'By Fishing Access, near Doe Point',
    );
    expect(lot(undefined, 'Second lot west of Doe Point')).toBe(
      'By the second lot west of Doe Point',
    );
  });

  it('leaves out a lot whose launch is on the list already, linked or close by', () => {
    const lot = { id: 'lot-1', coord: off(40), name: 'Fishing Access' };
    const linked = { coord: off(0, 600), parkingAreaId: 'lot-1' };
    expect(offered({ parking: [lot], putIns: [linked] })).toEqual([]);
    expect(offered({ parking: [lot], putIns: [{ coord: off(0, 100) }] })).toEqual([]);
    expect(offered({ parking: [lot], putIns: [{ coord: off(0, 300) }] })).toHaveLength(1);
    // And one where skaters already say they got on: that's one spot, not two.
    const markers = [{ cluster: true as const, coord: off(0, 50) }];
    expect(offered({ parking: [lot], markers })).toHaveLength(1);
  });

  it('offers two lots side by side once, by the one with a name', () => {
    const unnamed = { id: 'lot-1', coord: off(40) };
    const named = { id: 'lot-2', coord: off(40, 30), name: 'Fishing Access' };
    expect(offered({ parking: [unnamed, named] }).map((p) => p.name)).toEqual([
      'By Fishing Access',
    ]);
  });

  it('never offers a lot the server holds back, whose launch a moderator hid', () => {
    const lot = { id: 'lot-1', coord: off(40), name: 'Fishing Access' };
    expect(offered({ parking: [{ ...lot, shoreOffered: false }] })).toEqual([]);
  });

  it('asks nothing of the lots until the lake has an outline to measure from', () => {
    const parking = [{ id: 'lot-1', coord: off(40) }];
    const markers = [{ cluster: true as const, coord: SOUTH_SHORE }];
    expect(offered({ parking, markers, outline: null })).toHaveLength(1);
  });
});

describe('unlistedAt', () => {
  const spots = [{ id: 'a', coord: SOUTH_SHORE }];

  it('knows the spot a report was placed from, and nowhere else', () => {
    expect(unlistedAt(spots, SOUTH_SHORE)?.id).toBe('a');
    expect(unlistedAt(spots, off(1))?.id).toBe('a');
    expect(unlistedAt(spots, off(10))).toBeUndefined();
    expect(unlistedAt(spots, undefined)).toBeUndefined();
  });
});
