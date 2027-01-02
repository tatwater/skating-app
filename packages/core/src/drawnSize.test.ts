import fc from 'fast-check';
import type { MultiPolygon, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';

import { drawnExtent, drawnShore, pathMeters, saidSize, widestMeters } from './drawnSize';
import {
  distanceToPolygonMeters,
  distanceToShorelineMeters,
  haversineMeters,
  type LatLng,
  pointInPolygon,
} from './geometry';
import { hazardSize } from './hazardApart';
import { HAZARD_BUFFER_STEPS_M } from './hazardDraft';
import { type HazardShape, hazardFootprint } from './hazardGeometry';
import { mergedOutline } from './hazardMerge';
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

describe('a hazard with others folded into it', () => {
  const ring = (...corners: [number, number][]) =>
    [...corners, corners[0] as [number, number]].map(([e, n]) => {
      const { lng, lat } = at(e, n);
      return [lng, lat];
    });
  const area = (...corners: [number, number][]): HazardShape => ({
    geometryKind: 'polygon',
    geometry: { type: 'Polygon', coordinates: [ring(...corners)] },
  });
  const spot = (east: number, north: number, radiusMeters: number): HazardShape => {
    const { lng, lat } = at(east, north);
    return {
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [lng, lat] },
      radiusMeters,
    };
  };
  const line = (bufferMeters: number, ...way: [number, number][]): HazardShape => ({
    geometryKind: 'line',
    geometry: { type: 'LineString', coordinates: ring(...way).slice(0, -1) },
    bufferMeters,
  });
  /** A lake north of a straight shore. */
  const lake = area([-3000, 0], [3000, 0], [3000, 3000], [-3000, 3000]).geometry as Polygon;
  /** A stretch of that shore, this far out. */
  const shore = (from: number, to: number, out: number, bufferMeters = 0): HazardShape => ({
    ...area([from, -out], [to, -out], [to, out], [from, out]),
    bufferMeters,
  });
  /** As it's stored: drawn alone when nothing's folded in, else all of them as one, on the lake. */
  const stored = (
    kept: HazardShape,
    ...folded: HazardShape[]
  ): Polygon | MultiPolygon | undefined => {
    if (folded.length === 0) return heldByLake(kept, lake)?.clippedFootprint ?? undefined;
    const outline = mergedOutline([kept, ...folded], lake);
    if (outline === null) throw new Error('these can be drawn as one');
    return outline;
  };
  const said = (kept: HazardShape, ...folded: HazardShape[]) =>
    saidSize(kept, stored(kept, ...folded));
  const cornersOf = (outline: Polygon | MultiPolygon): LatLng[] =>
    (outline.type === 'Polygon' ? outline.coordinates.flat() : outline.coordinates.flat(2)).map(
      ([lng = 0, lat = 0]) => ({ lat, lng }),
    );
  /** As wide as the map shows it, every corner against every other. */
  const shownAcross = (outline: Polygon | MultiPolygon) => {
    const all = cornersOf(outline);
    let [most, from, to] = [0, all[0] as LatLng, all[0] as LatLng];
    for (const a of all)
      for (const b of all) {
        const apart = Math.hypot(
          (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180),
          a.lat - b.lat,
        );
        if (apart > most) [most, from, to] = [apart, a, b];
      }
    return haversineMeters(from, to);
  };

  it('a deeper one makes a stretch of shore an area, as wide as the two are', () => {
    const kept = shore(0, 268, 40);
    expect(said(kept)).toMatchObject({ geometryKind: 'polygon', shore: { outMeters: 40 } });
    // Along the same shore, and as deep as 60 m: the map shows 60, and the words said 40.
    const both = said(kept, shore(0, 268, 60));
    expect(both).toEqual({ geometryKind: 'polygon', extentMeters: expect.any(Number) });
    expect(both.extentMeters).toBeGreaterThanOrEqual(Math.hypot(268, 60) - 1);
    // Deeper along a little of it, or farther along at the same depth, and it's more than was drawn.
    expect(said(kept, shore(100, 140, 60)).shore).toBeUndefined();
    const longer = said(kept, shore(100, 600, 40));
    expect(longer.shore).toBeUndefined();
    expect(longer.extentMeters).toBeGreaterThanOrEqual(600);
  });

  it('one that reaches no farther changes nothing, and neither does how it was rounded', () => {
    const kept = shore(0, 268, 40);
    const alone = said(kept);
    expect(said(kept, shore(0, 268, 40))).toEqual(alone);
    expect(said(kept, shore(40, 200, 25), spot(100, 15, 20))).toEqual(alone);
    // Up on the land, where the map doesn't show it.
    expect(said(kept, area([50, -90], [150, -90], [150, 10], [50, 10]))).toEqual(alone);
    expect(said(kept, shore(50, 200, 40.4)).shore).toEqual({
      alongMeters: expect.closeTo(alone.shore?.alongMeters ?? 0, 5),
      outMeters: 40,
    });
    expect(said(kept, shore(50, 200, 40.7)).shore).toBeUndefined();
  });

  it('by the margin the map draws round it, for one from when they were grown by 10 m', () => {
    const grown = shore(0, 268, 25, 10);
    const alone = said(grown);
    expect(alone.shore?.outMeters).toBe(25);
    // The map had 35 m of it already.
    expect(said(grown, shore(0, 268, 34)).shore?.outMeters).toBe(25);
    expect(said(grown, shore(0, 268, 36)).shore).toBeUndefined();
    // And the other way round: one that was grown goes past one that wasn't.
    expect(said(shore(0, 268, 25), grown).shore).toBeUndefined();
  });

  it('sees one that closes the mouth of a cove, with every corner of it on the drawing', () => {
    const horseshoe = area(
      [0, 200],
      [300, 200],
      [300, 500],
      [200, 500],
      [200, 300],
      [100, 300],
      [100, 500],
      [0, 500],
    );
    const outline = area([0, 200], [300, 200], [300, 500], [0, 500]).geometry as Polygon;
    expect(saidSize(horseshoe, outline)).toEqual({
      geometryKind: 'polygon',
      extentMeters: expect.closeTo(Math.hypot(300, 300), -1),
    });
    // A bar across the middle of it: no wider than it was, and said no less.
    const barred = said(horseshoe, area([100, 380], [200, 380], [200, 420], [100, 420]));
    expect(barred.extentMeters).toBeCloseTo(said(horseshoe).extentMeters ?? 0, 2);
  });

  it('sees a cove it went round, or the middle of a loop, that has been filled in', () => {
    // The ice round a cove 54 m wide at its mouth, which the drawing all but closes: 87 m from shore inside.
    const pot = area(
      [-1000, 0],
      [0, 0],
      [0, -20],
      [-60, -20],
      [-60, -200],
      [114, -200],
      [114, -20],
      [54, -20],
      [54, 0],
      [1000, 0],
      [1000, 900],
      [-1000, 900],
    ).geometry as Polygon;
    const round = deriveShoreBand(pot, at(-300, 0), at(354, 0), {
      halfWidthMeters: 25,
      theOtherWay: false,
    });
    if (!round.ok) throw new Error('a cove makes a band');
    const kept: HazardShape = {
      geometryKind: 'polygon',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [...round.band.vertices, round.band.vertices[0] as LatLng].map((p) => [p.lng, p.lat]),
        ],
      },
    };
    const filled = mergedOutline(
      [kept, area([-60, -200], [114, -200], [114, -20], [-60, -20])],
      pot,
    );
    if (filled === null) throw new Error('these can be drawn as one');
    expect(
      saidSize(kept, heldByLake(kept, pot)?.clippedFootprint ?? undefined).shore?.outMeters,
    ).toBe(25);
    expect(saidSize(kept, filled).shore).toBeUndefined();
    const loop = line(
      15,
      ...Array.from({ length: 37 }, (_, i): [number, number] => {
        const a = (i * Math.PI) / 18;
        return [60 * Math.cos(a), 500 + 60 * Math.sin(a)];
      }),
    );
    expect(said(loop).geometryKind).toBe('line');
    expect(said(loop, spot(0, 500, 58))).toEqual({
      geometryKind: 'polygon',
      extentMeters: expect.closeTo(150, -1),
    });
  });

  it('is no wider than the map shows, when half of what was drawn is on land', () => {
    const both = said(shore(0, 10, 40), spot(12, 10, 5));
    expect(both).toEqual({ geometryKind: 'polygon', extentMeters: expect.closeTo(43, -1) });
  });

  it('a margin too thin to draw is a meter, as the map has it', () => {
    expect(said(shore(0, 268, 40, 0.3)).shore?.outMeters).toBe(40);
  });

  it('a spot or an area is as wide as it is with the others', () => {
    expect(said(spot(0, 500, 10))).toEqual({ geometryKind: 'point_radius', extentMeters: 20 });
    expect(said(spot(0, 500, 10), spot(2, 500, 5))).toEqual(said(spot(0, 500, 10)));
    const two = said(spot(0, 500, 10), spot(100, 500, 30));
    expect(two.geometryKind).toBe('polygon');
    expect(two.extentMeters).toBeCloseTo(140, -1);
    const three = said(spot(0, 500, 10), spot(100, 500, 30), line(5, [0, 500], [0, 900]));
    expect(three.extentMeters).toBeGreaterThan(two.extentMeters ?? 0);
    const wide = said(area([0, 500], [100, 500], [100, 560], [0, 560]), spot(300, 500, 50));
    expect(wide).toEqual({ geometryKind: 'polygon', extentMeters: expect.closeTo(354, -1) });
  });

  it('a line with one along it is a line, as long as they come to, and with one off it an area', () => {
    const ridge = line(15, [0, 500], [1000, 500]);
    expect(said(ridge)).toEqual({ geometryKind: 'line', extentMeters: expect.closeTo(1000, -2) });
    expect(said(ridge, line(10, [100, 502], [900, 502]))).toEqual(said(ridge));
    // Somebody else's of the same ridge, a little to one side, and one that goes on along it.
    expect(said(ridge, line(15, [0, 510], [1000, 510])).geometryKind).toBe('line');
    const longer = said(ridge, line(15, [0, 505], [1500, 505]));
    expect(longer.geometryKind).toBe('line');
    /** As long as they come to, or that and a margin: what carries it on has one, and the map shows it. */
    const aLine = (size: ReturnType<typeof said>, long: number) => {
      expect(size.geometryKind).toBe('line');
      expect(size.extentMeters).toBeGreaterThanOrEqual(long * 0.998);
      expect(size.extentMeters).toBeLessThanOrEqual(long + 17);
    };
    aLine(longer, 1500);
    // No longer for being drawn twice, and by the way along it where it bends.
    aLine(said(line(15, [0, 500], [150, 500]), line(15, [0, 505], [150, 505])), 150);
    const bent = line(15, [0, 200], [0, 800], [600, 800]);
    aLine(said(bent, line(15, [600, 800], [1200, 800])), 1800);
    // One that comes round to point at its own first leg isn't carried on by what lies beside that.
    const round = line(15, [0, 1000], [0, 2000], [1000, 2000], [1000, 1000], [900, 1000]);
    aLine(said(round, line(15, [-10, 1000], [-10, 2000])), 3100);
    // By a thinner one, and a hook where the finger came up, or the last place twice, is no change of direction.
    expect(said(line(20, [0, 500], [200, 500]), line(2, [150, 500], [500, 500]))).toEqual({
      geometryKind: 'line',
      extentMeters: expect.closeTo(501, -1),
    });
    for (const last of [
      [1000, 501],
      [1000, 500],
    ] as [number, number][])
      aLine(said(line(15, [0, 500], [1000, 500], last), line(15, [900, 500], [1500, 500])), 1500);
    // Whichever of the two was kept: a thin drawing of a ridge, or a wide one of the same.
    const [thin, thick] = [line(6, [0, 500], [1000, 500]), line(15, [0, 500], [1000, 500])];
    aLine(said(thick, thin), 1000);
    expect(said(thin, thick)).toEqual({
      geometryKind: 'line',
      extentMeters: expect.closeTo(1030, -1),
    });
    // Short beside how wide they are together, it's an area, and so is one with no way to go.
    const broad = said(
      line(15, [0, 500], [40, 500]),
      area([-15, 470], [55, 470], [55, 530], [-15, 530]),
    );
    expect(broad).toEqual({ geometryKind: 'polygon', extentMeters: expect.closeTo(92, -1) });
    expect(said(line(5, [0, 500], [0, 500]), line(5, [0, 500], [300, 500])).geometryKind).toBe(
      'polygon',
    );
    // One in line with it and nowhere near it isn't any of it.
    expect(said(line(4, [0, 500], [20, 500]), spot(820, 500, 7)).geometryKind).toBe('polygon');
    expect(said(ridge, line(15, [500, 500], [500, 900])).geometryKind).toBe('polygon');
    const hole = said(ridge, spot(500, 600, 120));
    expect(hole).toEqual({ geometryKind: 'polygon', extentMeters: expect.closeTo(1030, -2) });
  });

  it('a crossing is never said to be a size, so it stays what was drawn', () => {
    const kept = spot(0, 500, 5);
    const outline = stored(kept, spot(60, 500, 5));
    expect(hazardSize('ridge_crossing', kept, outline).geometryKind).toBe('point_radius');
    expect(hazardSize('drain_hole', kept, outline).geometryKind).toBe('polygon');
  });

  const meters = (min: number, max: number) => fc.integer({ min, max });
  const depth = fc.constantFrom(...HAZARD_BUFFER_STEPS_M);
  const shoreArb = fc
    .record({ from: meters(-400, 400), long: meters(20, 500), out: depth, grown: meters(0, 1) })
    .map(({ from, long, out, grown }) => shore(from, from + long, out, grown * 10));
  const anyArb = fc.oneof(
    shoreArb,
    fc
      .record({ e: meters(-400, 400), n: meters(5, 300), r: meters(5, 200) })
      .map(({ e, n, r }) => spot(e, n, r)),
    fc
      .record({
        way: fc.array(fc.tuple(meters(-400, 400), meters(5, 300)), { minLength: 2, maxLength: 6 }),
        margin: meters(2, 20),
      })
      .filter(({ way }) => new Set(way.map(String)).size === way.length)
      .map(({ way, margin }) => line(margin, ...way)),
    fc
      .record({ e: meters(-400, 400), n: meters(5, 300), w: meters(10, 300), h: meters(10, 300) })
      .map(({ e, n, w, h }) => area([e, n], [e + w, n], [e + w, n + h], [e, n + h])),
  );

  /** Two people's of one ridge, near enough in the same place. */
  const ridgeArb = fc
    .record({ from: meters(-400, 0), long: meters(200, 600), n: meters(200, 210) })
    .map(({ from, long, n }) => line(15, [from, n], [from + long, n]));
  const foldArb = fc.oneof(
    { weight: 3, arbitrary: fc.tuple(anyArb, fc.array(anyArb, { maxLength: 3 })) },
    { weight: 1, arbitrary: fc.tuple(shoreArb, fc.array(shoreArb, { maxLength: 2 })) },
    {
      weight: 1,
      arbitrary: fc.tuple(ridgeArb, fc.array(ridgeArb, { minLength: 1, maxLength: 3 })),
    },
  );

  it('never says less than the map shows, whatever is folded into what (property)', {
    timeout: 60_000,
  }, () => {
    let [deep, areas, lines] = [0, 0, 0];
    fc.assert(
      fc.property(foldArb, ([kept, folded]) => {
        const outline = stored(kept, ...folded) ?? hazardFootprint(kept);
        const size = said(kept, ...folded);
        const margin = kept.bufferMeters ?? 0;
        // By places in the middle of it and not its edge: with any of them off what was drawn, the words aren't its own.
        const all = cornersOf(outline);
        const drawn = hazardFootprint(kept);
        // A circle's drawn from corners on it, so its sides are a little inside.
        const past = 1.5 + (kept.radiusMeters ?? 0) * 0.01;
        const more = all.some((a, i) => {
          const b = all[(i * 7 + 3) % all.length] as LatLng;
          const middle = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
          return pointInPolygon(middle, outline) && distanceToPolygonMeters(middle, drawn) > past;
        });
        if (more && kept.geometryKind !== 'line') expect(size).not.toEqual(said(kept));
        if (size.shore !== undefined) {
          deep++;
          // How far out on the ice it's drawn, by the lake's own shore.
          const out = Math.max(
            ...cornersOf(outline).map((p) => distanceToShorelineMeters(p, lake)),
          );
          expect(size.shore.outMeters + margin).toBeGreaterThanOrEqual(out - 0.7);
          return;
        }
        const before = said(kept);
        const same = size.extentMeters === before.extentMeters;
        if (!same) size.geometryKind === 'line' ? lines++ : areas++;
        // One that's still as it was drawn has its own margin round it, as it always had, and a line the margin
        // of what lies along it.
        const round =
          size.geometryKind === 'line'
            ? 2 * margin + Math.max(margin, 15) + 4
            : same
              ? 2 * margin + 4
              : 0;
        expect((size.extentMeters ?? 0) + round).toBeGreaterThanOrEqual(
          shownAcross(outline) * 0.999,
        );
        if (size.geometryKind === 'line')
          expect(size.extentMeters).toBeGreaterThanOrEqual((before.extentMeters ?? 0) - 1e-6);
        else if (!same) expect(size.extentMeters).toBeLessThanOrEqual(shownAcross(outline) * 1.001);
      }),
      { numRuns: 300 },
    );
    expect(Math.min(deep, areas, lines)).toBeGreaterThan(0);
  });

  it('says just what it did, of any number that stay inside it (property)', () => {
    fc.assert(
      fc.property(
        fc.record({ long: meters(60, 500), out: fc.constantFrom(15, 25, 40, 60) }),
        fc.array(
          fc.record({
            start: fc.double({ min: 0, max: 1, noNaN: true }),
            long: fc.double({ min: 0.05, max: 1, noNaN: true }),
            out: fc.double({ min: 0.2, max: 1, noNaN: true }),
          }),
          { minLength: 1, maxLength: 4 },
        ),
        ({ long, out }, inside) => {
          const kept = shore(0, long, out);
          const folded = inside.map((one) => {
            const from = one.start * long * 0.9;
            return shore(from, from + one.long * (long - from), one.out * out);
          });
          const [alone, now] = [said(kept), said(kept, ...folded)];
          expect(now.extentMeters).toBe(alone.extentMeters);
          expect(now.shore?.outMeters).toBe(alone.shore?.outMeters);
        },
      ),
      { numRuns: 150 },
    );
  });
});
