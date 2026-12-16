import { describe, expect, it } from 'vitest';
import { concat, latin1, le32 } from './bytes';
import { cleanImage, verifyCleanImage } from './index';
import { orientationTiff, readTiffOrientation } from './orientation';
import { makeWebp, riffChunk, vp8, vp8l, vp8xPayload } from './testing/containerMakers';
import {
  GPS_RATIONAL,
  holdsToken,
  indexOf,
  makeIcc,
  makeToken,
  plantedTiff,
  plantedXmp,
} from './testing/plant';
import { cleanWebp, verifyWebp } from './webp';

const TOKEN = makeToken(3);
const W = 30;
const H = 20;
const ICC = 0x20;
const ALPHA = 0x10;
const EXIF = 0x08;
const XMP = 0x04;
const lossy = riffChunk('VP8 ', vp8(W, H));
const lossless = riffChunk('VP8L', vp8l(W, H, true));
const alph = riffChunk('ALPH', concat([Uint8Array.of(0x01), new Uint8Array(40).fill(7)]));
const exif = (o: number, prefix = false) =>
  riffChunk(
    'EXIF',
    concat([prefix ? latin1('Exif\0\0') : new Uint8Array(0), plantedTiff(o, TOKEN, o % 2 === 0)]),
  );
const xmp = riffChunk('XMP ', latin1(plantedXmp(TOKEN)));
const iccp = riffChunk('ICCP', makeIcc({ token: TOKEN }));
const ext = (flags: number, ...rest: Uint8Array[]) =>
  makeWebp([riffChunk('VP8X', vp8xPayload(flags, W, H)), ...rest]);

/** The image's own chunk payload in a WebP: what the cleaner must keep byte for byte. */
function picture(b: Uint8Array): Uint8Array {
  for (const tag of ['VP8 ', 'VP8L']) {
    const at = indexOf(b, latin1(tag));
    if (at > 0) {
      const size =
        (b[at + 4] as number) | ((b[at + 5] as number) << 8) | ((b[at + 6] as number) << 16);
      return b.subarray(at + 8, at + 8 + size);
    }
  }
  return new Uint8Array(0);
}

const CARRIERS: Record<string, Uint8Array> = {
  'EXIF (GPS)': ext(EXIF, lossy, exif(1)),
  'EXIF with its Exif prefix': ext(EXIF, lossy, exif(1, true)),
  XMP: ext(XMP, lossy, xmp),
  'both, lossless': ext(EXIF | XMP | ALPHA, lossless, exif(1), xmp),
  'a color profile’s words and header': ext(ICC, iccp, lossy),
  'C2PA and unknown chunks': ext(
    0,
    lossy,
    riffChunk('C2PA', latin1(TOKEN)),
    riffChunk('abcd', latin1(TOKEN)),
  ),
  'bytes after the RIFF': makeWebp([lossy], concat([latin1(TOKEN), new Uint8Array(9)])),
  'a lossy image with alpha': ext(ALPHA | EXIF, alph, lossy, exif(6)),
  'reserved flag bits': ext(0xc1 | EXIF, lossy, exif(1)),
};

describe('cleanWebp: every carrier is removed', () => {
  for (const [name, b] of Object.entries(CARRIERS)) {
    it(name, () => {
      expect(holdsToken(b, TOKEN)).toBe(true);
      // The verifier, on the file as it was sent (never the cleaner's output): refused.
      expect(verifyWebp(b)).not.toBeNull();
      const r = cleanImage(b);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(holdsToken(r.bytes, TOKEN)).toBe(false);
      expect(indexOf(r.bytes, GPS_RATIONAL)).toBe(-1);
      expect(picture(r.bytes)).toEqual(picture(b));
      expect([r.width, r.height]).toEqual([W, H]);
      expect(verifyCleanImage('webp', r.bytes)).toBeNull();
    });
  }
});

