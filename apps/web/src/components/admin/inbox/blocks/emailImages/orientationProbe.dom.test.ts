import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  browserDrawsOrientation,
  forgetOrientationProbes,
  probeOrientation,
} from './orientationProbe';

/**
 * **The orientation probe, as glue** (the image and canvas stood in; the stories run it in Chromium
 * on the real probes): the probe drawn black then white is "this browser applies it", white then
 * black is "it doesn't"; two alike (a canvas read back blank), a pixel in between, one that won't
 * decode, draws at another size or can't be read is `null`; its URL is let go every time; and a
 * format's definite answer is kept for the page's life, while one that couldn't tell is asked again.
 */

let size: { width: number; height: number } | 'broken' = { width: 2, height: 1 };
let decodes = 0;
class FakeImage {
  src = '';
  naturalWidth = 0;
  naturalHeight = 0;
  async decode() {
    decodes += 1;
    if (size === 'broken') throw new Error('EncodingError');
    this.naturalWidth = size.width;
    this.naturalHeight = size.height;
  }
}

type Rgb = readonly [number, number, number];
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** The two pixels the canvas reads back. */
let pixels: [Rgb, Rgb] = [BLACK, WHITE];
let ctx: object | null = null;
let made: string[] = [];
let revoked: string[] = [];

beforeEach(() => {
  forgetOrientationProbes();
  size = { width: 2, height: 1 };
  decodes = 0;
  made = [];
  revoked = [];
  vi.stubGlobal('Image', FakeImage);
  ctx = {
    drawImage: vi.fn(),
    getImageData: (_x: number, _y: number, w: number, h: number) => {
      if (w !== 2 || h !== 1) throw new Error('the probe reads both pixels');
      return { data: new Uint8ClampedArray([...pixels[0], 255, ...pixels[1], 255]) };
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as never);
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:probe/${++n}`;
    made.push(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
    revoked.push(url);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the probe', () => {
  test('black then white is applied, white then black is not; anything else can’t tell', async () => {
    for (const [read, answer] of [
      [[BLACK, WHITE], true],
      [
        [
          [30, 20, 40],
          [240, 236, 250],
        ],
        true,
      ],
      [[WHITE, BLACK], false],
      [
        [
          [240, 236, 250],
          [30, 20, 40],
        ],
        false,
      ],
      // A canvas that reads back blank (all black, or all white) is no answer, never "not applied".
      [[BLACK, BLACK], null],
      [[WHITE, WHITE], null],
      // A pixel in between, on either side.
      [[[128, 128, 128], WHITE], null],
      [[BLACK, [128, 128, 128]], null],
    ] as const) {
      pixels = [read[0], read[1]];
      expect(await probeOrientation('jpeg')).toBe(answer);
    }
    expect(revoked).toEqual(made);
  });

  test('a probe that won’t decode, draws at another size, or has no canvas: can’t tell', async () => {
    // Pixels that would answer, so only the failure says "can't tell".
    pixels = [WHITE, BLACK];
    size = 'broken';
    expect(await probeOrientation('webp')).toBeNull();
    size = { width: 1, height: 2 };
    expect(await probeOrientation('webp')).toBeNull();
    size = { width: 2, height: 2 };
    expect(await probeOrientation('webp')).toBeNull();
    size = { width: 2, height: 1 };
    ctx = null;
    expect(await probeOrientation('webp')).toBeNull();
    expect(revoked).toEqual(made);
  });

  test('a definite answer is kept per format for the page’s life', async () => {
    pixels = [WHITE, BLACK];
    expect(await browserDrawsOrientation('webp')).toBe(false);
    expect(await browserDrawsOrientation('webp')).toBe(false);
    expect(decodes).toBe(1);
    pixels = [BLACK, WHITE];
    expect(await browserDrawsOrientation('jpeg')).toBe(true);
    expect(decodes).toBe(2);
  });

  test('one that couldn’t tell, or failed, is asked again next time', async () => {
    pixels = [BLACK, BLACK];
    expect(await browserDrawsOrientation('png')).toBeNull();
    size = 'broken';
    expect(await browserDrawsOrientation('png')).toBeNull();
    size = { width: 2, height: 1 };
    pixels = [BLACK, WHITE];
    expect(await browserDrawsOrientation('png')).toBe(true);
    expect(await browserDrawsOrientation('png')).toBe(true);
    expect(decodes).toBe(3);
  });

  test('images asking while a probe is under way share it', async () => {
    pixels = [WHITE, BLACK];
    const [a, b] = await Promise.all([
      browserDrawsOrientation('webp'),
      browserDrawsOrientation('webp'),
    ]);
    expect([a, b]).toEqual([false, false]);
    expect(decodes).toBe(1);
  });
});
