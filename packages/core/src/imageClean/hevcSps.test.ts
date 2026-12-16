/**
 * **The SPS reader** (`hevcSps.ts`): each branch of the syntax on a hand-built unit, every refusal,
 * and properties over random bytes and random units — it never reads past its unit or past 151
 * bytes of payload, it ends, and it throws nothing but the module's `Malformed`.
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CroppedContent, Malformed, meter } from './bytes';
import { checkParameterSet } from './heif';
import { checkPicture, MAX_CROP_HIDDEN, spsColor, spsPicture } from './hevcSps';
import { nal, type SpsSpec, spsUnit } from './testing/containerMakers';

const whyNot = (f: () => unknown): string | null => {
  try {
    f();
    return null;
  } catch (err) {
    return err instanceof Malformed || err instanceof CroppedContent ? err.where : String(err);
  }
};

/** The most payload bytes the reader loads (the module's head: 1,202 bits). */
const MOST_READ = 151;

/** The picture a spec describes, worked out as H.265 7.4.3.2.1 says. */
function expected(o: SpsSpec) {
  const chroma = o.chroma ?? 1;
  const type = o.separate && chroma === 3 ? 0 : chroma;
  const subX = type === 1 || type === 2 ? 2 : 1;
  const subY = type === 1 ? 2 : 1;
  const [l, r, t, b] = o.window ?? [0, 0, 0, 0];
  const hiddenX = subX * (l + r);
  const hiddenY = subY * (t + b);
  const separate = o.separate === true && chroma === 3;
  return {
    width: o.width - hiddenX,
    height: o.height - hiddenY,
    hiddenX,
    hiddenY,
    chroma,
    separate,
  };
}

