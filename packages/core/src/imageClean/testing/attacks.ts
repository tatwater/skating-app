/**
 * **The crafted inputs B06-6's review used against the cleaner, and the largest honest files**, as
 * builders. Each takes its scale, so a regression test builds a small one that crosses the cap it
 * proves, and `attackCorpus.mjs` builds the full-size one in a child process whose heap is capped at 24 MiB. The
 * honest builders make files of the shape cameras, phones and encoders write, at a chosen size.
 *
 * Every builder here is deterministic and pure; none decodes or encodes a picture.
 */

import { adler32, be16, be32, concat, latin1 } from '../bytes';
import { MAX_PPS_BYTES, MAX_SPS_BYTES, MAX_VPS_BYTES } from '../heif';
import { MAX_ICC_INPUT } from '../icc';
import { orientationTiff } from '../orientation';
import { MAX_TEXT_INFLATED, pngChunk } from '../png';
import { MAX_RAW_EXIF } from '../rawProfile';
import { storedZlib } from '../zlib';
import {
  box,
  deflate,
  fullBox,
  gridDescriptor,
  hvcC,
  hvcCBox,
  ispe,
  MAKER_PPS,
  MAKER_VPS,
  makeHeif,
  makePng,
  makeWebp,
  nal,
  PNG_SIG,
  pngImage,
  riffChunk,
  slice,
  spsUnit,
  units,
  vp8,
  vp8xPayload,
} from './containerMakers';
import { makeJpeg, seg } from './jpegMaker';
import { makeIcc, prng } from './plant';

/** The text allowance (`png.ts`), for the corpus's cases at it. */
export { MAX_TEXT_INFLATED };

const SOI = Uint8Array.of(0xff, 0xd8);
const EOI = Uint8Array.of(0xff, 0xd9);
const DQT1 = seg(0xdb, concat([Uint8Array.of(0), new Uint8Array(64).fill(1)]));
/** A DHT holding one table with a single 1-bit code for `symbol`. */
const oneCode = (tc: number, th: number, symbol: number) => {
  const counts = new Uint8Array(16);
  counts[0] = 1;
  return seg(0xc4, concat([Uint8Array.of((tc << 4) | th), counts, Uint8Array.of(symbol)]));
};
const sof = (marker: number, w: number, h: number, comps: [number, number, number][]) =>
  seg(
    marker,
    concat([
      Uint8Array.of(8),
      be16(h),
      be16(w),
      Uint8Array.of(comps.length),
      ...comps.map(([id, hv, tq]) => Uint8Array.of(id, hv, tq)),
    ]),
  );
const sos = (comps: [number, number][], ss: number, se: number, ah: number, al: number) =>
  seg(
    0xda,
    concat([
      Uint8Array.of(comps.length),
      ...comps.map(([id, t]) => Uint8Array.of(id, t)),
      Uint8Array.of(ss, se, (ah << 4) | al),
    ]),
  );

/**
 * **The smallest whole JPEG**: an 8 x 8 gray baseline frame, one block whose DC and AC codes are one
 * bit each (`00`, padded with ones: `3F`). `beforeFrame` segments go after the DQT, `restart` adds a
 * DRI, and `data` replaces the scan's one byte.
 */
export function tinyJpeg(
  opts: { beforeFrame?: Uint8Array[]; data?: Uint8Array; restart?: number } = {},
): Uint8Array<ArrayBuffer> {
  return concat([
    SOI,
    DQT1,
    ...(opts.beforeFrame ?? []),
    sof(0xc0, 8, 8, [[1, 0x11, 0]]),
    oneCode(0, 0, 0),
    oneCode(1, 0, 0),
    ...(opts.restart !== undefined ? [seg(0xdd, be16(opts.restart))] : []),
    sos([[1, 0x00]], 0, 63, 0, 0),
    opts.data ?? Uint8Array.of(0x3f),
    EOI,
  ]);
}

/** **`n` DRI segments before the frame** (the review's 10 MB of 1.75M segments). */
export function jpegManyTables(n: number): Uint8Array<ArrayBuffer> {
  const dri = seg(0xdd, be16(0));
  const parts: Uint8Array[] = [];
  for (let k = 0; k < n; k++) parts.push(dri);
  return tinyJpeg({ beforeFrame: parts });
}

/** **One scan of a one-block frame with `DRI = 1`, followed by `n` restart markers back to back.** */
export function jpegManyRestarts(n: number): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(1 + 2 * n);
  data[0] = 0x3f;
  for (let k = 0; k < n; k++) {
    data[1 + 2 * k] = 0xff;
    data[2 + 2 * k] = 0xd0 + (k % 8);
  }
  return tinyJpeg({ data, restart: 1 });
}

/**
 * **A progressive frame whose block grid is far larger than its data**: `comps` components of the
 * given sampling over a `width` x `height` frame, a DC scan of all-zero codes per component and an AC
 * scan per component made of end-of-band runs (the review's 627 KB file that made 41 MiB of bitsets,
 * at 65535 x 1220 with four 4 x 4 components).
 */
export function jpegWideProgressive(
  width: number,
  height: number,
  comps: [number, number, number][],
): Uint8Array<ArrayBuffer> {
  const hmax = Math.max(...comps.map(([, hv]) => hv >> 4));
  const vmax = Math.max(...comps.map(([, hv]) => hv & 15));
  const parts: Uint8Array[] = [
    SOI,
    DQT1,
    sof(0xc2, width, height, comps),
    oneCode(0, 0, 0),
    // Symbol E0: an end-of-band run of 2^14 + its 14 extra bits (all ones: 32767 blocks).
    oneCode(1, 0, 0xe0),
  ];
  const ownBlocks = (hv: number) =>
    Math.ceil(Math.ceil((width * (hv >> 4)) / hmax) / 8) *
    Math.ceil(Math.ceil((height * (hv & 15)) / vmax) / 8);
  for (const [id, hv] of comps) {
    const blocks = ownBlocks(hv);
    const dc = new Uint8Array(Math.ceil(blocks / 8));
    if (blocks % 8) dc[dc.length - 1] = (1 << (8 - (blocks % 8))) - 1;
    parts.push(sos([[id, 0]], 0, 0, 0, 0), dc);
  }
  for (const [id, hv] of comps) {
    const runs = Math.ceil(ownBlocks(hv) / 32767);
    const bits: number[] = [];
    for (let k = 0; k < runs; k++) {
      bits.push(0);
      for (let j = 0; j < 14; j++) bits.push(1);
    }
    while (bits.length % 8) bits.push(1);
    const ac: number[] = [];
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | (bits[i + j] as number);
      ac.push(v);
      if (v === 0xff) ac.push(0);
    }
    parts.push(sos([[id, 0]], 1, 63, 0, 0), Uint8Array.from(ac));
  }
  parts.push(EOI);
  return concat(parts);
}

/** **`n` empty IDAT chunks after the image's own** (the review's 873K). */
export function pngManyIdats(n: number): Uint8Array<ArrayBuffer> {
  const img = pngImage({ width: 8, height: 8, idats: 1 });
  const empty = pngChunk('IDAT', new Uint8Array(0));
  const parts: Uint8Array[] = [PNG_SIG, img.ihdr, ...img.idat];
  for (let k = 0; k < n; k++) parts.push(empty);
  parts.push(pngChunk('IEND', new Uint8Array(0)));
  return concat(parts);
}

