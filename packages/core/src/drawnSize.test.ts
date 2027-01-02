import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { drawnExtent, drawnShore, pathMeters, widestMeters } from './drawnSize';
import { haversineMeters, type LatLng } from './geometry';
import { HAZARD_BUFFER_STEPS_M } from './hazardDraft';
import { heldByLake } from './pinPlacement';
import { deriveShoreBand } from './shoreBand';

const at = (east: number, north: number): LatLng => ({
  lat: 43.6 + north / 111_320,
  lng: -72.1 + east / (111_320 * Math.cos((43.6 * Math.PI) / 180)),
});
const points = fc.array(
  fc
    .tuple(fc.integer({ min: -2000, max: 2000 }), fc.integer({ min: -2000, max: 2000 }))
    .map(([e, n]) => at(e, n)),
  { maxLength: 40 },
);

describe('how big a drawing is', () => {
  it('a line is as long as the way along it, not from end to end', () => {
    expect(pathMeters([at(0, 0), at(300, 0), at(300, 400)])).toBeCloseTo(700, -1);
    expect(pathMeters([at(0, 0)])).toBe(0);
    expect(pathMeters([])).toBe(0);
  });

  it('an area is as wide as its two furthest corners are apart', () => {
    expect(widestMeters([at(0, 0), at(300, 0), at(300, 400), at(0, 400)])).toBeCloseTo(500, -1);
    expect(widestMeters([])).toBe(0);
    fc.assert(
      fc.property(points, (ps) => {
        const all = ps.flatMap((a) => ps.map((b) => haversineMeters(a, b)));
        const furthest = Math.max(0, ...all);
        // Never said smaller than it is, but for the flat map's rounding.
        expect(widestMeters(ps)).toBeGreaterThanOrEqual(furthest * 0.999);
        expect(widestMeters(ps)).toBeLessThanOrEqual(furthest + 1e-6);
      }),
    );
  });

  it('is never longer from end to end than along itself', () => {
    fc.assert(
      fc.property(points, (ps) => {
        const [first, last] = [ps[0], ps.at(-1)];
        if (first === undefined || last === undefined) return;
        expect(pathMeters(ps)).toBeGreaterThanOrEqual(haversineMeters(first, last) - 1e-6);
      }),
    );
  });

  it('of what was stored: across a spot or an area, along a line', () => {
    const position = (p: LatLng) => [p.lng, p.lat];
    const square = [at(0, 0), at(300, 0), at(300, 400), at(0, 400), at(0, 0)].map(position);
    expect(
      drawnExtent({
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72, 43] },
        radiusMeters: 6,
      }),
    ).toBe(12);
    expect(
      drawnExtent({
        geometryKind: 'line',
        geometry: { type: 'LineString', coordinates: [at(0, 0), at(300, 0)].map(position) },
      }),
    ).toBeCloseTo(300, -1);
    expect(
      drawnExtent({
        geometryKind: 'polygon',
        geometry: { type: 'Polygon', coordinates: [square] },
      }),
    ).toBeCloseTo(500, -1);
    expect(
      drawnExtent({
        geometryKind: 'polygon',
        geometry: { type: 'MultiPolygon', coordinates: [[square]] },
      }),
    ).toBeCloseTo(500, -1);
    expect(
      drawnExtent({
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72, 43] },
      }),
    ).toBeUndefined();
  });
});

