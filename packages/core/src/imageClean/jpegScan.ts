/**
 * **A JPEG's entropy-coded data, accounted for to the bit** (B06-6). The verifier's strongest rule:
 * every scan's compressed data must decode — Huffman codes and magnitude bits only, never pixels — to
 * exactly the number of blocks its frame declares, with each restart interval ending where its
 * restart marker stands, and no whole byte left over at the end (at most seven padding bits).
 *
 * **Why this rule exists.** The spike's fuzz run kept planted GPS bytes in 11 of 2,698 corrupted
 * JPEGs. In every one, a deletion had removed the main image's end marker and the head of the second,
 * embedded image (a phone's multi-picture preview), so the main scan ran on into that image's EXIF
 * block, whose bytes hold no `0xFF`: read as markers they were all "compressed data". No marker-level
 * rule can see that, because compressed data is any bytes without `0xFF`. Decoding the scan can:
 * the absorbed bytes are past the last block the frame declares, so they are bytes left over, and the
 * file is refused as malformed. What this proves is that nothing rides in the scan *after* the image;
 * it never searches the data for metadata signatures (a deny-list would give false comfort).
 *
 * Baseline and progressive Huffman scans are decoded (a progressive file's refinement scans keep one
 * bit per coefficient of each block that has them, so memory is bounded by the frame's size — and
 * the frame's size by the room the call's memory budget leaves, {@link progressiveRoom}). Restart
 * intervals are found and decoded one at a time, in place: nothing is held per interval, and a scan
 * is refused at the first restart marker past the count its frame needs.
 *
 * Every refusal here is a `DataFault`: only the verifier decodes a scan, and the cleaner copied the
 * scan's bytes as they were, so what the decode finds is the file's own fault.
 */

import {
  account,
  charge,
  dataFault,
  MAX_CLEAN_GROWTH,
  MEMORY_BUDGET,
  meter,
  tooLarge,
} from './bytes';

/** A Huffman table as the decoder reads it: a 9-bit lookup and the canonical slow path. */
export type HuffTable = {
  lookup: Uint16Array;
  maxcode: Int32Array;
  valptr: Int32Array;
  mincode: Int32Array;
  values: Uint8Array;
};

const LOOKUP_BITS = 9;
/** What one {@link HuffTable} holds, charged to the call: its lookup and three small arrays. */
const HUFF_TABLE_BYTES = 2 * (1 << LOOKUP_BITS) + 4 * (18 + 17 + 17);

/**
 * A DHT table's code from its 16 counts and its symbols: refused when the counts overfill the code
 * space (the codes wouldn't be prefix-free) or name more symbols than are given. A table that
 * reaches here from a file has passed `jpeg.ts`'s `checkHuffman` already, which refuses these and
 * more; the checks stay so the decoder holds its own rules, whoever calls it.
 */
export function huffTable(counts: Uint8Array, values: Uint8Array): HuffTable {
  charge(HUFF_TABLE_BYTES);
  const lookup = new Uint16Array(1 << LOOKUP_BITS);
  const maxcode = new Int32Array(18).fill(-1);
  const valptr = new Int32Array(17);
  const mincode = new Int32Array(17);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    const n = counts[len - 1] as number;
    valptr[len] = k;
    mincode[len] = code;
    for (let i = 0; i < n; i++) {
      if (code >= 1 << len) dataFault('huffman table overfull');
      if (k >= values.length) dataFault('huffman table short');
      if (len <= LOOKUP_BITS) {
        const shift = LOOKUP_BITS - len;
        const entry = (len << 8) | (values[k] as number);
        for (let j = 0; j < 1 << shift; j++) lookup[(code << shift) | j] = entry;
      }
      code++;
      k++;
    }
    maxcode[len] = n > 0 ? code - 1 : -1;
    code <<= 1;
  }
  // The all-ones code of any length is reserved (F.1.2.1); a table that uses it is no real table.
  for (let len = 1; len <= 16; len++) {
    if ((maxcode[len] as number) === (1 << len) - 1) dataFault('huffman table uses all ones');
  }
  return { lookup, maxcode, valptr, mincode, values };
}

/**
 * The bits of one restart interval's data, `[from, to)` of the file, unstuffed (`FF 00` reads as
 * `FF`; the caller has checked every `FF` there is one). Past the end it reads ones, which no code
 * decodes to; what was really read is checked at the end ({@link ScanBits.exact}).
 */
