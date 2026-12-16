/**
 * **JPEG: the cleaner, and its verifier** (B06-6).
 *
 * **The cleaner** walks the marker segments from SOI to the first EOI and writes a new file:
 *
 * - **Kept:** the frame (one SOF: baseline, extended or progressive Huffman, 8-bit), the quantization
 *   and Huffman tables, the restart interval, every scan header and its compressed data, unchanged
 *   — but for one restart marker past the count directly before EOI, at the end of a sequential
 *   file's last scan, which is left out ({@link extraRestart}: Samsung's Galaxy S10 writes one).
 * - **Rebuilt, never copied:** a JFIF header (its version, units and density; no thumbnail); an Adobe
 *   marker reduced to its color-transform byte, which decoding needs for RGB and CMYK files; the color
 *   profile, rebuilt from its color numbers (`icc.ts`); and, when the photo was turned, a fresh EXIF
 *   block holding the orientation alone (`orientation.ts`).
 * - **Dropped:** every other APPn (EXIF with its GPS, maker notes and thumbnail; XMP and extended
 *   XMP; IPTC/Photoshop; MPF and the preview images it points at; FlashPix, JUMBF/C2PA, Ducky, vendor
 *   segments), every COM, fill bytes, and everything after the first EOI (a second image, a Pixel's
 *   motion-photo video, a Samsung trailer, an appended archive). A JFIF header, EXIF block, profile
 *   or Adobe marker is read only before the first scan, for the picture and the facts alike; one
 *   after it is dropped unread, as ImageIO and libjpeg ignore it there (a profile or orientation
 *   read from there would show the cleaned file otherwise than the original).
 * - **Unsupported:** arithmetic coding, lossless, hierarchical and JPEG-LS frames, and anything but
 *   8-bit samples (a 12-bit JPEG); an Adobe transform other than 0, 1 or 2, which libjpeg reads
 *   as YCbCr where a file without the marker may read as RGB; an EXIF orientation ImageIO reads
 *   apart from other readers (`orientation.ts`); and, where the first EXIF block gives no
 *   orientation ImageIO honors, an XMP packet before the scan — each exact-signature APP1, and the
 *   ExtendedXMP segments joined — that could turn the picture (`xmp.ts`); and an EXIF resolution
 *   ImageIO shows in another pixel shape than the cleaned file would (`orientation.ts`); two
 *   sequences of profile chunks where either is one the rebuild reads (ImageIO draws by the first);
 *   and profile chunks that don't add up (numbers or counts that disagree, missing or out of order)
 *   when ImageIO, joining them in file order, draws by them (`joinIcc`); ones it draws none by
 *   are dropped.
 * - **Malformed**, among the format's other rules, where a decoder would choose otherwise than the
 *   cleaner: a second Adobe marker (libjpeg decodes by the last), a JFIF header after the frame
 *   (libjpeg reads it, and it chooses the color space over an Adobe marker), more than 255
 *   profile chunks, and a Huffman table that is no real one, read by a scan or not
 *   ({@link checkHuffman}: ImageIO drew a file with such a table no scan reads otherwise than the
 *   same file without it).
 *
 * **The verifier** parses the cleaned bytes again against the grammar of a cleaned file and fails
 * closed on anything else (it shares the table and frame readers with the cleaner; `index.ts` says
 * what that leaves unseen):
 *
 *     SOI [APP0 JFIF] [APP1 orientation] [APP2 profile] [APP14 Adobe]      (each at most once, in order)
 *     table* SOF table* SOS data ( table* SOS data )* EOI                     (nothing after EOI)
 *
 * where a table is DQT, DHT or DRI; every segment's length is exactly what its own fields declare
 * (a DQT's tables, a DHT's counts and symbols, a frame's components, a scan's components); markers
 * follow one another with no fill bytes and no gap; inside compressed data every `FF` is a stuffed
 * `FF 00` or a restart marker, the restart markers run in sequence; one frame; a baseline file's
 * scans cover each component once and EOI follows the last; a progressive file's scans follow the
 * successive-approximation rules and finish every coefficient of every component; and **every scan's
 * data decodes to exactly the blocks the frame declares** (`jpegScan.ts`), which is the rule that
 * closes the spike's 11 failures. What only the verifier checks of the bytes the cleaner copied — the
 * scans' data, the progression, the scan headers' order and spectral rules, the Huffman codes, a
 * component count other than 1, 3 or 4 — is a fault in the file (`DataFault`: `malformed`).
 */

import {
  be16,
  bytesOf,
  charge,
  concat,
  dataFault,
  latin1,
  malformed,
  metered,
  release,
  startsWith,
  startsWithFolded,
  tooLarge,
  u16be,
  unsupported,
  verdict,
} from './bytes';
import { isRebuiltIcc, MAX_ICC_INPUT, rebuildIcc, refuseLargeIcc } from './icc';
import {
  BITSET_BYTES,
  checkProgressiveRoom,
  decodeScan,
  type Frame,
  frameBlocks,
  type HuffTable,
  huffTable,
  makeFrame,
  maxScans,
  progressiveRoom,
  type Scan,
  ScanState,
  scanIntervals,
} from './jpegScan';
import {
  exifResolution,
  honoredOrientation,
  isOrientationTiff,
  ORIENTATION_TIFF_LENGTH,
  orientationTiff,
} from './orientation';
import { EXTENDED_XMP_SIG, ExtendedXmp, XmpScan } from './xmp';

/**
 * What a format's cleaner returns: the cleaned bytes, the picture's stored size (before any turn its
 * orientation asks for), and the EXIF orientation (1–8) the cleaned file carries — for a HEIC, the
 * EXIF value of the turn and mirror its `irot` and `imir` apply. And `exif`: the input's EXIF block
 * (a TIFF block, a view into the input, never copied) that `cleanImage` reads its facts from once the
 * cleaned file is verified (`exifFacts.ts`), or `null`. Nothing of it is in `bytes`.
 */