/** The payload of an image's one IDAT: its zlib stream. */
function zlibOf(img: { idat: Uint8Array[] }): Uint8Array {
  const chunk = img.idat[0] as Uint8Array;
  return chunk.subarray(8, chunk.length - 4);
}

/** **Bytes after the zlib stream's end inside the last IDAT** (`extra: false`) or as an IDAT of their own. */
export function pngTrailingData(text: string, own: boolean): Uint8Array<ArrayBuffer> {
  const img = pngImage({ width: 8, height: 8, idats: 1 });
  const idat = own
    ? [...img.idat, pngChunk('IDAT', latin1(text))]
    : [pngChunk('IDAT', concat([zlibOf(img), latin1(text)]))];
  return concat([PNG_SIG, img.ihdr, ...idat, pngChunk('IEND', new Uint8Array(0))]);
}

/** A deflate bit stream written least significant bit first, as RFC 1951 packs it. */
export class DeflateBits {
  private out = new Uint8Array(1024);
  private length = 0;
  private acc = 0;
  private n = 0;
  /** `len` bits of `value`, low bit first (extra bits, header fields). */
  bits(value: number, len: number): void {
    for (let i = 0; i < len; i++) {
      this.acc |= ((value >>> i) & 1) << this.n;
      if (++this.n === 8) this.flush();
    }
  }
  /** A Huffman code of `len` bits, most significant bit first. */
  code(value: number, len: number): void {
    for (let i = len - 1; i >= 0; i--) this.bits((value >>> i) & 1, 1);
  }
  private flush(): void {
    if (this.length === this.out.length) {
      const grown = new Uint8Array(this.out.length * 2);
      grown.set(this.out);
      this.out = grown;
    }
    this.out[this.length++] = this.acc;
    this.acc = 0;
    this.n = 0;
  }
  /** To the next byte boundary. */
  align(): void {
    if (this.n > 0) this.flush();
  }
  bytes(): Uint8Array<ArrayBuffer> {
    this.align();
    return this.out.slice(0, this.length);
  }
}

/**
 * **A zlib stream of exactly `total` zero bytes** in fixed codes: a literal, then matches of `match`
 * bytes at distance 1 (258 by default: 13 bits each, about 1:160; shorter ones make more symbols for
 * the same bytes), then end of block and the Adler-32. With `extra`, that many zero bytes more than
 * `total` are written but the Adler-32 is `total`'s — a bomb that runs past its size. With
 * `dynamic`, that many empty dynamic blocks follow the data, and an empty final block ends it: the
 * most table-building a stream that has written `total` bytes may earn.
 */
export function zeroStream(
  total: number,
  extra = 0,
  match = 258,
  dynamic = 0,
): Uint8Array<ArrayBuffer> {
  const w = new DeflateBits();
  w.bits(0x78, 8);
  w.bits(0x01, 8);
  w.bits(dynamic > 0 ? 0 : 1, 1); // final
  w.bits(1, 2); // fixed codes
  let left = total + extra;
  if (left > 0) {
    w.code(0x30, 8); // literal 0
    left--;
  }
  while (left >= 3) {
    const len = Math.min(match, left > match && left - match < 3 ? left - 3 : left);
    // Length symbols 257..285 (fixed codes: 7 bits from 256, 8 bits from 280), distance code 0.
    lengthCode(w, len);
    w.code(0, 5);
    left -= len;
  }
  for (; left > 0; left--) w.code(0x30, 8);
  w.code(0, 7); // end of block
  if (dynamic > 0) {
    for (let k = 0; k < dynamic; k++) emptyDynamic(w, false);
    w.bits(1, 1);
    w.bits(1, 2);
    w.code(0, 7);
  }
  const body = w.bytes();
  return concat([body, be32((((total % 65521) << 16) | 1) >>> 0)]);
}

const LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 258,
];
const LEN_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];

function lengthCode(w: DeflateBits, len: number): void {
  let i = LEN_BASE.length - 1;
  while ((LEN_BASE[i] as number) > len) i--;
  const sym = 257 + i;
  if (sym < 280) w.code(sym - 256, 7);
  else w.code(0xc0 + (sym - 280), 8);
  w.bits(len - (LEN_BASE[i] as number), LEN_EXTRA[i] as number);
}

/**
 * **A gray 8-bit PNG whose data is zeros, `width` x `height`**, its IDAT one zlib stream of exactly
 * the bytes the header implies (`extra` more for a bomb), split into chunks of `chunk` bytes.
 */
export function zeroPng(
  width: number,
  height: number,
  opts: { extra?: number; chunk?: number; match?: number; dynamic?: number } = {},
): Uint8Array<ArrayBuffer> {
  const z = zeroStream(height * (width + 1), opts.extra ?? 0, opts.match, opts.dynamic);
  const step = opts.chunk ?? z.length;
  const parts: Uint8Array[] = [
    PNG_SIG,
    pngChunk('IHDR', concat([be32(width), be32(height), Uint8Array.of(8, 0, 0, 0, 0)])),
  ];
  for (let k = 0; k < z.length; k += step) parts.push(pngChunk('IDAT', z.subarray(k, k + step)));
  parts.push(pngChunk('IEND', new Uint8Array(0)));
  return concat(parts);
}