class ScanBits {
  private readonly b: Uint8Array;
  private readonly to: number;
  private readonly dataBytes: number;
  private at: number;
  private acc = 0;
  private n = 0;
  /** Bytes of ones fed past the end; a reader this far past it has read no real code. */
  private over = 0;
  constructor(b: Uint8Array, from: number, to: number, dataBytes: number) {
    this.b = b;
    this.at = from;
    this.to = to;
    this.dataBytes = dataBytes;
  }
  private fill(): void {
    while (this.n <= 24) {
      let byte = 0xff;
      if (this.at < this.to) {
        byte = this.b[this.at] as number;
        this.at += byte === 0xff ? 2 : 1;
      } else if (++this.over > 8) dataFault('scan data runs short');
      this.acc = ((this.acc << 8) | byte) >>> 0;
      this.n += 8;
    }
  }
  bit(): number {
    if (this.n === 0) this.fill();
    this.n--;
    return (this.acc >>> this.n) & 1;
  }
  bits(k: number): number {
    if (k === 0) return 0;
    if (this.n < k) this.fill();
    this.n -= k;
    return (this.acc >>> this.n) & ((1 << k) - 1);
  }
  skip(k: number): void {
    while (k > 16) {
      this.bits(16);
      k -= 16;
    }
    this.bits(k);
  }
  decode(t: HuffTable): number {
    if (this.n < 16) this.fill();
    const e = t.lookup[(this.acc >>> (this.n - LOOKUP_BITS)) & ((1 << LOOKUP_BITS) - 1)] as number;
    if (e !== 0) {
      this.n -= e >> 8;
      return e & 0xff;
    }
    for (let len = LOOKUP_BITS + 1; len <= 16; len++) {
      const code = (this.acc >>> (this.n - len)) & ((1 << len) - 1);
      if (code <= (t.maxcode[len] as number)) {
        this.n -= len;
        return t.values[(t.valptr[len] as number) + code - (t.mincode[len] as number)] as number;
      }
    }
    return dataFault('no such huffman code');
  }
  /**
   * Every whole byte was read, at most seven padding bits are left, and nothing past the end was
   * read: the bits consumed are the bits fed less those still buffered.
   */
  exact(): void {
    const fed = (this.dataBytesFed() + this.over) * 8;
    const consumed = fed - this.n;
    if (consumed > this.dataBytes * 8) dataFault('scan data runs short');
    if (this.dataBytes * 8 - consumed > 7) dataFault('bytes after the last block');
  }
  /** Data bytes fed: all of them once `at` reached the end (a stuffed `FF 00` is one byte). */
  private dataBytesFed(): number {
    return this.at >= this.to ? this.dataBytes : dataFault('bytes after the last block');
  }
}

/** One frame component, as the scans need it. */
export type FrameComponent = { id: number; h: number; v: number };

export type Frame = {
  progressive: boolean;
  width: number;
  height: number;
  components: FrameComponent[];
  hmax: number;
  vmax: number;
  mcusX: number;
  mcusY: number;
};

/** One scan's header, parsed and checked against the frame and the tables. */
export type Scan = {
  /** Indexes into the frame's components, in scan order. */
  comps: number[];
  dc: (HuffTable | null)[];
  ac: (HuffTable | null)[];
  ss: number;
  se: number;
  ah: number;
  al: number;
};

/** A frame's geometry from its size and components (each `h`, `v` already checked to be 1–4). */
export function makeFrame(
  progressive: boolean,
  width: number,
  height: number,
  components: FrameComponent[],
): Frame {
  let hmax = 1;
  let vmax = 1;
  for (const c of components) {
    hmax = Math.max(hmax, c.h);
    vmax = Math.max(vmax, c.v);
  }
  return {
    progressive,
    width,
    height,
    components,
    hmax,
    vmax,
    mcusX: Math.ceil(width / (8 * hmax)),
    mcusY: Math.ceil(height / (8 * vmax)),
  };
}

/** The bytes a progressive frame's refinement keeps a block: which of its 64 coefficients are nonzero. */
export const BITSET_BYTES = 8;

/**
 * What a JPEG call holds besides its input, its output and the coefficient bits: up to 1,024 Huffman
 * tables (1.2 KiB each), the profile's rebuild, and the scan state — 2 MiB is room for all of them.
 */
export const JPEG_RESERVE = 2 * 1024 * 1024;

