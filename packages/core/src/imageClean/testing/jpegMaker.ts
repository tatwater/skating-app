/**
 * **A JPEG encoder for the tests' fixtures** (B06-6): real Huffman-coded data — baseline, or
 * progressive with spectral selection and successive approximation (the refinement coding is
 * libjpeg's `encode_mcu_AC_refine`) — from random coefficients, so the verifier's bit-exact decode is
 * tested on files it didn't write. No pixels are ever computed; nothing here is a photograph.
 */

import { be16, concat } from '../bytes';
import { prng } from './plant';

export type JpegComponent = { id: number; h: number; v: number };
export type ScanSpec = { comps: number[]; ss: number; se: number; ah: number; al: number };
export type JpegSpec = {
  width: number;
  height: number;
  components?: JpegComponent[];
  /** `true` for libjpeg's standard progression, or a script of one's own. */
  progressive?: boolean | ScanSpec[];
  /** MCUs per restart interval; 0 for none. */
  restart?: number;
  seed?: number;
  /** How often an AC coefficient is nonzero. */
  density?: number;
  /** The SOF marker: C0 baseline (default), C1 extended; progressive is always C2. */
  sof?: 0xc0 | 0xc1;
  /** A sequential file's scans, as lists of component indexes (default: one interleaved scan). */
  scans?: number[][];
};

export const YCC: JpegComponent[] = [
  { id: 1, h: 2, v: 2 },
  { id: 2, h: 1, v: 1 },
  { id: 3, h: 1, v: 1 },
];

/** A marker segment. */
export function seg(marker: number, payload: Uint8Array): Uint8Array<ArrayBuffer> {
  return concat([Uint8Array.of(0xff, marker), be16(payload.length + 2), payload]);
}

/** libjpeg's standard progression (`jpeg_simple_progression`) for one or three components. */
export function standardScript(n: number): ScanSpec[] {
  if (n === 1) {
    return [
      { comps: [0], ss: 0, se: 0, ah: 0, al: 1 },
      { comps: [0], ss: 1, se: 5, ah: 0, al: 2 },
      { comps: [0], ss: 6, se: 63, ah: 0, al: 2 },
      { comps: [0], ss: 1, se: 63, ah: 2, al: 1 },
      { comps: [0], ss: 0, se: 0, ah: 1, al: 0 },
      { comps: [0], ss: 1, se: 63, ah: 1, al: 0 },
    ];
  }
  const all = Array.from({ length: n }, (_, i) => i);
  const out: ScanSpec[] = [
    { comps: all, ss: 0, se: 0, ah: 0, al: 1 },
    { comps: [0], ss: 1, se: 5, ah: 0, al: 2 },
  ];
  for (let c = n - 1; c >= 1; c--) out.push({ comps: [c], ss: 1, se: 63, ah: 0, al: 1 });
  out.push(
    { comps: [0], ss: 6, se: 63, ah: 0, al: 2 },
    { comps: [0], ss: 1, se: 63, ah: 2, al: 1 },
  );
  out.push({ comps: all, ss: 0, se: 0, ah: 1, al: 0 });
  for (let c = n - 1; c >= 1; c--) out.push({ comps: [c], ss: 1, se: 63, ah: 1, al: 0 });
  out.push({ comps: [0], ss: 1, se: 63, ah: 1, al: 0 });
  return out;
}

type Code = { code: number; len: number };
type Table = { counts: number[]; symbols: number[]; codes: Map<number, Code> };

function table(lengths: [number, number[]][]): Table {
  const counts = new Array(16).fill(0) as number[];
  const symbols: number[] = [];
  const codes = new Map<number, Code>();
  let code = 0;
  let len = 1;
  const byLen = new Map(lengths);
  for (; len <= 16; len++) {
    for (const s of byLen.get(len) ?? []) {
      codes.set(s, { code, len });
      symbols.push(s);
      counts[len - 1] = (counts[len - 1] as number) + 1;
      code++;
    }
    code <<= 1;
  }
  return { counts, symbols, codes };
}

/** DC: categories 0–11. AC: every run/size pair, the end-of-band runs, and ZRL, at 4, 8 and 12 bits. */
const DC_TABLE = table([
  [3, [0, 1, 2, 3, 4, 5]],
  [5, [6, 7, 8, 9, 10, 11]],
]);
const AC_SYMBOLS = (() => {
  const common = [0x00, 0x01, 0x02, 0x11, 0x03, 0x21, 0x12, 0x04];
  const rest: number[] = [];
  for (let r = 0; r < 16; r++) {
    for (let s = 0; s <= 10; s++) {
      const sym = (r << 4) | s;
      if (!common.includes(sym)) rest.push(sym);
    }
  }
  return { common, mid: rest.slice(0, 100), long: rest.slice(100) };
})();
const AC_TABLE = table([
  [4, AC_SYMBOLS.common],
  [8, AC_SYMBOLS.mid],
  [12, AC_SYMBOLS.long],
]);

