/**
 * **PNG: the cleaner, and its verifier** (B06-6).
 *
 * **The cleaner** walks the chunks from the signature to IEND, checks every chunk's CRC (a length a
 * corruption changed can't then make a metadata chunk read as image data), and writes a new file of
 * the chunks it keeps, in one fixed order. It **allow-lists**; nothing is kept by not being named:
 *
 * - **Kept, each checked at its exact size for the image's color type:** IHDR, PLTE, IDAT (the run
 *   of them, unchanged), IEND; the color and display chunks `cICP`, `cHRM`, `gAMA`, `sRGB`, `mDCv`,
 *   `cLLi`, `sBIT`, `tRNS`, `bKGD`, `pHYs` (numbers only, no text) — when they stand before the
 *   image data, where PNG places them.
 * - **Rebuilt:** the color profile (`iCCP`), from its color numbers (`icc.ts`), stored uncompressed;
 *   and, when the image was turned, an `eXIf` holding the orientation alone. The orientation is read
 *   as ImageIO reads it: from an ImageMagick raw EXIF profile (a `tEXt` or `zTXt` keyed `Raw profile
 *   type exif`, `rawProfile.ts`) ahead of the first `eXIf` before the image data, two that differ
 *   refused; where neither gives one ImageIO honors, an `iTXt` XMP packet or a raw XMP profile that
 *   could turn the picture is refused (`xmp.ts`). The facts (`exifFacts.ts`) are read from the first
 *   `eXIf` alone: a raw profile is read for its orientation and nothing else.
 * - **Dropped:** `tEXt`, `zTXt`, `iTXt` (XMP rides in one), `eXIf`, `tIME`, `caBX` (C2PA), `sPLT`,
 *   `hIST`, `oFFs`, `pCAL`, `sCAL`, `sTER`, `dSIG`, every private or unknown ancillary chunk, and
 *   everything after IEND. **A color, display or `eXIf` chunk after the image data is dropped too**,
 *   never moved ahead of it: a decoder ignores one there, so moving it would change how the picture
 *   looks (a `gAMA` of 1.0 after IDAT is no gamma at all; before IDAT it brightens every pixel).
 * - **Unsupported:** an animated PNG (`acTL`: more than one image); a raw EXIF or XMP profile in any
 *   form but ImageMagick's, or a second of either; an EXIF orientation ImageIO reads apart from
 *   other readers (`orientation.ts`); an EXIF resolution, the `eXIf`'s or the raw profile's, that
 *   ImageIO shows in another pixel shape than the cleaned file would (unequal axes, or square over
 *   a `pHYs` that isn't); and a profile the cleaner drops beside a `gAMA`, which ImageIO may have
 *   drawn as hidden behind it, unless the gamma and chromaticities are drawn as none
 *   (`checkUnmaskedGamma`).
 * - **Malformed**, among the format's other rules, where ImageIO would draw the file otherwise than
 *   the cleaner keeps it: a profile and `sRGB` both (ImageIO draws by the first; PNG says they
 *   should not both appear); a second `iCCP` (ImageIO draws by the last; refused before it is
 *   inflated, so a file of thousands costs one inflate), a second `gAMA` (ImageIO draws by
 *   neither) or a second `cHRM` (not by the first); an `sRGB` intent past 3, which ImageIO draws in
 *   other colors; and a `gAMA`, `cHRM`, `sRGB` or `iCCP` after the palette, which ImageIO ignores
 *   there and the cleaner's one order would move ahead of it. A second of the other color and
 *   display chunks is dropped, the first kept: ImageIO draws by the first `cICP` and `tRNS`, and no
 *   second `sRGB`, `sBIT` or `bKGD` changed its pixels.
 * - **Too large:** an image whose data inflates past {@link MAX_PNG_INFLATED} (its header says so);
 *   the text the cleaner reads, all of it together, past {@link MAX_TEXT_INFLATED}; a profile past
 *   1 MiB of a kind the rebuild reads, as in every format (`largeIcc`).
 *
 * **The verifier**, a second pass over the bytes (sharing the chunk walker, the header and the
 * chunk-size rules; see `index.ts`): the signature, then exactly
 * `IHDR [eXIf] [cICP] [cHRM] [gAMA] [iCCP | sRGB] [mDCv] [cLLi] [sBIT] [PLTE] [tRNS] [bKGD] [pHYs]
 * IDAT+ IEND`, each at most once and in that order, every length the one its type allows, every CRC
 * right, the profile in the stored form the cleaner writes and rebuilt, the `eXIf` the orientation
 * block alone, not one byte after IEND — and **the image data inflated, keeping none of it**
 * (`zlib.ts`): one zlib stream across the IDATs that writes exactly the bytes the header implies
 * (its rows, their filter bytes, the Adam7 passes) and ends at the last IDAT's last byte. That is
 * what refuses text after the stream's end inside the last IDAT, or an IDAT after the stream ended:
 * both pass every chunk rule, and a decoder never reads them. The inflate is the verifier's alone;
 * the cleaner copies the IDAT run unchanged, so checking it twice would prove nothing more. A fault
 * the inflate finds is the file's own (a `DataFault`: `cleanImage` answers `malformed`).
 */