export type Cleaned = {
  bytes: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
  orientation: number;
  exif: Uint8Array | null;
};

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const DQT = 0xdb;
const DHT = 0xc4;
const DRI = 0xdd;
const APP0 = 0xe0;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP13 = 0xed;
const APP14 = 0xee;
const COM = 0xfe;
/** The frames we keep: baseline, extended sequential and progressive, Huffman-coded. */
const KEPT_FRAMES = new Set([0xc0, 0xc1, 0xc2]);
/** Every other start-of-frame: lossless, hierarchical, arithmetic, JPEG-LS. */
const OTHER_FRAMES = new Set([0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf, 0xf7]);
const TABLES = new Set([DQT, DHT, DRI]);
/** The most pixels a frame may declare: past any phone's 10 MB photo, short of the memory a check takes. */
export const MAX_JPEG_PIXELS = 80_000_000;
const ICC_SIG = 'ICC_PROFILE\0';
/**
 * The most profile chunks read: a profile's chunks are numbered in one byte, so more than 255 can't
 * be one well-formed profile (the largest real one has 42).
 */
export const MAX_ICC_CHUNKS = 255;
const EXIF_SIG = 'Exif\0\0';
/**
 * An XMP packet's APP1 signature. ImageIO reads a packet behind any byte after its 28 characters
 * (the ninth review: `\x01`, `X`, `a`, `<`, a newline, a tab, a space or `\xff` there, and it turned
 * the picture), so every near miss of it is refused ({@link checkSignature}).
 */
const XMP_SIG = 'http://ns.adobe.com/xap/1.0/\0';

/**
 * **Every APPn signature the cleaner or a decoder recognizes**: its name (as written, without its
 * terminator), the marker it belongs in, and its exact form.
 */
const SIGNATURES: readonly (readonly [name: string, marker: number, exact: string])[] = [
  ['Exif', APP1, EXIF_SIG],
  ['http://ns.adobe.com/xap/1.0/', APP1, XMP_SIG],
  ['http://ns.adobe.com/xmp/extension/', APP1, EXTENDED_XMP_SIG],
  ['ICC_PROFILE', APP2, ICC_SIG],
  ['MPF', APP2, 'MPF\0'],
  ['JFIF', APP0, 'JFIF\0'],
  ['JFXX', APP0, 'JFXX\0'],
  ['Adobe', APP14, 'Adobe'],
  ['Photoshop 3.0', APP13, 'Photoshop 3.0\0'],
];

/**
 * **A near miss of a signature is refused**, in any APPn, before the scan or after it: a segment
 * whose payload starts with a {@link SIGNATURES} name, its letters in either case, is either that
 * signature exactly in the marker it belongs in, or the file is refused. A decoder may read a
 * segment by a looser test than the cleaner's (ImageIO reads XMP behind any byte after its name, and
 * joins an `ICC_PROFILE` chunk whatever its twelfth byte), and the cleaner does not depend on knowing
 * exactly how loose. One near form honest software writes is let through: Photoshop's APP13
 * `Adobe_CM` (ExifTool's sample of it), which no decoder reads.
 */
function checkSignature(m: number, p: Uint8Array): void {
  for (const [name, home, exact] of SIGNATURES) {
    if (!startsWithFolded(p, 0, name)) continue;
    if (m === home && startsWith(p, 0, exact)) return;
    if (m === APP13 && startsWith(p, 0, 'Adobe_CM')) return;
    malformed('a near-miss segment signature');
  }
}

function segment(marker: number, payload: Uint8Array): Uint8Array {
  if (payload.length + 2 > 0xffff) malformed('segment too large');
  return concat([bytesOf(0xff, marker), be16(payload.length + 2), payload]);
}

/**
 * Where a scan's compressed data ends: the first `FF` not followed by `00` or a restart marker
 * (fill `FF`s before a marker are not data). Throws on data that runs off the file, or `FF FF` inside
 * the data (fill where only stuffing may stand).
 */
function scanEnd(b: Uint8Array, from: number): number {
  let j = from;
  for (;;) {
    j = b.indexOf(0xff, j);
    if (j === -1 || j + 1 >= b.length) malformed('scan runs past the file');
    const next = b[j + 1] as number;
    if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
      j += 2;
      continue;
    }
    if (next === 0xff) {
      let k = j + 1;
      while (k < b.length && b[k] === 0xff) k++;
      if (k >= b.length) malformed('scan runs past the file');
      const after = b[k] as number;
      if (after === 0x00 || (after >= 0xd0 && after <= 0xd7)) malformed('fill inside scan data');
    }
    return j;
  }
}

/**
 * **The most table definitions a file may hold** — quantization tables, Huffman tables and restart
 * intervals together, however they are grouped into segments. libjpeg writes two quantization tables
 * and four Huffman tables; a progressive file with optimized codes adds one or two Huffman tables
 * before each scan (libjpeg's standard progression: 10 scans), so an honest file holds a few dozen.
 */
export const MAX_JPEG_TABLES = 1024;

/** One table a DQT or DHT segment defines (or a DRI's interval): its bytes, and whether a scan uses it. */
type TableDef = { from: number; to: number; used: boolean };
/** What the cleaner writes, in order: a run of the input, or a table segment and its definitions. */
type Part = { from: number; to: number; marker: number; defs: TableDef[] | null };

/** A DHT definition's slot: its class (DC 0, AC 1) and destination. */
const huffSlot = (tcth: number) => 4 * (tcth >> 4) + (tcth & 15);

