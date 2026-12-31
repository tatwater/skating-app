import buffer from '@turf/buffer';
import { lineString } from '@turf/helpers';
import fc from 'fast-check';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { describe, expect, it } from 'vitest';
import { haversineMeters, type LatLng } from './geometry';
import { HAZARD_BUFFER_STEPS_M } from './hazardDraft';
import { deriveShoreBand, pathLengthMeters } from './shoreBand';
import { type ShoreStretch, shoreStretchOf } from './shoreStretch';

const LAT = 43.6;
const M = 1 / 111_195;
const COS = Math.cos((LAT * Math.PI) / 180);
const place = (east: number, north: number, from = 0): Position => [
  -72 + ((east + from) * M) / COS,
  LAT + north * M,
];
const latLng = ([lng = 0, lat = 0]: Position): LatLng => ({ lat, lng });

/** A lake with bays and points, as detailed as asked. */
function shoreline(corners: number, radius: number, rough: number, seed = 0, from = 0): Position[] {
  const ring = Array.from({ length: corners }, (_, i) => {
    const a = (2 * Math.PI * i) / corners;
    const bays = Math.sin(3 * a + seed) / 2 + Math.sin(11 * a + 2 * seed) / 3;
    const r = radius * (1 + rough * (bays + Math.sin(47 * a + seed) / 10));
    return place(r * Math.cos(a), r * Math.sin(a), from);
  });
  return [...ring, ring[0] as Position];
}
const lake = (...args: Parameters<typeof shoreline>): Polygon => ({
  type: 'Polygon',
  coordinates: [shoreline(...args)],
});

/** How far out the ends are, whichever is called the first. */
const endsApart = (one: readonly LatLng[], other: readonly LatLng[]): number => {
  const [a, b] = one as [LatLng, LatLng];
  const [c, d] = other as [LatLng, LatLng];
  return Math.min(
    Math.max(haversineMeters(a, c), haversineMeters(b, d)),
    Math.max(haversineMeters(a, d), haversineMeters(b, c)),
  );
};

const steps = fc.constantFrom(...HAZARD_BUFFER_STEPS_M);
const stretches = fc.record({
  // Not 0, where a lake is its own mirror image: which corner a simpler shore keeps is then a tie, settled by the
  // last digit of where its ends are. No real lake is.
  seed: fc.double({ min: 0.01, max: 6, noNaN: true }),
  corners: fc.integer({ min: 20, max: 1500 }),
  radius: fc.integer({ min: 300, max: 4000 }),
  rough: fc.double({ min: 0, max: 0.1, noNaN: true }),
  first: fc.nat(10_000),
  last: fc.nat(10_000),
  along: fc.double({ min: 0, max: 1, noNaN: true }),
  halfWidthMeters: steps,
  theOtherWay: fc.boolean(),
});

function drawn({
  seed,
  corners,
  radius,
  rough,
  first,
  last,
  along,
  ...how
}: typeof stretches extends fc.Arbitrary<infer T> ? T : never) {
  const body = lake(corners, radius, rough, seed);
  const ring = body.coordinates[0] as Position[];
  const [a, b] = [ring[first % corners] as Position, ring[(first % corners) + 1] as Position];
  // Partway along an edge, as a tap lands, and at a corner.
  const start: Position = [
    (a[0] as number) + along * ((b[0] as number) - (a[0] as number)),
    (a[1] as number) + along * ((b[1] as number) - (a[1] as number)),
  ];
  const ends: [LatLng, LatLng] = [latLng(start), latLng(ring[last % corners] as Position)];
  const result = deriveShoreBand(body, ends[0], ends[1], how);
  return { body, ends, band: result.ok ? result.band : null };
}

