/**
 * **PNG, WebP and HEIC fixtures for the cleaner's tests** (B06-6), built in code. The picture data
 * is random bytes in the right container (the cleaner never decodes pixels; for PNG it is a real
 * zlib stream of filtered rows, so a decoder could read it).
 */

import { deflateSync } from 'node:zlib';
import { be16, be32, concat, latin1, le32 } from '../bytes';
import { pngChunk } from '../png';
import { randomBytes } from './plant';

// ── PNG ───────────────────────────────────────────────────────────────────────────────────────────

export const PNG_SIG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

export type PngSpec = {
  width: number;
  height: number;
  color?: number;
  depth?: number;
  seed?: number;
  idats?: number;
};

/** IHDR and the image's IDAT chunks (split in `idats`), as one list of chunks. */
export function pngImage(spec: PngSpec): { ihdr: Uint8Array; idat: Uint8Array[] } {
  const color = spec.color ?? 2;
  const depth = spec.depth ?? 8;
  const channels = [1, 0, 3, 1, 2, 0, 4][color] as number;
  const rowBytes = Math.ceil((spec.width * channels * depth) / 8);
  const raw = randomBytes((rowBytes + 1) * spec.height, spec.seed ?? 3);
  for (let y = 0; y < spec.height; y++) raw[y * (rowBytes + 1)] = 0;
  const z = new Uint8Array(deflateSync(raw));
  const n = spec.idats ?? 2;
  const idat: Uint8Array[] = [];
  const step = Math.ceil(z.length / n);
  for (let k = 0; k < z.length; k += step) idat.push(pngChunk('IDAT', z.subarray(k, k + step)));
  const ihdr = concat([be32(spec.width), be32(spec.height), Uint8Array.of(depth, color, 0, 0, 0)]);
  return { ihdr: pngChunk('IHDR', ihdr), idat };
}

/** A PNG: signature, IHDR, `before` chunks, the IDATs, `between` (after IDAT), IEND, `tail`. */
export function makePng(
  spec: PngSpec,
  plant: { before?: Uint8Array[]; after?: Uint8Array[]; tail?: Uint8Array } = {},
): Uint8Array<ArrayBuffer> {
  const img = pngImage(spec);
  return concat([
    PNG_SIG,
    img.ihdr,
    ...(plant.before ?? []),
    ...img.idat,
    ...(plant.after ?? []),
    pngChunk('IEND', new Uint8Array(0)),
    plant.tail ?? new Uint8Array(0),
  ]);
}

/** The IDAT payloads joined: the picture, which the cleaner must keep byte for byte. */
export function pngPicture(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  let i = 8;
  while (i + 12 <= b.length) {
    const len =
      ((b[i] as number) << 24) |
      ((b[i + 1] as number) << 16) |
      ((b[i + 2] as number) << 8) |
      (b[i + 3] as number);
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
    if (type === 'IDAT') parts.push(b.subarray(i + 8, i + 8 + len));
    if (type === 'IEND') break;
    i += 12 + len;
  }
  return concat(parts);
}

/** A zlib stream compressed with real deflate (fixed or dynamic codes), for iCCP and zTXt. */
export function deflate(data: Uint8Array, level = 6): Uint8Array<ArrayBuffer> {
  return new Uint8Array(deflateSync(data, { level }));
}

// ── WebP ──────────────────────────────────────────────────────────────────────────────────────────

export function riffChunk(fourcc: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  return concat([
    latin1(fourcc),
    le32(data.length),
    data,
    data.length & 1 ? Uint8Array.of(0) : new Uint8Array(0),
  ]);
}

/** A lossy key frame's chunk payload: its frame tag, start code and size, then random data. */
export function vp8(width: number, height: number, seed = 5, size = 200): Uint8Array<ArrayBuffer> {
  const body = randomBytes(size, seed);
  const firstPart = Math.min(size, 100);
  const tag = (firstPart << 5) | (1 << 4); // key frame (bit 0 clear), version 0, shown
  return concat([
    Uint8Array.of(tag & 255, (tag >> 8) & 255, (tag >> 16) & 255, 0x9d, 0x01, 0x2a),
    Uint8Array.of(width & 255, (width >> 8) & 0x3f, height & 255, (height >> 8) & 0x3f),
    body,
  ]);
}

