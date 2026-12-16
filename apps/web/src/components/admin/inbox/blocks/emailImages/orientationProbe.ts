import { IMAGE_CONTENT_TYPES } from '@skating/core';

/**
 * **Whether this browser draws a format's EXIF orientation itself** — asked once per format for the
 * page's life, of a tiny image in that format: two pixels side by side, white then black, stored
 * with orientation 2 (mirrored left to right), exactly as the cleaner keeps an image (its
 * orientation-only EXIF block; `orientationProbe.test.ts` rebuilds each from core's own writer and
 * cleaner and checks they are these bytes). Drawn, a browser that applies the orientation shows the
 * black pixel first and the white second; one that doesn't, white then black. **Only that contrast
 * across both pixels is an answer**: a browser that blanks or fuzzes what a canvas reads back (two
 * pixels alike, or neither clearly light nor dark) can't tell, never "not applied".
 *
 * Measured in Chromium: JPEG and PNG are applied, WebP is not. A probe that can't be decoded or read
 * answers `null`, and an image is then shown as stored — never turned on a guess. **Only a definite
 * answer is kept** for the page's life; after one that couldn't tell (or failed), the next image of
 * that format probes again.
 *
 * HEIC is never probed or turned. Its rotation and mirroring are `irot` and `imir`, *transformative*
 * properties a conforming HEIF reader must apply when it draws the image (ISO/IEC 23008-12), so a
 * browser that draws a HEIC natively draws it upright; and the in-browser conversion decodes with
 * libheif, which applies them too (`heic-o6` comes out 96 × 128).
 */

/** The formats whose orientation is EXIF, and so may or may not be drawn by the browser. */
export const PROBED_TYPES = ['jpeg', 'png', 'webp'] as const;
export type ProbedType = (typeof PROBED_TYPES)[number];

export const isProbedType = (type: string): type is ProbedType =>
  (PROBED_TYPES as readonly string[]).includes(type);

/** Each probe, as the cleaner keeps it (base64). */
export const ORIENTATION_PROBES: Readonly<Record<ProbedType, string>> = {
  jpeg: '/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAIAAAAAAAD/4gHkSUNDX1BST0ZJTEUAAQEAAAHUAAAAAAQwAABtbnRyUkdCIFhZWiAAAAAAAAAAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAADZjcHJ0AAABKAAAADR3dHB0AAABXAAAABRyWFlaAAABcAAAABRnWFlaAAABhAAAABRiWFlaAAABmAAAABRyVFJDAAABrAAAAChnVFJDAAABrAAAAChiVFJDAAABrAAAAChtbHVjAAAAAAAAAAEAAAAMZW5VUwAAABoAAAAcAEMAbwBsAG8AcgAgAHAAcgBvAGYAaQBsAGUAAG1sdWMAAAAAAAAAAQAAAAxlblVTAAAAGAAAABwATgBvACAAYwBvAHAAeQByAGkAZwBoAHRYWVogAAAAAAAA9tYAAQAAAADTLVhZWiAAAAAAAABvogAAOPUAAAOQWFlaIAAAAAAAAGKZAAC3hQAAGNpYWVogAAAAAAAAJKAAAA+EAAC2z3BhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/2wBDAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAARCAABAAIDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACv/EABoQAAEFAQAAAAAAAAAAAAAAAAkABwg5eLj/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AH8WK00lm/wCZHRTjIP/Z',
  png: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAGmVYSWZNTQAqAAAACAABARIAAwAAAAEAAgAAAAAAACIob3oAAAAQSURBVHgBYvoPBAwMDP8BAAAA///ca8ihAAAABklEQVQDABsABP4PE6HvAAAAAElFTkSuQmCC',
  webp: 'UklGRi4CAABXRUJQVlA4WAoAAAAoAAAAAQAAAAAASUNDUNQBAAAAAAHUAAAAAAQwAABtbnRyUkdCIFhZWiAAAAAAAAAAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAADZjcHJ0AAABKAAAADR3dHB0AAABXAAAABRyWFlaAAABcAAAABRnWFlaAAABhAAAABRiWFlaAAABmAAAABRyVFJDAAABrAAAAChnVFJDAAABrAAAAChiVFJDAAABrAAAAChtbHVjAAAAAAAAAAEAAAAMZW5VUwAAABoAAAAcAEMAbwBsAG8AcgAgAHAAcgBvAGYAaQBsAGUAAG1sdWMAAAAAAAAAAQAAAAxlblVTAAAAGAAAABwATgBvACAAYwBvAHAAeQByAGkAZwBoAHRYWVogAAAAAAAA9tYAAQAAAADTLVhZWiAAAAAAAABvogAAOPUAAAOQWFlaIAAAAAAAAGKZAAC3hQAAGNpYWVogAAAAAAAAJKAAAA+EAAC2z3BhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABWUDhMEgAAAC8BAAAADzD/8z//8x94yIj+B0VYSUYaAAAATU0AKgAAAAgAAQESAAMAAAABAAIAAAAAAAA=',
};

export const probeBytes = (type: ProbedType): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(ORIENTATION_PROBES[type]), (c) => c.charCodeAt(0));

/** A pixel read back: clearly light, clearly dark, or neither. */
function toneOf(data: Uint8ClampedArray, at: number): 'light' | 'dark' | null {
  const light = ((data[at] ?? 0) + (data[at + 1] ?? 0) + (data[at + 2] ?? 0)) / 3;
  // A lossy JPEG rings a little at two pixels: anything clearly light or clearly dark.
  if (light > 160) return 'light';
  if (light < 96) return 'dark';
  return null;
}

/**
 * Draws the probe and reads both its pixels: black then white (the orientation applied) is `true`,
 * white then black is `false`; anything else — two alike, a pixel in between, a probe that won't
 * decode, draws at another size, or can't be read — is `null`.
 */
export async function probeOrientation(type: ProbedType): Promise<boolean | null> {
  const url = URL.createObjectURL(
    new Blob([probeBytes(type)], { type: IMAGE_CONTENT_TYPES[type] }),
  );
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (img.naturalWidth !== 2 || img.naturalHeight !== 1) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx === null) return null;
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, 2, 1);
    const first = toneOf(data, 0);
    const second = toneOf(data, 4);
    if (first === 'dark' && second === 'light') return true;
    if (first === 'light' && second === 'dark') return false;
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Each format's definite answer, kept for the page's life. */
const known = new Map<ProbedType, boolean>();
/** A probe under way, shared by every image that asks meanwhile. */
const asking = new Map<ProbedType, Promise<boolean | null>>();

/**
 * {@link probeOrientation}, its definite answer kept for the page's life: an answer that couldn't tell
 * (`null`) is the asker's alone, and the next image of that format probes again.
 */
export function browserDrawsOrientation(type: ProbedType): Promise<boolean | null> {
  const answer = known.get(type);
  if (answer !== undefined) return Promise.resolve(answer);
  let probe = asking.get(type);
  if (probe === undefined) {
    probe = probeOrientation(type).then((drawsIt) => {
      asking.delete(type);
      if (drawsIt !== null) known.set(type, drawsIt);
      return drawsIt;
    });
    asking.set(type, probe);
  }
  return probe;
}

/** Tests only: forget every format's answer. */
export function forgetOrientationProbes(): void {
  known.clear();
  asking.clear();
}