describe('an area drawn as a stretch of shore', () => {
  const area = (corners: readonly LatLng[]) => ({
    geometryKind: 'polygon' as const,
    geometry: {
      type: 'Polygon' as const,
      coordinates: [[...corners, corners[0] as LatLng].map((p) => [p.lng, p.lat])],
    },
  });
  /** What the lake keeps of it, as the server stores a hazard. */
  const shoreOf = (corners: readonly LatLng[], lake: ReturnType<typeof area>['geometry']) =>
    drawnShore(area(corners), heldByLake(area(corners), lake)?.clippedFootprint ?? undefined);
  /** A lake with bays and points, `radius` meters out. */
  const lakeOf = (radius: number, rough: number, seed: number, corners: number) =>
    area(
      Array.from({ length: corners }, (_, i) => {
        const a = (2 * Math.PI * i) / corners;
        const r = radius * (1 + rough * (Math.sin(3 * a + seed) + Math.sin(11 * a + 2 * seed) / 2));
        return at(r * Math.cos(a), r * Math.sin(a));
      }),
    ).geometry;

  it('says how much shore, and how far out', () => {
    const lake = area([at(0, 0), at(2000, 0), at(2000, 1500), at(0, 1500)]).geometry;
    const drawn = deriveShoreBand(lake, at(500, 0), at(768, 0), { halfWidthMeters: 25 });
    if (!drawn.ok) throw new Error('a straight shore makes a band');
    const shore = shoreOf(drawn.band.vertices, lake);
    expect(shore?.outMeters).toBe(25);
    expect(shore?.alongMeters).toBeCloseTo(268, 0);
  });

  it('never says another depth than it was drawn with, nor far off the shore it follows (property)', {
    timeout: 60_000,
  }, () => {
    let known = 0;
    let asked = 0;
    fc.assert(
      fc.property(
        fc.record({
          radius: fc.integer({ min: 400, max: 4000 }),
          rough: fc.double({ min: 0, max: 0.1, noNaN: true }),
          seed: fc.double({ min: 0, max: 6, noNaN: true }),
          corners: fc.integer({ min: 20, max: 400 }),
          from: fc.nat(1000),
          on: fc.integer({ min: 1, max: 8 }),
          halfWidthMeters: fc.constantFrom(...HAZARD_BUFFER_STEPS_M),
        }),
        ({ radius, rough, seed, corners, from, on, halfWidthMeters }) => {
          const lake = lakeOf(radius, rough, seed, corners);
          const [a, b] = [from, from + on].map((i) => {
            const [lng = 0, lat = 0] = lake.coordinates[0]?.[i % corners] ?? [];
            return { lng, lat };
          }) as [LatLng, LatLng];
          const drawn = deriveShoreBand(lake, a, b, { halfWidthMeters });
          fc.pre(drawn.ok && drawn.band.arcLengthMeters > halfWidthMeters);
          if (!drawn.ok) return;
          asked++;
          const shore = shoreOf(drawn.band.vertices, lake);
          // One neither end of which could be cut square is an area, as it was.
          if (shore === undefined) return;
          known++;
          expect(shore.outMeters).toBe(halfWidthMeters);
          const share = shore.alongMeters / drawn.band.arcLengthMeters;
          expect(share).toBeGreaterThan(0.6);
          expect(share).toBeLessThan(1.6);
        },
      ),
      { numRuns: 300 },
    );
    expect(known / asked).toBeGreaterThan(0.6);
  });

  /** A straight shore with a square-cornered cove in it, or a point when `deep` is less than nothing. */
  const coveLake = (wide: number, deep: number) =>
    area([
      at(-1000, 0),
      at(0, 0),
      at(0, -deep),
      at(wide, -deep),
      at(wide, 0),
      at(1000, 0),
      at(1000, 900),
      at(-1000, 900),
    ]).geometry;

  const coveBand = (lake: ReturnType<typeof coveLake>, from: number, to: number, half: number) => {
    const drawn = deriveShoreBand(lake, at(from, 0), at(to, 0), { halfWidthMeters: half });
    if (!drawn.ok) throw new Error('this shore makes a band');
    return shoreOf(drawn.band.vertices, lake);
  };

  it('never takes a side along the shore for an end, when it’s as long as another band is wide', () => {
    // CI's, seed 160603492: both ends were left round, and a side 119 m long said it reached 60 m.
    const pond = lakeOf(457, 0, 0, 24);
    const [a, b] = [22, 0].map((i) => {
      const [lng = 0, lat = 0] = pond.coordinates[0]?.[i] ?? [];
      return { lng, lat };
    }) as [LatLng, LatLng];
    const round = deriveShoreBand(pond, a, b, { halfWidthMeters: 40 });
    if (!round.ok) throw new Error('a round pond makes a band');
    expect(shoreOf(round.band.vertices, pond)).toBeUndefined();
    // Round a small point, 60 m deep: it was said to reach 40.
    expect(coveBand(coveLake(80, -40), -10, 90, 60)).toBeUndefined();
  });

  it('never takes two ends in a line for one end of a deeper band', () => {
    // A point and a cove no wider than the band, marked from one corner to the other: 25 m deep, and said to
    // reach 40; 40 deep, and said to reach 60. Only where the lake is tells them from a band that does.
    expect(coveBand(coveLake(30, -60), 0, 30, 25)).toBeUndefined();
    expect(coveBand(coveLake(30, 30), 0, 30, 25)).toBeUndefined();
    expect(coveBand(coveLake(40, -80), 0, 40, 40)).toBeUndefined();
  });

  it('still says it of one whose outline on the lake goes on past its ends', () => {
    const lake = area([at(0, 0), at(2000, 0), at(2000, 1500), at(0, 1500)]).geometry;
    const drawn = area([at(500, -25), at(768, -25), at(768, 25), at(500, 25)]);
    const said = { alongMeters: expect.closeTo(268, -1), outMeters: 25 };
    // Somebody else's, along the same shore and past its end, folded into it.
    const both = area([at(500, 0), at(800, 0), at(800, 25), at(500, 25)]).geometry;
    expect(drawnShore(drawn, both)).toEqual(said);
    // One from when they were grown by 10 m all round.
    const grown = heldByLake({ ...drawn, bufferMeters: 10 }, lake)?.clippedFootprint;
    if (!grown) throw new Error('some of it is on land');
    expect(drawnShore(drawn, grown)).toEqual(said);
  });

  it('never says another depth round a square cove or point (property)', {
    timeout: 60_000,
  }, () => {
    let known = 0;
    let asked = 0;
    const tens = (min: number, max: number) => fc.integer({ min, max }).map((n) => n * 10);
    fc.assert(
      fc.property(
        fc.record({
          wide: tens(3, 16),
          deep: fc.oneof(tens(3, 16), tens(-16, -3)),
          before: tens(0, 15),
          after: tens(0, 15),
          halfWidthMeters: fc.constantFrom(...HAZARD_BUFFER_STEPS_M),
        }),
        ({ wide, deep, before, after, halfWidthMeters }) => {
          const lake = coveLake(wide, deep);
          const drawn = deriveShoreBand(lake, at(-before, 0), at(wide + after, 0), {
            halfWidthMeters,
          });
          fc.pre(drawn.ok);
          if (!drawn.ok) return;
          asked++;
          const shore = shoreOf(drawn.band.vertices, lake);
          if (shore === undefined) return;
          known++;
          expect(shore.outMeters).toBe(halfWidthMeters);
        },
      ),
      { numRuns: 300 },
    );
    expect(known / asked).toBeGreaterThan(0.6);
  });

  it('is no word for an area out on the lake, however like a band it’s drawn', () => {
    const lake = area([at(0, 0), at(2000, 0), at(2000, 1500), at(0, 1500)]).geometry;
    // 50 m by 300 m: as wide as a band 25 m deep is, and square at both ends.
    const by = (y: number) =>
      shoreOf([at(500, y), at(800, y), at(800, y + 50), at(500, y + 50)], lake);
    expect(by(-25)).toEqual({
      alongMeters: expect.closeTo(300, -1),
      outMeters: 25,
    });
    expect(by(700)).toBeUndefined();
    // Its edge up on land, and most of it out on the ice.
    expect(by(-5)).toBeUndefined();
    // Mostly up on land.
    expect(by(-45)).toBeUndefined();
  });

  it('is no word for an area drawn by hand along the shore, or for anything else', () => {
    const lake = area([at(-1000, 0), at(2000, 0), at(2000, 1500), at(-1000, 1500)]).geometry;
    // As wide as a band can be, and nowhere near as long: a plain square of ice.
    const by = (w: number, h: number) =>
      shoreOf([at(0, -h / 2), at(w, -h / 2), at(w, h / 2), at(0, h / 2)], lake);
    expect(by(300, 90)).toBeUndefined();
    expect(by(300, 200)).toBeUndefined();
    // One side as long as a band is wide, and the rest of it wider.
    expect(shoreOf([at(0, -80), at(300, -80), at(340, -30), at(0, 100)], lake)).toBeUndefined();
    const nothing = { type: 'Polygon' as const, coordinates: [[]] };
    expect(drawnShore({ geometryKind: 'polygon', geometry: nothing }, nothing)).toBeUndefined();
    expect(
      drawnShore(
        { geometryKind: 'point_radius', geometry: { type: 'Point', coordinates: [0, 0] } },
        lake,
      ),
    ).toBeUndefined();
  });

  it('is no word for one drawn as several people’s together, which is more than it was', () => {
    const lake = area([at(0, 0), at(2000, 0), at(2000, 1500), at(0, 1500)]).geometry;
    const band = [at(500, -25), at(800, -25), at(800, 25), at(500, 25)];
    const both = area([at(500, 0), at(800, 0), at(800, 200), at(500, 200)]).geometry;
    const [kept] = [heldByLake(area(band), lake)?.clippedFootprint];
    if (!kept) throw new Error('some of it is on land');
    expect(drawnShore(area(band), kept)).toBeDefined();
    expect(drawnShore(area(band), both)).toBeUndefined();
    // In two pieces, and with a hole in it, it's still the ground that's counted.
    const half = kept.type === 'Polygon' ? kept.coordinates : (kept.coordinates[0] ?? []);
    expect(drawnShore(area(band), { type: 'MultiPolygon', coordinates: [half] })).toBeDefined();
    const island = area([at(500, 0), at(800, 0), at(800, 21), at(500, 21)]).geometry.coordinates[0];
    expect(
      drawnShore(area(band), { type: 'Polygon', coordinates: [...half, island ?? []] }),
    ).toBeUndefined();
  });
});
