import { describe, expect, it } from 'vitest';
import { be16, be32, concat, latin1, u16be } from './bytes';
import { detailOf } from './details';
import { cleanImage, verifyCleanImage } from './index';
import { cleanJpeg, MAX_JPEG_PIXELS, verifyJpeg } from './jpeg';
import { maxScans } from './jpegScan';
import { orientationTiff, readTiffOrientation } from './orientation';
import {
  findMarker,
  imageSegments,
  type JpegSpec,
  makeJpeg,
  nextMarkerAfterScan,
  seg,
  withSegments,
} from './testing/jpegMaker';
import {
  GPS_RATIONAL,
  holdsToken,
  indexOf,
  makeIcc,
  makeToken,
  plantedIptc,
  plantedTiff,
  plantedXmp,
} from './testing/plant';

const TOKEN = makeToken(1);
const SPECS: Record<string, JpegSpec> = {
  baseline: { width: 61, height: 45 },
  restarts: { width: 61, height: 45, restart: 3 },
  gray: { width: 33, height: 17, components: [{ id: 1, h: 1, v: 1 }] },
  extended: { width: 30, height: 20, sof: 0xc1 },
  cmyk: {
    width: 24,
    height: 16,
    components: [1, 2, 3, 4].map((id) => ({ id, h: 1, v: 1 })),
  },
  progressive: { width: 61, height: 45, progressive: true },
  progressiveRestarts: { width: 61, height: 45, progressive: true, restart: 2 },
  progressiveGray: {
    width: 40,
    height: 23,
    progressive: true,
    components: [{ id: 1, h: 1, v: 1 }],
  },
  sparse: { width: 64, height: 64, progressive: true, density: 0.01 },
  dense: { width: 64, height: 64, progressive: true, density: 0.9 },
};

const exifApp1 = (tiff: Uint8Array) => seg(0xe1, concat([latin1('Exif\0\0'), tiff]));
const iccApp2 = (profile: Uint8Array, parts = 1, order?: number[]) => {
  const size = Math.ceil(profile.length / parts);
  const chunks: Uint8Array[] = [];
  for (let k = 0; k < parts; k++) {
    chunks.push(
      seg(
        0xe2,
        concat([
          latin1('ICC_PROFILE\0'),
          Uint8Array.of(k + 1, parts),
          profile.subarray(k * size, (k + 1) * size),
        ]),
      ),
    );
  }
  return (order ?? chunks.map((_, k) => k)).map((k) => chunks[k] as Uint8Array);
};
const jfif = (thumb = 0) =>
  seg(
    0xe0,
    concat([
      latin1('JFIF\0'),
      Uint8Array.of(1, 2, 1),
      be16(72),
      be16(72),
      Uint8Array.of(thumb, thumb),
      latin1(TOKEN.repeat(thumb * thumb).slice(0, 3 * thumb * thumb)),
    ]),
  );

/** Every carrier a phone, a camera or an editor puts in a JPEG, each with the token. */
const CARRIERS: Record<string, Parameters<typeof withSegments>[1]> = {
  'EXIF (GPS, maker note, thumbnail)': { head: [exifApp1(plantedTiff(1, TOKEN))] },
  'EXIF, Intel order': { head: [exifApp1(plantedTiff(6, TOKEN, true))] },
  XMP: {
    head: [
      seg(0xe1, concat([latin1('http://ns.adobe.com/xap/1.0/\0'), latin1(plantedXmp(TOKEN))])),
    ],
  },
  'extended XMP': {
    head: [
      seg(
        0xe1,
        concat([
          latin1('http://ns.adobe.com/xmp/extension/\0'),
          latin1('0'.repeat(32)),
          be32(plantedXmp(TOKEN).length),
          new Uint8Array(4),
          latin1(plantedXmp(TOKEN)),
        ]),
      ),
    ],
  },
  'IPTC (Photoshop)': { head: [seg(0xed, plantedIptc(TOKEN))] },
  'MPF and the preview it points at': {
    head: [seg(0xe2, concat([latin1('MPF\0'), plantedTiff(1, TOKEN)]))],
    tail: withSegments(makeJpeg({ width: 16, height: 16, seed: 9 }), {
      head: [exifApp1(plantedTiff(1, TOKEN))],
    }),
  },
  'a JFIF thumbnail': { head: [jfif(4)] },
  'a JFXX extension': {
    head: [jfif(), seg(0xe0, concat([latin1('JFXX\0'), Uint8Array.of(0x10), latin1(TOKEN)]))],
  },
  'a color profile’s words and header': { head: iccApp2(makeIcc({ token: TOKEN }), 2) },
  'a v4 profile': {
    head: iccApp2(makeIcc({ token: TOKEN, v4: true, chad: true, curve: { para: 3 } })),
  },
  'an Adobe marker’s spare bytes': {
    head: [
      seg(
        0xee,
        concat([
          latin1('Adobe'),
          be16(100),
          be16(0x4000),
          be16(0),
          Uint8Array.of(1),
          latin1(TOKEN),
        ]),
      ),
    ],
  },
  'a comment': { head: [seg(0xfe, latin1(TOKEN))], beforeScan: [seg(0xfe, latin1(TOKEN))] },
  'JUMBF / C2PA (APP11)': {
    head: [seg(0xeb, concat([latin1('JP'), new Uint8Array(6), latin1(`jumb c2pa ${TOKEN}`)]))],
  },
  'a vendor segment (APP15)': { beforeScan: [seg(0xef, latin1(TOKEN))] },
  'a segment between scans': {
    afterScan: [seg(0xe1, concat([latin1('Exif\0\0'), plantedTiff(1, TOKEN)]))],
  },
  'fill bytes before a marker': { beforeScan: [Uint8Array.of(0xff, 0xff, 0xff)] },
  'a trailer after the image': {
    tail: concat([latin1('MotionPhoto_Data'), latin1(TOKEN), new Uint8Array(100)]),
  },
};

describe('cleanJpeg: the image is kept as it was', () => {
  for (const [name, spec] of Object.entries(SPECS)) {
    it(`${name}: kept, verified, every table, frame and scan byte for byte`, () => {
      const b = makeJpeg(spec);
      const r = cleanImage(b);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.type).toBe('jpeg');
      expect([r.width, r.height]).toEqual([spec.width, spec.height]);
      expect(verifyJpeg(r.bytes)).toBeNull();
      expect(imageSegments(r.bytes)).toEqual(imageSegments(b));
      // A file with no metadata cleans to itself.
      expect(r.bytes).toEqual(b);
    });
  }
});

describe('cleanJpeg: every carrier is removed', () => {
  for (const [name, plant] of Object.entries(CARRIERS)) {
    for (const progressive of [false, true]) {
      it(`${name}${progressive ? ' (progressive)' : ''}`, () => {
        const base = makeJpeg({ width: 40, height: 24, progressive, seed: 4 });
        const b = withSegments(base, plant);
        expect(holdsToken(b, TOKEN) || indexOf(b, Uint8Array.of(0xff, 0xff)) !== -1).toBe(true);
        // The verifier, on the file as it was sent (never the cleaner's output): refused, where the
        // same file without the carrier passes.
        expect(verifyJpeg(base)).toBeNull();
        expect(verifyJpeg(b)).not.toBeNull();
        const r = cleanImage(b);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(holdsToken(r.bytes, TOKEN)).toBe(false);
        expect(indexOf(r.bytes, GPS_RATIONAL)).toBe(-1);
        expect(imageSegments(r.bytes)).toEqual(imageSegments(base));
        expect(verifyCleanImage('jpeg', r.bytes)).toBeNull();
      });
    }
  }

  it('everything at once', () => {
    const base = makeJpeg({ width: 40, height: 24, progressive: true, seed: 5 });
    // One profile among them: ImageIO would draw by the first of two, which is refused (below).
    const all = Object.entries(CARRIERS)
      .filter(([name]) => name !== 'a v4 profile')
      .map(([, plant]) => plant);
    const b = withSegments(base, {
      head: all.flatMap((p) => p.head ?? []),
      beforeScan: all.flatMap((p) => p.beforeScan ?? []),
      afterScan: all.flatMap((p) => p.afterScan ?? []),
      tail: concat(all.flatMap((p) => (p.tail ? [p.tail] : []))),
    });
    const r = cleanImage(b);
    expect(r.ok && !holdsToken(r.bytes, TOKEN)).toBe(true);
  });
});

