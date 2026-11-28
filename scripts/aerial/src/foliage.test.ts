import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  FOLIAGE_BORDERLINE_BELOW,
  FOLIAGE_GOLD_CHROMA,
  FOLIAGE_MEASURE_VERSION,
  FOLIAGE_MIN_VEG_PIXELS,
  FOLIAGE_TURNED_BELOW,
  FOLIAGE_TURNED_HUE_DEGREES,
  type FoliageScore,
  foliagePixels,
  foliageScoreCacheName,
  foliageVerdict,
  greenShare,
  isFoliageScored,
  isTurnedPixel,
} from './foliage';

const px = (...triples: [number, number, number][]) => new Uint8Array(triples.flat());
const one = (r: number, g: number, b: number) => foliagePixels(px([r, g, b]));
const byte = fc.integer({ min: 0, max: 255 });
const pixel = fc.tuple(byte, byte, byte);

type Class = 'nodata' | 'other' | 'veg' | 'turned';

/**
 * The measure as the analyst wrote it (her `exact.py`, numpy, transcribed term for term): red the
 * brightest band (`r > g && r > b`) for the hue test, and the chroma as the brightest band minus the
 * dimmest — a different spelling from production's, so the two are held to each other.
 */
function reference([r, g, b]: [number, number, number]): Class {
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  if (!(hi > 8)) return 'nodata';
  const water = hi < 30 || b >= Math.max(r, g) || (hi < 55 && b >= r);
  const neutral = hi - lo < 12 || lo >= 175;
  if (water || neutral) return 'other';
  const orange = r > g && r > b && 6 * (g - b) < 5 * (r - b);
  return r > g && (orange || hi - lo >= 25) ? 'turned' : 'veg';
}

/** The first measure (2026-11-26): a vegetation pixel was green only when `49·G > 51·R`. */
const oldGreen = (rgb: Uint8Array) => {
  let green = 0;
  for (let p = 0; p + 2 < rgb.length; p += 3) {
    const [r, g, b] = [rgb[p] as number, rgb[p + 1] as number, rgb[p + 2] as number];
    if (reference([r, g, b]) !== 'other' && reference([r, g, b]) !== 'nodata' && 49 * g > 51 * r)
      green++;
  }
  return green;
};

const counts = (c: Class) => ({
  valid: c === 'nodata' ? 0 : 1,
  veg: c === 'veg' || c === 'turned' ? 1 : 0,
  turned: c === 'turned' ? 1 : 0,
});

describe('foliagePixels: the classes', () => {
  test.each([
    ['nodata: every band at most 8', [8, 8, 8], 'nodata'],
    ['valid once a band passes 8', [60, 9, 0], 'turned'],
    ['water: darker than 30', [29, 10, 0], 'other'],
    ['water: blue the brightest', [40, 80, 80], 'other'],
    ['water: dark with blue at least red', [40, 54, 40], 'other'],
    ['not water at 55 with blue at red', [40, 55, 40], 'veg'],
    ['neutral: bands within 12', [100, 111, 100], 'other'],
    ['colored at a spread of 12', [100, 112, 100], 'veg'],
    ['neutral: every band at least 175', [175, 230, 175], 'other'],
    ['green', [60, 100, 40], 'veg'],
    ['orange', [180, 110, 40], 'turned'],
    ['red-brown', [120, 70, 60], 'turned'],
    ['pinkish bare canopy: blue over green, under red', [130, 110, 120], 'turned'],
    ['olive: red a little over green, dull', [118, 117, 100], 'veg'],
    ['khaki: red over green, hue over 50°, chroma under 25', [140, 137, 118], 'veg'],
    ['strong yellow-gold: hue over 50°, chroma 25', [150, 146, 125], 'turned'],
  ] as const)('%s', (_, [r, g, b], want) => {
    expect(one(r, g, b)).toEqual(counts(want));
    expect(reference([r, g, b])).toBe(want);
  });

  test('the boundaries: hue exactly 50° is not turned, a step under is; chroma 24 is not, 25 is; r = g never', () => {
    // 6·(g − b) = 5·(r − b) at (124, 120, 100), with chroma 24: exactly 50°, not under.
    expect(one(124, 120, 100).turned).toBe(0);
    expect(one(124, 119, 100).turned).toBe(1);
    // Over 50° (6·24 ≥ 5·25): chroma decides.
    expect(one(124, 123, 100).turned).toBe(0);
    expect(one(125, 124, 100).turned).toBe(1);
    // Red equal to green is never turned, however saturated.
    expect(one(200, 200, 60).turned).toBe(0);
    expect(one(201, 200, 60).turned).toBe(1);
    // The hue is linear in the sextant, 60° · (g − b) / (r − b): 6:5 is 60° · 5/6.
    expect(FOLIAGE_TURNED_HUE_DEGREES).toBe((60 * 5) / 6);
    expect(FOLIAGE_GOLD_CHROMA).toBe(25);
  });

  test('a trailing partial triple is ignored; an empty image counts nothing', () => {
    expect(foliagePixels(new Uint8Array([180, 110, 40, 60]))).toEqual({
      valid: 1,
      veg: 1,
      turned: 1,
    });
    expect(foliagePixels(new Uint8Array())).toEqual({ valid: 0, veg: 0, turned: 0 });
  });
});

