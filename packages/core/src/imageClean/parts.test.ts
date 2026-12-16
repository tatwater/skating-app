import { deflateRawSync, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { adler32, be16, be32, concat, latin1 } from './bytes';
import { ICC_COPYRIGHT, ICC_DESCRIPTION, isRebuiltIcc, MAX_ICC_OUTPUT, rebuildIcc } from './icc';
import * as surface from './index';
import {
  cleanImage,
  IMAGE_CLEAN_REFUSALS,
  IMAGE_CONTENT_TYPES,
  KEPT_IMAGE_TYPES,
  MAX_CLEAN_GROWTH,
  MAX_IMAGE_BYTES,
  sniffImage,
  verifyCleanImage,
} from './index';
import {
  decodeScan,
  type Frame,
  huffTable,
  MAX_SCAN_VISITS,
  type Scan,
  ScanState,
} from './jpegScan';
import {
  honoredOrientation,
  isOrientationTiff,
  MAX_IFD0_ENTRIES,
  orientationTiff,
  readTiffOrientation,
} from './orientation';
import { makeHeif } from './testing/containerMakers';
import { makeJpeg } from './testing/jpegMaker';
import {
  holdsToken,
  type IccSpec,
  indexOf,
  makeIcc,
  makeToken,
  plantedTiff,
  randomBytes,
} from './testing/plant';
import { inflateZlib, readStoredZlib, storedZlib } from './zlib';

const TOKEN = makeToken(5);

describe('orientation', () => {
  it('reads the eight values in either byte order, and none ImageIO honors for anything else', () => {
    for (let o = 1; o <= 8; o++) {
      expect(readTiffOrientation(plantedTiff(o, TOKEN))).toBe(o);
      expect(readTiffOrientation(plantedTiff(o, TOKEN, true))).toBe(o);
      expect(readTiffOrientation(orientationTiff(o))).toBe(o);
      expect(honoredOrientation(orientationTiff(o))).toBe(o);
    }
    const t = orientationTiff(6);
    const damaged = [
      latin1('XX'),
      latin1('MM'),
      concat([latin1('MM'), be16(43), t.subarray(4)]),
      concat([t.subarray(0, 4), be32(25), t.subarray(8)]), // IFD0 past the block
      concat([t.subarray(0, 12), be16(4), t.subarray(14)]), // LONG, not SHORT
      concat([t.subarray(0, 12), be16(1), t.subarray(14)]), // BYTE
      concat([t.subarray(0, 12), be16(8), t.subarray(14)]), // SSHORT
      concat([t.subarray(0, 14), be32(2), t.subarray(18)]), // two values
      concat([t.subarray(0, 18), be16(9), t.subarray(20)]), // nine
      concat([t.subarray(0, 18), be16(0), t.subarray(20)]), // zero
      t.subarray(0, 19), // truncated inside the value
      concat([t.subarray(0, 10), be16(0x0100), t.subarray(12)]), // no orientation tag
    ];
    for (const d of damaged) {
      expect(honoredOrientation(d)).toBeNull();
      expect(readTiffOrientation(d)).toBe(1);
    }
    // A table cut short after the entry is read as far as it goes.
    expect(honoredOrientation(concat([t.subarray(0, 8), be16(3), t.subarray(10, 22)]))).toBe(6);
    expect(honoredOrientation(t.subarray(0, 20))).toBe(6);
  });

  /** A big-endian TIFF whose IFD0 holds these entries: tag, type, count, a 16-bit value. */
  const ifd0 = (entries: readonly (readonly [number, number, number, number])[]) =>
    concat([
      latin1('MM'),
      be16(42),
      be32(8),
      be16(entries.length),
      ...entries.map(([tag, type, count, v]) =>
        concat([be16(tag), be16(type), be32(count), be16(v), be16(0)]),
      ),
      be32(0),
    ]);
  const other = (k: number) => [0x8000 + k, 3, 1, 1] as const;

  it('refuses a second Orientation entry in IFD0, whatever either holds, and an IFD0 past 254 entries', () => {
    for (const [a, b] of [
      [6, 3],
      [1, 6],
      [6, 6],
    ]) {
      const twice = ifd0([[0x112, 3, 1, a as number], other(1), [0x112, 3, 1, b as number]]);
      expect(() => honoredOrientation(twice)).toThrow('a second orientation');
    }
    // ImageIO turned by a SHORT after a LONG, and by a SHORT before one: refused either way.
    expect(() =>
      honoredOrientation(
        ifd0([
          [0x112, 4, 1, 3],
          [0x112, 3, 1, 6],
        ]),
      ),
    ).toThrow('a second orientation');
    expect(() =>
      honoredOrientation(
        ifd0([
          [0x112, 3, 1, 6],
          [0x112, 4, 1, 3],
        ]),
      ),
    ).toThrow('a second orientation');
    const filler = (n: number) => Array.from({ length: n }, (_, k) => other(k + 1));
    expect(honoredOrientation(ifd0([[0x112, 3, 1, 6], ...filler(MAX_IFD0_ENTRIES - 1)]))).toBe(6);
    expect(honoredOrientation(ifd0(filler(MAX_IFD0_ENTRIES)))).toBeNull();
    // At exactly 254 entries and 255, the counts ImageIO was probed at (at 255 it ignored the block).
    expect(honoredOrientation(ifd0([[0x112, 3, 1, 6], ...filler(253)]))).toBe(6);
    expect(() => honoredOrientation(ifd0([[0x112, 3, 1, 6], ...filler(254)]))).toThrow(
      'an EXIF directory past 254 entries',
    );
    for (const n of [MAX_IFD0_ENTRIES + 1, 300, 0xffff]) {
      const many = concat([
        orientationTiff(6).subarray(0, 8),
        be16(n),
        orientationTiff(6).subarray(10),
      ]);
      expect(() => honoredOrientation(many)).toThrow('an EXIF directory past 254 entries');
      expect(() => readTiffOrientation(many)).toThrow('an EXIF directory past 254 entries');
    }
  });

  it('accepts exactly the block it writes, for a turned image', () => {
    for (let o = 2; o <= 8; o++) expect(isOrientationTiff(orientationTiff(o))).toBe(true);
    expect(isOrientationTiff(orientationTiff(1))).toBe(false);
    expect(isOrientationTiff(orientationTiff(9))).toBe(false);
    expect(isOrientationTiff(concat([orientationTiff(6), Uint8Array.of(0)]))).toBe(false);
    const c = orientationTiff(6);
    c[25] = 1;
    expect(isOrientationTiff(c)).toBe(false);
  });
});

describe('color profiles', () => {
  const variants: Record<string, IccSpec> = {
    'v2 RGB, shared gamma': { token: TOKEN },
    'v4 RGB, parametric, adapted': { token: TOKEN, v4: true, curve: { para: 4 }, chad: true },
    'v2 RGB, distinct sampled curves': {
      token: TOKEN,
      curve: { points: 1024 },
      distinctCurves: true,
    },
    'v2 RGB, identity curves': { token: TOKEN, curve: { points: 0 } },
    'v4 gray': { token: TOKEN, gray: true, v4: true, curve: { para: 0 } },
    'v2 gray': { token: TOKEN, gray: true },
  };
  for (const [name, spec] of Object.entries(variants)) {
    it(`${name}: rebuilt from its color numbers, its words fixed, and a fixpoint`, () => {
      const p = makeIcc(spec);
      expect(holdsToken(p, TOKEN)).toBe(true);
      const r = rebuildIcc(p);
      expect(r).not.toBeNull();
      if (r === null) return;
      expect(holdsToken(r, TOKEN)).toBe(false);
      expect(isRebuiltIcc(r)).toBe(true);
      expect(isRebuiltIcc(p)).toBe(false);
      const words = spec.v4
        ? concat([...ICC_DESCRIPTION].map((c) => be16(c.charCodeAt(0))))
        : latin1(ICC_DESCRIPTION);
      expect(indexOf(r, words)).toBeGreaterThan(0);
      expect(
        indexOf(
          r,
          spec.v4
            ? concat([...ICC_COPYRIGHT].map((c) => be16(c.charCodeAt(0))))
            : latin1(ICC_COPYRIGHT),
        ),
      ).toBeGreaterThan(0);
      // The header names no maker, model, creator, date or id.
      expect(r.subarray(4, 8)).toEqual(new Uint8Array(4));
      expect(r.subarray(24, 36)).toEqual(new Uint8Array(12));
      expect(r.subarray(40, 64)).toEqual(new Uint8Array(24));
      expect(r.subarray(80, 128)).toEqual(new Uint8Array(48));
    });
  }

  it('refuses every other kind of profile, and damage', () => {
    const good = makeIcc({ token: TOKEN });
    const set = (at: number, s: string) => {
      const c = good.slice();
      c.set(latin1(s), at);
      return c;
    };
    const refused = [
      set(16, 'CMYK'),
      set(20, 'Lab '),
      set(36, 'xxxx'),
      (() => {
        const c = good.slice();
        c[8] = 3;
        return c;
      })(),
      good.subarray(0, 100),
      concat([be32(good.length + 1), good.subarray(4)]),
      new Uint8Array(MAX_ICC_OUTPUT * 40),
      (() => {
        const c = good.slice();
        c.set(be32(201), 128);
        return c;
      })(),
      (() => {
        const c = good.slice();
        c.set(be32(good.length), 128 + 4 + 4);
        return c;
      })(),
      makeIcc({ token: TOKEN, curve: { para: 7 } }),
      makeIcc({ token: TOKEN, deviceClass: 'prtr' }),
      makeIcc({ token: TOKEN, pcs: 'Lab ' }),
      makeIcc({ token: TOKEN, gray: true, deviceClass: 'spac' }),
      makeIcc({ token: TOKEN, gray: true, pcs: 'zzzz' }),
    ];
    // Missing a tag the kind needs: rename it.
    for (const sig of ['rXYZ', 'rTRC']) {
      const at = indexOf(good, latin1(sig), 128);
      refused.push(set(at, 'zzzz'));
    }
    // A tone curve of a type the rebuild doesn't know (neither `curv` nor `para`).
    refused.push(set(indexOf(good, latin1('curv'), 128), 'abcd'));
    for (const p of refused) expect(rebuildIcc(p)).toBeNull();
    // ImageIO draws a profile with no white point or one it can't read, and a curve past 4,096
    // points: refused, not dropped.
    const wtpt = indexOf(good, latin1('wtpt'), 128);
    const wtptAt =
      (good[wtpt + 4] as number) * 2 ** 24 +
      ((good[wtpt + 5] as number) << 16) +
      ((good[wtpt + 6] as number) << 8) +
      (good[wtpt + 7] as number);
    for (const p of [set(wtpt, 'zzzz'), set(wtptAt, 'sf32')]) {
      expect(() => rebuildIcc(p)).toThrow('a profile without a white point');
    }
    expect(() => rebuildIcc(makeIcc({ token: TOKEN, curve: { points: 4097 } }))).toThrow(
      'a curve past 4,096 points',
    );
    // A curve whose points would run past its tag is unreadable, as ImageIO finds it: dropped.
    const short = makeIcc({ token: TOKEN, curve: { points: 4097 } });
    for (
      let at = indexOf(short, latin1('curv'), 128);
      at !== -1;
      at = indexOf(short, latin1('curv'), at + 4)
    ) {
      short.set(be32(5000), at + 8);
    }
    expect(rebuildIcc(short)).toBeNull();
  });

  it('reads the profile to its end whatever its size field says, as ImageIO does', () => {
    const good = makeIcc({ token: TOKEN });
    const plain = rebuildIcc(good);
    for (const field of [0, 10, 132, good.length - 4]) {
      expect(rebuildIcc(concat([be32(field), good.subarray(4)]))).toEqual(plain);
    }
    // One larger than the profile: ImageIO ignores it.
    expect(rebuildIcc(concat([be32(good.length + 1), good.subarray(4)]))).toBeNull();
  });

  it('rebuilds a gray printer profile and a gray one on Lab, keeping the connection space', () => {
    for (const pcs of ['XYZ ', 'Lab ']) {
      for (const deviceClass of ['mntr', 'scnr', 'prtr']) {
        const r = rebuildIcc(makeIcc({ token: TOKEN, gray: true, deviceClass, pcs }));
        expect(r).not.toBeNull();
        const out = r as Uint8Array;
        expect(out.subarray(12, 24)).toEqual(latin1(`mntrGRAY${pcs}`));
        expect(isRebuiltIcc(out)).toBe(true);
      }
    }
  });

  it('keeps the header flags: ImageIO draws by one of the vendor bits', () => {
    const c = makeIcc({ token: TOKEN });
    c.set(be32(0x00040003), 44);
    const r = rebuildIcc(c) as Uint8Array;
    expect(r.subarray(44, 48)).toEqual(be32(0x00040003));
    expect(isRebuiltIcc(r)).toBe(true);
  });

  it('the largest profile the rebuild can write fits its bound', () => {
    const worst = rebuildIcc(
      makeIcc({ token: TOKEN, curve: { points: 4096 }, distinctCurves: true, chad: true }),
    );
    expect(worst).not.toBeNull();
    expect((worst as Uint8Array).length).toBeLessThanOrEqual(MAX_ICC_OUTPUT);
  });

  it('ignores a duplicate tag entry and an unknown rendering intent', () => {
    const p = makeIcc({ token: TOKEN });
    const c = p.slice();
    c.set(be32(9), 64);
    const r = rebuildIcc(c);
    expect(r?.subarray(64, 68)).toEqual(be32(0));
  });
});

describe('zlib', () => {
  const data = concat([latin1(TOKEN.repeat(50)), randomBytes(3000, 9), new Uint8Array(4000)]);
  it('inflates stored, fixed and dynamic blocks, and refuses more than the cap', () => {
    for (const level of [0, 1, 6, 9]) {
      const z = new Uint8Array(deflateSync(data, { level }));
      expect(inflateZlib(z, data.length)).toEqual(data);
      expect(() => inflateZlib(z, data.length - 1)).toThrow();
    }
    const fixed = new Uint8Array(deflateSync(latin1('abcabcabcabc'), { strategy: 4 }));
    expect(inflateZlib(fixed, 100)).toEqual(latin1('abcabcabcabc'));
  });

  it('refuses a bad header, a preset dictionary, a bad check, a block type 3, a truncated stream', () => {
    const z = new Uint8Array(deflateSync(data));
    const bad = [
      Uint8Array.of(0x79, 0x9c, ...z.subarray(2)),
      Uint8Array.of(0x78, 0x9d, ...z.subarray(2)),
      Uint8Array.of(0x78, 0xbb, 0, 0, 0, 0, ...z.subarray(2)),
      concat([z.subarray(0, z.length - 1), Uint8Array.of(((z[z.length - 1] as number) + 1) & 255)]),
      z.subarray(0, z.length - 10),
      Uint8Array.of(0x78, 0x9c, 0x07),
      concat([
        Uint8Array.of(0x78, 0x01),
        new Uint8Array(deflateRawSync(data)).subarray(0, 0),
        Uint8Array.of(0x01, 5, 0, 5, 0),
      ]),
      Uint8Array.of(0x78, 0x01, 0x01, 5, 0, 0xfa, 0xff),
    ];
    for (const b of bad) expect(() => inflateZlib(b, 1 << 20)).toThrow();
  });

  it('writes stored blocks, and reads back exactly that form', () => {
    for (const n of [0, 1, 65535, 65536, 70000]) {
      const d = randomBytes(n, n);
      const z = storedZlib(d);
      expect(readStoredZlib(z)).toEqual(d);
      expect(inflateZlib(z, n)).toEqual(d);
    }
    const z = storedZlib(latin1('profile'));
    expect(readStoredZlib(concat([z, Uint8Array.of(0)]))).toBeNull();
    expect(readStoredZlib(z.subarray(0, z.length - 1))).toBeNull();
    expect(readStoredZlib(new Uint8Array(deflateSync(latin1('profile'))))).toBeNull();
    const badCheck = z.slice();
    badCheck[badCheck.length - 1] = (badCheck[badCheck.length - 1] as number) ^ 1;
    expect(readStoredZlib(badCheck)).toBeNull();
    const badLen = z.slice();
    badLen[5] = (badLen[5] as number) ^ 1;
    expect(readStoredZlib(badLen)).toBeNull();
    expect(readStoredZlib(Uint8Array.of(0x78, 0x9c))).toBeNull();
    expect(adler32(new Uint8Array(0))).toBe(1);
  });
});

describe('the scan decoder', () => {
  const frame: Frame = {
    progressive: false,
    width: 8,
    height: 8,
    components: [{ id: 1, h: 1, v: 1 }],
    hmax: 1,
    vmax: 1,
    mcusX: 1,
    mcusY: 1,
  };
  it('refuses Huffman tables that overfill the code space, name too few symbols, or use the all-ones code', () => {
    const counts = (pairs: [number, number][]) => {
      const c = new Uint8Array(16);
      for (const [len, n] of pairs) c[len - 1] = n;
      return c;
    };
    expect(() => huffTable(counts([[1, 3]]), new Uint8Array(3))).toThrow();
    expect(() => huffTable(counts([[2, 4]]), new Uint8Array(4))).toThrow();
    expect(() => huffTable(counts([[2, 2]]), new Uint8Array(1))).toThrow();
    expect(() => huffTable(counts([[2, 3]]), new Uint8Array(3))).not.toThrow();
  });

  it('stops at the budget of block visits', () => {
    const t = huffTable(
      Uint8Array.of(0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
      Uint8Array.of(0),
    );
    const scan: Scan = { comps: [0], dc: [t], ac: [t], ss: 0, se: 63, ah: 0, al: 0 };
    const state = new ScanState(frame);
    // One byte of data, then the marker that ends the scan.
    const b = Uint8Array.of(0x00, 0xff, 0xd9);
    expect(decodeScan(b, 0, frame, scan, 0, state)).toBe(1);
    state.visits = MAX_SCAN_VISITS;
    expect(() => decodeScan(b, 0, frame, scan, 0, state)).toThrow('scans visit too many blocks');
  });

  // One-symbol tables: the code `0` names `symbol`, so a run of zero bytes decodes to it over and over.
  const one = (symbol: number) =>
    huffTable(Uint8Array.of(1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0), Uint8Array.of(symbol));
  const zeros = concat([new Uint8Array(64), Uint8Array.of(0xff, 0xd9)]);
  const run = (f: Frame, scan: Scan, state = new ScanState(f)) => {
    try {
      decodeScan(zeros, 0, f, scan, 0, state);
      return null;
    } catch (err) {
      return (err as Error).message;
    }
  };
  const progressive: Frame = { ...frame, progressive: true };
  const CODED: [string, Frame, Scan, string][] = [
    [
      'a baseline DC category past 11',
      frame,
      { comps: [0], dc: [one(12)], ac: [one(0)], ss: 0, se: 63, ah: 0, al: 0 },
      'dc magnitude',
    ],
    [
      'a baseline end-of-band run',
      frame,
      { comps: [0], dc: [one(0)], ac: [one(0x10)], ss: 0, se: 63, ah: 0, al: 0 },
      'baseline run code',
    ],
    [
      'baseline zero runs past the block',
      frame,
      { comps: [0], dc: [one(0)], ac: [one(0xf0)], ss: 0, se: 63, ah: 0, al: 0 },
      'zero run past the block',
    ],
    [
      'a baseline coefficient past the block',
      frame,
      { comps: [0], dc: [one(0)], ac: [one(0xf1)], ss: 0, se: 63, ah: 0, al: 0 },
      'coefficient past the block',
    ],
    [
      'a progressive DC category past 11',
      progressive,
      { comps: [0], dc: [one(12)], ac: [null], ss: 0, se: 0, ah: 0, al: 0 },
      'dc magnitude',
    ],
    [
      'progressive zero runs past the band',
      progressive,
      { comps: [0], dc: [null], ac: [one(0xf0)], ss: 1, se: 63, ah: 0, al: 0 },
      'zero run past the band',
    ],
    [
      'a progressive coefficient past the band',
      progressive,
      { comps: [0], dc: [null], ac: [one(0xf1)], ss: 1, se: 63, ah: 0, al: 0 },
      'coefficient past the band',
    ],
    [
      'a refinement of magnitude 2',
      progressive,
      { comps: [0], dc: [null], ac: [one(0x02)], ss: 1, se: 63, ah: 1, al: 0 },
      'refinement magnitude',
    ],
    [
      'a refinement past the band',
      progressive,
      { comps: [0], dc: [null], ac: [one(0x11)], ss: 63, se: 63, ah: 1, al: 0 },
      'refinement past the band',
    ],
  ];
  for (const [name, f, scan, rule] of CODED) {
    it(`refuses ${name}`, () => expect(run(f, scan)).toBe(rule));
  }

  it('refuses magnitude bits that run past the data', () => {
    // A DC category of 11 in the last byte: its bits would come from past the end.
    const t = huffTable(
      Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0),
      Uint8Array.of(11),
    );
    const scan: Scan = { comps: [0], dc: [t], ac: [null], ss: 0, se: 0, ah: 0, al: 0 };
    const b = Uint8Array.of(0x00, 0xff, 0xd9);
    expect(() => decodeScan(b, 0, progressive, scan, 0, new ScanState(progressive))).toThrow(
      'scan data runs short',
    );
  });

  it('a large progressive frame is decoded within the budget', () => {
    // 4000 x 3000, 4:2:0, the standard progression: 3.2 million visits.
    const b = makeJpeg({ width: 400, height: 300, progressive: true, density: 0.05 });
    expect(cleanImage(b).ok).toBe(true);
  });
});

describe('sniffImage and cleanImage', () => {
  it('names the four kinds from their bytes alone', () => {
    expect(sniffImage(makeJpeg({ width: 8, height: 8 }))).toBe('jpeg');
    expect(sniffImage(latin1('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffImage(latin1('%PDF-1.7 ......'))).toBeNull();
    expect(sniffImage(latin1('<!DOCTYPE html><html>'))).toBeNull();
    expect(sniffImage(latin1('GIF89a..........'))).toBeNull();
    const ftyp = (size: number, major: string, ...compat: string[]) =>
      concat([
        be32(size),
        latin1('ftyp'),
        latin1(major),
        be32(0),
        ...compat.map(latin1),
        new Uint8Array(16),
      ]);
    expect(sniffImage(ftyp(24, 'mif1', 'mif1', 'heic'))).toBe('heic');
    expect(sniffImage(ftyp(20, 'heix', 'mif1'))).toBe('heic');
    // A sequence is a HEIC to the sniffer, for the HEIC cleaner to refuse as unsupported; AVIF is none.
    expect(sniffImage(ftyp(24, 'msf1', 'heic', 'mif1'))).toBe('heic');
    expect(sniffImage(ftyp(24, 'msf1', 'mif1', 'hevc'))).toBe('heic');
    expect(sniffImage(ftyp(24, 'avif', 'mif1', 'heic'))).toBeNull();
    expect(sniffImage(ftyp(24, 'msf1', 'mif1', 'avis'))).toBeNull();
    expect(sniffImage(ftyp(24, 'mif1', 'mif1', 'avif'))).toBeNull();
    expect(sniffImage(ftyp(22, 'heic', 'mif1'))).toBeNull();
    expect(sniffImage(ftyp(8000, 'heic', 'mif1'))).toBeNull();
    expect(sniffImage(ftyp(12, 'heic'))).toBeNull();
  });

  it('refuses the too large before reading it, and what isn’t an image', () => {
    expect(cleanImage(new Uint8Array(MAX_IMAGE_BYTES + 1))).toEqual({
      ok: false,
      why: 'tooLarge',
      detail: 'image.overSizeCap',
    });
    expect(cleanImage(latin1('<svg/>'))).toEqual({
      ok: false,
      why: 'notAnImage',
      detail: 'image.notAnImage',
    });
    expect(cleanImage(new Uint8Array(0))).toMatchObject({ ok: false, why: 'notAnImage' });
    expect(IMAGE_CLEAN_REFUSALS).toEqual([
      'notAnImage',
      'unsupported',
      'malformed',
      'croppedContent',
      'tooLarge',
      'notProven',
    ]);
  });

  it('its shared tables are frozen, and nothing that spends a call’s budgets is exported bare', () => {
    for (const table of [KEPT_IMAGE_TYPES, IMAGE_CLEAN_REFUSALS, IMAGE_CONTENT_TYPES]) {
      expect(Object.isFrozen(table)).toBe(true);
    }
    expect(() => (KEPT_IMAGE_TYPES as unknown as string[]).push('svg')).toThrow();
    for (const name of [
      'inflateZlib',
      'rebuildIcc',
      'isRebuiltIcc',
      'readStoredZlib',
      'storedZlib',
    ]) {
      expect(name in surface).toBe(false);
    }
  });

  it('a verifier asked about another type says so', () => {
    expect(verifyCleanImage('png', makeJpeg({ width: 8, height: 8 }))).toBe('type');
  });

  it('a cleaned image is never much larger than what was sent', () => {
    const b = makeHeif({
      primary: 1,
      properties: [],
      items: [{ id: 1, type: 'hvc1', data: new Uint8Array(4) }],
    });
    expect(cleanImage(b).ok).toBe(false);
    expect(MAX_CLEAN_GROWTH).toBe(32 * 1024);
  });
});
