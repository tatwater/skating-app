import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, test } from 'vitest';
import type { LngLat } from './bodySilhouette';
import { haversineMeters } from './geometry';
import { brandMarkDataUri, GARMIN_MARKS } from './marks/garmin';
import {
  SHARE_MAP_CREDIT,
  SHARE_MAP_FONT_FAMILY,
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
  shareMapTextWidth,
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

describe('the device credit', () => {
  const base: ShareMapInput = {
    outline: MASCOMA,
    track: [
      [-72.16, 43.62],
      [-72.14, 43.625],
    ],
  };
  const draw = (credit: ShareMapInput['credit']) => {
    const input = { ...base, credit };
    const frame = shareMapFrame(input);
    if (!frame) throw new Error('expected a frame');
    return shareMapSvg(input, frame);
  };
  const textOf = (svg: string) => /<text[^>]*>([^<]*)<\/text>/.exec(svg)?.[1];

  test('no credit, no plate and no text', () => {
    const svg = draw(undefined);
    expect(svg).not.toContain('<image');
    expect(svg).not.toContain('<text');
    expect(draw(null)).toBe(svg);
  });

  test("the maker's dark mark on a white plate, and the model beside it in the shipped fonts", () => {
    const svg = draw({ maker: 'garmin', model: 'Garmin fēnix 8' });
    expect(svg).toContain(`href="${brandMarkDataUri(GARMIN_MARKS.tagBlack)}"`);
    expect(svg).toContain(`fill="${SHARE_MAP_CREDIT.fill}"`);
    expect(textOf(svg)).toBe('fēnix 8');
    expect(svg).toContain(`font-family="${SHARE_MAP_FONT_FAMILY}"`);
    // The plate sits inside the image, before the frame's ring is drawn over everything.
    expect(svg.indexOf('<image')).toBeLessThan(svg.lastIndexOf('<rect'));
  });

  test('the model is set a little under the mark’s wordmark, its line centered on the plate', () => {
    const svg = draw({ maker: 'garmin', model: 'fēnix 8' });
    const [size, baseline] = [/font-size="([\d.]+)"/, /<text x="[\d.]+" y="([\d.]+)"/].map((re) =>
      Number(re.exec(svg)?.[1]),
    ) as [number, number];
    expect(size).toBe(18.5 * SHARE_MAP_SCALE);
    const m = SHARE_MAP_CREDIT;
    const middle = (SHARE_MAP_HEIGHT - m.inset - m.height / 2) * SHARE_MAP_SCALE;
    // Saira's capitals are about 0.7 em: half of one below the plate's middle, within two pixels.
    expect(Math.abs(baseline - middle - 0.35 * size)).toBeLessThan(2);
  });

  test('the mark alone when there is no model, or none the fonts can write', () => {
    for (const model of [undefined, 'Garmin', '佳明 手表']) {
      const svg = draw({ maker: 'garmin', model });
      expect(svg).toContain('<image');
      expect(svg).not.toContain('<text');
    }
  });

  test("a letter the fonts can't write takes the model out, never a box in its place", () => {
    expect(shareMapTextWidth('fēnix 8', 21, 0)).not.toBeNull();
    expect(shareMapTextWidth('Φένιξ', 21, 0)).not.toBeNull();
    expect(shareMapTextWidth('fēnix 手', 21, 0)).toBeNull();
  });

  test('a line is measured in Saira when Saira writes all of it, else in Noto', () => {
    const latin = shareMapTextWidth('fenix', 21, 0) as number;
    expect(latin).toBeGreaterThan(0);
    // Letter spacing adds once per letter.
    expect(shareMapTextWidth('fenix', 21, 2)).toBeCloseTo(latin + 10, 6);
    expect(shareMapTextWidth('', 21, 0)).toBe(0);
  });

  test('a model too long for the image is cut with an ellipsis and fits', () => {
    const svg = draw({ maker: 'garmin', model: 'W'.repeat(48) });
    const text = textOf(svg) as string;
    expect(text.endsWith('…')).toBe(true);
    expect(text.length).toBeLessThan(48);
    const plate = /<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)"[^>]*fill="#FFFFFF"/.exec(svg);
    if (!plate) throw new Error('expected the plate');
    const right = Number(plate[1]) + Number(plate[2]);
    expect(right).toBeLessThanOrEqual(SHARE_MAP_WIDTH * SHARE_MAP_SCALE);
  });

  test('a model is written as text, never as markup', () => {
    const svg = draw({ maker: 'garmin', model: '<b>&"x"</b>' });
    expect(svg).not.toContain('<b>');
    expect(textOf(svg)).toBe('&#60;b&#62;&#38;&#34;x&#34;&#60;/b&#62;');
  });

  test('any model stays inside the image', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 48 }), (model) => {
        const svg = draw({ maker: 'garmin', model });
        const plate =
          /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="#FFFFFF"/.exec(
            svg,
          );
        if (!plate) return false;
        const [x, y, w, h] = plate.slice(1).map(Number) as [number, number, number, number];
        return (
          x + w <= SHARE_MAP_WIDTH * SHARE_MAP_SCALE && y + h <= SHARE_MAP_HEIGHT * SHARE_MAP_SCALE
        );
      }),
      { numRuns: 200 },
    );
  });
});
