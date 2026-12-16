/**
 * **zlib: one inflater, and the stored form the cleaner writes** (B06-6). The inflater reads RFC
 * 1950/1951 (stored, fixed and dynamic blocks) through a 32 KiB window, so what it holds never grows
 * with what it writes. It has three readers:
 *
 * - **a PNG's color profile** (`iCCP`), deflated: {@link inflateZlib} returns it, at most `max`
 *   bytes, so a small chunk can't expand into a bomb;
 * - **a PNG's text** that could turn the picture (an XMP packet, a raw EXIF or XMP profile):
 *   {@link inflateZlibInto} hands each run it writes to the reader and keeps none;
 * - **a PNG's image data**, read across its IDAT chunks where they lie: {@link checkPngData} keeps
 *   nothing but the window. It counts what the stream writes and checks its Adler-32, and requires
 *   the stream to end exactly at the last IDAT byte having written exactly the bytes the header
 *   implies; it stops the moment a stream writes one byte more, so a bomb runs no further than the
 *   picture it claims to be.
 *
 * Writing the rebuilt profile back uses stored blocks only — no compressor to trust — and the
 * verifier accepts exactly that form ({@link readStoredZlib}): a fixed header, stored blocks that add
 * up, the Adler-32 that matches, and nothing after it.
 *
 * **Bounded work.** Time is linear in the stream's bits plus what it writes (each capped by its
 * caller), with one exception a cap closes: a dynamic block builds its tables before it writes
 * anything, so a stream of tiny dynamic blocks would make table-building its work.
 * {@link MAX_DYNAMIC_BLOCKS} and {@link BYTES_PER_BLOCK} bound that; stored and fixed blocks cost
 * only their bits. Every byte written and every dynamic block is spent from the call's one work
 * budget (`bytes.ts`'s `WORK_BUDGET`), however many streams the call inflates.
 *
 * **Memory.** An inflater holds its 32 KiB window and its code tables (about 39 KiB in all), charged
 * to the call and released when it finishes; a kept stream's output grows by doubling to at most its
 * cap. Every refusal is a {@link DataFault}: the stream is the file's own bytes.
 */

import {
  adler32,
  alloc,
  be32,
  bytesOf,
  charge,
  concat,
  copyOf,
  DataFault,
  dataFault,
  le16,
  meter,
  release,
  spend,
  u32be,
} from './bytes';
import { MAX_ICC_INPUT } from './icc';

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** The window: the farthest back a deflate distance reaches (RFC 1951 3.2.5). */
export const WINDOW = 1 << 15;
const WINDOW_MASK = WINDOW - 1;
/** Codes up to this long decode by one table lookup; longer ones bit by bit. */
const FAST_BITS = 9;
const FAST_MASK = (1 << FAST_BITS) - 1;

/**
 * **The dynamic blocks a stream may hold: 4,096, and one more for every {@link BYTES_PER_BLOCK}
 * bytes it has written.** zlib starts a new block when its symbol buffer fills — 2^(memLevel + 6)
 * symbols, 16,384 at the default `memLevel` of 8 — or on a flush, and each symbol writes at least
 * one byte, so a default encoder's blocks each write at least 16 KiB and never run past the
 * allowance. The most any real PNG of the reviews' 388 holds is 174 dynamic blocks in a stream (a
 * 19 MB Ultra HDR screenshot, about 109 KB a block), and none past 39 writes under 19 KB a block on
 * average: 4,096 is 23 times that most, and past it a stream needs a default encoder's 16 KiB a
 * block. Each block costs about 1,600 table writes and {@link DYNAMIC_BLOCK_WORK} of the work
 * budget, so a stream at the inflate cap may build tables at most 20,480 times (what that costs in
 * time is `index.ts`'s, under "A time"). A stream past the allowance — an encoder at a small `memLevel`, or one that flushes every
 * row of a large picture, as well as an attack — is refused (`zlib.tooManyDeflateBlocks`).
 */
export const MAX_DYNAMIC_BLOCKS = 4096;
/** How many written bytes earn a stream one more dynamic block (see {@link MAX_DYNAMIC_BLOCKS}). */
export const BYTES_PER_BLOCK = 16384;
/** What one dynamic block's tables cost of the work budget, in bytes. */
export const DYNAMIC_BLOCK_WORK = 64;

/** A canonical Huffman code: counts per length and symbols in code order (puff's form), and a lookup. */
type Code = { counts: Uint16Array; symbols: Uint16Array; fast: Int32Array };

