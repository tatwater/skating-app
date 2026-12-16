import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { CONVERT_TIMEOUT_MS, convertHeic, forgetHeicQueue } from './convertHeic';
import { type HeicPixels, JPEG_QUALITY } from './decodeHeic';

/**
 * **The conversion's glue** (the worker stood in; the real decoder is `decodeHeic.test.ts`'s and
 * `heic.worker.test.ts`'s, the built worker in Chromium the stories'): the bytes go to a fresh worker,
 * transferred; a JPEG the worker saved is answered as it is, pixels it answered are saved on the
 * page's canvas without a copy; one conversion at a time; an abort ends a running worker at once and
 * keeps a waiting one from ever starting or reading its file; only a worker that can't be made (or no
 * WebAssembly) is `unsupported`; one whose script fails to load or errs, one that answers nothing, an
 * answer it couldn't read, or one that takes too long is `failed` — and every worker started is
 * ended.
 */

type FakeWorker = {
  onmessage: ((event: MessageEvent) => void) | null;
  onmessageerror: (() => void) | null;
  onerror: (() => void) | null;
  postMessage: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
};

const started: FakeWorker[] = [];
function start(): Worker {
  const worker: FakeWorker = {
    onmessage: null,
    onmessageerror: null,
    onerror: null,
    postMessage: vi.fn(),
    terminate: vi.fn(),
  };
  started.push(worker);
  return worker as unknown as Worker;
}

const heic = () => new Blob([new Uint8Array([0, 0, 0, 24])], { type: 'image/heic' });
const live = () => new AbortController().signal;
const PIXELS = (): HeicPixels => ({
  width: 2,
  height: 1,
  data: new Uint8ClampedArray(8).fill(255),
});

/** Waits until the `n`th worker has been sent its bytes (the blob is read first). */
async function sent(n = 1): Promise<FakeWorker> {
  await vi.waitFor(() => expect(started[n - 1]?.postMessage).toHaveBeenCalledTimes(1));
  return started[n - 1] as FakeWorker;
}

/**
 * What `p` has come to after a few turns, or `'pending'`: a conversion that nothing holds settles
 * within them (the real `setImmediate`, which the fake timers here leave alone).
 */
async function soon<T>(p: Promise<T>): Promise<T | 'pending'> {
  let got: T | 'pending' = 'pending';
  void p.then((value) => {
    got = value;
  });
  for (let turn = 0; turn < 5; turn++) await new Promise((r) => setImmediate(r));
  return got;
}

/** The page's saves, held unfinished: each one's canvas and the callback that would finish it. */
function holdSaves() {
  const held: { canvas: HTMLCanvasElement; finish: BlobCallback }[] = [];
  vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(function (
    this: HTMLCanvasElement,
    finish: BlobCallback,
  ) {
    held.push({ canvas: this, finish });
  });
  return held;
}