/** **A gray 8-bit PNG of `width` x `height` whose one IDAT is `stream`**, whatever it inflates to. */
export function pngWithStream(
  width: number,
  height: number,
  stream: Uint8Array,
): Uint8Array<ArrayBuffer> {
  return concat([
    PNG_SIG,
    pngChunk('IHDR', concat([be32(width), be32(height), Uint8Array.of(8, 0, 0, 0, 0)])),
    pngChunk('IDAT', stream),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

/**
 * **`n` deflate blocks of the smallest dynamic form** (about 11 bytes each: a code-length code of
 * two symbols, a literal code holding end-of-block alone), then a final empty fixed block: a stream
 * that makes an inflater build `n` sets of tables while writing nothing.
 */
export function dynamicBlocks(n: number): Uint8Array<ArrayBuffer> {
  const w = new DeflateBits();
  w.bits(0x78, 8);
  w.bits(0x01, 8);
  for (let k = 0; k < n; k++) emptyDynamic(w, false);
  w.bits(1, 1);
  w.bits(1, 2);
  w.code(0, 7);
  return concat([w.bytes(), be32(adler32(new Uint8Array(0)))]);
}

/** One dynamic block of the smallest form, writing nothing (about 11 bytes). */
function emptyDynamic(w: DeflateBits, final: boolean): void {
  const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1];
  w.bits(final ? 1 : 0, 1);
  w.bits(2, 2);
  w.bits(0, 5); // 257 literal/length codes
  w.bits(0, 5); // 1 distance code
  w.bits(14, 4); // 18 code-length code lengths
  for (const sym of order) w.bits(sym === 18 || sym === 1 ? 1 : 0, 3);
  // Code-length codes: symbol 1 is `0`, symbol 18 is `1`.
  w.code(1, 1);
  w.bits(127, 7); // 138 zeros
  w.code(1, 1);
  w.bits(107, 7); // 118 zeros: literals 0..255 unused
  w.code(0, 1); // end-of-block: length 1
  w.code(0, 1); // the distance code: length 1
  w.code(0, 1); // end of block
}

/** Canonical Huffman codes (RFC 1951 3.2.2) for these code lengths: each symbol's code, or -1. */
function canonical(lengths: number[]): number[] {
  const count = new Array<number>(16).fill(0);
  for (const l of lengths) if (l > 0) count[l] = (count[l] as number) + 1;
  const next = new Array<number>(17).fill(0);
  let code = 0;
  for (let l = 1; l <= 15; l++) {
    code = (code + (count[l - 1] as number)) << 1;
    next[l] = code;
  }
  return lengths.map((l) => {
    if (l === 0) return -1;
    const c = next[l] as number;
    next[l] = c + 1;
    return c;
  });
}

/**
 * **A zlib stream of exactly `total` zero bytes whose every literal, length and distance code is 15
 * bits** (the eleventh review's `cap15.png`): one dynamic block whose codes put literal 0, length
 * 258 and distance 1 at the longest length deflate allows, past the inflater's 9-bit lookup, so
 * each is decoded on the slow path. A literal, then as many 258-byte matches as leave the stream
 * about `bytes` long, then the rest as literals, each a byte for 15 bits: the most slow-path symbols
 * a stream of that size can hold.
 */
export function longCodeStream(total: number, bytes: number): Uint8Array<ArrayBuffer> {
  // Lengths 1 to 13 on dummy literals 1–13, end of block 14, literal 0 and length 258 (285) 15: a
  // complete code. Distances 1–14 on codes 1–14, distance 1 (code 0) and code 15 at 15.
  const lit = new Array<number>(286).fill(0);
  for (let k = 1; k <= 13; k++) lit[k] = k;
  lit[256] = 14;
  lit[0] = 15;
  lit[285] = 15;
  const dist = new Array<number>(16).fill(0);
  for (let k = 1; k <= 14; k++) dist[k] = k;
  dist[0] = 15;
  dist[15] = 15;
  const litCode = canonical(lit);
  const distCode = canonical(dist);
  // Matches: 30 bits for 258 bytes; literals 15 bits a byte. As many literals as `bytes` allows.
  const matches = Math.max(0, Math.ceil((15 * (total - 1) - 8 * bytes) / 3840));
  const literals = total - 1 - 258 * matches;
  const w = new DeflateBits();
  w.bits(0x78, 8);
  w.bits(0x01, 8);
  w.bits(1, 1); // final
  w.bits(2, 2); // dynamic codes
  w.bits(286 - 257, 5);
  w.bits(16 - 1, 5);
  w.bits(19 - 4, 4);
  // Code-length codes: 0–15 at 4 bits each (each one's code is its own value), 16–18 unused.
  for (const sym of [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]) {
    w.bits(sym < 16 ? 4 : 0, 3);
  }
  for (const l of [...lit, ...dist]) w.code(l, 4);
  const zero = litCode[0] as number;
  const match = litCode[285] as number;
  const one = distCode[0] as number;
  w.code(zero, 15);
  for (let k = 0; k < matches; k++) {
    w.code(match, 15);
    w.code(one, 15);
  }
  for (let k = 0; k < literals; k++) w.code(zero, 15);
  w.code(litCode[256] as number, 14);
  return concat([w.bytes(), be32((((total % 65521) << 16) | 1) >>> 0)]);
}

/**
 * **The slowest PNG found without text: a gray 16,383 x 16,384 image of zeros at the inflate cap,
 * every code 15 bits** ({@link longCodeStream}), about `bytes` long with the chunks `before` its
 * data, in chunks of 64 KiB (with an XMP packet of `n` among them, the slowest found).
 */
export function longCodePng(bytes: number, before: Uint8Array[] = []): Uint8Array<ArrayBuffer> {
  let room = bytes;
  for (const c of before) room -= c.length;
  const z = longCodeStream(16_384 * 16_384, room);
  const parts: Uint8Array[] = [
    PNG_SIG,
    pngChunk('IHDR', concat([be32(16_383), be32(16_384), Uint8Array.of(8, 0, 0, 0, 0)])),
    ...before,
  ];
  for (let k = 0; k < z.length; k += 65_536)
    parts.push(pngChunk('IDAT', z.subarray(k, k + 65_536)));
  parts.push(pngChunk('IEND', new Uint8Array(0)));
  return concat(parts);
}

/** **An 8 x 8 PNG whose `iCCP` holds `n` empty fixed deflate blocks** (the review's 8M). */
export function iccpEmptyBlocks(n: number): Uint8Array<ArrayBuffer> {
  const w = new DeflateBits();
  w.bits(0x78, 8);
  w.bits(0x01, 8);
  for (let k = 0; k <= n; k++) {
    w.bits(k === n ? 1 : 0, 1);
    w.bits(1, 2);
    w.code(0, 7);
  }
  const z = concat([w.bytes(), be32(1)]);
  return makePng(
    { width: 8, height: 8, idats: 1 },
    { before: [pngChunk('iCCP', concat([latin1('x'), Uint8Array.of(0, 0), z]))] },
  );
}

/**
 * **An 8 x 8 PNG whose `iCCP` is a display profile the rebuild reads, its size field and its zeros
 * running past 1 MiB and the whole text allowance**: inflated once to the MiB, then again to the
 * MiB and the allowance, counting its length, and refused as one ImageIO could draw.
 */
export function pngIccPastTheAllowance(): Uint8Array<ArrayBuffer> {
  const length = MAX_ICC_INPUT + MAX_TEXT_INFLATED + 64 * 1024;
  const p = new Uint8Array(length);
  p.set(makeIcc({ token: 'ATTACK' }));
  p.set(be32(length), 0);
  return makePng(
    { width: 8, height: 8, idats: 1 },
    {
      before: [
        pngChunk('iCCP', concat([latin1('ICC profile'), Uint8Array.of(0, 0), deflate(p, 9)])),
      ],
    },
  );
}

/** **A WebP with `n` empty unknown chunks after its image** (the review's ~100K). */
export function webpManyChunks(n: number): Uint8Array<ArrayBuffer> {
  const junk = riffChunk('junk', new Uint8Array(0));
  const chunks: Uint8Array[] = [
    riffChunk('VP8X', vp8xPayload(0, 64, 64)),
    riffChunk('VP8 ', vp8(64, 64)),
  ];
  for (let k = 0; k < n; k++) chunks.push(junk);
  return makeWebp(chunks);
}

/**
 * **A HEIC whose one picture is `n` three-byte units with no zero byte** (each with its 4-byte
 * length): each unit's escaping check, unbounded, scanned to the end of the item (the review's 84 s
 * at 0.38 MiB, in 1-byte lengths, which are now refused before a unit is read).
 */
export function heicZeroFreeUnits(n: number): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(7 * n);
  // Slices of one IDR picture: the first marked first, every later one not.
  for (let k = 0; k < n; k++) data.set([0, 0, 0, 3, 19 << 1, 0x01, k === 0 ? 0xff : 0x7f], 7 * k);
  return makeHeif({
    primary: 1,
    properties: [box('hvcC', hvcC()), ispe(64, 64)],
    items: [{ id: 1, type: 'hvc1', data, props: [1, 2] }],
  });
}

/** The fixed parts of a hand-laid HEIC meta: `hdlr`, `pitm` 1. */
const HDLR = fullBox('hdlr', 0, 0, be32(0), latin1('pict'), new Uint8Array(13));
const FTYP = box('ftyp', latin1('heic'), be32(0), latin1('mif1'), latin1('heic'));

/**
 * **A HEIC whose `ipma` repeats item 1 `entries` times, each with `per` associations** (the
 * review's 10,000 x 255, which copied the list per entry: 50 s, then out of memory).
 */
export function heicRepeatedIpma(entries: number, per = 255): Uint8Array<ArrayBuffer> {
  const list: Uint8Array[] = [];
  const one = concat([be16(1), Uint8Array.of(per), new Uint8Array(per).fill(1)]);
  for (let k = 0; k < entries; k++) list.push(one);
  const meta = fullBox(
    'meta',
    0,
    0,
    HDLR,
    fullBox('pitm', 0, 0, be16(1)),
    fullBox(
      'iinf',
      0,
      0,
      be16(1),
      fullBox('infe', 2, 0, be16(1), be16(0), latin1('hvc1'), Uint8Array.of(0)),
    ),
    fullBox('iloc', 1, 0, Uint8Array.of(0x44, 0), be16(0)),
    box('iprp', box('ipco', ispe(8, 8)), fullBox('ipma', 0, 0, be32(entries), ...list)),
  );
  return concat([FTYP, meta, box('mdat', new Uint8Array(16))]);
}

/**
 * **A grid of `tiles` tiles sharing one `hvcC` whose SPS is `spsLength` bytes** (the review's 4,000
 * tiles x 60 KB, which cleaned and kept the configuration once per tile: 230 MiB from 172 KB). The
 * tiles have no data: what it measures happens before any is read.
 */
export function heicSharedHvcc(tiles: number, spsLength: number): Uint8Array<ArrayBuffer> {
  const sps = spsUnit({ width: 8, height: 8, length: spsLength });
  const hv = box(
    'hvcC',
    hvcC().subarray(0, 22),
    Uint8Array.of(3),
    Uint8Array.of(0x80 | 32),
    be16(1),
    be16(5),
    nal(32, Uint8Array.of(1, 2, 3)),
    Uint8Array.of(0x80 | 33),
    be16(1),
    be16(sps.length),
    sps,
    Uint8Array.of(0x80 | 34),
    be16(1),
    be16(4),
    nal(34, Uint8Array.of(1, 2)),
  );
  const infes = [fullBox('infe', 2, 0, be16(1), be16(0), latin1('grid'), Uint8Array.of(0))];
  const ipma = [concat([be16(1), Uint8Array.of(1, 2)])];
  const refs: Uint8Array[] = [];
  for (let k = 0; k < tiles; k++) {
    infes.push(fullBox('infe', 2, 0, be16(k + 2), be16(0), latin1('hvc1'), Uint8Array.of(0)));
    ipma.push(concat([be16(k + 2), Uint8Array.of(2, 1, 2)]));
    refs.push(be16(k + 2));
  }
  const meta = fullBox(
    'meta',
    0,
    0,
    HDLR,
    fullBox('pitm', 0, 0, be16(1)),
    fullBox('iinf', 0, 0, be16(tiles + 1), ...infes),
    fullBox('iref', 0, 0, box('dimg', be16(1), be16(tiles), ...refs)),
    fullBox('iloc', 1, 0, Uint8Array.of(0x44, 0), be16(0)),
    box('iprp', box('ipco', hv, ispe(8, 8)), fullBox('ipma', 0, 0, be32(tiles + 1), ...ipma)),
  );
  return concat([FTYP, meta, box('mdat', new Uint8Array(16))]);
}

/** Rows and columns for a grid of exactly `tiles` (each at most 256, as a grid descriptor holds). */
function gridShape(tiles: number): [number, number] {
  for (let c = Math.ceil(Math.sqrt(tiles)); c <= 256; c++)
    if (tiles % c === 0) return [tiles / c, c];
  throw new Error('no grid of that many tiles');
}

/**
 * **`boxes` `ipma` boxes of `per` entries each, for ids from `first`** — by default items no `infe`
 * declares (the review's 500 x 4,096, whose set of associated ids grew to 2M and ran out of memory);
 * with `declared`, items 1 to `declared` are declared too.
 */
export function heicIpmaBoxes(
  boxes: number,
  per: number,
  first = 0x40000000,
  declared = 1,
): Uint8Array<ArrayBuffer> {
  const ipmas: Uint8Array[] = [];
  let id = first;
  for (let k = 0; k < boxes; k++) {
    const e = new Uint8Array(per * 5);
    for (let j = 0; j < per; j++) e.set(be32(id++), j * 5);
    ipmas.push(fullBox('ipma', 1, 0, be32(per), e));
  }
  const meta = fullBox(
    'meta',
    0,
    0,
    HDLR,
    fullBox('pitm', 0, 0, be16(1)),
    fullBox(
      'iinf',
      0,
      0,
      be16(declared),
      ...Array.from({ length: declared }, (_, k) =>
        fullBox('infe', 2, 0, be16(k + 1), be16(0), latin1('hvc1'), Uint8Array.of(0)),
      ),
    ),
    fullBox('iloc', 1, 0, Uint8Array.of(0x44, 0), be16(0)),
    box('iprp', box('ipco', ispe(8, 8)), ...ipmas),
  );
  return concat([FTYP, meta, box('mdat', new Uint8Array(16))]);
}

/**
 * **An 8 x 8 PNG with `n` `iCCP` chunks, each inflating to `bytes` zeros** (the review's 9,948 of
 * 1 MiB: each one was inflated, 9.7 GiB in all, 55 s).
 */
export function pngManyIccp(n: number, bytes = (1 << 20) - 16): Uint8Array<ArrayBuffer> {
  const c = pngChunk('iCCP', concat([latin1('x'), Uint8Array.of(0, 0), zeroStream(bytes)]));
  return makePng({ width: 8, height: 8, idats: 1 }, { before: Array(n).fill(c) });
}

/**
 * **A grid of `tiles` 64 x 64 tiles, each with a color profile of its own** whose curves have
 * `points` points (the review's 1,024 x 4,096 rebuilt every profile, 2.2 s and 114 MiB; now the
 * first is rebuilt and a second distinct one refused). With `same`, every tile's profile is the
 * same bytes, in a property of its own, rebuilt once. Each is one the rebuild reads (`makeIcc`).
 */
export function heicManyProfiles(
  tiles: number,
  points = 4096,
  same = false,
): Uint8Array<ArrayBuffer> {
  const [rows, side] = gridShape(tiles);
  const profiles = Array.from({ length: tiles }, (_, k) =>
    box('colr', latin1('prof'), makeIcc({ token: same ? 'T' : `T${k}`, curve: { points } })),
  );
  return makeHeif({
    primary: 1,
    properties: [
      ispe(side * 64, rows * 64),
      hvcCBox(undefined, undefined, {}),
      ispe(64, 64),
      ...profiles,
    ],
    items: [
      {
        id: 1,
        type: 'grid',
        data: gridDescriptor(rows, side, side * 64, rows * 64),
        inIdat: true,
        props: [1],
      },
      ...Array.from({ length: tiles }, (_, k) => ({
        id: k + 2,
        type: 'hvc1',
        data: units([slice(zeroFree(8, k))]),
        props: ['!2', 3, `!${k + 4}`] as (number | `!${number}`)[],
      })),
    ],
    refs: [{ type: 'dimg', from: 1, to: Array.from({ length: tiles }, (_, k) => k + 2) }],
  });
}

/**
 * **A grid of `tiles` 64 x 64 tiles, each with a decoder configuration of its own** (an SPS of
 * `spsLength` bytes, its last differing per tile), or with `same` the same bytes in each.
 */
export function heicManyConfigurations(
  tiles: number,
  spsLength = 40,
  same = false,
): Uint8Array<ArrayBuffer> {
  const [rows, side] = gridShape(tiles);
  const configs = Array.from({ length: tiles }, (_, k) => {
    const sps = spsUnit({ width: 64, height: 64, length: spsLength });
    sps[sps.length - 1] = same ? 1 : 1 + (k % 250);
    sps[sps.length - 2] = same ? 1 : 1 + Math.floor(k / 250);
    return box('hvcC', hvcC().subarray(0, 23), spsArrays(sps));
  });
  return makeHeif({
    primary: 1,
    properties: [ispe(side * 64, rows * 64), ispe(64, 64), ...configs],
    items: [
      {
        id: 1,
        type: 'grid',
        data: gridDescriptor(rows, side, side * 64, rows * 64),
        inIdat: true,
        props: [1],
      },
      ...Array.from({ length: tiles }, (_, k) => ({
        id: k + 2,
        type: 'hvc1',
        data: units([slice(zeroFree(8, k))]),
        props: [`!${k + 3}`, 2] as (number | `!${number}`)[],
      })),
    ],
    refs: [{ type: 'dimg', from: 1, to: Array.from({ length: tiles }, (_, k) => k + 2) }],
  });
}

/** An `hvcC`'s three arrays after its header: the maker's VPS and PPS around this `sps`. */
export function spsArrays(sps: Uint8Array): Uint8Array<ArrayBuffer> {
  const array = (type: number, u: Uint8Array) =>
    concat([Uint8Array.of(0x80 | type), be16(1), be16(u.length), u]);
  return concat([array(32, MAKER_VPS), array(33, sps), array(34, MAKER_PPS)]);
}

/**
 * **A 1024 x 768 HEIC whose `hvcC` holds a second SPS of `text`** after its own (the review's
 * 55 KB of planted XMP, kept as a parameter set).
 */
export function heicSecondSps(text: string): Uint8Array<ArrayBuffer> {
  const own = hvcC();
  const sps1 = spsUnit({ width: 1024, height: 768 });
  const sps2 = nal(33, latin1(text));
  const spsArray = concat([
    Uint8Array.of(0x80 | 33),
    be16(2),
    be16(sps1.length),
    sps1,
    be16(sps2.length),
    sps2,
  ]);
  const config = concat([
    own.subarray(0, 23),
    concat([Uint8Array.of(0x80 | 32), be16(1), be16(MAKER_VPS.length), MAKER_VPS]),
    spsArray,
    concat([Uint8Array.of(0x80 | 34), be16(1), be16(MAKER_PPS.length), MAKER_PPS]),
  ]);
  return makeHeif({
    primary: 1,
    properties: [box('hvcC', config), ispe(1024, 768)],
    items: [{ id: 1, type: 'hvc1', data: units([slice(zeroFree(64, 3))]), props: ['!1', 2] }],
  });
}

/**
 * **A HEIC whose SPS has a temporal id of 0, its escapes moved** (the fifth review's): the header
 * `42 00`, then `00 03` and a 1024 x 768 SPS's payload. The cleaner's reader takes the `03` as data,
 * where libheif and ImageIO strip it as an escape over the whole unit and read the SPS a byte later:
 * two pictures of two sizes. Refused (`malformed`) for its temporal id.
 */
export function heicTemporalIdStraddle(): Uint8Array<ArrayBuffer> {
  const sps = spsUnit({ width: 1024, height: 768 });
  const moved = concat([Uint8Array.of(0x42, 0x00, 0x00, 0x03), sps.subarray(2)]);
  return makeHeif({
    primary: 1,
    properties: [box('hvcC', hvcC().subarray(0, 23), spsArrays(moved)), ispe(1024, 768)],
    items: [{ id: 1, type: 'hvc1', data: units([slice(zeroFree(64, 3))]), props: ['!1', 2] }],
  });
}

/**
 * **A grid of `side` x `side` tiles, each with a configuration of its own at every parameter-set
 * cap** (the fifth review's `many-end`): the configurations differ only in an SEI unit at their end,
 * which cleaning drops, so all clean to one. Each tile's 20,740 bytes of configuration, cleaned to
 * the same bytes as every other's, once held a cleaned copy and a written box each (38.8 MiB of the
 * 40 MiB budget at 22 x 22, and `tooLarge` at 500 tiles). `shared`: every tile names the first
 * configuration instead, the others carried and unused.
 */
export function heicManyAtCaps(side: number, shared = false): Uint8Array<ArrayBuffer> {
  const tiles = side * side;
  const array = (type: number, list: Uint8Array[]) =>
    concat([
      Uint8Array.of(0x80 | type),
      be16(list.length),
      ...list.flatMap((u) => [be16(u.length), u]),
    ]);
  const vps = nal(32, new Uint8Array(MAX_VPS_BYTES - 2).fill(0x11));
  const pps = nal(34, new Uint8Array(MAX_PPS_BYTES - 2).fill(0x11));
  const sps = spsUnit({ width: 64, height: 64, length: MAX_SPS_BYTES });
  const configs = Array.from({ length: tiles }, (_, k) =>
    box(
      'hvcC',
      hvcC().subarray(0, 22),
      Uint8Array.of(4),
      array(32, [vps]),
      array(33, [sps]),
      array(34, [pps, pps, pps, pps]),
      array(39, [nal(39, Uint8Array.of(5, 2, 1 + (k % 250), 1 + Math.floor(k / 250)))]),
    ),
  );
  return makeHeif({
    primary: 1,
    properties: [ispe(side * 64, side * 64), ispe(64, 64), ...configs],
    items: [
      {
        id: 1,
        type: 'grid',
        data: gridDescriptor(side, side, side * 64, side * 64),
        inIdat: true,
        props: [1],
      },
      ...Array.from({ length: tiles }, (_, k) => ({
        id: k + 2,
        type: 'hvc1',
        data: units([slice(Uint8Array.of(0x81, 0x22, 0x33, 1 + (k % 200)))]),
        props: [`!${shared ? 3 : k + 3}`, 2] as (number | `!${number}`)[],
      })),
    ],
    refs: [{ type: 'dimg', from: 1, to: Array.from({ length: tiles }, (_, k) => k + 2) }],
  });
}

/**
 * **A grid of one `tile` x `tile` tile drawn at `drawn` x `drawn`** (the sixth review's
 * `grid1x1-1024-out64x64`), its tile's one slice about `bytes` long: all but a corner of the tile
 * never shown. Refused (`croppedContent`) at a trim of `MAX_GRID_TRIM` or more.
 */
export function heicBigTile(tile: number, drawn: number, bytes: number): Uint8Array<ArrayBuffer> {
  return makeHeif({
    primary: 1,
    properties: [hvcCBox(undefined, [tile, tile]), ispe(tile, tile), ispe(drawn, drawn)],
    items: [
      { id: 1, type: 'grid', data: gridDescriptor(1, 1, drawn, drawn), inIdat: true, props: [3] },
      {
        id: 2,
        type: 'hvc1',
        hidden: true,
        data: units([slice(zeroFree(bytes, 7))]),
        props: ['!1', 2],
      },
    ],
    refs: [{ type: 'dimg', from: 1, to: [2] }],
  });
}

/**
 * **The sixth review's choices**: what one decoder reads one way and the cleaner another, each in a
 * single 1,024 x 1,024 picture whose one slice is about `bytes` long.
 *
 * - `two ispe`: a second `ispe` of half the size (ImageIO and libheif read the last).
 * - `hidden`: the primary hidden (ImageIO shows nothing, or another item in its place).
 * - `altr`: an alternative group naming a second picture before the primary (ImageIO shows it).
 * - `essential`: an essential property of a kind no decoder knows (both refuse to decode).
 * - `extents`: the picture's data in eight extents (once joined into a copy before it was read).
 * - `pasp`: pixels of 1:2 (ImageIO draws them otherwise than square ones).
 * - `clap`: a crop whose offset is -2^31 / 2^31 (libheif refuses it; once kept, as a half pixel).
 * - `lengths`: 2-byte unit lengths (no encoder writes them), in slices of 60,000 bytes.
 */
/**
 * The units {@link heicChoice} leads a picture's data with: a display-orientation SEI message (a
 * quarter turn and a flip, H.265 D.2.32), an SPS of half the configuration's size, a unit of an
 * unspecified kind (62, Dolby Vision's).
 */
const LEADS: Partial<Record<string, Uint8Array[]>> = {
  sei: [nal(39, Uint8Array.of(47, 3, 0x48, 0x00, 0x08, 0x80))],
  inband: [spsUnit({ width: 512, height: 512 })],
  reserved: [nal(62, Uint8Array.of(1, 0x80))],
};

export function heicChoice(
  kind:
    | 'two ispe'
    | 'hidden'
    | 'altr'
    | 'essential'
    | 'extents'
    | 'pasp'
    | 'clap'
    | 'lengths'
    | 'sei'
    | 'inband'
    | 'reserved',
  bytes: number,
): Uint8Array<ArrayBuffer> {
  const short = kind === 'lengths';
  const one = slice(zeroFree(short ? 60_000 : bytes, 9));
  const later = slice(zeroFree(60_000, 11), false);
  const data = short
    ? concat(
        Array.from({ length: Math.floor(bytes / 60_004) }, (_, k) => [
          be16(one.length),
          k === 0 ? one : later,
        ]).flat(),
      )
    : units([...(LEADS[kind] ?? []), one]);
  const extra = {
    'two ispe': [ispe(512, 512)],
    hidden: [],
    altr: [],
    essential: [box('zzzz', Uint8Array.of(1, 2, 3, 4))],
    extents: [],
    lengths: [],
    sei: [],
    inband: [],
    reserved: [],
    pasp: [box('pasp', be32(1), be32(2))],
    clap: [
      box(
        'clap',
        be32(1024),
        be32(1),
        be32(1024),
        be32(1),
        be32(2 ** 31),
        be32(2 ** 31),
        be32(0),
        be32(1),
      ),
    ],
  }[kind];
  const second = kind === 'altr' || kind === 'hidden';
  return makeHeif({
    primary: 1,
    properties: [
      short ? box('hvcC', hvcC([], 1, [1024, 1024])) : hvcCBox(undefined, [1024, 1024]),
      ispe(1024, 1024),
      ...extra,
    ],
    items: [
      {
        id: 1,
        type: 'hvc1',
        hidden: kind === 'hidden',
        data,
        extents: kind === 'extents' ? 8 : 1,
        props: ['!1', 2, ...extra.map((_, k) => `!${k + 3}` as const)],
      },
      ...(second
        ? [
            {
              id: 2,
              type: 'hvc1',
              data: units([slice(zeroFree(64, 10))]),
              props: ['!1', 2] as `!${number}`[],
            },
          ]
        : []),
    ],
    metaExtra:
      kind === 'altr'
        ? [box('grpl', fullBox('altr', 0, 0, be32(99), be32(2), be32(2), be32(1)))]
        : undefined,
  });
}

/**
 * **A HEIC whose auxiliary images are typed by one `auxC` of `bytes` bytes**, named `per` times by
 * each of `items` auxiliary images of the picture (the review's three: 3 MB once, 9 MB 32 times, and
 * 30 KB 32 times by each of 4,000, whose type, with no NUL, was made a string of the property's
 * whole length at every association). With `type`, the property opens with that type and its NUL,
 * and the rest is its subtype.
 */
export function heicLongAuxType(
  bytes: number,
  per: number,
  items: number,
  type?: string,
): Uint8Array<ArrayBuffer> {
  const head = type === undefined ? new Uint8Array(0) : latin1(`${type}\0`);
  const body = new Uint8Array(bytes - head.length).fill(0x78);
  const ids = Array.from({ length: items }, (_, k) => k + 2);
  return makeHeif({
    primary: 1,
    properties: [hvcCBox(), ispe(64, 64), fullBox('auxC', 0, 0, head, body)],
    items: [
      { id: 1, type: 'hvc1', data: units([slice(zeroFree(64, 1))]), props: [1, 2] },
      ...ids.map((id) => ({
        id,
        type: 'hvc1',
        hidden: true,
        data: new Uint8Array(0),
        props: new Array(per).fill(3) as number[],
      })),
    ],
    refs: ids.map((id) => ({ type: 'auxl', from: id, to: [1] })),
  });
}

/**
 * **A HEIC with every list at its cap at once**, the most small objects a kept file makes the
 * cleaner hold: 4,096 items (`MAX_BOXES`) — a grid of 1,024 tiles (`MAX_TILES`) and 3,071 depth
 * maps — each with 32 associations (`MAX_ASSOCIATIONS`) and one extent (4,096: `MAX_EXTENTS`),
 * 3,072 references, four distinct configurations (`MAX_CONFIGURATIONS`) of 64 units each
 * (`MAX_HVCC_UNITS`: a VPS, an SPS and four PPS, each at its length's cap, and 58 SEI units), and
 * each tile's picture in 1,024 slices (`MAX_UNITS`). It is kept.
 */
export function heicAtCaps(): Uint8Array<ArrayBuffer> {
  const tiles = 1024;
  const depths = 4096 - 1 - tiles;
  const sei = Array.from({ length: 58 }, (_, k) => nal(39, Uint8Array.of(5, 1, k + 1)));
  const array = (type: number, us: Uint8Array[]) =>
    concat([
      Uint8Array.of(0x80 | type),
      be16(us.length),
      ...us.flatMap((u) => [be16(u.length), u]),
    ]);
  const pps = nal(34, new Uint8Array(MAX_PPS_BYTES - 2).fill(0x11));
  const config = (k: number) => {
    const sps = spsUnit({ width: 64, height: 64, length: MAX_SPS_BYTES });
    sps[sps.length - 1] = k + 1;
    return box(
      'hvcC',
      hvcC().subarray(0, 22),
      Uint8Array.of(4),
      array(32, [nal(32, new Uint8Array(MAX_VPS_BYTES - 2).fill(0x11))]),
      array(33, [sps]),
      array(34, [pps, pps, pps, pps]),
      array(39, sei),
    );
  };
  const tileData = (k: number) => {
    const data = new Uint8Array(7 * 1024);
    for (let u = 0; u < 1024; u++) {
      data.set([0, 0, 0, 3, 19 << 1, 0x01, u === 0 ? 0x80 | (k & 0x7f) : (k & 0x7f) | 1], 7 * u);
    }
    return data;
  };
  // Thirty properties of a kind no decoder knows, each its own (an item carries a kind at most
  // once), dropped: the associations at their cap without a second `pasp`.
  const filler = (n: number) => Array.from({ length: n }, (_, k) => 9 + k);
  const tileIds = Array.from({ length: tiles }, (_, k) => k + 2);
  const depthIds = Array.from({ length: depths }, (_, k) => k + 2 + tiles);
  return makeHeif({
    primary: 1,
    properties: [
      ...[0, 1, 2, 3].map(config),
      ispe(64, 64),
      ispe(32 * 64, 32 * 64),
      fullBox('auxC', 0, 0, latin1('urn:mpeg:hevc:2015:auxid:2\0')),
      box('pasp', be32(1), be32(1)),
      ...Array.from({ length: 30 }, (_, k) => box('zfil', Uint8Array.of(k))),
    ],
    items: [
      {
        id: 1,
        type: 'grid',
        data: gridDescriptor(32, 32, 32 * 64, 32 * 64),
        inIdat: true,
        props: [6, 8, ...filler(30)],
      },
      ...tileIds.map((id, k) => ({
        id,
        type: 'hvc1',
        hidden: true,
        data: tileData(k),
        props: [`!${1 + (k % 4)}`, 5, 8, ...filler(29)] as (number | `!${number}`)[],
      })),
      ...depthIds.map((id) => ({
        id,
        type: 'hvc1',
        hidden: true,
        data: Uint8Array.of(0),
        props: [7, ...filler(30), 5] as number[],
      })),
    ],
    refs: [
      { type: 'dimg', from: 1, to: tileIds },
      ...depthIds.map((id) => ({ type: 'auxl', from: id, to: [1] })),
    ],
  });
}

/**
 * **A JPEG with its lists at their caps**: 1,024 table definitions (`MAX_JPEG_TABLES`: one
 * quantization table and 1,023 Huffman tables, each a segment of its own) and the most scans a
 * four-component frame may have (`maxScans`: 264) — an 8 x 8 progressive CMYK frame whose DC is
 * sent in a first scan and eleven refinements, and each AC coefficient of each component in a scan
 * of its own. Each block is one code a scan.
 */
export function jpegAtCaps(): Uint8Array<ArrayBuffer> {
  const tables: Uint8Array[] = [];
  for (let k = 0; k < 1023; k++) tables.push(oneCode(k % 2, 0, 0));
  const all: [number, number][] = [
    [1, 0x00],
    [2, 0x00],
    [3, 0x00],
    [4, 0x00],
  ];
  // Four one-bit codes (or refinement bits), padded with ones.
  const scans: Uint8Array[] = [sos(all, 0, 0, 0, 11), Uint8Array.of(0x0f)];
  for (let ah = 11; ah >= 1; ah--) scans.push(sos(all, 0, 0, ah, ah - 1), Uint8Array.of(0x0f));
  for (let c = 1; c <= 4; c++) {
    // One end-of-band code a block.
    for (let k = 1; k <= 63; k++) scans.push(sos([[c, 0x00]], k, k, 0, 0), Uint8Array.of(0x7f));
  }
  return concat([
    SOI,
    DQT1,
    ...tables,
    sof(0xc2, 8, 8, [
      [1, 0x11, 0],
      [2, 0x11, 0],
      [3, 0x11, 0],
      [4, 0x11, 0],
    ]),
    ...scans,
    EOI,
  ]);
}

// ── Honest files ───────────────────────────────────────────────────────────────────────────────────

/** Random bytes with no zero, so no run of them is a start code or an escape (H.265 7.4.2). */
export function zeroFree(n: number, seed: number): Uint8Array<ArrayBuffer> {
  const r = prng(seed);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = 1 + Math.floor(r() * 255);
  return out;
}

/**
 * **A HEIC laid out as an iPhone writes one, about `bytes` long**: a grid of `rows` x `cols` tiles
 * of 512 x 512 (an iPhone's 12 MP photo is 6 x 8 = 48), each one IDR slice, sharing one `hvcC`.
 */
export function honestHeic(bytes: number, rows = 6, cols = 8): Uint8Array<ArrayBuffer> {
  const tiles = rows * cols;
  const per = Math.max(16, Math.floor(bytes / tiles) - 4);
  const items = [
    {
      id: 1,
      type: 'grid',
      data: gridDescriptor(rows, cols, cols * 512, rows * 512),
      inIdat: true,
      props: [3] as (number | `!${number}`)[],
    },
    ...Array.from({ length: tiles }, (_, k) => ({
      id: k + 2,
      type: 'hvc1',
      hidden: true,
      data: units([slice(zeroFree(per - 2, 100 + k))]),
      props: ['!1', 2] as (number | `!${number}`)[],
    })),
  ];
  return makeHeif({
    primary: 1,
    properties: [hvcCBox(undefined, [512, 512]), ispe(512, 512), ispe(cols * 512, rows * 512)],
    items,
    refs: [{ type: 'dimg', from: 1, to: items.slice(1).map((it) => it.id) }],
  });
}

/** **A lossy WebP about `bytes` long** (its VP8 data random: the cleaner never decodes it). */
export function honestWebp(bytes: number): Uint8Array<ArrayBuffer> {
  return makeWebp([
    riffChunk('VP8X', vp8xPayload(0, 4000, 3000)),
    riffChunk('VP8 ', vp8(4000, 3000, 9, Math.max(16, bytes - 64))),
  ]);
}

/** **An RGB PNG of random rows about `bytes` long** (random data barely deflates), in 64 KiB IDATs. */
export function honestPng(bytes: number): Uint8Array<ArrayBuffer> {
  const width = 1024;
  const height = Math.max(1, Math.floor(bytes / (width * 3 + 1)));
  return makePng({ width, height, seed: 11, idats: Math.max(1, Math.ceil(bytes / 65536)) });
}

/**
 * **A 4:2:0 JPEG of random coefficients near `bytes` long**, baseline or progressive (libjpeg's
 * standard progression), with no metadata: the largest file of each kind a phone or an editor writes.
 */
export function honestJpeg(bytes: number, progressive: boolean): Uint8Array<ArrayBuffer> {
  // About 26 bytes a block at this density (30 progressive: each band starts its own codes), and
  // 1.5 blocks a 64-pixel square in 4:2:0. Measured: 9.9e6 asked gives 9.8 and 9.7 MB.
  const pixels = (bytes / (progressive ? 30 : 26) / 1.5) * 64;
  const width = Math.max(16, Math.round(Math.sqrt((pixels * 4) / 3) / 16) * 16);
  const height = Math.max(16, Math.round((width * 3) / 4 / 16) * 16);
  return makeJpeg({ width, height, progressive, seed: 5, density: 0.2 });
}

// ── Text that could turn the picture: XMP and raw profiles ────────────────────────────────────────

const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577,
];

