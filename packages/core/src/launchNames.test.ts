import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LaunchLandmark } from './access';
import { destinationPoint, haversineMeters, type LatLng } from './geometry';
import {
  LAUNCH_BY_M,
  type LaunchToName,
  launchesToList,
  launchesToOffer,
  launchNames,
  launchPlaces,
  lotSaidAs,
  type PinToName,
  type PlacesToNameBy,
  parkingNames,
  spotNames,
} from './launchNames';
import { DEFAULT_PUTIN_MERGE_METERS } from './putIn';

const MIDDLE = { lat: 43.6, lng: -71.3 };
/** So many meters from the middle of the lake, that way. */
const at = (bearing: number, meters: number, from: LatLng = MIDDLE) =>
  destinationPoint(from, bearing, meters);
const launch = (id: string, coord: LatLng, over: Partial<LaunchToName> = {}): LaunchToName => ({
  id,
  coord,
  ...over,
});
const place = (
  name: string,
  point: LatLng,
  kind: LaunchLandmark['kind'] = 'point',
): LaunchLandmark => ({ name, point, kind });
const lake = (landmarks: LaunchLandmark[] = [], over: Partial<PlacesToNameBy> = {}) => ({
  landmarks,
  interiorPoint: MIDDLE,
  ...over,
});
const said = (launches: LaunchToName[], places: PlacesToNameBy = lake()) => {
  const names = launchNames(launches, places);
  return launches.map(({ id }) => names.get(id));
};

const SOUTH = at(180, 5_000);
const NORTH = at(0, 5_000);

describe('what a launch is called by itself (D756)', () => {
  const beach = place('Cummings Beach', at(90, 40, SOUTH), 'beach');

  it('goes by its own name, then its bay, then the place it stands at, then its town, then its side', () => {
    const all = { name: 'Town Docks', bay: 'Alton Bay', town: 'Alton' };
    const one = (over: Partial<LaunchToName>, landmarks = [beach]) =>
      said([launch('a', SOUTH, over)], lake(landmarks))[0];
    expect(one(all)).toBe('Town Docks');
    expect(one({ ...all, name: '  ' })).toBe('Alton Bay launch');
    expect(one({ town: 'Alton' })).toBe('Cummings Beach launch');
    expect(one({ town: 'Alton' }, [])).toBe('Alton launch');
    expect(one({}, [])).toBe('South side launch');
  });

  it('never says launch twice, and says nothing with nothing to go by', () => {
    const landing = place('Downing’s Landing', SOUTH);
    expect(said([launch('a', SOUTH)], lake([landing]))).toEqual(['Downing’s Landing']);
    expect(said([launch('a', SOUTH)], lake([], { interiorPoint: undefined }))).toEqual([undefined]);
  });

  it('is never named for an island it’s across the water from', () => {
    expect(said([launch('a', SOUTH)], lake([place('Goat Island', SOUTH, 'island')]))).toEqual([
      'South side launch',
    ]);
  });
});

describe('several that would be called the same (D756)', () => {
  const bay = { bay: 'Meredith Bay' };
  const [west, east] = [at(270, 400, NORTH), at(90, 400, NORTH)];

  it('says the lot one is walked to from, where that has a name', () => {
    expect(
      said([launch('a', west, { ...bay, lot: 'Fishing Access' }), launch('b', east, bay)]),
    ).toEqual(['Meredith Bay launch, by Fishing Access', 'Meredith Bay launch, east']);
  });

  it('never says a lot that’s only named for being one, or one they share', () => {
    for (const lot of ['Public Parking', 'Boat launch parking lot', 'parking'])
      expect(said([launch('a', west, { ...bay, lot }), launch('b', east, bay)])[0]).toBe(
        'Meredith Bay launch, west',
      );
    const shared = { ...bay, lot: 'Fishing Access' };
    expect(said([launch('a', west, shared), launch('b', east, shared)])).toEqual([
      'Meredith Bay launch, west',
      'Meredith Bay launch, east',
    ]);
  });

  it('says the nearest place none of the others is nearer to, within half a mile', () => {
    const church = place('Church Landing', at(270, 300, west));
    const doe = place('Doe Point', at(90, 500, east));
    const pair = [launch('a', west, bay), launch('b', east, bay)];
    expect(said(pair, lake([church, doe]))).toEqual([
      'Meredith Bay launch, by Church Landing',
      'Meredith Bay launch, by Doe Point',
    ]);
    const far = place('Church Landing', at(270, LAUNCH_BY_M + 50, west));
    expect(said(pair, lake([far]))).toEqual([
      'Meredith Bay launch, west',
      'Meredith Bay launch, east',
    ]);
  });

  it('can be by another launch that has a name, never by an island or a town the whole lake is in', () => {
    const near = at(270, 300, west);
    const places = lake(
      [place('Goat Island', near, 'island'), place('Meredith', near, 'settlement')],
      { towns: ['Meredith', 'Laconia'] },
    );
    const pair = [launch('a', west, bay), launch('b', east, bay)];
    expect(said(pair, places)[0]).toBe('Meredith Bay launch, west');
    expect(said([...pair, launch('c', near, { name: 'Town Docks' })], places)[0]).toBe(
      'Meredith Bay launch, by Town Docks',
    );
  });

  it('tells two one way from the middle as near and far, and leaves a crowd of docks one bare name', () => {
    const line = [0, 1_500, 2_400].map((m, i) => launch(`${i}`, at(0, m, SOUTH), bay));
    expect(said(line)).toEqual([
      'Meredith Bay launch, south',
      'Meredith Bay launch, north',
      'Meredith Bay launch, far north',
    ]);
    const shore = [0, 2_000, 2_200, 2_400, 2_600].map((m, i) =>
      launch(`${i}`, at(0, m, SOUTH), bay),
    );
    expect(said(shore).slice(1)).toEqual(Array(4).fill('Meredith Bay launch'));
  });

  it('says the side of the lake where a town says nothing more of them', () => {
    const town = { town: 'Tuftonboro' };
    // Three one way from the middle of them, and each on its own side of the lake.
    const shore = [at(180, 9_000), at(0, 3_000), at(45, 3_000), at(315, 3_000)];
    const names = said(shore.map((coord, i) => launch(`${i}`, coord, town)));
    expect(new Set(names).size).toBe(4);
  });
});