describe('the cap on a frame’s scans', () => {
  it('refuses the first scan past 64 a component and 8, in the cleaner and the verifier', () => {
    // A gray progressive file of 73 scans, each by the rules: DC in two bits, every AC
    // coefficient a band of its own, eight of them refined. maxScans(1) is 72.
    const one = (ss: number, se: number, ah: number, al: number) => ({
      comps: [0],
      ss,
      se,
      ah,
      al,
    });
    const script = [one(0, 0, 0, 1), one(0, 0, 1, 0)];
    for (let k = 1; k <= 63; k++) script.push(one(k, k, 0, 1));
    for (let k = 1; k <= 8; k++) script.push(one(k, k, 1, 0));
    expect(script.length).toBe(maxScans(1) + 1);
    const b = makeJpeg({
      width: 16,
      height: 16,
      components: [{ id: 1, h: 1, v: 1 }],
      progressive: script,
    });
    expect(verifyJpeg(b)).toBe('too many scans');
    expect(cleanImage(b)).toMatchObject({ ok: false, why: 'malformed' });
  });
});

describe('cleanJpeg: what it rebuilds', () => {
  it('writes a fresh JFIF header with no thumbnail', () => {
    const r = cleanJpeg(withSegments(makeJpeg(SPECS.baseline as JpegSpec), { head: [jfif(4)] }));
    expect(r.bytes.subarray(2, 20)).toEqual(
      seg(
        0xe0,
        concat([latin1('JFIF\0'), Uint8Array.of(1, 2, 1), be16(72), be16(72), Uint8Array.of(0, 0)]),
      ),
    );
  });

  it('reduces an Adobe marker to its color transform', () => {
    const r = cleanJpeg(
      withSegments(makeJpeg(SPECS.cmyk as JpegSpec), {
        head: [
          seg(
            0xee,
            concat([latin1('Adobe'), be16(101), be16(1), be16(2), Uint8Array.of(2), latin1(TOKEN)]),
          ),
        ],
      }),
    );
    expect(r.bytes.subarray(2, 18)).toEqual(
      seg(0xee, concat([latin1('Adobe'), be16(100), be16(0), be16(0), Uint8Array.of(2)])),
    );
    expect(verifyJpeg(r.bytes)).toBeNull();
  });

  it('drops a short Adobe marker, as libjpeg reads past one', () => {
    const r = cleanJpeg(
      withSegments(makeJpeg(SPECS.baseline as JpegSpec), { head: [seg(0xee, latin1('Adobe'))] }),
    );
    expect(findAt(r.bytes, 0xee)).toBe(-1);
  });

  it('refuses an Adobe transform libjpeg doesn’t name, a second Adobe marker, and a JFIF header after the frame', () => {
    const adobe = (t: number) =>
      seg(0xee, concat([latin1('Adobe'), be16(100), be16(0), be16(0), Uint8Array.of(t)]));
    const with_ = (head: Uint8Array[]) =>
      withSegments(makeJpeg(SPECS.baseline as JpegSpec), { head });
    expect(() => cleanJpeg(with_([adobe(7)]))).toThrow('an Adobe transform of another value');
    // The line falls between 2, the last libjpeg names (YCCK), and 3.
    expect(() => cleanJpeg(with_([adobe(3)]))).toThrow('an Adobe transform of another value');
    for (const t of [0, 1, 2]) expect(cleanImage(with_([adobe(t)])).ok).toBe(true);
    // libjpeg decodes by the last of two: RGB, then YCbCr, reads as YCbCr; the first would be kept.
    expect(() => cleanJpeg(with_([adobe(0), adobe(1)]))).toThrow('a second Adobe marker');
    expect(() => cleanJpeg(with_([adobe(1), adobe(1)]))).toThrow('a second Adobe marker');
    // A short one beside a full one is read past, by libjpeg and here.
    expect(cleanImage(with_([seg(0xee, latin1('Adobe')), adobe(1)])).ok).toBe(true);
    const base = makeJpeg(SPECS.baseline as JpegSpec);
    const sof = findAt(base, 0xc0);
    const after = concat([
      base.subarray(0, sof + 2 + u16be(base, sof + 2)),
      jfif(0),
      base.subarray(sof + 2 + u16be(base, sof + 2)),
    ]);
    expect(() => cleanJpeg(after)).toThrow('a JFIF header after the frame');
  });

  it('rebuilds a profile split over chunks, from its color numbers', () => {
    const icc = makeIcc({ token: TOKEN, distinctCurves: true, curve: { points: 256 } });
    const r = cleanJpeg(
      withSegments(makeJpeg(SPECS.baseline as JpegSpec), { head: iccApp2(icc, 3) }),
    );
    expect(indexOf(r.bytes, latin1('Color profile'))).toBeGreaterThan(0);
    expect(holdsToken(r.bytes, TOKEN)).toBe(false);
    expect(verifyJpeg(r.bytes)).toBeNull();
    // Other segments between the chunks, an APP2 of 14 bytes among them, change nothing.
    const [a, b, c] = iccApp2(icc, 3) as [Uint8Array, Uint8Array, Uint8Array];
    const between = [
      seg(0xe2, latin1('MPF\0 fourteen!')),
      seg(0xe3, latin1(TOKEN)),
      seg(0xfe, latin1('x')),
    ];
    const r2 = cleanJpeg(
      withSegments(makeJpeg(SPECS.baseline as JpegSpec), {
        head: [a, ...between, b, c, ...between],
      }),
    );
    expect(r2.bytes).toEqual(r.bytes);
  });

  it('drops a profile whose chunks, joined in file order as ImageIO joins them, are no profile it reads', () => {
    const icc = makeIcc({ token: TOKEN });
    const junk = new Uint8Array(icc.length);
    const short = (n: number) => seg(0xe2, new Uint8Array(n).fill(0x41));
    const broken = [
      // A chunk missing, or of another count: the join is part of a profile.
      iccApp2(icc, 3).slice(0, 2),
      [iccApp2(icc, 2)[0] as Uint8Array, iccApp2(icc, 3)[1] as Uint8Array],
      // In another order than their numbers: ImageIO joins them as they lie, which is no profile.
      iccApp2(icc, 3, [2, 0, 1]),
      iccApp2(icc, 2, [1, 0]),
      // Two sequences the rebuild can't read: ImageIO draws by neither.
      [...iccApp2(junk, 2), ...iccApp2(junk, 2)],
      iccApp2(makeIcc({ token: TOKEN, deviceClass: 'prtr', pcs: 'Lab ' })),
      // An APP2 under 14 bytes before or between them: ImageIO reads no chunk past it.
      [short(13), ...iccApp2(icc)],
      [short(0), ...iccApp2(icc)],
      [short(4), short(5), ...iccApp2(icc)],
      [short(4), ...iccApp2(icc, 2), short(5)],
      [seg(0xe2, latin1('ICC_PROFILE\0\x01')), ...iccApp2(icc)],
      [iccApp2(icc, 2)[0] as Uint8Array, short(4), iccApp2(icc, 2)[1] as Uint8Array],
    ];
    for (const head of broken) {
      const r = cleanImage(withSegments(makeJpeg(SPECS.baseline as JpegSpec), { head }));
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(findAt(r.bytes, 0xe2)).toBe(-1);
        expect(holdsToken(r.bytes, TOKEN)).toBe(false);
      }
    }
  });

  it('refuses chunks that don’t add up when ImageIO, joining them in file order, draws by them', () => {
    const icc = makeIcc({ token: TOKEN });
    const [a, b] = iccApp2(icc, 2) as [Uint8Array, Uint8Array];
    /** A chunk of `data` numbered `seq` of `count`. */
    const chunk = (seq: number, count: number, data: Uint8Array) =>
      seg(0xe2, concat([latin1('ICC_PROFILE\0'), Uint8Array.of(seq, count), data]));
    const half = Math.ceil(icc.length / 2);
    const [x, y] = [icc.subarray(0, half), icc.subarray(half)];
    for (const head of [
      // counts that differ
      [chunk(1, 2, x), chunk(2, 3, y)],
      [chunk(1, 1, x), chunk(2, 2, y)],
      // a number missing, or past the count, or 0, or a zero count
      [chunk(1, 3, x), chunk(3, 3, y)],
      [chunk(2, 2, icc)],
      [chunk(1, 2, icc)],
      [chunk(2, 1, icc)],
      [chunk(0, 1, icc)],
      [chunk(1, 0, icc)],
      [chunk(0, 0, icc)],
      // numbers in another order than the data's
      [chunk(2, 2, x), chunk(1, 2, y)],
      // a number twice, the first two chunks still the profile
      [chunk(1, 2, x), chunk(1, 2, y)],
      // a whole profile, a second sequence of other counts after it
      [chunk(1, 1, icc), a, b],
      // an APP2 under 14 bytes after the profile: ImageIO has it by then
      [a, b, seg(0xe2, latin1('FPXR')), chunk(1, 1, icc)],
    ]) {
      expect(() => cleanJpeg(withSegments(makeJpeg(SPECS.baseline as JpegSpec), { head }))).toThrow(
        'color profile chunks that disagree',
      );
    }
    expect(detailOf('color profile chunks that disagree')).toBe(
      'jpeg.colorProfileChunksThatDisagree',
    );
    // Past 255 chunks no numbering can make them one profile: refused unread.
    const many = Array.from({ length: 256 }, (_, k) =>
      chunk((k % 255) + 1, 255, new Uint8Array(0)),
    );
    expect(() =>
      cleanJpeg(withSegments(makeJpeg(SPECS.baseline as JpegSpec), { head: many })),
    ).toThrow('too many color profile chunks');
    const most = many.slice(0, 255);
    expect(cleanImage(withSegments(makeJpeg(SPECS.baseline as JpegSpec), { head: most })).ok).toBe(
      true,
    );
  });

  it('refuses two sequences of a profile when either is one the rebuild reads', () => {
    // ImageIO draws by the first sequence and ignores the second (probed: a crushing profile first
    // is drawn, an unreadable one first is not, whatever follows): the cleaner would have to choose.
    const icc = makeIcc({ token: TOKEN });
    const junk = new Uint8Array(icc.length);
    for (const head of [
      [...iccApp2(icc, 1), ...iccApp2(icc, 1)],
      [...iccApp2(icc, 2), ...iccApp2(icc, 2).slice(0, 1)],
      [...iccApp2(junk, 1), ...iccApp2(icc, 1)],
      [...iccApp2(icc, 1), ...iccApp2(junk, 1)],
    ]) {
      expect(() => cleanJpeg(withSegments(makeJpeg(SPECS.baseline as JpegSpec), { head }))).toThrow(
        'a second color profile',
      );
    }
  });

  for (let o = 1; o <= 8; o++) {
    it(`carries orientation ${o} forward in a fresh block, and nothing else`, () => {
      for (const little of [false, true]) {
        const b = withSegments(makeJpeg(SPECS.baseline as JpegSpec), {
          head: [exifApp1(plantedTiff(o, TOKEN, little))],
        });
        const r = cleanImage(b);
        expect(r.ok).toBe(true);
        if (!r.ok) continue;
        const at = findAt(r.bytes, 0xe1);
        if (o === 1) expect(at).toBe(-1);
        else {
          expect(r.bytes.subarray(at, at + 36)).toEqual(exifApp1(orientationTiff(o)));
          expect(readTiffOrientation(r.bytes.subarray(at + 10, at + 36))).toBe(o);
        }
        expect(holdsToken(r.bytes, TOKEN)).toBe(false);
      }
    });
  }

  it('reads the first EXIF block for the orientation, never a later one', () => {
    const b = withSegments(makeJpeg(SPECS.baseline as JpegSpec), {
      head: [exifApp1(plantedTiff(3, TOKEN)), exifApp1(plantedTiff(6, TOKEN))],
    });
    const r = cleanJpeg(b);
    expect(r.bytes[2 + 2 + 2 + 6 + 19]).toBe(3);
  });

  it('reads no JFIF, EXIF, profile or Adobe segment after the first scan: ImageIO and libjpeg ignore one there', () => {
    const adobe = (t: number) =>
      seg(0xee, concat([latin1('Adobe'), be16(100), be16(0), be16(0), Uint8Array.of(t)]));
    const profile = iccApp2(makeIcc({ token: TOKEN }));
    const split = iccApp2(makeIcc({ token: TOKEN }), 2);
    for (const spec of [SPECS.baseline, SPECS.progressiveGray] as JpegSpec[]) {
      const base = makeJpeg(spec);
      const plain = cleanJpeg(base);
      for (const late of [
        [jfif(0)],
        [exifApp1(plantedTiff(6, TOKEN))],
        profile,
        [adobe(1)],
        [adobe(7)],
      ]) {
        const r = cleanJpeg(withSegments(base, { afterScan: late }));
        expect(r.bytes).toEqual(plain.bytes);
        expect(r.orientation).toBe(1);
        expect(r.exif).toBeNull();
      }
      // One before it is read as ever, and a second one after it is not a second one.
      const head = cleanJpeg(withSegments(base, { head: [adobe(1)] }));
      expect(
        cleanJpeg(withSegments(base, { head: [adobe(1)], afterScan: [adobe(0)] })).bytes,
      ).toEqual(head.bytes);
      const turned = cleanJpeg(
        withSegments(base, {
          head: [exifApp1(plantedTiff(3, TOKEN))],
          afterScan: [exifApp1(plantedTiff(6, TOKEN))],
        }),
      );
      expect(turned.orientation).toBe(3);
      // A profile split across the scan is only its first chunk: not one, and dropped.
      const halves = cleanJpeg(
        withSegments(base, { head: [split[0] as Uint8Array], afterScan: [split[1] as Uint8Array] }),
      );
      expect(halves.bytes).toEqual(plain.bytes);
      expect(verifyJpeg(halves.bytes)).toBeNull();
    }
  });

  it('the verifier refuses any metadata segment after a scan', () => {
    const r = cleanJpeg(makeJpeg(SPECS.progressiveGray as JpegSpec));
    for (const late of [
      jfif(0),
      exifApp1(orientationTiff(6)),
      seg(0xe2, latin1('ICC_PROFILE\0')),
    ]) {
      expect(verifyJpeg(withSegments(r.bytes, { afterScan: [late] }))).toBe(
        'metadata segment out of place',
      );
    }
  });
});