/** A lossless image's chunk payload: its signature and 14-bit sizes, then random data. */
export function vp8l(
  width: number,
  height: number,
  alpha = false,
  seed = 6,
  size = 120,
): Uint8Array<ArrayBuffer> {
  const bits = ((width - 1) | ((height - 1) << 14) | ((alpha ? 1 : 0) << 28)) >>> 0;
  return concat([Uint8Array.of(0x2f), le32(bits), randomBytes(size, seed)]);
}

export function vp8xPayload(flags: number, width: number, height: number): Uint8Array<ArrayBuffer> {
  const w = width - 1;
  const h = height - 1;
  return Uint8Array.of(
    flags,
    0,
    0,
    0,
    w & 255,
    (w >> 8) & 255,
    (w >> 16) & 255,
    h & 255,
    (h >> 8) & 255,
    (h >> 16) & 255,
  );
}

/** A WebP of these chunks, and `tail` after the RIFF. */
export function makeWebp(chunks: Uint8Array[], tail?: Uint8Array): Uint8Array<ArrayBuffer> {
  const body = concat([latin1('WEBP'), ...chunks]);
  return concat([latin1('RIFF'), le32(body.length), body, tail ?? new Uint8Array(0)]);
}

// ── HEIC ──────────────────────────────────────────────────────────────────────────────────────────

export function box(type: string, ...payload: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const body = concat(payload);
  return concat([be32(body.length + 8), latin1(type), body]);
}
export function fullBox(
  type: string,
  version: number,
  flags: number,
  ...payload: Uint8Array[]
): Uint8Array<ArrayBuffer> {
  return box(
    type,
    Uint8Array.of(version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255),
    ...payload,
  );
}

/** A NAL unit with its two-byte header (layer 0, temporal id 1) and `body`. */
export function nal(type: number, body: Uint8Array): Uint8Array<ArrayBuffer> {
  return concat([Uint8Array.of(type << 1, 0x01), body]);
}

/**
 * An SEI unit's body (H.265 7.3.5): one user-data message (type 5: a 16-byte UUID, then `text`,
 * under 239 bytes) and the stop byte — a message the cleaner drops.
 */
export function userDataSei(text: Uint8Array): Uint8Array<ArrayBuffer> {
  if (text.length > 238) throw new Error('a message that needs a longer size');
  return concat([
    Uint8Array.of(5, 16 + text.length),
    new Uint8Array(16).fill(0x11),
    text,
    Uint8Array.of(0x80),
  ]);
}

/**
 * A slice segment of an IDR picture (type 19 unless `type` says): `body` with its first bit, H.265's
 * `first_slice_segment_in_pic_flag`, set for a picture's first slice and clear for every later one,
 * and a last byte that isn't zero (a NAL unit never ends in one: a `00` there becomes `80`, the
 * trailing bit a real slice ends with).
 */
export function slice(body: Uint8Array, first = true, type = 19): Uint8Array<ArrayBuffer> {
  const b = Uint8Array.from(body);
  b[0] = first ? (b[0] as number) | 0x80 : (b[0] as number) & 0x7f;
  if (b.length > 1 && b[b.length - 1] === 0) b[b.length - 1] = 0x80;
  return nal(type, b);
}

/** Length-prefixed (4-byte) NAL units: an item's data. */
export function units(list: Uint8Array[]): Uint8Array<ArrayBuffer> {
  return concat(list.flatMap((u) => [be32(u.length), u]));
}