describe('spsPicture: each branch', () => {
  it('reads a picture’s size with no window', () => {
    expect(spsPicture(spsUnit({ width: 4032, height: 3024 }))).toEqual({
      width: 4032,
      height: 3024,
      hiddenX: 0,
      hiddenY: 0,
      chroma: 1,
      separate: false,
    });
  });

  it('reads the window in chroma samples: 2 x 2 in 4:2:0, 2 x 1 in 4:2:2, 1 x 1 otherwise', () => {
    const window: [number, number, number, number] = [1, 3, 2, 4];
    for (const o of [
      { chroma: 1 },
      { chroma: 2 },
      { chroma: 0 },
      { chroma: 3 },
      { chroma: 3, separate: true },
    ] as const) {
      const spec = { width: 640, height: 480, window, ...o };
      expect({ o, got: spsPicture(spsUnit(spec)) }).toEqual({ o, got: expected(spec) });
    }
    expect(expected({ width: 640, height: 480, window, chroma: 1 })).toMatchObject({
      hiddenX: 8,
      hiddenY: 12,
    });
    expect(expected({ width: 640, height: 480, window, chroma: 2 })).toMatchObject({
      hiddenX: 8,
      hiddenY: 6,
    });
  });

  it('skips every sub-layer’s profile and level, present or not', () => {
    for (let subLayers = 0; subLayers <= 6; subLayers++) {
      for (const subLayerInfo of [false, true]) {
        const spec = { width: 320, height: 240, window: [0, 2, 0, 1], subLayers, subLayerInfo };
        expect(spsPicture(spsUnit(spec as SpsSpec))).toEqual({
          width: 316,
          height: 238,
          hiddenX: 4,
          hiddenY: 2,
          chroma: 1,
          separate: false,
        });
      }
    }
  });

  it('skips emulation-prevention bytes as it reads, without a copy', () => {
    // Exp-Golomb codes this long are mostly zero bits: the maker escapes their 00 00 pairs.
    const spec: SpsSpec = { width: 2 ** 20 - 1, height: 2 ** 21 - 1, window: [0, 0, 0, 2 ** 18] };
    const unit = spsUnit(spec);
    let escapes = 0;
    for (let k = 2; k + 2 < unit.length; k++) {
      if (unit[k] === 0 && unit[k + 1] === 0 && unit[k + 2] === 3) escapes++;
    }
    expect(escapes).toBeGreaterThan(2);
    expect(spsPicture(unit)).toEqual(expected(spec));
  });

  it('stops after the window: whatever follows is never read', () => {
    const short = spsUnit({ width: 64, height: 64 });
    const long = spsUnit({ width: 64, height: 64, length: 4096 });
    expect(spsPicture(long)).toEqual(spsPicture(short));
    const before = meter.spsBytes;
    spsPicture(long);
    expect(meter.spsBytes - before).toBeLessThanOrEqual(short.length - 2);
  });

  it('refuses what it can’t read, never guessing', () => {
    const at = (o: Partial<SpsSpec>) =>
      whyNot(() => spsPicture(spsUnit({ width: 64, height: 64, ...o })));
    expect(at({ id: 15 })).toBeNull();
    expect(at({ id: 16 })).toBe('an SPS field out of its range');
    expect(at({ chroma: 4 })).toBe('an SPS field out of its range');
    expect(at({ subLayers: 7 })).toBe('an SPS field out of its range');
    expect(at({ width: 0 })).toBe('an SPS of no picture');
    expect(at({ height: 0 })).toBe('an SPS of no picture');
    // 4:2:0: 32 chroma samples are the whole 64-pixel width.
    expect(at({ window: [16, 15, 0, 0] })).toBeNull();
    expect(at({ window: [16, 16, 0, 0] })).toBe('an SPS window of no picture');
    expect(at({ window: [0, 0, 0, 32] })).toBe('an SPS window of no picture');
    expect(whyNot(() => spsPicture(nal(32, Uint8Array.of(1, 2, 3))))).toBe('not an SPS');
    expect(whyNot(() => spsPicture(Uint8Array.of(0x42, 0x01)))).toBe('not an SPS');
    // Cut anywhere before the window ends.
    const unit = spsUnit({ width: 4032, height: 3024, window: [0, 0, 0, 4] });
    for (let cut = 3; cut < unit.length - 1; cut++) {
      expect({ cut, why: whyNot(() => spsPicture(unit.subarray(0, cut))) }).toEqual({
        cut,
        why: 'an SPS cut short',
      });
    }
    // An escape byte as the unit's last.
    expect(whyNot(() => spsPicture(Uint8Array.of(0x42, 0x01, 0, 0, 3)))).toBe('an SPS cut short');
    // A number of 32 leading zeros: past 32 bits. With 31, the largest a field holds.
    const zeros = (n: number) => {
      const bits = `${'0'.repeat(4 + 3)}1${'0'.repeat(96)}1${'0'.repeat(n)}1${'0'.repeat(40)}`;
      const bytes = (bits.match(/.{1,8}/g) as string[]).map((x) =>
        Number.parseInt(x.padEnd(8, '0'), 2),
      );
      // Escaped as an encoder would.
      const out: number[] = [];
      let z = 0;
      for (const v of bytes) {
        if (z >= 2 && v <= 3) {
          out.push(3);
          z = 0;
        }
        out.push(v);
        z = v === 0 ? z + 1 : 0;
      }
      return nal(33, Uint8Array.from(out));
    };
    expect(whyNot(() => spsPicture(zeros(32)))).toBe('an SPS number past 32 bits');
    expect(whyNot(() => spsPicture(zeros(31)))).toBe('an SPS field out of its range');
  });
});

