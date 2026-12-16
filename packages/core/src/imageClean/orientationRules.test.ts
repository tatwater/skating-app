/**
 * **Which way is up, as ImageIO reads it, in every format that carries EXIF** (`orientation.ts`,
 * `xmp.ts`, `rawProfile.ts`): where ImageIO and other readers read an orientation apart, or the
 * cleaner can't prove a packet it drops wouldn't turn the picture, the file is refused.
 */

import { describe, expect, it } from 'vitest';
import { account, be16, be32, concat, latin1 } from './bytes';
import { cleanImage } from './index';
import { MAX_IFD0_ENTRIES, orientationTiff } from './orientation';
import { MAX_TEXT_INFLATED, pngChunk } from './png';
import { MAX_RAW_EXIF } from './rawProfile';
import { deflate, makePng, makeWebp, riffChunk, vp8, vp8xPayload } from './testing/containerMakers';
import { makeJpeg, seg, withSegments } from './testing/jpegMaker';

type Entry = readonly [tag: number, type: number, count: number, value: number];

/** A TIFF block whose IFD0 holds these entries, in either byte order. */
function tiffOf(entries: readonly Entry[], le = false): Uint8Array<ArrayBuffer> {
  const w16 = (v: number) => (le ? Uint8Array.of(v & 0xff, v >> 8) : be16(v));
  const w32 = (v: number) =>
    le ? Uint8Array.of(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24) : be32(v);
  return concat([
    latin1(le ? 'II' : 'MM'),
    w16(42),
    w32(8),
    w16(entries.length),
    ...entries.map(([tag, type, count, v]) =>
      concat([w16(tag), w16(type), w32(count), type === 4 ? w32(v) : concat([w16(v), w16(0)])]),
    ),
    w32(0),
  ]);
}

const O = (value: number, type = 3, count = 1): Entry => [0x112, type, count, value];

const JPEG = makeJpeg({ width: 24, height: 16 });
const W = 24;
const H = 16;
const VP8 = riffChunk('VP8 ', vp8(W, H));

/** The same EXIF block in each of the three formats, as each format's writers carry it. */
const carriers = {
  jpeg: (tiff: Uint8Array) =>
    withSegments(JPEG, { head: [seg(0xe1, concat([latin1('Exif\0\0'), tiff]))] }),
  png: (tiff: Uint8Array) => makePng({ width: W, height: H }, { before: [pngChunk('eXIf', tiff)] }),
  webp: (tiff: Uint8Array) =>
    makeWebp([riffChunk('VP8X', vp8xPayload(0x08, W, H)), VP8, riffChunk('EXIF', tiff)]),
};

describe('the EXIF orientation in a JPEG, a PNG and a WebP', () => {
  for (const [format, carry] of Object.entries(carriers)) {
    it(`${format}: refuses a second Orientation entry, which ImageIO turns by and other readers don't`, () => {
      for (const entries of [
        [O(6), O(3)],
        [O(1), O(6)],
        [O(3, 4), O(6)],
      ]) {
        expect(cleanImage(carry(tiffOf(entries)))).toEqual({
          ok: false,
          why: 'unsupported',
          detail: 'exif.secondOrientation',
        });
      }
    });

    it(`${format}: refuses an IFD0 past ${MAX_IFD0_ENTRIES} entries, which ImageIO ignores and other readers don't`, () => {
      const filler = (n: number) =>
        Array.from({ length: n }, (_, k): Entry => [0x8000 + k, 3, 1, 1]);
      const at = cleanImage(carry(tiffOf([O(6), ...filler(MAX_IFD0_ENTRIES - 1)])));
      expect(at).toMatchObject({ ok: true, orientation: 6 });
      expect(cleanImage(carry(tiffOf([O(6), ...filler(MAX_IFD0_ENTRIES)], true)))).toEqual({
        ok: false,
        why: 'unsupported',
        detail: 'exif.directoryPast254Entries',
      });
    });
  }
});

const NS = 'xmlns:tiff="http://ns.adobe.com/tiff/1.0/"';
/** An XMP packet holding `tiff:Orientation="v"`, or no orientation at all. */
const packet = (v?: string) =>
  latin1(
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" ${NS}${v === undefined ? '' : ` tiff:Orientation="${v}"`}/></rdf:RDF></x:xmpmeta>`,
  );
const XMP_SIG = 'http://ns.adobe.com/xap/1.0/\0';
const refusedXmp = { ok: false, why: 'unsupported', detail: 'xmp.orientation' };
const refusedShape = {
  ok: false,
  why: 'unsupported',
  detail: 'exif.resolutionImageIoShowsOtherwise',
};

