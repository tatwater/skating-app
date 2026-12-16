import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

import { JPEG_QUALITY } from './decodeHeic';

/**
 * **The decoder's worker**, loaded as the browser loads it (its global scope stood in): sent a
 * HEIC's bytes, it answers the JPEG it saved on an `OffscreenCanvas` where it has one, else the
 * pixels, their buffer transferred; sent bytes that aren't one, `null`.
 * The real libheif decodes core's own HEIC fixture (found through core's entry, a declared
 * dependency, so the fixture is in this test's hash).
 */

const FIXTURES = join(
  dirname(createRequire(import.meta.url).resolve('@skating/core')),
  'imageClean/testing/fixtures',
);

type Scope = {
  onmessage: ((event: { data: ArrayBuffer }) => Promise<void>) | null;
  onunhandledrejection: ((event: { preventDefault: () => void }) => void) | null;
  postMessage: ReturnType<typeof vi.fn>;
};
const scope: Scope = { onmessage: null, onunhandledrejection: null, postMessage: vi.fn() };

beforeAll(async () => {
  vi.stubGlobal('self', scope);
  await import('./heic.worker');
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const bytesOf = (data: Uint8Array) =>
  data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;

const heicO6 = () => bytesOf(new Uint8Array(readFileSync(join(FIXTURES, 'heic-o6.heic'))));

test('with no OffscreenCanvas, a HEIC’s bytes come back as its pixels, upright, transferred', async () => {
  scope.postMessage.mockClear();
  await scope.onmessage?.({ data: heicO6() });
  const [answer, transfer] = scope.postMessage.mock.calls[0] as [
    { pixels: { width: number; height: number; data: Uint8ClampedArray } },
    ArrayBuffer[],
  ];
  expect(answer.pixels).toMatchObject({ width: 96, height: 128 });
  expect(transfer).toEqual([answer.pixels.data.buffer]);
});

test('with an OffscreenCanvas, the worker saves the JPEG itself; one that fails, the pixels', async () => {
  const saved: { width: number; height: number; options: unknown; put: number }[] = [];
  let fail = false;
  vi.stubGlobal(
    'ImageData',
    class {
      constructor(
        readonly data: Uint8ClampedArray,
        readonly width: number,
        readonly height: number,
      ) {}
    },
  );
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      put = 0;
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        return {
          putImageData: () => {
            this.put += 1;
          },
        };
      }
      async convertToBlob(options: unknown) {
        if (fail) throw new Error('encoder failed');
        saved.push({ width: this.width, height: this.height, options, put: this.put });
        return new Blob(['jpeg'], { type: 'image/jpeg' });
      }
    },
  );
  try {
    scope.postMessage.mockClear();
    await scope.onmessage?.({ data: heicO6() });
    const [answer, transfer] = scope.postMessage.mock.calls[0] as [{ jpeg: Blob }, unknown];
    expect(answer.jpeg.type).toBe('image/jpeg');
    expect(transfer).toBeUndefined();
    expect(saved).toEqual([
      { width: 96, height: 128, options: { type: 'image/jpeg', quality: JPEG_QUALITY }, put: 1 },
    ]);
    fail = true;
    scope.postMessage.mockClear();
    await scope.onmessage?.({ data: heicO6() });
    const [fallback] = scope.postMessage.mock.calls[0] as [{ pixels: { width: number } }];
    expect(fallback.pixels.width).toBe(96);
  } finally {
    vi.unstubAllGlobals();
    vi.stubGlobal('self', scope);
  }
});

test('bytes that aren’t a HEIC come back as null', async () => {
  scope.postMessage.mockClear();
  await scope.onmessage?.({ data: bytesOf(new Uint8Array([1, 2, 3, 4])) });
  expect(scope.postMessage).toHaveBeenCalledWith(null);
});

test('a decoder that throws comes back as null', async () => {
  scope.postMessage.mockClear();
  // Not an ArrayBuffer at all: the view over it throws before libheif sees it.
  await scope.onmessage?.({ data: Symbol('not bytes') as unknown as ArrayBuffer });
  expect(scope.postMessage).toHaveBeenCalledWith(null);
});

test('a promise rejected outside the decode (libheif’s own timer) answers null at once', () => {
  scope.postMessage.mockClear();
  const preventDefault = vi.fn();
  scope.onunhandledrejection?.({ preventDefault });
  expect(scope.postMessage).toHaveBeenCalledWith(null);
  expect(preventDefault).toHaveBeenCalled();
});