import {
  alloc,
  be32,
  bytesOf,
  concat,
  copyOf,
  crc32,
  DataFault,
  fourcc,
  latin1,
  malformed,
  metered,
  startsWith,
  TooLarge,
  tooLarge,
  Unsupported,
  u32be,
  unsupported,
  verdict,
} from './bytes';
import type { RefusalWhere } from './details';
import { isRebuiltIcc, MAX_ICC_INPUT, ofDrawnKind, rebuildIcc, refuseLargeIcc } from './icc';
import type { Cleaned } from './jpeg';
import {
  exifResolution,
  honoredOrientation,
  isOrientationTiff,
  orientationTiff,
} from './orientation';
import { MAX_RAW_EXIF, RAW_PROFILE_EXIF, RAW_PROFILE_XMP, RawProfile } from './rawProfile';
import { XmpScan } from './xmp';
import {
  checkPngData,
  WINDOW as INFLATE_WINDOW,
  inflateZlib,
  inflateZlibInto,
  readStoredZlib,
  storedZlib,
} from './zlib';

/**
 * **The most bytes a PNG's image data may inflate to: 256 MiB.** The verifier inflates every byte of
 * it, so this and the cap on dynamic blocks (`zlib.ts`) bound its time: a stream at this cap, in
 * codes longer than the inflater's lookup, is the slowest legal PNG found without text, and with
 * an XMP packet of `n` at {@link MAX_TEXT_INFLATED} beside it the slowest found, inside the 2 s
 * budget (the measured figures, the budget and what is owed are `index.ts`'s, under "A time"). It
 * covers what a 10 MB PNG
 * honestly holds: an 8K screenshot (7680 x 4320 RGBA, 133 MB) or a full-page capture 2880 pixels
 * wide and 16,384 tall (189 MB); a photo's data barely deflates, so a 10 MB photo inflates to
 * 20–30 MB.
 */
export const MAX_PNG_INFLATED = 256 * 1024 * 1024;

export const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
/**
 * The color chunks PNG places before the palette, each of which ImageIO ignores after it: a file
 * that holds one there is refused (`malformed`), as the cleaner's one order would move it ahead.
 */
const COLOR = new Set(['gAMA', 'cHRM', 'sRGB', 'iCCP']);

/**
 * **Every chunk type PNG defines**, in the casing it defines (the third edition's `mDCV` and `cLLI`
 * beside the draft's `mDCv` and `cLLi`, which the cleaner keeps), and C2PA's `caBX`. A chunk type
 * that equals one of these with its letters in another case is a near miss.
 */
const DEFINED = new Set(
  (
    'IHDR PLTE IDAT IEND tRNS cHRM gAMA iCCP sBIT sRGB cICP mDCV mDCv cLLI cLLi tEXt zTXt iTXt ' +
    'bKGD hIST pHYs sPLT eXIf tIME acTL fcTL fdAT oFFs pCAL sCAL gIFg gIFx gIFt sTER dSIG fRAc caBX'
  ).split(' '),
);
const DEFINED_FOLDED = new Set([...DEFINED].map((t) => t.toLowerCase()));
/** The text keywords ImageMagick writes a raw profile under; the two ImageIO reads among them. */
const RAW_PROFILES = new Set(
  ['exif', 'xmp', 'APP1', 'iptc', 'icc', 'icm', '8bim'].map((n) => `Raw profile type ${n}`),
);

/**
 * **A near miss of a chunk type or a metadata keyword is refused**, wherever it stands: a chunk type
 * that is a {@link DEFINED} one with its letters in another case (`iccp`, `ICCP`, `exif`, `gama`,
 * `srgb`, `cicp`, `phys`, `trns`, `actl`…), and a text chunk whose keyword, without the white space
 * around it and in lower case, begins `xml:com.adobe.xmp` or `raw profile type` yet is not the
 * exact form the cleaner reads or knows (an `iTXt` keyword beginning `XML:com.adobe.xmp`; a
 * {@link RAW_PROFILES} keyword in a `tEXt` or `zTXt`). A decoder may read a chunk by a looser test
 * than the cleaner's, and the cleaner does not depend on knowing exactly how loose.
 */