/** What a {@link Code} of `symbols` holds, in bytes. */
const codeBytes = (symbols: number) => 32 + 2 * symbols + 4 * (1 << FAST_BITS);

/** A code, its tables charged to the call (the fixed codes are made once, outside any call). */
function newCode(symbols: number, charged = true): Code {
  if (charged) charge(codeBytes(symbols));
  return {
    counts: new Uint16Array(16),
    symbols: new Uint16Array(symbols),
    fast: new Int32Array(1 << FAST_BITS),
  };
}

/** {@link build}'s scratch, made once: it runs to the end before it is called again. */
const OFFSETS = new Uint16Array(16);

/**
 * `lengths[0..n)` built into `code`. An over-subscribed set is refused. An incomplete one is allowed
 * exactly where zlib and puff allow it — a data code of a single one-bit code, or of none (a block
 * with no distances) — unless `fixed` (the fixed distance code is incomplete by design).
 */
function build(
  code: Code,
  lengths: ArrayLike<number>,
  n: number,
  kind: 'lengths' | 'data' | 'fixed',
): void {
  const { counts, symbols, fast } = code;
  counts.fill(0);
  for (let i = 0; i < n; i++)
    counts[lengths[i] as number] = (counts[lengths[i] as number] as number) + 1;
  let left = 1;
  for (let len = 1; len <= 15; len++) {
    left = (left << 1) - (counts[len] as number);
    if (left < 0) dataFault('deflate code over-subscribed');
  }
  const used = n - (counts[0] as number);
  if (left > 0 && kind !== 'fixed') {
    if (kind === 'lengths' || !(used === 0 || (used === 1 && counts[1] === 1))) {
      dataFault('deflate code incomplete');
    }
  }
  const offsets = OFFSETS;
  offsets.fill(0);
  for (let len = 1; len < 15; len++) {
    offsets[len + 1] = (offsets[len] as number) + (counts[len] as number);
  }
  for (let i = 0; i < n; i++) {
    const len = lengths[i] as number;
    if (len !== 0) {
      const at = offsets[len] as number;
      symbols[at] = i;
      offsets[len] = at + 1;
    }
  }
  fast.fill(0);
  let next = 0;
  let k = 0;
  for (let len = 1; len <= FAST_BITS; len++) {
    for (let c = 0; c < (counts[len] as number); c++) {
      // Deflate packs a code's bits from its top, so the lookup is indexed by the code reversed.
      let rev = 0;
      for (let j = 0; j < len; j++) rev |= ((next >> j) & 1) << (len - 1 - j);
      const entry = ((symbols[k] as number) << 4) | len;
      for (let j = rev; j <= FAST_MASK; j += 1 << len) fast[j] = entry;
      next++;
      k++;
    }
    next <<= 1;
  }
}

/** The fixed codes: made at the first fixed block, and kept for every call after. */
let fixedCodes: { lit: Code; dist: Code } | null = null;
function fixed(): { lit: Code; dist: Code } {
  if (fixedCodes === null) {
    const l = new Uint8Array(288);
    l.fill(8, 0, 144);
    l.fill(9, 144, 256);
    l.fill(7, 256, 280);
    l.fill(8, 280, 288);
    const lit = newCode(288, false);
    build(lit, l, 288, 'fixed');
    const dist = newCode(30, false);
    build(dist, new Uint8Array(30).fill(5), 30, 'fixed');
    fixedCodes = { lit, dist };
  }
  return fixedCodes;
}

/**
 * Where the inflater reads from: one run of bytes, or a PNG's IDAT chunks in place — a payload, its
 * CRC, the next chunk's length and type, its payload — through `runEnd`, the end of the last one.
 * The caller has checked every chunk of the run is an IDAT whose CRC matches.
 */
type Source = { b: Uint8Array; pos: number; end: number; runEnd: number | null };

/** What an inflater holds besides its output: the window, three codes and the length scratch. */
const INFLATER_BYTES = WINDOW + codeBytes(288) + codeBytes(30) + codeBytes(19) + 316 + 19;