/** The EXIF blocks that give no orientation ImageIO honors, and so leave it to the XMP. */
const NONE: Record<string, Uint8Array | null> = {
  'no EXIF': null,
  'no Orientation entry': tiffOf([[0x010f, 2, 2, 0x4100]]),
  'a LONG': tiffOf([O(6, 4)]),
  'a BYTE': tiffOf([O(6, 1)]),
  'an SSHORT': tiffOf([O(6, 8)]),
  'two values': tiffOf([O(6, 3, 2)]),
  'a zero': tiffOf([O(0)]),
  'a nine': tiffOf([O(9)]),
  'an unreadable block': latin1('MX\0*\0\0\0\b'),
};

describe('an XMP orientation, which ImageIO turns by where EXIF gives none', () => {
  const jpeg = (exif: Uint8Array | null, ...after: Uint8Array[]) =>
    withSegments(JPEG, {
      head: [...(exif === null ? [] : [seg(0xe1, concat([latin1('Exif\0\0'), exif]))]), ...after],
    });
  const jpegXmp = (p: Uint8Array) => seg(0xe1, concat([latin1(XMP_SIG), p]));
  const itxt = (p: Uint8Array, compressed = false, keyword = 'XML:com.adobe.xmp') =>
    pngChunk(
      'iTXt',
      concat([
        latin1(`${keyword}\0`),
        Uint8Array.of(compressed ? 1 : 0, 0, 0, 0),
        compressed ? deflate(p) : p,
      ]),
    );
  const png = (exif: Uint8Array | null, ...before: Uint8Array[]) =>
    makePng(
      { width: W, height: H },
      { before: [...(exif === null ? [] : [pngChunk('eXIf', exif)]), ...before] },
    );
  const webp = (exif: Uint8Array | null, flags: number, ...rest: Uint8Array[]) =>
    makeWebp([
      riffChunk('VP8X', vp8xPayload((exif === null ? 0 : 0x08) | flags, W, H)),
      VP8,
      ...(exif === null ? [] : [riffChunk('EXIF', exif)]),
      ...rest,
    ]);
  const formats = {
    jpeg: (exif: Uint8Array | null, p: Uint8Array) => jpeg(exif, jpegXmp(p)),
    png: (exif: Uint8Array | null, p: Uint8Array) => png(exif, itxt(p)),
    'png, deflated': (exif: Uint8Array | null, p: Uint8Array) => png(exif, itxt(p, true)),
    webp: (exif: Uint8Array | null, p: Uint8Array) => webp(exif, 0x04, riffChunk('XMP ', p)),
  };

  for (const [format, make] of Object.entries(formats)) {
    it(`${format}: refuses a turning XMP where EXIF gives no orientation, keeps an upright one`, () => {
      for (const exif of Object.values(NONE)) {
        expect(cleanImage(make(exif, packet('6')))).toEqual(refusedXmp);
        expect(cleanImage(make(exif, packet()))).toMatchObject({ ok: true, orientation: 1 });
        expect(cleanImage(make(exif, packet('1')))).toMatchObject({ ok: true, orientation: 1 });
      }
    });

    it(`${format}: lets EXIF's orientation stand over the XMP's, as ImageIO does`, () => {
      for (const o of [1, 6]) {
        const r = cleanImage(make(tiffOf([O(o)]), packet('8')));
        expect(r).toMatchObject({ ok: true, orientation: o });
      }
    });
  }

  it('jpeg: reads every packet before the scan, and ExtendedXMP joined; none after the scan', () => {
    expect(cleanImage(jpeg(null, jpegXmp(packet()), jpegXmp(packet('6'))))).toEqual(refusedXmp);
    expect(cleanImage(jpeg(null, jpegXmp(packet('1')), jpegXmp(packet('1'))))).toMatchObject({
      ok: true,
    });
    const after = withSegments(JPEG, { afterScan: [jpegXmp(packet('6'))] });
    expect(cleanImage(after)).toMatchObject({ ok: true, orientation: 1 });
    // A near miss of the signature, which ImageIO reads (the ninth review): refused.
    const other = seg(0xe1, concat([latin1('http://ns.adobe.com/xap/1.0/ \0'), packet('6')]));
    expect(cleanImage(jpeg(null, other))).toMatchObject({
      ok: false,
      detail: 'jpeg.nearMissSegmentSignature',
    });
    const ext = (p: Uint8Array, offset: number, total: number) =>
      seg(
        0xe1,
        concat([
          latin1('http://ns.adobe.com/xmp/extension/\0'),
          latin1('0'.repeat(32)),
          be32(total),
          be32(offset),
          p,
        ]),
      );
    const six = packet('6');
    const cut = 150;
    const split = [
      ext(six.subarray(0, cut), 0, six.length),
      ext(six.subarray(cut), cut, six.length),
    ];
    expect(cleanImage(jpeg(null, jpegXmp(packet()), ...split))).toEqual(refusedXmp);
    expect(cleanImage(jpeg(null, jpegXmp(packet()), ...split.reverse()))).toEqual(refusedXmp);
    const plain = packet();
    expect(cleanImage(jpeg(null, ext(plain, 0, plain.length)))).toMatchObject({ ok: true });
    expect(cleanImage(jpeg(null, ext(plain, 0, plain.length + 1)))).toEqual(refusedXmp);
    // With an orientation EXIF gives, a layout the cleaner can't read can't turn the picture, but
    // could still give it a shape the cleaner can't learn: refused all the same.
    expect(cleanImage(jpeg(tiffOf([O(6)]), ext(plain, 0, 0)))).toEqual(refusedShape);
  });

  it('png: reads an iTXt under any keyword ImageIO begins with its own, before the image data only', () => {
    expect(cleanImage(png(null, itxt(packet('6'), false, 'XML:com.adobe.xmp2')))).toEqual(
      refusedXmp,
    );
    expect(cleanImage(png(null, itxt(packet('6'), false, 'XML:com.adobe.xm')))).toMatchObject({
      ok: true,
    });
    // A near miss of the keyword ImageIO doesn't read is refused all the same, and so is the
    // keyword in a tEXt or a zTXt, which ImageIO doesn't read either.
    const nearMiss = { ok: false, why: 'malformed', detail: 'png.nearMissChunkName' };
    for (const keyword of ['XML:com.adobe.XMP', ' XML:com.adobe.xmp', 'xml:com.adobe.xmp']) {
      expect(cleanImage(png(null, itxt(packet('6'), false, keyword)))).toEqual(nearMiss);
    }
    const key = latin1('XML:com.adobe.xmp\0');
    expect(cleanImage(png(null, pngChunk('tEXt', concat([key, packet('6')]))))).toEqual(nearMiss);
    const z = pngChunk('zTXt', concat([key, Uint8Array.of(0), deflate(packet('6'))]));
    expect(cleanImage(png(null, z))).toEqual(nearMiss);
    // Nothing after the image data is read.
    const late = makePng({ width: W, height: H }, { after: [itxt(packet('6'))] });
    expect(cleanImage(late)).toMatchObject({ ok: true, orientation: 1 });
  });

  it("png: refuses an iTXt packet it can't read, for its orientation or its resolution", () => {
    const head = latin1('XML:com.adobe.xmp\0');
    for (const body of [
      concat([head, Uint8Array.of(2, 0, 0, 0), packet()]),
      concat([head, Uint8Array.of(1, 1, 0, 0), deflate(packet())]),
      concat([head, Uint8Array.of(1, 0, 0, 0), deflate(packet()).subarray(0, 20)]),
      concat([head, Uint8Array.of(0, 0, 0), packet()]),
      latin1('XML:com.adobe.xmp'),
    ]) {
      expect(cleanImage(png(null, pngChunk('iTXt', body)))).toEqual(refusedXmp);
      expect(cleanImage(png(orientationTiff(6), pngChunk('iTXt', body)))).toEqual(refusedShape);
    }
  });

  it('webp: reads an XMP chunk before or after the image when announced, and none unannounced', () => {
    const xmp = riffChunk('XMP ', packet('6'));
    expect(cleanImage(webp(null, 0x04, xmp))).toEqual(refusedXmp);
    expect(cleanImage(makeWebp([riffChunk('VP8X', vp8xPayload(0x04, W, H)), xmp, VP8]))).toEqual(
      refusedXmp,
    );
    expect(cleanImage(makeWebp([riffChunk('VP8X', vp8xPayload(0, W, H)), VP8, xmp]))).toMatchObject(
      { ok: true, orientation: 1 },
    );
    // An EXIF the header doesn't announce is unread: the XMP decides.
    const unannounced = makeWebp([
      riffChunk('VP8X', vp8xPayload(0x04, W, H)),
      VP8,
      riffChunk('EXIF', orientationTiff(6)),
      xmp,
    ]);
    expect(cleanImage(unannounced)).toEqual(refusedXmp);
  });
});