function checkNames(type: string, d: Uint8Array): void {
  if (!DEFINED.has(type) && DEFINED_FOLDED.has(type.toLowerCase()))
    malformed('a near-miss chunk name');
  if (type !== 'tEXt' && type !== 'zTXt' && type !== 'iTXt') return;
  const nul = d.indexOf(0);
  const keyword = String.fromCharCode(...d.subarray(0, Math.min(nul < 0 ? d.length : nul, 80)));
  const bare = keyword.trim().toLowerCase();
  if (bare.startsWith('xml:com.adobe.xmp')) {
    if (type !== 'iTXt' || !keyword.startsWith(XMP_KEYWORD)) malformed('a near-miss chunk name');
  } else if (bare.startsWith('raw profile type')) {
    // A raw profile keyword ImageIO reads only begun (`Raw profile type exifX`) is the raw profile
    // reader's to refuse, as another form.
    const read = keyword.startsWith(RAW_PROFILE_EXIF) || keyword.startsWith(RAW_PROFILE_XMP);
    if (!read && (type === 'iTXt' || !RAW_PROFILES.has(keyword)))
      malformed('a near-miss chunk name');
  }
}

/** The kept order; IDAT and IEND follow. */
const ORDER = [
  'IHDR',
  'eXIf',
  'cICP',
  'cHRM',
  'gAMA',
  'iCCP',
  'sRGB',
  'mDCv',
  'cLLi',
  'sBIT',
  'PLTE',
  'tRNS',
  'bKGD',
  'pHYs',
] as const;
type Kept = (typeof ORDER)[number];
const FIXED: Partial<Record<Kept, number>> = {
  cICP: 4,
  cHRM: 32,
  gAMA: 4,
  sRGB: 1,
  mDCv: 24,
  cLLi: 8,
  pHYs: 9,
};
/** The refusal for each kept chunk at a size its rules don't allow. */
const SIZE_WHERE: Record<Exclude<Kept, 'eXIf' | 'iCCP'>, RefusalWhere> = {
  IHDR: 'IHDR size',
  cICP: 'cICP size',
  cHRM: 'cHRM size',
  gAMA: 'gAMA size',
  sRGB: 'sRGB size',
  mDCv: 'mDCv size',
  cLLi: 'cLLi size',
  sBIT: 'sBIT size',
  PLTE: 'PLTE size',
  tRNS: 'tRNS size',
  bKGD: 'bKGD size',
  pHYs: 'pHYs size',
};
const ICC_KEYWORD = 'ICC profile';
/** The bit depths each color type allows. */
const DEPTHS: Record<number, number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

export function pngChunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const t = latin1(type);
  return concat([be32(data.length), t, data, be32(crc32([t, data]))]);
}

type Header = { width: number; height: number; depth: number; color: number; interlaced: boolean };

function header(d: Uint8Array): Header {
  if (d.length !== 13) malformed('IHDR length');
  const width = u32be(d, 0);
  const height = u32be(d, 4);
  const depth = d[8] as number;
  const color = d[9] as number;
  if (width === 0 || height === 0 || width > 0x7fffffff || height > 0x7fffffff) malformed('size');
  if (!DEPTHS[color]?.includes(depth)) malformed('bit depth');
  if (d[10] !== 0 || d[11] !== 0 || (d[12] as number) > 1) malformed('IHDR methods');
  return { width, height, depth, color, interlaced: d[12] === 1 };
}

/** Adam7's passes: where each starts and how far apart its pixels are, across then down. */
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

/**
 * **The bytes a PNG's image data inflates to**, from its header: each row's filter byte and pixels,
 * for the one image or for each of Adam7's seven sub-images (an empty pass has no rows and no filter
 * bytes). Past 2^53 the sum loses precision, but only ever far past {@link MAX_PNG_INFLATED}.
 */
export function pngDataSize(h: Header): number {
  const bits = h.depth * ([1, 0, 3, 1, 2, 0, 4][h.color] as number);
  const rows = (w: number, n: number) =>
    w === 0 || n === 0 ? 0 : n * (1 + Math.ceil((w * bits) / 8));
  if (!h.interlaced) return rows(h.width, h.height);
  let total = 0;
  for (const [x, y, dx, dy] of ADAM7) {
    total += rows(
      Math.ceil(Math.max(0, h.width - x) / dx),
      Math.ceil(Math.max(0, h.height - y) / dy),
    );
  }
  return total;
}