describe('checkPicture', () => {
  const p = (hiddenX: number, hiddenY: number) => ({
    width: 64,
    height: 48,
    hiddenX,
    hiddenY,
    chroma: 1,
    separate: false,
  });
  it('keeps a picture its ispe matches, its window under the cap on each axis', () => {
    expect(
      whyNot(() => checkPicture(p(MAX_CROP_HIDDEN - 1, MAX_CROP_HIDDEN - 1), 64, 48)),
    ).toBeNull();
  });
  it('refuses a window at the cap, and an ispe of any other size', () => {
    expect(whyNot(() => checkPicture(p(MAX_CROP_HIDDEN, 0), 64, 48))).toBe(
      'a conformance window that hides picture',
    );
    expect(whyNot(() => checkPicture(p(0, MAX_CROP_HIDDEN), 64, 48))).toBe(
      'a conformance window that hides picture',
    );
    for (const [w, h] of [
      [63, 48],
      [64, 47],
      [65, 48],
      [64, 49],
    ] as const) {
      expect(whyNot(() => checkPicture(p(0, 0), w, h))).toBe('a size other than its picture');
    }
  });
});

describe('spsPicture: properties', () => {
  it('on any bytes, ends with a picture or a Malformed, never reading past its unit or 151 bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 400 }), fc.boolean(), (body, plain) => {
        // Half the runs a plausible start: a sub-layer count in range.
        const b = plain ? body : Uint8Array.from(body, (v, k) => (k === 0 ? v & 0xf1 : v));
        const unit = nal(33, b);
        const before = meter.spsBytes;
        try {
          const got = spsPicture(unit);
          expect(got.width).toBeGreaterThan(0);
          expect(got.height).toBeGreaterThan(0);
          expect(got.hiddenX).toBeGreaterThanOrEqual(0);
          expect(got.hiddenY).toBeGreaterThanOrEqual(0);
        } catch (err) {
          expect(err).toBeInstanceOf(Malformed);
        }
        const read = meter.spsBytes - before;
        expect(read).toBeLessThanOrEqual(Math.min(b.length, MOST_READ));
      }),
      { numRuns: 5000 },
    );
  });

  it('reads back exactly what any unit the syntax allows says', () => {
    const window = fc.tuple(
      fc.integer({ min: 0, max: 40 }),
      fc.integer({ min: 0, max: 40 }),
      fc.integer({ min: 0, max: 40 }),
      fc.integer({ min: 0, max: 40 }),
    );
    fc.assert(
      fc.property(
        fc.record({
          width: fc.integer({ min: 161, max: 2 ** 31 }),
          height: fc.integer({ min: 161, max: 2 ** 31 }),
          window: fc.option(window, { nil: undefined }),
          chroma: fc.integer({ min: 0, max: 3 }),
          separate: fc.boolean(),
          subLayers: fc.integer({ min: 0, max: 6 }),
          subLayerInfo: fc.boolean(),
          id: fc.integer({ min: 0, max: 15 }),
        }),
        fc.integer({ min: 0, max: 64 }),
        (spec, pad) => {
          const plain = spsUnit(spec);
          const unit = spsUnit({ ...spec, length: plain.length + pad });
          expect(spsPicture(unit)).toEqual(expected(spec));
        },
      ),
      { numRuns: 3000 },
    );
  });
});