/** A fixed-code literal. */
function literal(w: DeflateBits, v: number): void {
  if (v < 144) w.code(0x30 + v, 8);
  else w.code(0x190 + (v - 144), 9);
}

/**
 * **A zlib stream of `head`, then `unit` `count` times, then `tail`**, in fixed codes: the unit's
 * repeats are matches at its own distance, so a text of megabytes is a stream of kilobytes.
 */
export function patternStream(
  head: Uint8Array,
  unit: Uint8Array,
  count: number,
  tail: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const w = new DeflateBits();
  w.bits(0x78, 8);
  w.bits(0x01, 8);
  w.bits(1, 1);
  w.bits(1, 2);
  for (const v of head) literal(w, v);
  if (count > 0) for (const v of unit) literal(w, v);
  let left = Math.max(0, count - 1) * unit.length;
  let d = DIST_BASE.length - 1;
  while ((DIST_BASE[d] as number) > unit.length) d--;
  while (left >= 3) {
    const len = Math.min(258, left > 258 && left - 258 < 3 ? left - 3 : left);
    lengthCode(w, len);
    w.code(d, 5);
    w.bits(unit.length - (DIST_BASE[d] as number), d < 4 ? 0 : (d >> 1) - 1);
    left -= len;
  }
  // Fewer than three bytes of the last repeat: as literals, from where the repeat stands.
  const repeated = Math.max(0, count - 1) * unit.length;
  for (let k = repeated - left; k < repeated; k++) literal(w, unit[k % unit.length] as number);
  for (const v of tail) literal(w, v);
  w.code(0, 7);
  const text = concat([head, ...Array<Uint8Array>(count).fill(unit), tail]);
  return concat([w.bytes(), be32(adler32(text))]);
}

