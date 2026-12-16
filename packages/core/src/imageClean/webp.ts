/**
 * **WebP: the cleaner, and its verifier** (B06-6).
 *
 * **The cleaner** walks the RIFF chunks to the RIFF's declared end and writes a new file:
 *
 * - **Kept:** the image (`VP8 ` lossy or `VP8L` lossless) and a lossy image's alpha (`ALPH`), unchanged.
 * - **Rebuilt:** the `VP8X` header (its canvas size; its flags say only what the new file holds), the
 *   color profile (`ICCP`, from its color numbers), and when the image was turned, an `EXIF` holding
 *   the orientation alone.
 * - **Dropped:** `EXIF`, `XMP `, every unknown chunk (C2PA's included), and anything after the RIFF.
 *   An `ICCP`, `EXIF` or `XMP ` counts only when the `VP8X` flags announce it: one they don't is
 *   dropped unread, for the profile, the orientation and the facts, as ImageIO ignores it (and
 *   libwebp's muxer refuses the file).
 * - **Unsupported:** an animation (`ANIM`/`ANMF`: more than one image); an EXIF orientation ImageIO
 *   reads apart from other readers (`orientation.ts`); and, where the announced EXIF gives no
 *   orientation ImageIO honors, an announced `XMP ` chunk, before or after the image, that could
 *   turn the picture (`xmp.ts`).
 * - **Malformed**, among the format's other rules: a second `ALPH` before the image (libwebp draws
 *   by the last, ImageIO refuses the file), and an `ICCP` after the image (ImageIO refuses the
 *   file).
 * - **Refused as damaged:** a file whose `VP8X` announces EXIF or XMP that isn't there as its own chunk.
 *   Metadata comes after the image in a WebP, so the one way a damaged length could hide it inside the
 *   image's chunk is to swallow a chunk the header announced; that file is refused, not kept.
 *
 * A WebP that ImageIO won't open but libwebp draws (reserved `VP8X` flag bits set; a simple file
 * with an `ICCP` and `EXIF` after its image) is kept, and the cleaned file, which ImageIO opens,
 * shows what libwebp shows of the original (`dwebp`: the same pixels): the sender saw no picture in
 * ImageIO, so there is no ImageIO view of it to match.
 *
 * **The verifier**, a second pass over the bytes (sharing the chunk walker; see `index.ts`): `RIFF`,
 * a size equal to the file's length less eight, `WEBP`, then either a simple file (one `VP8 ` or
 * `VP8L` chunk filling it) or exactly
 * `VP8X [ICCP] [ALPH] (VP8 |VP8L) [EXIF]`, where `VP8X`'s flags are exactly the chunks present (no XMP,
 * no animation; reserved bits zero), its canvas is the image's own size, `ICCP` is a rebuilt profile,
 * `EXIF` is the orientation block alone, `ALPH` comes only with `VP8 `, every chunk's pad byte is
 * zero, the image's own header is well formed, and nothing follows.
 *
 * **What structure alone can't settle:** the lossy and lossless bitstreams have no end marker the
 * verifier can check without decoding the image, so bytes appended *inside* an image chunk whose
 * size was damaged to swallow an *unannounced* metadata chunk after it would pass, as would bytes a
 * deletion shifted into the image's data. The announcement rule above refuses the announced case,
 * which is every conforming writer's; the rest needs a damaged file, and the bytes can only stand
 * inside the image's data, never in a chunk a reader would show (`imageClean.property.test.ts`).
 */

import {
  alloc,
  bytesOf,
  concat,
  fourcc,
  latin1,
  le32,
  malformed,
  metered,
  startsWith,
  u16le,
  u24le,
  u32le,
  unsupported,
  verdict,
} from './bytes';
import { isRebuiltIcc, rebuildIcc } from './icc';
import type { Cleaned } from './jpeg';
import {
  exifResolution,
  honoredOrientation,
  isOrientationTiff,
  orientationTiff,
} from './orientation';
import { XmpScan } from './xmp';

const FLAG_ICC = 0x20;
const FLAG_ALPHA = 0x10;
const FLAG_EXIF = 0x08;
const FLAG_XMP = 0x04;
const FLAG_ANIM = 0x02;

/**
 * **The most chunks a WebP may hold.** A still image writes at most six (`VP8X`, `ICCP`, `ALPH`, the
 * image, `EXIF`, `XMP `), and an editor adds a C2PA manifest or a few of its own; an animation, which
 * is refused, is the only kind that writes many.
 */
