/**
 * **The one EXIF fact a cleaned image carries forward: which way is up** (B06-6). Removing a JPEG's,
 * a PNG's or a WebP's EXIF removes its orientation tag, and a phone photo would then draw on its
 * side. So the cleaner reads the orientation (and nothing else) out of the EXIF it drops, and when it
 * isn't 1 (upright) writes it back in a minimal block it builds itself: a big-endian TIFF header and
 * one IFD holding the Orientation tag alone — 26 bytes, every one of them fixed but the value. The
 * verifier accepts exactly that block and nothing else (`isOrientationTiff`). HEIF carries its
 * orientation as `irot`/`imir` properties instead, which stay.
 *
 * It reads the tag as ImageIO does (probed): IFD0's Orientation entry, a SHORT of one value from 1
 * to 8. Two things ImageIO reads otherwise than other readers are refused, never chosen between: a
 * second Orientation entry in IFD0 (ImageIO turns by the last, other readers by the first), and an
 * IFD0 of more than 254 entries (ImageIO ignores the whole block; other readers turn by it). Where
 * the EXIF gives no orientation ImageIO honors, ImageIO turns by an XMP packet's instead (`xmp.ts`).
 *
 * The block's X and Y resolution are read too, for one answer (`exifResolution`): ImageIO shows a
 * JPEG, a PNG or a WebP whose two resolutions differ in that pixel shape (an EXIF 72 by 144 shows a
 * 400 x 200 picture as 400 x 100; a WebP's only when its `VP8X` announces the EXIF), and the cleaned
 * file holds no EXIF, so such a file is refused, as is a square one over a JFIF density or `pHYs`
 * that isn't (ImageIO shows the EXIF's shape over theirs, and the cleaned file theirs). An XMP
 * resolution is shown the same way where EXIF gives none, and refused alike (`xmp.ts`). A HEIC's
 * EXIF resolution changes nothing ImageIO shows.
 */

import { bytesOf, startsWith, u16be, u16le, u32be, u32le, unsupported } from './bytes';

/** EXIF's Orientation tag. */
const ORIENTATION_TAG = 0x0112;
/** EXIF's resolution tags, X and the Y after it. */
const X_RESOLUTION = 0x011a;
const Y_RESOLUTION = 0x011b;
/** The most IFD entries the facts reader reads in one IFD; a real IFD0 holds a few dozen. */
export const MAX_IFD_ENTRIES = 1000;
/**
 * **The most entries IFD0 may hold: 254.** ImageIO ignores the whole EXIF block past that (probed
 * at 255 and 300: the original drew upright, the cleaned file turned), and other readers don't; the
 * largest of every real file's is 17.
 */
export const MAX_IFD0_ENTRIES = 254;

/**
 * **The orientation ImageIO honors in a TIFF block** (from its byte-order mark, `II` or `MM`): IFD0's
 * Orientation entry when it is a SHORT of one value from 1 to 8, else `null` — no entry, another
 * type or count (ImageIO ignores a LONG, BYTE, SSHORT or two values: probed), a value outside the
 * eight, or a block it can't read. Refuses a second Orientation entry in IFD0 and an IFD0 of more
 * than {@link MAX_IFD0_ENTRIES} entries, which ImageIO and other readers read apart. A table that
 * runs past the block is read as far as it goes, as before.
 */
export function honoredOrientation(tiff: Uint8Array): number | null {
  const le = startsWith(tiff, 0, 'II');
  if (!le && !startsWith(tiff, 0, 'MM')) return null;
  const r16 = (at: number) => (le ? u16le(tiff, at) : u16be(tiff, at));
  const r32 = (at: number) => (le ? u32le(tiff, at) : u32be(tiff, at));
  if (tiff.length < 8 || r16(2) !== 42) return null;
  const ifd = r32(4);
  if (ifd + 2 > tiff.length) return null;
  const n = r16(ifd);
  if (n > MAX_IFD0_ENTRIES) unsupported('an EXIF directory past 254 entries');
  let found: number | null = null;
  let seen = false;
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 10 > tiff.length) break;
    if (r16(e) !== ORIENTATION_TAG) continue;
    if (seen) unsupported('a second orientation');
    seen = true;
    // SHORT, one value: the value sits in the entry's first two bytes.
    if (r16(e + 2) !== 3 || r32(e + 4) !== 1) continue;
    const value = r16(e + 8);
    if (value >= 1 && value <= 8) found = value;
  }
  return found;
}

