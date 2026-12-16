/**
 * **Files real encoders wrote, cleaned** (`testing/fixtures/`, whose README says how each was made):
 * Apple's ImageIO for the JPEGs, the PNG and the HEICs, and `cwebp` for the WebPs, each planted with
 * GPS, EXIF, TIFF, IPTC and XMP values spelled `PLANTED-…` and an embedded thumbnail. The makers in
 * `testing/` write files by the format's book; these are what a phone or a desktop actually sends.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cleanImage, type KeptImageType, verifyCleanImage } from './index';
import { imageSegments } from './testing/jpegMaker';
import { indexOf } from './testing/plant';

const read = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./testing/fixtures/${name}`, import.meta.url)));
const has = (b: Uint8Array, s: string) =>
  indexOf(
    b,
    Uint8Array.from(s, (c) => c.charCodeAt(0)),
  ) !== -1;
const SOI = Uint8Array.of(0xff, 0xd8, 0xff);

function count(b: Uint8Array, needle: Uint8Array): number {
  let k = 0;
  for (let at = indexOf(b, needle); at !== -1; at = indexOf(b, needle, at + 1)) k++;
  return k;
}

/**
 * **The GPS latitude and longitude as the file stores them**: the 24 bytes of each (three
 * rationals), read from every TIFF block in `b` whose first directory points at a GPS one. What a
 * cleaned file must not hold anywhere.
 */
function gpsValues(b: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let t = 0; t + 8 <= b.length; t++) {
    const le = b[t] === 0x49 && b[t + 1] === 0x49 && b[t + 2] === 0x2a && b[t + 3] === 0;
    const be = b[t] === 0x4d && b[t + 1] === 0x4d && b[t + 2] === 0 && b[t + 3] === 0x2a;
    if (!le && !be) continue;
    const tiff = b.subarray(t);
    const u16 = (i: number) =>
      le
        ? (tiff[i] as number) | ((tiff[i + 1] as number) << 8)
        : ((tiff[i] as number) << 8) | (tiff[i + 1] as number);
    const u32 = (i: number) => (le ? u16(i) + u16(i + 2) * 65536 : u16(i) * 65536 + u16(i + 2));
    const entries = (ifd: number) => {
      const n = u16(ifd);
      const list: { tag: number; value: number }[] = [];
      for (let k = 0; k < n && k < 500 && ifd + 14 + 12 * k <= tiff.length; k++) {
        list.push({ tag: u16(ifd + 2 + 12 * k), value: u32(ifd + 2 + 12 * k + 8) });
      }
      return list;
    };
    const gps = entries(u32(4)).find((e) => e.tag === 0x8825);
    if (gps === undefined || gps.value + 2 > tiff.length) continue;
    for (const e of entries(gps.value)) {
      if ((e.tag === 2 || e.tag === 4) && e.value + 24 <= tiff.length) {
        out.push(tiff.slice(e.value, e.value + 24));
      }
    }
  }
  return out;
}

const FIXTURES: { name: string; type: KeptImageType; orientation: number }[] = [
  { name: 'jpeg-baseline-o1.jpg', type: 'jpeg', orientation: 1 },
  { name: 'jpeg-progressive-o6.jpg', type: 'jpeg', orientation: 6 },
  { name: 'png-o6.png', type: 'png', orientation: 6 },
  // ImageIO's HEIC at every orientation: how it writes `irot` and `imir` is what the cleaner reads.
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((o) => ({
    name: `heic-o${o}.heic`,
    type: 'heic' as const,
    orientation: o,
  })),
  { name: 'webp-lossy-o6.webp', type: 'webp', orientation: 6 },
  { name: 'webp-lossless-o1.webp', type: 'webp', orientation: 1 },
];

/**
 * **The facts `make.swift` planted** (the README lists them), as the reader returns them from every
 * format: the original time (not the digitized one a second later, nor the TIFF `DateTime` of 2027)
 * with its offset, and the position ImageIO stored to hundredths of a second.
 */
const FACTS = {
  takenAt: {
    local: '2026-12-14T09:08:07',
    source: 'original',
    offsetMinutes: -360,
    utcMs: Date.UTC(2026, 11, 14, 15, 8, 7),
    utcSource: 'offset',
  },
  gps: { lat: 44.98765, lon: -93.2654306, altitudeMeters: 256.5 },
};

/** What the encoders were asked to plant, as it stands in their files' bytes. */
const PLANTED = ['PLANTED-', 'http://ns.adobe.com/'];

describe('files real encoders wrote', () => {
  for (const { name, type, orientation } of FIXTURES) {
    it(`${name}: kept, its metadata, GPS and thumbnail gone, its turn kept, its facts read`, () => {
      const b = read(name);
      // The file carries what the test says it removes.
      for (const s of PLANTED) expect(has(b, s)).toBe(true);
      const gps = gpsValues(b);
      expect(gps.length).toBe(2);
      // An embedded thumbnail: a second JPEG in the EXIF block, or a HEIC thumbnail item.
      if (type === 'heic') expect(has(b, 'thmb')).toBe(true);
      else if (type !== 'png') expect(count(b, SOI)).toBeGreaterThan(type === 'jpeg' ? 1 : 0);

      const r = cleanImage(b);
      expect(r).toMatchObject({ ok: true, type, width: 128, height: 96, orientation });
      if (!r.ok) return;
      // Its time and position come back as data, and only as data: the bytes hold neither.
      expect(r.facts).toEqual(FACTS);
      for (const s of PLANTED) expect(has(r.bytes, s)).toBe(false);
      for (const v of gps) expect(indexOf(r.bytes, v)).toBe(-1);
      expect(gpsValues(r.bytes)).toEqual([]);
      expect(has(r.bytes, 'thmb')).toBe(false);
      expect(count(r.bytes, SOI)).toBe(type === 'jpeg' ? 1 : 0);
      expect(verifyCleanImage(type, r.bytes)).toBeNull();
      // Cleaning what was kept gives it back.
      expect(cleanImage(r.bytes)).toMatchObject({ ok: true, bytes: r.bytes });
      // A JPEG's frame, tables and scans are the encoder's own, byte for byte.
      if (type === 'jpeg') expect(imageSegments(r.bytes)).toEqual(imageSegments(b));
    });
  }
});

describe('a picture in several slices, as an encoder writes it', () => {
  it('heic-slices.heic: libheif with x265 in four slices, kept with every slice as it was', () => {
    const b = read('heic-slices.heic');
    const r = cleanImage(b);
    expect(r).toMatchObject({ ok: true, type: 'heic', width: 128, height: 96, orientation: 1 });
    if (!r.ok) return;
    expect(verifyCleanImage('heic', r.bytes)).toBeNull();
    // Its EXIF and XMP items are gone; its four slices are the encoder's, byte for byte.
    expect(has(r.bytes, 'Exif')).toBe(false);
    expect(has(r.bytes, 'http://ns.adobe.com/')).toBe(false);
    const mdat =
      indexOf(
        r.bytes,
        Uint8Array.from('mdat', (c) => c.charCodeAt(0)),
      ) + 4;
    const data = r.bytes.subarray(mdat);
    const slices: number[] = [];
    for (let at = 0; at < data.length; ) {
      const len =
        ((data[at] as number) << 24) |
        ((data[at + 1] as number) << 16) |
        ((data[at + 2] as number) << 8) |
        (data[at + 3] as number);
      slices.push(((data[at + 4] as number) >> 1) & 0x3f);
      at += 4 + len;
    }
    expect(slices).toEqual([20, 20, 20, 20]);
    expect(indexOf(b, data)).toBeGreaterThan(0);
  });
});
