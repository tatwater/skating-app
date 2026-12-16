import { describe, expect, it } from 'vitest';
import { be16, be32, concat, latin1, meter } from './bytes';
import { cleanImage, verifyCleanImage } from './index';
import { orientationTiff, readTiffOrientation } from './orientation';
import { cleanPng, pngChunk, verifyPng } from './png';
import { pngManyIccp } from './testing/attacks';
import { deflate, makePng, PNG_SIG, pngImage, pngPicture } from './testing/containerMakers';
import {
  GPS_RATIONAL,
  holdsToken,
  indexOf,
  makeIcc,
  makeToken,
  plantedTiff,
  plantedXmp,
} from './testing/plant';
import { storedZlib } from './zlib';

const TOKEN = makeToken(2);
const SPEC = { width: 21, height: 13 };
const iccp = (profile: Uint8Array, keyword = 'Photo profile') =>
  pngChunk('iCCP', concat([latin1(keyword), Uint8Array.of(0, 0), deflate(profile)]));

const CARRIERS: Record<string, Parameters<typeof makePng>[1]> = {
  tEXt: { before: [pngChunk('tEXt', latin1(`Comment\0${TOKEN}`))] },
  zTXt: {
    before: [
      pngChunk('zTXt', concat([latin1('Description\0'), Uint8Array.of(0), deflate(latin1(TOKEN))])),
    ],
  },
  'iTXt (XMP)': {
    before: [
      pngChunk(
        'iTXt',
        concat([
          latin1('XML:com.adobe.xmp\0'),
          Uint8Array.of(0, 0, 0, 0),
          latin1(plantedXmp(TOKEN)),
        ]),
      ),
    ],
  },
  'eXIf (GPS)': { before: [pngChunk('eXIf', plantedTiff(1, TOKEN))] },
  'eXIf after the image data': { after: [pngChunk('eXIf', plantedTiff(6, TOKEN))] },
  tIME: { before: [pngChunk('tIME', Uint8Array.of(0x07, 0xea, 12, 14, 8, 30, 0))] },
  'a color profile’s words and header': { before: [iccp(makeIcc({ token: TOKEN }))] },
  'a profile under a keyword holding the token': {
    before: [iccp(makeIcc({ token: TOKEN }), TOKEN.slice(0, 40))],
  },
  'C2PA (caBX)': { before: [pngChunk('caBX', latin1(`jumb c2pa ${TOKEN}`))] },
  'a private chunk': {
    before: [pngChunk('prVt', latin1(TOKEN))],
    after: [pngChunk('vpAg', latin1(TOKEN))],
  },
  sPLT: {
    before: [
      pngChunk(
        'sPLT',
        concat([latin1(`${TOKEN.slice(0, 20)}\0`), Uint8Array.of(8), new Uint8Array(6)]),
      ),
    ],
  },
  'pCAL, sCAL, oFFs, hIST, sTER, dSIG': {
    before: ['pCAL', 'sCAL', 'oFFs', 'sTER'].map((t) => pngChunk(t, latin1(TOKEN))),
    after: ['hIST', 'dSIG'].map((t) => pngChunk(t, latin1(TOKEN))),
  },
  'bytes after IEND': { tail: concat([latin1(TOKEN), new Uint8Array(64)]) },
  'a kept chunk at the wrong size': {
    before: [pngChunk('gAMA', concat([be32(45455), latin1(TOKEN)]))],
  },
};

describe('cleanPng: every carrier is removed', () => {
  for (const [name, plant] of Object.entries(CARRIERS)) {
    it(name, () => {
      const b = makePng(SPEC, plant);
      expect(
        holdsToken(b, TOKEN) ||
          ['tIME', 'zTXt', 'a color profile’s words and header'].includes(name),
      ).toBe(true);
      // The verifier, on the file as it was sent (never the cleaner's output): refused, where the
      // same file without the carrier passes.
      expect(verifyPng(makePng(SPEC))).toBeNull();
      expect(verifyPng(b)).not.toBeNull();
      const r = cleanImage(b);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(holdsToken(r.bytes, TOKEN)).toBe(false);
      expect(indexOf(r.bytes, GPS_RATIONAL)).toBe(-1);
      expect(indexOf(r.bytes, latin1('tIME'))).toBe(-1);
      expect(pngPicture(r.bytes)).toEqual(pngPicture(b));
      expect(verifyCleanImage('png', r.bytes)).toBeNull();
    });
  }
});