/**
 * **The bytes a progressive JPEG's coefficient bits may take: what the call's memory budget leaves**
 * beside an input of `inputBytes`, its cleaned copy (at most {@link MAX_CLEAN_GROWTH} larger) and
 * {@link JPEG_RESERVE}. Cameras and phones write baseline files, which keep nothing a block; a
 * progressive one is a re-encode or a web export. For a 10 MB file (9.54 MiB) the room is
 * 40 − 2 x 9.54 − 0.03 − 2 = 18.89 MiB: 2.48M blocks, so a 48 MP photo (8064 x 6048) re-encoded
 * 4:4:4 and progressive (2,286,144 blocks, 17.44 MiB) is kept, and so is every frame up to the 80 MP
 * pixel cap at 4:2:0 (1.88M blocks). At the 10 MiB cap the room is 17.97 MiB (2.35M blocks): about
 * 50 MP at 4:4:4. Past it, the file is too large to check, not damaged.
 */
export function progressiveRoom(inputBytes: number): number {
  return MEMORY_BUDGET - 2 * inputBytes - MAX_CLEAN_GROWTH - JPEG_RESERVE;
}

/**
 * The verifier's own check before it decodes a progressive frame: its bits fit in what the call has
 * left, or the file is too large to check.
 */
export function checkProgressiveRoom(f: Frame): void {
  if (account.live + frameBlocks(f) * BITSET_BYTES + JPEG_RESERVE > MEMORY_BUDGET) {
    tooLarge('a progressive frame past the memory budget');
  }
}

/** The blocks a frame's components hold in storage, MCU padding included. */
export function frameBlocks(f: Frame): number {
  let n = 0;
  for (const c of f.components) n += f.mcusX * c.h * f.mcusY * c.v;
  return n;
}

/**
 * **The most scans a file may hold: 64 for each component and 8 more.** A progressive file refines
 * each coefficient band of each component at most once per bit, and libjpeg's standard progression
 * uses 10; nothing honest comes near this.
 */
export const maxScans = (components: number): number => 64 * components + 8;

/**
 * The restart intervals a scan of these frame components (indexes) codes, at `restart` MCUs each
 * (more than 0: the one caller asks only where a DRI set one): a single component's own blocks are
 * its MCUs, an interleaved scan's the frame's.
 */
export function scanIntervals(f: Frame, comps: number[], restart: number): number {
  const g = blocksOf(f, f.components[comps[0] as number] as FrameComponent);
  const total = comps.length === 1 ? g.ownX * g.ownY : f.mcusX * f.mcusY;
  return Math.ceil(total / restart);
}

/** The frame's per-component block grid: blocks per row in storage, and the component's own extent. */
function blocksOf(f: Frame, c: FrameComponent) {
  const stride = f.mcusX * c.h;
  const rows = f.mcusY * c.v;
  const ownX = Math.ceil(Math.ceil((f.width * c.h) / f.hmax) / 8);
  const ownY = Math.ceil(Math.ceil((f.height * c.v) / f.vmax) / 8);
  return { stride, rows, ownX, ownY };
}

/**
 * The most blocks a file's scans may visit, all scans together. The verifier's time is its data's
 * bits plus its block visits; the data is bounded by the file's size, and this bounds the visits, so a
 * file of a few bytes per scan can't make it walk a frame's blocks hundreds of times. An 8000 x 6000
 * progressive photo's ten scans visit 6 million; a frame at the pixel limit, coded 4:4:4 with
 * libjpeg's standard progression, visits under 19 million.
 */
export const MAX_SCAN_VISITS = 24_000_000;

/** The decoder's state across a progressive file's scans: one bit per coefficient, per component. */
export class ScanState {
  /** Blocks visited by the scans so far. */
  visits = 0;
  private readonly frame: Frame;
  private readonly nonzero: (Uint32Array | null)[];
  constructor(frame: Frame) {
    this.frame = frame;
    this.nonzero = frame.components.map(() => null);
  }
  bitsOf(ci: number): Uint32Array {
    let bits = this.nonzero[ci];
    if (bits == null) {
      const g = blocksOf(this.frame, this.frame.components[ci] as FrameComponent);
      charge(g.stride * g.rows * BITSET_BYTES);
      bits = new Uint32Array(g.stride * g.rows * 2);
      this.nonzero[ci] = bits;
    }
    return bits;
  }
}

/**
 * **One scan's data, decoded to the bit**, from `from` (just past the scan header) to the marker
 * that ends it, whose position it returns. Each restart interval is found, checked and decoded in
 * turn: the restart markers must run `D0`…`D7` and round again, exactly as many as the frame's
 * blocks need (refused at the first one past that, so a file of millions costs one), every `FF` in
 * the data is a stuffed `FF 00`, and each interval decodes to exactly its blocks. Throws
 * {@link Malformed} on any code that isn't one, a block that runs past its 64 coefficients, an
 * interval that ends early or late, or bytes after the last block.
 */