describe('which launches are one place (D756)', () => {
  const places = (launches: LaunchToName[]) => Object.fromEntries(launchPlaces(launches));

  it('is one of a row of docks: the one with a name, else a lot, else the first', () => {
    const [a, b, c] = [launch('a', SOUTH), launch('b', at(90, 20, SOUTH)), launch('c', NORTH)];
    expect(places([a, b, c])).toEqual({ a: 'a', b: 'a', c: 'c' });
    expect(places([a, { ...b, hasLot: true }])).toEqual({ a: 'b', b: 'b' });
    expect(
      places([
        { ...a, hasLot: true },
        { ...b, name: 'Town Docks' },
      ]),
    ).toEqual({
      a: 'b',
      b: 'b',
    });
    expect(places([a, launch('far', at(90, DEFAULT_PUTIN_MERGE_METERS + 10, SOUTH))])).toEqual({
      a: 'a',
      far: 'far',
    });
  });

  it('is the same one whatever order they’re read in, and the map data’s over one only a report told of', () => {
    const [a, b] = [launch('a', SOUTH, { derived: true }), launch('b', at(90, 20, SOUTH))];
    for (const pair of [
      [a, b],
      [b, a],
    ])
      expect(places(pair)).toEqual({ a: 'b', b: 'b' });
    expect(places([b, launch('a', SOUTH)])).toEqual({ a: 'a', b: 'a' });
  });

  it('keeps two with names of their own, and lets what staff set stand for what was imported', () => {
    const near = at(90, 20, SOUTH);
    const named = launch('a', SOUTH, { name: 'Town Docks' });
    expect(places([named, launch('b', near, { name: 'Boat Club' })])).toEqual({ a: 'a', b: 'b' });
    expect(places([named, launch('b', near, { name: 'Town docks' })])).toEqual({ a: 'a', b: 'a' });
    const official = launch('o', near, { official: true });
    expect(places([named, official])).toEqual({ a: 'o', o: 'o' });
    expect(said([named, official])).toEqual(['Town Docks', 'Town Docks']);
    expect(places([official, launch('p', SOUTH, { official: true })])).toEqual({ o: 'o', p: 'p' });
  });
});