describe('cleanWebp: what it keeps and rebuilds', () => {
  it('a simple file cleans to itself', () => {
    for (const c of [lossy, lossless]) {
      const b = makeWebp([c]);
      expect(cleanWebp(b).bytes).toEqual(b);
    }
  });

  it('keeps a lossy image’s alpha and says so; a lossless image’s alpha flag stays as it was', () => {
    const r = cleanWebp(ext(ALPHA, alph, lossy));
    expect(r.bytes[20]).toBe(ALPHA);
    expect(indexOf(r.bytes, latin1('ALPH'))).toBeGreaterThan(0);
    expect(cleanWebp(ext(ALPHA, lossless)).bytes[20]).toBe(ALPHA);
    expect(cleanWebp(ext(0, lossless)).bytes[20]).toBe(0);
    // A second ALPH before the image is refused: libwebp draws by the last, ImageIO refuses it.
    expect(() => cleanWebp(ext(ALPHA, alph, alph, lossy))).toThrow('a second alpha chunk');
    // An ALPH after the image, or with a lossless image, is dropped.
    expect(indexOf(cleanWebp(ext(ALPHA, lossy, alph)).bytes, latin1('ALPH'))).toBe(-1);
    expect(indexOf(cleanWebp(ext(ALPHA, alph, lossless)).bytes, latin1('ALPH'))).toBe(-1);
  });

  it('rebuilds the profile and drops one it can’t', () => {
    const r = cleanWebp(ext(ICC, iccp, lossy));
    expect(indexOf(r.bytes, latin1('Color profile'))).toBeGreaterThan(0);
    expect(r.bytes[20]).toBe(ICC);
    const lab = cleanWebp(
      ext(ICC, riffChunk('ICCP', makeIcc({ token: TOKEN, pcs: 'Lab ' })), lossy),
    );
    expect(indexOf(lab.bytes, latin1('ICCP'))).toBe(-1);
    expect(lab.bytes[20]).toBe(0);
  });

  it('reads the first of two profiles, and passes the second over unread', () => {
    const other = riffChunk('ICCP', makeIcc({ token: TOKEN, curve: { points: 16 } }));
    const first = cleanWebp(ext(ICC, iccp, lossy)).bytes;
    expect(cleanWebp(ext(ICC, other, lossy)).bytes).not.toEqual(first);
    expect(cleanWebp(ext(ICC, iccp, other, lossy)).bytes).toEqual(first);
    // A first the rebuild drops is still the one read: the second doesn't stand in for it.
    const lab = riffChunk('ICCP', makeIcc({ token: TOKEN, pcs: 'Lab ' }));
    expect(cleanWebp(ext(ICC, lab, iccp, lossy)).bytes).toEqual(cleanWebp(ext(0, lossy)).bytes);
  });

  it('reads a profile or EXIF only when the header announces it, as ImageIO does', () => {
    // Unannounced, each is dropped unread: no profile, no orientation, no facts.
    const plain = cleanWebp(ext(0, lossy));
    for (const b of [
      ext(0, iccp, lossy),
      ext(0, lossy, exif(6)),
      ext(ALPHA, alph, lossy, exif(6)),
    ]) {
      const r = cleanWebp(b);
      expect(r.orientation).toBe(1);
      expect(r.exif).toBeNull();
      expect(indexOf(r.bytes, latin1('ICCP'))).toBe(-1);
      expect(indexOf(r.bytes, latin1('EXIF'))).toBe(-1);
    }
    expect(cleanWebp(ext(0, iccp, lossy)).bytes).toEqual(plain.bytes);
    expect(cleanWebp(ext(0, lossy, exif(6))).bytes).toEqual(plain.bytes);
    // Announced, each is read.
    expect(cleanWebp(ext(ICC, iccp, lossy)).bytes[20]).toBe(ICC);
    const turned = cleanWebp(ext(EXIF, lossy, exif(6)));
    expect([turned.orientation, turned.exif === null]).toEqual([6, false]);
    // One flag announces its own chunk alone.
    expect(cleanWebp(ext(EXIF, iccp, lossy, exif(6))).bytes[20]).toBe(EXIF);
    expect(cleanWebp(ext(ICC | XMP, iccp, lossy, exif(6), xmp)).orientation).toBe(1);
  });

  it('refuses a profile after the image, which ImageIO refuses the file for', () => {
    expect(() => cleanWebp(ext(ICC, lossy, iccp))).toThrow('a profile after the image');
    expect(() => cleanWebp(ext(0, lossy, iccp))).toThrow('a profile after the image');
    expect(cleanImage(ext(ICC, lossy, iccp))).toMatchObject({
      why: 'malformed',
      detail: 'webp.profileAfterTheImage',
    });
  });

  for (let o = 1; o <= 8; o++) {
    it(`carries orientation ${o} forward in a fresh EXIF, and nothing else`, () => {
      const r = cleanImage(ext(EXIF, lossy, exif(o), exif(3)));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const at = indexOf(r.bytes, latin1('EXIF'));
      if (o === 1) expect(at).toBe(-1);
      else {
        expect(r.bytes.subarray(at, at + 34)).toEqual(riffChunk('EXIF', orientationTiff(o)));
        expect(readTiffOrientation(r.bytes.subarray(at + 8, at + 34))).toBe(o);
        expect(r.bytes[20]).toBe(EXIF);
      }
    });
  }
});