/**
 * **A JPEG cleaned** (see the module's head). Throws `Malformed` on a structure that doesn't add up,
 * `Unsupported` on a frame we don't keep, and `TooLarge` on a frame too large to check. Its output is
 * checked by {@link verifyJpeg} before it is ever returned to a caller (`cleanImage`).
 *
 * **A table no scan selects is dropped**: a Huffman table or a restart interval is kept only if some
 * scan comes while it is the one its slot holds and selects that slot (its DC and AC tables, the
 * interval); a quantization table only if some component's **first** scan comes while it is the one
 * its component's slot holds — a decoder latches a component's quantization table at that scan and
 * never reads the slot for it again (libjpeg's `latch_quant_tables`), so a table defined after every
 * component that names its slot has latched is never read — or if it is the one the slot holds at
 * the frame, which ImageIO needs there to decode at all (it refuses a frame naming an empty slot,
 * even when the slot is filled before the scan). A valid table no decoder reads changes no pixel in
 * ImageIO or libjpeg-turbo, wherever it stands (the README's probes); kept, its bytes would be free
 * for anything. A scan uses only the Huffman tables it decodes with ({@link scanReads}: a
 * progressive DC refinement none, a progressive AC scan its AC table, a DC scan its DC table), so a
 * table that only a selector no decoder reads names is dropped. A Huffman table that is no real
 * one is never dropped: it is refused, read or not ({@link checkHuffman}). The one conservative
 * rule left: a frame's quantization table counts even when no scan reads it.
 */
export function cleanJpeg(b: Uint8Array): Cleaned {
  return metered(b.length, () => cleanJpegIn(b));
}