/** What an SPS the maker writes says (H.265 7.3.2.2), as far as the cleaner reads it. */
export type SpsSpec = {
  width: number;
  height: number;
  /** The conformance window's left, right, top and bottom offsets, in chroma samples. */
  window?: [number, number, number, number];
  /** `chroma_format_idc` (1, 4:2:0, unless this says), and with 3 `separate_colour_plane_flag`. */
  chroma?: number;
  separate?: boolean;
  /** `sps_max_sub_layers_minus1`, and whether each sub-layer has its own profile and level. */
  subLayers?: number;
  subLayerInfo?: boolean;
  /** `sps_seq_parameter_set_id`. */
  id?: number;
  /** The unit's whole length, the fields past the window filled with `0x11` bytes. */
  length?: number;
  /**
   * The fields after the window, through the VUI (`spsColor` reads them), with no VUI unless it
   * says; left out, the unit ends at the window, as the makers' pinned files do.
   */
  rest?: SpsRest;
};

/** The fields of an SPS after its conformance window that `spsColor` reads past or reads. */
export type SpsRest = {
  /** `log2_max_pic_order_cnt_lsb_minus4` (the long-term pictures' order counts are this + 4 bits). */
  pocLsbMinus4?: number;
  /** `sps_sub_layer_ordering_info_present_flag`: an ordering for every sub-layer, or the last. */
  ordering?: boolean;
  /** Scaling lists, each matrix's prediction mode alternating (a delta, then coefficients). */
  scalingLists?: boolean;
  /** `scaling_list_enabled_flag` without the lists. */
  scalingEnabled?: boolean;
  pcm?: boolean;
  /**
   * Short-term reference picture sets: the first of `negative` and `positive` pictures, each later
   * one predicted from the one before by `delta` (-1 unless given; a list gives the sets theirs in
   * turn, cycled), its pictures' flags in turn
   * used, kept by delta, dropped (or as `kinds` gives them, cycled through every set's flags in
   * turn: 0 used, 1 kept, 2 dropped).
   */
  shortTerm?: {
    sets: number;
    negative: number;
    positive: number;
    allUsed?: boolean;
    delta?: number | number[];
    kinds?: number[];
  };
  /** Long-term reference pictures listed in the SPS. */
  longTerm?: number;
  /** The VUI: an aspect ratio idc (255 adds a sample ratio), overscan, and a color or not. */
  vui?: {
    aspect?: number;
    overscan?: boolean;
    signal?: boolean;
    color?: [number, number, number];
  };
};

/**
 * **An SPS unit** (its two-byte header, then the payload with H.265's emulation-prevention bytes put
 * in): the fields up to the conformance window as `o` says, then the stop bit, or `o.length` bytes
 * in all.
 */