describe('cleanWebp: what it refuses', () => {
  it('an animation is not an image it keeps', () => {
    expect(
      cleanImage(
        ext(
          0x02,
          riffChunk('ANIM', new Uint8Array(6)),
          riffChunk('ANMF', concat([new Uint8Array(16), lossy])),
        ),
      ),
    ).toMatchObject({ ok: false, why: 'unsupported' });
    expect(cleanImage(ext(0, lossy, riffChunk('ANMF', new Uint8Array(16))))).toMatchObject({
      ok: false,
      why: 'unsupported',
    });
    expect(cleanImage(ext(0, riffChunk('ANIM', new Uint8Array(6)), lossy))).toMatchObject({
      ok: false,
      why: 'unsupported',
    });
  });

  it('metadata announced but not there is damage: a length may have swallowed it', () => {
    expect(cleanImage(ext(EXIF, lossy))).toMatchObject({ ok: false, why: 'malformed' });
    expect(cleanImage(ext(XMP, lossy))).toMatchObject({ ok: false, why: 'malformed' });
  });

  it('damage is malformed', () => {
    const cases = [
      ext(0), // no image
      ext(0, lossy, lossy), // two images
      makeWebp([riffChunk('VP8X', vp8xPayload(0, W + 1, H)), lossy]), // canvas
      makeWebp([riffChunk('VP8X', new Uint8Array(9)), lossy]), // VP8X size
      makeWebp([riffChunk('VP8X', new Uint8Array(0)), lossy]), // VP8X empty: no flags to read
      makeWebp([riffChunk('JUNK', new Uint8Array(4)), lossy]), // first chunk
      makeWebp([lossy]).subarray(0, 30), // RIFF past the file
      concat([latin1('RIFF'), le32(8), latin1('WEBP'), latin1('VP8 ')]), // too small
      makeWebp([riffChunk('VP8 ', vp8(W, H).subarray(0, 8))]), // VP8 header
      makeWebp([riffChunk('VP8 ', concat([Uint8Array.of(0x11, 0, 0), vp8(W, H).subarray(3)]))]), // not a key frame
      makeWebp([
        riffChunk(
          'VP8 ',
          concat([vp8(W, H).subarray(0, 3), Uint8Array.of(0, 1, 0x2a), vp8(W, H).subarray(6)]),
        ),
      ]), // start code
      makeWebp([riffChunk('VP8 ', vp8(0, H))]), // zero size
      makeWebp([riffChunk('VP8L', concat([Uint8Array.of(0x2e), vp8l(W, H).subarray(1)]))]), // VP8L signature
      makeWebp([riffChunk('VP8L', concat([Uint8Array.of(0x2f, 0, 0, 0, 0x20)]))]), // VP8L version
      ext(ALPHA, riffChunk('ALPH', Uint8Array.of(0xc0)), lossy), // ALPH header
      concat([latin1('RIFF'), le32(100), latin1('WEBP'), latin1('VP8 '), le32(1000)]), // chunk past the RIFF
      concat([latin1('RIFF'), le32(10), latin1('WEBP'), latin1('VP8 ')]),
    ];
    for (const b of cases) expect(cleanImage(b)).toMatchObject({ ok: false, why: 'malformed' });
  });
});