const drawn: { data: unknown; type: string | undefined; quality: unknown }[] = [];
beforeEach(() => {
  started.length = 0;
  drawn.length = 0;
  forgetHeicQueue();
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
  let put: unknown = null;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        putImageData: (image: { data: unknown }) => {
          put = image.data;
        },
      }) as never,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    done: BlobCallback,
    type?: string,
    quality?: unknown,
  ) {
    drawn.push({ data: put, type, quality });
    done(new Blob([`${this.width}x${this.height}`], { type: type ?? 'image/png' }));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('converting', () => {
  test('pixels from the worker are saved as a JPEG here, from their own buffer; the worker ends', async () => {
    const out = convertHeic(heic(), live(), start);
    const worker = await sent();
    const [bytes, transfer] = worker.postMessage.mock.calls[0] as [ArrayBuffer, ArrayBuffer[]];
    expect(bytes.byteLength).toBe(4);
    expect(transfer).toEqual([bytes]);
    const pixels = PIXELS();
    worker.onmessage?.({ data: { pixels } } as MessageEvent);
    const got = await out;
    if (!got.ok) throw new Error('not converted');
    expect(got.blob.type).toBe('image/jpeg');
    expect(await got.blob.text()).toBe('2x1');
    expect(drawn[0]?.quality).toBe(JPEG_QUALITY);
    // Not copied: the canvas is handed the very buffer the worker sent.
    expect(drawn[0]?.data).toBe(pixels.data);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  test('a JPEG the worker saved is answered as it is, nothing drawn here', async () => {
    const out = convertHeic(heic(), live(), start);
    const worker = await sent();
    const jpeg = new Blob(['jpeg'], { type: 'image/jpeg' });
    worker.onmessage?.({ data: { jpeg } } as MessageEvent);
    expect(await out).toEqual({ ok: true, blob: jpeg });
    expect(drawn).toEqual([]);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  test('a worker that answers nothing, or an answer it couldn’t read, is failed; ended either way', async () => {
    for (const fail of [
      (w: FakeWorker) => w.onmessage?.({ data: null } as MessageEvent),
      (w: FakeWorker) => w.onmessageerror?.(),
    ]) {
      started.length = 0;
      const out = convertHeic(heic(), live(), start);
      const worker = await sent();
      fail(worker);
      expect(await out).toEqual({ ok: false, why: 'failed' });
      expect(worker.terminate).toHaveBeenCalledTimes(1);
      // Let go of: nothing it says later is heard.
      expect([worker.onmessage, worker.onmessageerror, worker.onerror]).toEqual([null, null, null]);
    }
  });

  test('a worker whose script fails to load (a deploy renamed it), or errs before its answer: failed, never a browser that can’t', async () => {
    const out = convertHeic(heic(), live(), start);
    const worker = await sent();
    worker.onerror?.();
    expect(await out).toEqual({ ok: false, why: 'failed' });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    // The next conversion is still tried: each image's converter is its own.
    const next = convertHeic(heic(), live(), start);
    const second = await sent(2);
    second.onmessage?.({ data: null } as MessageEvent);
    expect(await next).toEqual({ ok: false, why: 'failed' });
  });

  test('no worker or no WebAssembly here: unsupported, and nothing started', async () => {
    expect(
      await convertHeic(heic(), live(), () => {
        throw new ReferenceError('Worker is not defined');
      }),
    ).toEqual({ ok: false, why: 'unsupported' });
    vi.stubGlobal('WebAssembly', undefined);
    expect(await convertHeic(heic(), live(), start)).toEqual({ ok: false, why: 'unsupported' });
    expect(started).toEqual([]);
  });

  test('a worker that takes too long is given up, and ended', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const out = convertHeic(heic(), live(), start);
    const worker = await sent();
    vi.advanceTimersByTime(CONVERT_TIMEOUT_MS - 1_000);
    expect(worker.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(await out).toEqual({ ok: false, why: 'failed' });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    // An answer after the deadline changes nothing.
    worker.onmessage?.({ data: { pixels: PIXELS() } } as MessageEvent);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  test('no 2D canvas here for the page’s save: failed', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    const out = convertHeic(heic(), live(), start);
    const worker = await sent();
    worker.onmessage?.({ data: { pixels: PIXELS() } } as MessageEvent);
    expect(await out).toEqual({ ok: false, why: 'failed' });
  });
});

describe('one at a time, and an abort', () => {
  test('five asked at once start one worker, then the next when it ends', async () => {
    const outs = Array.from({ length: 5 }, () => convertHeic(heic(), live(), start));
    const first = await sent(1);
    expect(started).toHaveLength(1);
    first.onmessage?.({ data: null } as MessageEvent);
    const second = await sent(2);
    expect(started).toHaveLength(2);
    second.onmessage?.({ data: null } as MessageEvent);
    for (let n = 3; n <= 5; n++) (await sent(n)).onmessage?.({ data: null } as MessageEvent);
    expect(await Promise.all(outs)).toHaveLength(5);
    expect(started).toHaveLength(5);
  });

  test('aborted while converting: its worker ends at once', async () => {
    const abort = new AbortController();
    const out = convertHeic(heic(), abort.signal, start);
    const worker = await sent();
    abort.abort();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(await out).toEqual({ ok: false, why: 'failed' });
  });

  test('aborted while waiting its turn: it never starts, never reads its file, and the next one does', async () => {
    const waiting = new AbortController();
    const first = convertHeic(heic(), live(), start);
    const unread = heic();
    const read = vi.spyOn(unread, 'arrayBuffer');
    const second = convertHeic(unread, waiting.signal, start);
    const third = convertHeic(heic(), live(), start);
    const running = await sent(1);
    waiting.abort();
    running.onmessage?.({ data: null } as MessageEvent);
    await first;
    expect(await second).toEqual({ ok: false, why: 'failed' });
    (await sent(2)).onmessage?.({ data: null } as MessageEvent);
    await third;
    // Two workers in all: the aborted one never had one, nor read its file.
    expect(started).toHaveLength(2);
    expect(read).not.toHaveBeenCalled();
  });

  test('aborted during the page’s save: failed at once, and the next conversion starts', async () => {
    const held = holdSaves();
    const abort = new AbortController();
    const out = convertHeic(heic(), abort.signal, start);
    (await sent(1)).onmessage?.({ data: { pixels: PIXELS() } } as MessageEvent);
    await vi.waitFor(() => expect(held).toHaveLength(1));
    expect(await soon(out)).toBe('pending');
    abort.abort();
    // Not waiting on the save: a save that never finishes can't hold the queue.
    expect(await soon(out)).toEqual({ ok: false, why: 'failed' });
    const next = convertHeic(heic(), live(), start);
    (await sent(2)).onmessage?.({ data: null } as MessageEvent);
    expect(await next).toEqual({ ok: false, why: 'failed' });
  });

  test('an abort in the same turn as the worker’s answer: failed, and nothing is drawn', async () => {
    const abort = new AbortController();
    const out = convertHeic(heic(), abort.signal, start);
    (await sent(1)).onmessage?.({ data: { pixels: PIXELS() } } as MessageEvent);
    abort.abort();
    expect(await out).toEqual({ ok: false, why: 'failed' });
    expect(drawn).toEqual([]);
  });

  test('the deadline holds through the page’s save, and the next conversion starts', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const held = holdSaves();
    const out = convertHeic(heic(), live(), start);
    const worker = await sent(1);
    vi.advanceTimersByTime(CONVERT_TIMEOUT_MS - 1_000);
    worker.onmessage?.({ data: { pixels: PIXELS() } } as MessageEvent);
    // Waited by turns: `vi.waitFor` would move the fake clock. (`sent` may have moved it a little,
    // so the margins on either side of the deadline are wide.)
    expect(await soon(out)).toBe('pending');
    expect(held).toHaveLength(1);
    vi.advanceTimersByTime(900);
    expect(await soon(out)).toBe('pending');
    vi.advanceTimersByTime(100);
    expect(await soon(out)).toEqual({ ok: false, why: 'failed' });
    const next = convertHeic(heic(), live(), start);
    (await sent(2)).onmessage?.({ data: null } as MessageEvent);
    expect(await next).toEqual({ ok: false, why: 'failed' });
  });

  test('a save that finishes after an abort is dropped, and leaves nothing behind', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const held = holdSaves();
    const abort = new AbortController();
    const listening = vi.spyOn(abort.signal, 'addEventListener');
    const unlistening = vi.spyOn(abort.signal, 'removeEventListener');
    const urls = vi.spyOn(URL, 'createObjectURL');
    const out = convertHeic(heic(), abort.signal, start);
    (await sent(1)).onmessage?.({ data: { pixels: PIXELS() } } as MessageEvent);
    expect(await soon(out)).toBe('pending');
    const [save] = held as [(typeof held)[number]];
    expect([save.canvas.width, save.canvas.height]).toEqual([2, 1]);
    abort.abort();
    expect(await soon(out)).toEqual({ ok: false, why: 'failed' });
    // The save finishes late: its JPEG is never answered, nor made a URL.
    save.finish(new Blob(['late'], { type: 'image/jpeg' }));
    expect(await out).toEqual({ ok: false, why: 'failed' });
    expect(urls).not.toHaveBeenCalled();
    // Its canvas is let go, the deadline is cleared, and nothing listens to the signal.
    expect([save.canvas.width, save.canvas.height]).toEqual([0, 0]);
    expect(vi.getTimerCount()).toBe(0);
    expect(unlistening.mock.calls.map(([, fn]) => fn)).toEqual(
      listening.mock.calls.map(([, fn]) => fn),
    );
  });

  test('a conversion that ends leaves no deadline and no listener behind, its canvas let go', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const held = holdSaves();
    const abort = new AbortController();
    const listening = vi.spyOn(abort.signal, 'addEventListener');
    const unlistening = vi.spyOn(abort.signal, 'removeEventListener');
    const out = convertHeic(heic(), abort.signal, start);
    (await sent(1)).onmessage?.({ data: { pixels: PIXELS() } } as MessageEvent);
    expect(await soon(out)).toBe('pending');
    const [save] = held as [(typeof held)[number]];
    const jpeg = new Blob(['jpeg'], { type: 'image/jpeg' });
    save.finish(jpeg);
    expect(await out).toEqual({ ok: true, blob: jpeg });
    expect([save.canvas.width, save.canvas.height]).toEqual([0, 0]);
    expect(vi.getTimerCount()).toBe(0);
    expect(listening).toHaveBeenCalled();
    expect(unlistening.mock.calls.map(([, fn]) => fn)).toEqual(
      listening.mock.calls.map(([, fn]) => fn),
    );
  });

  test('aborted while its file is read: no worker is started, and the next conversion is', async () => {
    const abort = new AbortController();
    const blob = heic();
    const read = blob.arrayBuffer.bind(blob);
    blob.arrayBuffer = async () => {
      const bytes = await read();
      abort.abort();
      return bytes;
    };
    // Bounded by turns, so a worker started by mistake fails this at once rather than at the timeout.
    expect(await soon(convertHeic(blob, abort.signal, start))).toEqual({
      ok: false,
      why: 'failed',
    });
    expect(started).toEqual([]);
    const next = convertHeic(heic(), live(), start);
    (await sent(1)).onmessage?.({ data: null } as MessageEvent);
    expect(await next).toEqual({ ok: false, why: 'failed' });
  });

  test('aborted before it was asked: no worker is started', async () => {
    const abort = new AbortController();
    abort.abort();
    expect(await convertHeic(heic(), abort.signal, start)).toEqual({ ok: false, why: 'failed' });
    expect(started).toEqual([]);
  });
});
