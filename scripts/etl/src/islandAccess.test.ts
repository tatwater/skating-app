import { destinationPoint, type LatLng, pointInPolygon } from '@skating/core';
import fc from 'fast-check';
import type { Feature, Geometry, Polygon, Position } from 'geojson';
import { describe, expect, it } from 'vitest';
import type { AccessFeature } from './accessTransform';
import {
  CUT_OFF_BY_NAME,
  islandLakesOf,
  joinedIslands,
  judgeIslandLaunches,
  type LinkWay,
  lakesToRead,
  landingsOnIslands,
  linkWayOf,
  refuseCutOff,
} from './islandAccess';

/** The middle of a lake 2 km across. Everything below is meters east and north of it. */
const MIDDLE = { lat: 44, lng: -73 };
const at = (east: number, north: number): LatLng =>
  destinationPoint(destinationPoint(MIDDLE, 90, east), 0, north);
const pos = (east: number, north: number): Position => {
  const { lat, lng } = at(east, north);
  return [lng, lat];
};
/** A square ring `half` meters each way from a point. */
const square = (east: number, north: number, half: number): Position[] => [
  pos(east - half, north - half),
  pos(east + half, north - half),
  pos(east + half, north + half),
  pos(east - half, north + half),
  pos(east - half, north - half),
];
const feature = (geometry: Geometry | null, properties: Record<string, unknown> = {}) =>
  ({ type: 'Feature', properties, geometry }) as Feature<Geometry, Record<string, unknown>>;

const water = (...holes: Position[][]) => {
  const geometry = {
    type: 'MultiPolygon' as const,
    coordinates: [[square(0, 0, 1_000), ...holes]],
  };
  return islandLakesOf(feature(geometry, { natural: 'water' }));
};
const way = (coordinates: Position[], properties: Record<string, unknown> = { highway: 'track' }) =>
  linkWayOf(feature({ type: 'LineString', coordinates }, properties)) as LinkWay;
const launch = (point: LatLng, over: Partial<AccessFeature> = {}): AccessFeature => ({
  kind: 'put_in',
  externalId: 'way/launch',
  point,
  isSlipway: false,
  ...over,
});

/** An island 200 m across in the middle, 900 m from any shore, and a launch on its east side. */
const ISLAND = square(0, 0, 100);
const ON_IT = launch(at(95, 0));
const everywhere = () => true;

/** What the rule says of the launches, which are all this run has. */
function judge(
  launches: AccessFeature[],
  lakes: ReturnType<typeof water>,
  ways: LinkWay[] = [],
  covered: (p: LatLng) => boolean = everywhere,
) {
  const verdict = judgeIslandLaunches(launches, landingsOnIslands(launches, lakes), ways, covered);
  return { cutOff: [...verdict.cutOff], unsure: verdict.unsure };
}
const GONE = { cutOff: ['way/launch'], unsure: [] };
const STAYS = { cutOff: [], unsure: [] };

