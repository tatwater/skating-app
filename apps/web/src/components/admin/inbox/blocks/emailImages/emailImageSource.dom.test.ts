import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { browserDecode, browserTurn } from './emailImageSource';

/**
 * **The browser's draw and turn, as glue** (the image and canvas stood in — jsdom draws nothing; the
 * stories prove both in Chromium on real pixels): a decode that fails or draws nothing is `null`;
 * one that draws is its drawn size; a turn draws on a canvas of the upright size, under the
 * orientation's transform, saved as a PNG.
 */

/** What each fake image is drawn as, by its address. */
const sizes = new Map<string, { width: number; height: number } | 'broken'>();

class FakeImage {
  src = '';
  naturalWidth = 0;
  naturalHeight = 0;
  async decode() {
    const size = sizes.get(this.src);
    if (size === undefined || size === 'broken') throw new Error('EncodingError');
    this.naturalWidth = size.width;
    this.naturalHeight = size.height;
  }
}

type Ctx = { setTransform: ReturnType<typeof vi.fn>; drawImage: ReturnType<typeof vi.fn> };
let ctx: Ctx | null = null;
let canvas: { width: number; height: number; type: string | undefined } | null = null;

beforeEach(() => {
  sizes.clear();
  vi.stubGlobal('Image', FakeImage);
  ctx = { setTransform: vi.fn(), drawImage: vi.fn() };
  canvas = null;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    done: BlobCallback,
    type?: string,
  ) {
    canvas = { width: this.width, height: this.height, type };
    done(new Blob(['png'], { type: type ?? 'image/png' }));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('decode', () => {
  test('a drawn image is its drawn size; a broken one, or one of no size, null', async () => {
    sizes.set('blob:a', { width: 1600, height: 1200 });
    sizes.set('blob:b', 'broken');
    sizes.set('blob:c', { width: 0, height: 0 });
    expect(await browserDecode('blob:a')).toEqual({ width: 1600, height: 1200 });
    expect(await browserDecode('blob:b')).toBeNull();
    expect(await browserDecode('blob:c')).toBeNull();
  });
});

describe('turn', () => {
  test('a quarter turn draws on a canvas of the upright size, under its transform, as a PNG', async () => {
    // Stored 128 × 96, orientation 6: shown 96 × 128.
    sizes.set('blob:s', { width: 128, height: 96 });
    const out = await browserTurn('blob:s', 6);
    expect(out?.type).toBe('image/png');
    expect(canvas).toEqual({ width: 96, height: 128, type: 'image/png' });
    expect(ctx?.setTransform).toHaveBeenCalledTimes(1);
    expect(ctx?.drawImage).toHaveBeenCalledWith(expect.any(FakeImage), 0, 0);
  });

  test('an image that won’t draw, or no 2D canvas: null', async () => {
    sizes.set('blob:b', 'broken');
    expect(await browserTurn('blob:b', 6)).toBeNull();
    sizes.set('blob:s', { width: 128, height: 96 });
    ctx = null;
    expect(await browserTurn('blob:s', 6)).toBeNull();
  });
});
