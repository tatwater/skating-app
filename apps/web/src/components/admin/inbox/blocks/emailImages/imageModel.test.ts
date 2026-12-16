import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { IMAGE_WORDS } from './imageFixtures';
import { MAX_HEIC_PIXELS, MAX_SHOWN_PIXELS, MAX_SHOWN_PIXELS_TOGETHER } from './imageLimits';
import {
  downloadNameOf,
  type EmailImage,
  imageFactsWords,
  imagesOf,
  isKnownImageType,
  MAX_RATIO,
  mustTurn,
  pendingWords,
  pixelsOf,
  showRefusal,
  TILE,
  takenWords,
  tileBox,
  uprightTransform,
} from './imageModel';

const image = (over: Partial<EmailImage> = {}): EmailImage =>
  ({
    imageId: 'img_1',
    type: 'jpeg',
    bytes: 2_202_010,
    name: 'shore.jpg',
    width: 40,
    height: 30,
    orientation: 1,
    ...over,
  }) as EmailImage;

describe('the name a download is saved under', () => {
  test('its extension is forced from the stored type, whatever name the server sent', () => {
    expect(downloadNameOf({ name: 'shore.jpg', type: 'jpeg' })).toBe('shore.jpg');
    expect(downloadNameOf({ name: 'shore.html', type: 'jpeg' })).toBe('shore.jpg');
    expect(downloadNameOf({ name: 'pond', type: 'png' })).toBe('pond.png');
    expect(downloadNameOf({ name: 'ice.svg', type: 'webp' })).toBe('ice.webp');
    expect(downloadNameOf({ name: 'cove.HEIC', type: 'heic' })).toBe('cove.heic');
    // A name with a reversing override reads as typed; nothing is left, it is `image`.
    expect(downloadNameOf({ name: 'gpj.\u202Eexe', type: 'jpeg' })).toBe('gpj.jpg');
    expect(downloadNameOf({ name: '', type: 'png' })).toBe('image.png');
  });

  test('a type this build doesn’t know saves as plain bytes', () => {
    // A newer server's type, which this build's types don't name.
    const NEWER = 'avif' as EmailImage['type'];
    expect(downloadNameOf({ name: 'new.avif', type: NEWER })).toBe('new.bin');
    expect(downloadNameOf({ name: 'page.html', type: NEWER })).toBe('page.bin');
    expect(downloadNameOf({ name: '', type: NEWER })).toBe('image.bin');
  });
});

describe('a message’s images', () => {
  test('as served, and pending as a count', () => {
    const one = image();
    expect(imagesOf({ images: [one], imagesPending: 2 })).toEqual({ images: [one], pending: 2 });
  });

  test('a server one deploy older serves neither: none, and nothing pending', () => {
    expect(imagesOf({})).toEqual({ images: [], pending: 0 });
  });

  test('a pending count that isn’t a whole positive number is none', () => {
    for (const imagesPending of [0, -1, 1.5, Number.NaN]) {
      expect(imagesOf({ images: [], imagesPending }).pending).toBe(0);
    }
  });
});

describe('the words beside an image, in the inbox’s own words', () => {
  test('its type as the inbox says it, then its size', () => {
    expect(imageFactsWords({ type: 'jpeg', bytes: 2_202_010 }, IMAGE_WORDS)).toBe('JPEG, 2.1 MB');
    expect(imageFactsWords({ type: 'png', bytes: 412 }, IMAGE_WORDS)).toBe('PNG, 412 B');
    expect(imageFactsWords({ type: 'webp', bytes: 88_000 }, IMAGE_WORDS)).toBe('WebP, 85.9 KB');
    expect(imageFactsWords({ type: 'heic', bytes: 1024 }, IMAGE_WORDS)).toBe('HEIC, 1.0 KB');
  });

  test('a type this build doesn’t know (a newer server’s): its size alone', () => {
    const newer = { type: 'avif', bytes: 2_202_010 } as unknown as EmailImage;
    expect(imageFactsWords(newer, IMAGE_WORDS)).toBe('2.1 MB');
    expect(isKnownImageType('avif')).toBe(false);
    for (const type of ['jpeg', 'png', 'webp', 'heic']) expect(isKnownImageType(type)).toBe(true);
  });

  test('when its file says it was taken: the camera’s clock as written, and its offset when known', () => {
    const at = (takenAt: EmailImage['takenAt']) => takenWords({ takenAt }, IMAGE_WORDS);
    expect(at({ local: '2026-12-03T14:14:00', offsetMinutes: -300 })).toBe(
      'Shot 3 Dec 2026, 14:14 UTC\u22125, by its camera',
    );
    expect(at({ local: '2026-12-03T14:14:00', offsetMinutes: 0 })).toBe(
      'Shot 3 Dec 2026, 14:14 UTC, by its camera',
    );
    expect(at({ local: '2026-12-03T14:14:00' })).toBe('Shot 3 Dec 2026, 14:14, by its camera');
    // A reading a newer server shaped some other way is said as it came, never guessed at.
    expect(at({ local: '2026-12-03' })).toBe('Shot 2026-12-03, by its camera');
    expect(takenWords({}, IMAGE_WORDS)).toBeNull();
  });

  test('how many are still being brought in, or nothing', () => {
    expect(pendingWords(0, IMAGE_WORDS)).toBeNull();
    expect(pendingWords(1, IMAGE_WORDS)).toBe('1 image is still on its way.');
    expect(pendingWords(3, IMAGE_WORDS)).toBe('3 images are still on their way.');
  });
});

