import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, test } from 'vitest';
import type { LngLat } from './bodySilhouette';
import { haversineMeters } from './geometry';
import {
  SHARE_MAP_HEIGHT,
  SHARE_MAP_MAX_LINE_POINTS,
  SHARE_MAP_MIN_SPAN_M,
  SHARE_MAP_SCALE,
  SHARE_MAP_WIDTH,
  type ShareMapInput,
  segmentNumber,
  shareMapFrame,
  shareMapRings,
  shareMapSvg,
} from './shareMap';

/** A rough lake: a long ellipse around Mascoma's latitude, `n` points. */
function lake(cx: number, cy: number, rx: number, ry: number, n = 200): Polygon {
  const ring: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    ring.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  ring.push(ring[0] as number[]);
  return { type: 'Polygon', coordinates: [ring] };
}

const MASCOMA = lake(-72.15, 43.62, 0.05, 0.02);
const CHAMPLAIN = lake(-73.3, 44.5, 0.3, 1.0, 10_000);

const inside = (
  p: LngLat,
  box: { minLng: number; maxLng: number; minLat: number; maxLat: number },
) => p[0] >= box.minLng && p[0] <= box.maxLng && p[1] >= box.minLat && p[1] <= box.maxLat;

describe('the frame', () => {
  test('nothing but the outline draws no map', () => {
    expect(shareMapFrame({ outline: MASCOMA })).toBeNull();
    expect(
      shareMapFrame({ outline: MASCOMA, putIn: null, hazards: [], photos: [], track: [] }),
    ).toBeNull();
    expect(shareMapFrame({ outline: null })).toBeNull();
  });

  test('a track sets the frame, never the whole lake', () => {
    const track: LngLat[] = [
      [-73.3, 44.5],
      [-73.29, 44.505],
    ];
    const frame = shareMapFrame({ outline: CHAMPLAIN, track, putIn: [-73.301, 44.4995] });
    expect(frame?.kind).toBe('track');
    const box = frame?.box as NonNullable<typeof frame>['box'];
    // A two-kilometer skate frames a few kilometers, not Champlain's hundred.
    const across = haversineMeters(
      { lat: box.minLat, lng: box.minLng },
      { lat: box.minLat, lng: box.maxLng },
    );
    expect(across).toBeLessThan(5_000);
  });

  test('no track: a sub-area frames itself, else the whole lake', () => {
    const sub: LngLat[] = [
      [-72.14, 43.61],
      [-72.13, 43.61],
      [-72.13, 43.62],
      [-72.14, 43.61],
    ];
    expect(shareMapFrame({ outline: MASCOMA, subArea: sub, putIn: [-72.135, 43.615] })?.kind).toBe(
      'subArea',
    );
    expect(shareMapFrame({ outline: MASCOMA, hazards: [[-72.12, 43.62]] })?.kind).toBe('lake');
    // A lake with no outline still frames its pins.
    expect(shareMapFrame({ outline: null, photos: [{ at: [-72.1, 43.6], n: 1 }] })?.kind).toBe(
      'lake',
    );
  });

  test('the frame holds every point that set it, at the image’s shape and the minimum span', () => {
    const point = fc.tuple(
      fc.double({ min: -73.5, max: -71.5, noNaN: true }),
      fc.double({ min: 42.5, max: 45, noNaN: true }),
    ) as fc.Arbitrary<LngLat>;
    fc.assert(
      fc.property(
        fc.array(point, { minLength: 0, maxLength: 30 }),
        fc.array(point, { maxLength: 5 }),
        fc.option(point, { nil: null }),
        (track, hazards, putIn) => {
          const input: ShareMapInput = { outline: MASCOMA, track, hazards, putIn };
          const frame = shareMapFrame(input);
          const set = [...(track.length >= 2 ? track : []), ...hazards, ...(putIn ? [putIn] : [])];
          if (track.length < 2 && hazards.length === 0 && putIn === null) {
            expect(frame).toBeNull();
            return;
          }
          expect(frame).not.toBeNull();
          const box = (frame as NonNullable<typeof frame>).box;
          for (const p of set) expect(inside(p, box)).toBe(true);
          const midLat = (box.minLat + box.maxLat) / 2;
          const wide = haversineMeters(
            { lat: midLat, lng: box.minLng },
            { lat: midLat, lng: box.maxLng },
          );
          const tall = haversineMeters(
            { lat: box.minLat, lng: box.minLng },
            { lat: box.maxLat, lng: box.minLng },
          );
          expect(Math.min(wide, tall)).toBeGreaterThanOrEqual(SHARE_MAP_MIN_SPAN_M * 0.99);
          expect(wide / tall).toBeCloseTo(SHARE_MAP_WIDTH / SHARE_MAP_HEIGHT, 1);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('the drawing', () => {
  test('an SVG at its size, with water, the track, pins and numbers', () => {
    const input: ShareMapInput = {
      outline: MASCOMA,
      track: [
        [-72.16, 43.62],
        [-72.14, 43.625],
        [-72.12, 43.62],
      ],
      putIn: [-72.16, 43.62],
      hazards: [[-72.13, 43.62]],
      photos: [
        { at: [-72.15, 43.622], n: 1 },
        { at: [-72.14, 43.621], n: 12 },
      ],
    };
    const frame = shareMapFrame(input);
    if (!frame) throw new Error('expected a frame');
    const svg = shareMapSvg(input, frame);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain(`width="${SHARE_MAP_WIDTH * SHARE_MAP_SCALE}"`);
    expect(svg).toContain('fill-rule="evenodd"');
    expect(svg).not.toContain('<text');
    // Each photo pin: a square and its digits' strokes.
    expect(svg.match(/<rect /g)?.length).toBe(2 /* land, frame */ + 1 /* put-in */ + 2);
  });

  test('a hidden put-in and no track draw only what is there', () => {
    const input: ShareMapInput = { outline: MASCOMA, hazards: [[-72.13, 43.62]] };
    const frame = shareMapFrame(input);
    if (!frame) throw new Error('expected a frame');
    const svg = shareMapSvg(input, frame);
    expect(svg.match(/stroke-linecap="round"/g)).toBeNull();
    expect(svg.match(/<rect /g)?.length).toBe(2);
  });

  test('a sub-area’s edge is drawn only when it set the frame', () => {
    const sub: LngLat[] = [
      [-72.14, 43.61],
      [-72.13, 43.61],
      [-72.13, 43.62],
    ];
    const input: ShareMapInput = { outline: MASCOMA, subArea: sub, hazards: [[-72.135, 43.615]] };
    const frame = shareMapFrame(input);
    if (!frame) throw new Error('expected a frame');
    expect(shareMapSvg(input, frame)).toContain('stroke-dasharray');
  });

  test('a huge outline is narrowed to the frame and simplified within the cap', () => {
    const frame = shareMapFrame({ outline: CHAMPLAIN, hazards: [[-73.0, 44.5]] });
    if (!frame) throw new Error('expected a frame');
    const rings = shareMapRings(CHAMPLAIN, frame.box, 1);
    for (const ring of rings) expect(ring.length).toBeLessThanOrEqual(SHARE_MAP_MAX_LINE_POINTS);
    expect(shareMapRings(null, frame.box, 1)).toEqual([]);
    // An outline wholly outside the frame leaves nothing.
    expect(shareMapRings(MASCOMA, { minLng: 0, maxLng: 1, minLat: 0, maxLat: 1 }, 1)).toEqual([]);
  });

  test('numbers as seven-segment strokes', () => {
    expect(segmentNumber(1, 10, 10, 8)).toMatch(/^M/);
    expect(segmentNumber(10, 10, 10, 8).split('M').length).toBeGreaterThan(
      segmentNumber(1, 10, 10, 8).split('M').length,
    );
    for (let d = 0; d <= 9; d++) expect(segmentNumber(d, 0, 0, 8).length).toBeGreaterThan(0);
    expect(segmentNumber(-3, 0, 0, 8)).toBe(segmentNumber(0, 0, 0, 8));
  });
});