/** Whether a kept chunk's payload is the size its type and the image's color type allow. */
function sizeOk(type: Kept, d: Uint8Array, h: Header, paletteEntries: number): boolean {
  const fixed = FIXED[type];
  if (fixed !== undefined) {
    if (d.length !== fixed) return false;
    if (type === 'sRGB') return (d[0] as number) <= 3;
    if (type === 'pHYs') return (d[8] as number) <= 1;
    return true;
  }
  const c = h.color;
  switch (type) {
    case 'PLTE':
      return (
        c !== 0 &&
        c !== 4 &&
        d.length > 0 &&
        d.length % 3 === 0 &&
        d.length / 3 <= (c === 3 ? 2 ** h.depth : 256)
      );
    case 'tRNS':
      if (c === 0) return d.length === 2;
      if (c === 2) return d.length === 6;
      return c === 3 && d.length > 0 && d.length <= paletteEntries;
    case 'bKGD':
      // A palette image's background is an index into the palette.
      if (c === 3) return d.length === 1 && (d[0] as number) < paletteEntries;
      return d.length === (c === 0 || c === 4 ? 2 : 6);
    case 'sBIT':
      return d.length === [1, 0, 3, 3, 2, 0, 4][c];
    default:
      return false;
  }
}

/** A chunk: its type, payload and where it ends; its CRC checked. */
function chunkAt(b: Uint8Array, i: number): { type: string; data: Uint8Array; end: number } {
  if (i + 12 > b.length) malformed('no IEND');
  const len = u32be(b, i);
  if (len > 0x7fffffff) malformed('chunk length');
  for (let k = 4; k < 8; k++) {
    const c = b[i + k] as number;
    if (!((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a))) malformed('chunk type');
  }
  const end = i + 12 + len;
  if (end > b.length) malformed('chunk runs past the file');
  const crc = u32be(b, end - 4);
  if (crc32([b.subarray(i + 4, i + 8 + len)]) !== crc) malformed('chunk CRC');
  return { type: fourcc(b, i + 4), data: b.subarray(i + 8, i + 8 + len), end };
}

/** **A PNG cleaned** (see the module's head). Throws `Malformed`, `Unsupported` or `TooLarge`. */
export function cleanPng(b: Uint8Array): Cleaned {
  return metered(b.length, () => cleanPngIn(b));
}