function cleanJpegIn(b: Uint8Array): Cleaned {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== SOI) malformed('not a JPEG');
  let jfif: Uint8Array | null = null;
  let adobe: Uint8Array | null = null;
  // The orientation ImageIO honors in the first EXIF block; where it honors none, the XMP's.
  let honored: number | null = null;
  let sawExif = false;
  let sawApp0 = false;
  let exif: Uint8Array | null = null;
  const xmp = new XmpScan();
  const extended = new ExtendedXmp(xmp);
  const icc: Map<number, Uint8Array> = new Map();
  // A chunk whose number came before: the last of each, for a second sequence.
  const iccAgain: Map<number, Uint8Array> = new Map();
  let iccCount = -1;
  let iccBad = false;
  // Every chunk's data in file order, as ImageIO joins them (`joinIcc`), and how many came before
  // the first APP2 too short to be a chunk (ImageIO stops there), or -1 for none.
  const iccChunks: Uint8Array[] = [];
  let iccStop = -1;
  let iccOutOfOrder = false;
  const parts: Part[] = [];
  let tables = 0;
  let scans = 0;
  let frameComponents = 0;
  // The definition each slot holds now: quantization 0–3, Huffman DC 0–3 and AC 4–7, the interval.
  const quant: (TableDef | null)[] = [null, null, null, null];
  const huff: (TableDef | null)[] = [null, null, null, null, null, null, null, null];
  let interval: TableDef | null = null;
  const componentQuant = new Map<number, number>();
  // The components whose quantization table a scan has latched.
  const latched = new Set<number>();
  let sawSof = false;
  let progressive = false;
  let frame: Frame | null = null;
  let sawSos = false;
  let width = 0;
  let height = 0;
  let i = 2;
  for (;;) {
    if (i >= b.length) malformed('no EOI');
    if (b[i] !== 0xff) malformed('expected a marker');
    while (i < b.length && b[i] === 0xff) i++;
    if (i >= b.length) malformed('no EOI');
    const m = b[i] as number;
    i++;
    if (m === EOI) {
      if (!sawSof || !sawSos) malformed('no image data');
      break;
    }
    if (m === 0x00 || m === 0x01 || m === SOI || (m >= 0xd0 && m <= 0xd7)) {
      malformed('stray marker');
    }
    const len = u16be(b, i);
    if (len < 2 || i + len > b.length) malformed('segment length');
    const payload = b.subarray(i + 2, i + len);
    const end = i + len;
    if (m >= APP0 && m <= 0xef) {
      // Metadata of every kind, read for its few decoding facts and dropped.
      checkSignature(m, payload);
      if (m === APP0 && !sawSos && !sawApp0) {
        // ImageIO shows the picture at the density of the first APP0 before the scan, whatever its
        // signature (probed: `ABCD`, `JFXX`, five NULs; after the frame too), and reads no later
        // one: the cleaner keeps a density only from a JFIF header that comes first.
        sawApp0 = true;
        if (!startsWith(payload, 0, 'JFIF\0')) unsupported('a first APP0 that is no JFIF header');
      }
      if (sawSos) {
        // After the first scan, read for nothing: ImageIO and libjpeg have chosen the color
        // space, profile and orientation by then and ignore a JFIF, EXIF, profile or Adobe
        // segment there, so the cleaner drops it unread, for the picture and for the facts alike.
      } else if (m === APP0 && startsWith(payload, 0, 'JFIF\0') && sawSof) {
        // libjpeg reads a JFIF header up to the first scan, and lets it choose the color space
        // over an Adobe marker's: dropped, it would leave the file decoded in other colors.
        malformed('a JFIF header after the frame');
      } else if (m === APP0 && jfif === null && startsWith(payload, 0, 'JFIF\0')) {
        if (payload.length < 14) malformed('short JFIF');
        jfif = jfifOf(payload);
      } else if (m === APP1 && !sawExif && startsWith(payload, 0, EXIF_SIG)) {
        sawExif = true;
        exif = payload.subarray(6);
        honored = honoredOrientation(exif);
      } else if (m === APP1 && startsWith(payload, 0, XMP_SIG)) {
        // ImageIO reads every one before the scan (probed: of two, it turned by the last).
        xmp.packet(payload.subarray(XMP_SIG.length));
      } else if (m === APP1 && startsWith(payload, 0, EXTENDED_XMP_SIG)) {
        extended.push(payload.subarray(EXTENDED_XMP_SIG.length));
      } else if (m === APP2 && payload.length < 14) {
        if (iccStop === -1) iccStop = iccChunks.length;
      } else if (m === APP2 && startsWith(payload, 0, ICC_SIG)) {
        const seq = payload[12] as number;
        const count = payload[13] as number;
        if (iccChunks.length === MAX_ICC_CHUNKS) malformed('too many color profile chunks');
        iccChunks.push(payload.subarray(14));
        if (iccCount === -1) iccCount = count;
        if (seq !== iccChunks.length) iccOutOfOrder = true;
        if (count !== iccCount || seq < 1 || seq > count) iccBad = true;
        else if (icc.has(seq)) iccAgain.set(seq, payload.subarray(14));
        else icc.set(seq, payload.subarray(14));
      } else if (m === APP14 && startsWith(payload, 0, 'Adobe') && payload.length >= 12) {
        // libjpeg reads every Adobe marker of its full length and decodes by the last one's
        // transform (a shorter one it reads past, as here): a second is refused, never chosen
        // between, and so is a transform it doesn't name, which it reads as YCbCr where no marker
        // at all may read as RGB.
        if (adobe !== null) malformed('a second Adobe marker');
        if ((payload[11] as number) > 2) unsupported('an Adobe transform of another value');
        adobe = adobeOf(payload[11] as number);
      }
    } else if (m === COM) {
      // Dropped.
    } else if (TABLES.has(m)) {
      checkTable(m, payload);
      const defs: TableDef[] = [];
      const at = i + 2;
      for (let k = 0; k < payload.length; ) {
        const size =
          m === DRI
            ? 2
            : m === DQT
              ? 1 + 64 * (((payload[k] as number) >> 4) + 1)
              : 17 + sumCounts(payload, k + 1);
        if (++tables > MAX_JPEG_TABLES) malformed('too many tables');
        const def: TableDef = { from: at + k, to: at + k + size, used: false };
        if (m === DQT) quant[(payload[k] as number) & 15] = def;
        else if (m === DHT) huff[huffSlot(payload[k] as number)] = def;
        else interval = def;
        defs.push(def);
        k += size;
      }
      parts.push({ from: i - 2, to: end, marker: m, defs });
    } else if (KEPT_FRAMES.has(m)) {
      if (sawSof) malformed('a second frame');
      const f = frameOf(m, payload, b.length);
      progressive = m === 0xc2;
      frame = makeFrame(progressive, f.width, f.height, f.components);
      width = f.width;
      height = f.height;
      frameComponents = f.components.length;
      for (const c of f.components) {
        componentQuant.set(c.id, c.tq);
        // The table a component's slot holds at the frame is kept even if the slot is defined again
        // before the component's first scan: ImageIO won't decode a frame naming an empty slot.
        const def = quant[c.tq];
        if (def) def.used = true;
      }
      sawSof = true;
      parts.push({ from: i - 2, to: end, marker: m, defs: null });
    } else if (OTHER_FRAMES.has(m)) {
      unsupported('a JPEG coding we do not keep');
    } else if (m === SOS) {
      if (!sawSof) malformed('scan before frame');
      checkScanHeader(payload);
      if (++scans > maxScans(frameComponents)) malformed('too many scans');
      sawSos = true;
      // The tables this scan selects, as their slots hold them now; a component's quantization
      // table only at its first scan, where a decoder latches it.
      const ns = payload[0] as number;
      const { dc, ac } = scanReads(progressive, payload);
      for (let s = 0; s < ns; s++) {
        const id = payload[1 + 2 * s] as number;
        const q = componentQuant.get(id);
        const sel = payload[2 + 2 * s] as number;
        if (sel >> 4 > 3 || (sel & 15) > 3) malformed('scan table selector');
        if (q !== undefined && !latched.has(id)) {
          const def = quant[q] ?? null;
          if (def === null) malformed('quantization table not defined');
          def.used = true;
          latched.add(id);
        }
        const dcDef = huff[sel >> 4];
        const acDef = huff[4 + (sel & 15)];
        if (dc && dcDef) dcDef.used = true;
        if (ac && acDef) acDef.used = true;
      }
      if (interval !== null) interval.used = true;
      const dataEnd = scanEnd(b, end);
      // One restart marker past the count, at the end of a sequential file's last scan: left out.
      const ids = Array.from({ length: ns }, (_, s) => payload[1 + 2 * s] as number);
      const comps = ids.map((id) => (frame as Frame).components.findIndex((c) => c.id === id));
      const restart = interval === null ? 0 : u16be(b, interval.from);
      const extra =
        !progressive &&
        restart > 0 &&
        !comps.includes(-1) &&
        extraRestart(b, end, dataEnd, scanIntervals(frame as Frame, comps, restart));
      parts.push({ from: i - 2, to: extra ? dataEnd - 2 : dataEnd, marker: m, defs: null });
      i = dataEnd;
      continue;
    } else {
      malformed('unexpected marker');
    }
    i = end;
  }

  extended.end();
  if (honored === null && xmp.unsure()) unsupported('an orientation in XMP');
  // ImageIO shows the picture at its EXIF resolution's pixel shape, else its XMP's, else the JFIF
  // density's (a density of no unit it ignores): one the cleaned file, which keeps the density and
  // no EXIF or XMP resolution, could show in another shape is refused.
  const shapes = [exif === null ? 'none' : exifResolution(exif), xmp.shape()];
  if (
    shapes.includes('other') ||
    shapes.includes('unsure') ||
    (shapes.includes('square') && jfif !== null && !squareDensity(jfif))
  ) {
    unsupported('a resolution ImageIO shows otherwise');
  }
  const orientation = honored ?? 1;
  const head: Uint8Array[] = [bytesOf(0xff, SOI)];
  if (jfif !== null) head.push(segment(APP0, jfif));
  if (orientation !== 1) {
    head.push(segment(APP1, concat([latin1(EXIF_SIG), orientationTiff(orientation)])));
  }
  // The chunks as a profile's: numbered 1 to their count in file order, each once, none after an
  // APP2 that stops ImageIO's reading. Any other chunks the cleaner drops.
  const wellFormed =
    iccChunks.length > 0 &&
    !iccBad &&
    !iccOutOfOrder &&
    iccAgain.size === 0 &&
    icc.size === iccCount &&
    (iccStop === -1 || iccStop === iccChunks.length);
  if (iccChunks.length > 0 && !wellFormed) {
    // Two sequences of a profile: ImageIO draws by the first and ignores the second, where the
    // cleaner would choose. Refused when either is one the rebuild reads.
    if (iccAgain.size > 0 && !iccBad) {
      const again = new Map([...icc, ...iccAgain]);
      if (assembleIcc(icc, iccCount) !== null || assembleIcc(again, iccCount) !== null) {
        unsupported('a second color profile');
      }
    }
    // Chunks that don't add up: dropped where ImageIO draws by none, refused where it draws by them.
    const read = iccStop === -1 ? iccChunks : iccChunks.slice(0, iccStop);
    if (read.length > 0 && joinIcc(read) !== null)
      unsupported('color profile chunks that disagree');
  }
  const profile = wellFormed ? assembleIcc(icc, iccCount) : null;
  if (profile !== null) {
    head.push(segment(APP2, concat([latin1(ICC_SIG), bytesOf(1, 1), profile])));
  }
  if (adobe !== null) head.push(segment(APP14, adobe));
  for (const p of parts) {
    if (p.defs === null || p.defs.every((d) => d.used)) head.push(b.subarray(p.from, p.to));
    else if (p.defs.some((d) => d.used)) {
      const kept = p.defs.filter((d) => d.used).map((d) => b.subarray(d.from, d.to));
      head.push(segment(p.marker, concat(kept)));
    }
  }
  head.push(bytesOf(0xff, EOI));
  return { bytes: concat(head), width, height, orientation, exif };
}

