import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LatLng } from './geometry';
import {
  drawnWords,
  type HazardToTell,
  tellHazardsApart,
  wayFrom,
  whichOfAlike,
} from './hazardApart';
import { sectorFrame } from './sectorGeometry';

const at = (east: number, north: number): LatLng => ({
  lat: 43.6 + north / 111_320,
  lng: -72.1 + east / (111_320 * Math.cos((43.6 * Math.PI) / 180)),
});
const ridge = (id: string, coord: LatLng, over: Partial<HazardToTell> = {}): HazardToTell => ({
  id,
  type: 'pressure_ridge',
  coord,
  ...over,
});
const BRIDGE = { name: 'Shaker Bridge', point: at(0, 0) };
const whereOf = (hazards: HazardToTell[], ...rest: [Parameters<typeof tellHazardsApart>[1]?]) =>
  [...tellHazardsApart(hazards, ...rest).values()].map((t) => t.where);

describe('tellHazardsApart', () => {
  it('says the bay and the landmark it’s by, as its own page does', () => {
    const place = { landmarks: [BRIDGE] };
    expect(whereOf([ridge('a', at(100, 0), { subAreaName: 'The Narrows' })], place)).toEqual([
      'The Narrows, by Shaker Bridge',
    ]);
    expect(whereOf([ridge('a', at(100, 0))], place)).toEqual(['By Shaker Bridge']);
    // The server's own line stands.
    expect(whereOf([ridge('a', at(100, 0), { placeLine: 'By Shakoma Beach' })], place)).toEqual([
      'By Shakoma Beach',
    ]);
  });

  it('out of reach of any landmark, how far off the nearest and which way', () => {
    const place = { landmarks: [BRIDGE] };
    expect(whereOf([ridge('a', at(0, 1700))], place)).toEqual([
      'About 1.1 miles north of Shaker Bridge',
    ]);
    expect([
      ...tellHazardsApart([ridge('a', at(-700, 0))], place, 'metric').values(),
    ]).toMatchObject([{ where: 'About 700 m west of Shaker Bridge' }]);
    // Too far to be a help: the part of the lake.
    const square = {
      type: 'Polygon' as const,
      coordinates: [
        [at(0, 0), at(9e4, 0), at(9e4, 9e4), at(0, 9e4), at(0, 0)].map((p) => [p.lng, p.lat]),
      ],
    };
    const frame = sectorFrame(square, at(4.5e4, 4.5e4));
    expect(whereOf([ridge('a', at(4.5e4, 8.9e4))], { ...place, frame })).toEqual([
      'Toward the north',
    ]);
    expect(whereOf([ridge('a', at(4.5e4, 4.5e4))], { frame })).toEqual(['Near the middle']);
  });

  it('two of a kind in one place are told apart by which way each lies', () => {
    const place = { landmarks: [BRIDGE] };
    const two = [ridge('a', at(100, 40)), ridge('b', at(100, -40))];
    expect(whereOf(two, place)).toEqual([
      'By Shaker Bridge, the north one',
      'By Shaker Bridge, the south one',
    ]);
    // Another kind there needs no telling apart.
    expect(
      whereOf([ridge('a', at(100, 40)), ridge('b', at(100, -40), { type: 'thin_ice' })], place),
    ).toEqual(['By Shaker Bridge', 'By Shaker Bridge']);
    // Where nothing is known of the place, that alone; alone, nothing.
    expect(whereOf(two)).toEqual(['The north one', 'The south one']);
    expect(whereOf([ridge('a', at(0, 0))])).toEqual([undefined]);
    expect(whereOf([ridge('a', at(0, 0), { coord: undefined })], place)).toEqual([undefined]);
  });

  it('says how it was drawn and how big, but never how wide a way across is', () => {
    const [told] = tellHazardsApart([
      ridge('a', at(0, 0), { geometryKind: 'line', extentMeters: 366 }),
    ]).values();
    expect(told).toEqual({
      label: 'Pressure ridge',
      drawn: 'A line about 1,200 ft long',
      called: 'Pressure ridge',
    });
    const [crossing] = tellHazardsApart([
      ridge('a', at(0, 0), {
        type: 'ridge_crossing',
        geometryKind: 'point_radius',
        extentMeters: 30,
      }),
    ]).values();
    expect(crossing?.drawn).toBe('A spot');
    expect(drawnWords('polygon', 100, 'metric')).toBe('An area about 100 m across');
    expect(drawnWords('polygon', undefined)).toBe('An area');
  });

  it('says a stretch of shore by how much of it and how far out, never how far it is across', () => {
    const shore = { alongMeters: 268, outMeters: 25 };
    const told = (units: 'us' | 'metric', type: 'thin_ice' | 'ridge_crossing' = 'thin_ice') =>
      tellHazardsApart(
        [{ id: 'a', type, geometryKind: 'polygon', extentMeters: 276, shore }],
        {},
        units,
      ).get('a')?.drawn;
    expect(told('us')).toBe('A stretch of shore about 880 ft long, reaching about 80 ft out');
    expect(told('metric')).toBe('A stretch of shore about 270 m long, reaching about 25 m out');
    expect(told('us', 'ridge_crossing')).toBe('An area');
    // The same off the drawing itself, where that's what a list has.
    const box = (south: number, north: number) => ({
      type: 'Polygon' as const,
      coordinates: [
        [at(0, south), at(268, south), at(268, north), at(0, north), at(0, south)].map((p) => [
          p.lng,
          p.lat,
        ]),
      ],
    });
    const shape = { geometryKind: 'polygon' as const, geometry: box(-25, 25) };
    const drawn = (clippedFootprint?: ReturnType<typeof box>) =>
      tellHazardsApart([{ id: 'a', type: 'thin_ice', shape, clippedFootprint }]).get('a')?.drawn;
    expect(drawn(box(0, 25))).toMatch(
      /^A stretch of shore about 8[78]\d ft long, reaching about 80 ft out$/,
    );
    // All of it out on the lake: a lead that shape, and no word of a shore to somebody looking for it.
    expect(drawn()).toMatch(/^An area about \d+ ft across$/);
    // Whatever else was stored there is no outline to go by.
    expect(
      tellHazardsApart([
        { id: 'a', type: 'thin_ice', shape, clippedFootprint: { type: 'Point' } },
      ]).get('a')?.drawn,
    ).toMatch(/^An area about/);
  });

  it('no two of a kind are ever called the same (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            east: fc.integer({ min: -900, max: 900 }),
            north: fc.integer({ min: -900, max: 900 }),
            type: fc.constantFrom('pressure_ridge' as const, 'open_water' as const),
            subAreaName: fc.constantFrom(undefined, 'The Narrows'),
          }),
          { maxLength: 9 },
        ),
        fc.boolean(),
        (rows, named) => {
          const hazards = rows.map(({ east, north, ...rest }, i) => ({
            id: `${i}`,
            coord: at(east, north),
            ...rest,
          }));
          const told = [
            ...tellHazardsApart(hazards, named ? { landmarks: [BRIDGE] } : {}).values(),
          ].map((t) => t.called);
          expect(new Set(told).size).toBe(rows.length);
        },
      ),
    );
  });
});

describe('whichOfAlike', () => {
  it('counts them down from the north where the way each lies isn’t its own', () => {
    const row = [3, 1, -1, -3].map((n) => ({ coord: at(0, n * 100) }));
    expect(row.map((one) => whichOfAlike(one, row))).toEqual([
      '1 of 4',
      '2 of 4',
      '3 of 4',
      '4 of 4',
    ]);
  });
  it('calls the one among them the middle one, however far off the line it is', () => {
    const row = [{ coord: at(0, 1100) }, { coord: at(8, 0) }, { coord: at(0, -1100) }];
    expect(row.map((one) => whichOfAlike(one, row))).toEqual([
      'the north one',
      'the middle one',
      'the south one',
    ]);
  });
  it('knows its ways', () => {
    expect(wayFrom(at(0, 0), at(100, 100))).toBe('northeast');
    expect(wayFrom(at(0, 0), at(-100, 0))).toBe('west');
  });
});