/**
 * **The pixel shape a TIFF block's resolution gives**, as ImageIO shows a JPEG, a PNG or an
 * announced WebP EXIF by it (its upright picture is drawn at the resolution's aspect, and an EXIF
 * resolution wins over an XMP one, a JFIF density or `pHYs`, probed; a HEIC's EXIF resolution
 * changes nothing it shows):
 * `'none'` when IFD0 has neither XResolution nor YResolution; `'square'` when it has one of each,
 * each a RATIONAL of one value inside the block, no denominator 0, the two equal as fractions; and
 * `'other'` for anything else, which the cleaned file, holding no resolution, would show square.
 * Read only after {@link honoredOrientation}, whose bounds it shares.
 */
export function exifResolution(tiff: Uint8Array): 'none' | 'square' | 'other' {
  const le = startsWith(tiff, 0, 'II');
  if (!le && !startsWith(tiff, 0, 'MM')) return 'none';
  const r16 = (at: number) => (le ? u16le(tiff, at) : u16be(tiff, at));
  const r32 = (at: number) => (le ? u32le(tiff, at) : u32be(tiff, at));
  if (tiff.length < 8 || r16(2) !== 42) return 'none';
  const ifd = r32(4);
  if (ifd + 2 > tiff.length) return 'none';
  const n = Math.min(r16(ifd), MAX_IFD0_ENTRIES);
  const axes: (readonly [bigint, bigint] | null)[] = [];
  let named = 0;
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > tiff.length) break;
    const tag = r16(e);
    if (tag !== X_RESOLUTION && tag !== Y_RESOLUTION) continue;
    named++;
    const at = r32(e + 8);
    const ok = r16(e + 2) === 5 && r32(e + 4) === 1 && at + 8 <= tiff.length && r32(at + 4) !== 0;
    axes[tag - X_RESOLUTION] = ok ? [BigInt(r32(at)), BigInt(r32(at + 4))] : null;
  }
  if (named === 0) return 'none';
  const [x, y] = axes;
  return named === 2 && x && y && x[0] * y[1] === y[0] * x[1] ? 'square' : 'other';
}

/**
 * The Orientation (1–8) in a TIFF block, or 1 when it gives none ImageIO honors
 * ({@link honoredOrientation}, whose refusals it passes on).
 */
export function readTiffOrientation(tiff: Uint8Array): number {
  return honoredOrientation(tiff) ?? 1;
}

/** The orientation block, 26 bytes: `MM`, 42, IFD0 at 8, one entry (Orientation, SHORT, 1), no next. */
export function orientationTiff(orientation: number): Uint8Array<ArrayBuffer> {
  return bytesOf(
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08,
    0x00,
    0x01,
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    orientation & 0xff,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
  );
}

export const ORIENTATION_TIFF_LENGTH = 26;

/**
 * Whether `tiff` is exactly the block {@link orientationTiff} writes for a turned image (2–8). An
 * upright image carries no block at all, so 1 is refused too: the cleaner never writes it.
 */
export function isOrientationTiff(tiff: Uint8Array): boolean {
  if (tiff.length !== ORIENTATION_TIFF_LENGTH) return false;
  const value = tiff[19] as number;
  if (value < 2 || value > 8) return false;
  const want = orientationTiff(value);
  for (let i = 0; i < ORIENTATION_TIFF_LENGTH; i++) if (tiff[i] !== want[i]) return false;
  return true;
}