describe('cleanPng: what it keeps and rebuilds', () => {
  it('a file with nothing to remove cleans to itself', () => {
    const b = makePng(SPEC);
    expect(cleanPng(b).bytes).toEqual(b);
  });

  it('keeps the color and display chunks at their sizes, in one order', () => {
    const color = [
      pngChunk('pHYs', concat([be32(2835), be32(2835), Uint8Array.of(1)])),
      pngChunk('cLLi', new Uint8Array(8)),
      pngChunk('mDCv', new Uint8Array(24)),
      pngChunk('sBIT', Uint8Array.of(8, 8, 8)),
      pngChunk('bKGD', new Uint8Array(6)),
      pngChunk('tRNS', new Uint8Array(6)),
      pngChunk('gAMA', be32(45455)),
      pngChunk('cHRM', new Uint8Array(32)),
      pngChunk('cICP', Uint8Array.of(1, 13, 0, 1)),
    ];
    const r = cleanPng(makePng(SPEC, { before: color }));
    expect(verifyPng(r.bytes)).toBeNull();
    const order = ['cICP', 'cHRM', 'gAMA', 'mDCv', 'cLLi', 'sBIT', 'tRNS', 'bKGD', 'pHYs'].map(
      (t) => indexOf(r.bytes, latin1(t)),
    );
    expect(order.every((x, i) => x > 0 && (i === 0 || x > (order[i - 1] as number)))).toBe(true);
  });

  it('drops a color chunk after the image data, where a decoder ignores it, never moving it ahead', () => {
    // Each would change the picture if it stood before IDAT: a gamma of 1.0 (no correction a
    // decoder applies by default) brightens every pixel, a tRNS makes black see-through, an sRGB
    // or a profile or a cICP changes its colors, cHRM its primaries, sBIT and bKGD how it is shown.
    const plain = makePng(SPEC);
    for (const c of [
      pngChunk('gAMA', be32(100000)),
      pngChunk('tRNS', new Uint8Array(6)),
      pngChunk('sRGB', Uint8Array.of(3)),
      iccp(makeIcc({ token: TOKEN })),
      pngChunk('cICP', Uint8Array.of(9, 16, 0, 1)),
      pngChunk('cHRM', new Uint8Array(32).fill(7)),
      pngChunk('sBIT', Uint8Array.of(5, 6, 5)),
      pngChunk('bKGD', new Uint8Array(6).fill(0xff)),
      pngChunk('pHYs', concat([be32(1), be32(2), Uint8Array.of(0)])),
    ]) {
      const b = makePng(SPEC, { after: [c] });
      expect(cleanImage(b)).toMatchObject({ ok: true, bytes: plain });
      // The verifier, given the file as it was sent, refuses a chunk there.
      expect(verifyPng(b)).toBe('a chunk after the image data');
    }
    // An eXIf after the image data is ignored like the rest: a decoder reads the one before it.
    const late = makePng(SPEC, { after: [pngChunk('eXIf', orientationTiff(6))] });
    expect(cleanImage(late)).toMatchObject({ ok: true, bytes: plain, orientation: 1 });
  });

  it('keeps a palette image’s PLTE and tRNS; drops a tRNS before its palette', () => {
    const spec = { ...SPEC, color: 3, depth: 8 };
    const plte = pngChunk('PLTE', new Uint8Array(30));
    const r = cleanPng(
      makePng(spec, {
        before: [plte, pngChunk('tRNS', new Uint8Array(4)), pngChunk('bKGD', Uint8Array.of(3))],
      }),
    );
    expect(verifyPng(r.bytes)).toBeNull();
    expect(indexOf(r.bytes, latin1('tRNS'))).toBeGreaterThan(0);
    expect(indexOf(r.bytes, latin1('bKGD'))).toBeGreaterThan(0);
    const early = cleanPng(makePng(spec, { before: [pngChunk('tRNS', new Uint8Array(4)), plte] }));
    expect(indexOf(early.bytes, latin1('tRNS'))).toBe(-1);
    expect(() => cleanPng(makePng(spec))).toThrow();
  });

  it('keeps a palette image’s bKGD only as an index into its palette, as its tRNS no longer than it', () => {
    const spec = { ...SPEC, color: 3, depth: 8 };
    const plte = pngChunk('PLTE', new Uint8Array(30));
    const kept = (before: Uint8Array[], type: string) =>
      indexOf(cleanPng(makePng(spec, { before })).bytes, latin1(type)) > 0;
    // The last of ten entries, and one past it.
    expect(kept([plte, pngChunk('bKGD', Uint8Array.of(9))], 'bKGD')).toBe(true);
    expect(kept([plte, pngChunk('bKGD', Uint8Array.of(10))], 'bKGD')).toBe(false);
    expect(kept([plte, pngChunk('bKGD', Uint8Array.of(255))], 'bKGD')).toBe(false);
    // Before the palette, where it can index nothing.
    expect(kept([pngChunk('bKGD', Uint8Array.of(0)), plte], 'bKGD')).toBe(false);
    expect(kept([plte, pngChunk('tRNS', new Uint8Array(10))], 'tRNS')).toBe(true);
    expect(kept([plte, pngChunk('tRNS', new Uint8Array(11))], 'tRNS')).toBe(false);
    // The verifier refuses one past the palette.
    const r = cleanPng(makePng(spec, { before: [plte] }));
    const at = indexOf(r.bytes, latin1('IDAT')) - 4;
    for (const [index, answer] of [
      [9, null],
      [10, 'bKGD size'],
    ] as const) {
      const b = concat([
        r.bytes.subarray(0, at),
        pngChunk('bKGD', Uint8Array.of(index)),
        r.bytes.subarray(at),
      ]);
      expect(verifyPng(b), `${index}`).toBe(answer);
    }
  });

  it('keeps the sizes each color type allows', () => {
    for (const [color, depth, trns, bkgd, sbit] of [
      [0, 16, 2, 2, 1],
      [4, 8, -1, 2, 2],
      [6, 8, -1, 6, 4],
    ] as const) {
      const before = [
        pngChunk('bKGD', new Uint8Array(bkgd)),
        pngChunk('sBIT', new Uint8Array(sbit).fill(8)),
      ];
      if (trns > 0) before.push(pngChunk('tRNS', new Uint8Array(trns)));
      const r = cleanPng(makePng({ ...SPEC, color, depth }, { before }));
      expect(verifyPng(r.bytes)).toBeNull();
      expect(indexOf(r.bytes, latin1('bKGD'))).toBeGreaterThan(0);
    }
  });

  it('keeps an sRGB intent of 0 to 3 and refuses one past them, which ImageIO draws in other colors', () => {
    for (let intent = 0; intent <= 3; intent++) {
      const r = cleanPng(makePng(SPEC, { before: [pngChunk('sRGB', Uint8Array.of(intent))] }));
      expect(indexOf(r.bytes, concat([latin1('sRGB'), Uint8Array.of(intent)]))).toBeGreaterThan(0);
    }
    for (const intent of [4, 9, 255]) {
      const sRGB = pngChunk('sRGB', Uint8Array.of(intent));
      expect(() => cleanPng(makePng(SPEC, { before: [sRGB] }))).toThrow('an sRGB intent past 3');
      // A second is refused too, though ImageIO draws by the first.
      const both = [pngChunk('sRGB', Uint8Array.of(0)), sRGB];
      expect(cleanImage(makePng(SPEC, { before: both }))).toEqual({
        ok: false,
        why: 'malformed',
        detail: 'png.srgbIntentPast3',
      });
    }
    // One of another length is dropped as before, and one after the image data is never read.
    const long = pngChunk('sRGB', Uint8Array.of(9, 9));
    expect(indexOf(cleanPng(makePng(SPEC, { before: [long] })).bytes, latin1('sRGB'))).toBe(-1);
    const after = pngChunk('sRGB', Uint8Array.of(9));
    expect(indexOf(cleanPng(makePng(SPEC, { after: [after] })).bytes, latin1('sRGB'))).toBe(-1);
  });

  it('rebuilds the profile, stored uncompressed, and refuses one beside sRGB, in either order', () => {
    const r = cleanPng(
      makePng(SPEC, {
        before: [iccp(makeIcc({ token: TOKEN, curve: { points: 1024 }, distinctCurves: true }))],
      }),
    );
    expect(indexOf(r.bytes, latin1('ICC profile\0\0'))).toBeGreaterThan(0);
    expect(indexOf(r.bytes, latin1('Color profile'))).toBeGreaterThan(0);
    expect(verifyPng(r.bytes)).toBeNull();
    // ImageIO draws by whichever comes first, where the cleaner kept sRGB: refused, both ways.
    const srgb = pngChunk('sRGB', Uint8Array.of(0));
    const profile = iccp(makeIcc({ token: TOKEN }));
    for (const before of [
      [profile, srgb],
      [srgb, profile],
    ]) {
      expect(() => cleanPng(makePng(SPEC, { before }))).toThrow('both a profile and sRGB');
    }
    expect(cleanImage(makePng(SPEC, { before: [srgb, profile] }))).toMatchObject({
      why: 'malformed',
      detail: 'png.bothAProfileAndSrgb',
    });
  });

  it('drops a profile it can’t read: a bad keyword, a method, a broken stream, a kind it doesn’t rebuild', () => {
    const icc = makeIcc({ token: TOKEN });
    for (const c of [
      pngChunk('iCCP', concat([Uint8Array.of(0), deflate(icc)])),
      pngChunk('iCCP', concat([latin1('x'.repeat(80)), Uint8Array.of(0, 0), deflate(icc)])),
      pngChunk('iCCP', concat([latin1('p'), Uint8Array.of(0, 1), deflate(icc)])),
      pngChunk('iCCP', concat([latin1('p'), Uint8Array.of(0, 0), deflate(icc).subarray(0, 30)])),
      iccp(makeIcc({ token: TOKEN, deviceClass: 'scnr', pcs: 'Lab ' })),
    ]) {
      const r = cleanImage(makePng(SPEC, { before: [c] }));
      expect(r.ok && indexOf(r.bytes, latin1('iCCP')) === -1).toBe(true);
    }
  });

  it('refuses a second profile, which ImageIO draws by in place of the first, before inflating it', () => {
    meter.inflatedBytes = 0;
    expect(() => cleanPng(pngManyIccp(50))).toThrow('a second iCCP');
    // The first profile's MiB alone: the second is refused unread.
    expect(meter.inflatedBytes).toBeLessThan(1.01 * (1 << 20));
    const first = makeIcc({ token: TOKEN });
    const second = makeIcc({ token: TOKEN, curve: { points: 1024 } });
    expect(() => cleanPng(makePng(SPEC, { before: [iccp(first), iccp(second)] }))).toThrow(
      'a second iCCP',
    );
    // One it couldn't read is still a first.
    const broken = pngChunk('iCCP', concat([Uint8Array.of(0), deflate(first)]));
    expect(() => cleanPng(makePng(SPEC, { before: [broken, iccp(second)] }))).toThrow(
      'a second iCCP',
    );
  });

  it('refuses a color chunk ImageIO reads otherwise, and keeps the first of the rest', () => {
    const gama = (g: number) => pngChunk('gAMA', be32(g));
    const chrm = (v: number) => pngChunk('cHRM', concat(Array.from({ length: 8 }, () => be32(v))));
    // Of two gamma values ImageIO draws by neither; of two chromaticities, not by the first.
    expect(() => cleanPng(makePng(SPEC, { before: [gama(100000), gama(45455)] }))).toThrow(
      'a second gAMA',
    );
    expect(() => cleanPng(makePng(SPEC, { before: [chrm(30000), chrm(31000)] }))).toThrow(
      'a second cHRM',
    );
    // After the palette, ImageIO ignores a gamma, chromaticities, sRGB or profile.
    const spec = { ...SPEC, color: 3, depth: 8 };
    const plte = pngChunk('PLTE', new Uint8Array(30));
    for (const c of [
      gama(100000),
      chrm(30000),
      pngChunk('sRGB', Uint8Array.of(0)),
      iccp(makeIcc({ token: TOKEN })),
    ]) {
      expect(() => cleanPng(makePng(spec, { before: [plte, c] }))).toThrow(
        'a color chunk after the palette',
      );
      // Before it, kept; after the image data, dropped, as a decoder ignores it there.
      expect(verifyPng(cleanPng(makePng(spec, { before: [c, plte] })).bytes)).toBeNull();
      expect(cleanPng(makePng(spec, { before: [plte], after: [c] })).bytes).toEqual(
        cleanPng(makePng(spec, { before: [plte] })).bytes,
      );
    }
    // A cICP, sBIT or tRNS after the palette is kept: ImageIO draws by a cICP there.
    const kept = cleanPng(
      makePng(spec, {
        before: [
          plte,
          pngChunk('cICP', Uint8Array.of(1, 13, 0, 1)),
          pngChunk('tRNS', Uint8Array.of(0)),
        ],
      }),
    );
    expect(indexOf(kept.bytes, latin1('cICP'))).toBeGreaterThan(0);
    // The first of two cICP, tRNS, sRGB, sBIT or bKGD is kept and the second dropped: ImageIO
    // draws by the first cICP and tRNS, and the others' seconds changed none of its pixels.
    const one = cleanPng(makePng(SPEC, { before: [pngChunk('cICP', Uint8Array.of(1, 13, 0, 1))] }));
    const two = cleanPng(
      makePng(SPEC, {
        before: [
          pngChunk('cICP', Uint8Array.of(1, 13, 0, 1)),
          pngChunk('cICP', Uint8Array.of(9, 16, 0, 1)),
        ],
      }),
    );
    expect(two.bytes).toEqual(one.bytes);
  });

  for (let o = 1; o <= 8; o++) {
    it(`carries orientation ${o} forward in a fresh eXIf, and nothing else`, () => {
      const r = cleanImage(
        makePng(SPEC, { before: [pngChunk('eXIf', plantedTiff(o, TOKEN, o % 2 === 0))] }),
      );
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const at = indexOf(r.bytes, latin1('eXIf'));
      if (o === 1) expect(at).toBe(-1);
      else {
        expect(r.bytes.subarray(at - 4, at + 34)).toEqual(pngChunk('eXIf', orientationTiff(o)));
        expect(readTiffOrientation(r.bytes.subarray(at + 4, at + 30))).toBe(o);
      }
    });
  }
});