describe('foliagePixels, as properties', () => {
  test("classes every one of the 16.7 million pixels exactly as the analyst's expression does", () => {
    // Exhaustive, one (r, g) row of 256 blues at a time: production's counts against hers.
    const row = new Uint8Array(256 * 3);
    for (let r = 0; r < 256; r++) {
      for (let g = 0; g < 256; g++) {
        const want = { valid: 0, veg: 0, turned: 0 };
        for (let b = 0; b < 256; b++) {
          row[b * 3] = r;
          row[b * 3 + 1] = g;
          row[b * 3 + 2] = b;
          const c = counts(reference([r, g, b]));
          want.valid += c.valid;
          want.veg += c.veg;
          want.turned += c.turned;
        }
        const got = foliagePixels(row);
        if (got.valid !== want.valid || got.veg !== want.veg || got.turned !== want.turned) {
          expect({ r, g, got }).toEqual({ r, g, got: want });
        }
      }
    }
    // ~0.3 s bare, ~5 s under coverage's instrumentation, several times that on a loaded runner.
  }, 120_000);

  test('a pixel with green at least red is never turned', () => {
    fc.assert(
      fc.property(pixel, ([r, g, b]) => {
        fc.pre(g >= r);
        expect(isTurnedPixel(r, g, b)).toBe(false);
        expect(one(r, g, b).turned).toBe(0);
      }),
      { numRuns: 5_000 },
    );
  });

  test('no frame scores lower than under the first measure, nor reads more turned', () => {
    const rank = { turned: 0, borderline: 1, green: 2, noVerdict: 3 } as const;
    fc.assert(
      fc.property(fc.array(pixel, { maxLength: 400 }), fc.nat(600), (a, pad) => {
        // Padded with green so a frame often has enough vegetation for a verdict.
        const rgb = px(
          ...a,
          ...Array.from({ length: pad }, () => [60, 100, 40] as [number, number, number]),
        );
        const now = foliagePixels(rgb);
        const before: FoliageScore = {
          valid: now.valid,
          veg: now.veg,
          turned: now.veg - oldGreen(rgb),
        };
        // Every pixel the first measure called green, this one doesn't call turned.
        expect(now.turned).toBeLessThanOrEqual(before.turned);
        const [s, t] = [greenShare(now), greenShare(before)];
        expect(s === null).toBe(t === null);
        if (s !== null) expect(s).toBeGreaterThanOrEqual(t as number);
        expect(rank[foliageVerdict(now)]).toBeGreaterThanOrEqual(rank[foliageVerdict(before)]);
      }),
      { numRuns: 500 },
    );
  });

  test('is a count: the order of the pixels never matters, and images add', () => {
    fc.assert(
      fc.property(
        fc.array(pixel, { maxLength: 60 }),
        fc.array(pixel, { maxLength: 60 }),
        (a, b) => {
          const whole = foliagePixels(px(...a, ...b));
          const sa = foliagePixels(px(...a));
          const sb = foliagePixels(px(...b));
          expect(whole).toEqual({
            valid: sa.valid + sb.valid,
            veg: sa.veg + sb.veg,
            turned: sa.turned + sb.turned,
          });
          expect(foliagePixels(px(...b, ...a))).toEqual(whole);
        },
      ),
    );
  });

  test('turned ≤ vegetation ≤ valid ≤ pixels', () => {
    fc.assert(
      fc.property(fc.array(pixel, { maxLength: 80 }), (a) => {
        const s = foliagePixels(px(...a));
        expect(s.turned).toBeLessThanOrEqual(s.veg);
        expect(s.veg).toBeLessThanOrEqual(s.valid);
        expect(s.valid).toBeLessThanOrEqual(a.length);
      }),
    );
  });

  test('the black past a frame edge changes nothing but the pixel count', () => {
    fc.assert(
      fc.property(fc.array(pixel, { maxLength: 60 }), fc.nat(40), (a, pad) => {
        const edge = Array.from({ length: pad }, () => [0, 0, 0] as [number, number, number]);
        expect(foliagePixels(px(...edge, ...a, ...edge))).toEqual(foliagePixels(px(...a)));
      }),
    );
  });
});