describe('reading the map', () => {
  it('sees an island as a hole in a lake, and in nothing else', () => {
    const holed: Polygon = { type: 'Polygon', coordinates: [square(0, 0, 1_000), ISLAND] };
    expect(islandLakesOf(feature(holed, { natural: 'water' }))[0]?.islands).toHaveLength(1);
    expect(islandLakesOf(feature(holed, { landuse: 'reservoir' }))).toHaveLength(1);
    expect(islandLakesOf(feature(holed, { natural: 'wetland' }))).toEqual([]);
    expect(islandLakesOf(feature(null, { natural: 'water' }))).toEqual([]);
    expect(
      islandLakesOf(feature({ type: 'Point', coordinates: [0, 0] }, { natural: 'water' })),
    ).toEqual([]);
    expect(water()).toEqual([]);
    expect(
      islandLakesOf(feature({ type: 'Polygon', coordinates: [] }, { natural: 'water' })),
    ).toEqual([]);
  });

  it('doesn’t call a piling an island, so a dock beside one stays', () => {
    const piling = square(0, 0, 2);
    expect(water(piling)).toEqual([]);
    expect(water(piling, square(400, 0, 20))[0]?.islands).toHaveLength(1);
  });

  it.each([
    [{ highway: 'motorway' }, 'way'],
    [{ highway: 'footway' }, 'way'],
    [{ highway: 'construction' }, 'way'],
    [{ highway: 'service', access: 'private' }, 'way'],
    [{ man_made: 'pier' }, 'way'],
    [{ route: 'ferry' }, 'ferry'],
    [{ highway: 'proposed' }, undefined],
    [{ highway: 'abandoned' }, undefined],
    [{ route: 'hiking' }, undefined],
  ])('reads %o as %s', (tags, kind) => {
    const line: Geometry = { type: 'LineString', coordinates: [pos(0, 0), pos(5, 0)] };
    expect(linkWayOf(feature(line, tags))?.kind).toBe(kind);
  });

  it('reads no way in a shape that isn’t a line', () => {
    expect(
      linkWayOf(feature({ type: 'Point', coordinates: [0, 0] }, { highway: 'stop' })),
    ).toBeNull();
    expect(
      linkWayOf(feature({ type: 'LineString', coordinates: [pos(0, 0)] }, { highway: 'path' })),
    ).toBeNull();
  });

  it('asks for a lake once, and not for one on another’s island', () => {
    const lakes = water(square(0, 0, 300));
    const pond = islandLakesOf(
      feature(
        { type: 'Polygon', coordinates: [square(0, 0, 200), square(0, 0, 60)] },
        { natural: 'water' },
      ),
    );
    const landings = landingsOnIslands(
      [launch(at(295, 0)), launch(at(-295, 0)), launch(at(55, 0))],
      [...lakes, ...pond],
    );
    expect(landings.some((l) => l.lake === pond[0])).toBe(true);
    expect(lakesToRead(landings)?.coordinates).toEqual([[square(0, 0, 1_000)]]);
    expect(lakesToRead([])).toBeNull();
  });
});

describe('a launch on an island in a lake', () => {
  it('goes when nothing leads there', () => {
    expect(judge([ON_IT], water(ISLAND))).toEqual(GONE);
  });

  it('goes with every other launch there', () => {
    const west = launch(at(-95, 0), { externalId: 'way/west' });
    expect(judge([ON_IT, west], water(ISLAND)).cutOff).toEqual(['way/launch', 'way/west']);
  });

  it('goes when it is a dock off the island, drawn or as a dot', () => {
    expect(judge([launch(at(120, 0))], water(ISLAND))).toEqual(GONE);
    const dock = [[pos(95, -2), pos(160, -2), pos(160, 2), pos(95, 2), pos(95, -2)]];
    expect(judge([launch(at(150, 0), { shape: dock })], water(ISLAND))).toEqual(GONE);
  });

  it('goes when the island’s own roads and paths stay on it', () => {
    const ways = [way([pos(-90, 0), pos(90, 0)]), way([pos(90, 0), pos(95, 50), pos(-50, 90)])];
    expect(judge([ON_IT], water(ISLAND), ways)).toEqual(GONE);
  });

  it('goes when a footpath runs out along its dock and stops over the water', () => {
    const ways = [way([pos(50, 0), pos(140, 0)], { highway: 'footway' })];
    expect(judge([ON_IT], water(ISLAND), ways)).toEqual(GONE);
  });

  it.each([
    ['a road', { highway: 'residential' }],
    ['a footbridge', { highway: 'footway', bridge: 'yes' }],
    ['a private road', { highway: 'service', access: 'private' }],
    ['a bridge being rebuilt', { highway: 'construction' }],
  ])('stays for %s', (_, tags) => {
    expect(judge([ON_IT], water(ISLAND), [way([pos(50, 0), pos(1_050, 0)], tags)])).toEqual(STAYS);
  });

  it('stays for a causeway drawn in pieces that meet on the water', () => {
    const pieces = [
      way([pos(50, 0), pos(400, 0)]),
      way([pos(700, 0), pos(400, 0)]),
      way([pos(700, 0), pos(1_050, 0)]),
    ];
    expect(judge([ON_IT], water(ISLAND), pieces)).toEqual(STAYS);
    // The middle one missing, it goes nowhere.
    expect(judge([ON_IT], water(ISLAND), [pieces[0], pieces[2]] as LinkWay[])).toEqual(GONE);
  });

  it('stays for a bridge to another island that has one to shore, and goes if that has none', () => {
    const lake = water(ISLAND, square(500, 0, 100));
    const across = way([pos(50, 0), pos(450, 0)]);
    const ashore = way([pos(550, 0), pos(1_050, 0)]);
    expect(judge([ON_IT], lake, [across, ashore])).toEqual(STAYS);
    expect(judge([ON_IT], lake, [across])).toEqual(GONE);
    expect(judge([ON_IT], lake, [ashore])).toEqual(GONE);
  });

  it('isn’t joined by a road on the mainland, or in another lake', () => {
    const far = [way([pos(1_100, 0), pos(1_200, 0)]), way([pos(9_000, 0), pos(9_500, 0)])];
    expect(judge([ON_IT], water(ISLAND), far)).toEqual(GONE);
  });

  it('goes though a ferry crosses the lake to it: that stops when the lake is frozen', () => {
    const ferry = way([pos(90, 0), pos(1_010, 0)], { route: 'ferry' });
    expect(judge([ON_IT], water(ISLAND), [ferry])).toEqual(GONE);
  });

  it('stays for that ferry when it is on the island’s own pond, and goes with no ferry', () => {
    const big = water(square(0, 0, 400));
    const onPond = launch(at(0, 0));
    const ferry = way([pos(390, 0), pos(1_010, 0)], { route: 'ferry' });
    const offshore = way([pos(440, 0), pos(1_010, 0)], { route: 'ferry' });
    const elsewhere = way([pos(-900, 900), pos(900, 900)], { route: 'ferry' });
    expect(judge([onPond], big, [ferry])).toEqual(STAYS);
    expect(judge([onPond], big, [offshore])).toEqual(STAYS);
    expect(judge([onPond], big, [elsewhere])).toEqual(GONE);
    expect(judge([onPond], big)).toEqual(GONE);
  });
});