describe('cleanPng: what it refuses', () => {
  const b = makePng(SPEC);
  it('an animation is not an image it keeps', () => {
    for (const t of ['acTL', 'fcTL', 'fdAT']) {
      expect(cleanImage(makePng(SPEC, { before: [pngChunk(t, new Uint8Array(8))] }))).toMatchObject(
        {
          ok: false,
          why: 'unsupported',
        },
      );
    }
  });

  it('damage is malformed', () => {
    const img = pngImage(SPEC);
    const badCrc = b.slice();
    badCrc[8 + 8 + 13] = (badCrc[8 + 8 + 13] as number) ^ 1;
    const cases = [
      badCrc,
      b.subarray(0, b.length - 12), // no IEND
      concat([PNG_SIG, ...img.idat, pngChunk('IEND', new Uint8Array(0))]), // IHDR not first
      concat([PNG_SIG, img.ihdr, pngChunk('IEND', new Uint8Array(0))]), // no IDAT
      concat([
        PNG_SIG,
        img.ihdr,
        img.idat[0] as Uint8Array,
        pngChunk('tEXt', latin1('a\0b')),
        img.idat[1] as Uint8Array,
        pngChunk('IEND', new Uint8Array(0)),
      ]), // IDATs apart
      concat([PNG_SIG, img.ihdr, img.ihdr, ...img.idat, pngChunk('IEND', new Uint8Array(0))]), // two IHDR
      makePng(SPEC, { before: [pngChunk('ABCD', new Uint8Array(1))] }), // unknown critical
      makePng(SPEC, { before: [pngChunk('PLTE', new Uint8Array(3))] }), // PLTE in a gray... RGB is allowed; size 3 ok
      concat([
        PNG_SIG,
        pngChunk('IHDR', new Uint8Array(13)),
        ...img.idat,
        pngChunk('IEND', new Uint8Array(0)),
      ]), // zero size
      concat([
        PNG_SIG,
        pngChunk('IHDR', concat([be32(1), be32(1), Uint8Array.of(3, 2, 0, 0, 0)])),
        ...img.idat,
        pngChunk('IEND', new Uint8Array(0)),
      ]), // bit depth
      concat([
        PNG_SIG,
        pngChunk('IHDR', concat([be32(1), be32(1), Uint8Array.of(8, 2, 1, 0, 0)])),
        ...img.idat,
        pngChunk('IEND', new Uint8Array(0)),
      ]), // method
      concat([PNG_SIG, img.ihdr, Uint8Array.of(0, 0, 0, 1, 0x31, 0x32, 0x33, 0x34, 0, 0, 0, 0, 0)]), // chunk type
      concat([PNG_SIG, img.ihdr, Uint8Array.of(0x80, 0, 0, 0)]),
      concat([PNG_SIG, img.ihdr, be32(1000), latin1('IDAT'), new Uint8Array(8)]),
    ];
    const results = cases.map((c) => cleanImage(c));
    expect(results.filter((r) => r.ok).length).toBe(1); // the RGB palette is a suggested palette
    // IHDR not first: not even sniffed as a PNG.
    expect(results[2]).toMatchObject({ ok: false, why: 'notAnImage' });
    for (const r of results) if (!r.ok && r !== results[2]) expect(r.why).toBe('malformed');
  });
});