describe('cleanJpeg: what it refuses', () => {
  const base = makeJpeg(SPECS.baseline as JpegSpec);
  const sof = findMarker(base, 0xc0, 2);
  const withSof = (marker: number, precision = 8) => {
    const b = base.slice();
    b[sof + 1] = marker;
    b[sof + 4] = precision;
    return b;
  };

  it('a coding it does not keep is not an image it keeps', () => {
    for (const m of [0xc3, 0xc5, 0xc9, 0xcb, 0xf7])
      expect(cleanImage(withSof(m))).toMatchObject({ ok: false, why: 'unsupported' });
    expect(cleanImage(withSof(0xc0, 12))).toMatchObject({ ok: false, why: 'unsupported' });
  });

  it('a frame past the pixel limit is too large, not unknown', () => {
    const b = makeJpeg({ width: 16, height: 16 });
    const at = findMarker(b, 0xc0, 2);
    const side = Math.ceil(Math.sqrt(MAX_JPEG_PIXELS + 1));
    b.set(be16(side), at + 5);
    b.set(be16(side), at + 7);
    expect(cleanImage(b)).toMatchObject({ ok: false, why: 'tooLarge' });
  });

  it('damage is malformed', () => {
    const cases: Uint8Array[] = [
      base.subarray(0, base.length - 2), // no EOI
      Uint8Array.of(0xff, 0xd8, 0xff, 0xd9), // no image
      concat([base.subarray(0, 2), Uint8Array.of(0x12), base.subarray(2)]), // not at a marker
      concat([base.subarray(0, 2), Uint8Array.of(0xff, 0xd0), base.subarray(2)]), // stray RST
      concat([base.subarray(0, 2), Uint8Array.of(0xff, 0xe1, 0xff, 0xff), base.subarray(2)]), // length past the file
      concat([base.subarray(0, 2), Uint8Array.of(0xff, 0xe1, 0x00, 0x01), base.subarray(2)]), // length < 2
      concat([
        base.subarray(0, sof),
        base.subarray(sof, nextMarkerAfterScan(base, findMarker(base, 0xda, 2))),
      ]), // scan off the end
      concat([base.subarray(0, findMarker(base, 0xda, 2)), base.subarray(sof)]), // a second frame
      concat([base.subarray(0, 2), seg(0xdb, new Uint8Array(10)), base.subarray(2)]), // DQT length
      concat([base.subarray(0, 2), seg(0xc4, new Uint8Array(10)), base.subarray(2)]), // DHT length
      concat([base.subarray(0, 2), seg(0xdd, new Uint8Array(3)), base.subarray(2)]), // DRI length
      concat([base.subarray(0, 2), seg(0xda, Uint8Array.of(1, 1, 0, 0, 63, 0)), base.subarray(2)]), // scan before frame
      concat([base.subarray(0, 2), seg(0xc8, new Uint8Array(4)), base.subarray(2)]), // reserved marker
      concat([base.subarray(0, 2), Uint8Array.of(0xff), base.subarray(2, 3)]), // nothing but fill
      Uint8Array.of(0xff, 0xd8, 0xff),
      latin1('not a jpeg'),
    ];
    for (const b of cases) {
      const r = cleanImage(b);
      expect(r.ok).toBe(false);
    }
  });

  it('the spike’s leak: a deletion that runs the main scan into an embedded image’s EXIF is refused', () => {
    // The spike's 11 fuzz failures: the main image's EOI and the head of the MPF preview deleted, so
    // the scan ran on into the preview's EXIF block (no FF bytes), and the GPS rode along as "data".
    const tiff = plantedTiff(1, TOKEN, false, false);
    expect(tiff.includes(0xff)).toBe(false);
    for (const progressive of [false, true]) {
      const main = makeJpeg({ width: 40, height: 24, progressive, seed: 11 });
      const preview = withSegments(makeJpeg({ width: 16, height: 16, seed: 12 }), {
        head: [
          exifApp1(tiff),
          seg(0xe1, concat([latin1('http://ns.adobe.com/xap/1.0/\0'), latin1(plantedXmp(TOKEN))])),
        ],
      });
      const whole = concat([main, preview]);
      const tiffAt = indexOf(whole, tiff);
      const cut = concat([whole.subarray(0, main.length - 2), whole.subarray(tiffAt)]);
      expect(cleanImage(whole).ok).toBe(true);
      expect(cleanImage(cut).ok).toBe(false);
      // The cut the marker rules can't see: the scan runs on into the EXIF bytes and straight to an
      // EOI. Only decoding the scan finds the bytes after its last block.
      const unseen = concat([main.subarray(0, main.length - 2), tiff, Uint8Array.of(0xff, 0xd9)]);
      expect(cleanJpeg(unseen).bytes.length).toBeGreaterThan(main.length);
      expect(cleanImage(unseen)).toMatchObject({ ok: false, why: 'malformed' });
      // And a cut that lands anywhere in the preview's head is refused or clean.
      for (let k = main.length - 40; k < tiffAt + 40; k += 3) {
        const c = cleanImage(concat([whole.subarray(0, k), whole.subarray(k + 7)]));
        if (c.ok)
          expect(holdsToken(c.bytes, TOKEN) || indexOf(c.bytes, GPS_RATIONAL) !== -1).toBe(false);
      }
    }
  });
});