export function decodeScan(
  b: Uint8Array,
  from: number,
  frame: Frame,
  scan: Scan,
  restart: number,
  state: ScanState,
): number {
  const single = scan.comps.length === 1;
  const ci0 = scan.comps[0] as number;
  const g0 = blocksOf(frame, frame.components[ci0] as FrameComponent);
  const totalMcus = single ? g0.ownX * g0.ownY : frame.mcusX * frame.mcusY;
  const perInterval = restart > 0 ? restart : totalMcus;
  const intervals = Math.ceil(totalMcus / perInterval);
  let perMcu = 1;
  if (!single) {
    perMcu = 0;
    for (const ci of scan.comps) {
      const c = frame.components[ci] as FrameComponent;
      perMcu += c.h * c.v;
    }
  }
  state.visits += totalMcus * perMcu;
  if (state.visits > MAX_SCAN_VISITS) dataFault('scans visit too many blocks');

  const progressive = frame.progressive;
  const dcFirst = progressive && scan.ss === 0 && scan.ah === 0;
  const dcRefine = progressive && scan.ss === 0 && scan.ah > 0;
  const acFirst = progressive && scan.ss > 0 && scan.ah === 0;
  const acRefine = progressive && scan.ss > 0 && scan.ah > 0;
  const bitsets = scan.comps.map((ci) => (acFirst || acRefine ? state.bitsOf(ci) : null));
  // The whole band's bits in each word: what a block inside an end-of-band run reads against.
  const bandLo = bandMask(scan.ss, scan.se, 0);
  const bandHi = bandMask(scan.ss, scan.se, 32);
  const strides = scan.comps.map(
    (ci) => blocksOf(frame, frame.components[ci] as FrameComponent).stride,
  );

  // The scan's shape first, holding nothing: its restart markers in sequence, and refused at the
  // first one past the count its blocks need.
  let restarts = 0;
  for (let j = from; ; ) {
    j = b.indexOf(0xff, j);
    if (j === -1 || j + 1 >= b.length) dataFault('scan runs past the file');
    const next = b[j + 1] as number;
    if (next >= 0xd0 && next <= 0xd7) {
      meter.restartMarkers++;
      if (restarts === intervals - 1) dataFault('restart count');
      if (next !== 0xd0 + (restarts % 8)) dataFault('restart marker out of sequence');
      restarts++;
    } else if (next !== 0x00) break;
    j += 2;
  }
  if (restarts !== intervals - 1) dataFault('restart count');

  let mcu = 0;
  let at = from;
  for (let k = 0; k < intervals; k++) {
    // Where this interval's data ends: the first `FF` that isn't stuffing.
    let stuffed = 0;
    let j = at;
    for (;;) {
      j = b.indexOf(0xff, j) as number;
      if (b[j + 1] !== 0x00) break;
      stuffed++;
      j += 2;
    }
    const bits = new ScanBits(b, at, j, j - at - stuffed);
    let eobrun = 0;
    const end = Math.min(totalMcus, mcu + perInterval);
    for (; mcu < end; mcu++) {
      if (single) {
        const row = Math.floor(mcu / g0.ownX);
        const col = mcu % g0.ownX;
        eobrun = block(bits, 0, row * (strides[0] as number) + col, eobrun);
      } else {
        const mrow = Math.floor(mcu / frame.mcusX);
        const mcol = mcu % frame.mcusX;
        for (let s = 0; s < scan.comps.length; s++) {
          const c = frame.components[scan.comps[s] as number] as FrameComponent;
          for (let v = 0; v < c.v; v++) {
            for (let h = 0; h < c.h; h++) {
              const idx = (mrow * c.v + v) * (strides[s] as number) + mcol * c.h + h;
              eobrun = block(bits, s, idx, eobrun);
            }
          }
        }
      }
    }
    bits.exact();
    at = k < intervals - 1 ? j + 2 : j;
  }
  return at;

  /** One block of scan component `s`; returns the end-of-band run left (progressive AC only). */
  function block(bits: ScanBits, s: number, idx: number, eobrun: number): number {
    if (!progressive) {
      baselineBlock(bits, scan.dc[s] as HuffTable, scan.ac[s] as HuffTable);
      return 0;
    }
    if (dcFirst) {
      const t = bits.decode(scan.dc[s] as HuffTable);
      if (t > 11) dataFault('dc magnitude');
      bits.bits(t);
      return 0;
    }
    if (dcRefine) {
      bits.bit();
      return 0;
    }
    const set = bitsets[s] as Uint32Array;
    if (acFirst) return acFirstBlock(bits, scan.ac[s] as HuffTable, set, idx, eobrun);
    return acRefineBlock(bits, scan.ac[s] as HuffTable, set, idx, eobrun);
  }

  function acFirstBlock(
    bits: ScanBits,
    t: HuffTable,
    set: Uint32Array,
    idx: number,
    eobrun: number,
  ): number {
    if (eobrun > 0) return eobrun - 1;
    for (let k = scan.ss; k <= scan.se; ) {
      const rs = bits.decode(t);
      const r = rs >> 4;
      const sz = rs & 15;
      if (sz === 0) {
        if (r < 15) return (1 << r) - 1 + bits.bits(r);
        k += 16;
        if (k > scan.se + 1) dataFault('zero run past the band');
        continue;
      }
      k += r;
      if (k > scan.se || sz > 10) dataFault('coefficient past the band');
      bits.bits(sz);
      mark(set, idx, k);
      k++;
    }
    return 0;
  }

  function acRefineBlock(
    bits: ScanBits,
    t: HuffTable,
    set: Uint32Array,
    idx: number,
    eobrun: number,
  ): number {
    // The block's nonzero history, read once: `mark` only ever sets the coefficient just passed.
    let lo = set[idx * 2] as number;
    let hi = set[idx * 2 + 1] as number;
    let k = scan.ss;
    let run = eobrun;
    if (run === 0) {
      for (; k <= scan.se; k++) {
        const rs = bits.decode(t);
        let r = rs >> 4;
        const sz = rs & 15;
        if (sz !== 0) {
          if (sz !== 1) dataFault('refinement magnitude');
          bits.bit();
        } else if (r !== 15) {
          run = (1 << r) + bits.bits(r);
          break;
        }
        // Past the coefficients already nonzero (a correction bit each) and `r` still-zero ones, to
        // the next still-zero one: found by bit arithmetic on the block's history, a word at a time.
        let passed = 0;
        let found = false;
        while (k <= scan.se) {
          const base = k & ~31;
          const word = base === 0 ? lo : hi;
          const avail = bandMask(k, scan.se, base);
          let zeros = ~word & avail;
          while (r > 0 && zeros !== 0) {
            zeros &= zeros - 1;
            r--;
          }
          if (zeros !== 0) {
            const z = 31 - Math.clz32(zeros & -zeros);
            passed += popcount(word & avail & lowBits(z));
            k = base + z;
            found = true;
            break;
          }
          passed += popcount(word & avail);
          k = base + 32;
        }
        bits.skip(passed);
        if (!found) {
          if (sz !== 0) dataFault('refinement past the band');
          break;
        }
        if (sz !== 0) {
          if (k < 32) lo = (lo | (1 << k)) >>> 0;
          else hi = (hi | (1 << (k & 31))) >>> 0;
        }
      }
      set[idx * 2] = lo;
      set[idx * 2 + 1] = hi;
    }
    if (run > 0) {
      // The rest of the band in an end-of-band run: one correction bit per coefficient already set.
      if (k === scan.ss) bits.skip(popcount(lo & bandLo) + popcount(hi & bandHi));
      else if (k <= scan.se)
        bits.skip(popcount(lo & bandMask(k, scan.se, 0)) + popcount(hi & bandMask(k, scan.se, 32)));
      run--;
    }
    return run;
  }
}