export const MAX_WEBP_CHUNKS = 1024;

/** Every chunk FourCC the cleaner or a decoder recognizes. */
const FOURCCS = ['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP', 'EXIF', 'XMP '];
/** The metadata chunks ImageIO reads only when the `VP8X` flags announce them, and their flags. */
const ANNOUNCED: Record<string, number> = { ICCP: FLAG_ICC, EXIF: FLAG_EXIF, 'XMP ': FLAG_XMP };
/** A FourCC in upper case without its trailing spaces and NULs. */
const bare = (code: string) => code.toUpperCase().replace(/[ \0]+$/, '');

/**
 * **A near miss of a known FourCC is refused** where the exact one would be read: a chunk whose
 * FourCC is not one of {@link FOURCCS} but equals one of them in upper case without trailing spaces
 * and NULs, or begins it (or is begun by it) in three letters or more — `exif`, `Exif`, `XMP\0`,
 * `iccp`, `ICC `, `vp8x`, `alph`, `anim`, `VP8\0` — refuses the file. A near miss of `ICCP`, `EXIF`
 * or `XMP ` counts only when the `VP8X` flags announce that kind, as ImageIO reads the exact chunk
 * only then (probed: an unannounced `XMP\0`, which an iPhone's WebP holds, and an unannounced exact
 * `XMP `, are both ignored); every other near miss counts always. ImageIO ignored each near miss
 * probed (the README), so this depends on no measurement of how loose it is.
 */
function checkFourcc(code: string, flags: number): void {
  if (FOURCCS.includes(code)) return;
  const a = bare(code);
  for (const known of FOURCCS) {
    const z = bare(known);
    const near =
      a === z || (Math.min(a.length, z.length) >= 3 && (a.startsWith(z) || z.startsWith(a)));
    const read = ANNOUNCED[known] === undefined || (flags & (ANNOUNCED[known] as number)) !== 0;
    if (near && read) malformed('a near-miss chunk FourCC');
  }
}

/** A chunk's parts — its header, its data where it lies, its pad byte — for one write of the file. */
function chunk(fourcc: string, data: Uint8Array): Uint8Array[] {
  const parts = [concat([latin1(fourcc), le32(data.length)]), data];
  if (data.length & 1) parts.push(bytesOf(0));
  return parts;
}

type Chunk = { fourcc: string; data: Uint8Array; end: number; padAt: number | null };

function chunks(b: Uint8Array, from: number, to: number): Chunk[] {
  const out: Chunk[] = [];
  let i = from;
  while (i < to) {
    if (i + 8 > to) malformed('chunk header past the RIFF');
    const code = fourcc(b, i);
    const size = u32le(b, i + 4);
    const dataAt = i + 8;
    if (size > to - dataAt) malformed('chunk runs past the RIFF');
    const end = dataAt + size + (size & 1);
    if (end > to) malformed('chunk pad past the RIFF');
    out.push({
      fourcc: code,
      data: b.subarray(dataAt, dataAt + size),
      end,
      padAt: size & 1 ? end - 1 : null,
    });
    if (out.length > MAX_WEBP_CHUNKS) malformed('too many chunks');
    i = end;
  }
  return out;
}

/** The image's own size from its bitstream header, checked as far as its header goes. */
function frameSize(c: Chunk): { width: number; height: number } {
  const d = c.data;
  if (c.fourcc === 'VP8 ') {
    if (d.length < 10) malformed('VP8 header');
    const tag = u24le(d, 0);
    const keyFrame = (tag & 1) === 0;
    const version = (tag >> 1) & 7;
    const show = (tag >> 4) & 1;
    const firstPart = tag >> 5;
    if (!keyFrame || version > 3 || show !== 1 || firstPart > d.length - 10) malformed('VP8 frame');
    if (d[3] !== 0x9d || d[4] !== 0x01 || d[5] !== 0x2a) malformed('VP8 start code');
    const width = u16le(d, 6) & 0x3fff;
    const height = u16le(d, 8) & 0x3fff;
    if (width === 0 || height === 0) malformed('VP8 size');
    return { width, height };
  }
  if (d.length < 5 || d[0] !== 0x2f) malformed('VP8L signature');
  const bits = u32le(d, 1);
  const width = (bits & 0x3fff) + 1;
  const height = ((bits >>> 14) & 0x3fff) + 1;
  if (bits >>> 29 !== 0) malformed('VP8L version');
  return { width, height };
}