describe('the box an image is drawn in', () => {
  test('its own shape, as large as the tile allows', () => {
    expect(tileBox(4000, 3000)).toEqual({ width: 128, height: 96 });
    expect(tileBox(3000, 4000)).toEqual({ width: 72, height: 96 });
    expect(tileBox(100, 100)).toEqual({ width: 96, height: 96 });
    expect(tileBox(1920, 1080)).toEqual({ width: 128, height: 72 });
  });

  test('a panorama is held at 3 : 1 and a sliver at 1 : 3, never a line', () => {
    expect(tileBox(12_000, 1000)).toEqual({ width: 128, height: 43 });
    expect(tileBox(16, 16_000)).toEqual({ width: 32, height: 96 });
  });

  test('a shape the server couldn’t read is drawn square', () => {
    expect(tileBox(0, 50)).toEqual({ width: 96, height: 96 });
    expect(tileBox(50, 0)).toEqual({ width: 96, height: 96 });
  });

  test('any shape fits the tile, its ratio within bounds', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 100_000 }),
        (w, h) => {
          const box = tileBox(w, h);
          expect(box.width).toBeLessThanOrEqual(TILE.width);
          expect(box.height).toBeLessThanOrEqual(TILE.height);
          // One side always fills the tile.
          expect(box.width === TILE.width || box.height === TILE.height).toBe(true);
          const ratio = box.width / box.height;
          expect(ratio).toBeLessThanOrEqual(MAX_RATIO + 0.05);
          expect(ratio).toBeGreaterThanOrEqual(1 / MAX_RATIO - 0.05);
        },
      ),
    );
  });
});

describe('whether a drawn image must be turned upright', () => {
  test('any orientation but upright, squares too, where the browser draws the format without it', () => {
    for (const orientation of [2, 3, 4, 5, 6, 7, 8])
      expect(mustTurn(orientation, false)).toBe(true);
  });

  test('never where the browser draws it, or where its probe couldn’t tell', () => {
    for (const orientation of [2, 3, 4, 5, 6, 7, 8]) {
      expect(mustTurn(orientation, true)).toBe(false);
      expect(mustTurn(orientation, null)).toBe(false);
    }
  });

  test('upright, outside 1 to 8, or from a server one deploy older (none served): never', () => {
    for (const orientation of [1, 0, 9, -1, 2.5, Number.NaN, undefined]) {
      expect(mustTurn(orientation, false)).toBe(false);
    }
  });
});

