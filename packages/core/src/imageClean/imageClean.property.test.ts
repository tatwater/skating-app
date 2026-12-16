/**
 * **The cleaner's safety properties, under fire** (B06-6, D40: safety-sensitive, so `fast-check`).
 * A missed tag publishes a person's GPS position to staff, so these run every carrier of every format
 * through random damage — the spike's mutation kinds: bytes changed, truncation, absurd lengths
 * written where length fields live, a range duplicated, a range deleted, junk appended, several at
 * once — and hold, for every input:
 *
 * 1. `cleanImage` never throws, and answers within a generous time (two seconds, far past the
 *    milliseconds these small files take: a guard against a hang, not a measure of speed);
 * 2. what it keeps passes the verifier, holds no planted token and no GPS numerator, and is no
 *    larger than its input plus {@link MAX_CLEAN_GROWTH};
 * 3. cleaning what it kept gives the same bytes back (idempotent).
 *
 * Each damage property counts what it kept and what it refused, each against a floor: a claim about
 * kept files says nothing if a broken generator or cleaner keeps none.
 *
 * The damage includes **repetition of whole structures** — a segment, chunk or box copied in place
 * up to 1,100 times — so the caps on tables, chunks, boxes and properties are crossed as well as
 * approached.
 *
 * **What it claims for JPEG and PNG, exactly.** A JPEG's picture data is decoded to the bit, and a
 * PNG's is inflated to exactly the bytes its header implies and must end at its last IDAT's last
 * byte, under every chunk's CRC. So for those two the property asserts that no damage in these runs
 * carried a planted byte into what was kept — a property sampled at {@link RUNS} runs a seed, not a
 * proof. It says nothing of a file *built* to do it: pixels can hold any bytes (a PNG's stored
 * deflate block holds them verbatim; a JPEG's coefficients can be chosen to), and no cleaner that
 * keeps the picture as sent can tell them from a picture.
 *
 * **WebP and HEIC are weaker, and why.** Their VP8/VP8L data and HEVC slices can't be checked
 * without decoding the picture, so damage that makes metadata *look like* picture data — a deletion
 * that shifts bytes under offsets that didn't move, or a flipped header byte that turns an SEI unit
 * into a slice — can carry planted bytes through as "pixels". The property says exactly that much
 * and no more: in a kept WebP or HEIC, a planted byte may stand only inside the picture's own data,
 * never anywhere in the container (no box, property, chunk or header holds one), and only in a
 * damaged file. Undamaged, every format is token-free.
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { be16, be32, concat, latin1 } from './bytes';
import { cleanImage, IMAGE_CLEAN_DETAILS, MAX_CLEAN_GROWTH, verifyCleanImage } from './index';
import { pngChunk } from './png';
import {
  box,
  colrProfile,
  deflate,
  fullBox,
  gridDescriptor,
  hvcCBox,
  irot,
  ispe,
  makeHeif,
  makePng,
  makeWebp,
  nal,
  nclx,
  picture,
  riffChunk,
  userDataSei,
  vp8,
  vp8l,
  vp8xPayload,
} from './testing/containerMakers';
import { makeJpeg, seg, withSegments } from './testing/jpegMaker';
import {
  GPS_RATIONAL,
  holdsToken,
  indexOf,
  makeIcc,
  makeToken,
  plantedIptc,
  plantedTiff,
  plantedXmp,
  tokenAt,
} from './testing/plant';

const TOKEN = makeToken(77);
/**
 * Runs per seed: 400 by default (about half a second for the whole file here); `IMAGE_FUZZ_RUNS=20000
 * pnpm test` for a long run (turbo passes it through and hashes it). Empty or not a number: 400.
 */
const RUNS = Number(process.env.IMAGE_FUZZ_RUNS) || 400;
const exifApp1 = (tiff: Uint8Array) => seg(0xe1, concat([latin1('Exif\0\0'), tiff]));

