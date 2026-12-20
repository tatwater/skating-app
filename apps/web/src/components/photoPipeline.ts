import { fileTimeFields, type PhotoTimeFields } from '@skating/core';
import { isHeic } from '../lib/photo';

/**
 * Browser-only photo pipeline glue (§5, D31/D42). Untestable in jsdom (canvas/WASM/network), so it
 * lives outside `src/lib` (coverage collects only pure `lib` code); the pure decisions it leans on
 * (`isHeic`, `photoUploadCoord`) are in `../lib/photo` and unit-tested. The privacy invariant: EXIF
 * GPS/timestamp are read from the ORIGINAL, then the re-encode strips ALL metadata, so the only
 * location that can leave the browser is one the user explicitly opts to place on the map.
 *
 * Heavy deps are dynamically imported so they never load during SSR or for non-photo sessions.
 */

const FULL_MAX_EDGE = 2048;
const THUMB_MAX_EDGE = 400;

/**
 * The EXIF capture time (`PhotoTimeFields`), when the original carried one, never sent:
 * `takenAtMs` assigns the photo to a Report (A10-7); `takenAtExact` says it came with its zone
 * (`OffsetTimeOriginal`), `takenAtWall` keeps a zone-less clock for the lake's zone, and
 * `takenAtRefused` says the file's time was refused, so nothing places it (D478).
 */
export interface ProcessedPhoto extends PhotoTimeFields {
  /** Optimized, EXIF-stripped full image + thumbnail, ready to upload. */
  full: File;
  thumb: File;
  /** EXIF GPS, if the original carried it — surfaced for the opt-in `placeOnMap` toggle (D42). */
  coord?: { lat: number; lng: number };
}

function toJpegName(name: string): string {
  return `${name.replace(/\.[^.]+$/, '')}.jpg`;
}

/**
 * Decode (HEIC→JPEG if needed), read EXIF GPS from the original, then downscale + re-encode to a
 * ~2048px full and ~400px thumb with all metadata stripped.
 */
export async function processPhoto(file: File): Promise<ProcessedPhoto> {
  // 1. EXIF GPS from the ORIGINAL, before the re-encode drops it. Failures are non-fatal (no coord).
  let coord: { lat: number; lng: number } | undefined;
  let time: PhotoTimeFields = {};
  try {
    const exifrMod = await import('exifr');
    const exifr = exifrMod.default ?? exifrMod;
    const gps = await exifr.gps(file);
    if (gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude)) {
      coord = { lat: gps.latitude, lng: gps.longitude };
    }
    // The capture time, read from the same original (A10-7): what puts a photo on the Report whose
    // window it fell in. Read raw, with the offset tag beside it: with one it is an instant, which
    // may place the photo along a track (D478); without, `takenAtMs` is read in the browser's zone,
    // the author's — the same clock the sheet's windows are on — and the wall clock is kept for the
    // lake's own zone to place it by.
    const tags = (await exifr.parse(file, {
      pick: ['DateTimeOriginal', 'OffsetTimeOriginal', 'CreateDate', 'OffsetTimeDigitized'],
      reviveValues: false,
    })) as Record<string, unknown> | undefined;
    // The first date the file fills decides: one refused stays refused (`takenAtRefused`), never
    // replaced by a later tag, nor by Google's time for a pick (D478).
    time = fileTimeFields([
      [tags?.DateTimeOriginal, tags?.OffsetTimeOriginal],
      [tags?.CreateDate, tags?.OffsetTimeDigitized],
    ]);
  } catch {
    // No/unreadable EXIF — fine; coord and time stay undefined.
  }

  // 2. HEIC/HEIF → JPEG so the canvas re-encode below can read it (Chrome/Firefox can't decode HEIC).
  let decoded: Blob = file;
  if (isHeic(file)) {
    const heic2any = (await import('heic2any')).default;
    const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 });
    decoded = Array.isArray(out) ? (out[0] ?? file) : out;
  }
  const decodedFile = new File([decoded], toJpegName(file.name), { type: 'image/jpeg' });

  // 3. Downscale + re-encode (strips EXIF by construction — browser-image-compression drops metadata).
  const imageCompression = (await import('browser-image-compression')).default;
  const [full, thumb] = await Promise.all([
    imageCompression(decodedFile, {
      maxWidthOrHeight: FULL_MAX_EDGE,
      useWebWorker: true,
      initialQuality: 0.85,
      fileType: 'image/jpeg',
    }),
    imageCompression(decodedFile, {
      maxWidthOrHeight: THUMB_MAX_EDGE,
      useWebWorker: true,
      initialQuality: 0.7,
      fileType: 'image/jpeg',
    }),
  ]);

  return {
    full,
    thumb,
    coord,
    ...time,
  };
}

/** Upload a blob to a Convex storage upload URL; returns the resulting `storageId`. */
export async function uploadToStorage(uploadUrl: string, blob: Blob): Promise<string> {
  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'Content-Type': blob.type },
    body: blob,
  });
  if (!res.ok) throw new Error(`Photo upload failed (${res.status})`);
  const { storageId } = (await res.json()) as { storageId: string };
  return storageId;
}

/** A profile photo's longest edge: a few times the largest circle it's drawn in, on a dense screen. */
const AVATAR_MAX_EDGE = 800;
/** And its ceiling, well under Clerk's own upload limit. */
const AVATAR_MAX_MB = 1;

/**
 * A picked profile photo, ready for Clerk: HEIC decoded to JPEG, then downscaled to an 800 px edge
 * and re-encoded as a JPEG of at most ~1 MB, which strips every bit of metadata (EXIF GPS included)
 * by construction. Unlike `processPhoto`, nothing is read from the original first — a profile
 * photo has no use for where or when it was taken.
 */
export async function processAvatar(file: File): Promise<File> {
  let source: File = file;
  if (isHeic(file)) {
    const heic2any = (await import('heic2any')).default;
    const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 });
    const decoded = Array.isArray(out) ? (out[0] ?? file) : out;
    source = new File([decoded], toJpegName(file.name), { type: 'image/jpeg' });
  }
  const imageCompression = (await import('browser-image-compression')).default;
  const out = await imageCompression(source, {
    maxWidthOrHeight: AVATAR_MAX_EDGE,
    maxSizeMB: AVATAR_MAX_MB,
    useWebWorker: true,
    initialQuality: 0.85,
    fileType: 'image/jpeg',
  });
  return new File([out], toJpegName(file.name), { type: 'image/jpeg' });
}