describe("the analyst's scores, on real thumbnails", () => {
  // `foliageFixture.json`: 300 real thumbnails of naip-20261127, 96 decoded pixels each, with the
  // analyst's own counts on those pixels and her full-frame counts and share (its `about` says how
  // it was built). The full-frame check over every cached thumbnail is recorded in B05 §2.1.4.
  const fixture = JSON.parse(
    readFileSync(join(import.meta.dirname, 'foliageFixture.json'), 'utf8'),
  ) as {
    frames: {
      id: string;
      px: string;
      sample: FoliageScore;
      full: FoliageScore;
      share: string | null;
    }[];
  };

  test('300 frames, every score band', () => {
    expect(fixture.frames).toHaveLength(300);
    const shares = fixture.frames.map((f) => (f.share === null ? null : Number(f.share)));
    expect(shares.filter((s) => s === null)).toHaveLength(20);
    for (const [lo, hi] of [
      [0, 0.2],
      [0.2, 0.4],
      [0.4, 0.6],
      [0.6, 0.7],
      [0.7, 1.01],
    ] as const) {
      expect(shares.filter((s) => s !== null && s >= lo && s < hi).length).toBeGreaterThanOrEqual(
        40,
      );
    }
  });

  test.each([0, 1])('her counts on each sample of real pixels, exactly (half %d)', (half) => {
    for (const f of fixture.frames.filter((_, i) => i % 2 === half)) {
      expect({ id: f.id, ...foliagePixels(new Uint8Array(Buffer.from(f.px, 'base64'))) }).toEqual({
        id: f.id,
        ...f.sample,
      });
    }
  });

  test('her share of each whole frame, to the last bit, and its verdict', () => {
    for (const f of fixture.frames) {
      const share = greenShare(f.full);
      expect({ id: f.id, share }).toEqual({
        id: f.id,
        share: f.share === null ? null : Number(f.share),
      });
      const want =
        f.share === null
          ? 'noVerdict'
          : Number(f.share) < 0.6
            ? 'turned'
            : Number(f.share) < 0.7
              ? 'borderline'
              : 'green';
      expect(foliageVerdict(f.full)).toBe(want);
    }
  });
});

const score = (valid: number, veg: number, turned: number): FoliageScore => ({
  valid,
  veg,
  turned,
});

describe('greenShare and the verdict', () => {
  test('too little vegetation has no verdict: under 200 pixels, or under a quarter of the valid', () => {
    expect(greenShare(score(400, FOLIAGE_MIN_VEG_PIXELS - 1, 0))).toBeNull();
    expect(greenShare(score(400, FOLIAGE_MIN_VEG_PIXELS, FOLIAGE_MIN_VEG_PIXELS))).toBe(0);
    expect(greenShare(score(1000, 249, 0))).toBeNull();
    expect(greenShare(score(1000, 250, 125))).toBe(0.5);
  });

  test.each([
    [401, 'turned'],
    [400, 'borderline'],
    [301, 'borderline'],
    [300, 'green'],
    [0, 'green'],
  ] as const)('%d turned of 1,000 is %s at 0.6', (turned, verdict) => {
    expect(foliageVerdict(score(1000, 1000, turned))).toBe(verdict);
  });

  test('unscored, or without enough vegetation, is never turned', () => {
    expect(foliageVerdict(null)).toBe('noVerdict');
    expect(foliageVerdict(undefined)).toBe('noVerdict');
    expect(foliageVerdict(score(1000, 100, 100))).toBe('noVerdict');
  });

  test('a threshold past the borderline band leaves no borderline', () => {
    expect(foliageVerdict(score(1000, 1000, 250), 0.8)).toBe('turned');
    expect(foliageVerdict(score(1000, 1000, 200), 0.8)).toBe('green');
  });

  test('the constants are the founder’s: 0.6, with 0.6–0.7 shown as borderline', () => {
    expect(FOLIAGE_TURNED_BELOW).toBe(0.6);
    expect(FOLIAGE_BORDERLINE_BELOW).toBe(0.7);
  });

  test('the verdict is monotone: more turned never reads as greener', () => {
    const rank = { turned: 0, borderline: 1, green: 2, noVerdict: 3 } as const;
    fc.assert(
      fc.property(fc.integer({ min: 200, max: 40_000 }), fc.nat(), fc.nat(), (veg, a, b) => {
        const lo = Math.min(a, b) % (veg + 1);
        const hi = Math.max(lo, Math.max(a, b) % (veg + 1));
        const v = (t: number) => rank[foliageVerdict(score(veg, veg, t))];
        expect(v(hi)).toBeLessThanOrEqual(v(lo));
      }),
    );
  });
});

describe('the score cache', () => {
  test("its file name carries the measure's version, so an old measure's scores are never read", () => {
    expect(FOLIAGE_MEASURE_VERSION).toBe(2);
    expect(foliageScoreCacheName()).toBe('foliage-scores-v2.json');
    expect(foliageScoreCacheName(1)).not.toBe(foliageScoreCacheName());
    // The first measure's cache had no version at all.
    expect(foliageScoreCacheName()).not.toBe('foliage-scores.json');
  });
});

describe('isFoliageScored', () => {
  test.each([
    ['2023-08-31', false],
    ['2023-09-01', true],
    ['2023-09-27', true],
    ['2023-10-02', true],
    ['2024-07-02', false],
  ])('%s: %s', (day, scored) => {
    expect(isFoliageScored(day)).toBe(scored);
  });
});