/** ImageMagick's raw profile text for `data` (`rawProfile.ts`). */
function rawText(name: string, data: Uint8Array): Uint8Array {
  let s = `\n${name}\n${String(data.length).padStart(8)}`;
  data.forEach((v, i) => {
    if (i % 36 === 0) s += '\n';
    s += v.toString(16).padStart(2, '0');
  });
  return latin1(`${s}\n`);
}

describe("a PNG's raw profiles, which ImageIO reads ahead of eXIf", () => {
  const exifText = (tiff: Uint8Array) => rawText('exif', concat([latin1('Exif\0\0'), tiff]));
  const text = (keyword: string, body: Uint8Array) =>
    pngChunk('tEXt', concat([latin1(`${keyword}\0`), body]));
  const ztxt = (keyword: string, body: Uint8Array) =>
    pngChunk('zTXt', concat([latin1(`${keyword}\0`), Uint8Array.of(0), deflate(body)]));
  const png = (...before: Uint8Array[]) => makePng({ width: W, height: H }, { before });
  const RAW = 'Raw profile type exif';
  const refused = (detail: string) => ({
    ok: false,
    why: detail === 'png.rawProfilePastItsCap' ? 'tooLarge' : 'unsupported',
    detail,
  });

  it('turns by a raw EXIF profile in tEXt or zTXt, and writes it back as an eXIf', () => {
    for (const chunk of [text, ztxt]) {
      for (let o = 1; o <= 8; o++) {
        const r = cleanImage(png(chunk(RAW, exifText(orientationTiff(o)))));
        expect(r).toMatchObject({ ok: true, orientation: o });
      }
    }
    // After the image data it is never read.
    const late = makePng(
      { width: W, height: H },
      { after: [text(RAW, exifText(orientationTiff(6)))] },
    );
    expect(cleanImage(late)).toMatchObject({ ok: true, orientation: 1 });
  });

  it('refuses a raw EXIF profile and an eXIf that differ, and keeps two that agree', () => {
    const raw6 = text(RAW, exifText(orientationTiff(6)));
    expect(cleanImage(png(raw6, pngChunk('eXIf', orientationTiff(6))))).toMatchObject({
      orientation: 6,
    });
    expect(cleanImage(png(pngChunk('eXIf', orientationTiff(6)), raw6))).toMatchObject({
      orientation: 6,
    });
    for (const exif of [orientationTiff(3), orientationTiff(1), tiffOf([O(6, 4)])]) {
      expect(cleanImage(png(raw6, pngChunk('eXIf', exif)))).toEqual(
        refused('png.twoOrientationsThatDiffer'),
      );
    }
    const none = text(RAW, exifText(tiffOf([O(6, 4)])));
    expect(cleanImage(png(none, pngChunk('eXIf', orientationTiff(6))))).toEqual(
      refused('png.twoOrientationsThatDiffer'),
    );
    expect(cleanImage(png(none, pngChunk('eXIf', tiffOf([O(3, 4)]))))).toMatchObject({
      ok: true,
      orientation: 1,
    });
    // Where neither gives one, the XMP decides.
    const xmp = pngChunk('iTXt', concat([latin1('XML:com.adobe.xmp\0\0\0\0\0'), packet('6')]));
    expect(cleanImage(png(none, xmp))).toEqual(refusedXmp);
  });

  it("applies the EXIF rules to a raw profile's block", () => {
    expect(cleanImage(png(text(RAW, exifText(tiffOf([O(6), O(3)])))))).toEqual(
      refused('exif.secondOrientation'),
    );
  });

  it('refuses a second, another form, another chunk, or a keyword ImageIO only begins with', () => {
    const six = exifText(orientationTiff(6));
    expect(cleanImage(png(text(RAW, six), ztxt(RAW, six)))).toEqual(
      refused('png.secondRawProfile'),
    );
    const xmpRaw = text('Raw profile type xmp', rawText('xmp', packet()));
    expect(cleanImage(png(xmpRaw, xmpRaw))).toEqual(refused('png.secondRawProfile'));
    const other = refused('png.rawProfileOfAnotherForm');
    expect(cleanImage(png(text(`${RAW} `, six)))).toEqual(other);
    expect(cleanImage(png(text(`${RAW}x`, six)))).toEqual(other);
    expect(cleanImage(png(pngChunk('iTXt', concat([latin1(`${RAW}\0\0\0\0\0`), six]))))).toEqual(
      other,
    );
    expect(
      cleanImage(
        png(pngChunk('zTXt', concat([latin1(`${RAW}\0`), Uint8Array.of(1), deflate(six)]))),
      ),
    ).toEqual(other);
    expect(cleanImage(png(text(RAW, rawText('exif', orientationTiff(6)))))).toEqual(other);
    // Siblings ImageIO reads for nothing are dropped as any text is.
    for (const k of ['Raw profile type APP1', 'Raw profile type iptc', 'Raw profile type icc']) {
      expect(cleanImage(png(text(k, six)))).toMatchObject({ ok: true, orientation: 1 });
    }
  });

  it('scans a raw XMP profile as a packet', () => {
    const raw = (p: Uint8Array) => ztxt('Raw profile type xmp', rawText('xmp', p));
    expect(cleanImage(png(raw(packet('6'))))).toEqual(refusedXmp);
    expect(cleanImage(png(raw(packet('1'))))).toMatchObject({ ok: true, orientation: 1 });
    expect(cleanImage(png(raw(packet('6')), pngChunk('eXIf', orientationTiff(3))))).toMatchObject({
      ok: true,
      orientation: 3,
    });
  });

  it('bounds a raw EXIF profile', () => {
    const big = new Uint8Array(MAX_RAW_EXIF + 1);
    expect(cleanImage(png(ztxt(RAW, rawText('exif', big))))).toEqual(
      refused('png.rawProfilePastItsCap'),
    );
  });

  describe('holds all the text a PNG inflates to one allowance', () => {
    const WINDOW = 32 * 1024;
    const pastCap = { ok: false, why: 'tooLarge', detail: 'png.textPastTheInflateCap' };
    const xmpZ = (z: Uint8Array) =>
      pngChunk('iTXt', concat([latin1('XML:com.adobe.xmp\0'), Uint8Array.of(1, 0, 0, 0), z]));
    const zeros = (n: number) => xmpZ(deflate(new Uint8Array(n), 9));
    const kept = { ok: true, orientation: 1 };

    it('one text at the cap is read, a byte past it refused', () => {
      expect(cleanImage(png(zeros(MAX_TEXT_INFLATED)))).toMatchObject(kept);
      expect(cleanImage(png(zeros(MAX_TEXT_INFLATED + 1)))).toEqual(pastCap);
      // One text inflated to the cap is the proof: 8.8 s on a loaded CI runner (#257).
    }, 30_000);

    it('two halves are read, two halves and a byte refused, whatever the kind', () => {
      const half = MAX_TEXT_INFLATED / 2;
      expect(cleanImage(png(zeros(half), zeros(half)))).toMatchObject(kept);
      expect(cleanImage(png(zeros(half), zeros(half + 1)))).toEqual(pastCap);
      // The second stops where the allowance ends, never inflating the whole of itself first.
      expect(cleanImage(png(zeros(half), zeros(2 * MAX_TEXT_INFLATED)))).toEqual(pastCap);
      expect(account.work).toBeLessThan(MAX_TEXT_INFLATED + 2 * WINDOW);
      // The other kinds share the same allowance, filled here with empty packets, each charged its
      // window, rather than megabytes of inflated text: 127 and one more fill it exactly.
      const windows = MAX_TEXT_INFLATED / WINDOW;
      const empties = (n: number) => Array<Uint8Array>(n).fill(zeros(0));
      // A raw XMP profile and an iTXt packet share it.
      const raw = rawText('xmp', packet());
      expect(raw.length).toBeLessThan(WINDOW);
      const rawXmp = ztxt('Raw profile type xmp', raw);
      expect(cleanImage(png(rawXmp, ...empties(windows - 1)))).toMatchObject(kept);
      expect(cleanImage(png(rawXmp, ...empties(windows)))).toEqual(pastCap);
      // So does a raw EXIF profile, turned or not.
      const rawExif = ztxt(RAW, exifText(orientationTiff(6)));
      expect(cleanImage(png(...empties(windows - 1), rawExif))).toMatchObject({
        ok: true,
        orientation: 6,
      });
      expect(cleanImage(png(...empties(windows), rawExif))).toEqual(pastCap);
      // Three files whose two texts reach the cap are the proof: 20.3 s on a loaded CI runner
      // (#257), when every kind was also proven with megabytes of text.
    }, 65_000);

    it('charges each inflate at least its window: 128 run, the 129th is refused', () => {
      const n = MAX_TEXT_INFLATED / WINDOW;
      expect(n).toBe(128);
      const empty = zeros(0);
      expect(cleanImage(png(...Array<Uint8Array>(n).fill(empty)))).toMatchObject(kept);
      expect(cleanImage(png(...Array<Uint8Array>(n + 1).fill(empty)))).toEqual(pastCap);
      // A packet stored, not compressed, is the file's own bytes: never charged.
      const stored = pngChunk('iTXt', concat([latin1('XML:com.adobe.xmp\0\0\0\0\0'), packet()]));
      expect(
        cleanImage(
          png(...Array<Uint8Array>(n).fill(empty), ...Array<Uint8Array>(300).fill(stored)),
        ),
      ).toMatchObject(kept);
    });

    it('charges a broken stream what it wrote, flushed or not', () => {
      // Two windows' worth, the rest of the allowance filled with empty packets, each charged its
      // window: 126 more fill it exactly.
      const empties = (n: number) => Array<Uint8Array>(n).fill(zeros(0));
      // Its checksum wrong: every byte written and read, then the packet fails.
      const whole = deflate(new Uint8Array(2 * WINDOW), 9);
      const wrong = whole.slice();
      wrong[wrong.length - 1] = (wrong[wrong.length - 1] as number) ^ 1;
      expect(cleanImage(png(xmpZ(wrong), ...empties(126)))).toEqual(refusedXmp);
      expect(cleanImage(png(xmpZ(wrong), ...empties(127)))).toEqual(pastCap);
      // Cut short within its third window: its last bytes written, but never handed to the scan,
      // so charged past the two windows it flushed.
      const cut = deflate(new Uint8Array(2 * WINDOW + WINDOW / 2), 9);
      const short = cut.subarray(0, cut.length - 6);
      expect(cleanImage(png(xmpZ(short), ...empties(125)))).toEqual(refusedXmp);
      expect(cleanImage(png(xmpZ(short), ...empties(126)))).toEqual(pastCap);
    });

    it("the review's file: 32 packets of n, each inflating to 16 MiB, refused at the first", () => {
      const n = xmpZ(deflate(new Uint8Array(16 * 1024 * 1024).fill(0x6e), 9));
      expect(cleanImage(png(...Array<Uint8Array>(32).fill(n)))).toEqual(pastCap);
      // Scanning the first packet's n to the cap is the work: 11.4 s on a loaded CI runner (#257),
      // 19.1 s in a full local run.
    }, 60_000);
  });
});