/** ImageMagick's raw profile text for `first` and then `zeros` zero bytes, deflated. */
function rawProfileStream(name: string, first: Uint8Array, zeros: number): Uint8Array<ArrayBuffer> {
  const total = first.length + zeros;
  if (first.length % 36 !== 0) throw new Error('the first bytes fill whole lines');
  let head = `\n${name}\n${String(total).padStart(8)}`;
  first.forEach((v, i) => {
    if (i % 36 === 0) head += '\n';
    head += v.toString(16).padStart(2, '0');
  });
  const lines = Math.floor(zeros / 36);
  const rest = zeros % 36;
  return patternStream(
    latin1(head),
    latin1(`\n${'0'.repeat(72)}`),
    lines,
    latin1(`${rest > 0 ? `\n${'00'.repeat(rest)}` : ''}\n`),
  );
}

const pngOf = (...before: Uint8Array[]) => makePng({ width: 8, height: 8, idats: 1 }, { before });
const zTXt = (keyword: string, stream: Uint8Array) =>
  pngChunk('zTXt', concat([latin1(`${keyword}\0`), Uint8Array.of(0), stream]));
const xmpITXt = (stream: Uint8Array) =>
  pngChunk('iTXt', concat([latin1('XML:com.adobe.xmp\0'), Uint8Array.of(1, 0, 0, 0), stream]));