describe('a stretch of shore read back from its drawing', () => {
  it('has the two ends, the depth and the way round it was drawn with', {
    timeout: 120_000,
  }, () => {
    fc.assert(
      fc.property(stretches, (how) => {
        const { body, ends, band } = drawn(how);
        fc.pre(band !== null);
        // Exactly halfway round, neither way is the other one.
        const round = pathLengthMeters((body.coordinates[0] as Position[]).map(latLng));
        fc.pre(Math.abs(round - 2 * (band?.arcLengthMeters ?? 0)) > 1);
        const read = shoreStretchOf(body, band?.vertices ?? []);
        expect(read).toMatchObject({
          halfWidthMeters: how.halfWidthMeters,
          theOtherWay: how.theOtherWay,
        });
        expect(endsApart(read?.ends ?? [], ends)).toBeLessThan(0.5);
        expect(read?.arcLengthMeters).toBeCloseTo(band?.arcLengthMeters ?? 0, -1);
      }),
      { numRuns: 150 },
    );
  });

  // Long ones, kept simpler than the shore to fit: each was found by the property above, or the one below.
  it.each([
    [
      'the ends come off the shore the other way about, and the band from there keeps other corners',
      {
        corners: 521,
        radius: 836,
        rough: 0.09987497220375913,
        first: 0,
        last: 3,
        halfWidthMeters: 2,
      },
    ],
    [
      'an end is cut a few degrees off square to its band',
      {
        corners: 813,
        radius: 390,
        rough: 0.09941371679649094,
        first: 219,
        last: 211,
        halfWidthMeters: 2,
      },
    ],
    [
      'it’s twice as wide',
      { corners: 1351, radius: 3512, rough: 0.1, first: 469, last: 536, halfWidthMeters: 4 },
    ],
    [
      'the shore leaves its band so often that its own two ends are far down the list',
      { corners: 808, radius: 1836, rough: 0.1, first: 463, last: 563, halfWidthMeters: 2 },
    ],
    [
      'an end is cut 20° off square, and off the middle',
      {
        seed: 0.435,
        corners: 525,
        radius: 2871,
        rough: 0.0995,
        first: 492,
        last: 418,
        along: 0.5,
        halfWidthMeters: 2,
      },
    ],
  ] as const)('nearly all the way round a lake, when %s', (_, long) => {
    const how = { seed: 0, along: 0, theOtherWay: true, ...long };
    const { body, ends, band } = drawn(how);
    const read = shoreStretchOf(body, band?.vertices ?? []);
    expect(read).toMatchObject({ halfWidthMeters: how.halfWidthMeters, theOtherWay: true });
    expect(endsApart(read?.ends ?? [], ends)).toBeLessThan(0.5);
    // And from the ends in the order they're given, it's the same band to the corner.
    const [a, b] = (read as ShoreStretch).ends;
    const again = deriveShoreBand(body, a, b, how);
    expect(again.ok && again.band.vertices.length).toBe(band?.vertices.length);
  });

  it('is still one after any number of changes, and one that changes nothing moves nothing', {
    timeout: 120_000,
  }, () => {
    fc.assert(
      fc.property(stretches, fc.array(steps, { minLength: 1, maxLength: 5 }), (how, widths) => {
        const { body, ends, band } = drawn(how);
        let vertices = band?.vertices ?? null;
        fc.pre(vertices !== null);
        for (const halfWidthMeters of widths) {
          const read: ShoreStretch | null = shoreStretchOf(body, vertices ?? []);
          expect(read).not.toBeNull();
          const { ends: at, theOtherWay } = read as ShoreStretch;
          expect(endsApart(at, ends)).toBeLessThan(1);
          const next = deriveShoreBand(body, at[0], at[1], { halfWidthMeters, theOtherWay });
          // A depth that closes the band on itself is refused in the form too, and nothing's saved.
          if (next.ok) vertices = next.band.vertices;
        }
      }),
      { numRuns: 60 },
    );
  });

  it('is one with the round ends it had before they were cut square', () => {
    const body = lake(400, 900, 0.08, 1);
    const ring = body.coordinates[0] as Position[];
    for (const halfWidthMeters of [4, 8, 15, 25, 40]) {
      const arc = ring.slice(30, 90);
      const band = buffer(lineString(arc), halfWidthMeters, { units: 'meters' })?.geometry;
      const corners = ((band as Polygon).coordinates[0] as Position[]).slice(0, -1).map(latLng);
      const read = shoreStretchOf(body, corners);
      expect(read).toMatchObject({ halfWidthMeters, theOtherWay: false });
      const ends = [latLng(arc[0] as Position), latLng(arc.at(-1) as Position)];
      expect(endsApart(read?.ends ?? [], ends)).toBeLessThan(2);
    }
  });

  it('is one on an island, and on the second part of a lake in two', () => {
    const island = shoreline(60, 150, 0.05);
    const far = shoreline(200, 500, 0.05, 2, 3000);
    const body: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: [[shoreline(300, 900, 0.05), island], [far]],
    };
    for (const ring of [island, far]) {
      const ends = [latLng(ring[4] as Position), latLng(ring[17] as Position)] as const;
      const result = deriveShoreBand(body, ends[0], ends[1], { halfWidthMeters: 15 });
      expect(result.ok).toBe(true);
      const read = shoreStretchOf(body, result.ok ? result.band.vertices : []);
      expect(read?.halfWidthMeters).toBe(15);
      expect(endsApart(read?.ends ?? [], ends)).toBeLessThan(0.5);
    }
  });

  it('is an area when somebody drew it by hand, or carried it off the shore', () => {
    const body = lake(400, 900, 0.08, 1);
    const area = [place(-100, -80), place(140, -60), place(90, 110), place(-60, 90)].map(latLng);
    expect(shoreStretchOf(body, area)).toBeNull();
    // Over the shore, but nobody's stretch of it.
    expect(
      shoreStretchOf(
        body,
        area.map((p) => ({ ...p, lng: p.lng + (900 * M) / COS })),
      ),
    ).toBeNull();
    expect(shoreStretchOf(body, area.slice(0, 3))).toBeNull();
    expect(shoreStretchOf(body, [])).toBeNull();

    const ring = body.coordinates[0] as Position[];
    const [a, b] = [latLng(ring[30] as Position), latLng(ring[90] as Position)];
    const result = deriveShoreBand(body, a, b, { halfWidthMeters: 25 });
    const carried = (result.ok ? result.band.vertices : []).map((p) => ({
      ...p,
      lat: p.lat + 60 * M,
    }));
    expect(shoreStretchOf(body, carried)).toBeNull();
  });
});
