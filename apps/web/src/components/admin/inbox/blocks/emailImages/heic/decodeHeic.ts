import type { LibHeif } from 'libheif-js/libheif-wasm/libheif-bundle.mjs';

import { MAX_HEIC_PIXELS } from '../imageLimits';

/** A HEIC's one image, decoded upright: its size and its RGBA pixels. */
export type HeicPixels = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };

/**
 * What the worker answers: the JPEG it saved (where it has `OffscreenCanvas`), the pixels for the
 * page to save, or `null` when it couldn't decode the file.
 */
export type WorkerAnswer = { jpeg: Blob } | { pixels: HeicPixels } | null;

/** The JPEG quality a converted photo is saved at, in the worker or on the page. */
export const JPEG_QUALITY = 0.92;

/**
 * Decodes a HEIC's one image with libheif, its rotation and mirroring applied (libheif applies a
 * HEIF's `irot` and `imir`), or `null` when it holds no top-level image or more than one, it is too
 * large, or libheif can't read it. The server's cleaner keeps a HEIC of exactly one, so a file of any
 * other count is not what it kept, and is refused rather than guessed at. Every decoded image is
 * freed, whatever happens.
 */
export async function decodeHeic(lib: LibHeif, bytes: Uint8Array): Promise<HeicPixels | null> {
  let images: ReturnType<InstanceType<LibHeif['HeifDecoder']>['decode']>;
  try {
    images = new lib.HeifDecoder().decode(bytes);
  } catch {
    return null;
  }
  try {
    // Exactly one top-level image, as the cleaner keeps; anything else is not a file it kept.
    const [image] = images;
    if (images.length !== 1 || image === undefined) return null;
    const width = image.get_width();
    const height = image.get_height();
    if (!(width > 0 && height > 0) || width * height > MAX_HEIC_PIXELS) return null;
    // libheif fills the buffer it is handed (and answers `null` when it couldn't).
    const data = new Uint8ClampedArray(width * height * 4);
    const filled = await new Promise<boolean>((resolve) => {
      image.display({ data, width, height }, (done) => resolve(done !== null));
    });
    return filled ? { width, height, data } : null;
  } catch {
    return null;
  } finally {
    for (const image of images) image.free();
  }
}