/** Every format, planted with every carrier it has, the token in each. */
const SEEDS: Record<string, Uint8Array> = {
  'jpeg baseline': withSegments(makeJpeg({ width: 48, height: 32, restart: 4, seed: 21 }), {
    head: [
      exifApp1(plantedTiff(6, TOKEN)),
      seg(0xe1, concat([latin1('http://ns.adobe.com/xap/1.0/\0'), latin1(plantedXmp(TOKEN))])),
      seg(0xe2, concat([latin1('ICC_PROFILE\0'), Uint8Array.of(1, 1), makeIcc({ token: TOKEN })])),
      seg(0xed, plantedIptc(TOKEN)),
      seg(0xfe, latin1(TOKEN)),
    ],
    tail: withSegments(makeJpeg({ width: 16, height: 16, seed: 22 }), {
      head: [exifApp1(plantedTiff(1, TOKEN, false, false))],
    }),
  }),
  'jpeg progressive': withSegments(
    makeJpeg({ width: 48, height: 32, progressive: true, seed: 23 }),
    {
      head: [
        exifApp1(plantedTiff(3, TOKEN, true)),
        seg(0xe2, concat([latin1('MPF\0'), plantedTiff(1, TOKEN)])),
      ],
      afterScan: [
        seg(0xe1, concat([latin1('http://ns.adobe.com/xap/1.0/\0'), latin1(plantedXmp(TOKEN))])),
      ],
      tail: concat([latin1('MotionPhoto'), latin1(TOKEN)]),
    },
  ),
  png: makePng(
    { width: 24, height: 16, seed: 24 },
    {
      before: [
        pngChunk('eXIf', plantedTiff(6, TOKEN)),
        pngChunk('iCCP', concat([latin1('icc\0\0'), deflate(makeIcc({ token: TOKEN }))])),
        pngChunk('tEXt', latin1(`Comment\0${TOKEN}`)),
        pngChunk(
          'iTXt',
          concat([latin1('XML:com.adobe.xmp\0\0\0\0\0'), latin1(plantedXmp(TOKEN))]),
        ),
        pngChunk('gAMA', be32(45455)),
      ],
      after: [pngChunk('zzTk', latin1(TOKEN))],
      tail: latin1(TOKEN),
    },
  ),
  'webp lossy': makeWebp(
    [
      riffChunk('VP8X', vp8xPayload(0x20 | 0x08 | 0x04, 30, 20)),
      riffChunk('ICCP', makeIcc({ token: TOKEN })),
      riffChunk('VP8 ', vp8(30, 20, 25, 300)),
      riffChunk('EXIF', plantedTiff(6, TOKEN)),
      riffChunk('XMP ', latin1(plantedXmp(TOKEN))),
    ],
    latin1(TOKEN),
  ),
  'webp lossless': makeWebp([
    riffChunk('VP8X', vp8xPayload(0x08, 30, 20)),
    riffChunk('VP8L', vp8l(30, 20, false, 26, 300)),
    riffChunk('EXIF', plantedTiff(8, TOKEN)),
  ]),
  heic: makeHeif({
    primary: 1,
    properties: [
      hvcCBox([{ type: 39, units: [nal(39, userDataSei(latin1(TOKEN)))] }], [256, 256]),
      ispe(256, 256),
      ispe(512, 256),
      colrProfile(makeIcc({ token: TOKEN })),
      nclx(),
      irot(1),
      fullBox('udes', 0, 0, latin1(TOKEN)),
    ],
    items: [
      {
        id: 1,
        type: 'grid',
        name: TOKEN,
        data: gridDescriptor(1, 2, 512, 256),
        inIdat: true,
        props: [3, '!6', 4, 5, 7],
      },
      {
        id: 2,
        type: 'hvc1',
        hidden: true,
        data: picture(31, userDataSei(latin1(TOKEN))),
        props: ['!1', 2],
      },
      { id: 3, type: 'hvc1', hidden: true, data: picture(32), props: ['!1', 2] },
      { id: 4, type: 'Exif', data: concat([be32(6), latin1('Exif\0\0'), plantedTiff(6, TOKEN)]) },
      { id: 5, type: 'mime', data: latin1(plantedXmp(TOKEN)) },
    ],
    refs: [
      { type: 'dimg', from: 1, to: [2, 3] },
      { type: 'cdsc', from: 4, to: [1] },
      { type: 'cdsc', from: 5, to: [1] },
    ],
    after: [box('uuid', new Uint8Array(16), latin1(TOKEN))],
    mdatJunk: latin1(TOKEN),
  }),
};