function cleanPngIn(b: Uint8Array): Cleaned {
  for (let k = 0; k < 8; k++) if (b[k] !== PNG_SIGNATURE[k]) malformed('not a PNG');
  const first = chunkAt(b, 8);
  if (first.type !== 'IHDR') malformed('IHDR must come first');
  const h = header(first.data);
  if (pngDataSize(h) > MAX_PNG_INFLATED) tooLarge('image data past the inflate cap');
  const kept = new Map<Kept, Uint8Array>();
  // The IDATs are one run, kept as the one range of the file they are: no list grows with them.
  let idatFrom = -1;
  let idatTo = -1;
  // The orientation ImageIO honors in the first eXIf, and in a raw EXIF profile (`undefined`: none).
  let exifTurn: number | null = null;
  // The pixel shapes the EXIF resolutions give (`exifResolution`), the eXIf's and the raw profile's;
  // the XMP's joins them at the end.
  const shapes: ('none' | 'square' | 'other' | 'unsure')[] = [];
  let sawExif = false;
  let rawTurn: number | null | undefined;
  let sawRawXmp = false;
  const xmp = new XmpScan();
  // What is left of the file's one allowance for inflated text.
  const text: TextLeft = { bytes: MAX_TEXT_INFLATED };
  // The first eXIf anywhere, for the facts read from it (`exifFacts.ts`); never written out.
  let exif: Uint8Array | null = null;
  let sawProfile = false;
  let profile: Uint8Array | null = null;
  let i = first.end;
  for (;;) {
    const at = i;
    const c = chunkAt(b, i);
    i = c.end;
    checkNames(c.type, c.data);
    if (c.type === 'IEND') {
      if (idatFrom === -1) malformed('no IDAT');
      break;
    }
    if (c.type === 'IHDR') malformed('a second IHDR');
    if (c.type === 'acTL' || c.type === 'fcTL' || c.type === 'fdAT') unsupported('an animated PNG');
    if (c.type === 'IDAT') {
      if (idatFrom === -1) idatFrom = at;
      else if (idatTo !== at) malformed('IDAT chunks apart');
      idatTo = i;
      continue;
    }
    const afterIdat = idatFrom !== -1;
    if (c.type === 'eXIf' && exif === null) exif = c.data;
    const critical = ((c.type.charCodeAt(0) as number) & 0x20) === 0;
    if (c.type === 'PLTE') {
      if (kept.has('PLTE') || afterIdat) malformed('PLTE out of place');
      if (!sizeOk('PLTE', c.data, h, 0)) malformed('PLTE');
      kept.set('PLTE', c.data);
    } else if (critical) {
      malformed('an unknown critical chunk');
    } else if (afterIdat) {
      // Every chunk kept or read belongs before the image data, and a decoder ignores one after it.
    } else if (c.type === 'eXIf') {
      if (!sawExif) {
        exifTurn = honoredOrientation(c.data);
        shapes.push(exifResolution(c.data));
      }
      sawExif = true;
    } else if (c.type === 'tEXt' || c.type === 'zTXt' || c.type === 'iTXt') {
      const raw = startsWith(c.data, 0, RAW_PROFILE_EXIF)
        ? RAW_PROFILE_EXIF
        : startsWith(c.data, 0, RAW_PROFILE_XMP)
          ? RAW_PROFILE_XMP
          : null;
      if (raw === RAW_PROFILE_EXIF) {
        if (rawTurn !== undefined) unsupported('a second raw profile');
        const tiff = rawExifOf(c.type, c.data, text);
        rawTurn = honoredOrientation(tiff);
        shapes.push(exifResolution(tiff));
      } else if (raw === RAW_PROFILE_XMP) {
        if (sawRawXmp) unsupported('a second raw profile');
        sawRawXmp = true;
        xmp.begin();
        rawText(c.type, c.data, RAW_PROFILE_XMP, 'xmp', Number.MAX_SAFE_INTEGER, text, (d) =>
          xmp.feed(d),
        );
      } else if (c.type === 'iTXt' && startsWith(c.data, 0, XMP_KEYWORD)) {
        xmpOf(c.data, xmp, text);
      }
    } else if (COLOR.has(c.type) && kept.has('PLTE')) {
      // ImageIO ignores a gamma, chromaticities, sRGB or profile after the palette, where the
      // cleaner's one order would move it ahead of it: refused, not moved, and not chosen for.
      malformed('a color chunk after the palette');
    } else if (c.type === 'iCCP') {
      // ImageIO draws by the last of two profiles, and by the first of a profile and sRGB: either
      // is refused, never chosen between, and a second is refused before it is inflated.
      if (sawProfile) malformed('a second iCCP');
      if (kept.has('sRGB')) malformed('both a profile and sRGB');
      profile = iccOf(c.data, text);
      sawProfile = true;
    } else if (c.type === 'sRGB' && c.data.length === 1 && (c.data[0] as number) > 3) {
      // ImageIO draws an intent past the four PNG names in other colors (maxdiff 68 against the
      // cleaned file, probed): refused, never passed on.
      malformed('an sRGB intent past 3');
    } else if (c.type === 'sRGB' && sawProfile) {
      malformed('both a profile and sRGB');
    } else if (c.type === 'gAMA' && kept.has('gAMA')) {
      // Of two, ImageIO draws by neither gamma, and not by the first chromaticities.
      malformed('a second gAMA');
    } else if (c.type === 'cHRM' && kept.has('cHRM')) {
      malformed('a second cHRM');
    } else if ((ORDER as readonly string[]).includes(c.type) && !kept.has(c.type as Kept)) {
      const type = c.type as Kept;
      const palette = (kept.get('PLTE')?.length ?? 0) / 3;
      // A palette image's tRNS and bKGD need the palette's size (a tRNS no longer than it, a bKGD
      // an index into it): before the palette, past it, or the wrong size, they are dropped.
      if (sizeOk(type, c.data, h, palette)) kept.set(type, c.data);
    }
  }
  if (h.color === 3 && !kept.has('PLTE')) malformed('a palette image with no palette');
  // ImageIO turns by a raw EXIF profile's orientation ahead of an eXIf chunk's: two that differ are
  // refused, never chosen between. Where neither gives one it honors, it turns by the XMP's.
  if (rawTurn !== undefined && sawExif && rawTurn !== exifTurn) {
    unsupported('two orientations that differ');
  }
  const honored = rawTurn !== undefined ? rawTurn : exifTurn;
  if (honored === null && xmp.unsure()) unsupported('an orientation in XMP');
  // ImageIO shows the picture at its EXIF resolution's pixel shape, else its XMP's, else pHYs's (a
  // pHYs of no unit it ignores): one the cleaned file, which keeps pHYs and no EXIF or XMP
  // resolution, could show in another shape is refused.
  shapes.push(xmp.shape());
  const phys = kept.get('pHYs');
  const squarePhys = phys === undefined || phys[8] === 0 || u32be(phys, 0) === u32be(phys, 4);
  if (
    shapes.includes('other') ||
    shapes.includes('unsure') ||
    (shapes.includes('square') && !squarePhys)
  ) {
    unsupported('a resolution ImageIO shows otherwise');
  }
  if (sawProfile && profile === null) checkUnmaskedGamma(kept.get('gAMA'), kept.get('cHRM'));
  const orientation = honored ?? 1;

  const out: Uint8Array[] = [PNG_SIGNATURE, pngChunk('IHDR', first.data)];
  for (const type of ORDER.slice(1)) {
    if (type === 'eXIf') {
      if (orientation !== 1) out.push(pngChunk('eXIf', orientationTiff(orientation)));
    } else if (type === 'iCCP') {
      if (profile !== null) out.push(pngChunk('iCCP', profileChunk(profile)));
    } else {
      const d = kept.get(type);
      if (d !== undefined) out.push(pngChunk(type, d));
    }
  }
  out.push(b.subarray(idatFrom, idatTo), pngChunk('IEND', alloc(0)));
  return { bytes: concat(out), width: h.width, height: h.height, orientation, exif };
}