describe('the EXIF resolution, whose pixel shape ImageIO shows a JPEG, a PNG and a WebP in', () => {
  type Rational = readonly [number, number];
  /** IFD0 with XResolution and YResolution (each a RATIONAL, or `type`/`count` otherwise). */
  const resTiff = (
    x: Rational | null,
    y: Rational | null,
    o: { type?: number; count?: number; le?: boolean; past?: boolean } = {},
  ) => {
    const le = o.le ?? false;
    const w16 = (v: number) => (le ? Uint8Array.of(v & 0xff, v >> 8) : be16(v));
    const w32 = (v: number) =>
      le ? Uint8Array.of(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24) : be32(v);
    const named = [
      [0x11a, x],
      [0x11b, y],
    ].filter(([, v]) => v !== null) as [number, Rational][];
    const data = 8 + 2 + 12 * named.length + 4;
    return concat([
      latin1(le ? 'II' : 'MM'),
      w16(42),
      w32(8),
      w16(named.length),
      ...named.map(([tag], k) =>
        concat([w16(tag), w16(o.type ?? 5), w32(o.count ?? 1), w32(o.past ? 4000 : data + 8 * k)]),
      ),
      w32(0),
      ...named.map(([, [n, d]]) => concat([w32(n), w32(d)])),
    ]);
  };
  const jfif = (units: number, x: number, y: number) =>
    seg(0xe0, concat([latin1('JFIF\0'), Uint8Array.of(1, 1, units), be16(x), be16(y), be16(0)]));
  const exifSeg = (tiff: Uint8Array) => seg(0xe1, concat([latin1('Exif\0\0'), tiff]));
  const phys = (x: number, y: number, unit: number) =>
    pngChunk('pHYs', concat([be32(x), be32(y), Uint8Array.of(unit)]));
  const refused = {
    ok: false,
    why: 'unsupported',
    detail: 'exif.resolutionImageIoShowsOtherwise',
  };
  const other = [
    resTiff([72, 1], [144, 1]),
    resTiff([72, 1], null),
    resTiff(null, [72, 1]),
    resTiff([72, 1], [72, 0]),
    // Both denominators 0: equal as cross products, but no resolution ImageIO is known to show.
    resTiff([72, 0], [72, 0]),
    resTiff([72, 1], [72, 1], { type: 3 }),
    resTiff([72, 1], [72, 1], { count: 2 }),
    resTiff([72, 1], [72, 1], { past: true }),
    resTiff([72, 1], [144, 1], { le: true }),
  ];
  // A third resolution entry, X again after X and Y, all three equal: no shape ImageIO is known to
  // show, so not square.
  const third = concat([
    latin1('MM'),
    be16(42),
    be32(8),
    be16(3),
    ...[0x11a, 0x11b, 0x11a].map((tag) => concat([be16(tag), be16(5), be32(1), be32(50)])),
    be32(0),
    be32(72),
    be32(1),
  ]);
  other.push(third);
  const square = [resTiff([72, 1], [72, 1]), resTiff([72, 1], [144, 2], { le: true })];

  it('refuses one the cleaned file would show square, and keeps a square one', () => {
    // A WebP's announced EXIF resolution is shown too (the ninth review; probed: 72 by 144 halved
    // its height): refused alike, as the cleaned file shows the bitstream's square pixels.
    for (const carry of [carriers.jpeg, carriers.png, carriers.webp]) {
      for (const tiff of other) expect(cleanImage(carry(tiff))).toEqual(refused);
      for (const tiff of square) expect(cleanImage(carry(tiff))).toMatchObject({ ok: true });
    }
  });

  it('refuses a square one over a JFIF density or pHYs of another shape, which the cleaned file keeps', () => {
    const jpeg = (head: Uint8Array[]) => cleanImage(withSegments(JPEG, { head }));
    const square72 = resTiff([72, 1], [72, 1]);
    expect(jpeg([jfif(1, 72, 144), exifSeg(square72)])).toEqual(refused);
    expect(jpeg([jfif(2, 28, 57), exifSeg(square72)])).toEqual(refused);
    // A density of no unit ImageIO ignores; with no EXIF resolution the density stands alone.
    expect(jpeg([jfif(0, 1, 2), exifSeg(square72)])).toMatchObject({ ok: true });
    expect(jpeg([jfif(1, 300, 300), exifSeg(square72)])).toMatchObject({ ok: true });
    expect(jpeg([jfif(1, 72, 144), exifSeg(orientationTiff(6))])).toMatchObject({ ok: true });
    const png = (before: Uint8Array[]) => cleanImage(makePng({ width: W, height: H }, { before }));
    expect(png([pngChunk('eXIf', square72), phys(2835, 5670, 1)])).toEqual(refused);
    expect(png([pngChunk('eXIf', square72), phys(1, 2, 0)])).toMatchObject({ ok: true });
    expect(png([pngChunk('eXIf', square72), phys(2835, 2835, 1)])).toMatchObject({ ok: true });
    expect(png([phys(2835, 5670, 1)])).toMatchObject({ ok: true });
  });

  it("reads a PNG's raw EXIF profile's resolution too", () => {
    const body = rawText('exif', concat([latin1('Exif\0\0'), resTiff([72, 1], [144, 1])]));
    const chunk = pngChunk('tEXt', concat([latin1('Raw profile type exif\0'), body]));
    expect(cleanImage(makePng({ width: W, height: H }, { before: [chunk] }))).toEqual(refused);
  });
});