export function spsUnit(o: SpsSpec): Uint8Array<ArrayBuffer> {
  const bits: number[] = [];
  const u = (v: number, n: number) => {
    for (let k = n - 1; k >= 0; k--) bits.push(Math.floor(v / 2 ** k) % 2);
  };
  const ue = (v: number) => {
    const n = Math.floor(Math.log2(v + 1));
    u(0, n);
    u(v + 1, n + 1);
  };
  const subLayers = o.subLayers ?? 0;
  u(0, 4);
  u(subLayers, 3);
  u(1, 1);
  // The general profile (Main, its compatibility flags, progressive and frame-only) and level 3.
  u(0x01, 8);
  u(0x60000000, 32);
  u(0x90, 8);
  u(0, 32);
  u(0, 8);
  u(90, 8);
  for (let i = 0; i < subLayers; i++) u(o.subLayerInfo ? 3 : 0, 2);
  if (subLayers > 0) for (let i = subLayers; i < 8; i++) u(0, 2);
  for (let i = 0; i < subLayers && o.subLayerInfo; i++) {
    // A sub-layer's profile (88 bits) and level (8), a pattern so a misread shows.
    for (let k = 0; k < 12; k++) u(0xa5, 8);
  }
  ue(o.id ?? 0);
  const chroma = o.chroma ?? 1;
  ue(chroma);
  if (chroma === 3) u(o.separate ? 1 : 0, 1);
  ue(o.width);
  ue(o.height);
  if (o.window === undefined) u(0, 1);
  else {
    u(1, 1);
    for (const w of o.window) ue(w);
  }
  const rest = o.rest;
  if (rest !== undefined) {
    ue(0); // bit_depth_luma_minus8
    ue(0); // bit_depth_chroma_minus8
    const pocBits = (rest.pocLsbMinus4 ?? 4) + 4;
    ue(pocBits - 4);
    u(rest.ordering === false ? 0 : 1, 1);
    for (let i = rest.ordering === false ? subLayers : 0; i <= subLayers; i++) {
      ue(4);
      ue(2);
      ue(0);
    }
    for (const v of [0, 3, 0, 3, 1, 1]) ue(v); // block sizes, transform depths
    u(rest.scalingLists || rest.scalingEnabled ? 1 : 0, 1);
    if (rest.scalingLists || rest.scalingEnabled) {
      u(rest.scalingLists ? 1 : 0, 1);
      if (rest.scalingLists) {
        for (let size = 0; size < 4; size++) {
          for (let matrix = 0; matrix < 6; matrix += size === 3 ? 3 : 1) {
            const predicted = (size + matrix) % 2 === 0;
            u(predicted ? 0 : 1, 1);
            if (predicted) ue(matrix === 0 ? 0 : 1);
            else {
              if (size > 1) ue(5);
              for (let k = 0; k < Math.min(64, 1 << (4 + (size << 1))); k++) ue(k % 3);
            }
          }
        }
      }
    }
    u(1, 1); // amp_enabled_flag
    u(1, 1); // sample_adaptive_offset_enabled_flag
    u(rest.pcm ? 1 : 0, 1);
    if (rest.pcm) {
      u(0x77, 8);
      ue(0);
      ue(1);
      u(1, 1);
    }
    const st = rest.shortTerm ?? { sets: 0, negative: 0, positive: 0 };
    ue(st.sets);
    let previous = 0;
    let flag = 0;
    for (let i = 0; i < st.sets; i++) {
      if (i > 0) {
        const deltas = st.delta ?? -1;
        const delta =
          typeof deltas === 'number' ? deltas : (deltas[(i - 1) % deltas.length] as number);
        u(1, 1); // inter_ref_pic_set_prediction_flag
        u(delta < 0 ? 1 : 0, 1); // delta_rps_sign
        ue(Math.abs(delta) - 1); // abs_delta_rps_minus1
        let n = 0;
        for (let j = 0; j <= previous; j++) {
          // Used, kept by delta, dropped.
          const kind = st.allUsed
            ? 0
            : st.kinds
              ? (st.kinds[flag++ % st.kinds.length] as number)
              : j % 3;
          u(kind === 0 ? 1 : 0, 1);
          if (kind !== 0) u(kind === 1 ? 1 : 0, 1);
          if (kind !== 2) n++;
        }
        previous = n;
      } else {
        ue(st.negative);
        ue(st.positive);
        for (let k = 0; k < st.negative + st.positive; k++) {
          ue(k);
          u(1, 1);
        }
        previous = st.negative + st.positive;
      }
    }
    u(rest.longTerm === undefined ? 0 : 1, 1);
    if (rest.longTerm !== undefined) {
      ue(rest.longTerm);
      for (let k = 0; k < rest.longTerm; k++) {
        u(k, pocBits);
        u(1, 1);
      }
    }
    u(1, 1); // sps_temporal_mvp_enabled_flag
    u(1, 1); // strong_intra_smoothing_enabled_flag
    u(rest.vui === undefined ? 0 : 1, 1);
    if (rest.vui !== undefined) {
      const v = rest.vui;
      u(v.aspect === undefined ? 0 : 1, 1);
      if (v.aspect !== undefined) {
        u(v.aspect, 8);
        if (v.aspect === 255) u(0x00040003, 32);
      }
      u(v.overscan ? 1 : 0, 1);
      if (v.overscan) u(1, 1);
      u(v.signal === false && v.color === undefined ? 0 : 1, 1);
      if (v.signal !== false || v.color !== undefined) {
        u(5, 3); // video_format: unspecified
        u(1, 1); // video_full_range_flag
        u(v.color === undefined ? 0 : 1, 1);
        if (v.color !== undefined) for (const c of v.color) u(c, 8);
      }
      u(0, 7); // chroma location, neutral chroma, field, frame-field, display window, timing, restriction
    }
    u(0, 1); // sps_extension_present_flag
  }
  u(1, 1);
  while (bits.length % 8 !== 0) bits.push(0);
  const rbsp: number[] = [];
  for (let k = 0; k < bits.length; k += 8)
    rbsp.push(Number.parseInt(bits.slice(k, k + 8).join(''), 2));
  const payload: number[] = [];
  let zeros = 0;
  for (const v of rbsp) {
    if (zeros >= 2 && v <= 3) {
      payload.push(3);
      zeros = 0;
    }
    payload.push(v);
    zeros = v === 0 ? zeros + 1 : 0;
  }
  const unit = nal(33, Uint8Array.from(payload));
  if (o.length === undefined) return unit;
  if (o.length < unit.length) throw new Error('an SPS longer than asked');
  return concat([unit, new Uint8Array(o.length - unit.length).fill(0x11)]);
}