describe('escapes: stripped after the header (the spec, this reader) or over the whole unit (libheif, ImageIO)', () => {
  /** A unit's payload with its escapes stripped, the zero run counted from byte `from`. */
  const strip = (u: Uint8Array, from: number): number[] => {
    const out: number[] = [];
    let zeros = 0;
    for (let i = from; i < u.length; i++) {
      const v = u[i] as number;
      if (zeros >= 2 && v === 3) {
        zeros = 0;
        continue;
      }
      zeros = v === 0 ? zeros + 1 : 0;
      if (i >= 2) out.push(v);
    }
    return out;
  };
  const passes = (u: Uint8Array) => {
    try {
      checkParameterSet(u);
      return true;
    } catch (err) {
      if (err instanceof Malformed) return false;
      throw err;
    }
  };

  it('agree on every unit the checks let through', () => {
    // Zeros and threes, the bytes escaping turns on, most of the time.
    const byte = fc.oneof(fc.constant(0), fc.constant(3), fc.integer({ min: 0, max: 255 }));
    let through = 0;
    fc.assert(
      fc.property(
        fc.constantFrom(0x40, 0x42, 0x44),
        // Header byte 1 as real units have it (01) most of the time, and every other value.
        fc.oneof(fc.constant(1), fc.integer({ min: 0, max: 255 })),
        fc.array(byte, { minLength: 1, maxLength: 40 }),
        (h0, tid, payload) => {
          const u = Uint8Array.of(h0, tid, ...payload);
          if (!passes(u)) return;
          through++;
          expect(strip(u, 0)).toEqual(strip(u, 2));
        },
      ),
      { numRuns: 5000 },
    );
    // The property is about something: thousands of units pass.
    expect(through).toBeGreaterThan(500);
  });

  it('disagree where a temporal id of 0 leaves a zero at the header’s end, which the checks refuse', () => {
    // The review's shape: `42 00 | 00 03 …`, a 03 that is data to this reader and an escape to libheif.
    const u = Uint8Array.of(0x42, 0x00, 0x00, 0x03, 0x01, 0xa0);
    expect(strip(u, 0)).not.toEqual(strip(u, 2));
    expect(() => checkParameterSet(u)).toThrow('a parameter set temporal id');
  });
});