/**
 * **A restart marker one past the count, ending a sequential scan at EOI**, which the cleaner leaves
 * out. Samsung's Galaxy S10 (4032 x 3024, an interval of a quarter of its MCUs: three markers
 * needed, four written) and Casio's EX-S1 write one after their last MCU, directly before EOI;
 * ImageIO and libjpeg decode the file whole, and without those two bytes it shows the same pixels
 * (maxdiff 0, both). So when the scan's data (`[from, end)`, `end` at the `FF` that ends it) ends
 * in a restart marker followed directly by EOI, and that marker carries the index after the last
 * one the scan's `intervals` need, it is left out, and the cleaned file is in the strict form the
 * verifier reads. The verifier, unchanged, then holds the rest: the markers left must be exactly
 * as many as the scan needs and in sequence, so two more, or one out of place before it, is still
 * refused. A marker of another index, one before another marker or after fill, and one in a
 * progressive file's scan, which no real file shows, are copied as they are and refused as before.
 */
function extraRestart(b: Uint8Array, from: number, end: number, intervals: number): boolean {
  return (
    b[end + 1] === EOI &&
    end - 2 >= from &&
    b[end - 2] === 0xff &&
    b[end - 1] === 0xd0 + ((intervals - 1) % 8)
  );
}

/** A DHT table's symbol count: its 16 code-length counts, from `at`. */
function sumCounts(p: Uint8Array, at: number): number {
  let n = 0;
  for (let k = 0; k < 16; k++) n += p[at + k] as number;
  return n;
}

/** Whether a rebuilt JFIF header shows square pixels: a density of no unit, or two equal axes. */
function squareDensity(jfif: Uint8Array): boolean {
  return jfif[7] === 0 || u16be(jfif, 8) === u16be(jfif, 10);
}

/** The JFIF header as the cleaner writes it: version 1.0–1.2, units, density, and no thumbnail. */
function jfifOf(p: Uint8Array): Uint8Array {
  const minor = Math.min(p[6] as number, 2);
  const units = (p[7] as number) <= 2 ? (p[7] as number) : 0;
  const xd = u16be(p, 8) || 1;
  const yd = u16be(p, 10) || 1;
  return concat([latin1('JFIF\0'), bytesOf(1, minor, units), be16(xd), be16(yd), bytesOf(0, 0)]);
}

/** The Adobe marker reduced to its fixed fields: version 100, no flags, the color transform. */
function adobeOf(transform: number): Uint8Array {
  return concat([latin1('Adobe'), be16(100), be16(0), be16(0), bytesOf(transform)]);
}

/** The ICC chunks in order, joined and rebuilt; `null` if any is missing or the rebuild refuses. */
function assembleIcc(chunks: Map<number, Uint8Array>, count: number): Uint8Array | null {
  if (count < 1 || chunks.size !== count) return null;
  const parts: Uint8Array[] = [];
  for (let s = 1; s <= count; s++) parts.push(chunks.get(s) as Uint8Array);
  return joinIcc(parts);
}

/**
 * **Chunks joined as ImageIO joins them**, and rebuilt; `null` when the rebuild keeps no profile —
 * one it can't read, and one it drops though ImageIO draws by it (a lookup table's). ImageIO reads
 * a JPEG's profile as the data of every APP2 before the first scan whose first 11 bytes are
 * `ICC_PROFILE`, whatever the twelfth (a NUL, a space, `X`, `\x01`, `\xff`: the ninth review),
 * joined in file order whatever their numbers and counts say, up to the first APP2 segment shorter
 * than a chunk's 14 bytes of signature and numbers (probed: chunks out of order, missing, repeated,
 * numbered 0 or past their count, of counts that differ, split by the frame header, are drawn
 * whenever the joined data is a profile; an APP2 of 13 bytes or none before or between them leaves
 * none, one of 14 or after them changes nothing; a chunk after the first scan is ignored). Only the
 * exact signature reaches here: any other the near-miss rule refuses (`checkSignature`).
 */
function joinIcc(parts: Uint8Array[]): Uint8Array | null {
  let total = 0;
  for (const c of parts) total += c.length;
  if (total > MAX_ICC_INPUT) {
    // Too large to join: its header (in the first chunks, however small) says whether ImageIO draws it.
    const head: Uint8Array[] = [];
    let held = 0;
    for (const c of parts) {
      if (held >= 132) break;
      head.push(c.subarray(0, 132 - held));
      held += Math.min(c.length, 132 - held);
    }
    refuseLargeIcc(concat(head), total);
    return null;
  }
  const joined = concat(parts);
  try {
    return rebuildIcc(joined);
  } finally {
    release(joined.length);
  }
}

