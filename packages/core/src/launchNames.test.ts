import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LaunchLandmark } from './access';
import { destinationPoint, haversineMeters, type LatLng } from './geometry';
import { wayFrom } from './hazardApart';
import {
  LAUNCH_BY_M,
  type LaunchToName,
  launchesHereWords,
  launchesNotOfferedWords,
  launchesOnMapWords,
  launchesToList,
  launchesToOffer,
  launchNames,
  launchOffTheList,
  launchPlaces,
  lotSaidAs,
  midSentence,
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

  it('never puts one way on another: a side of the lake, or “far”', () => {
    const doe = place('Doe Point', at(180, 3_000));
    const south = [5_000, 5_400, 5_800].map((m, i) => launch(`${i}`, at(180, m)));
    expect(said(south, lake([doe]))).toEqual([
      'First launch south of Doe Point',
      'Second launch south of Doe Point',
      'Third launch south of Doe Point',
    ]);
    const line = [0, 1_500, 2_400].map((m, i) => launch(`${i}`, at(0, m, SOUTH), bay));
    expect(said(line, lake([place('Doe Point', at(0, 3_500, SOUTH))]))).toEqual([
      'Meredith Bay launch, south',
      // In the middle of them, and so no way from there.
      'Second launch south of Doe Point',
      'Meredith Bay launch, north',
    ]);
  });

  it('counts every launch that way, the ones with names of their own too', () => {
    const doe = place('Doe Point', at(180, 3_000));
    const shore = [
      launch('a', at(180, 4_000), { name: 'Town Docks' }),
      launch('b', at(180, 5_000)),
      launch('c', at(180, 6_000)),
    ];
    expect(said(shore, lake([doe]))).toEqual([
      'Town Docks',
      'First launch south of Town Docks',
      'Second launch south of Town Docks',
    ]);
  });

  it('counts from ashore before an island, and from an island before a long row', () => {
    const shore = Array.from({ length: 5 }, (_, i) => launch(`${i}`, at(180, 5_000 + i * 400)));
    const doe = place('Doe Point', at(180, 4_500));
    const goat = place('Goat Island', at(180, 6_500), 'island');
    expect(said(shore, lake([doe, goat]))).toEqual([
      'South side launch, by Doe Point',
      'Second launch south of Doe Point',
      'Third launch south of Doe Point',
      'First launch north of Goat Island',
      'First launch south of Goat Island',
    ]);
  });

  it('never counts from a name two places far apart have', () => {
    const two = [place('Boat Ramp', at(180, 3_000)), place('Boat Ramp', at(0, 3_000))];
    const south = [5_000, 5_400].map((m, i) => launch(`${i}`, at(180, m)));
    expect(said(south, lake(two))).toEqual([
      'First launch from the north',
      'First launch from the south',
    ]);
    // The launch and the landmark at it are one.
    const ramp = [...south, launch('r', at(180, 3_000), { name: 'Boat Ramp' })];
    expect(said(ramp, lake(two.slice(0, 1)))[0]).toBe('First launch south of Boat Ramp');
  });

  it('counts from the launch and not the landmark it’s named for, from where it would be the first', () => {
    const landing = at(180, 5_000);
    const pins = [
      launch('l', landing, { name: 'Downing’s Landing' }),
      launch('a', at(180, 1_000, landing)),
      launch('b', at(180, 1_500, landing)),
    ];
    expect(said(pins, lake([place('Downings Landing', at(0, 200, landing))]))).toEqual([
      'Downing’s Landing',
      'First launch south of Downing’s Landing',
      'Second launch south of Downing’s Landing',
    ]);
  });

  it('tells two apart whose names differ only in their capitals', () => {
    const pins = [
      launch('a', SOUTH, { name: 'Boat Launch' }),
      launch('b', NORTH, { name: 'Boat launch' }),
      launch('c', at(90, 2_000), { name: 'Alton Bay Launch' }),
      launch('d', at(90, 4_000), { bay: 'Alton Bay' }),
    ];
    const names = said(pins).map((name) => name?.toLowerCase());
    expect(names.slice(0, 2)).toEqual(['boat launch, south', 'boat launch, north']);
    expect(new Set(names).size).toBe(4);
  });

  it('counts from the nearer end of the row on a lake with no named place', () => {
    const shore = [5_000, 5_400, 5_800].map((m, i) => launch(`${i}`, at(180, m)));
    expect(said(shore)).toEqual([
      'First launch from the north',
      'Second launch from the north',
      'First launch from the south',
    ]);
    const wide = [0, 600, 1_200].map((m, i) => launch(`${i}`, at(90, m, SOUTH)));
    expect(said(wide)[0]).toBe('First launch from the west');
  });

  it('keeps a name of its own in front, where two were given the same one', () => {
    const docks = [0, 400, 800].map((m, i) =>
      launch(`${i}`, at(180, m, SOUTH), { name: 'Town Dock' }),
    );
    const names = said(docks, lake([place('Doe Point', at(180, 3_000))]));
    expect(new Set(names).size).toBe(3);
    for (const name of names) expect(name).toMatch(/^Town Dock, /);
    expect(names.join()).toMatch(/Town Dock, \w+ launch south of Doe Point/);
  });

  it('says an ordinal in words as far as anyone counts, and no two alike past that', () => {
    const shore = Array.from({ length: 30 }, (_, i) => launch(`${i}`, at(180, 2_000 + i * 200)));
    const names = said(shore, lake([place('Doe Point', at(0, 9_000))]));
    expect(names[11]).toBe('Twelfth launch south of Doe Point');
    expect(names.slice(20, 24)).toEqual(
      ['21st', '22nd', '23rd', '24th'].map((n) => `${n} launch south of Doe Point`),
    );
    expect(names[12]).toBe('13th launch south of Doe Point');
  });

  it('tells a town’s whole shore of launches apart', () => {
    const shore = [at(180, 9_000), at(0, 3_000), at(45, 3_000), at(315, 3_000)];
    const names = said(shore.map((coord, i) => launch(`${i}`, coord, { town: 'Tuftonboro' })));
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

  it('a spot is told from the launch that has its name, and is never called one of them', () => {
    const spots: PinToName[] = [{ id: 's', coord: at(180, 3_000) }];
    const held = [{ name: 'South side launch', coord: at(180, 2_000) }];
    expect(spotNames(spots, held, lake()).get('s')).toBe('South side spot');
    // Doe Point is the launch's, and so isn't what the spot is by.
    const byTheLaunch = lake([place('Doe Point', at(180, 2_400))]);
    expect(spotNames(spots, held, byTheLaunch).get('s')).toBe('First spot south of Doe Point');
    const two = [...spots, { id: 't', coord: at(180, 3_600) }];
    expect([...spotNames(two, held, byTheLaunch).values()]).toEqual([
      'First spot south of Doe Point',
      'Second spot south of Doe Point',
    ]);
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

  it('lots in one bay are told apart as launches are, and no two share a name', () => {
    const lots = [0, 300, 600, 900, 1_200].map((m, i) => ({
      id: `${i}`,
      coord: at(180, m, SOUTH),
      bay: 'Center Harbor',
    }));
    const names = [...parkingNames(lots, lake([place('Doe Point', at(180, 4_000))])).values()];
    expect(new Set(names).size).toBe(5);
    expect(names).toContain('Second lot south of Doe Point');
  });

  it('a name in a sentence has “the” where it’s a description, and its capital where it’s a name', () => {
    expect(
      [
        'Parking lot',
        'South side launch',
        'Northeast side parking, by Doe Point',
        'Second launch west of Doe Point',
        'First lot from the north',
        '21st lot south of Doe Point',
      ].map(midSentence),
    ).toEqual([
      'the parking lot',
      'the south side launch',
      'the northeast side parking, by Doe Point',
      'the second launch west of Doe Point',
      'the first lot from the north',
      'the 21st lot south of Doe Point',
    ]);
    for (const name of [
      'Alton Bay parking',
      'Town Docks',
      'South Cove launch',
      'Bristol launch north of town',
      'Parking lot B2',
    ])
      expect(midSentence(name)).toBe(name === 'Parking lot B2' ? 'the parking lot B2' : name);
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

describe('launchOffTheList', () => {
  const marks = [{ id: 'a' }, { id: 'far' }, { id: undefined }];

  it('is the map’s mark for the launch a report has and the answer hasn’t', () => {
    expect(launchOffTheList(marks, [{ id: 'a' }], 'far')).toBe(marks[1]);
  });

  it('is nothing for one that’s listed, one nobody may see, or none', () => {
    for (const id of ['a', 'hidden', undefined])
      expect(launchOffTheList(marks, [{ id: 'a' }], id)).toBeUndefined();
    expect(launchOffTheList(undefined, [], 'far')).toBeUndefined();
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
        name: fc.constantFrom(
          ...[undefined, undefined, undefined, undefined, 'Town Docks', 'Boat Club'],
          // One in other capitals, two named for a landmark, and one as a bay's own would be.
          ...['town docks', 'Point A', 'point b', 'Alton Bay Launch'],
        ),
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

  const AWAY =
    /^(?:.+, )?(?:\w+) (?:launch|lot|spot) (?:(?:north|south|east|west)+ of .+|from the \w+)$/i;

  it('names each, never by so many of so many, one way on another, or two things after the comma', () => {
    fc.assert(
      fc.property(launches, landmarks, (pins, points) => {
        const names = launchNames(pins, lake(points));
        expect(names.size).toBe(pins.length);
        for (const name of names.values()) {
          expect(name).not.toMatch(/\d of \d|\bfar\b| side launch, (?!by )/);
          if (/ of | from /.test(name)) expect(name).toMatch(AWAY);
          expect(name.split(', ').length).toBeLessThanOrEqual(2);
        }
      }),
    );
  });

  it('calls two one name only where they’re one place', () => {
    fc.assert(
      fc.property(launches, landmarks, (pins, points) => {
        const [names, places] = [launchNames(pins, lake(points)), launchPlaces(pins)];
        const named = new Map<string, string>();
        for (const a of pins) {
          const stands = pins.find((p) => p.id === places.get(a.id)) as LaunchToName;
          expect(haversineMeters(a.coord, stands.coord)).toBeLessThanOrEqual(
            DEFAULT_PUTIN_MERGE_METERS,
          );
          const name = (names.get(a.id) as string).toLowerCase();
          expect(named.get(name) ?? stands.id).toBe(stands.id);
          named.set(name, stands.id);
        }
      }),
    );
  });

  it('gives no spot a launch’s name or another’s, and no two lots one', () => {
    fc.assert(
      fc.property(launches, launches, landmarks, (pins, spots, points) => {
        const places = lake(points);
        const held = [...launchNames(pins, places)].map(([id, name]) => ({
          name,
          coord: pins.find((p) => p.id === id)?.coord as LatLng,
        }));
        const bare = spots.map(({ id, coord, bay, town }) => ({ id, coord, bay, town }));
        const ofSpots = [...spotNames(bare, held, places).values()];
        expect(ofSpots).toHaveLength(spots.length);
        const taken = new Set(held.map(({ name }) => name.toLowerCase()));
        expect(ofSpots.filter((name) => taken.has(name.toLowerCase()))).toEqual([]);
        expect(new Set(ofSpots.map((name) => name.toLowerCase())).size).toBe(spots.length);
        const lots = [...parkingNames(spots, places).values()].map((name) => name.toLowerCase());
        expect(new Set(lots).size).toBe(spots.length);
      }),
    );
  });

  it('counts right: so many that way from there, and no others nearer', () => {
    fc.assert(
      fc.property(launches, landmarks, (pins, points) => {
        const [names, places] = [launchNames(pins, lake(points)), launchPlaces(pins)];
        const stand = pins.filter((p) => places.get(p.id) === p.id);
        for (const pin of stand) {
          const [, n, way, from] =
            /(\w+) launch (\w+) of (Point [A-H])$/i.exec(names.get(pin.id) as string) ?? [];
          const point = points.find(({ name }) => name === from)?.point;
          if (n === undefined || point === undefined) continue;
          const off = haversineMeters(point, pin.coord);
          const nearer = stand.filter(
            ({ coord }) =>
              haversineMeters(point, coord) > 0 &&
              haversineMeters(point, coord) < off &&
              wayFrom(point, coord) === way,
          );
          const said = 'first second third fourth fifth sixth seventh eighth ninth tenth'.split(
            ' ',
          );
          // Two just as far off are in order of their ids.
          const as = stand.filter((p) => haversineMeters(point, p.coord) === off).length;
          const at = said.indexOf(n.toLowerCase());
          if (at < 0) continue;
          expect(at).toBeGreaterThanOrEqual(nearer.length);
          expect(at).toBeLessThan(nearer.length + as);
        }
      }),
    );
  });
});

describe('what’s said where there’s more than one, or more than are listed', () => {
  it('says how many a place stands for, and that one with its own card is one of them', () => {
    expect(launchesHereWords({})).toBeUndefined();
    expect(launchesHereWords({ launchesHere: 3 })).toBe('3 launches here');
    expect(launchesHereWords({ launchesHere: 3, sameAs: 'a' })).toBe('One of 3 launches here');
  });

  it('says how many aren’t listed and where they are, and nothing where they all are', () => {
    for (const none of [0, undefined]) {
      expect(launchesOnMapWords(none)).toBeUndefined();
      expect(launchesNotOfferedWords(none)).toBeUndefined();
    }
    expect(launchesOnMapWords(1)).toBe('1 more launch is on the map.');
    expect(launchesOnMapWords(75)).toBe('75 more launches are on the map.');
    expect(launchesNotOfferedWords(1)).toMatch(/^1 more launch isn’t in this list/);
    expect(launchesNotOfferedWords(75)).toMatch(/^75 more launches aren’t in this list/);
    // The phone's own list is the nearest few, and its map has the rest.
    expect(launchesNotOfferedWords(75, 'lit')).toBe(
      '75 more launches aren’t lit here. If you got on at one, choose “Somewhere else”, then tap its spot.',
    );
  });
});