type Mutation =
  | { kind: 'set'; at: number; value: number }
  | { kind: 'truncate'; at: number }
  | { kind: 'length'; at: number; value: number }
  | { kind: 'duplicate'; at: number; len: number; to: number }
  | { kind: 'delete'; at: number; len: number }
  | { kind: 'append'; junk: Uint8Array }
  | { kind: 'repeat'; which: number; times: number };

const LENGTHS = [0, 1, 2, 7, 8, 0xffff, 0xffffffff, 0x7fffffff, 0x80000000];
/** A place in the file, uniformly: fast-check's numbers lean to the edges, which here is the magic. */
const position = fc.noBias(fc.integer({ min: 0, max: 0xffffff })).map((n) => n / 0x1000000);
const mutation: fc.Arbitrary<Mutation> = fc.oneof(
  fc.record({
    kind: fc.constant('set' as const),
    at: position,
    value: fc.integer({ min: 0, max: 255 }),
  }),
  fc.record({ kind: fc.constant('truncate' as const), at: position }),
  fc.record({
    kind: fc.constant('length' as const),
    at: position,
    value: fc.constantFrom(...LENGTHS),
  }),
  fc.record({
    kind: fc.constant('duplicate' as const),
    at: position,
    len: fc.integer({ min: 1, max: 400 }),
    to: position,
  }),
  fc.record({
    kind: fc.constant('delete' as const),
    at: position,
    len: fc.integer({ min: 1, max: 400 }),
  }),
  fc.record({ kind: fc.constant('append' as const), junk: fc.uint8Array({ maxLength: 64 }) }),
  fc.record({
    kind: fc.constant('repeat' as const),
    which: position,
    // Past each cap of 1,024 as well as short of it.
    times: fc.constantFrom(2, 3, 17, 300, 1100),
  }),
);

/**
 * **The whole structures of a file, as ranges**: a JPEG's marker segments before its first scan, a
 * PNG's or a WebP's chunks, a HEIC's boxes (top level, `meta`'s children, the items and properties).
 * Read leniently, stopping at the first thing that doesn't parse: what a `repeat` copies.
 */
function structures(b: Uint8Array): [number, number][] {
  const out: [number, number][] = [];
  const u16 = (i: number) => ((b[i] as number) << 8) | (b[i + 1] as number);
  const u32 = (i: number) => u16(i) * 65536 + u16(i + 2);
  const le32 = (i: number) =>
    (b[i] as number) +
    (b[i + 1] as number) * 256 +
    (b[i + 2] as number) * 65536 +
    (b[i + 3] as number) * 16777216;
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 4 <= b.length && b[i] === 0xff && b[i + 1] !== 0xda; ) {
      const end = i + 2 + u16(i + 2);
      if (end > b.length) break;
      out.push([i, end]);
      i = end;
    }
  } else if (b[0] === 0x89) {
    for (let i = 8; i + 12 <= b.length; ) {
      const end = i + 12 + u32(i);
      if (end > b.length) break;
      out.push([i, end]);
      i = end;
    }
  } else if (b[0] === 0x52) {
    for (let i = 12; i + 8 <= b.length; ) {
      const size = le32(i + 4);
      const end = i + 8 + size + (size & 1);
      if (end > b.length) break;
      out.push([i, end]);
      i = end;
    }
  } else {
    // Where each container's children start, from its own start.
    const kids: Record<string, number> = { meta: 12, iprp: 8, ipco: 8, iinf: 14, iref: 12 };
    const walk = (from: number, to: number) => {
      for (let i = from; i + 8 <= to; ) {
        const size = u32(i);
        if (size < 8 || i + size > to) break;
        out.push([i, i + size]);
        const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
        const k = kids[type];
        if (k !== undefined) walk(i + k, i + size);
        i += size;
      }
    };
    walk(0, b.length);
  }
  return out;
}

