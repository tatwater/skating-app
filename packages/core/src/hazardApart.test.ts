import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { haversineMeters, type LatLng } from './geometry';
import {
  drawnWords,
  FROM_LANDMARK_MAX_M,
  type HazardToTell,
  hazardPlace,
  type NamedPlace,
  placeWords,
  tellHazardsApart,
  wayFrom,
  whichOfAlike,
} from './hazardApart';
import { type HazardShape, lineShape, pointRadiusShape } from './hazardGeometry';
import { HAZARD_LANDMARK_RADIUS_M } from './landmarks';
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

describe('hazardPlace', () => {
  const place = (coord: LatLng, shape?: HazardShape, landmarks = [BRIDGE]) =>
    placeWords(hazardPlace({ coord, shape }, landmarks));

  it('is by a place only as far as somebody standing there would say so', () => {
    expect(place(at(0, 140))).toBe('By Shaker Bridge');
    // The one a tester met: “By Glen Falls Brook”, 1,640 ft away.
    expect(place(at(0, 499))).toBe('About 1,650 ft north of Shaker Bridge');
    expect(placeWords(hazardPlace({ coord: at(0, 499) }, [BRIDGE]), 'metric')).toBe(
      'About 500 m north of Shaker Bridge',
    );
    expect(place(at(0, FROM_LANDMARK_MAX_M + 100))).toBeUndefined();
  });

  it('keeps the bay’s name, and never says one name twice', () => {
    const inBay = (subAreaName: string, north: number) =>
      placeWords(hazardPlace({ subAreaName, coord: at(0, north) }, [BRIDGE]));
    expect(inBay('The Narrows', 100)).toBe('In the Narrows, by Shaker Bridge');
    expect(inBay('The Narrows', 300)).toBe('In the Narrows, about 985 ft north of Shaker Bridge');
    // Else the distance would read as how far off the bay is.
    expect(inBay('Mascoma North', 300)).toBe(
      'In Mascoma North, about 985 ft north of Shaker Bridge',
    );
    expect(inBay('Theo’s Cove', 100)).toBe('In Theo’s Cove, by Shaker Bridge');
    expect(inBay('Shaker bridge', 300)).toBe('Shaker bridge');
    expect(inBay('The Narrows', 9_000)).toBe('The Narrows');
  });

  it('measures from the nearest edge of what was drawn, and says which way that edge lies', () => {
    // A crack that starts at the bridge, and has its middle a mile off.
    expect(place(at(1_600, 0), lineShape([at(50, 0), at(3_150, 0)], 10))).toBe('By Shaker Bridge');
    // One that runs past it 400 m to the north: along its length, not at a corner.
    expect(place(at(900, 400), lineShape([at(-200, 400), at(2_000, 400)], 10))).toBe(
      'About 1,300 ft north of Shaker Bridge',
    );
    // As wide as the map draws it: 180 m to its middle line, 120 m to its edge.
    const broad = (width: number) => lineShape([at(-500, 180), at(500, 180)], width);
    expect(place(at(0, 180), broad(60))).toBe('By Shaker Bridge');
    expect(place(at(0, 180), broad(5))).toBe('About 575 ft north of Shaker Bridge');
    const wide = pointRadiusShape(at(0, 300), 200);
    expect(place(at(0, 300), wide)).toBe('By Shaker Bridge');
    expect(place(at(0, 300))).toBe('About 985 ft north of Shaker Bridge');
  });

  it('counts a place’s own size, but never for more than “by” itself reaches', () => {
    const island = (radius: number) => [{ ...BRIDGE, areaSqM: Math.PI * radius ** 2 }];
    expect(place(at(0, 240), undefined, island(100))).toBe('By Shaker Bridge');
    // Off its shore, not its middle.
    expect(place(at(0, 400), undefined, island(100))).toBe('About 985 ft north of Shaker Bridge');
    expect(place(at(0, 1_000), undefined, island(160))).toBe(
      'About 0.5 miles north of Shaker Bridge',
    );
  });

  it('measures a big place from its middle, and says so', () => {
    const island = [{ ...BRIDGE, name: 'Long Island', areaSqM: Math.PI * 600 ** 2 }];
    // 50 m off its north shore, which “about 1,650 ft north of Long Island” would have sent somebody far past.
    expect(place(at(0, 650), undefined, island)).toBe(
      'About 2,150 ft north of the middle of Long Island',
    );
    expect(placeWords(hazardPlace({ subAreaName: 'The Broads', coord: at(0, 650) }, island))).toBe(
      'In the Broads, about 2,150 ft north of the middle of Long Island',
    );
    // Far enough off, its size hardly matters.
    expect(place(at(0, 3_000), undefined, island)).toBe('About 1.8 miles north of Long Island');
  });

  it('never says a distance more than about a quarter out, however big the place', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5_000 }),
        fc.integer({ min: 1, max: 7_000 }),
        (radius, offShore) => {
          const island = [{ ...BRIDGE, areaSqM: Math.PI * radius ** 2 }];
          const { placeLine, fromLandmark } = hazardPlace(
            { coord: at(0, radius + offShore) },
            island,
          );
          const said = fromLandmark?.meters;
          const from = fromLandmark?.fromMiddle ? radius + offShore : offShore;
          // “By” is never said of one that’s farther from its shore than that.
          if (placeLine !== undefined) expect(offShore).toBeLessThan(HAZARD_LANDMARK_RADIUS_M + 10);
          if (said !== undefined) expect(Math.abs(said - from)).toBeLessThan(said * 0.25 + 30);
        },
      ),
    );
  });

  it.each(['bay', 'narrows'])(
    'is by a %s over more of the lake, since its label is out in its middle',
    (kind) => {
      const bay = [{ ...BRIDGE, name: 'Fox Bay', kind }];
      expect(place(at(0, 400), undefined, bay)).toBe('By Fox Bay');
      expect(place(at(0, 900), undefined, bay)).toBe(
        'About 0.6 miles north of the middle of Fox Bay',
      );
      expect(place(at(0, 2_400), undefined, bay)).toBe('About 1.5 miles north of Fox Bay');
      // Something nearer with an edge of its own still comes first.
      const both = [...bay, { ...BRIDGE, point: at(0, 300) }];
      expect(place(at(0, 400), undefined, both)).toBe('By Shaker Bridge');
    },
  );

  it('picks the nearest edge to edge, the same one whatever order they come in', () => {
    const spot = fc.record({
      east: fc.integer({ min: -2_000, max: 2_000 }),
      north: fc.integer({ min: -2_000, max: 2_000 }),
      // None so big that its distance is left out.
      areaSqM: fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: undefined }),
    });
    const corners = fc.array(spot, { minLength: 2, maxLength: 6 });
    fc.assert(
      fc.property(fc.array(spot, { minLength: 1, maxLength: 12 }), corners, (spots, line) => {
        const landmarks = spots.map((s, i) => ({
          ...s,
          name: `L${i}`,
          point: at(s.east, s.north),
        }));
        const points = line.map((s) => at(s.east, s.north));
        const coord = points[0] as LatLng;
        const shape = lineShape(points, 10);
        const said = hazardPlace({ coord, shape }, landmarks);
        const reversed = hazardPlace({ coord, shape }, [...landmarks].reverse());
        // Two places on one spot are the only ones their order settles.
        if (
          new Set(spots.map((s) => haversineMeters(coord, at(s.east, s.north)))).size ===
          spots.length
        )
          expect(reversed).toEqual(said);
        // Each by itself is never nearer than the one that was picked.
        const alone = landmarks.map((l) => hazardPlace({ coord, shape }, [l]).fromLandmark?.meters);
        if (said.fromLandmark === undefined) expect(alone).toContain(undefined);
        else
          for (const m of alone)
            expect(Number(m ?? 0)).toBeGreaterThanOrEqual(said.fromLandmark.meters);
        expect(said.fromLandmark?.meters ?? Number.POSITIVE_INFINITY).toBeGreaterThan(
          HAZARD_LANDMARK_RADIUS_M,
        );
      }),
    );
  });

  describe('a river', () => {
    const river = (name: string, point: LatLng, ...mouths: LatLng[]): NamedPlace => ({
      name,
      kind: 'waterway',
      point,
      ...(mouths.length > 0 ? { mouths } : {}),
    });
    const said = (coord: LatLng, landmarks: readonly NamedPlace[]) =>
      placeWords(hazardPlace({ coord }, landmarks));
    // The lake a tester met: the creek comes in at one end, where its label is, and goes out 1.3 km away.
    const creek = river('Fish Creek', at(0, 0), at(1_150, -660));

    it('that runs through the lake is what a hazard is by at either end, and never a way from one', () => {
      expect(said(at(1_130, -650), [creek])).toBe('By Fish Creek');
      expect(said(at(20, 30), [creek])).toBe('By Fish Creek');
      expect(said(at(600, -300), [creek])).toBeUndefined();
      // The next place that is at one spot, though it's farther.
      const beach = { ...BRIDGE, name: 'Shakoma Beach', point: at(600, 700) };
      expect(said(at(600, -300), [creek, beach])).toBe('About 0.6 miles south of Shakoma Beach');
      const sides = sectorFrame({
        type: 'Polygon',
        coordinates: [
          [
            at(-200, -1_500),
            at(1_400, -1_500),
            at(1_400, 400),
            at(-200, 400),
            at(-200, -1_500),
          ].map((p) => [p.lng, p.lat]),
        ],
      });
      expect(whereOf([ridge('a', at(600, 300))], { landmarks: [creek], frame: sides })).toEqual([
        'Toward the north',
      ]);
    });

    it('whose two ends are two rows is the same river, however its name is spelled', () => {
      const ends = [river('St. Regis River', at(0, 0)), river('Saint Regis river', at(0, 2_400))];
      expect(said(at(0, 500), ends)).toBeUndefined();
      expect(said(at(0, 2_300), ends)).toBe('By Saint Regis river');
    });

    it('has two ends wherever its label stands, halfway between them too', () => {
      const between = river('Mill River', at(0, 0), at(-100, 0), at(100, 0));
      expect(said(at(0, 600), [between])).toBeUndefined();
      expect(said(at(200, 0), [between])).toBe('By Mill River');
    });

    it('with the one mouth is at it, as a bridge is', () => {
      const brook = river('Glen Falls Brook', at(0, 0));
      expect(said(at(0, 363), [brook, creek])).toBe('About 1,200 ft north of Glen Falls Brook');
      // Another river's ends are nothing to do with it, nor is a village of its name.
      const village = { name: 'Glen Falls Brook', kind: 'settlement', point: at(0, -900) };
      expect(said(at(0, 363), [brook, village])).toBe('About 1,200 ft north of Glen Falls Brook');
      // Two mouths of a delta, close enough to walk between.
      expect(said(at(0, 363), [brook, river('Glen Falls Brook', at(90, 0))])).toBe(
        'About 1,200 ft north of Glen Falls Brook',
      );
    });

    it('is never the place to go from unless it has one, and the nearest that may be said is', () => {
      const spot = fc.record({
        east: fc.integer({ min: -2_000, max: 2_000 }),
        north: fc.integer({ min: -2_000, max: 2_000 }),
      });
      const row = fc.record({
        spot,
        // Few names, so that two rows of one river come up, and places that only share its name.
        name: fc.constantFrom('Fish Creek', 'Mill River', 'Trout Brook'),
        kind: fc.constantFrom('waterway', 'waterway', 'bridge'),
        others: fc.array(spot, { maxLength: 2 }),
      });
      fc.assert(
        fc.property(fc.array(row, { minLength: 1, maxLength: 8 }), spot, (rows, pin) => {
          const coord = at(pin.east, pin.north);
          const landmarks = rows.map(({ spot: s, name, kind, others }) => {
            const point = at(s.east, s.north);
            return kind === 'waterway'
              ? river(name, point, ...others.map((o) => at(o.east, o.north)))
              : { name, kind, point };
          });
          const rivers = landmarks.filter((l) => l.kind === 'waterway');
          const mouths = (l: NamedPlace) => [l.point, ...(l.mouths ?? [])];
          const oneSpot = (l: NamedPlace) => {
            if (l.kind !== 'waterway') return true;
            const ends = rivers.filter((r) => r.name === l.name).flatMap(mouths);
            return ends.every((a) =>
              ends.every((b) => haversineMeters(a, b) <= HAZARD_LANDMARK_RADIUS_M),
            );
          };
          // Worked out the long way: how far each is that may be said at all.
          const allowed = landmarks.flatMap((l) =>
            oneSpot(l)
              ? [haversineMeters(l.point, coord)]
              : mouths(l)
                  .map((m) => haversineMeters(m, coord))
                  .filter((m) => m <= HAZARD_LANDMARK_RADIUS_M),
          );
          const nearest = Math.min(...allowed);
          const place = hazardPlace({ coord }, landmarks);
          if (nearest <= HAZARD_LANDMARK_RADIUS_M) {
            expect(place.fromLandmark).toBeUndefined();
            expect(place.placeLine).toMatch(/^By /);
            expect(
              landmarks.some(
                (l) =>
                  `By ${l.name}` === place.placeLine &&
                  mouths(l).some((m) => haversineMeters(m, coord) <= HAZARD_LANDMARK_RADIUS_M),
              ),
            ).toBe(true);
          } else {
            expect(place.placeLine).toBeUndefined();
            expect(place.fromLandmark?.meters ?? Number.POSITIVE_INFINITY).toBe(nearest);
            if (place.fromLandmark !== undefined)
              expect(landmarks.some((l) => l.name === place.fromLandmark?.name && oneSpot(l))).toBe(
                true,
              );
          }
        }),
      );
    });
  });
});