/** The Huffman tables: slot 0 for the first component, slot 1 too when there are others. */
export function dhtPayload(slots = 2): Uint8Array<ArrayBuffer> {
  const one = (tc: number, th: number, t: Table) =>
    concat([Uint8Array.of((tc << 4) | th, ...t.counts), Uint8Array.from(t.symbols)]);
  const parts: Uint8Array[] = [];
  for (let th = 0; th < slots; th++) parts.push(one(0, th, DC_TABLE));
  for (let th = 0; th < slots; th++) parts.push(one(1, th, AC_TABLE));
  return concat(parts);
}

class BitWriter {
  private out: number[] = [];
  private acc = 0;
  private n = 0;
  put(value: number, len: number): void {
    for (let i = len - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((value >>> i) & 1);
      this.n++;
      if (this.n === 8) this.byte();
    }
  }
  private byte(): void {
    this.out.push(this.acc);
    if (this.acc === 0xff) this.out.push(0);
    this.acc = 0;
    this.n = 0;
  }
  /** Pad to a byte with ones. */
  flush(): void {
    while (this.n !== 0) this.put(1, 1);
  }
  marker(m: number): void {
    this.flush();
    this.out.push(0xff, m);
  }
  bytes(): Uint8Array<ArrayBuffer> {
    this.flush();
    return Uint8Array.from(this.out);
  }
}

const category = (v: number) => (v === 0 ? 0 : 32 - Math.clz32(Math.abs(v)));
const magnitudeBits = (v: number, n: number) => (v < 0 ? (v - 1) & ((1 << n) - 1) : v);

type Grid = { stride: number; rows: number; ownX: number; ownY: number; blocks: Int16Array[] };

/**
 * **A JPEG of random coefficients**: SOI, DQT, SOF, DHT, [DRI], the scans, EOI — and no metadata at
 * all (the tests plant that with {@link withSegments}).
 */
export function makeJpeg(spec: JpegSpec): Uint8Array<ArrayBuffer> {
  const comps = spec.components ?? YCC;
  const rand = prng(spec.seed ?? 1);
  const density = spec.density ?? 0.2;
  const hmax = Math.max(...comps.map((c) => c.h));
  const vmax = Math.max(...comps.map((c) => c.v));
  const mcusX = Math.ceil(spec.width / (8 * hmax));
  const mcusY = Math.ceil(spec.height / (8 * vmax));
  const grids: Grid[] = comps.map((c) => {
    const stride = mcusX * c.h;
    const rows = mcusY * c.v;
    const blocks: Int16Array[] = [];
    for (let i = 0; i < stride * rows; i++) {
      const b = new Int16Array(64);
      b[0] = Math.floor(rand() * 2047) - 1023;
      for (let k = 1; k < 64; k++) {
        if (rand() < density * (k < 10 ? 2 : 1)) {
          const mag = Math.max(1, Math.floor(2 ** (rand() * 10)) - 1);
          b[k] = rand() < 0.5 ? -mag : mag;
        }
      }
      blocks.push(b);
    }
    return {
      stride,
      rows,
      ownX: Math.ceil(Math.ceil((spec.width * c.h) / hmax) / 8),
      ownY: Math.ceil(Math.ceil((spec.height * c.v) / vmax) / 8),
      blocks,
    };
  });
  const progressive = spec.progressive !== undefined && spec.progressive !== false;
  const script: ScanSpec[] = progressive
    ? spec.progressive === true
      ? standardScript(comps.length)
      : (spec.progressive as ScanSpec[])
    : (spec.scans ?? [comps.map((_, i) => i)]).map((list) => ({
        comps: list,
        ss: 0,
        se: 63,
        ah: 0,
        al: 0,
      }));
  const restart = spec.restart ?? 0;

  // Only the tables some component selects (the first component uses slot 0, the rest slot 1), as
  // an encoder writes them: so a file without metadata cleans to itself byte for byte.
  const slots = comps.length > 1 ? 2 : 1;
  const parts: Uint8Array[] = [Uint8Array.of(0xff, 0xd8)];
  const dqt = new Uint8Array(65 * slots);
  for (let t = 0; t < slots; t++) {
    dqt[t * 65] = t;
    for (let k = 1; k <= 64; k++) dqt[t * 65 + k] = 1 + ((k * 7 + t * 13) % 200);
  }
  parts.push(seg(0xdb, dqt));
  const sof = progressive ? 0xc2 : (spec.sof ?? 0xc0);
  parts.push(
    seg(
      sof,
      concat([
        Uint8Array.of(8),
        be16(spec.height),
        be16(spec.width),
        Uint8Array.of(comps.length),
        ...comps.map((c, i) => Uint8Array.of(c.id, (c.h << 4) | c.v, i === 0 ? 0 : 1)),
      ]),
    ),
  );
  parts.push(seg(0xc4, dhtPayload(slots)));
  if (restart > 0) parts.push(seg(0xdd, be16(restart)));
  for (const s of script) {
    parts.push(
      seg(
        0xda,
        concat([
          Uint8Array.of(s.comps.length),
          ...s.comps.map((ci) =>
            Uint8Array.of((comps[ci] as JpegComponent).id, ci === 0 ? 0x00 : 0x11),
          ),
          Uint8Array.of(s.ss, s.se, (s.ah << 4) | s.al),
        ]),
      ),
    );
    parts.push(encodeScan(s, comps, grids, mcusX, mcusY, restart, progressive));
  }
  parts.push(Uint8Array.of(0xff, 0xd9));
  return concat(parts);
}