function apply(seed: Uint8Array, list: Mutation[]): Uint8Array {
  let b = seed;
  for (const m of list) {
    const at = Math.floor(m.kind === 'append' || m.kind === 'repeat' ? 0 : m.at * b.length);
    switch (m.kind) {
      case 'set': {
        b = b.slice();
        b[at] = m.value;
        break;
      }
      case 'truncate':
        b = b.subarray(0, at);
        break;
      case 'length': {
        b = b.slice();
        b.set(be32(m.value >>> 0).subarray(0, Math.min(4, b.length - at)), at);
        break;
      }
      case 'duplicate': {
        const to = Math.floor(m.to * b.length);
        b = concat([b.subarray(0, to), b.subarray(at, at + m.len), b.subarray(to)]);
        break;
      }
      case 'delete':
        b = concat([b.subarray(0, at), b.subarray(at + m.len)]);
        break;
      case 'append':
        b = concat([b, m.junk]);
        break;
      case 'repeat': {
        const list = structures(b);
        const s = list[Math.floor(m.which * list.length)];
        if (s === undefined) break;
        const one = b.subarray(s[0], s[1]);
        b = concat([
          b.subarray(0, s[1]),
          ...Array<Uint8Array>(m.times - 1).fill(one),
          b.subarray(s[1]),
        ]);
        break;
      }
    }
  }
  return b;
}

/** The picture's own data in a cleaned WebP (the image and alpha payloads) or HEIC (`mdat`). */
function pictureRanges(type: string, b: Uint8Array): [number, number][] {
  const out: [number, number][] = [];
  if (type === 'heic') {
    const at = indexOf(b, latin1('mdat')) - 4;
    out.push([at + 8, b.length]);
  } else if (type === 'webp') {
    for (let i = 12; i + 8 <= b.length; ) {
      const tag = String.fromCharCode(...b.subarray(i, i + 4));
      const size =
        (b[i + 4] as number) |
        ((b[i + 5] as number) << 8) |
        ((b[i + 6] as number) << 16) |
        ((b[i + 7] as number) << 24);
      if (tag === 'VP8 ' || tag === 'VP8L' || tag === 'ALPH') out.push([i + 8, i + 8 + size]);
      i += 8 + size + (size & 1);
    }
  }
  return out;
}

/** The safety property for one input; `damaged` when it isn't the seed itself. */
function holds(input: Uint8Array, damaged = true): boolean {
  const t0 = performance.now();
  const r = cleanImage(input);
  expect(performance.now() - t0).toBeLessThan(2_000);
  if (!r.ok) {
    // Its detail one of the closed list's codes, whatever the damage.
    expect(IMAGE_CLEAN_DETAILS).toContain(r.detail);
    return false;
  }
  expect(verifyCleanImage(r.type, r.bytes)).toBeNull();
  const found = [...tokenAt(r.bytes, TOKEN)];
  for (let i = indexOf(r.bytes, GPS_RATIONAL); i !== -1; i = indexOf(r.bytes, GPS_RATIONAL, i + 1))
    found.push([i, i + 4]);
  if (!damaged || r.type === 'jpeg' || r.type === 'png') expect(found).toEqual([]);
  else {
    const picture = pictureRanges(r.type, r.bytes);
    for (const [a, b] of found) expect(picture.some(([p, q]) => a >= p && b <= q)).toBe(true);
  }
  expect(r.bytes.length).toBeLessThanOrEqual(input.length + MAX_CLEAN_GROWTH);
  const again = cleanImage(r.bytes);
  expect(again.ok && again.bytes).toEqual(r.bytes);
  return true;
}