/** The first segment with marker `m`, or -1. */
function findAt(b: Uint8Array, m: number): number {
  try {
    return findMarker(b, m, 2);
  } catch {
    return -1;
  }
}

describe('verifyJpeg: the grammar of a cleaned file, and nothing else', () => {
  const adobe = seg(0xee, concat([latin1('Adobe'), be16(100), be16(0), be16(0), Uint8Array.of(1)]));
  const plantAll = {
    head: [jfif(), exifApp1(plantedTiff(6, TOKEN)), ...iccApp2(makeIcc({ token: TOKEN })), adobe],
  };
  const clean = (spec: JpegSpec) => cleanJpeg(withSegments(makeJpeg(spec), plantAll)).bytes;
  const baseline = clean({ width: 40, height: 24, restart: 2 });
  const progressive = clean({ width: 40, height: 24, progressive: true });
  const at = (b: Uint8Array, m: number) => findMarker(b, m, 2);
  const firstScan = (b: Uint8Array) => at(b, 0xda);
  const scanDataEnd = (b: Uint8Array) => nextMarkerAfterScan(b, firstScan(b));
  const insert = (b: Uint8Array, i: number, x: Uint8Array) =>
    concat([b.subarray(0, i), x, b.subarray(i)]);
  const cut = (b: Uint8Array, i: number, n: number) =>
    concat([b.subarray(0, i), b.subarray(i + n)]);
  const poke = (b: Uint8Array, i: number, v: number) => {
    const c = b.slice();
    c[i] = v;
    return c;
  };
  /** The progressive file's scans as [start, end) ranges. */
  const scans = (b: Uint8Array) => {
    const out: [number, number][] = [];
    let i = firstScan(b);
    while (b[i + 1] === 0xda || b[i + 1] === 0xc4) {
      const end =
        b[i + 1] === 0xda
          ? nextMarkerAfterScan(b, i)
          : i + 2 + ((b[i + 2] as number) << 8) + (b[i + 3] as number);
      if (b[i + 1] === 0xda) out.push([i, end]);
      i = end;
    }
    return out;
  };

  it('accepts what the cleaner wrote', () => {
    expect(verifyJpeg(baseline)).toBeNull();
    expect(verifyJpeg(progressive)).toBeNull();
    expect(
      [at(baseline, 0xe0), at(baseline, 0xe1), at(baseline, 0xe2), at(baseline, 0xee)].every(
        (x) => x > 0,
      ),
    ).toBe(true);
  });

  const sofAt = at(baseline, 0xc0);
  const dhtAt = at(baseline, 0xc4);
  const dqtAt = at(baseline, 0xdb);
  const app1 = at(baseline, 0xe1);
  const app2 = at(baseline, 0xe2);
  const sos = firstScan(baseline);
  const end = scanDataEnd(baseline);
  const rst = indexOf(baseline, Uint8Array.of(0xff, 0xd0), sos);
  const pScans = scans(progressive);
  const lastScan = pScans[pScans.length - 1] as [number, number];
  const REFUSED: Record<string, Uint8Array> = {
    'a comment': insert(baseline, 2, seg(0xfe, latin1('x'))),
    'an EXIF block other than the orientation': insert(
      cut(baseline, app1, 36),
      app1,
      exifApp1(plantedTiff(6, TOKEN)),
    ),
    'an orientation block saying upright': insert(
      cut(baseline, app1, 36),
      app1,
      exifApp1(orientationTiff(1)),
    ),
    'a JFIF thumbnail': insert(cut(baseline, 2, 18), 2, jfif(1)),
    'a JFIF version 2': poke(baseline, 2 + 4 + 5, 2),
    'a JFIF density of zero': poke(poke(baseline, 2 + 4 + 8, 0), 2 + 4 + 9, 0),
    'a profile not rebuilt': insert(
      cut(
        baseline,
        app2,
        4 + ((baseline[app2 + 2] as number) << 8) + (baseline[app2 + 3] as number) - 2,
      ),
      app2,
      iccApp2(makeIcc({ token: TOKEN }))[0] as Uint8Array,
    ),
    'a profile in two chunks': poke(baseline, app2 + 4 + 13, 2),
    'a head segment out of order': insert(
      cut(baseline, 2, 18),
      app1 - 18 + 36,
      baseline.subarray(2, 20),
    ),
    'a head segment twice': insert(baseline, app1, baseline.subarray(2, 20)),
    'a head segment after a table': insert(
      baseline,
      dqtAt + 4 + 130,
      seg(0xe0, baseline.subarray(6, 20)),
    ),
    'an Adobe transform of 3': poke(baseline, at(baseline, 0xee) + 4 + 11, 3),
    'an Adobe marker with flags': poke(baseline, at(baseline, 0xee) + 4 + 7, 0x40),
    'a fill byte before a marker': insert(baseline, sofAt, Uint8Array.of(0xff)),
    'a byte after EOI': concat([baseline, Uint8Array.of(0)]),
    'no EOI': baseline.subarray(0, baseline.length - 2),
    'bytes after the last block': insert(baseline, end, Uint8Array.of(0x12, 0x34)),
    'a scan cut short': cut(baseline, end - 6, 6),
    'an unstuffed FF in the data': poke(poke(baseline, end - 4, 0xff), end - 3, 0x12),
    'a restart marker out of sequence': poke(baseline, rst + 1, 0xd1),
    'a restart interval that disagrees': poke(baseline, at(baseline, 0xdd) + 5, 3),
    'a second frame': insert(baseline, sos, baseline.subarray(sofAt, sofAt + 2 + 17)),
    'a table after the last scan': insert(baseline, end, baseline.subarray(dqtAt, dqtAt + 4 + 130)),
    'a component scanned twice': insert(baseline, end, baseline.subarray(sos, end)),
    'a 12-bit frame': poke(baseline, sofAt + 4, 12),
    'two components': poke(baseline, sofAt + 9, 2),
    'a sampling factor of 5': poke(baseline, sofAt + 11, 0x51),
    'a component id twice': poke(baseline, sofAt + 13, baseline[sofAt + 10] as number),
    'a quantization table never defined': poke(baseline, sofAt + 12, 3),
    'a Huffman table never defined': poke(baseline, sos + 6, 0x22),
    'a scan component not in the frame': poke(baseline, sos + 5, 9),
    'scan components out of frame order': poke(poke(baseline, sos + 5, 2), sos + 7, 1),
    'a sequential scan with spectral selection': poke(baseline, sos + 4 + 1 + 6 + 1, 62),
    'a DHT whose counts overfill the code space': poke(baseline, dhtAt + 5, 3),
    'a frame of no width': poke(poke(baseline, sofAt + 7, 0), sofAt + 8, 0),
    'a DQT whose length disagrees': poke(baseline, dqtAt + 3, (baseline[dqtAt + 3] as number) - 1),
    'a progressive file missing its last scan': cut(
      progressive,
      lastScan[0],
      lastScan[1] - lastScan[0],
    ),
    'a progressive AC band before its DC': (() => {
      const [a, b] = pScans as [[number, number], [number, number]];
      return concat([
        progressive.subarray(0, a[0]),
        progressive.subarray(b[0], b[1]),
        progressive.subarray(a[0], a[1]),
        progressive.subarray(b[1]),
      ]);
    })(),
    'a progressive band started twice': insert(
      progressive,
      (pScans[1] as [number, number])[1],
      progressive.subarray(...(pScans[1] as [number, number])),
    ),
    'a refinement out of order': (() => {
      const [s, e] = pScans[5] as [number, number]; // Cb refine
      return concat([
        progressive.subarray(0, (pScans[1] as [number, number])[0]),
        progressive.subarray(s, e),
        progressive.subarray((pScans[1] as [number, number])[0], s),
        progressive.subarray(e),
      ]);
    })(),
    'a truncated file': baseline.subarray(0, 40),
    'not a JPEG': latin1('GIF89a'),
    'a segment where a marker belongs': insert(baseline, sofAt, Uint8Array.of(0x00)),
    'no EOI after the head': baseline.subarray(0, sofAt),
    'no image data': Uint8Array.of(0xff, 0xd8, 0xff, 0xd9),
    'a segment header cut off': Uint8Array.of(0xff, 0xd8, 0xff, 0xc4, 0x00),
    'a scan before the frame': cut(baseline, sofAt, 2 + 17),
    'a short frame header': concat([
      baseline.subarray(0, sofAt),
      seg(0xc0, new Uint8Array(5)),
      baseline.subarray(sofAt + 19),
    ]),
    'a scan of five components': poke(baseline, sos + 4, 5),
    'too many blocks in an MCU': poke(baseline, sofAt + 11, 0x44),
    'a progressive DC table never defined': poke(progressive, firstScan(progressive) + 6, 0x30),
    'a progressive AC table never defined': poke(
      progressive,
      (pScans[1] as [number, number])[0] + 6,
      0x03,
    ),
    'a progressive band past 63': poke(progressive, (pScans[1] as [number, number])[0] + 8, 64),
    'a DC scan with AC': poke(progressive, firstScan(progressive) + 4 + 1 + 6 + 1, 1),
    'an AC scan of several components': poke(
      poke(progressive, firstScan(progressive) + 4 + 1 + 6, 1),
      firstScan(progressive) + 4 + 1 + 6 + 1,
      1,
    ),
    'a DC symbol past 11': concat([
      baseline.subarray(0, dhtAt + 4 + 17),
      new Uint8Array(12).fill(12),
      baseline.subarray(dhtAt + 4 + 29),
    ]),
    'a progressive DC symbol past 11': (() => {
      const d = at(progressive, 0xc4) + 4 + 17;
      return concat([
        progressive.subarray(0, d),
        new Uint8Array(12).fill(12),
        progressive.subarray(d + 12),
      ]);
    })(),
    'a component scanned twice in its own scans': cleanJpeg(
      makeJpeg({ width: 24, height: 16, scans: [[0], [0], [1], [2]] }),
    ).bytes,
    'a component never scanned': cleanJpeg(makeJpeg({ width: 24, height: 16, scans: [[0], [1]] }))
      .bytes,
  };
  /** The rule each one breaks: a loosened rule changes the answer, so a test fails. */
  const RULE: Record<string, string> = {
    'a 12-bit frame': 'not 8-bit',
    'a DHT whose counts overfill the code space': 'an invalid Huffman table',
    'a DQT whose length disagrees': 'DQT length',
    'a Huffman table never defined': 'table not defined',
    'a JFIF density of zero': 'JFIF header',
    'a JFIF thumbnail': 'JFIF header',
    'a JFIF version 2': 'JFIF header',
    'a byte after EOI': 'bytes after EOI',
    'a comment': 'a segment a cleaned file never holds',
    'a component id twice': 'a component id twice',
    'a component scanned twice': 'a scan after the last',
    'a fill byte before a marker': 'segment length',
    'a frame of no width': 'frame size',
    'a head segment after a table': 'metadata segment out of place',
    'a head segment out of order': 'metadata segment out of place',
    'a head segment twice': 'metadata segment out of place',
    'a profile in two chunks': 'color profile header',
    'a profile not rebuilt': 'color profile',
    'a progressive AC band before its DC': 'AC before DC',
    'a progressive band started twice': 'a band started twice',
    'a progressive file missing its last scan': 'an unfinished progression',
    'a quantization table never defined': 'quantization table not defined',
    'a refinement out of order': 'refinement out of order',
    'a restart interval that disagrees': 'restart count',
    'a restart marker out of sequence': 'restart marker out of sequence',
    'a sampling factor of 5': 'frame component',
    'a scan component not in the frame': 'scan component',
    'a scan cut short': 'no such huffman code',
    'a second frame': 'a second frame',
    'a sequential scan with spectral selection': 'sequential spectral selection',
    'a table after the last scan': 'a table after the last scan',
    'a truncated file': 'segment length',
    'an Adobe marker with flags': 'Adobe marker',
    'an Adobe transform of 3': 'Adobe marker',
    'an EXIF block other than the orientation': 'EXIF other than the orientation',
    'an orientation block saying upright': 'EXIF other than the orientation',
    'an unstuffed FF in the data': 'no such huffman code',
    'bytes after the last block': 'bytes after the last block',
    'no EOI': 'scan runs past the file',
    'not a JPEG': 'no SOI',
    'scan components out of frame order': 'scan component',
    'two components': 'SOF length',
    'a segment where a marker belongs': 'expected a marker',
    'no EOI after the head': 'no EOI',
    'no image data': 'no image data',
    'a segment header cut off': 'segment header',
    'a scan before the frame': 'scan before frame',
    'a short frame header': 'SOF',
    'a scan of five components': 'SOS length',
    'too many blocks in an MCU': 'too many blocks in an MCU',
    'a progressive DC table never defined': 'table not defined',
    'a progressive AC table never defined': 'table not defined',
    'a progressive band past 63': 'progressive spectral selection',
    'a DC scan with AC': 'DC scan with AC',
    'an AC scan of several components': 'AC scan of several components',
    'a DC symbol past 11': 'an invalid Huffman table',
    'a progressive DC symbol past 11': 'an invalid Huffman table',
    'a component scanned twice in its own scans': 'a component scanned twice',
    'a component never scanned': 'a component never scanned',
  };
  for (const [name, b] of Object.entries(REFUSED)) {
    it(`refuses ${name}`, () =>
      expect(verifyJpeg(b)).toBe(RULE[name] ?? 'a rule named for this case'));
  }

  it('refuses too many scans', () => {
    const script = [{ comps: [0], ss: 0, se: 0, ah: 0, al: 13 }];
    for (let a = 13; a >= 1; a--) script.push({ comps: [0], ss: 0, se: 0, ah: a, al: a - 1 });
    for (let k = 1; k <= 63; k++) script.push({ comps: [0], ss: k, se: k, ah: 0, al: 0 });
    const b = makeJpeg({
      width: 8,
      height: 8,
      progressive: script,
      components: [{ id: 1, h: 1, v: 1 }],
    });
    expect(script.length).toBeGreaterThan(64 + 8);
    expect(verifyJpeg(b)).toBe('too many scans');
    expect(
      verifyJpeg(
        makeJpeg({
          width: 8,
          height: 8,
          progressive: script.slice(0, 72),
          components: [{ id: 1, h: 1, v: 1 }],
        }),
      ),
    ).toBe('an unfinished progression');
  });

  it('refuses a Huffman code that names nothing', () => {
    // A table whose codes don't fill the space: the all-ones prefix decodes to nothing.
    const b = baseline.slice();
    for (let i = sos + 14; i < sos + 30; i++) b[i] = 0xfe;
    expect(verifyJpeg(b)).not.toBeNull();
  });
});

