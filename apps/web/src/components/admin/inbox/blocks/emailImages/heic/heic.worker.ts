import factory from 'libheif-js/libheif-wasm/libheif-bundle.mjs';

import { decodeHeic, type HeicPixels, JPEG_QUALITY, type WorkerAnswer } from './decodeHeic';

/**
 * **The HEIC decoder's worker**: libheif (wasm) decodes off the page's thread, so a large photo never
 * stalls the console. It is sent a HEIC's bytes and answers the JPEG it saved them as, on an
 * `OffscreenCanvas` where the browser has one; where it doesn't (or saving fails), the pixels
 * (transferred, not copied), for the page to save; `null` when it couldn't decode them. Started for
 * one conversion and ended after it.
 *
 * **A trap the decode can't catch is `null` too.** libheif runs an image's `display` in a timer of its
 * own, so a failure there is a promise rejected outside the decode's `try`: the worker answers `null`
 * for it at once, rather than leaving the page's tile spinning to its deadline and the queue behind it.
 */
type Scope = {
  onmessage: ((event: MessageEvent<ArrayBuffer>) => void) | null;
  onunhandledrejection: ((event: PromiseRejectionEvent) => void) | null;
  postMessage: (message: WorkerAnswer, transfer?: Transferable[]) => void;
};
const scope = self as unknown as Scope;

/** The pixels saved as a JPEG off the page's thread, or `null` where this worker can't. */
async function jpegOf({ width, height, data }: HeicPixels): Promise<Blob | null> {
  if (typeof OffscreenCanvas === 'undefined') return null;
  try {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (ctx === null) return null;
    ctx.putImageData(new ImageData(data, width, height), 0, 0);
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY });
  } catch {
    return null;
  }
}

scope.onunhandledrejection = (event) => {
  event.preventDefault();
  scope.postMessage(null);
};

scope.onmessage = async (event) => {
  let pixels: HeicPixels | null = null;
  try {
    pixels = await decodeHeic(factory(), new Uint8Array(event.data));
  } catch {
    pixels = null;
  }
  if (pixels === null) {
    scope.postMessage(null);
    return;
  }
  const jpeg = await jpegOf(pixels);
  if (jpeg !== null) scope.postMessage({ jpeg });
  else scope.postMessage({ pixels }, [pixels.data.buffer]);
};