describe('the spots from skaters’ reports, and the lots', () => {
  it('a spot never takes a launch’s name', () => {
    const spots: PinToName[] = [{ id: 's', coord: at(180, 4_000) }];
    expect(spotNames(spots, [], lake()).get('s')).toBe('South side launch');
    const beside = spotNames(
      spots,
      [{ name: 'South side launch', coord: at(180, 2_000) }],
      lake([place('Doe Point', at(180, 3_500))]),
    );
    expect(beside.get('s')).toBe('South side launch, by Doe Point');
  });

  it('a spot is told from the launch that has its name by where that one is', () => {
    const spots: PinToName[] = [{ id: 's', coord: at(180, 3_000) }];
    const held = [{ name: 'South side launch', coord: at(180, 2_000) }];
    expect(spotNames(spots, held, lake()).get('s')).toBe('South side launch, south');
    // Doe Point is the launch's, and so says nothing of the spot.
    const byTheLaunch = lake([place('Doe Point', at(180, 2_400))]);
    expect(spotNames(spots, held, byTheLaunch).get('s')).toBe('South side launch, south');
  });

  it('a town’s launches that go by the side of the lake take no name another has', () => {
    // Three in Alburgh in a line, which nothing tells apart, and one in no town we have, first or last.
    const alburgh = [0, 1, 2].map((i) =>
      launch(`a${i}`, at(0, 4_000 + i * 400), { town: 'Alburgh' }),
    );
    const other = launch('z', at(0, 9_000));
    for (const pins of [
      [...alburgh, other],
      [other, ...alburgh],
    ]) {
      const names = launchNames(pins, lake());
      expect(names.get('z')).toBe('North side launch');
      for (const { id } of alburgh) expect(names.get(id)).not.toBe('North side launch');
    }
  });

  it('the one lot with no name is the parking lot, and two are told apart as launches are', () => {
    const lots = [
      { id: 'a', coord: SOUTH },
      { id: 'b', coord: NORTH, name: 'Fishing Access' },
    ];
    expect([...parkingNames(lots, lake()).values()]).toEqual(['Parking lot', 'Fishing Access']);
    // One named for being one has the name, and the other goes by where it is.
    const both = [lots[0] as PinToName, { id: 'b', coord: NORTH, name: 'Parking Lot' }];
    expect([...parkingNames(both, lake()).values()]).toEqual(['South side parking', 'Parking Lot']);
    const beach = place('Cummings Beach', NORTH, 'beach');
    const unnamed = [
      { id: 'a', coord: SOUTH },
      { id: 'b', coord: NORTH },
      { id: 'c', coord: at(90, 5_000), bay: 'Alton Bay' },
    ];
    expect([...parkingNames(unnamed, lake([beach])).values()]).toEqual([
      'South side parking',
      'Cummings Beach parking',
      'Alton Bay parking',
    ]);
    expect(
      parkingNames(unnamed.slice(0, 2), { landmarks: [], interiorPoint: undefined }).get('b'),
    ).toBe('Parking lot, north');
  });

  it('a sentence says “the lot” for one called no more than that', () => {
    expect(['Parking lot', undefined, 'Alton Bay parking, north'].map(lotSaidAs)).toEqual([
      undefined,
      undefined,
      'Alton Bay parking, north',
    ]);
  });
});

describe('the lists', () => {
  const rows = [
    { id: 'a' },
    { id: 'dock', sameAs: 'a' },
    { id: 'photo', sameAs: 'a', ownThings: true as const },
    { id: 'b' },
  ];
  const ids = (of: { id: string }[]) => of.map((p) => p.id);

  it('the lake’s page lists one of each place, and a dock only for what’s its own', () => {
    expect(ids(launchesToList(rows))).toEqual(['a', 'photo', 'b']);
  });

  it('a report offers one of each place, and the dock it’s at in the other’s', () => {
    expect(ids(launchesToOffer(rows, undefined))).toEqual(['a', 'b']);
    expect(ids(launchesToOffer(rows, 'b'))).toEqual(['a', 'b']);
    expect(ids(launchesToOffer(rows, 'dock'))).toEqual(['dock', 'b']);
    expect(ids(launchesToOffer(rows.slice(1), 'dock'))).toEqual(['dock', 'b']);
  });
});

describe('every name on a lake (property)', () => {
  const coord = fc
    .record({ bearing: fc.integer({ min: 0, max: 359 }), off: fc.integer({ min: 0, max: 3_000 }) })
    .map(({ bearing, off }) => at(bearing, off));
  const some = fc.constantFrom(undefined, 'Alton Bay', 'Smith Cove');
  const launches = fc
    .array(
      fc.record({
        coord,
        name: fc.constantFrom(undefined, undefined, undefined, 'Town Docks', 'Boat Club'),
        bay: some,
        town: fc.constantFrom(undefined, 'Alton', 'Gilford'),
        lot: fc.constantFrom(undefined, 'Fishing Access', 'Public Parking'),
        official: fc.boolean(),
      }),
      { maxLength: 30 },
    )
    .map((rows) => rows.map((row, i) => ({ id: `l${i}`, hasLot: row.lot !== undefined, ...row })));
  const landmarks = fc
    .array(coord, { maxLength: 8 })
    .map((points) => points.map((point, i) => place(`Point ${'ABCDEFGH'[i]}`, point)));

  it('names each, never by a count, and with one thing after the comma at most', () => {
    fc.assert(
      fc.property(launches, landmarks, (pins, points) => {
        const names = launchNames(pins, lake(points));
        expect(names.size).toBe(pins.length);
        for (const name of names.values()) {
          expect(name).not.toMatch(/\d| of /);
          expect(name.split(', ').length).toBeLessThanOrEqual(2);
        }
      }),
    );
  });

  it('calls two one name only where they’re one place, or nothing tells them apart', () => {
    fc.assert(
      fc.property(launches, landmarks, (pins, points) => {
        const [names, places] = [launchNames(pins, lake(points)), launchPlaces(pins)];
        for (const a of pins) {
          const stands = pins.find((p) => p.id === places.get(a.id)) as LaunchToName;
          expect(names.get(a.id)).toBe(names.get(stands.id));
          expect(haversineMeters(a.coord, stands.coord)).toBeLessThanOrEqual(
            DEFAULT_PUTIN_MERGE_METERS,
          );
          // A name with something after the comma is that one's alone.
          for (const b of pins)
            if (names.get(a.id)?.includes(', ') && names.get(a.id) === names.get(b.id))
              expect(places.get(b.id)).toBe(places.get(a.id));
        }
      }),
    );
  });
});