describe('a ferry to an island with a pond of its own', () => {
  const big = water(square(0, 0, 400));
  const onPond = launch(at(0, 0));
  const ferry = (...coords: Position[]) => way(coords, { route: 'ferry' });

  it('is no way there when it only goes by, however close', () => {
    const passes = ferry(pos(-900, 440), pos(0, 420), pos(900, 440));
    expect(judge([onPond], big, [passes])).toEqual(GONE);
  });

  it('is one where the line stops partway along: at a pier’s point, or on the island', () => {
    const line = ferry(pos(-900, 440), pos(0, 420), pos(900, 440));
    const pier = way([pos(0, 390), pos(0, 420)], { man_made: 'pier' });
    expect(judge([onPond], big, [line, pier])).toEqual(STAYS);
    expect(judge([onPond], big, [ferry(pos(-900, 440), pos(0, 395), pos(900, 440))])).toEqual(
      STAYS,
    );
  });

  it('is no way there where another line forks off it out on the water, and is at a shared dock', () => {
    const fork = pos(0, 450);
    const main = ferry(pos(-900, 600), fork, pos(900, 600));
    const branch = ferry(fork, pos(0, 950));
    expect(judge([onPond], big, [main, branch])).toEqual(GONE);
    expect(judge([onPond], big, [ferry(pos(-900, 600), fork), branch])).toEqual(STAYS);
  });
});

describe('what is left alone', () => {
  it('a launch on the mainland, and one within reach of it beside an island', () => {
    expect(judge([launch(at(1_010, 0))], water(ISLAND))).toEqual(STAYS);
    expect(judge([launch(at(600, 0))], water(ISLAND))).toEqual(STAYS);
    // An island 20 m off: the dock between them may be off either.
    expect(judge([launch(at(985, 0))], water(square(940, 0, 40)))).toEqual(STAYS);
  });

  it('an island close to shore, or to one a bridge leads to, said to be unsure', () => {
    const unsure = {
      cutOff: [],
      unsure: [{ externalId: 'way/launch', why: 'close to shore' }],
    };
    expect(judge([launch(at(860, 0))], water(square(900, 0, 55)))).toEqual(unsure);
    expect(judge([launch(at(860, 0))], water(square(900, 0, 40)))).toEqual(GONE);
    const lake = water(ISLAND, square(240, 0, 100));
    const ashore = way([pos(300, 0), pos(1_050, 0)]);
    expect(judge([launch(at(-95, 0))], lake, [ashore])).toEqual(unsure);
    expect(judge([launch(at(-95, 0))], lake)).toEqual(GONE);
  });

  it('a place whose roads we don’t hold', () => {
    expect(judge([ON_IT], water(ISLAND), [], () => false)).toEqual({
      cutOff: [],
      unsure: [{ externalId: 'way/launch', why: 'outside our states' }],
    });
  });

  it('a lot, and a launch its own tags already refuse', () => {
    expect(landingsOnIslands([launch(ON_IT.point, { kind: 'parking' })], water(ISLAND))).toEqual(
      [],
    );
    expect(landingsOnIslands([launch(ON_IT.point, { refused: 'closed' })], water(ISLAND))).toEqual(
      [],
    );
  });
});