class Inflater {
  private readonly src: Source;
  private bitbuf = 0;
  private bitcnt = 0;
  private readonly win = alloc(WINDOW);
  private wpos = 0;
  /** Bytes written so far (a match counts its whole length before it is copied). */
  private total = 0;
  /** Bytes the checksum (and the kept copy) has taken from the window. */
  private flushed = 0;
  private readonly limit: number;
  private adlerA = 1;
  private adlerB = 0;
  /** What was written, when the caller keeps it (a profile); `null` when it only counts (pixels). */
  private out: Uint8Array | null;
  /** Where what is written goes as it is written, when the caller reads it as it streams (text). */
  private readonly sink: ((written: Uint8Array) => void) | null;
  private dynamicBlocks = 0;
  private readonly lit = newCode(288);
  private readonly dist = newCode(30);
  private readonly lengthCode = newCode(19);
  private readonly lengths = alloc(286 + 30);
  private readonly codeLengths = alloc(19);

  constructor(
    src: Source,
    limit: number,
    keep: boolean,
    sink: ((written: Uint8Array) => void) | null = null,
  ) {
    this.src = src;
    this.limit = limit;
    this.out = keep ? alloc(Math.min(limit, 1024)) : null;
    this.sink = sink;
  }

  /** The next byte of the source, or -1 at its end. */
  private next(): number {
    const s = this.src;
    while (s.pos >= s.end) {
      if (s.runEnd === null || s.end + 4 >= s.runEnd) return -1;
      const at = s.end + 4;
      s.pos = at + 8;
      s.end = s.pos + u32be(s.b, at);
    }
    return s.b[s.pos++] as number;
  }

  private bits(n: number): number {
    while (this.bitcnt < n) {
      const v = this.next();
      if (v < 0) dataFault('deflate ran out');
      this.bitbuf = (this.bitbuf | (v << this.bitcnt)) >>> 0;
      this.bitcnt += 8;
    }
    const v = this.bitbuf & ((1 << n) - 1);
    this.bitbuf >>>= n;
    this.bitcnt -= n;
    return v;
  }