describe('cleanJpeg: a Huffman table counts only where a scan decodes with it', () => {
  /**
   * A valid table's counts and symbols, none an encoder here writes: eleven 16-bit codes for the
   * sizes 10 down to 0, which either class may mean.
   */
  const BODY = (() => {
    const counts = new Uint8Array(16);
    counts[15] = 11;
    return concat([counts, Uint8Array.of(10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0)]);
  })();
  /** A valid Huffman table for slot class `tc` (DC 0, AC 1), destination `th`. */
  const planted = (tc: number, th: number) =>
    seg(0xc4, concat([Uint8Array.of((tc << 4) | th), BODY]));
  /**
   * The file with, before each scan that reads no DC table (an AC scan, a DC refinement: T.81
   * G.1.2), a DC table in the slot its header names: once the first DC scans are done no scan reads
   * one again, so the planted table is never decoded with.
   */
  const unread = (b: Uint8Array, progressive = true) => {
    const parts: Uint8Array[] = [];
    let from = 0;
    let count = 0;
    let firstDcAfter = false;
    for (let at = findAt(b, 0xda); at !== -1 && at < b.length; ) {
      const ns = b[at + 4] as number;
      const ss = b[at + 5 + 2 * ns] as number;
      const ah = (b[at + 7 + 2 * ns] as number) >> 4;
      const tables: Uint8Array[] = [];
      if (progressive && (ss > 0 || ah > 0)) {
        for (let k = 0; k < ns; k++) tables.push(planted(0, (b[at + 6 + 2 * k] as number) >> 4));
      }
      if (count > 0 && ss === 0 && ah === 0) firstDcAfter = true;
      parts.push(b.subarray(from, at), ...tables);
      count += tables.length;
      from = at;
      const next = nextMarkerAfterScan(b, at);
      at = b[next + 1] === 0xda ? next : -1;
    }
    parts.push(b.subarray(from));
    // A first DC scan after a planted table would read it: the scripts here have none.
    expect(firstDcAfter).toBe(false);
    return { bytes: concat(parts), count };
  };

  for (const name of ['progressive', 'progressiveGray', 'progressiveRestarts', 'sparse']) {
    it(`${name}: drops a table only a selector no decoder reads names, and verifies without it`, () => {
      const b = makeJpeg(SPECS[name] as JpegSpec);
      const { bytes, count } = unread(b);
      expect(count).toBeGreaterThan(0);
      expect(indexOf(bytes, BODY)).not.toBe(-1);
      const r = cleanImage(bytes);
      if (!r.ok) throw new Error(r.why);
      expect(indexOf(r.bytes, BODY)).toBe(-1);
      expect(r.bytes).toEqual(cleanJpeg(b).bytes);
      // And the verifier, given the planted file, refuses a table no scan reads.
      expect(verifyJpeg(bytes)).toBe('a table no scan uses');
    });
  }

  it('drops an AC table only a first DC scan’s selector names', () => {
    // A gray file's AC scans read slot 0; its first DC scan is made to name slot 1, planted before it.
    const b = makeJpeg(SPECS.progressiveGray as JpegSpec);
    const at = findAt(b, 0xda);
    expect(b[at + 5 + 2 + 0]).toBe(0);
    const renamed = b.slice();
    renamed[at + 6] = ((renamed[at + 6] as number) & 0xf0) | 1;
    const bytes = concat([renamed.subarray(0, at), planted(1, 1), renamed.subarray(at)]);
    const r = cleanImage(bytes);
    if (!r.ok) throw new Error(r.why);
    expect(indexOf(r.bytes, BODY)).toBe(-1);
    expect(r.bytes).toEqual(renamed);
    expect(verifyJpeg(bytes)).toBe('a table no scan uses');
  });

  it('a sequential scan reads both its tables: none is planted there, and none dropped', () => {
    const b = makeJpeg(SPECS.baseline as JpegSpec);
    expect(unread(b, false).count).toBe(0);
    expect(cleanImage(b)).toMatchObject({ ok: true, bytes: b });
  });

  it('a first DC scan keeps its DC table, an AC scan and an AC refinement their AC tables', () => {
    // The encoder's own tables come back byte for byte: each was read where it was defined.
    for (const name of ['progressive', 'progressiveGray', 'dense']) {
      const b = makeJpeg(SPECS[name] as JpegSpec);
      expect(imageSegments(cleanJpeg(b).bytes)).toEqual(imageSegments(b));
    }
  });
});