/**
 * **A zlib stream of `total` bytes, each `value`**, in fixed codes as {@link zeroStream} writes zeros.
 * Of the letter `n`, the XMP scan's slowest text: every byte ends a name it checks for.
 */
export function letterStream(total: number, value: number): Uint8Array<ArrayBuffer> {
  const w = new DeflateBits();
  w.bits(0x78, 8);
  w.bits(0x01, 8);
  w.bits(1, 1); // final
  w.bits(1, 2); // fixed codes
  let left = total;
  if (left > 0) {
    literal(w, value);
    left--;
  }
  while (left >= 3) {
    const len = Math.min(258, left > 258 && left - 258 < 3 ? left - 3 : left);
    lengthCode(w, len);
    w.code(0, 5);
    left -= len;
  }
  for (; left > 0; left--) literal(w, value);
  w.code(0, 7); // end of block
  return concat([w.bytes(), be32(adler32(new Uint8Array(total).fill(value)))]);
}

/** **An iTXt XMP packet of `bytes` letters `n`, deflated** ({@link letterStream}). */
export function xmpOfN(bytes: number): Uint8Array<ArrayBuffer> {
  return xmpITXt(letterStream(bytes, 0x6e));
}

/**
 * **An 8 x 8 PNG of `n` iTXt XMP packets, each `bytes` letters `n`** (the review's 32 of 16 MiB,
 * which the scan read for 15 s): each inflate draws on the file's one text allowance.
 */
