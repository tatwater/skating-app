import fc from 'fast-check';
import type { MultiPolygon, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import {
  lineToPath,
  offeredSectors,
  reportWhereSummary,
  ringsToPath,
  ringToPath,
  SILHOUETTE_MAX_POINTS,
  sectorHighlightPath,
  silhouetteAround,
  silhouettePath,
  silhouetteProjection,
  silhouetteRings,
} from './bodySilhouette';
import outlines from './fixtures/outlines.json';
import type { LatLng } from './geometry';

interface Fixture {
  name: string;
  polygon: Polygon | MultiPolygon;
  interiorPoint: LatLng | null;
}
const BODIES = Object.values(outlines as Record<string, Fixture>);

const SQUARE: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-73, 44],
      [-73, 44.01],
      [-72.99, 44.01],
      [-72.99, 44],
      [-73, 44],
    ],
  ],
};

describe('silhouetteRings — the outline at card scale (A10 §12.3)', () => {
  it('fits every real outline in the point budget and keeps its bbox', () => {
    for (const body of BODIES) {
      const { rings, bbox } = silhouetteRings(body.polygon as never);
      const total = rings.reduce((n, r) => n + r.length, 0);
      expect(total, body.name).toBeLessThanOrEqual(SILHOUETTE_MAX_POINTS);
      expect(rings.length, body.name).toBeGreaterThan(0);
      expect(bbox.maxLat).toBeGreaterThan(bbox.minLat);
    }
  });

  it('a small outline comes back whole; every kept point is one of the original vertices', () => {
    const { rings } = silhouetteRings(SQUARE);
    expect(rings).toEqual([SQUARE.coordinates[0]]);
    for (const body of BODIES) {
      const original = new Set<string>();
      const coords =
        body.polygon.type === 'Polygon' ? [body.polygon.coordinates] : body.polygon.coordinates;
      for (const poly of coords)
        for (const ring of poly) for (const p of ring) original.add(p.join(','));
      const { rings } = silhouetteRings(body.polygon as never);
      for (const ring of rings) for (const p of ring) expect(original.has(p.join(','))).toBe(true);
    }
  });

  it('a path is simplified to the same budget and keeps its ends', () => {
    const line = Array.from({ length: 2_000 }, (_, i) => [
      -73 + i * 0.00001,
      44 + Math.sin(i / 50) * 0.0005,
    ]);
    const { bbox } = silhouetteRings(SQUARE);
    const out = silhouettePath(line, bbox);
    expect(out.length).toBeLessThan(line.length);
    expect(out[0]).toEqual(line[0]);
    expect(out[out.length - 1]).toEqual(line[line.length - 1]);
  });
});

describe('silhouetteAround — one part of a lake', () => {
  // A lake a hundred kilometers long, its two shores in and out every few hundred meters.
  const shore = Array.from({ length: 400 }, (_, i) => [i % 2 === 0 ? 0 : 0.002, 43 + i / 400]);
  const long = {
    type: 'Polygon' as const,
    coordinates: [
      [
        ...shore.map(([x, lat]) => [-73 + (x as number), lat as number]),
        ...[...shore].reverse().map(([x, lat]) => [-72.95 - (x as number), lat as number]),
        [-73, 43],
      ],
    ],
  };
  const whole = silhouetteRings(long);

  it('has the shore of that part at its own detail, in the same budget', () => {
    const { bbox } = whole;
    const tall = bbox.maxLat - bbox.minLat;
    const view = {
      ...bbox,
      minLat: bbox.minLat + tall * 0.45,
      maxLat: bbox.minLat + tall * 0.5,
    };
    const inView = (rings: [number, number][][]) =>
      rings.flat().filter(([, lat]) => lat > view.minLat && lat < view.maxLat).length;
    const part = silhouetteAround(long, view);
    expect(part.bbox).toEqual(view);
    expect(inView(part.rings)).toBeGreaterThan(inView(whole.rings));
    expect(part.rings.flat().length).toBeLessThanOrEqual(240);
  });

  it('draws the same water where the picture shows, whatever part is asked for', () => {
    const share = fc.double({ min: 0.02, max: 1, noNaN: true });
    const at = fc.double({ min: -0.01, max: 0.95, noNaN: true });
    const [w0, s0, e0, n0] = [-73, 44, -72.99, 44.01];
    fc.assert(
      fc.property(at, at, share, share, (x, y, w, h) => {
        const view = {
          minLng: w0 + x * (e0 - w0),
          minLat: s0 + y * (n0 - s0),
          maxLng: w0 + (x + w) * (e0 - w0),
          maxLat: s0 + (y + h) * (n0 - s0),
        };
        const { rings } = silhouetteAround(SQUARE, view);
        const lngs = rings.flat().map(([lng]) => lng);
        const lats = rings.flat().map(([, lat]) => lat);
        // Each side of the square is where it was if it's in the picture, and past its edge if not.
        const side = (got: number, was: number, lo: number, hi: number) => {
          if (was >= lo && was <= hi) expect(got).toBeCloseTo(was, 9);
          else expect(got < lo || got > hi).toBe(true);
        };
        side(Math.min(...lngs), w0, view.minLng, view.maxLng);
        side(Math.max(...lngs), e0, view.minLng, view.maxLng);
        side(Math.min(...lats), s0, view.minLat, view.maxLat);
        side(Math.max(...lats), n0, view.minLat, view.maxLat);
      }),
    );
  });

  it('has nothing of a part that’s off the lake', () => {
    const { bbox } = whole;
    const off = {
      ...bbox,
      minLat: bbox.maxLat + 5,
      maxLat: bbox.maxLat + 5.01,
      maxLng: bbox.minLng + 0.01,
    };
    expect(silhouetteAround(long, off).rings).toEqual([]);
  });
});