/** The bits of coefficients `from..to` that fall in the 32-bit word starting at `base`. */
function bandMask(from: number, to: number, base: number): number {
  const a = Math.max(from, base) - base;
  const b = Math.min(to, base + 31) - base;
  if (a > b) return 0;
  const width = b - a + 1;
  return width === 32 ? 0xffffffff : (((1 << width) - 1) << a) >>> 0;
}

/** The bits below bit `z`. */
function lowBits(z: number): number {
  return z === 0 ? 0 : 0xffffffff >>> (32 - z);
}

function popcount(x: number): number {
  let v = x - ((x >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

function baselineBlock(bits: ScanBits, dc: HuffTable, ac: HuffTable): void {
  const t = bits.decode(dc);
  if (t > 11) dataFault('dc magnitude');
  bits.bits(t);
  for (let k = 1; k < 64; ) {
    const rs = bits.decode(ac);
    const r = rs >> 4;
    const sz = rs & 15;
    if (sz === 0) {
      if (r === 0) return;
      if (r !== 15) dataFault('baseline run code');
      k += 16;
      if (k > 64) dataFault('zero run past the block');
      continue;
    }
    k += r;
    if (k > 63 || sz > 10) dataFault('coefficient past the block');
    bits.bits(sz);
    k++;
  }
}

function mark(set: Uint32Array, idx: number, k: number): void {
  const w = idx * 2 + (k >> 5);
  set[w] = ((set[w] as number) | (1 << (k & 31))) >>> 0;
}