export function pngXmpOfN(n: number, bytes: number): Uint8Array<ArrayBuffer> {
  const before = Array<Uint8Array>(n).fill(xmpOfN(bytes));
  return makePng({ width: 8, height: 8, idats: 1 }, { before });
}

/**
 * **An 8 x 8 PNG of `n` iTXt XMP packets, each a stream of `bytes` zeros cut short** before its end
 * of block: each writes its bytes into the inflater's window and is never handed to the scan.
 */
export function pngXmpCutShort(n: number, bytes: number): Uint8Array<ArrayBuffer> {
  const z = zeroStream(bytes);
  const before = Array<Uint8Array>(n).fill(xmpITXt(z.subarray(0, z.length - 6)));
  return makePng({ width: 8, height: 8, idats: 1 }, { before });
}

/** **An 8 x 8 PNG whose iTXt XMP inflates to `bytes` zeros** (`extra` more: a bomb past its size). */
export function pngXmpZeros(bytes: number, extra = 0): Uint8Array<ArrayBuffer> {
  return pngOf(xmpITXt(zeroStream(bytes, extra)));
}

/** **An 8 x 8 PNG whose iTXt XMP is `bytes` of text stored, not compressed**: read in full. */
export function pngXmpStored(bytes: number): Uint8Array<ArrayBuffer> {
  return pngOf(xmpITXt(storedZlib(new Uint8Array(bytes).fill(0x20))));
}