/**
 * A table segment is exactly the size its own fields declare, so nothing can ride inside one; and
 * every Huffman table in it is a real one, whether or not a scan reads it ({@link checkHuffman}).
 */
function checkTable(m: number, p: Uint8Array): void {
  if (m === DQT) {
    let i = 0;
    while (i < p.length) {
      const pq = (p[i] as number) >> 4;
      if (pq > 1 || ((p[i] as number) & 15) > 3) malformed('DQT');
      i += 1 + 64 * (pq + 1);
    }
    if (i !== p.length || p.length === 0) malformed('DQT length');
  } else if (m === DHT) {
    let i = 0;
    while (i < p.length) {
      if (i + 17 > p.length || (p[i] as number) >> 4 > 1 || ((p[i] as number) & 15) > 3) {
        malformed('DHT');
      }
      let n = 0;
      for (let k = 1; k <= 16; k++) n += p[i + k] as number;
      if (n > 256) malformed('DHT count');
      if (i + 17 + n > p.length) malformed('DHT length');
      checkHuffman(p, i);
      i += 17 + n;
    }
    if (p.length === 0) malformed('DHT length');
  } else if (p.length !== 2) malformed('DRI length');
}

/**
 * **A Huffman table is a real one** (T.81 C, F.1.2.1), read by a scan or not: its counts fit a
 * prefix code with the all-ones code of every length left unused, as libjpeg tests it
 * (`jdhuff.c`'s `jpeg_make_d_derived_tbl`: after each length's codes, the next code must still fit
 * that length), and each symbol is one an 8-bit scan can mean: a DC difference's size of at most
 * 11 bits, an AC coefficient's of at most 10 (the low four bits; the high four are the run). A
 * table that breaks one is refused wherever it lies (`malformed`): decoders part on a table no
 * honest file holds (ImageIO drew review 3's `leak/jdc.jpg`, whose unread DC tables hold 255
 * nine-bit codes, 59/255 away from the same file without them, where libjpeg-turbo drew both
 * alike), so it is never tidied away. `p[at]` is the table's class and slot; the caller has checked
 * that its counts and symbols lie within `p`.
 */
function checkHuffman(p: Uint8Array, at: number): void {
  const dc = (p[at] as number) >> 4 === 0;
  let code = 0;
  let n = 0;
  for (let len = 1; len <= 16; len++) {
    const count = p[at + len] as number;
    code += count;
    n += count;
    if (code >= 1 << len) malformed('an invalid Huffman table');
    code <<= 1;
  }
  for (let k = at + 17; k < at + 17 + n; k++) {
    const v = p[k] as number;
    if (dc ? v > 11 : (v & 15) > 10) malformed('an invalid Huffman table');
  }
}

/**
 * A frame's size and components, as the cleaner needs them: 8-bit samples, a size within
 * {@link MAX_JPEG_PIXELS}, and a progressive frame's coefficient bits within the room the memory
 * budget leaves beside an input of `inputBytes` (`progressiveRoom`).
 */
function frameOf(
  m: number,
  p: Uint8Array,
  inputBytes: number,
): {
  width: number;
  height: number;
  components: { id: number; h: number; v: number; tq: number }[];
} {
  if (p.length < 6) malformed('SOF');
  const nf = p[5] as number;
  if (p.length !== 6 + 3 * nf || nf === 0) malformed('SOF length');
  if (p[0] !== 8) unsupported('not 8-bit');
  const height = u16be(p, 1);
  const width = u16be(p, 3);
  if (width === 0 || height === 0) malformed('frame size');
  if (width * height > MAX_JPEG_PIXELS) tooLarge('too many pixels');
  const components: { id: number; h: number; v: number; tq: number }[] = [];
  for (let c = 0; c < nf; c++) {
    const h = (p[7 + 3 * c] as number) >> 4;
    const v = (p[7 + 3 * c] as number) & 15;
    const tq = p[8 + 3 * c] as number;
    if (h < 1 || h > 4 || v < 1 || v > 4 || tq > 3) malformed('frame component');
    components.push({ id: p[6 + 3 * c] as number, h, v, tq });
  }
  if (
    m === 0xc2 &&
    frameBlocks(makeFrame(true, width, height, components)) * BITSET_BYTES >
      progressiveRoom(inputBytes)
  ) {
    tooLarge('a progressive frame past the memory budget');
  }
  return { width, height, components };
}

/**
 * **Which Huffman tables a scan reads** (T.81): a sequential scan both its DC and its AC tables; a
 * progressive DC scan (Ss = 0) its DC table only in its first pass (Ah = 0) — a refinement sends
 * each coefficient's next bit as it is, with no code (G.1.2.1) — and an AC scan (Ss > 0) its AC
 * table only, first pass or refinement alike (G.1.2.2, G.1.2.3). libjpeg reads them so
 * (`jdphuff.c`'s `start_pass_phuff_decoder`). A scan header's selector for a table it doesn't read
 * names nothing: a table only it selects is never decoded with.
 */
function scanReads(progressive: boolean, p: Uint8Array): { dc: boolean; ac: boolean } {
  if (!progressive) return { dc: true, ac: true };
  const ns = p[0] as number;
  const ss = p[1 + 2 * ns] as number;
  const ah = (p[3 + 2 * ns] as number) >> 4;
  return ss === 0 ? { dc: ah === 0, ac: false } : { dc: false, ac: true };
}

function checkScanHeader(p: Uint8Array): void {
  const ns = p[0] as number;
  if (ns < 1 || ns > 4 || p.length !== 1 + 2 * ns + 3) malformed('SOS length');
}

// ── The verifier ──────────────────────────────────────────────────────────────────────────────────

/**
 * **Whether `b` is a cleaned JPEG**, parsed again against the grammar in the module's head.
 * `null` when it is; else the rule it broke. Never throws.
 */