/** The keyword ImageIO reads an `iTXt` chunk's XMP under (as a prefix: probed). */
const XMP_KEYWORD = 'XML:com.adobe.xmp';
/**
 * **The most bytes all of a PNG's text may inflate to, together: 4 MiB.** Every text the cleaner
 * inflates to read — an `iTXt` XMP packet, a raw EXIF or XMP profile in a `zTXt` — draws on this one
 * allowance, so no number of chunks multiplies it: each inflate is charged what it wrote and at
 * least the 32 KiB window it holds, so at most 128 run. A color profile inflated past 1 MiB to learn
 * its length draws on it too, for what it inflates past that MiB (`largeIcc`). Past it the file is
 * refused (`tooLarge`). It is what bounds the XMP scan, which reads a byte in up to 30 ns (a packet
 * of `n`, the letter every name it looks for ends in), so the scan beside an image whose data
 * inflates at its cap stays inside the time budget (`index.ts`, under "A time"). It was once 16 MiB
 * a chunk, with no bound on the chunks: 32 packets of `n` were read for 15 s. A raw EXIF profile
 * at its 1 MiB cap is 2.0 MiB of text; of the real files, the most text one inflates is 17 KB.
 */
export const MAX_TEXT_INFLATED = 4 * 1024 * 1024;

/** What is left of a file's one allowance for inflated text ({@link MAX_TEXT_INFLATED}). */
type TextLeft = { bytes: number };

/**
 * **A PNG's compressed text inflated into `sink`**, charged to the file's one allowance: the bytes
 * it wrote (a stream broken partway counts those `sink` was not yet handed), and at least the
 * inflater's window. Past what is left the file is refused (`tooLarge`); a stream broken otherwise
 * throws its `DataFault`, charged all the same.
 */
function inflateText(z: Uint8Array, left: TextLeft, sink: (written: Uint8Array) => void): void {
  let wrote = 0;
  try {
    inflateZlibInto(z, left.bytes, sink, (n) => {
      wrote = n;
    });
  } catch (err) {
    if (err instanceof DataFault && err.where === 'inflated past its size') {
      tooLarge('text past the inflate cap');
    }
    chargeText(left, wrote);
    throw err;
  }
  chargeText(left, wrote);
}

function chargeText(left: TextLeft, wrote: number): void {
  const cost = Math.max(wrote, INFLATE_WINDOW);
  if (cost > left.bytes) tooLarge('text past the inflate cap');
  left.bytes -= cost;
}

/**
 * A raw profile's text (`rawProfile.ts`) handed to `out` as it decodes: the chunk a `tEXt` or a
 * `zTXt` under exactly `keyword`, else refused.
 */
function rawText(
  type: string,
  d: Uint8Array,
  keyword: string,
  name: string,
  max: number,
  left: TextLeft,
  out: (bytes: Uint8Array) => void,
): void {
  const at = keyword.length;
  if (type === 'iTXt' || d[at] !== 0) unsupported('a raw profile of another form');
  const profile = new RawProfile(name, out, max);
  if (type === 'tEXt') profile.feed(d.subarray(at + 1));
  else {
    if (d[at + 1] !== 0) unsupported('a raw profile of another form');
    inflateText(d.subarray(at + 2), left, (w) => profile.feed(w));
  }
  profile.end();
}