describe('the upright transform', () => {
  /** Where the transform sends a stored point. */
  const apply = (
    [a, b, c, d, e, f]: readonly [number, number, number, number, number, number],
    x: number,
    y: number,
  ) => [a * x + c * y + e, b * x + d * y + f];
  // Stored 4 × 2: where its top-left and top-right corners land, for each EXIF orientation.
  const cases: Record<number, { size: [number, number]; topLeft: number[]; topRight: number[] }> = {
    1: { size: [4, 2], topLeft: [0, 0], topRight: [4, 0] },
    2: { size: [4, 2], topLeft: [4, 0], topRight: [0, 0] },
    3: { size: [4, 2], topLeft: [4, 2], topRight: [0, 2] },
    4: { size: [4, 2], topLeft: [0, 2], topRight: [4, 2] },
    5: { size: [2, 4], topLeft: [0, 0], topRight: [0, 4] },
    6: { size: [2, 4], topLeft: [2, 0], topRight: [2, 4] },
    7: { size: [2, 4], topLeft: [2, 4], topRight: [2, 0] },
    8: { size: [2, 4], topLeft: [0, 4], topRight: [0, 0] },
  };

  test.each(Object.entries(cases))('orientation %s', (o, want) => {
    const { width, height, transform } = uprightTransform(Number(o), 4, 2);
    expect([width, height]).toEqual(want.size);
    expect(apply(transform, 0, 0)).toEqual(want.topLeft);
    expect(apply(transform, 4, 0)).toEqual(want.topRight);
  });

  test('an orientation outside 1 to 8 is upright', () => {
    expect(uprightTransform(0, 4, 2)).toEqual(uprightTransform(1, 4, 2));
    expect(uprightTransform(9, 4, 2)).toEqual(uprightTransform(1, 4, 2));
  });

  test('every orientation lands the whole image on its canvas', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 1, max: 50 }),
        fc.integer({ min: 1, max: 50 }),
        (o, w, h) => {
          const { width, height, transform } = uprightTransform(o, w, h);
          for (const [x, y] of [
            [0, 0],
            [w, 0],
            [0, h],
            [w, h],
          ] as const) {
            const [px, py] = apply(transform, x, y);
            expect(px).toBeGreaterThanOrEqual(0);
            expect(py).toBeGreaterThanOrEqual(0);
            expect(px).toBeLessThanOrEqual(width);
            expect(py).toBeLessThanOrEqual(height);
          }
        },
      ),
    );
  });
});

describe('the drawing budget', () => {
  test('the numbers, as the settings block gives them', () => {
    expect([MAX_SHOWN_PIXELS, MAX_SHOWN_PIXELS_TOGETHER, MAX_HEIC_PIXELS]).toEqual([
      64_000_000, 256_000_000, 50_000_000,
    ]);
    // The shapes it was set for fit one image's budget: an iPhone panorama and a Pixel's 50 MP.
    for (const [width, height] of [
      [16_382, 3_856],
      [8_160, 6_144],
    ] as const) {
      expect(showRefusal({ width, height }, 0)).toBeNull();
    }
    // Five of the Pixel's, or twenty 12-megapixel photos, fit together.
    expect(5 * 8_160 * 6_144).toBeLessThanOrEqual(MAX_SHOWN_PIXELS_TOGETHER);
    expect(20 * 4_032 * 3_024).toBeLessThanOrEqual(MAX_SHOWN_PIXELS_TOGETHER);
  });

  test('one image: at the budget it may be shown, a pixel past it is too large', () => {
    expect(showRefusal({ width: 8_000, height: 8_000 }, 0)).toBeNull();
    expect(showRefusal({ width: 1, height: MAX_SHOWN_PIXELS + 1 }, 0)).toBe('tooLarge');
    // Too large alone is too large whatever is open.
    expect(showRefusal({ width: 1, height: MAX_SHOWN_PIXELS + 1 }, MAX_SHOWN_PIXELS_TOGETHER)).toBe(
      'tooLarge',
    );
  });

  test('together: up to the budget it may be shown, a pixel past it is too many', () => {
    const one = { width: 1_000, height: 1_000 };
    expect(showRefusal(one, MAX_SHOWN_PIXELS_TOGETHER - 1_000_000)).toBeNull();
    expect(showRefusal(one, MAX_SHOWN_PIXELS_TOGETHER - 999_999)).toBe('tooMany');
  });

  test('a stored size that isn’t two positive integers counts as no size, and is too large', () => {
    for (const [width, height] of [
      [0, 10],
      [10, 0],
      [-4, 10],
      [1.5, 10],
      [Number.NaN, 10],
      [Number.POSITIVE_INFINITY, 1],
    ]) {
      expect(pixelsOf({ width: width as number, height: height as number })).toBeNull();
      expect(showRefusal({ width: width as number, height: height as number }, 0)).toBe('tooLarge');
    }
    expect(pixelsOf({ width: 4, height: 3 })).toBe(12);
  });
});