export function verifyJpeg(b: Uint8Array): string | null {
  return verdict(b, checkJpeg);
}

/** The header segments a cleaned file may open with, in the only order the cleaner writes them. */
const HEAD_ORDER = [APP0, APP1, APP2, APP14];

/** **`b` checked as a cleaned JPEG**: throws the rule it broke (`Malformed`, or `DataFault`). */
export function checkJpeg(b: Uint8Array): void {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== SOI) malformed('no SOI');
  let i = 2;
  let headAt = 0;
  const dc: (HuffTable | null)[] = [null, null, null, null];
  const ac: (HuffTable | null)[] = [null, null, null, null];
  let restart = 0;
  let frame: Frame | null = null;
  let frameQuant: number[] = [];
  let state: ScanState | null = null;
  let scans = 0;
  const covered = new Set<number>();
  // Progressive: each component's coefficients' current approximation bit (-1 before its first scan).
  let approx: Int8Array[] = [];
  // Which components have latched their quantization table (at their first scan).
  let latched: boolean[] = [];
  // Every table a slot holds is selected by a scan before the slot is defined again or the file ends
  // — a quantization table by a component's first scan: quantization 0–3, DC 4–7, AC 8–11, the
  // restart interval 12.
  const defined = new Array<boolean>(13).fill(false);
  const used = new Array<boolean>(13).fill(false);
  const define = (slot: number) => {
    if (defined[slot] && !used[slot]) malformed('a table no scan uses');
    defined[slot] = true;
    used[slot] = false;
  };

  for (;;) {
    if (i + 2 > b.length) malformed('no EOI');
    if (b[i] !== 0xff) malformed('expected a marker');
    const m = b[i + 1] as number;
    if (m === EOI) {
      if (i + 2 !== b.length) malformed('bytes after EOI');
      if (frame === null || scans === 0) malformed('no image data');
      checkComplete(frame, covered, approx);
      for (let slot = 0; slot < 13; slot++) {
        if (defined[slot] && !used[slot]) malformed('a table no scan uses');
      }
      return;
    }
    if (i + 4 > b.length) malformed('segment header');
    const len = u16be(b, i + 2);
    const end = i + 2 + len;
    if (len < 2 || end > b.length) malformed('segment length');
    const p = b.subarray(i + 4, end);

    if (HEAD_ORDER.includes(m)) {
      // Each at most once, in the cleaner's order, and never once a table or the frame is seen.
      const at = HEAD_ORDER.indexOf(m);
      if (at < headAt) malformed('metadata segment out of place');
      headAt = at + 1;
      checkHead(m, p);
    } else if (TABLES.has(m)) {
      headAt = HEAD_ORDER.length;
      checkTable(m, p);
      if (m === DRI) {
        restart = u16be(p, 0);
        define(12);
      } else if (m === DQT) {
        for (let k = 0; k < p.length; k += 1 + 64 * (((p[k] as number) >> 4) + 1)) {
          define((p[k] as number) & 15);
        }
      } else {
        for (let k = 0; k < p.length; ) {
          const tc = (p[k] as number) >> 4;
          const th = (p[k] as number) & 15;
          const n = sumCounts(p, k + 1);
          const t = huffTable(p.subarray(k + 1, k + 17), p.subarray(k + 17, k + 17 + n));
          (tc === 0 ? dc : ac)[th] = t;
          define(4 + 4 * tc + th);
          k += 17 + n;
        }
      }
      if (
        frame !== null &&
        scans > 0 &&
        !frame.progressive &&
        covered.size === frame.components.length
      ) {
        malformed('a table after the last scan');
      }
    } else if (KEPT_FRAMES.has(m)) {
      headAt = HEAD_ORDER.length;
      if (frame !== null) malformed('a second frame');
      const parsed = verifyFrame(m, p);
      frame = parsed.frame;
      frameQuant = parsed.quant;
      state = new ScanState(frame);
      if (frame.progressive) checkProgressiveRoom(frame);
      charge(64 * frame.components.length);
      approx = frame.components.map(() => new Int8Array(64).fill(-1));
      latched = frame.components.map(() => false);
      // A table a frame component's slot holds at the frame counts as read (the cleaner keeps it).
      for (const q of frameQuant) if (defined[q]) used[q] = true;
    } else if (m === SOS) {
      if (frame === null || state === null) malformed('scan before frame');
      const scan = verifyScanHeader(p, frame, dc, ac);
      if (!frame.progressive && covered.size === frame.components.length) {
        dataFault('a scan after the last');
      }
      checkProgression(frame, scan, covered, approx);
      scans++;
      if (scans > maxScans(frame.components.length)) malformed('too many scans');
      for (let s = 0; s < scan.comps.length; s++) {
        const ci = scan.comps[s] as number;
        if (!latched[ci]) {
          const q = frameQuant[ci] as number;
          if (!defined[q]) malformed('quantization table not defined');
          used[q] = true;
          latched[ci] = true;
        }
        const sel = p[2 + 2 * s] as number;
        const reads = scanReads(frame.progressive, p);
        for (const slot of [
          ...(reads.dc ? [4 + (sel >> 4)] : []),
          ...(reads.ac ? [8 + (sel & 15)] : []),
          12,
        ]) {
          if (defined[slot]) used[slot] = true;
        }
      }
      i = decodeScan(b, end, frame, scan, restart, state);
      continue;
    } else {
      malformed('a segment a cleaned file never holds');
    }
    i = end;
  }
}