/** **A WebP cleaned** (see the module's head). Throws `Malformed` or `Unsupported`. */
export function cleanWebp(b: Uint8Array): Cleaned {
  return metered(b.length, () => cleanWebpIn(b));
}

function cleanWebpIn(b: Uint8Array): Cleaned {
  if (!startsWith(b, 0, 'RIFF') || !startsWith(b, 8, 'WEBP')) malformed('not a WebP');
  const riffEnd = 8 + u32le(b, 4);
  if (riffEnd > b.length || riffEnd < 20) malformed('RIFF size');
  const list = chunks(b, 12, riffEnd);
  const head = list[0] as Chunk;
  const announced = head.fourcc === 'VP8X' ? (head.data[0] ?? 0) : 0;
  for (const c of list) checkFourcc(c.fourcc, announced);
  if (head.fourcc === 'VP8 ' || head.fourcc === 'VP8L') {
    const size = frameSize(head);
    return { bytes: riff(chunk(head.fourcc, head.data)), ...size, orientation: 1, exif: null };
  }
  if (head.fourcc !== 'VP8X' || head.data.length !== 10) malformed('first chunk');
  const flags = head.data[0] as number;
  if (flags & FLAG_ANIM) unsupported('an animated WebP');
  let image: Chunk | null = null;
  let alpha: Chunk | null = null;
  // The orientation ImageIO honors in the first announced EXIF; where it honors none, the XMP's.
  let honored: number | null = null;
  let sawExif = false;
  let exif: Uint8Array | null = null;
  let sawXmp = false;
  const xmp = new XmpScan();
  let profile: Uint8Array | null = null;
  let sawIcc = false;
  for (const c of list.slice(1)) {
    switch (c.fourcc) {
      case 'ANIM':
      case 'ANMF':
        unsupported('an animated WebP');
        break;
      case 'VP8 ':
      case 'VP8L':
        if (image !== null) malformed('a second image');
        image = c;
        break;
      case 'ALPH':
        // libwebp decodes by the last ALPH before the image, and ImageIO refuses a file of two: a
        // second is refused, never chosen between. One after the image no decoder reads.
        if (image === null && alpha !== null) malformed('a second alpha chunk');
        if (image === null) alpha = c;
        break;
      case 'ICCP':
        // A profile after the image ImageIO refuses the file for; one the header doesn't announce
        // ImageIO ignores (and libwebp's muxer refuses the file): dropped, never read.
        if (image !== null) malformed('a profile after the image');
        if (!sawIcc && flags & FLAG_ICC) profile = rebuildIcc(c.data);
        sawIcc = true;
        break;
      case 'EXIF':
        // Read only when the header announces it, as ImageIO reads it: an unannounced one is
        // dropped unread, for the orientation and the facts alike.
        if (!sawExif && flags & FLAG_EXIF) {
          exif = startsWith(c.data, 0, 'Exif\0\0') ? c.data.subarray(6) : c.data;
          honored = honoredOrientation(exif);
        }
        sawExif = true;
        break;
      case 'XMP ':
        // Read, before or after the image, only when the header announces it, as ImageIO reads it
        // (probed: of two, it turned by the first).
        if (flags & FLAG_XMP) xmp.packet(c.data);
        sawXmp = true;
        break;
      default:
        // Unknown chunks, C2PA's among them: dropped.
        break;
    }
  }
  if (image === null) malformed('no image');
  if ((flags & FLAG_EXIF && !sawExif) || (flags & FLAG_XMP && !sawXmp)) {
    malformed('announced metadata is missing');
  }
  if (honored === null && xmp.unsure()) unsupported('an orientation in XMP');
  // ImageIO shows the picture at the announced EXIF's resolution's pixel shape, else the announced
  // XMP's (probed: 72 by 144 halved its height, whatever the unit; a WebP has no density of its
  // own), so one that is not square, or names one axis alone, is refused, as in a JPEG or a PNG.
  const shapes = [exif === null ? 'none' : exifResolution(exif), xmp.shape()];
  if (shapes.includes('other') || shapes.includes('unsure')) {
    unsupported('a resolution ImageIO shows otherwise');
  }
  const orientation = honored ?? 1;
  const size = frameSize(image);
  const canvasW = u24le(head.data, 4) + 1;
  const canvasH = u24le(head.data, 7) + 1;
  if (canvasW !== size.width || canvasH !== size.height) malformed('canvas size');
  const keepAlpha = image.fourcc === 'VP8 ' && alpha !== null;
  if (keepAlpha) checkAlpha(alpha as Chunk);
  const vp8x = alloc(10);
  vp8x[0] =
    (profile !== null ? FLAG_ICC : 0) |
    (keepAlpha ? FLAG_ALPHA : image.fourcc === 'VP8L' ? flags & FLAG_ALPHA : 0) |
    (orientation !== 1 ? FLAG_EXIF : 0);
  vp8x.set(head.data.subarray(4, 10), 4);
  const out = chunk('VP8X', vp8x);
  if (profile !== null) out.push(...chunk('ICCP', profile));
  if (keepAlpha) out.push(...chunk('ALPH', (alpha as Chunk).data));
  out.push(...chunk(image.fourcc, image.data));
  if (orientation !== 1) out.push(...chunk('EXIF', orientationTiff(orientation)));
  return { bytes: riff(out), ...size, orientation, exif };
}

