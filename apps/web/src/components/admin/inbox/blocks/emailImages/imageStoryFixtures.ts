import { orientationTiff } from '@skating/core';

import {
  browserDecode,
  browserTurn,
  type EmailImageSource,
  type ImageFetch,
} from './emailImageSource';
import { uprightTransform } from './imageModel';
import { browserDrawsOrientation } from './orientationProbe';

/**
 * **Images for the stories, painted in the browser** — each picture upright with a red block at
 * its top-left corner and a blue one at its bottom-right, so a play can read off its pixels which
 * way up it was drawn. One stored sideways is painted turned back a quarter, with its orientation
 * written into the file (an EXIF block in a JPEG, an `EXIF` chunk in a WebP), as a phone saves one.
 * Only stories and tests import this.
 */

export const RED = [220, 40, 40] as const;
export const BLUE = [40, 60, 220] as const;

type PaintType = 'image/jpeg' | 'image/png' | 'image/webp';

/** A picture `width` × `height` as shown, saved as `type`; stored turned for `orientation` 5–8. */
export async function paintImage(
  width: number,
  height: number,
  type: PaintType,
  orientation = 1,
): Promise<Blob> {
  const upright = document.createElement('canvas');
  upright.width = width;
  upright.height = height;
  const u = upright.getContext('2d') as CanvasRenderingContext2D;
  u.fillStyle = '#d9dee4';
  u.fillRect(0, 0, width, height);
  const block = Math.max(2, Math.round(Math.min(width, height) / 4));
  u.fillStyle = `rgb(${RED.join(',')})`;
  u.fillRect(0, 0, block, block);
  u.fillStyle = `rgb(${BLUE.join(',')})`;
  u.fillRect(width - block, height - block, block, block);
  if (orientation < 5) return toBlob(upright, type);
  // Stored as a phone stores it: the picture turned back a quarter (the inverse of 6 is 8).
  const inverse = orientation === 6 ? 8 : orientation === 8 ? 6 : orientation;
  const { width: sw, height: sh, transform } = uprightTransform(inverse, width, height);
  const stored = document.createElement('canvas');
  stored.width = sw;
  stored.height = sh;
  const s = stored.getContext('2d') as CanvasRenderingContext2D;
  s.setTransform(...transform);
  s.drawImage(upright, 0, 0);
  const bytes = new Uint8Array(await (await toBlob(stored, type)).arrayBuffer());
  const tagged =
    type === 'image/webp' ? webpWithExif(bytes, orientation) : jpegWithExif(bytes, orientation);
  return new Blob([tagged], { type });
}

function toBlob(canvas: HTMLCanvasElement, type: PaintType): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b === null ? reject(new Error('no blob')) : resolve(b)), type, 0.9),
  );
}

/** A file of `type` with an EXIF block saying `orientation`, as a camera writes one. */
export function withExif(
  type: 'jpeg' | 'png' | 'webp',
  bytes: Uint8Array,
  orientation: number,
): Uint8Array<ArrayBuffer> {
  if (type === 'jpeg') return jpegWithExif(bytes, orientation);
  if (type === 'png') return pngWithExif(bytes, orientation);
  return webpWithExif(bytes, orientation);
}

/**
 * A kept file with its orientation-only EXIF block (the cleaner's) saying `orientation` instead:
 * the block found by its fixed start, its value byte set, and a PNG's chunk checksum redone.
 */
export function retagOrientation(
  type: 'jpeg' | 'png' | 'webp',
  bytes: Uint8Array,
  orientation: number,
): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bytes);
  const head = orientationTiff(1).subarray(0, 19);
  let at = -1;
  for (let i = 0; i + head.length <= out.length && at < 0; i++) {
    if (head.every((b, k) => out[i + k] === b)) at = i;
  }
  if (at < 0) throw new Error('no orientation block');
  out[at + 19] = orientation;
  if (type === 'png') {
    // eXIf: its length, its type, the block (all of its data), its checksum.
    const length = new DataView(out.buffer).getUint32(at - 8);
    const checksum = crc32(out.subarray(at - 4, at + length));
    new DataView(out.buffer).setUint32(at + length, checksum);
  }
  return out;
}

/** CRC-32 (PNG's), over `bytes`. */
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** A PNG with an `eXIf` chunk saying `orientation`, right after its header chunk. */
function pngWithExif(png: Uint8Array, orientation: number): Uint8Array<ArrayBuffer> {
  const tiff = orientationTiff(orientation);
  const chunk = new Uint8Array(12 + tiff.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, tiff.length);
  chunk.set([0x65, 0x58, 0x49, 0x66], 4);
  chunk.set(tiff, 8);
  view.setUint32(8 + tiff.length, crc32(chunk.subarray(4, 8 + tiff.length)));
  // The signature (8) and IHDR (4 + 4 + 13 + 4).
  const at = 33;
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, at));
  out.set(chunk, at);
  out.set(png.subarray(at), at + chunk.length);
  return out;
}