describe('spsColor: each branch', () => {
  const colorOf = (rest: SpsSpec['rest'], o: Partial<SpsSpec> = {}) =>
    spsColor(spsUnit({ width: 64, height: 48, ...o, rest }));
  const why = (rest: SpsSpec['rest'], o: Partial<SpsSpec> = {}) => whyNot(() => colorOf(rest, o));
  const pq = { color: [9, 16, 9] as [number, number, number] };

  it('reads the VUI’s color, or none', () => {
    expect(colorOf({})).toBeNull();
    expect(colorOf({ vui: {} })).toBeNull();
    expect(colorOf({ vui: { signal: false } })).toBeNull();
    expect(colorOf({ vui: pq })).toEqual({ primaries: 9, transfer: 16 });
    expect(colorOf({ vui: { color: [12, 13, 0] } })).toEqual({ primaries: 12, transfer: 13 });
    // An aspect ratio, a sample ratio, an overscan before it.
    for (const aspect of [1, 254, 255]) {
      expect(colorOf({ vui: { ...pq, aspect, overscan: true } })).toEqual({
        primaries: 9,
        transfer: 16,
      });
    }
  });

  it('reads past every field before the VUI', () => {
    const at = { primaries: 9, transfer: 16 };
    for (const [rest, o] of [
      [{ scalingLists: true }, {}],
      [{ scalingEnabled: true }, {}],
      [{ pcm: true }, {}],
      [{ shortTerm: { sets: 1, negative: 2, positive: 1 } }, {}],
      [{ shortTerm: { sets: 5, negative: 3, positive: 2 } }, {}],
      [{ shortTerm: { sets: 3, negative: 16, positive: 0, allUsed: true } }, {}],
      [{ longTerm: 3, pocLsbMinus4: 0 }, {}],
      [{ longTerm: 32, pocLsbMinus4: 12 }, {}],
      [{ ordering: false }, { subLayers: 2 }],
      [{ ordering: true }, { subLayers: 2, subLayerInfo: true }],
      [{}, { chroma: 3, separate: true, window: [1, 2, 3, 4] }],
      [
        {
          scalingLists: true,
          pcm: true,
          shortTerm: { sets: 4, negative: 2, positive: 1 },
          longTerm: 2,
        },
        { subLayers: 6 },
      ],
    ] as [SpsSpec['rest'], Partial<SpsSpec>][]) {
      expect(colorOf({ ...rest, vui: pq }, o)).toEqual(at);
    }
  });

  it('is unsure where a predicted set moves a picture it keeps to 0, which decoders count apart', () => {
    // H.265 7-61 and 7-62 leave such a picture out of the set, FFmpeg counts it in, so the two
    // read a different number of flags for the next set and every bit after: no color is proven.
    // The first set's one picture after is at +1 (`negative: 0`): moved by -1, kept, it is at 0.
    const at = { primaries: 9, transfer: 16 };
    const one = (kinds: number[], delta?: number) => ({
      sets: 2,
      negative: 0,
      positive: 1,
      kinds,
      ...(delta === undefined ? {} : { delta }),
    });
    expect(colorOf({ shortTerm: one([0]), vui: pq })).toBe('unsure');
    expect(colorOf({ shortTerm: one([1]), vui: pq })).toBe('unsure');
    // Dropped, it is in neither count; moved elsewhere, it is no zero.
    expect(colorOf({ shortTerm: one([2, 0]), vui: pq })).toEqual(at);
    expect(colorOf({ shortTerm: one([0], 1), vui: pq })).toEqual(at);
    // Unsure, though the SPS names no color: the bits that would are not read.
    expect(colorOf({ shortTerm: one([0]) })).toBe('unsure');
    // The order 7-61 gives a set's pictures decides which flag is whose. +1 and +3 moved by -5 are
    // -2 and -4, nearest first; moved by +2, the second set's flags keep -4 (to -2) or -2 (to 0).
    const ordered = (kinds: number[]) => ({
      sets: 3,
      negative: 0,
      positive: 2,
      delta: [-5, 2],
      kinds,
    });
    expect(colorOf({ shortTerm: ordered([0, 0, 2, 2]), vui: pq })).toEqual(at);
    expect(colorOf({ shortTerm: ordered([0, 0, 2, 0, 2]), vui: pq })).toBe('unsure');
    // A zero only a later set reaches: +2 moved by -1 twice.
    const two = (sets: number) => ({ sets, negative: 1, positive: 1, kinds: [0] });
    expect(colorOf({ shortTerm: two(2), vui: pq })).toEqual(at);
    expect(colorOf({ shortTerm: two(3), vui: pq })).toBe('unsure');
  });

  it('derives each predicted set as H.265 does, so a zero is found however the sets run', () => {
    type Sets = {
      sets: number;
      negative: number;
      positive: number;
      delta: number[];
      kinds: number[];
    };
    /** Whether any set H.265 derives moves a flagged picture to 0: 7-61 and 7-62, as written. */
    const reachesZero = (st: Sets) => {
      let s0: number[] = [];
      let s1: number[] = [];
      for (let k = 0; k < st.negative + st.positive; k++) {
        if (k < st.negative) s0.push((s0[k - 1] ?? 0) - (k + 1));
        else s1.push((s1[k - st.negative - 1] ?? 0) + (k + 1));
      }
      let flags = 0;
      for (let i = 1; i < st.sets; i++) {
        const d = st.delta[(i - 1) % st.delta.length] as number;
        const nNeg = s0.length;
        const nAll = s0.length + s1.length;
        const first = flags;
        const use = (j: number) => (st.kinds[(first + j) % st.kinds.length] as number) !== 2;
        flags += nAll + 1;
        const poc = (j: number) => (j < nNeg ? (s0[j] as number) : (s1[j - nNeg] as number));
        for (let j = 0; j < nAll; j++) if (use(j) && poc(j) + d === 0) return true;
        const n0: number[] = [];
        for (let j = s1.length - 1; j >= 0; j--) {
          const p = (s1[j] as number) + d;
          if (p < 0 && use(nNeg + j)) n0.push(p);
        }
        if (d < 0 && use(nAll)) n0.push(d);
        for (let j = 0; j < nNeg; j++) {
          const p = (s0[j] as number) + d;
          if (p < 0 && use(j)) n0.push(p);
        }
        const n1: number[] = [];
        for (let j = nNeg - 1; j >= 0; j--) {
          const p = (s0[j] as number) + d;
          if (p > 0 && use(j)) n1.push(p);
        }
        if (d > 0 && use(nAll)) n1.push(d);
        for (let j = 0; j < s1.length; j++) {
          const p = (s1[j] as number) + d;
          if (p > 0 && use(nNeg + j)) n1.push(p);
        }
        s0 = n0;
        s1 = n1;
      }
      return false;
    };
    let unsure = 0;
    let read = 0;
    fc.assert(
      fc.property(
        fc.record({
          sets: fc.integer({ min: 1, max: 8 }),
          negative: fc.integer({ min: 0, max: 3 }),
          positive: fc.integer({ min: 0, max: 3 }),
          delta: fc.array(fc.constantFrom(-5, -3, -2, -1, 1, 2, 3, 5), {
            minLength: 1,
            maxLength: 5,
          }),
          kinds: fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 1, maxLength: 4 }),
        }),
        (st) => {
          const answer = colorOf({ shortTerm: st, vui: pq });
          if (reachesZero(st)) {
            unsure++;
            expect(answer).toBe('unsure');
          } else {
            read++;
            expect(answer).toEqual({ primaries: 9, transfer: 16 });
          }
        },
      ),
      { numRuns: 5000 },
    );
    // Both answers are reached often.
    expect(unsure).toBeGreaterThan(300);
    expect(read).toBeGreaterThan(300);
  });

  it('refuses what it can’t read, never guessing', () => {
    expect(why({ shortTerm: { sets: 64, negative: 0, positive: 0 }, vui: pq })).toBeNull();
    expect(why({ shortTerm: { sets: 65, negative: 0, positive: 0 }, vui: pq })).toBe(
      'an SPS field out of its range',
    );
    expect(why({ shortTerm: { sets: 1, negative: 16, positive: 16 }, vui: pq })).toBeNull();
    expect(why({ shortTerm: { sets: 1, negative: 17, positive: 0 }, vui: pq })).toBe(
      'an SPS field out of its range',
    );
    expect(why({ shortTerm: { sets: 1, negative: 0, positive: 17 }, vui: pq })).toBe(
      'an SPS field out of its range',
    );
    // A predicted set of more than 32 pictures: 33 from one of 32.
    expect(
      why({ shortTerm: { sets: 2, negative: 16, positive: 15, allUsed: true }, vui: pq }),
    ).toBeNull();
    expect(
      why({ shortTerm: { sets: 2, negative: 16, positive: 16, allUsed: true }, vui: pq }),
    ).toBe('an SPS field out of its range');
    expect(why({ longTerm: 33, vui: pq })).toBe('an SPS field out of its range');
    expect(why({ pocLsbMinus4: 13, vui: pq })).toBe('an SPS field out of its range');
    expect(why({ vui: pq }, { chroma: 4 })).toBe('an SPS field out of its range');
    expect(why({ vui: pq }, { subLayers: 7 })).toBe('an SPS field out of its range');
    expect(whyNot(() => spsColor(nal(32, Uint8Array.of(1, 2, 3))))).toBe('not an SPS');
    expect(whyNot(() => spsColor(Uint8Array.of(0x42, 0x01)))).toBe('not an SPS');
    // Cut anywhere before the color's last byte. The unit's last byte is the stop bit and the
    // padding, past the VUI's color fields: cut there, they are still whole.
    const unit = spsUnit({ width: 4032, height: 3024, rest: { scalingLists: true, vui: pq } });
    for (let cut = 3; cut < unit.length - 2; cut++) {
      expect({ cut, why: whyNot(() => spsColor(unit.subarray(0, cut))) }).toEqual({
        cut,
        why: 'an SPS cut short',
      });
    }
    // The window's SPS of the makers' pinned files, which ends there.
    expect(whyNot(() => spsColor(spsUnit({ width: 64, height: 48 })))).toBe('an SPS cut short');
  });
});