describe('cleanImage under damage', () => {
  for (const [name, seed] of Object.entries(SEEDS)) {
    it(`${name}: the seed is kept and clean`, () => {
      expect(holdsToken(seed, TOKEN)).toBe(true);
      expect(cleanImage(seed).ok).toBe(true);
      holds(seed, false);
    });

    it(`${name}: damaged, it is refused or clean`, () => {
      let kept = 0;
      fc.assert(
        fc.property(fc.array(mutation, { minLength: 1, maxLength: 4 }), (list) => {
          if (holds(apply(seed, list))) kept++;
        }),
        { numRuns: RUNS },
      );
      // The claim is about what is kept: at 400 runs a seed keeps 30 to 135 damaged files (PNG and
      // HEIC the fewest), and refuses the rest.
      expect(kept).toBeGreaterThanOrEqual(RUNS / 40);
      expect(RUNS - kept).toBeGreaterThanOrEqual(RUNS / 40);
    });
  }

  it('the corrupted-JPEG class: lengths and markers damaged around planted metadata', () => {
    // The spike's leaks lived here: a segment's length or marker damaged next to an EXIF block whose
    // bytes hold no FF, inside a file whose preview image carries its own EXIF after the main one.
    const tiff = plantedTiff(6, TOKEN, false, false);
    const main = makeJpeg({ width: 40, height: 24, seed: 41 });
    const preview = withSegments(makeJpeg({ width: 16, height: 16, seed: 42 }), {
      head: [exifApp1(tiff)],
    });
    const seed = concat([
      withSegments(main, { head: [exifApp1(tiff), seg(0xe2, concat([latin1('MPF\0'), tiff]))] }),
      preview,
    ]);
    const windows: [number, number][] = [];
    for (
      let at = indexOf(seed, latin1('Exif'));
      at !== -1;
      at = indexOf(seed, latin1('Exif'), at + 1)
    ) {
      windows.push([Math.max(0, at - 12), Math.min(seed.length, at + tiff.length + 16)]);
    }
    const eoi = seed.length - preview.length - 2;
    windows.push([eoi - 8, eoi + 40]);
    const near = fc
      .tuple(fc.nat({ max: windows.length - 1 }), fc.noBias(fc.integer({ min: 0, max: 0xffff })))
      .map(([w, n]) => {
        const [a, b] = windows[w] as [number, number];
        return a + (n % (b - a));
      });
    const damage = fc.oneof(
      fc
        .record({ at: near, value: fc.integer({ min: 0, max: 255 }) })
        .map(({ at, value }) => (b: Uint8Array) => {
          const c = b.slice();
          c[at] = value;
          return c;
        }),
      fc.record({ at: near, len: fc.integer({ min: 1, max: 300 }) }).map(
        ({ at, len }) =>
          (b: Uint8Array) =>
            concat([b.subarray(0, at), b.subarray(at + len)]),
      ),
      fc
        .record({ at: near, value: fc.constantFrom(0, 2, 0xffff, 0x00ff, 0xff00) })
        .map(({ at, value }) => (b: Uint8Array) => {
          const c = b.slice();
          c.set(be16(value), Math.min(at, c.length - 2));
          return c;
        }),
    );
    let kept = 0;
    fc.assert(
      fc.property(fc.array(damage, { minLength: 1, maxLength: 3 }), (list) => {
        if (holds(list.reduce((b, f) => f(b), seed as Uint8Array))) kept++;
      }),
      { numRuns: RUNS * 5 },
    );
    // About two in three of these are kept (1,332 to 1,400 of 2,000): the damage is beside the picture.
    expect(kept).toBeGreaterThanOrEqual(RUNS);
    expect(RUNS * 5 - kept).toBeGreaterThanOrEqual(RUNS / 4);
  });

  it('arbitrary bytes are refused, never thrown on', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ maxLength: 2048 }),
        fc.constantFrom(
          new Uint8Array(0),
          Uint8Array.of(0xff, 0xd8, 0xff),
          concat([Uint8Array.of(0x89), latin1('PNG\r\n\x1a\n'), be32(13), latin1('IHDR')]),
          latin1('RIFF\0\0\0\0WEBP'),
          concat([be32(24), latin1('ftypheic'), be32(0), latin1('mif1heic')]),
        ),
        (tail, head) => {
          expect(holds(concat([head, tail]))).toBe(false);
        },
      ),
      { numRuns: 1000 },
    );
  });
});