/** The VPS and PPS every configuration the maker writes holds. */
export const MAKER_VPS = nal(32, Uint8Array.of(0x0c, 0x01, 0xff));
export const MAKER_PPS = nal(34, Uint8Array.of(0xc1, 0x72));

/**
 * An `hvcC` payload: the 22 header bytes, VPS/SPS/PPS — the SPS of a picture of `size` — and any
 * `extra` arrays (an SEI array).
 */
export function hvcC(
  extra: { type: number; units: Uint8Array[] }[] = [],
  lengthSizeMinusOne = 3,
  size: [number, number] = [64, 64],
  rest?: SpsRest,
): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(22);
  header[0] = 1;
  header[1] = 0x01; // profile Main
  header[12] = 90; // level
  header[13] = 0xf0;
  header[15] = 0xfc;
  header[16] = 0xfd; // 4:2:0
  header[17] = 0xf8;
  header[18] = 0xf8;
  header[21] = 0x0c | lengthSizeMinusOne;
  const arrays = [
    { type: 32, units: [MAKER_VPS] },
    { type: 33, units: [spsUnit({ width: size[0], height: size[1], rest })] },
    { type: 34, units: [MAKER_PPS] },
    ...extra,
  ];
  return concat([
    header,
    Uint8Array.of(arrays.length),
    ...arrays.flatMap((a) => [
      Uint8Array.of(0x80 | a.type),
      be16(a.units.length),
      ...a.units.flatMap((u) => [be16(u.length), u]),
    ]),
  ]);
}

export type HeifItem = {
  id: number;
  type: string;
  name?: string;
  /** Hidden from viewers (`infe` flag 1): unless this says, a grid's tile is, as encoders write. */
  hidden?: boolean;
  protection?: number;
  /** Data placed in `mdat` (construction method 0) or `idat` (method 1). */
  data: Uint8Array;
  inIdat?: boolean;
  /** Indexes (1-based) into the property list, `!`-prefixed for essential. */
  props?: (number | `!${number}`)[];
  /** Split the data into this many extents. */
  extents?: number;
  /** Or split it at these offsets, each the start of a new extent (ascending, inside the data). */
  cuts?: number[];
  /** Extents of length zero (to the end of the data) after the data's, this many. */
  openEnded?: number;
};