/** The file: `RIFF`, its size, `WEBP` and the parts, written once. */
function riff(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let size = 4;
  for (const p of parts) size += p.length;
  return concat([latin1('RIFF'), le32(size), latin1('WEBP'), ...parts]);
}

/** An `ALPH` header: reserved bits zero, a known compression, filter and preprocessing. */
function checkAlpha(c: Chunk): void {
  const h = c.data[0];
  if (h === undefined || h >> 6 !== 0 || (h & 3) > 1 || ((h >> 4) & 3) > 1)
    malformed('ALPH header');
}

// ── The verifier ──────────────────────────────────────────────────────────────────────────────────

/** **Whether `b` is a cleaned WebP**: `null` when it is, else the rule it broke. Never throws. */
export function verifyWebp(b: Uint8Array): string | null {
  return verdict(b, checkWebp);
}

/** **`b` checked as a cleaned WebP**: throws the rule it broke. */
export function checkWebp(b: Uint8Array): void {
  if (!startsWith(b, 0, 'RIFF') || !startsWith(b, 8, 'WEBP')) malformed('webp signature');
  if (8 + u32le(b, 4) !== b.length) malformed('RIFF size is not the file');
  const list = chunks(b, 12, b.length);
  for (const c of list) if (c.padAt !== null && b[c.padAt] !== 0) malformed('pad byte');
  const head = list[0];
  if (head === undefined) malformed('empty');
  if (head.fourcc === 'VP8 ' || head.fourcc === 'VP8L') {
    if (list.length !== 1) malformed('a simple file holds one chunk');
    frameSize(head);
    return;
  }
  if (head.fourcc !== 'VP8X' || head.data.length !== 10) malformed('VP8X');
  const flags = head.data[0] as number;
  if (
    flags & ~(FLAG_ICC | FLAG_ALPHA | FLAG_EXIF) ||
    head.data[1] ||
    head.data[2] ||
    head.data[3]
  ) {
    malformed('VP8X flags');
  }
  const want: string[] = [];
  if (flags & FLAG_ICC) want.push('ICCP');
  const image = list.find((c) => c.fourcc === 'VP8 ' || c.fourcc === 'VP8L');
  if (image === undefined) malformed('no image');
  if (image.fourcc === 'VP8 ' && list.some((c) => c.fourcc === 'ALPH')) want.push('ALPH');
  want.push(image.fourcc);
  if (flags & FLAG_EXIF) want.push('EXIF');
  if (list.length - 1 !== want.length) malformed('chunks a cleaned file never holds');
  for (let k = 0; k < want.length; k++) {
    if ((list[k + 1] as Chunk).fourcc !== want[k]) malformed('chunk order');
  }
  const size = frameSize(image);
  if (u24le(head.data, 4) + 1 !== size.width || u24le(head.data, 7) + 1 !== size.height) {
    malformed('canvas size');
  }
  if (image.fourcc === 'VP8 ' && Boolean(flags & FLAG_ALPHA) !== want.includes('ALPH')) {
    malformed('alpha flag');
  }
  for (const c of list.slice(1)) {
    if (c.fourcc === 'ICCP' && !isRebuiltIcc(c.data)) malformed('ICCP');
    if (c.fourcc === 'EXIF' && !isOrientationTiff(c.data)) malformed('EXIF other than orientation');
    if (c.fourcc === 'ALPH') checkAlpha(c);
  }
}