describe('cleanJpeg: every Huffman table is a real one, read by a scan or not', () => {
  /** A DHT of one table: class `tc`, slot `th`, `counts` by code length from 1, and `symbols`. */
  const dht = (tc: number, th: number, counts: [number, number][], symbols: number[]) => {
    const c = new Uint8Array(16);
    for (const [len, n] of counts) c[len - 1] = n;
    return seg(0xc4, concat([Uint8Array.of((tc << 4) | th), c, Uint8Array.from(symbols)]));
  };
  const zeros = (n: number) => Array.from({ length: n }, () => 0);
  /** One code of each length from 1 to 15, then `last` of 16 bits: 2 of them fill the space. */
  const stair = (last: number): [number, number][] => [
    ...Array.from({ length: 15 }, (_, k): [number, number] => [k + 1, 1]),
    [16, last],
  ];
  /**
   * Each rule's edge: the table just inside it, and the one just past it, in slot 3, which no scan
   * of these files reads.
   */
  const EDGES: { rule: string; valid: Uint8Array; invalid: Uint8Array }[] = [
    {
      rule: 'a prefix code: no length overfills the code space',
      valid: dht(1, 3, [[2, 3]], zeros(3)),
      invalid: dht(1, 3, [[1, 3]], zeros(3)),
    },
    {
      rule: 'the all-ones code of a length left unused',
      valid: dht(
        1,
        3,
        [
          [1, 1],
          [2, 1],
        ],
        zeros(2),
      ),
      invalid: dht(
        1,
        3,
        [
          [1, 1],
          [2, 2],
        ],
        zeros(3),
      ),
    },
    {
      rule: 'the all-ones code of 16 bits left unused',
      valid: dht(1, 3, stair(1), zeros(16)),
      invalid: dht(1, 3, stair(2), zeros(17)),
    },
    {
      rule: 'a DC symbol of at most 11',
      valid: dht(0, 3, [[2, 1]], [11]),
      invalid: dht(0, 3, [[2, 1]], [12]),
    },
    {
      rule: 'an AC symbol whose size is at most 10, whatever its run',
      valid: dht(1, 3, [[2, 3]], [0xfa, 0xf0, 0x0a]),
      invalid: dht(1, 3, [[2, 3]], [0x00, 0x01, 0x0b]),
    },
  ];
  const prog = makeJpeg(SPECS.progressive as JpegSpec);
  const base = makeJpeg(SPECS.baseline as JpegSpec);
  /** Where a table can stand: before the frame, between two scans, after the last scan. */
  const PLACES: Record<string, (b: Uint8Array, t: Uint8Array) => Uint8Array> = {
    'before the frame': (b, t) => {
      const at = findMarker(b, b === prog ? 0xc2 : 0xc0, 2);
      return concat([b.subarray(0, at), t, b.subarray(at)]);
    },
    'between two scans': (b, t) => {
      const at = nextMarkerAfterScan(b, findMarker(b, 0xda, 2));
      return concat([b.subarray(0, at), t, b.subarray(at)]);
    },
    'after the last scan': (b, t) => concat([b.subarray(0, b.length - 2), t, b.subarray(-2)]),
  };

  for (const { rule, valid, invalid } of EDGES) {
    it(`holds every table to ${rule}, wherever it stands and whether or not a scan reads it`, () => {
      for (const [place, put] of Object.entries(PLACES)) {
        // In a baseline file a table after the last scan is refused for its place, not its content.
        for (const b of place === 'after the last scan' ? [prog] : [prog, base]) {
          const bad = put(b, invalid);
          expect(() => cleanJpeg(bad), place).toThrow('an invalid Huffman table');
          expect(cleanImage(bad), place).toMatchObject({
            ok: false,
            why: 'malformed',
            detail: 'jpeg.invalidHuffmanTable',
          });
          expect(verifyJpeg(bad), place).toBe('an invalid Huffman table');
          // The edge itself is a table no scan reads, so it is dropped.
          expect(cleanImage(put(b, valid)), place).toMatchObject({ ok: true, bytes: b });
        }
      }
    });
  }

  it('refuses an invalid table that follows a valid one in the same segment', () => {
    const one = (t: Uint8Array) => t.subarray(4);
    const both = seg(
      0xc4,
      concat([one(EDGES[0]?.valid as Uint8Array), one(dht(0, 3, [[2, 1]], [12]))]),
    );
    expect(() => cleanJpeg(PLACES['between two scans']?.(prog, both) as Uint8Array)).toThrow(
      'an invalid Huffman table',
    );
  });

  it('refuses a table whose counts name more symbols than its segment holds, and an empty DHT', () => {
    // Three 2-bit codes, two symbols: read before its codes are checked, its length is refused.
    const short = dht(1, 3, [[2, 3]], [0, 0]);
    const empty = seg(0xc4, new Uint8Array(0));
    for (const t of [short, empty]) {
      const b = PLACES['before the frame']?.(base, t) as Uint8Array;
      expect(() => cleanJpeg(b)).toThrow('DHT length');
      expect(verifyJpeg(b)).toBe('DHT length');
    }
  });

  it('refuses the third review’s jdc.jpg shape: 255 nine-bit DC codes no scan reads', () => {
    // Its tables named the payload's bytes as symbols; ImageIO drew the file 59/255 off without them.
    const symbols = Array.from({ length: 255 }, (_, k) => k);
    const jdc = dht(0, 0, [[9, 255]], symbols);
    const late = PLACES['between two scans']?.(prog, jdc) as Uint8Array;
    expect(cleanImage(late)).toMatchObject({ ok: false, detail: 'jpeg.invalidHuffmanTable' });
    // Its counts alone are a prefix code; its symbols are what break the rule.
    expect(
      cleanImage(
        PLACES['between two scans']?.(
          prog,
          dht(
            0,
            0,
            [[9, 255]],
            symbols.map((s) => s % 12),
          ),
        ) as Uint8Array,
      ),
    ).toMatchObject({ ok: true, bytes: prog });
    expect(detailOf('an invalid Huffman table')).toBe('jpeg.invalidHuffmanTable');
  });
});