export type HeifSpec = {
  brands?: string[];
  primary: number;
  items: HeifItem[];
  properties: Uint8Array[];
  refs?: { type: string; from: number; to: number[] }[];
  /** Boxes before `meta` (after `ftyp`) and after `mdat`. */
  before?: Uint8Array[];
  after?: Uint8Array[];
  /** Junk bytes inside `mdat` before the items' data (bytes no item uses). */
  mdatJunk?: Uint8Array;
  ilocVersion?: 0 | 1 | 2;
  /** `iloc`'s index_size (version 1 or 2): each extent led by an index of 0 that wide. */
  ilocIndexSize?: number;
  iinfVersion?: 0 | 1;
  /** 32-bit item ids: `infe` version 3 and `iref` version 1. */
  wideIds?: boolean;
  /** Location entries with no extents after the items', for ids past theirs: to fill `iloc`'s count. */
  emptyLocations?: number;
  /** Boxes at the end of `meta` (a `grpl`). */
  metaExtra?: Uint8Array[];
};

/** **A HEIC** laid out as phones do: `ftyp`, `meta` (hdlr pitm iinf iref iloc iprp idat), `mdat`. */
export function makeHeif(spec: HeifSpec): Uint8Array<ArrayBuffer> {
  const brands = spec.brands ?? ['heic', 'mif1', 'heic', 'miaf'];
  const ftyp = box('ftyp', latin1(brands[0] as string), be32(0), ...brands.slice(1).map(latin1));
  const hdlr = fullBox(
    'hdlr',
    0,
    0,
    be32(0),
    latin1('pict'),
    new Uint8Array(12),
    latin1('Handler\0'),
  );
  const pitm = fullBox('pitm', 0, 0, be16(spec.primary));
  const iinfV = spec.iinfVersion ?? 0;
  const grids = new Set(spec.items.filter((it) => it.type === 'grid').map((it) => it.id));
  const derived = new Set(
    (spec.refs ?? []).filter((r) => r.type === 'dimg' && grids.has(r.from)).flatMap((r) => r.to),
  );
  const iinf = fullBox(
    'iinf',
    iinfV,
    0,
    iinfV === 0 ? be16(spec.items.length) : be32(spec.items.length),
    ...spec.items.map((it) =>
      fullBox(
        'infe',
        spec.wideIds ? 3 : 2,
        (it.hidden ?? derived.has(it.id)) ? 1 : 0,
        spec.wideIds ? be32(it.id) : be16(it.id),
        be16(it.protection ?? 0),
        latin1(it.type),
        latin1(`${it.name ?? ''}\0`),
      ),
    ),
  );
  const iref =
    spec.refs && spec.refs.length > 0
      ? fullBox(
          'iref',
          spec.wideIds ? 1 : 0,
          0,
          ...spec.refs.map((r) => {
            const id = spec.wideIds ? be32 : be16;
            return box(r.type, id(r.from), be16(r.to.length), ...r.to.map(id));
          }),
        )
      : null;
  const ipco = box('ipco', ...spec.properties);
  // Past 127 properties an index takes 15 bits: the wide form (flags 1), as encoders write it.
  const wide = spec.properties.length > 127;
  const index = (p: number | string) => {
    const n = typeof p === 'number' ? p : (wide ? 0x8000 : 0x80) | Number(p.slice(1));
    return wide ? be16(n) : Uint8Array.of(n);
  };
  const ipma = fullBox(
    'ipma',
    0,
    wide ? 1 : 0,
    be32(spec.items.filter((it) => it.props).length),
    ...spec.items
      .filter((it) => it.props)
      .map((it) =>
        concat([
          be16(it.id),
          Uint8Array.of((it.props as unknown[]).length),
          ...(it.props as (number | string)[]).map(index),
        ]),
      ),
  );
  const iprp = box('iprp', ipco, ipma);
  const idatItems = spec.items.filter((it) => it.inIdat);
  const idatData = concat(idatItems.map((it) => it.data));
  const idat = idatItems.length > 0 ? box('idat', idatData) : null;
  const mdatItems = spec.items.filter((it) => !it.inIdat);
  const junk = spec.mdatJunk ?? new Uint8Array(0);
  const mdatBody = concat([junk, ...mdatItems.map((it) => it.data)]);
  const v = spec.ilocVersion ?? 1;
  const indexSize = spec.ilocIndexSize ?? 0;
  const extentIndex = new Uint8Array(indexSize);

  const ilocOf = (mdatPayload: number) => {
    const entries: Uint8Array[] = [];
    let at = mdatPayload + junk.length;
    let idatAt = 0;
    for (const it of spec.items) {
      const n = it.extents ?? 1;
      const step = Math.ceil(it.data.length / n);
      const starts: number[] = [];
      if (it.cuts !== undefined) starts.push(0, ...it.cuts);
      else for (let k = 0; k < it.data.length; k += step) starts.push(k);
      const ext: Uint8Array[] = [];
      let count = 0;
      starts.forEach((k, i) => {
        const len = (starts[i + 1] ?? it.data.length) - k;
        ext.push(extentIndex, be32(it.inIdat ? idatAt + k : at + k), be32(len));
        count++;
      });
      for (let k = 0; k < (it.openEnded ?? 0); k++) {
        ext.push(extentIndex, be32(it.inIdat ? idatAt : at), be32(0));
        count++;
      }
      entries.push(
        v === 2 ? be32(it.id) : be16(it.id),
        ...(v >= 1 ? [be16(it.inIdat ? 1 : 0)] : []),
        be16(0),
        be16(count),
        ...ext,
      );
      if (it.inIdat) idatAt += it.data.length;
      else at += it.data.length;
    }
    const empty = spec.emptyLocations ?? 0;
    for (let k = 0; k < empty; k++) {
      const id = 1000 + k;
      entries.push(v === 2 ? be32(id) : be16(id), ...(v >= 1 ? [be16(0)] : []), be16(0), be16(0));
    }
    const count = spec.items.length + empty;
    return fullBox(
      'iloc',
      v,
      0,
      Uint8Array.of(0x44, indexSize),
      v === 2 ? be32(count) : be16(count),
      ...entries,
    );
  };
  const metaOf = (iloc: Uint8Array) =>
    fullBox(
      'meta',
      0,
      0,
      hdlr,
      pitm,
      iinf,
      ...(iref ? [iref] : []),
      iloc,
      iprp,
      ...(idat ? [idat] : []),
      ...(spec.metaExtra ?? []),
    );
  const before = concat(spec.before ?? []);
  const metaSize = metaOf(ilocOf(0)).length;
  const mdatPayload = ftyp.length + before.length + metaSize + 8;
  return concat([
    ftyp,
    before,
    metaOf(ilocOf(mdatPayload)),
    box('mdat', mdatBody),
    ...(spec.after ?? []),
  ]);
}

