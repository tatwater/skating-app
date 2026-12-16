import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { cleanImage } from '@skating/core';
import factory, { type LibHeif } from 'libheif-js/libheif-wasm/libheif-bundle.mjs';
import { describe, expect, test } from 'vitest';

import { MAX_HEIC_PIXELS } from '../imageLimits';
import { decodeHeic } from './decodeHeic';

/**
 * The browser's HEIC conversion decodes with the real libheif (the wasm bundle the worker loads),
 * over core's own HEIC fixtures — each stored 128 × 96, one with a quarter turn in its container.
 * Found through core's entry, a declared dependency, so the fixtures are in this test's hash.
 */
const FIXTURES = join(
  dirname(createRequire(import.meta.url).resolve('@skating/core')),
  'imageClean/testing/fixtures',
);
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));

describe('the real decoder', () => {
  const lib = factory();

  test('an upright HEIC decodes at its stored size, every pixel filled', async () => {
    const pixels = await decodeHeic(lib, fixture('heic-o1.heic'));
    expect(pixels).toMatchObject({ width: 128, height: 96 });
    expect(pixels?.data).toHaveLength(128 * 96 * 4);
  });

  test('a HEIC turned a quarter decodes upright: 96 wide and 128 high', async () => {
    const pixels = await decodeHeic(lib, fixture('heic-o6.heic'));
    expect(pixels).toMatchObject({ width: 96, height: 128 });
    expect(pixels?.data).toHaveLength(96 * 128 * 4);
  });

  test('what core’s cleaner keeps of each decodes the same: the turn kept in its container, the EXIF gone', async () => {
    for (const [name, size] of [
      ['heic-o1.heic', { width: 128, height: 96 }],
      ['heic-o6.heic', { width: 96, height: 128 }],
    ] as const) {
      const cleaned = cleanImage(fixture(name));
      if (!cleaned.ok) throw new Error(`${name}: ${cleaned.why} ${cleaned.detail}`);
      expect(cleaned.type).toBe('heic');
      // The server's shown size (a turn of 5 to 8 swaps the stored two) is what the decoder draws.
      const swapped = cleaned.orientation >= 5;
      expect({
        width: swapped ? cleaned.height : cleaned.width,
        height: swapped ? cleaned.width : cleaned.height,
      }).toEqual(size);
      const pixels = await decodeHeic(lib, cleaned.bytes);
      expect(pixels, name).toMatchObject(size);
      expect(pixels?.data).toHaveLength(size.width * size.height * 4);
    }
  });

  test('bytes that are not a HEIC decode to nothing', async () => {
    expect(await decodeHeic(lib, new Uint8Array([1, 2, 3, 4]))).toBeNull();
    expect(await decodeHeic(lib, fixture('jpeg-baseline-o1.jpg'))).toBeNull();
  });
});

/** A stand-in libheif, so each way a decode can fail is driven on its own. */
function fakeLib(
  images: { width: number; height: number; fill?: 'ok' | 'null' | 'throw' }[] | 'throw',
) {
  const freed: number[] = [];
  const lib = {
    HeifDecoder: class {
      decode() {
        if (images === 'throw') throw new Error('not a HEIF');
        return images.map((im, i) => ({
          get_width: () => im.width,
          get_height: () => im.height,
          display: (
            target: { data: Uint8ClampedArray; width: number; height: number },
            done: (filled: typeof target | null) => void,
          ) => {
            if (im.fill === 'throw') throw new Error('display failed');
            done(im.fill === 'null' ? null : target);
          },
          free: () => freed.push(i),
        }));
      }
    },
  } as unknown as LibHeif;
  return { lib, freed };
}

describe('each way a decode fails is no pixels, and every image is freed', () => {
  test('libheif refuses the bytes', async () => {
    const { lib, freed } = fakeLib('throw');
    expect(await decodeHeic(lib, new Uint8Array(1))).toBeNull();
    expect(freed).toEqual([]);
  });

  test('it holds no image', async () => {
    const { lib } = fakeLib([]);
    expect(await decodeHeic(lib, new Uint8Array(1))).toBeNull();
  });

  test('its image has no size, or more pixels than a conversion decodes', async () => {
    for (const size of [
      { width: 0, height: 10 },
      { width: 10, height: 0 },
      { width: MAX_HEIC_PIXELS, height: 2 },
    ]) {
      const { lib, freed } = fakeLib([size]);
      expect(await decodeHeic(lib, new Uint8Array(1))).toBeNull();
      expect(freed).toEqual([0]);
    }
  });

  test('its pixels can’t be drawn', async () => {
    for (const fill of ['null', 'throw'] as const) {
      const { lib, freed } = fakeLib([{ width: 2, height: 2, fill }]);
      expect(await decodeHeic(lib, new Uint8Array(1))).toBeNull();
      expect(freed).toEqual([0]);
    }
  });

  test('it holds more than one top-level image: none is drawn, and every one is freed', async () => {
    const { lib, freed } = fakeLib([
      { width: 2, height: 3 },
      { width: 9, height: 9 },
    ]);
    expect(await decodeHeic(lib, new Uint8Array(1))).toBeNull();
    expect(freed).toEqual([0, 1]);
    // Its one image alone is drawn.
    const one = fakeLib([{ width: 2, height: 3 }]);
    const pixels = await decodeHeic(one.lib, new Uint8Array(1));
    expect(pixels).toMatchObject({ width: 2, height: 3 });
    expect(pixels?.data).toHaveLength(2 * 3 * 4);
    expect(one.freed).toEqual([0]);
  });
});