describe('cleanPng: a gamma a dropped profile hid', () => {
  const gama = (g: number) => pngChunk('gAMA', be32(g));
  const SRGB = [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000];
  const WIDE = [31270, 32900, 70800, 29200, 17000, 79700, 13100, 4600];
  const chrm = (v: number[]) => pngChunk('cHRM', concat(v.map(be32)));
  const printer = iccp(makeIcc({ token: TOKEN, deviceClass: 'prtr' }));
  const table = iccp(makeIcc({ token: TOKEN, lookupTable: true }));
  const unnamed = iccp(makeIcc({ token: TOKEN }), '');
  const display = iccp(makeIcc({ token: TOKEN }));
  const clean = (before: Uint8Array[], after: Uint8Array[] = []) =>
    cleanImage(makePng(SPEC, { before, after }));
  const hasChunk = (r: ReturnType<typeof cleanImage>, type: string) =>
    r.ok && indexOf(r.bytes, latin1(type)) !== -1;

  it('refuses a dropped profile beside a gamma, or chromaticities, ImageIO draws', () => {
    const refused = { ok: false, why: 'unsupported', detail: 'png.gammaADroppedProfileHid' };
    expect(clean([gama(100000), printer])).toMatchObject(refused);
    expect(clean([table, gama(45449)])).toMatchObject(refused);
    expect(clean([gama(45461), unnamed])).toMatchObject(refused);
    expect(clean([chrm(WIDE), gama(45455), printer])).toMatchObject(refused);
    for (const k of [0, 7]) {
      const off = SRGB.map((v, j) => (j === k ? v + 6 : v));
      expect(clean([chrm(off), gama(45455), printer])).toMatchObject(refused);
    }
  });

  it('keeps one ImageIO draws as no gamma, or with no profile dropped', () => {
    for (const g of [45450, 45455, 45460]) {
      const r = clean([gama(g), printer]);
      expect(r.ok && !hasChunk(r, 'iCCP') && hasChunk(r, 'gAMA')).toBe(true);
    }
    expect(clean([chrm(SRGB.map((v) => v - 5)), gama(45454), table]).ok).toBe(true);
    expect(clean([chrm(SRGB.map((v) => v + 5)), gama(45456), table]).ok).toBe(true);
    // Chromaticities without a gamma ImageIO doesn't draw; a kept profile stands in both files; a
    // profile or gamma after the image data is dropped, as a decoder ignores it there.
    expect(clean([chrm(WIDE), printer]).ok).toBe(true);
    expect(hasChunk(clean([gama(100000), display]), 'iCCP')).toBe(true);
    expect(clean([gama(100000)], [printer]).ok).toBe(true);
    expect(clean([printer], [gama(100000)]).ok).toBe(true);
  });
});