describe('silhouetteProjection — an equirectangular fit', () => {
  it('maps the bbox corners inside the padded frame, preserving aspect', () => {
    fc.assert(
      fc.property(
        fc.record({
          minLat: fc.double({ min: -80, max: 79, noNaN: true }),
          minLng: fc.double({ min: -179, max: 178, noNaN: true }),
          dLat: fc.double({ min: 0.0001, max: 1, noNaN: true }),
          dLng: fc.double({ min: 0.0001, max: 1, noNaN: true }),
        }),
        ({ minLat, minLng, dLat, dLng }) => {
          const bbox = { minLat, minLng, maxLat: minLat + dLat, maxLng: minLng + dLng };
          const p = silhouetteProjection(bbox, 100, 60, 4);
          for (const corner of [
            [minLng, minLat],
            [minLng + dLng, minLat + dLat],
          ] as [number, number][]) {
            const [x, y] = p.toXY(corner);
            expect(x).toBeGreaterThanOrEqual(4 - 1e-6);
            expect(x).toBeLessThanOrEqual(96 + 1e-6);
            expect(y).toBeGreaterThanOrEqual(4 - 1e-6);
            expect(y).toBeLessThanOrEqual(56 + 1e-6);
          }
          // North is up: a higher latitude is a smaller y.
          expect(p.toXY([minLng, minLat + dLat])[1]).toBeLessThan(p.toXY([minLng, minLat])[1]);
          // The inverse brings a tap back to where it was (A10-3's picker) — inside the frame.
          const inside: [number, number] = [minLng + dLng * 0.3, minLat + dLat * 0.7];
          const back = p.fromXY(p.toXY(inside));
          expect(back[0]).toBeCloseTo(inside[0], 9);
          expect(back[1]).toBeCloseTo(inside[1], 9);
        },
      ),
    );
  });

  it('draws paths from the projection: closed rings end in Z, a one-point line is empty', () => {
    const p = silhouetteProjection(silhouetteRings(SQUARE).bbox, 64, 64);
    expect(ringToPath(SQUARE.coordinates[0] as never, p)).toMatch(/^M [\d.]+ [\d.]+ L .* Z$/);
    expect(ringsToPath(silhouetteRings(SQUARE).rings, p).split(' Z').length).toBe(2);
    expect(lineToPath([[-73, 44]], p)).toBe('');
  });
});

describe('sectorHighlightPath', () => {
  const { rings, bbox } = silhouetteRings(SQUARE);
  const p = silhouetteProjection(bbox, 64, 64);
  const ys = (d: string | null) =>
    [...(d ?? '').matchAll(/[ML] [\d.-]+ ([\d.-]+)/g)].map((m) => Number(m[1]));

  it('an end is the last third that way, past the shore so the clip decides its edge', () => {
    const north = ys(sectorHighlightPath({ rings }, 'N', p));
    expect(Math.min(...north)).toBeLessThan(4); // the frame's margin: north of the shore
    expect(Math.max(...north)).toBeCloseTo(4 + (64 - 8) / 3, 0);
  });

  it('the middle is a circle; near shore and the bay sectors are not paths', () => {
    expect(ys(sectorHighlightPath({ rings }, 'middle', p)).length).toBeGreaterThan(40);
    expect(sectorHighlightPath({ rings }, 'near_shore', p)).toBeNull();
    expect(sectorHighlightPath({ rings }, 'head', p)).toBeNull();
    expect(sectorHighlightPath({ rings: [] }, 'N', p)).toBeNull();
  });

  it('offers every word on a plain square, near shore last', () => {
    expect(offeredSectors({ rings })).toEqual([
      ...['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW', 'middle', 'near_shore'],
    ]);
  });
});

describe('reportWhereSummary', () => {
  it('draws the first located chip’s where whole — its sector and bay together', () => {
    expect(
      reportWhereSummary({
        iceTypes: [{ where: { extent: 'patches' } }, { where: { sector: 'N', subAreaId: 'b1' } }],
        surfaceTags: [{ where: { sector: 'S' } }],
        iceThickness: { readings: [{ where: { subAreaId: 'b2' } }] },
      }),
    ).toEqual({ sector: 'N', subAreaId: 'b1' });
    expect(reportWhereSummary({ iceTypes: [], surfaceTags: [] })).toEqual({});
  });

  it('never composes a sector from one chip with a bay from another', () => {
    // "Black ice, south" then a reading in bay b2: the south wedge alone — not "the south end of b2".
    expect(
      reportWhereSummary({
        iceTypes: [{ where: { extent: 'patches' } }, { where: { sector: 'S' } }],
        surfaceTags: [],
        iceThickness: { readings: [{ where: { subAreaId: 'b2' } }] },
      }),
    ).toEqual({ sector: 'S' });
    // A bay alone is the ring alone, even when a later chip names a sector.
    expect(
      reportWhereSummary({
        iceTypes: [{ where: { subAreaId: 'b1' } }],
        surfaceTags: [{ where: { sector: 'E' } }],
      }),
    ).toEqual({ subAreaId: 'b1' });
    // A point-only where is not a highlight; the next located chip is.
    expect(
      reportWhereSummary({
        iceTypes: [{ where: { point: { coord: { lat: 0, lng: 0 }, radiusMeters: 50 } } }],
        surfaceTags: [{ where: { sector: 'W' } }],
      }),
    ).toEqual({ sector: 'W' });
  });
});