/** A raw EXIF profile's TIFF block, read from its exact form and its `Exif` header. */
function rawExifOf(type: string, d: Uint8Array, left: TextLeft): Uint8Array {
  const parts: Uint8Array[] = [];
  rawText(type, d, RAW_PROFILE_EXIF, 'exif', MAX_RAW_EXIF, left, (b) => parts.push(copyOf(b)));
  const exif = concat(parts);
  if (!startsWith(exif, 0, 'Exif\0\0')) unsupported('a raw profile of another form');
  return exif.subarray(6);
}

/**
 * An `iTXt` chunk's XMP, fed to the scan: uncompressed, or deflated (flag 1, method 0) and read as
 * it inflates. Anything else, or a stream that fails, is a packet the scan can't read (ImageIO
 * reads neither another method nor a broken stream, but one is never guessed about).
 */
function xmpOf(d: Uint8Array, xmp: XmpScan, left: TextLeft): void {
  const k = d.indexOf(0);
  const lang = k < 0 ? -1 : d.indexOf(0, k + 3);
  const translated = lang < 0 ? -1 : d.indexOf(0, lang + 1);
  if (translated < 0) {
    xmp.fail();
    return;
  }
  const text = d.subarray(translated + 1);
  const flag = d[k + 1];
  const method = d[k + 2];
  xmp.begin();
  if (flag === 0) xmp.feed(text);
  else if (flag === 1 && method === 0) {
    try {
      inflateText(text, left, (w) => xmp.feed(w));
    } catch (err) {
      if (!(err instanceof DataFault)) throw err;
      xmp.fail();
    }
  } else xmp.fail();
}

/** sRGB's chromaticities in `cHRM`'s units (100,000ths): white, red, green and blue, x then y. */
const SRGB_CHROMATICITIES = [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000];

/**
 * **A gamma a dropped profile hid.** ImageIO draws a PNG by its `gAMA` (and with it its `cHRM`)
 * only where no profile stands in front of them, and some profiles it can't draw by stand there
 * all the same (probed: a gamma of 1.0 brightens the picture by up to 73/255, and under a profile
 * whose keyword is empty, whose method byte is 1, or that is cut short, it is drawn as no gamma;
 * under a printer's or a lookup-table profile it is drawn). The cleaned file, its profile
 * dropped, would show by them: refused, as the cleaner can't tell which kind ImageIO hides them
 * behind, unless ImageIO draws them as none (a gamma within 5 of sRGB's 45,455, and chromaticities,
 * if any, within 5 of sRGB's: probed, 0/255; 45,440, or chromaticities 50 off, differ by 7 and 10).
 * No real file the reviews hold has a profile the cleaner drops beside a `gAMA`.
 */
function checkUnmaskedGamma(gama: Uint8Array | undefined, chrm: Uint8Array | undefined): void {
  if (gama === undefined) return;
  const g = u32be(gama, 0);
  const near = (v: number, to: number) => Math.abs(v - to) <= 5;
  const asNone =
    near(g, 45455) &&
    (chrm === undefined || SRGB_CHROMATICITIES.every((v, k) => near(u32be(chrm, 4 * k), v)));
  if (!asNone) unsupported('a gamma a dropped profile hid');
}

/**
 * An `iCCP` chunk's profile, inflated and rebuilt; `null` when unreadable or not one we rebuild. A
 * call's budget spent is no unreadable profile: that refusal stands. One that inflates past
 * {@link MAX_ICC_INPUT} is answered as a JPEG's or a WebP's is ({@link largeIcc}).
 */
function iccOf(d: Uint8Array, left: TextLeft): Uint8Array | null {
  const nul = d.indexOf(0);
  if (nul < 1 || nul > 79 || d[nul + 1] !== 0) return null;
  const z = d.subarray(nul + 2);
  try {
    return rebuildIcc(inflateZlib(z, MAX_ICC_INPUT));
  } catch (err) {
    // A profile the rebuild refuses refuses the file, as in every format; one it can't read is dropped.
    if (err instanceof TooLarge || err instanceof Unsupported) throw err;
    if (err instanceof DataFault && err.where === 'inflated past its size')
      return largeIcc(z, left);
    return null;
  }
}

/** The bytes of a profile's header `largeIcc` keeps: all `refuseLargeIcc` reads. */
const ICC_HEAD = 128;

/** Thrown from `largeIcc`'s reader to end an inflate once the answer is known. */
class Enough extends Error {}

