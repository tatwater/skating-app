import type { HeicConversion } from '../emailImageSource';
import { type HeicPixels, JPEG_QUALITY, type WorkerAnswer } from './decodeHeic';

/** How long a conversion may take before it is given up (a large photo decodes in a few seconds). */
export const CONVERT_TIMEOUT_MS = 30_000;

/**
 * **A HEIC converted in the browser, for one that can't draw it** — loaded by a dynamic `import()` only
 * when a HEIC failed to draw (`emailImageSource.lazyConvertHeic`). Its decoder runs in a worker of its
 * own (`heic.worker.ts`, libheif's wasm inside it), which also saves the JPEG where the browser has
 * `OffscreenCanvas`; where it doesn't, the worker answers the pixels and they are saved on a canvas
 * here.
 *
 * - **One at a time.** A conversion waits for the one before it to end (Show all on five HEICs starts
 *   one worker, then the next), so five large photos never decode at once.
 * - **Aborted by `signal`**: one converting has its worker ended at once; one still waiting never
 *   starts, nor reads its file. The abort and the deadline hold through the page's save as well, so a
 *   save that never finishes can't keep the next conversion waiting; a save that finishes after
 *   either is dropped.
 * - `unsupported` — this browser can't convert at all: it has no workers or no WebAssembly, or a
 *   worker won't be made (`new Worker` throws). Nothing else says so, since those words tell staff
 *   that no HEIC will show here.
 * - `failed` for everything else: a file it couldn't decode, an answer that couldn't be read
 *   (`messageerror`), an abort, the deadline, and a worker's `error` event. That one is most often a
 *   tab open across a deploy asking for a worker file the new build named differently (a 404), and
 *   the browser converts fine once the page is reloaded; so it is never said as a browser that can't.
 */
export function convertHeic(
  blob: Blob,
  signal: AbortSignal,
  start: () => Worker = () =>
    new Worker(new URL('./heic.worker.ts', import.meta.url), { type: 'module' }),
): Promise<HeicConversion> {
  const run = queue.then(() => convertNow(blob, signal, start));
  // The next waits for this one to end, however it ends.
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

const FAILED: HeicConversion = { ok: false, why: 'failed' };
const UNSUPPORTED: HeicConversion = { ok: false, why: 'unsupported' };

/** The conversion before this one: a new one starts only when it has ended. */
let queue: Promise<void> = Promise.resolve();

async function convertNow(
  blob: Blob,
  signal: AbortSignal,
  start: () => Worker,
): Promise<HeicConversion> {
  if (typeof WebAssembly === 'undefined') return UNSUPPORTED;
  // Aborted while it waited its turn: its file is never read.
  if (signal.aborted) return FAILED;
  let bytes: ArrayBuffer;
  try {
    bytes = await blob.arrayBuffer();
  } catch {
    return FAILED;
  }
  const end = untilEnded(signal);
  try {
    const answer = await decodeInWorker(bytes, end.signal, start);
    if (answer === 'unsupported') return UNSUPPORTED;
    if (answer === null) return FAILED;
    if ('jpeg' in answer) return { ok: true, blob: answer.jpeg };
    const jpeg = await toJpeg(answer.pixels, end.signal);
    return jpeg === null ? FAILED : { ok: true, blob: jpeg };
  } finally {
    end.release();
  }
}

/**
 * **One end for a whole conversion**: aborted by `signal` or by the deadline
 * ({@link CONVERT_TIMEOUT_MS}), whichever comes first, through the decode and the page's save
 * alike. `release` stops both watching once the conversion has ended.
 */
function untilEnded(signal: AbortSignal): { signal: AbortSignal; release: () => void } {
  const stop = new AbortController();
  // Aborted already (a Hide while its file was read): ended from the start, so no worker is made.
  if (signal.aborted) stop.abort();
  const end = () => stop.abort();
  const timer = setTimeout(end, CONVERT_TIMEOUT_MS);
  signal.addEventListener('abort', end, { once: true });
  return {
    signal: stop.signal,
    release: () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', end);
    },
  };
}

/**
 * Sends the bytes to a fresh worker and waits for its answer; the worker ends however this ends —
 * its answer, an answer it couldn't read, an error, or `signal` (an abort or the deadline), whichever
 * comes first. Only a worker that can't be made is `unsupported`.
 */
function decodeInWorker(
  bytes: ArrayBuffer,
  signal: AbortSignal,
  start: () => Worker,
): Promise<WorkerAnswer | 'unsupported'> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(null);
      return;
    }
    let worker: Worker;
    try {
      worker = start();
    } catch {
      resolve('unsupported');
      return;
    }
    const done = (answer: WorkerAnswer | 'unsupported') => {
      signal.removeEventListener('abort', aborted);
      worker.onmessage = null;
      worker.onmessageerror = null;
      worker.onerror = null;
      worker.terminate();
      resolve(answer);
    };
    const aborted = () => done(null);
    signal.addEventListener('abort', aborted, { once: true });
    worker.onmessage = (event: MessageEvent<WorkerAnswer>) => done(event.data ?? null);
    // An answer that arrived but couldn't be read: this file's conversion failed.
    worker.onmessageerror = () => done(null);
    // Its script didn't load (a deploy renamed it), or it threw outside the decode: this file's
    // conversion failed, never a browser that can't convert.
    worker.onerror = () => done(null);
    worker.postMessage(bytes, [bytes]);
  });
}

/**
 * The pixels on a canvas, saved as a JPEG (a photo, so its file stays small); `null` once `signal`
 * ends it (an abort or the deadline), at once, without waiting for the save. A save that finishes
 * after that is dropped: its JPEG is never answered, so nothing is made of it. Once the save has
 * begun, the canvas is let go (sized to nothing, freeing its pixels) however it ends.
 */
function toJpeg({ width, height, data }: HeicPixels, signal: AbortSignal): Promise<Blob | null> {
  if (signal.aborted) return Promise.resolve(null);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return Promise.resolve(null);
  ctx.putImageData(new ImageData(data, width, height), 0, 0);
  return new Promise((resolve) => {
    // The first of the save and the end wins; each step here is harmless twice.
    const finish = (out: Blob | null) => {
      signal.removeEventListener('abort', ended);
      canvas.width = 0;
      canvas.height = 0;
      resolve(out);
    };
    const ended = () => finish(null);
    signal.addEventListener('abort', ended, { once: true });
    canvas.toBlob(finish, 'image/jpeg', JPEG_QUALITY);
  });
}

/** Tests only: a fresh queue (one a test left waiting never holds the next). */
export function forgetHeicQueue(): void {
  queue = Promise.resolve();
}