function checkHead(m: number, p: Uint8Array): void {
  if (m === APP0) {
    if (
      p.length !== 14 ||
      !startsWith(p, 0, 'JFIF\0') ||
      p[5] !== 1 ||
      (p[6] as number) > 2 ||
      (p[7] as number) > 2 ||
      u16be(p, 8) === 0 ||
      u16be(p, 10) === 0 ||
      p[12] !== 0 ||
      p[13] !== 0
    ) {
      malformed('JFIF header');
    }
  } else if (m === APP1) {
    if (
      p.length !== 6 + ORIENTATION_TIFF_LENGTH ||
      !startsWith(p, 0, EXIF_SIG) ||
      !isOrientationTiff(p.subarray(6))
    ) {
      malformed('EXIF other than the orientation');
    }
  } else if (m === APP2) {
    if (p.length < 14 || !startsWith(p, 0, ICC_SIG) || p[12] !== 1 || p[13] !== 1) {
      malformed('color profile header');
    }
    if (!isRebuiltIcc(p.subarray(14))) malformed('color profile');
  } else {
    if (
      p.length !== 12 ||
      !startsWith(p, 0, 'Adobe') ||
      u16be(p, 5) !== 100 ||
      u16be(p, 7) !== 0 ||
      u16be(p, 9) !== 0 ||
      (p[11] as number) > 2
    ) {
      malformed('Adobe marker');
    }
  }
}

function verifyFrame(m: number, p: Uint8Array): { frame: Frame; quant: number[] } {
  if (p.length < 6) malformed('SOF');
  const nf = p[5] as number;
  if (p.length !== 6 + 3 * nf) malformed('SOF length');
  // The cleaner keeps any count; what a decoder reads is 1 (gray), 3 (color) or 4 (CMYK).
  if (nf !== 1 && nf !== 3 && nf !== 4) dataFault('unsupported component count');
  if (p[0] !== 8) malformed('not 8-bit');
  const height = u16be(p, 1);
  const width = u16be(p, 3);
  if (width === 0 || height === 0 || width * height > MAX_JPEG_PIXELS) malformed('frame size');
  const components = [];
  const quant: number[] = [];
  const ids = new Set<number>();
  for (let c = 0; c < nf; c++) {
    const id = p[6 + 3 * c] as number;
    const h = (p[7 + 3 * c] as number) >> 4;
    const v = (p[7 + 3 * c] as number) & 15;
    const tq = p[8 + 3 * c] as number;
    if (h < 1 || h > 4 || v < 1 || v > 4 || tq > 3) malformed('frame component');
    if (ids.has(id)) dataFault('a component id twice');
    ids.add(id);
    components.push({ id, h, v });
    quant.push(tq);
  }
  return { frame: makeFrame(m === 0xc2, width, height, components), quant };
}

function verifyScanHeader(
  p: Uint8Array,
  frame: Frame,
  dc: (HuffTable | null)[],
  ac: (HuffTable | null)[],
): Scan {
  const ns = p[0] as number;
  if (ns < 1 || ns > 4 || p.length !== 1 + 2 * ns + 3) malformed('SOS length');
  const comps: number[] = [];
  const dcs: (HuffTable | null)[] = [];
  const acs: (HuffTable | null)[] = [];
  let last = -1;
  for (let s = 0; s < ns; s++) {
    const id = p[1 + 2 * s] as number;
    const ci = frame.components.findIndex((c) => c.id === id);
    // In frame order, each once (A.2.3).
    if (ci <= last) dataFault('scan component');
    last = ci;
    comps.push(ci);
    const sel = p[2 + 2 * s] as number;
    // Four tables a class, as the cleaner requires: even a scan that reads none names one of them.
    if (sel >> 4 > 3 || (sel & 15) > 3) malformed('scan table selector');
    dcs.push(dc[sel >> 4] ?? null);
    acs.push(ac[sel & 15] ?? null);
  }
  const ss = p[1 + 2 * ns] as number;
  const se = p[2 + 2 * ns] as number;
  const ah = (p[3 + 2 * ns] as number) >> 4;
  const al = (p[3 + 2 * ns] as number) & 15;
  if (ns > 1) {
    let blocks = 0;
    for (const ci of comps) {
      const c = frame.components[ci] as { h: number; v: number };
      blocks += c.h * c.v;
    }
    if (blocks > 10) dataFault('too many blocks in an MCU');
  }
  if (!frame.progressive) {
    if (ss !== 0 || se !== 63 || ah !== 0 || al !== 0) dataFault('sequential spectral selection');
    for (let s = 0; s < ns; s++)
      if (dcs[s] === null || acs[s] === null) dataFault('table not defined');
  } else {
    if (se > 63 || ss > se || ah > 13 || al > 13) dataFault('progressive spectral selection');
    if (ss === 0) {
      if (se !== 0) dataFault('DC scan with AC');
      if (ah === 0) for (const t of dcs) if (t === null) dataFault('table not defined');
    } else {
      if (ns !== 1) dataFault('AC scan of several components');
      if (acs[0] === null) dataFault('table not defined');
    }
  }
  return { comps, dc: dcs, ac: acs, ss, se, ah, al };
}

/** A sequential file covers each component once; a progressive one refines in order (G.1.1.1). */
function checkProgression(
  frame: Frame,
  scan: Scan,
  covered: Set<number>,
  approx: Int8Array[],
): void {
  if (!frame.progressive) {
    for (const ci of scan.comps) {
      if (covered.has(ci)) dataFault('a component scanned twice');
      covered.add(ci);
    }
    return;
  }
  for (const ci of scan.comps) {
    const bits = approx[ci] as Int8Array;
    if (scan.ss > 0 && bits[0] === -1) dataFault('AC before DC');
    for (let k = scan.ss; k <= scan.se; k++) {
      const now = bits[k] as number;
      if (scan.ah === 0) {
        if (now !== -1) dataFault('a band started twice');
      } else if (now !== scan.ah || scan.al !== scan.ah - 1) dataFault('refinement out of order');
      bits[k] = scan.al;
    }
    covered.add(ci);
  }
}

/** The image is whole: every component scanned, and in a progressive file refined down to bit 0. */
function checkComplete(frame: Frame, covered: Set<number>, approx: Int8Array[]): void {
  if (covered.size !== frame.components.length) dataFault('a component never scanned');
  if (!frame.progressive) return;
  for (const bits of approx)
    for (const a of bits) if (a !== 0) dataFault('an unfinished progression');
}