/**
 * **A profile that inflates past {@link MAX_ICC_INPUT}, answered by its header and its length**, as
 * `refuseLargeIcc` answers a JPEG's and a WebP's: refused (`tooLarge`) when the header is of a kind
 * the rebuild reads and its size field no larger than the profile, so that ImageIO draws by it;
 * dropped otherwise. Its length is learned by inflating it again, keeping only the header, and only
 * as far as the answer needs: to the header, when that is of no drawn kind at any length; to the
 * size field, when the profile reaches it; else to its end. Past 1 MiB that is charged to the file's
 * text allowance, and a profile still going where the allowance ends is refused, as one that may be
 * as long as its size field says. A stream that breaks partway is a profile no reader reads: dropped.
 */
function largeIcc(z: Uint8Array, left: TextLeft): null {
  const head = alloc(ICC_HEAD);
  let seen = 0;
  let wrote = 0;
  let length: number;
  try {
    inflateZlibInto(
      z,
      MAX_ICC_INPUT + left.bytes,
      (w) => {
        if (seen < ICC_HEAD) head.set(w.subarray(0, ICC_HEAD - seen), seen);
        seen += w.length;
        if (seen < ICC_HEAD) return;
        if (!ofDrawnKind(head, Number.POSITIVE_INFINITY) || seen >= u32be(head, 0)) {
          throw new Enough();
        }
      },
      (n) => {
        wrote = n;
      },
    );
    length = seen;
  } catch (err) {
    if (err instanceof Enough) length = seen;
    else if (err instanceof DataFault && err.where === 'inflated past its size') {
      length = Number.POSITIVE_INFINITY;
    } else if (err instanceof DataFault) return null;
    else throw err;
  } finally {
    left.bytes -= Math.max(0, wrote - MAX_ICC_INPUT);
  }
  refuseLargeIcc(head, length);
  return null;
}

function profileChunk(profile: Uint8Array): Uint8Array {
  return concat([latin1(ICC_KEYWORD), bytesOf(0, 0), storedZlib(profile)]);
}

// ── The verifier ──────────────────────────────────────────────────────────────────────────────────

/** **Whether `b` is a cleaned PNG**: `null` when it is, else the rule it broke. Never throws. */
export function verifyPng(b: Uint8Array): string | null {
  return verdict(b, checkPng);
}

/** **`b` checked as a cleaned PNG**: throws the rule it broke (`Malformed`, or `DataFault`). */
export function checkPng(b: Uint8Array): void {
  for (let k = 0; k < 8; k++) if (b[k] !== PNG_SIGNATURE[k]) malformed('png signature');
  const first = chunkAt(b, 8);
  if (first.type !== 'IHDR') malformed('IHDR first');
  const h = header(first.data);
  const size = pngDataSize(h);
  if (size > MAX_PNG_INFLATED) malformed('image data past the inflate cap');
  let at = 1;
  let i = first.end;
  let palette = 0;
  let sawProfile = false;
  let idatFrom = -1;
  for (;;) {
    const start = i;
    const c = chunkAt(b, i);
    i = c.end;
    if (c.type === 'IEND') {
      if (idatFrom === -1 || c.data.length !== 0) malformed('IEND');
      if (i !== b.length) malformed('bytes after IEND');
      if (h.color === 3 && palette === 0) malformed('no palette');
      checkPngData(b, idatFrom, start, size);
      return;
    }
    if (c.type === 'IDAT') {
      if (idatFrom === -1) idatFrom = start;
      at = ORDER.length;
      continue;
    }
    if (idatFrom !== -1) malformed('a chunk after the image data');
    const pos = (ORDER as readonly string[]).indexOf(c.type);
    if (pos < at) malformed('a chunk a cleaned file never holds, or out of order');
    at = pos + 1;
    const type = c.type as Kept;
    if (type === 'eXIf') {
      if (!isOrientationTiff(c.data)) malformed('eXIf other than the orientation');
    } else if (type === 'iCCP') {
      verifyProfileChunk(c.data);
      sawProfile = true;
    } else {
      if (type === 'sRGB' && sawProfile) malformed('both a profile and sRGB');
      if (!sizeOk(type, c.data, h, palette)) malformed(SIZE_WHERE[type]);
      if (type === 'PLTE') palette = c.data.length / 3;
    }
  }
}

function verifyProfileChunk(d: Uint8Array): void {
  const keyword = latin1(ICC_KEYWORD);
  for (let k = 0; k < keyword.length; k++) if (d[k] !== keyword[k]) malformed('iCCP keyword');
  if (d[keyword.length] !== 0 || d[keyword.length + 1] !== 0) malformed('iCCP method');
  const profile = readStoredZlib(d.subarray(keyword.length + 2));
  if (profile === null || !isRebuiltIcc(profile)) malformed('iCCP profile');
}