describe('verifyPng: the grammar of a cleaned file, and nothing else', () => {
  const cleaned = cleanPng(
    makePng(SPEC, {
      before: [
        pngChunk('eXIf', plantedTiff(6, TOKEN)),
        iccp(makeIcc({ token: TOKEN })),
        pngChunk('gAMA', be32(45455)),
        pngChunk('pHYs', new Uint8Array(9)),
      ],
    }),
  ).bytes;
  const iend = cleaned.length - 12;
  const firstIdat = indexOf(cleaned, latin1('IDAT')) - 4;
  const insert = (i: number, x: Uint8Array) =>
    concat([cleaned.subarray(0, i), x, cleaned.subarray(i)]);
  const exifAt = indexOf(cleaned, latin1('eXIf')) - 4;
  const iccAt = indexOf(cleaned, latin1('iCCP')) - 4;
  const iccLen = ((cleaned[iccAt + 2] as number) << 8) | (cleaned[iccAt + 3] as number);
  const replace = (i: number, n: number, x: Uint8Array) =>
    concat([cleaned.subarray(0, i), x, cleaned.subarray(i + n)]);

  it('accepts what the cleaner wrote', () => expect(verifyPng(cleaned)).toBeNull());

  const REFUSED: Record<string, Uint8Array> = {
    'a text chunk': insert(firstIdat, pngChunk('tEXt', latin1('a\0b'))),
    'a chunk after the image data': insert(iend, pngChunk('gAMA', be32(1))),
    'a chunk out of order': insert(exifAt, pngChunk('pHYs', new Uint8Array(9))),
    'a chunk twice': insert(firstIdat, pngChunk('pHYs', new Uint8Array(9))),
    'an eXIf other than the orientation': replace(
      exifAt,
      38,
      pngChunk('eXIf', plantedTiff(6, TOKEN)),
    ),
    'a profile deflated': replace(
      iccAt,
      iccLen + 12,
      iccp(makeIcc({ token: TOKEN }), 'ICC profile'),
    ),
    'a profile not rebuilt, stored': replace(
      iccAt,
      iccLen + 12,
      pngChunk('iCCP', concat([latin1('ICC profile\0\0'), storedZlib(makeIcc({ token: TOKEN }))])),
    ),
    'a profile under another keyword': replace(
      iccAt,
      4 + 4 + 11,
      concat([cleaned.subarray(iccAt, iccAt + 8), latin1('ICC prof1le')]),
    ),
    'a profile and sRGB': insert(firstIdat, pngChunk('sRGB', Uint8Array.of(0))),
    'a kept chunk at the wrong size': insert(firstIdat, pngChunk('bKGD', new Uint8Array(2))),
    'a byte after IEND': concat([cleaned, Uint8Array.of(0)]),
    'an IEND with data': concat([cleaned.subarray(0, iend), pngChunk('IEND', Uint8Array.of(0))]),
    'a broken CRC': (() => {
      const c = cleaned.slice();
      c[c.length - 1] = (c[c.length - 1] as number) ^ 1;
      return c;
    })(),
    'a palette image with no palette': (() => {
      const img = pngImage({ ...SPEC, color: 3 });
      return concat([PNG_SIG, img.ihdr, ...img.idat, pngChunk('IEND', new Uint8Array(0))]);
    })(),
    'no IDAT': concat([cleaned.subarray(0, 33), pngChunk('IEND', new Uint8Array(0))]),
    'a bad signature': concat([latin1('PNG'), cleaned.subarray(3)]),
    'IHDR not first': concat([PNG_SIG, cleaned.subarray(firstIdat)]),
    'a width of zero': concat([
      PNG_SIG,
      pngChunk('IHDR', concat([be32(0), be32(1), Uint8Array.of(8, 2, 0, 0, 0)])),
      cleaned.subarray(33),
    ]),
    'a profile and sRGB, in order': insert(iccAt + iccLen + 12, pngChunk('sRGB', Uint8Array.of(0))),
    'a kept chunk at the wrong size, in order': insert(
      indexOf(cleaned, latin1('pHYs')) - 4,
      pngChunk('bKGD', new Uint8Array(2)),
    ),
    'a profile under another keyword, its CRC right': replace(
      iccAt,
      iccLen + 12,
      pngChunk(
        'iCCP',
        concat([latin1('ICC prof1le'), cleaned.subarray(iccAt + 8 + 11, iccAt + 8 + iccLen)]),
      ),
    ),
    'a profile under another method': replace(
      iccAt,
      iccLen + 12,
      pngChunk(
        'iCCP',
        concat([
          latin1('ICC profile'),
          Uint8Array.of(0, 1),
          cleaned.subarray(iccAt + 8 + 13, iccAt + 8 + iccLen),
        ]),
      ),
    ),
  };
  /** The rule each one breaks: a loosened rule changes the answer, so a test fails. */
  const RULE: Record<string, string> = {
    'IHDR not first': 'IHDR first',
    'a bad signature': 'png signature',
    'a broken CRC': 'chunk CRC',
    'a byte after IEND': 'bytes after IEND',
    'a chunk after the image data': 'a chunk after the image data',
    'a chunk out of order': 'a chunk a cleaned file never holds, or out of order',
    'a chunk twice': 'a chunk a cleaned file never holds, or out of order',
    'a kept chunk at the wrong size': 'a chunk a cleaned file never holds, or out of order',
    'a palette image with no palette': 'no palette',
    'a profile and sRGB': 'a chunk a cleaned file never holds, or out of order',
    'a profile deflated': 'iCCP profile',
    'a profile not rebuilt, stored': 'iCCP profile',
    'a profile under another keyword': 'chunk CRC',
    'a text chunk': 'a chunk a cleaned file never holds, or out of order',
    'a width of zero': 'size',
    'an IEND with data': 'IEND',
    'an eXIf other than the orientation': 'eXIf other than the orientation',
    'no IDAT': 'IEND',
    'a profile and sRGB, in order': 'both a profile and sRGB',
    'a kept chunk at the wrong size, in order': 'bKGD size',
    'a profile under another keyword, its CRC right': 'iCCP keyword',
    'a profile under another method': 'iCCP method',
  };
  for (const [name, b] of Object.entries(REFUSED)) {
    it(`refuses ${name}`, () =>
      expect(verifyPng(b)).toBe(RULE[name] ?? 'a rule named for this case'));
  }
  it('says so when the bytes are not a PNG at all', () => {
    expect(verifyPng(be16(1))).not.toBeNull();
  });
});