/** **An 8 x 8 PNG with a raw XMP profile whose text is as long as the text cap lets it be.** */
export function pngRawXmpAtCap(): Uint8Array<ArrayBuffer> {
  const lines = Math.floor((MAX_TEXT_INFLATED - 14) / 73);
  return pngOf(
    zTXt('Raw profile type xmp', rawProfileStream('xmp', new Uint8Array(0), lines * 36)),
  );
}

/** **An 8 x 8 PNG with a raw XMP profile that is a zero bomb**: its first byte is no profile's. */
export function pngRawXmpBomb(bytes: number): Uint8Array<ArrayBuffer> {
  return pngOf(zTXt('Raw profile type xmp', zeroStream(bytes)));
}

/** **An 8 x 8 PNG with a raw EXIF profile of `bytes`, turned 6**: the cap is 1 MiB. */
export function pngRawExif(bytes = MAX_RAW_EXIF): Uint8Array<ArrayBuffer> {
  const first = concat([latin1('Exif\0\0'), orientationTiff(6), new Uint8Array(4)]);
  return pngOf(
    zTXt('Raw profile type exif', rawProfileStream('exif', first, bytes - first.length)),
  );
}

/** **A JPEG of `n` APP1 XMP packets of `bytes` spaces each**: each scanned as its own packet. */
export function jpegManyXmp(n: number, bytes = 0): Uint8Array<ArrayBuffer> {
  const one = seg(
    0xe1,
    concat([latin1('http://ns.adobe.com/xap/1.0/\0'), new Uint8Array(bytes).fill(0x20)]),
  );
  return tinyJpeg({ beforeFrame: Array<Uint8Array>(n).fill(one) });
}

/** **A JPEG whose ExtendedXMP is `n` segments of `bytes` spaces**, joined and scanned as it streams. */
export function jpegExtendedXmp(n: number, bytes = 65_000): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const data = new Uint8Array(bytes).fill(0x20);
  for (let k = 0; k < n; k++) {
    parts.push(
      seg(
        0xe1,
        concat([
          latin1('http://ns.adobe.com/xmp/extension/\0'),
          latin1('0'.repeat(32)),
          be32(n * bytes),
          be32(k * bytes),
          data,
        ]),
      ),
    );
  }
  return tinyJpeg({ beforeFrame: parts });
}