describe('cleanJpeg: a quantization table latches at its component’s first scan', () => {
  /** The file with `table` inserted before its `n`th scan (0 the first). */
  const ahead = (b: Uint8Array, n: number, table: Uint8Array) => {
    let at = findMarker(b, 0xda, 2);
    for (let k = 0; k < n; k++) at = findMarker(b, 0xda, nextMarkerAfterScan(b, at));
    return concat([b.subarray(0, at), table, b.subarray(at)]);
  };
  const dqt = (slot: number, value: number) =>
    seg(0xdb, concat([Uint8Array.of(slot), new Uint8Array(64).fill(value)]));
  // Three sequential scans, one a component: Y reads slot 0, Cb and Cr slot 1.
  const seq = makeJpeg({ width: 32, height: 32, scans: [[0], [1], [2]] });

  it('keeps a table redefined before a component’s first scan, and the one the frame named', () => {
    const b = ahead(seq, 1, dqt(1, 3));
    const r = cleanImage(b);
    if (!r.ok) throw new Error(r.why);
    // Cb latches the new slot-1 table; the old one, held at the frame, stays for ImageIO.
    expect(r.bytes).toEqual(b);
    expect(verifyJpeg(b)).toBeNull();
    // Redefined again before Cr's first scan: Cb latched one, Cr the other; all three kept.
    const twice = ahead(b, 2, dqt(1, 4));
    expect(cleanImage(twice)).toMatchObject({ ok: true, bytes: twice });
    // A slot defined twice before the frame: the first is neither held at the frame nor latched.
    const at = findMarker(seq, 0xdb, 2);
    const early = concat([seq.subarray(0, at), dqt(1, 9), seq.subarray(at)]);
    expect(cleanImage(early)).toMatchObject({ ok: true, bytes: seq });
    expect(verifyJpeg(early)).toBe('a table no scan uses');
  });

  it('drops a table defined after every component naming its slot has latched', () => {
    // Slot 0 is Y's alone, latched at the first scan.
    const late = ahead(seq, 2, dqt(0, 5));
    expect(cleanImage(late)).toMatchObject({ ok: true, bytes: seq });
    expect(verifyJpeg(late)).toBe('a table no scan uses');
    // In a progressive file a component is scanned again, but its table is read only at the first.
    const gray = makeJpeg({
      width: 16,
      height: 16,
      components: [{ id: 1, h: 1, v: 1 }],
      progressive: true,
    });
    const again = ahead(gray, 1, dqt(0, 6));
    expect(cleanImage(again)).toMatchObject({ ok: true, bytes: gray });
    expect(verifyJpeg(again)).toBe('a table no scan uses');
  });

  it('refuses a scan whose component’s table is not defined when it latches', () => {
    const noTable = concat([
      seq.subarray(0, findMarker(seq, 0xdb, 2)),
      seq.subarray(findMarker(seq, 0xc0, 2)),
    ]);
    expect(cleanImage(noTable)).toMatchObject({ ok: false, why: 'malformed' });
    expect(verifyJpeg(noTable)).toBe('quantization table not defined');
  });
});

describe('cleanJpeg: a near miss of a signature is refused, in any APPn, before or after the scan', () => {
  const BASE = makeJpeg(SPECS.baseline as JpegSpec);
  const refused = (s: Uint8Array, where: 'head' | 'afterScan' = 'head') =>
    expect(() => cleanJpeg(withSegments(BASE, { [where]: [s] }))).toThrow(
      'a near-miss segment signature',
    );
  // Each signature's name, the marker it belongs in, and its exact form.
  const SIGNATURES: [string, number, string][] = [
    ['Exif', 0xe1, 'Exif\0\0'],
    ['http://ns.adobe.com/xap/1.0/', 0xe1, 'http://ns.adobe.com/xap/1.0/\0'],
    ['http://ns.adobe.com/xmp/extension/', 0xe1, 'http://ns.adobe.com/xmp/extension/\0'],
    ['ICC_PROFILE', 0xe2, 'ICC_PROFILE\0'],
    ['MPF', 0xe2, 'MPF\0'],
    ['JFIF', 0xe0, 'JFIF\0'],
    ['JFXX', 0xe0, 'JFXX\0'],
    ['Adobe', 0xee, 'Adobe'],
    ['Photoshop 3.0', 0xed, 'Photoshop 3.0\0'],
  ];
  const flip = (name: string) =>
    [...name].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join('');
  const body = new Uint8Array(40);

  for (const [name, home, exact] of SIGNATURES) {
    it(`${JSON.stringify(name)}: another case, another terminator, another marker`, () => {
      refused(seg(home, concat([latin1(flip(name) + exact.slice(name.length)), body])));
      if (exact.length > name.length) {
        for (const end of [' ', '\x01', 'X', '\xff']) {
          refused(seg(home, concat([latin1(name + end), body])));
        }
        refused(seg(home, latin1(name)));
      }
      for (const other of [0xe0, 0xe1, 0xe2, 0xe3, 0xec, 0xed, 0xee, 0xef]) {
        if (other !== home) refused(seg(other, concat([latin1(exact), body])));
      }
      for (const cased of [name.toUpperCase(), name.toLowerCase()]) {
        if (cased !== name)
          refused(seg(home, concat([latin1(cased + exact.slice(name.length)), body])));
      }
      refused(
        seg(home, concat([latin1(flip(name) + exact.slice(name.length)), body])),
        'afterScan',
      );
    });
  }

  it('the reviews’ probes: ImageIO reads an EXIF behind `Exif\\0` and `Exif\\0\\xff`, now refused', () => {
    refused(seg(0xe1, concat([latin1('Exif\0\xff'), body])));
    refused(seg(0xe1, latin1('Exif\0')));
    expect(detailOf('a near-miss segment signature')).toBe('jpeg.nearMissSegmentSignature');
  });

  it('keeps each exact form where it belongs, an unknown APPn, and Photoshop’s APP13 `Adobe_CM`', () => {
    for (const s of [
      seg(0xe2, concat([latin1('MPF\0'), body])),
      seg(0xe0, concat([latin1('JFXX\0'), Uint8Array.of(0x10)])),
      seg(0xed, concat([latin1('Photoshop 3.0\0'), body])),
      seg(0xed, concat([latin1('Adobe_CM\0'), body])),
      seg(0xec, concat([latin1('Ducky'), body])),
      seg(0xe1, concat([latin1('Exi'), body])),
    ]) {
      expect(cleanImage(withSegments(BASE, { head: [jfif(), s] }))).toMatchObject({ ok: true });
      expect(cleanImage(withSegments(BASE, { afterScan: [s] }))).toMatchObject({ ok: true });
    }
    // `Adobe_CM` is let through in APP13 only.
    refused(seg(0xe1, concat([latin1('Adobe_CM\0'), body])));
  });

  it('keeps ExtendedXMP whose pieces come out of order, as ExifTool’s sample has them', () => {
    const xmp = plantedXmp(TOKEN);
    const piece = (from: number, to: number) =>
      seg(
        0xe1,
        concat([
          latin1('http://ns.adobe.com/xmp/extension/\0'),
          latin1('0'.repeat(32)),
          be32(xmp.length),
          be32(from),
          latin1(xmp.slice(from, to)),
        ]),
      );
    const cut = 100;
    const r = cleanImage(withSegments(BASE, { head: [piece(cut, xmp.length), piece(0, cut)] }));
    expect(r).toMatchObject({ ok: true });
  });
});