function encodeScan(
  s: ScanSpec,
  comps: JpegComponent[],
  grids: Grid[],
  mcusX: number,
  mcusY: number,
  restart: number,
  progressive: boolean,
): Uint8Array<ArrayBuffer> {
  const w = new BitWriter();
  const single = s.comps.length === 1;
  const g0 = grids[s.comps[0] as number] as Grid;
  const total = single ? g0.ownX * g0.ownY : mcusX * mcusY;
  const pred = s.comps.map(() => 0);
  let eobrun = 0;
  let be: number[] = [];
  const sym = (t: Table, v: number) => {
    const c = t.codes.get(v);
    if (c === undefined) throw new Error(`no code for ${v}`);
    w.put(c.code, c.len);
  };
  const emitEobrun = () => {
    if (eobrun > 0) {
      const nbits = 31 - Math.clz32(eobrun);
      sym(AC_TABLE, nbits << 4);
      if (nbits) w.put(eobrun & ((1 << nbits) - 1), nbits);
      eobrun = 0;
      for (const bit of be) w.put(bit, 1);
      be = [];
    }
  };

  const block = (si: number, coef: Int16Array) => {
    if (!progressive) {
      const diff = coef[0] as number;
      const d = diff - (pred[si] as number);
      pred[si] = diff;
      const n = category(d);
      sym(DC_TABLE, n);
      if (n) w.put(magnitudeBits(d, n), n);
      let r = 0;
      for (let k = 1; k < 64; k++) {
        const v = coef[k] as number;
        if (v === 0) {
          r++;
          continue;
        }
        while (r > 15) {
          sym(AC_TABLE, 0xf0);
          r -= 16;
        }
        const nb = category(v);
        sym(AC_TABLE, (r << 4) | nb);
        w.put(magnitudeBits(v, nb), nb);
        r = 0;
      }
      if (r > 0) sym(AC_TABLE, 0x00);
      return;
    }
    if (s.ss === 0) {
      if (s.ah === 0) {
        const v = (coef[0] as number) >> s.al;
        const d = v - (pred[si] as number);
        pred[si] = v;
        const n = category(d);
        sym(DC_TABLE, n);
        if (n) w.put(magnitudeBits(d, n), n);
      } else w.put(((coef[0] as number) >> s.al) & 1, 1);
      return;
    }
    if (s.ah === 0) {
      let r = 0;
      for (let k = s.ss; k <= s.se; k++) {
        let t = coef[k] as number;
        let t2: number;
        if (t < 0) {
          t = -t >> s.al;
          t2 = ~t;
        } else {
          t >>= s.al;
          t2 = t;
        }
        if (t === 0) {
          r++;
          continue;
        }
        emitEobrun();
        while (r > 15) {
          sym(AC_TABLE, 0xf0);
          r -= 16;
        }
        const nb = category(t);
        sym(AC_TABLE, (r << 4) | nb);
        w.put(t2 & ((1 << nb) - 1), nb);
        r = 0;
      }
      if (r > 0) {
        eobrun++;
        if (eobrun === 0x7fff) emitEobrun();
      }
      return;
    }
    // AC refinement, as libjpeg's encode_mcu_AC_refine.
    const abs: number[] = [];
    let eob = 0;
    for (let k = s.ss; k <= s.se; k++) {
      const t = Math.abs(coef[k] as number) >> s.al;
      abs[k] = t;
      if (t === 1) eob = k;
    }
    let r = 0;
    let br: number[] = [];
    for (let k = s.ss; k <= s.se; k++) {
      const t = abs[k] as number;
      if (t === 0) {
        r++;
        continue;
      }
      while (r > 15 && k <= eob) {
        emitEobrun();
        sym(AC_TABLE, 0xf0);
        r -= 16;
        for (const bit of br) w.put(bit, 1);
        br = [];
      }
      if (t > 1) {
        br.push(t & 1);
        continue;
      }
      emitEobrun();
      sym(AC_TABLE, (r << 4) | 1);
      w.put((coef[k] as number) < 0 ? 0 : 1, 1);
      for (const bit of br) w.put(bit, 1);
      br = [];
      r = 0;
    }
    if (r > 0 || br.length > 0) {
      eobrun++;
      be.push(...br);
      if (eobrun === 0x7fff || be.length > 1000 - 64 + 1) emitEobrun();
    }
  };

  let rst = 0;
  for (let mcu = 0; mcu < total; mcu++) {
    if (restart > 0 && mcu > 0 && mcu % restart === 0) {
      emitEobrun();
      w.marker(0xd0 + (rst & 7));
      rst++;
      pred.fill(0);
    }
    if (single) {
      const row = Math.floor(mcu / g0.ownX);
      const col = mcu % g0.ownX;
      block(0, g0.blocks[row * g0.stride + col] as Int16Array);
    } else {
      const mrow = Math.floor(mcu / mcusX);
      const mcol = mcu % mcusX;
      s.comps.forEach((ci, si) => {
        const c = comps[ci] as JpegComponent;
        const g = grids[ci] as Grid;
        for (let v = 0; v < c.v; v++) {
          for (let h = 0; h < c.h; h++)
            block(si, g.blocks[(mrow * c.v + v) * g.stride + mcol * c.h + h] as Int16Array);
        }
      });
    }
  }
  emitEobrun();
  return w.bytes();
}