describe('refusing them', () => {
  it('takes a named one whatever the rule says, where this run has it', () => {
    const lake = water(square(900, 0, 55));
    const unsure = launch(at(860, 0));
    const named = { ...unsure, externalId: 'way/250816265' };
    expect(judge([named], lake)).toEqual({ cutOff: ['way/250816265'], unsure: [] });
    // Named, and this run has none of them (one state's), or its tags refuse it already: not counted.
    expect(CUT_OFF_BY_NAME.size).toBe(4);
    expect(judge([unsure], lake).cutOff).toEqual([]);
    expect(judge([{ ...named, refused: 'closed' }], lake).cutOff).toEqual([]);
  });

  it('marks a launch, drops its outline, and touches nothing else', () => {
    const lot = launch(ON_IT.point, { kind: 'parking' });
    const shut = launch(ON_IT.point, { refused: 'closed' });
    const other = launch(ON_IT.point, { externalId: 'way/other' });
    const gone = launch(ON_IT.point, { shape: [ISLAND], name: 'North Beach', drawn: true });
    const out = refuseCutOff([lot, shut, other, gone], new Set(['way/launch']));
    expect(out.slice(0, 3)).toEqual([lot, shut, other]);
    expect(out[3]).toEqual({
      ...launch(ON_IT.point),
      name: 'North Beach',
      drawn: true,
      refused: 'island',
    });
    expect(out[3]).not.toHaveProperty('shape');
  });
});

describe('however the ways are drawn', () => {
  const islands = [0, 1, 2, 3].map((i) => square(-750 + i * 500, 0, 80));
  const lake = water(...islands)[0] as ReturnType<typeof water>[number];

  it('an island is joined exactly when a run of bridges leads from it to the shore', () => {
    const link = fc.record({
      open: fc.boolean(),
      pieces: fc.integer({ min: 1, max: 4 }),
      back: fc.boolean(),
    });
    fc.assert(
      fc.property(
        fc.array(link, { minLength: 5, maxLength: 5 }),
        fc.infiniteStream(fc.nat()),
        (links, order) => {
          // Link i runs from stop i to stop i + 1: shore, the four islands in a row, shore.
          const stops = [-1_050, -750, -250, 250, 750, 1_050];
          const ways = links.flatMap(({ open, pieces, back }, i) => {
            if (!open) return [];
            const [from, to] = [stops[i] as number, stops[i + 1] as number];
            const cut = (k: number) => pos(from + ((to - from) * k) / pieces, 0);
            return Array.from({ length: pieces }, (_, k) =>
              way(back ? [cut(k + 1), cut(k)] : [cut(k), cut(k + 1)]),
            );
          });
          const shuffled = ways
            .map((w) => ({ w, by: order.next().value as number }))
            .sort((a, b) => a.by - b.by)
            .map(({ w }) => w);
          const open = links.map((l) => l.open);
          const expected = [0, 1, 2, 3].filter(
            (i) => open.slice(0, i + 1).every(Boolean) || open.slice(i + 1).every(Boolean),
          );
          expect([...joinedIslands(lake, shuffled)]).toEqual(expected);
        },
      ),
    );
  });

  it('a launch with a way from its island to the shore is never refused', () => {
    const spot = fc.record({
      east: fc.integer({ min: -1_100, max: 1_100 }),
      north: fc.integer({ min: -1_100, max: 1_100 }),
    });
    fc.assert(
      fc.property(spot, fc.array(spot, { maxLength: 6 }), ({ east, north }, via) => {
        const by = launch(at(east, north));
        const road = way([pos(0, 0), ...via.map((v) => pos(v.east, v.north)), pos(1_050, 0)]);
        expect(judge([by], water(ISLAND), [road])).toEqual(STAYS);
        if (!pointInPolygon(by.point, { type: 'Polygon', coordinates: [square(0, 0, 131)] })) {
          expect(judge([by], water(ISLAND))).toEqual(STAYS);
        }
      }),
    );
  });
});