/** A JPEG with an EXIF block (APP1) saying `orientation`, right after its start marker. */
function jpegWithExif(jpeg: Uint8Array, orientation: number): Uint8Array<ArrayBuffer> {
  const tiff = orientationTiff(orientation);
  const exif = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]);
  const length = exif.length + 2;
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe1,
    length >> 8,
    length & 0xff,
    ...exif,
    ...jpeg.subarray(2),
  ]);
}

/** A simple WebP rewritten as an extended one (`VP8X`) carrying an `EXIF` chunk with `orientation`. */
function webpWithExif(webp: Uint8Array, orientation: number): Uint8Array<ArrayBuffer> {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  // The canvas size, from the image chunk: VP8 (lossy) or VP8L (lossless).
  const chunk = String.fromCharCode(...webp.subarray(12, 16));
  const tiffBytes = orientationTiff(orientation);
  const exifChunk = new Uint8Array(8 + tiffBytes.length + (tiffBytes.length % 2));
  exifChunk.set([
    0x45,
    0x58,
    0x49,
    0x46,
    tiffBytes.length & 0xff,
    (tiffBytes.length >> 8) & 0xff,
    0,
    0,
  ]);
  exifChunk.set(tiffBytes, 8);
  if (chunk === 'VP8X') {
    // Already extended (it has alpha): flag the EXIF, and add its chunk at the end.
    const out = new Uint8Array(webp.length + exifChunk.length);
    out.set(webp);
    out.set(exifChunk, webp.length);
    out[20] = (out[20] ?? 0) | 0x08;
    new DataView(out.buffer).setUint32(4, out.length - 8, true);
    return out;
  }
  let width: number;
  let height: number;
  if (chunk === 'VP8 ') {
    width = view.getUint16(26, true) & 0x3fff;
    height = view.getUint16(28, true) & 0x3fff;
  } else {
    const bits = view.getUint32(21, true);
    width = (bits & 0x3fff) + 1;
    height = ((bits >> 14) & 0x3fff) + 1;
  }
  const vp8x = new Uint8Array(18);
  vp8x.set([0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, 0x08]);
  const w = width - 1;
  const h = height - 1;
  vp8x.set(
    [w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff],
    12,
  );
  const exif = exifChunk;
  const body = webp.subarray(12);
  const out = new Uint8Array(12 + vp8x.length + body.length + exif.length);
  out.set(webp.subarray(0, 12));
  out.set(vp8x, 12);
  out.set(body, 12 + vp8x.length);
  out.set(exif, 12 + vp8x.length + body.length);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}

/** The color at a fraction of an image's width and height, as drawn. */
export function pixelAt(img: HTMLImageElement, fx: number, fy: number): [number, number, number] {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.drawImage(img, 0, 0);
  const x = Math.min(canvas.width - 1, Math.floor(canvas.width * fx));
  const y = Math.min(canvas.height - 1, Math.floor(canvas.height * fy));
  const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
  return [r ?? 0, g ?? 0, b ?? 0];
}

/** Whether `got` is within a JPEG's tolerance of `want`. */
export const near = (got: readonly number[], want: readonly number[]) =>
  got.every((c, i) => Math.abs(c - (want[i] ?? 0)) < 48);

/**
 * A story's image source: each image's bytes by id (painted on first ask), `gone` for the ids
 * the route would 404, `failed` for the rest; HEIC conversion as the story stubs it. Decoding, the
 * orientation probe and turning are the browser's own, as the console's.
 */
export function storyImageSource({
  files = {},
  convertHeic = async () => ({ ok: false, why: 'failed' }),
  wait,
}: {
  files?: Record<string, () => Promise<Blob>>;
  convertHeic?: EmailImageSource['convertHeic'];
  /** Holds every fetch until it resolves (a story that shows the loading state). */
  wait?: Promise<void>;
}): EmailImageSource & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    fetchImage: async ({ imageId }, signal): Promise<ImageFetch> => {
      asked.push(imageId);
      if (wait !== undefined) await wait;
      if (signal.aborted) return { ok: false, why: 'failed' };
      const file = files[imageId];
      if (file === undefined) return { ok: false, why: 'gone' };
      return { ok: true, blob: await file() };
    },
    convertHeic,
    decode: browserDecode,
    drawsOrientation: browserDrawsOrientation,
    turn: browserTurn,
  };
}