describe('cleanJpeg: ImageIO shows the density of the first APP0 before the scan, whatever it is', () => {
  const BASE = makeJpeg(SPECS.baseline as JpegSpec);
  const density = (sig: string) =>
    seg(
      0xe0,
      concat([latin1(sig), Uint8Array.of(1, 2, 1), be16(72), be16(144), Uint8Array.of(0, 0)]),
    );

  it('refuses a first APP0 that is no JFIF header, before the frame or after it', () => {
    for (const head of [
      [density('ABCD\0')],
      [density('JFXX\0'), jfif()],
      [seg(0xe0, latin1('AB')), jfif()],
      [seg(0xe0, new Uint8Array(0))],
    ]) {
      expect(() => cleanJpeg(withSegments(BASE, { head }))).toThrow(
        'a first APP0 that is no JFIF header',
      );
    }
    expect(() => cleanJpeg(withSegments(BASE, { beforeScan: [density('ABCD\0')] }))).toThrow(
      'a first APP0 that is no JFIF header',
    );
    expect(detailOf('a first APP0 that is no JFIF header')).toBe(
      'jpeg.firstApp0ThatIsNoJfifHeader',
    );
  });

  it('keeps any APP0 after a JFIF header that comes first, and any after the scan', () => {
    expect(cleanImage(withSegments(BASE, { head: [jfif(), density('ABCD\0')] }))).toMatchObject({
      ok: true,
    });
    expect(cleanImage(withSegments(BASE, { afterScan: [density('ABCD\0')] }))).toMatchObject({
      ok: true,
    });
  });
});

describe('cleanJpeg: a restart marker one past the count, directly before EOI', () => {
  // Samsung's Galaxy S10 and Casio's EX-S1 end their scan so: the cleaned file leaves it out.
  const insert = (b: Uint8Array, i: number, x: number[]) =>
    concat([b.subarray(0, i), Uint8Array.of(...x), b.subarray(i)]);
  /** Each scan's start (its SOS) and end, and the restart markers between them. */
  const scansOf = (b: Uint8Array) => {
    const out: { sos: number; end: number; markers: number }[] = [];
    for (let i = b.indexOf(0xff); i !== -1 && i + 1 < b.length; i = b.indexOf(0xff, i + 1)) {
      if (b[i + 1] !== 0xda) continue;
      const end = nextMarkerAfterScan(b, i);
      let markers = 0;
      for (let j = i + 4; j < end; j++) {
        if (b[j] === 0xff && (b[j + 1] as number) >= 0xd0 && (b[j + 1] as number) <= 0xd7)
          markers++;
      }
      out.push({ sos: i, end, markers });
      i = end - 1;
    }
    return out;
  };
  /** The file with one restart marker of index `index` (default: the next) at the end of scan `s`. */
  const extra = (b: Uint8Array, s = -1, index?: number) => {
    const scan = scansOf(b).at(s) as { end: number; markers: number };
    return insert(b, scan.end, [0xff, 0xd0 + ((index ?? scan.markers) % 8)]);
  };
  const refusedCount = { ok: false, why: 'malformed', detail: 'jpeg.restartCount' };

  it('keeps the file, the marker left out, as the same file without it', () => {
    for (const spec of [
      SPECS.restarts as JpegSpec,
      { width: 61, height: 45, restart: 1 },
      // 12 MCUs: at 5 a partial last interval (3 in all); at 100 one interval, its marker FF D0.
      { width: 61, height: 45, restart: 5 },
      { width: 61, height: 45, restart: 100 },
      { width: 33, height: 17, restart: 5, components: [{ id: 1, h: 1, v: 1 }] },
      { width: 61, height: 45, restart: 2, scans: [[0], [1], [2]] },
      // The last scan the luma's own: its 8 x 6 blocks, not the frame's 4 x 3 MCUs, are counted.
      { width: 61, height: 45, restart: 2, scans: [[1], [2], [0]] },
      { width: 64, height: 32, restart: 4, sof: 0xc1 },
    ] as JpegSpec[]) {
      const base = makeJpeg(spec);
      const kept = cleanImage(base);
      expect(kept.ok, JSON.stringify(spec)).toBe(true);
      expect(cleanImage(extra(base)), JSON.stringify(spec)).toEqual(kept);
    }
  });

  it('refuses every other shape as before: two, another index, no interval, a progressive scan, an earlier scan, fill', () => {
    const base = makeJpeg(SPECS.restarts as JpegSpec);
    const n = (scansOf(base).at(-1) as { markers: number }).markers;
    const scans = makeJpeg({ width: 61, height: 45, restart: 2, scans: [[0], [1], [2]] });
    const eoi = base.length - 2;
    for (const b of [
      extra(extra(base)),
      extra(base, -1, n + 1),
      extra(base, -1, n + 7),
      extra(makeJpeg({ width: 61, height: 45 })),
      extra(makeJpeg(SPECS.progressiveRestarts as JpegSpec)),
      extra(scans, 0),
      insert(base, eoi, [0xff, 0xd0 + (n % 8), 0xff]),
    ]) {
      expect(cleanImage(b)).toEqual(refusedCount);
    }
  });

  it("refuses the shapes at the rule's edges by their own rules", () => {
    const base = makeJpeg(SPECS.restarts as JpegSpec);
    const scan = scansOf(base).at(-1) as { sos: number; end: number; markers: number };
    const n = scan.markers % 8;
    const data = scan.sos + 2 + u16be(base, scan.sos + 2);
    const eoi = base.length - 2;
    const refused = (detail: string) => ({ ok: false, why: 'malformed', detail });
    // The next index after a byte that isn't 0xFF: data, not a marker, and left in.
    expect(cleanImage(insert(base, eoi, [0x00, 0xd0 + n]))).toEqual(
      refused('jpeg.bytesAfterTheLastBlock'),
    );
    // A scan naming a component the frame lacks.
    const unknown = extra(base);
    unknown[scan.sos + 5] = 9;
    expect(cleanImage(unknown)).toEqual(refused('jpeg.scanComponent'));
    // No data at all, the header's last two bytes 0xFF and the next index: the header is not cut.
    const empty = concat([base.subarray(0, data), base.subarray(eoi)]);
    empty[data - 2] = 0xff;
    empty[data - 1] = 0xd0 + n;
    expect(cleanImage(empty)).toEqual(refused('jpeg.sequentialSpectralSelection'));
    // Data that is the marker alone.
    const alone = concat([
      base.subarray(0, data),
      Uint8Array.of(0xff, 0xd0 + n),
      base.subarray(eoi),
    ]);
    expect(cleanImage(alone)).toEqual(refusedCount);
  });
});