  private decode(c: Code): number {
    while (this.bitcnt <= 24) {
      const v = this.next();
      if (v < 0) break;
      this.bitbuf = (this.bitbuf | (v << this.bitcnt)) >>> 0;
      this.bitcnt += 8;
    }
    const e = c.fast[this.bitbuf & FAST_MASK] as number;
    const len = e & 15;
    if (len !== 0 && len <= this.bitcnt) {
      this.bitbuf >>>= len;
      this.bitcnt -= len;
      return e >> 4;
    }
    // A code longer than the lookup, or the stream's last bits: canonical decoding, bit by bit.
    let code = 0;
    let first = 0;
    let index = 0;
    for (let l = 1; l <= 15; l++) {
      code |= this.bits(1);
      const count = c.counts[l] as number;
      if (code - count < first) return c.symbols[index + (code - first)] as number;
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    return dataFault('deflate code');
  }

  /** The window's first `n` bytes are new: into the checksum, and kept when the caller keeps them. */
  private flush(n: number): void {
    const w = this.win;
    let a = this.adlerA;
    let s = this.adlerB;
    for (let i = 0; i < n; ) {
      const end = Math.min(n, i + 3800);
      for (; i < end; i++) {
        a += w[i] as number;
        s += a;
      }
      a %= 65521;
      s %= 65521;
    }
    this.adlerA = a;
    this.adlerB = s;
    const at = this.flushed;
    this.flushed += n;
    if (this.sink !== null) this.sink(w.subarray(0, n));
    if (this.out !== null) {
      if (at + n > this.out.length) {
        const grown = alloc(Math.min(this.limit, Math.max(at + n, this.out.length * 2)));
        grown.set(this.out.subarray(0, at));
        release(this.out.length);
        this.out = grown;
      }
      this.out.set(w.subarray(0, n), at);
    }
  }

  private grow(by: number): void {
    if (this.total + by > this.limit) dataFault('inflated past its size');
    this.total += by;
    spend(by);
  }

  /**
   * The whole stream: header, blocks, Adler-32. `exact`: nothing may follow it. The window and
   * codes are released when it ends; a kept output is released by {@link kept}, or here on a throw.
   */
  run(exact: boolean): void {
    try {
      this.stream(exact);
    } catch (err) {
      if (this.out !== null) release(this.out.length);
      throw err;
    } finally {
      meter.inflatedBytes += this.total;
      release(INFLATER_BYTES);
    }
  }

  private stream(exact: boolean): void {
    const cmf = this.bits(8);
    const flg = this.bits(8);
    if ((cmf & 0x0f) !== 8 || cmf >> 4 > 7 || ((cmf << 8) | flg) % 31 !== 0 || flg & 0x20) {
      dataFault('zlib header');
    }
    const w = this.win;
    for (let last = 0; !last; ) {
      last = this.bits(1);
      const type = this.bits(2);
      if (type === 0) {
        this.bitbuf >>>= this.bitcnt & 7;
        this.bitcnt -= this.bitcnt & 7;
        const len = this.bits(16);
        if ((len ^ 0xffff) !== this.bits(16)) dataFault('stored length');
        this.grow(len);
        for (let k = 0; k < len; k++) {
          w[this.wpos] = this.bits(8);
          this.wpos = (this.wpos + 1) & WINDOW_MASK;
          if (this.wpos === 0) this.flush(WINDOW);
        }
        continue;
      }
      if (type === 3) dataFault('deflate block type');
      let lit: Code;
      let dist: Code;
      if (type === 1) ({ lit, dist } = fixed());
      else {
        this.dynamic();
        lit = this.lit;
        dist = this.dist;
      }
      for (;;) {
        const sym = this.decode(lit);
        if (sym < 256) {
          this.grow(1);
          w[this.wpos] = sym;
          this.wpos = (this.wpos + 1) & WINDOW_MASK;
          if (this.wpos === 0) this.flush(WINDOW);
        } else if (sym === 256) break;
        else {
          const li = sym - 257;
          if (li >= 29) dataFault('length code');
          const len = (LENGTH_BASE[li] as number) + this.bits(LENGTH_EXTRA[li] as number);
          // Every distance code holds at most 30 symbols (a dynamic one is refused past that), so a
          // decoded one is always in the table.
          const di = this.decode(dist);
          const d = (DIST_BASE[di] as number) + this.bits(DIST_EXTRA[di] as number);
          if (d > this.total) dataFault('distance too far');
          this.grow(len);
          let from = (this.wpos - d) & WINDOW_MASK;
          for (let k = 0; k < len; k++) {
            w[this.wpos] = w[from] as number;
            from = (from + 1) & WINDOW_MASK;
            this.wpos = (this.wpos + 1) & WINDOW_MASK;
            if (this.wpos === 0) this.flush(WINDOW);
          }
        }
      }
    }
    this.flush(this.wpos);
    this.bitbuf >>>= this.bitcnt & 7;
    this.bitcnt -= this.bitcnt & 7;
    const want =
      ((this.bits(8) << 24) | (this.bits(8) << 16) | (this.bits(8) << 8) | this.bits(8)) >>> 0;
    if (((this.adlerB << 16) | this.adlerA) >>> 0 !== want) dataFault('adler mismatch');
    if (exact && (this.bitcnt !== 0 || this.next() !== -1)) dataFault('bytes after the stream');
  }

  /** A dynamic block's header: its code-length code, then the literal and distance codes. */
  private dynamic(): void {
    if (++this.dynamicBlocks > MAX_DYNAMIC_BLOCKS + this.total / BYTES_PER_BLOCK) {
      dataFault('too many deflate blocks');
    }
    spend(DYNAMIC_BLOCK_WORK);
    const hlit = this.bits(5) + 257;
    const hdist = this.bits(5) + 1;
    const hclen = this.bits(4) + 4;
    if (hlit > 286 || hdist > 30) dataFault('deflate code count');
    const cl = this.codeLengths;
    cl.fill(0);
    for (let i = 0; i < hclen; i++) cl[CODE_LENGTH_ORDER[i] as number] = this.bits(3);
    build(this.lengthCode, cl, 19, 'lengths');
    const lengths = this.lengths;
    const n = hlit + hdist;
    for (let i = 0; i < n; ) {
      const sym = this.decode(this.lengthCode);
      if (sym < 16) lengths[i++] = sym;
      else {
        let repeat: number;
        let value = 0;
        if (sym === 16) {
          if (i === 0) dataFault('repeat with nothing before');
          value = lengths[i - 1] as number;
          repeat = 3 + this.bits(2);
        } else repeat = sym === 17 ? 3 + this.bits(3) : 11 + this.bits(7);
        if (i + repeat > n) dataFault('code lengths overrun');
        lengths.fill(value, i, i + repeat);
        i += repeat;
      }
    }
    if (lengths[256] === 0) dataFault('no end of block');
    build(this.lit, lengths, hlit, 'data');
    build(this.dist, lengths.subarray(hlit, n), hdist, 'data');
  }

  /** What was written, in a buffer of its own size (the caller keeps it); the growing one released. */
  kept(): Uint8Array<ArrayBuffer> {
    const out = this.out as Uint8Array<ArrayBuffer>;
    const copy = copyOf(out.subarray(0, this.total));
    release(out.length);
    return copy;
  }

  written(): number {
    return this.total;
  }
}

/**
 * **A zlib stream inflated**, at most `max` bytes out; throws a {@link DataFault} on anything
 * malformed, a wrong Adler-32, or output past `max`. Bytes after the stream are ignored here (a PNG chunk holds nothing after it,
 * and the chunk's own CRC is what binds its length; what is read is rebuilt, never copied).
 */
export function inflateZlib(b: Uint8Array, max: number): Uint8Array<ArrayBuffer> {
  const inflater = new Inflater({ b, pos: 0, end: b.length, runEnd: null }, max, true);
  inflater.run(false);
  return inflater.kept();
}

/**
 * **A zlib stream read as it inflates**: each run of bytes it writes is handed to `sink` before the
 * window holds the next, and none is kept; at most `max` bytes out. Throws a {@link DataFault} as
 * {@link inflateZlib} does. A PNG's text (an XMP packet, a raw profile) is read so, never held.
 * `wrote`, when given, is told how many bytes the stream wrote, as it ends or throws: a stream
 * broken partway counts the bytes it wrote that `sink` was not yet handed.
 */
export function inflateZlibInto(
  b: Uint8Array,
  max: number,
  sink: (written: Uint8Array) => void,
  wrote?: (bytes: number) => void,
): void {
  const inflater = new Inflater({ b, pos: 0, end: b.length, runEnd: null }, max, false, sink);
  try {
    inflater.run(false);
  } finally {
    wrote?.(inflater.written());
  }
}

/**
 * **A PNG's image data checked, keeping none of it**: the zlib stream that starts in the IDAT chunk
 * at `from` and runs across every chunk to `runEnd` (the end of the last IDAT, its CRC included)
 * must be well formed, write exactly `size` bytes — it is stopped at the first byte past that — and
 * end exactly at the last IDAT's last byte. Throws a {@link DataFault} otherwise.
 */
export function checkPngData(b: Uint8Array, from: number, runEnd: number, size: number): void {
  const pos = from + 8;
  const inflater = new Inflater({ b, pos, end: pos + u32be(b, from), runEnd }, size, false);
  inflater.run(true);
  if (inflater.written() !== size) dataFault('image data short of its size');
}

/** The most one stored block holds. */
const STORED_MAX = 0xffff;

/** `data` as a zlib stream of stored blocks: no compression, nothing to trust. */
export function storedZlib(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [bytesOf(0x78, 0x01)];
  let at = 0;
  do {
    const len = Math.min(STORED_MAX, data.length - at);
    const last = at + len >= data.length ? 1 : 0;
    parts.push(bytesOf(last), le16(len), le16(len ^ 0xffff), data.subarray(at, at + len));
    at += len;
  } while (at < data.length);
  parts.push(be32(adler32(data)));
  return concat(parts);
}

/**
 * The data of a zlib stream **exactly** as {@link storedZlib} writes it — the `78 01` header, stored
 * blocks each full but the last, the final flag on the last only, the Adler-32 — and nothing after it;
 * `null` for anything else. The verifier's form of a PNG's profile.
 */
export function readStoredZlib(b: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (b.length < 2 + 5 + 4 || b[0] !== 0x78 || b[1] !== 0x01) return null;
  const parts: Uint8Array[] = [];
  let at = 2;
  for (;;) {
    if (at + 5 > b.length) return null;
    const flag = b[at] as number;
    const len = (b[at + 1] as number) | ((b[at + 2] as number) << 8);
    const nlen = (b[at + 3] as number) | ((b[at + 4] as number) << 8);
    if ((flag !== 0 && flag !== 1) || (len ^ 0xffff) !== nlen) return null;
    if (at + 5 + len > b.length) return null;
    parts.push(b.subarray(at + 5, at + 5 + len));
    at += 5 + len;
    if (flag === 1) break;
    if (len !== STORED_MAX) return null;
    // No profile is larger than MAX_ICC_INPUT: past that many full blocks, this is no profile.
    if (parts.length > MAX_ICC_INPUT / STORED_MAX) return null;
  }
  if (at + 4 !== b.length) return null;
  const data = concat(parts);
  const want =
    (((b[at] as number) << 24) |
      ((b[at + 1] as number) << 16) |
      ((b[at + 2] as number) << 8) |
      (b[at + 3] as number)) >>>
    0;
  return adler32(data) === want ? data : null;
}