describe('the XMP resolution, whose pixel shape ImageIO shows where EXIF gives none', () => {
  const RDF = 'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"';
  /** A packet whose description holds these attributes, then these elements. */
  const res = (attributes: string, elements = '') =>
    latin1(
      `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF ${RDF}><rdf:Description rdf:about="" ${NS} ${attributes}>${elements}</rdf:Description></rdf:RDF></x:xmpmeta>`,
    );
  const attr = (x: string, y: string) => res(`tiff:XResolution="${x}" tiff:YResolution="${y}"`);
  const elem = (x: string, y: string) =>
    res(
      '',
      `<tiff:XResolution>${x}</tiff:XResolution>\n  <tiff:YResolution>${y}</tiff:YResolution>`,
    );
  const carriers = {
    jpeg: (...ps: Uint8Array[]) =>
      cleanImage(
        withSegments(JPEG, { head: ps.map((p) => seg(0xe1, concat([latin1(XMP_SIG), p]))) }),
      ),
    png: (...ps: Uint8Array[]) =>
      cleanImage(
        makePng(
          { width: W, height: H },
          {
            before: ps.map((p) =>
              pngChunk(
                'iTXt',
                concat([latin1('XML:com.adobe.xmp\0'), Uint8Array.of(0, 0, 0, 0), p]),
              ),
            ),
          },
        ),
      ),
    webp: (p: Uint8Array) =>
      cleanImage(makeWebp([riffChunk('VP8X', vp8xPayload(0x04, W, H)), VP8, riffChunk('XMP ', p)])),
  };

  it('keeps a square pair in the exact forms the honest files write, under any prefix, and refuses every other', () => {
    const square = [
      attr('72/1', '72/1'),
      attr('300/1', '300/1'),
      attr('72/1', '144/2'),
      attr('72', '72/1'),
      elem('720000/10000', '720000/10000'),
      elem('1800000/10000', '1800000/10000'),
      // Any prefix, none included: one can be bound to TIFF's namespace, and a square pair shows alike.
      res('exif:XResolution="72/1" exif:YResolution="72/1"'),
      res('', '<exif:XResolution>300</exif:XResolution><exif:YResolution>300</exif:YResolution>'),
      res('XResolution="72" YResolution="72"'),
      res('', '<XResolution>72</XResolution><YResolution>72</YResolution>'),
      res(
        '',
        `<${'p'.repeat(32)}:XResolution>72</${'p'.repeat(32)}:XResolution><a.b-c_1:YResolution>72</a.b-c_1:YResolution>`,
      ),
      // Names after a letter are other tags: `FocalPlaneXResolution` is no resolution ImageIO shows.
      res('exif:FocalPlaneXResolution="3000/1" exif:FocalPlaneYResolution="1000/1"'),
    ];
    const other = [
      attr('72/1', '144/1'),
      elem('72/1', '144/1'),
      attr('72/1', '0/1'),
      attr('72/0', '72/0'),
      attr('0/1', '0/1'),
      res('t:XResolution="72/1" t:YResolution="144/1" xmlns:t="http://ns.adobe.com/tiff/1.0/"'),
      res('exif:XResolution="72/1" exif:YResolution="144/1"'),
    ];
    const unsure = [
      attr('72.0', '72.0'),
      // A `.` is no separator: read as one, 72.2 and 144.4 would both be 36.
      attr('72.2', '144.4'),
      attr(' 72/1', '72/1'),
      attr('72/1 ', '72/1'),
      attr('+72/1', '72/1'),
      attr('72/1/1', '72/1'),
      attr('12345678901/1', '12345678901/1'),
      res("tiff:XResolution='72/1' tiff:YResolution='72/1'"),
      res('tiff:XResolution = "72/1" tiff:YResolution="72/1"'),
      res(
        '',
        '<tiff:XResolution>72/1</tiff:XResolution ><tiff:YResolution>72/1</tiff:YResolution>',
      ),
      // One axis alone, or more of one than the other, in a packet.
      res('tiff:XResolution="72/1"'),
      res('tiff:XResolution="72/1" tiff:YResolution="72/1" tiff:YResolution="72/1"'),
      // An element whose tags' prefixes differ, or whose prefix runs past 32 bytes.
      res('', '<a:XResolution>72</b:XResolution><a:YResolution>72</a:YResolution>'),
      res(
        '',
        `<${'p'.repeat(33)}:XResolution>72</${'p'.repeat(33)}:XResolution><p:YResolution>72</p:YResolution>`,
      ),
      res('', '<:XResolution>72</:XResolution><p:YResolution>72</p:YResolution>'),
      res('', '<p:XResolution>72<p:XResolution><p:YResolution>72</p:YResolution>'),
      res('', '<tiff:XResolution><![CDATA[72/1]]></tiff:XResolution>'),
      res('XResolution="72/1"'),
      // A name in UTF-16, never decoded: ImageIO reads such a packet's resolution, so it's unproven.
      Uint8Array.from(
        [...'XResolution="72" YResolution="72"'].flatMap((c) => [c.charCodeAt(0), 0]),
      ),
      Uint8Array.from([...'YResolution'].flatMap((c) => [0, c.charCodeAt(0)])),
    ];
    for (const [format, carry] of Object.entries(carriers)) {
      for (const p of square) expect(carry(p), format).toMatchObject({ ok: true });
      for (const p of [...other, ...unsure]) expect(carry(p), format).toEqual(refusedShape);
      // A markup declaration could spell either name: refused, for the orientation first.
      const declared = latin1('<!DOCTYPE x [<!ENTITY r "XResolution">]><x/>');
      expect(carry(declared), format).toEqual(refusedXmp);
      // In UTF-16 too, which ImageIO reads in a JPEG and a WebP, and whose entities it expands
      // (probed: the name spelled `XRes&#111;lution` inside one halved the height): kept until the
      // pre-PR review.
      const text =
        '<!DOCTYPE x [<!ENTITY r "<tiff:XRes&#111;lution>72/1</tiff:XRes&#111;lution>">]>&r;';
      for (const le of [true, false]) {
        const wide = Uint8Array.from(
          [...text].flatMap((c) => (le ? [c.charCodeAt(0), 0] : [0, c.charCodeAt(0)])),
        );
        expect(carry(wide), `${format} ${le}`).toEqual(refusedXmp);
      }
    }
  });

  it('reads the packets together: two that differ are refused, wherever each stands', () => {
    expect(carriers.jpeg(attr('72/1', '72/1'), attr('144/1', '144/1'))).toEqual(refusedShape);
    expect(carriers.png(attr('72/1', '72/1'), elem('72/1', '72/1'))).toMatchObject({ ok: true });
    // A name split across two packets is no name, and neither half is read as one.
    expect(carriers.jpeg(latin1('XRes'), latin1('olution'))).toMatchObject({ ok: true });
  });

  it('refuses a square one over a JFIF density or pHYs of another shape, which the cleaned file keeps', () => {
    const square = seg(0xe1, concat([latin1(XMP_SIG), attr('72/1', '72/1')]));
    const jfif = (x: number, y: number) =>
      seg(0xe0, concat([latin1('JFIF\0'), Uint8Array.of(1, 1, 1), be16(x), be16(y), be16(0)]));
    const jpeg = (head: Uint8Array[]) => cleanImage(withSegments(JPEG, { head }));
    expect(jpeg([jfif(72, 144), square])).toEqual(refusedShape);
    expect(jpeg([jfif(300, 300), square])).toMatchObject({ ok: true });
    const phys = (x: number, y: number) =>
      pngChunk('pHYs', concat([be32(x), be32(y), Uint8Array.of(1)]));
    const itxt = pngChunk(
      'iTXt',
      concat([latin1('XML:com.adobe.xmp\0'), Uint8Array.of(0, 0, 0, 0), attr('72/1', '72/1')]),
    );
    const png = (before: Uint8Array[]) => cleanImage(makePng({ width: W, height: H }, { before }));
    expect(png([itxt, phys(2835, 5670)])).toEqual(refusedShape);
    expect(png([itxt, phys(2835, 2835)])).toMatchObject({ ok: true });
  });

  it('refuses a resolution beside an EXIF orientation, which no longer leaves the XMP unread', () => {
    const exif = seg(0xe1, concat([latin1('Exif\0\0'), orientationTiff(6)]));
    const xmp = seg(0xe1, concat([latin1(XMP_SIG), attr('72/1', '144/1')]));
    expect(cleanImage(withSegments(JPEG, { head: [exif, xmp] }))).toEqual(refusedShape);
  });
});