describe('verifyWebp: the grammar of a cleaned file, and nothing else', () => {
  const full = cleanWebp(ext(ICC | ALPHA | EXIF, iccp, alph, lossy, exif(6))).bytes;
  const simple = makeWebp([lossy]);
  const riff = (chunks: Uint8Array[], extra?: Uint8Array) => makeWebp(chunks, extra);
  const vp8xOf = (flags: number) => riffChunk('VP8X', vp8xPayload(flags, W, H));
  const cleanIcc = riffChunk(
    'ICCP',
    cleanWebp(ext(ICC, iccp, lossy)).bytes.subarray(
      38,
      38 + ((full[34] as number) | ((full[35] as number) << 8)),
    ),
  );

  it('accepts what the cleaner wrote', () => {
    expect(verifyWebp(full)).toBeNull();
    expect(verifyWebp(simple)).toBeNull();
    expect(verifyWebp(riff([vp8xOf(ICC), cleanIcc, lossy]))).toBeNull();
  });

  const REFUSED: Record<string, Uint8Array> = {
    'a RIFF size that isn’t the file': concat([full, Uint8Array.of(0, 0)]),
    'a simple file with a second chunk': riff([lossy, riffChunk('EXIF', orientationTiff(6))]),
    'an XMP flag': riff([vp8xOf(XMP), lossy]),
    'reserved flag bits': riff([vp8xOf(0x01), lossy]),
    'reserved VP8X bytes': riff([
      riffChunk('VP8X', concat([Uint8Array.of(0, 1), vp8xPayload(0, W, H).subarray(2)])),
      lossy,
    ]),
    'an unknown chunk': riff([vp8xOf(0), lossy, riffChunk('abcd', new Uint8Array(2))]),
    'an XMP chunk': riff([vp8xOf(0), lossy, xmp]),
    'an EXIF other than the orientation': riff([vp8xOf(EXIF), lossy, exif(6)]),
    'an EXIF with no flag': riff([vp8xOf(0), lossy, riffChunk('EXIF', orientationTiff(6))]),
    'a flag with no chunk': riff([vp8xOf(EXIF), lossy]),
    'chunks out of order': riff([
      vp8xOf(EXIF | ICC),
      lossy,
      riffChunk('EXIF', orientationTiff(6)),
      cleanIcc,
    ]),
    'a profile not rebuilt': riff([vp8xOf(ICC), iccp, lossy]),
    'alpha with no flag': riff([vp8xOf(0), alph, lossy]),
    'an alpha flag with no alpha': riff([vp8xOf(ALPHA), lossy]),
    'alpha with a lossless image': riff([vp8xOf(ALPHA), alph, lossless]),
    'a bad alpha header': riff([vp8xOf(ALPHA), riffChunk('ALPH', Uint8Array.of(0x40)), lossy]),
    'a canvas that isn’t the image': riff([riffChunk('VP8X', vp8xPayload(0, W, H + 1)), lossy]),
    'a non-zero pad byte': (() => {
      const odd = riff([riffChunk('VP8 ', vp8(W, H, 5, 201))]);
      const c = odd.slice();
      c[c.length - 1] = 1;
      return c;
    })(),
    'no image': riff([vp8xOf(0)]),
    'a short VP8X': riff([riffChunk('VP8X', new Uint8Array(4)), lossy]),
    'no chunks': riff([]),
    'not a WebP': latin1('RIFF\0\0\0\0WAVEfmt '),
  };
  /** The rule each one breaks: a loosened rule changes the answer, so a test fails. */
  const RULE: Record<string, string> = {
    'a RIFF size that isn’t the file': 'RIFF size is not the file',
    'a bad alpha header': 'ALPH header',
    'a canvas that isn’t the image': 'canvas size',
    'a flag with no chunk': 'chunks a cleaned file never holds',
    'a non-zero pad byte': 'pad byte',
    'a profile not rebuilt': 'ICCP',
    'a short VP8X': 'VP8X',
    'a simple file with a second chunk': 'a simple file holds one chunk',
    'alpha with a lossless image': 'chunks a cleaned file never holds',
    'alpha with no flag': 'alpha flag',
    'an EXIF other than the orientation': 'EXIF other than orientation',
    'an EXIF with no flag': 'chunks a cleaned file never holds',
    'an XMP chunk': 'chunks a cleaned file never holds',
    'an XMP flag': 'VP8X flags',
    'an alpha flag with no alpha': 'alpha flag',
    'an unknown chunk': 'chunks a cleaned file never holds',
    'chunks out of order': 'chunk order',
    'no chunks': 'empty',
    'no image': 'no image',
    'not a WebP': 'webp signature',
    'reserved VP8X bytes': 'VP8X flags',
    'reserved flag bits': 'VP8X flags',
  };
  for (const [name, b] of Object.entries(REFUSED)) {
    it(`refuses ${name}`, () =>
      expect(verifyWebp(b)).toBe(RULE[name] ?? 'a rule named for this case'));
  }
});