/**
 * A JPEG's image segments — every table, the frame, every scan header and its data — in order: what
 * the cleaner must keep byte for byte.
 */
export function imageSegments(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out: Uint8Array[] = [];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) throw new Error('not at a marker');
    const m = b[i + 1] as number;
    if (m === 0xd9) break;
    const len = ((b[i + 2] as number) << 8) | (b[i + 3] as number);
    let end = i + 2 + len;
    if (m === 0xda) {
      while (end < b.length) {
        if (
          b[end] === 0xff &&
          b[end + 1] !== 0 &&
          !((b[end + 1] as number) >= 0xd0 && (b[end + 1] as number) <= 0xd7)
        )
          break;
        end++;
      }
    }
    if (!(m >= 0xe0 && m <= 0xef) && m !== 0xfe) out.push(b.subarray(i, end));
    i = end;
  }
  return concat(out);
}

/**
 * A JPEG with segments planted: `head` right after SOI, `beforeScan` just before the first scan,
 * `afterScan` after the first scan's data, and `tail` after EOI.
 */
export function withSegments(
  jpeg: Uint8Array,
  plant: {
    head?: Uint8Array[];
    beforeScan?: Uint8Array[];
    afterScan?: Uint8Array[];
    tail?: Uint8Array;
  },
): Uint8Array<ArrayBuffer> {
  const sos = findMarker(jpeg, 0xda, 2);
  const parts: Uint8Array[] = [
    jpeg.subarray(0, 2),
    ...(plant.head ?? []),
    jpeg.subarray(2, sos),
    ...(plant.beforeScan ?? []),
  ];
  if (plant.afterScan !== undefined && plant.afterScan.length > 0) {
    const second = nextMarkerAfterScan(jpeg, sos);
    parts.push(jpeg.subarray(sos, second), ...plant.afterScan, jpeg.subarray(second));
  } else parts.push(jpeg.subarray(sos));
  if (plant.tail) parts.push(plant.tail);
  return concat(parts);
}

/** The first marker `m` at a segment boundary from `from`, up to the first scan. */
export function findMarker(b: Uint8Array, m: number, from: number): number {
  let i = from;
  while (i + 4 <= b.length && b[i] === 0xff) {
    if (b[i + 1] === m) return i;
    if (b[i + 1] === 0xda) break;
    const len = ((b[i + 2] as number) << 8) | (b[i + 3] as number);
    i += 2 + len;
  }
  throw new Error('marker not found');
}

/** Where the scan at `sos` ends: the next marker that isn't a restart or a stuffed byte. */
export function nextMarkerAfterScan(b: Uint8Array, sos: number): number {
  let i = sos + 2 + (((b[sos + 2] as number) << 8) | (b[sos + 3] as number));
  while (i + 1 < b.length) {
    if (
      b[i] === 0xff &&
      b[i + 1] !== 0 &&
      !((b[i + 1] as number) >= 0xd0 && (b[i + 1] as number) <= 0xd7)
    )
      return i;
    i++;
  }
  return b.length;
}