/** Common properties. */
export const ispe = (w: number, h: number) => fullBox('ispe', 0, 0, be32(w), be32(h));
export const irot = (r: number) => box('irot', Uint8Array.of(r));
export const imir = (m: number) => box('imir', Uint8Array.of(m));
export const nclx = () =>
  box('colr', latin1('nclx'), be16(1), be16(13), be16(6), Uint8Array.of(0x80));
export const colrProfile = (icc: Uint8Array) => box('colr', latin1('prof'), icc);
export const pixi = () => fullBox('pixi', 0, 0, Uint8Array.of(3, 8, 8, 8));
/** An `hvcC` box for a picture of `size` (64 x 64 unless it says), its SPS ending as `rest` says. */
export const hvcCBox = (
  extra?: { type: number; units: Uint8Array[] }[],
  size?: [number, number],
  rest?: SpsRest,
) => box('hvcC', hvcC(extra, 3, size, rest));

/** A grid descriptor: version 0, rows and columns, the output size. */
export function gridDescriptor(
  rows: number,
  cols: number,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  return concat([Uint8Array.of(0, 0, rows - 1, cols - 1), be16(width), be16(height)]);
}

/** A picture's data: two slices of one IDR picture and, when `sei` is given, an SEI unit holding it. */
export function picture(seed: number, sei?: Uint8Array): Uint8Array<ArrayBuffer> {
  const list = [slice(randomBytes(60, seed)), slice(randomBytes(30, seed + 1), false)];
  if (sei) list.unshift(nal(39, sei));
  return units(list);
}