describe('tellHazardsApart', () => {
  it('says the bay and the landmark it’s by, as its own page does', () => {
    const place = { landmarks: [BRIDGE] };
    expect(whereOf([ridge('a', at(100, 0), { subAreaName: 'The Narrows' })], place)).toEqual([
      'In the Narrows, by Shaker Bridge',
    ]);
    expect(whereOf([ridge('a', at(100, 0))], place)).toEqual(['By Shaker Bridge']);
    // The server's own line stands.
    expect(whereOf([ridge('a', at(100, 0), { placeLine: 'By Shakoma Beach' })], place)).toEqual([
      'By Shakoma Beach',
    ]);
    const fromLandmark = { name: 'Shakoma Beach', meters: 300, way: 'east' as const };
    expect(whereOf([ridge('a', at(100, 0), { fromLandmark })], place)).toEqual([
      'About 985 ft east of Shakoma Beach',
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
    // Sixty miles of lake has no middle to be near.
    expect(whereOf([ridge('a', at(4.5e4, 4.5e4))], { frame })).toEqual([undefined]);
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
    // Somebody else's folded into it, 60 m deep: the map shows that, and it said 80 ft (D616).
    expect(drawn(box(0, 60))).toMatch(/^An area about [89]\d\d ft across$/);
    // All of it out on the lake: a lead that shape, and no word of a shore to somebody looking for it.
    expect(drawn()).toMatch(/^An area about \d+ ft across$/);
    // Whatever else was stored there is no outline to go by.
    expect(
      tellHazardsApart([
        { id: 'a', type: 'thin_ice', shape, clippedFootprint: { type: 'Point' } },
      ]).get('a')?.drawn,
    ).toMatch(/^An area about/);
  });

  describe('with no named place to go by, the part of the lake', () => {
    const lakeOf = (...points: [number, number][]) =>
      sectorFrame({
        type: 'Polygon',
        coordinates: [
          [...points, points[0] as [number, number]].map(([e, n]) => {
            const { lng, lat } = at(e, n);
            return [lng, lat];
          }),
        ],
      });
    const LONG = lakeOf([-500, -3_000], [500, -3_000], [500, 3_000], [-500, 3_000]);

    it('on a long thin lake is its ends, its sides and its middle', () => {
      const where = (east: number, north: number) =>
        whereOf([ridge('a', at(east, north))], { frame: LONG })[0];
      expect(where(0, 2_500)).toBe('Toward the north');
      expect(where(0, -2_500)).toBe('Toward the south');
      expect(where(480, 990)).toBe('Toward the northeast');
      expect(where(0, 200)).toBe('Near the middle');
    });

    it('is the bay instead, in one', () => {
      expect(
        whereOf([ridge('a', at(0, 2_500), { subAreaName: 'The Narrows' })], { frame: LONG }),
      ).toEqual(['The Narrows']);
    });

    it('isn’t said of one half as long as the lake, or the ice along its shore is “near the middle”', () => {
      const where = (over: Partial<HazardToTell>) =>
        whereOf([ridge('a', at(0, 0), over)], { frame: LONG })[0];
      expect(where({ extentMeters: 2_900 })).toBe('Near the middle');
      expect(where({ extentMeters: 3_100 })).toBeUndefined();
      expect(where({ shape: lineShape([at(0, -2_800), at(0, 2_800)], 10) })).toBeUndefined();
      // Nor a crossing's, whose size isn't said.
      expect(where({ type: 'ridge_crossing', extentMeters: 3_100 })).toBeUndefined();
    });

    it('isn’t said of a pin that’s nowhere near the lake it’s filed under', () => {
      expect(whereOf([ridge('a', at(90_000, 0))], { frame: LONG })).toEqual([undefined]);
      // One put down loosely by a pond 60 m across is on it.
      const pond = lakeOf([-30, -30], [30, -30], [30, 30], [-30, 30]);
      expect(whereOf([ridge('a', at(90, 0))], { frame: pond })).toEqual(['Toward the east']);
      expect(whereOf([ridge('a', at(400, 0))], { frame: pond })).toEqual([undefined]);
    });

    it('is worked out only for one that needs it', () => {
      const frame = vi.fn(() => LONG);
      whereOf([ridge('a', at(0, 100)), ridge('b', at(0, 900), { subAreaName: 'The Narrows' })], {
        landmarks: [BRIDGE],
        frame,
      });
      expect(frame).not.toHaveBeenCalled();
      expect(whereOf([ridge('a', at(0, 2_500))], { frame })).toEqual(['Toward the north']);
      expect(whereOf([ridge('a', at(0, 2_500))], { frame: () => null })).toEqual([undefined]);
    });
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
  it('calls the one between the other two the middle one where the row bends, and never by a way', () => {
    const row = [{ coord: at(200, 150) }, { coord: at(-5, -120) }, { coord: at(-220, -130) }];
    expect(row.map((one) => whichOfAlike(one, row))).toEqual([
      'the northeast one',
      'the middle one',
      'the southwest one',
    ]);
    // The corner of a square is between nobody.
    const corner = [{ coord: at(0, 200) }, { coord: at(0, 0) }, { coord: at(200, 0) }];
    expect(corner.map((one) => whichOfAlike(one, corner))).toEqual([
      'the northwest one',
      'the southwest one',
      'the southeast one',
    ]);
    // Nor is one of two on the very same spot.
    const twice = [{ coord: at(0, 0) }, { coord: at(0, 0) }, { coord: at(0, -200) }];
    expect(twice.map((one) => whichOfAlike(one, twice))).toEqual(['1 of 3', '2 of 3', '3 of 3']);
  });
  it.each([
    ['a few steps from one of them', [at(0, 200), at(0, 0), at(2, -3)]],
    ['a few steps from both', [at(0, 3), at(0, 0), at(1, -3)]],
    ['much nearer one of them', [at(0, 1000), at(0, 0), at(20, -90)]],
    ['much nearer one of them, each lying its own way', [at(0, 200), at(0, 0), at(-38, -22)]],
  ])('numbers them where the one between is %s', (_, coords) => {
    const row = coords.map((coord) => ({ coord }));
    expect(row.map((one) => whichOfAlike(one, row))).toEqual(['1 of 3', '2 of 3', '3 of 3']);
  });
  it('knows its ways', () => {
    expect(wayFrom(at(0, 0), at(100, 100))).toBe('northeast');
    expect(wayFrom(at(0, 0), at(-100, 0))).toBe('west');
  });
});