describe('cleanWebp: a near miss of a known FourCC is refused where the exact one is read', () => {
  const near = 'a near-miss chunk FourCC';
  const data = new Uint8Array(12);
  // Each known FourCC, the flag that announces it (0 for one read always), and near misses of it.
  const NEAR: [string, number, string[]][] = [
    ['VP8 ', 0, ['vp8 ', 'VP8\0', 'Vp8\0']],
    ['VP8L', 0, ['vp8l', 'Vp8L', 'VP8l']],
    ['VP8X', 0, ['vp8x', 'VP8x']],
    ['ALPH', 0, ['alph', 'Alph', 'ALP ', 'ALP\0']],
    ['ANIM', 0, ['anim', 'ANI ', 'ANI\0']],
    ['ANMF', 0, ['anmf', 'ANMf', 'ANM ']],
    ['ICCP', ICC, ['iccp', 'ICC ', 'ICCp', 'ICC\0', 'Iccp']],
    ['EXIF', EXIF, ['exif', 'Exif', 'EXI ', 'EXIf']],
    ['XMP ', XMP, ['xmp ', 'XMP\0', 'Xmp\0', 'XMP\0']],
  ];
  for (const [known, flag, misses] of NEAR) {
    it(`${JSON.stringify(known)}: ${misses.map((m) => JSON.stringify(m)).join(', ')}`, () => {
      // The exact chunk the file needs where a test puts its near miss beside it.
      const need = flag === EXIF ? [exif(1)] : flag === XMP ? [xmp] : [];
      for (const miss of misses) {
        const b = ext(flag, lossy, riffChunk(miss, data), ...need);
        expect(() => cleanWebp(b)).toThrow(near);
        expect(() =>
          cleanWebp(ext(flag | EXIF, riffChunk(miss, data), lossy, exif(1), ...need)),
        ).toThrow(near);
        if (flag !== 0) {
          // Unannounced, ImageIO reads not even the exact chunk: dropped, as any unknown chunk.
          expect(cleanImage(ext(0, lossy, riffChunk(miss, data)))).toMatchObject({ ok: true });
        }
      }
    });
  }

  it('in a simple file too, and the reviews’ probes; a FourCC of two letters in common is no near miss', () => {
    expect(() => cleanWebp(makeWebp([lossy, riffChunk('vp8x', data)]))).toThrow(near);
    expect(() => cleanWebp(makeWebp([lossy, riffChunk('ALPh', data)]))).toThrow(near);
    expect(cleanImage(ext(EXIF, lossy, exif(1), riffChunk('exif', data)))).toMatchObject({
      ok: false,
      why: 'malformed',
      detail: 'webp.nearMissChunkFourcc',
    });
    for (const code of ['AN  ', 'EX\0\0', 'XM  ', 'C2PA', 'abcd', 'VP9 ', 'IC\0\0']) {
      expect(
        cleanImage(ext(ICC | EXIF, iccp, lossy, exif(1), riffChunk(code, data))),
      ).toMatchObject({
        ok: true,
      });
    }
  });

  it('an unannounced EXIF’s resolution is no matter: ImageIO reads none of it', () => {
    const tall = concat([
      latin1('MM'),
      Uint8Array.of(0, 42, 0, 0, 0, 8, 0, 2),
      Uint8Array.of(1, 0x1a, 0, 5, 0, 0, 0, 1, 0, 0, 0, 38),
      Uint8Array.of(1, 0x1b, 0, 5, 0, 0, 0, 1, 0, 0, 0, 46),
      new Uint8Array(4),
      Uint8Array.of(0, 0, 0, 72, 0, 0, 0, 1, 0, 0, 0, 144, 0, 0, 0, 1),
    ]);
    expect(cleanImage(ext(0, lossy, riffChunk('EXIF', tall)))).toMatchObject({ ok: true });
    expect(cleanImage(ext(EXIF, lossy, riffChunk('EXIF', tall)))).toMatchObject({
      ok: false,
      detail: 'exif.resolutionImageIoShowsOtherwise',
    });
  });
});