describe('cleanPng: a near miss of a chunk type or a metadata keyword is refused, wherever it stands', () => {
  const near = 'a near-miss chunk name';
  const DEFINED = (
    'IHDR PLTE IDAT IEND tRNS cHRM gAMA iCCP sBIT sRGB cICP mDCV mDCv cLLI cLLi tEXt zTXt iTXt ' +
    'bKGD hIST pHYs sPLT eXIf tIME acTL fcTL fdAT oFFs pCAL sCAL gIFg gIFx gIFt sTER dSIG fRAc caBX'
  ).split(' ');
  const flip = (t: string) =>
    [...t].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join('');

  for (const type of DEFINED) {
    it(`${type}: in another case, before the image data and after it`, () => {
      const misses = new Set([type.toLowerCase(), type.toUpperCase(), flip(type)]);
      for (const t of ['mDCV', 'mDCv', 'cLLI', 'cLLi']) misses.delete(t);
      misses.delete(type);
      for (const miss of misses) {
        const c = pngChunk(miss, new Uint8Array(9));
        expect(() => cleanPng(makePng(SPEC, { before: [c] }))).toThrow(near);
        expect(() => cleanPng(makePng(SPEC, { after: [c] }))).toThrow(near);
      }
    });
  }

  it('keeps the third edition’s mDCV and cLLI and the draft’s mDCv and cLLi, an Apple iDOT, a private chunk', () => {
    for (const t of ['mDCV', 'cLLI', 'iDOT', 'prVt']) {
      expect(cleanImage(makePng(SPEC, { before: [pngChunk(t, new Uint8Array(8))] }))).toMatchObject(
        {
          ok: true,
        },
      );
    }
    expect(
      cleanImage(makePng(SPEC, { before: [pngChunk('cLLi', new Uint8Array(8))] })),
    ).toMatchObject({
      ok: true,
    });
    expect(
      cleanImage(makePng(SPEC, { before: [pngChunk('iccp', new Uint8Array(8))] })),
    ).toMatchObject({
      ok: false,
      why: 'malformed',
      detail: 'png.nearMissChunkName',
    });
  });

  const text = (type: string, keyword: string, body = 'x') =>
    pngChunk(
      type,
      type === 'tEXt'
        ? latin1(`${keyword}\0${body}`)
        : type === 'zTXt'
          ? concat([latin1(`${keyword}\0`), Uint8Array.of(0), deflate(latin1(body))])
          : latin1(`${keyword}\0\0\0\0\0${body}`),
    );

  it('refuses a raw profile keyword in another case or with white space around it, of every kind ImageMagick writes', () => {
    for (const name of ['exif', 'xmp', 'APP1', 'iptc', 'icc', 'icm', '8bim']) {
      const keyword = `Raw profile type ${name}`;
      for (const miss of [
        keyword.toUpperCase(),
        keyword.toLowerCase() === keyword
          ? `Raw profile type ${name.toUpperCase()}`
          : keyword.toLowerCase(),
        ` ${keyword}`,
        `\t${keyword}`,
        `raw Profile Type ${name}`,
      ]) {
        for (const type of ['tEXt', 'zTXt']) {
          expect(() => cleanPng(makePng(SPEC, { before: [text(type, miss)] }))).toThrow(near);
          expect(() => cleanPng(makePng(SPEC, { after: [text(type, miss)] }))).toThrow(near);
        }
      }
    }
    // Under the keywords ImageIO doesn't read, exactly, in a tEXt or zTXt: dropped.
    for (const name of ['APP1', 'iptc', 'icc', 'icm', '8bim']) {
      for (const type of ['tEXt', 'zTXt']) {
        const b = makePng(SPEC, { before: [text(type, `Raw profile type ${name}`)] });
        expect(cleanImage(b)).toMatchObject({ ok: true });
      }
      expect(() =>
        cleanPng(makePng(SPEC, { before: [text('iTXt', `Raw profile type ${name}`)] })),
      ).toThrow(near);
    }
    // One ImageIO reads only begun, or in an iTXt, is the raw reader's: another form.
    for (const b of [
      makePng(SPEC, { before: [text('tEXt', 'Raw profile type exifX')] }),
      makePng(SPEC, { before: [text('iTXt', 'Raw profile type exif')] }),
    ]) {
      expect(() => cleanPng(b)).toThrow('a raw profile of another form');
    }
    // Text that merely names XMP or a profile is no near miss.
    for (const keyword of ['xmp:CreateDate', 'Raw profile', 'Comment', 'XML:com.adobe']) {
      expect(cleanImage(makePng(SPEC, { before: [text('tEXt', keyword)] }))).toMatchObject({
        ok: true,
      });
    }
  });

  it('reads the keyword up to its NUL, or the whole chunk when it has none', () => {
    expect(() =>
      cleanPng(makePng(SPEC, { before: [pngChunk('tEXt', latin1('raw profile type exif'))] })),
    ).toThrow(near);
    expect(() =>
      cleanPng(
        makePng(SPEC, { before: [pngChunk('tEXt', latin1(`Comment\0raw profile type exif`))] }),
      ),
    ).not.toThrow();
  });
});
