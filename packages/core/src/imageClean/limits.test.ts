/**
 * **Every cap the cleaner and the verifier hold, proved at its edge** (B06-6's review). Each test
 * builds a small file from `testing/attacks.ts` that stands just inside a cap and one just past it,
 * and asserts on the refusal's reason or on a step count (`meter`), never on time. The full-size
 * files the review used are in `testing/attackCorpus.mjs`, which `attackCorpus.test.ts` runs as
 * part of the suite, each in a child process.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  account,
  adler32,
  be16,
  be32,
  concat,
  fourcc,
  latin1,
  MAX_CLEAN_GROWTH,
  MEMORY_BUDGET,
  meter,
  metered,
  spend,
  u32be,
  WORK_BUDGET,
} from './bytes';
import { detailOf } from './details';
import {
  cleanHeif,
  latin1Key,
  MAX_ASSOCIATIONS,
  MAX_BOXES,
  MAX_EXTENTS,
  MAX_HVCC_UNITS,
  MAX_KEYED,
  MAX_TILES,
  MAX_UNITS,
} from './heif';
import { isRebuiltIcc, MAX_ICC_INPUT, rebuildIcc } from './icc';
import {
  cleanImage,
  KEPT_IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  MAX_VERIFIED_BYTES,
  sniffImage,
  verifyCleanImage,
} from './index';
import { checkJpeg, cleanJpeg, MAX_JPEG_TABLES, verifyJpeg } from './jpeg';
import { BITSET_BYTES, JPEG_RESERVE, maxScans, progressiveRoom } from './jpegScan';
import {
  cleanPng,
  MAX_PNG_INFLATED,
  MAX_TEXT_INFLATED,
  PNG_SIGNATURE,
  pngChunk,
  pngDataSize,
  verifyPng,
} from './png';
import {
  DeflateBits,
  dynamicBlocks,
  heicRepeatedIpma,
  heicSharedHvcc,
  heicZeroFreeUnits,
  honestHeic,
  honestJpeg,
  honestPng,
  honestWebp,
  iccpEmptyBlocks,
  jpegManyRestarts,
  jpegManyTables,
  jpegWideProgressive,
  pngManyIccp,
  pngManyIdats,
  pngTrailingData,
  pngWithStream,
  tinyJpeg,
  webpManyChunks,
  zeroPng,
  zeroStream,
} from './testing/attacks';

import {
  box,
  deflate,
  hvcC,
  ispe,
  makeHeif,
  makePng,
  makeWebp,
  nal,
  picture,
  riffChunk,
  vp8,
  vp8xPayload,
} from './testing/containerMakers';
import { dhtPayload, findMarker, makeJpeg, seg } from './testing/jpegMaker';
import { indexOf, makeIcc, makeToken } from './testing/plant';
import { cleanWebp, MAX_WEBP_CHUNKS } from './webp';
import { inflateZlib, MAX_DYNAMIC_BLOCKS, readStoredZlib, storedZlib } from './zlib';

/** Why `f` refused: the reason it threw, or `null` if it returned. */
function why(f: () => unknown): string | null {
  try {
    f();
    return null;
  } catch (err) {
    return (err as { where?: string }).where ?? String(err);
  }
}

/** How many times `needle` stands in `b`. */
function count(b: Uint8Array, needle: string): number {
  const n = latin1(needle);
  let k = 0;
  for (let at = indexOf(b, n); at !== -1; at = indexOf(b, n, at + 1)) k++;
  return k;
}

beforeEach(() => {
  meter.emulationBytes = 0;
  meter.restartMarkers = 0;
  meter.inflatedBytes = 0;
});

describe('HEIC', () => {
  it('checks each unit’s escaping over the unit alone, and caps the units an item holds', () => {
    // The configuration's parameter sets are checked too, the same bytes however many units the
    // item holds: one unit's file counts them, and the rest is the units'.
    expect(cleanImage(heicZeroFreeUnits(1)).ok).toBe(true);
    const one = meter.emulationBytes;
    meter.emulationBytes = 0;
    const b = heicZeroFreeUnits(MAX_UNITS);
    const r = cleanImage(b);
    expect(r.ok).toBe(true);
    // Once in the cleaner, once in the verifier: each unit's three bytes after its length, never
    // the rest of the item (unbounded, the review's file looked at about n² / 2 bytes).
    expect(meter.emulationBytes - one).toBe(2 * 3 * (MAX_UNITS - 1));
    expect(why(() => cleanHeif(heicZeroFreeUnits(MAX_UNITS + 1)))).toBe('too many units');
  });

  it('refuses an item associated twice, and more associations than an item has', () => {
    expect(why(() => cleanHeif(heicRepeatedIpma(2, 1)))).toBe('an item associated twice');
    expect(why(() => cleanHeif(heicRepeatedIpma(1, MAX_ASSOCIATIONS + 1)))).toBe(
      'too many associations',
    );
    expect(why(() => cleanHeif(heicRepeatedIpma(1, MAX_ASSOCIATIONS)))).not.toBe(
      'too many associations',
    );
  });

  it('caps a grid’s tiles before it reads a property', () => {
    expect(why(() => cleanHeif(heicSharedHvcc(MAX_TILES + 1, 100)))).toBe('too many tiles');
    expect(why(() => cleanHeif(heicSharedHvcc(MAX_TILES, 100)))).not.toBe('too many tiles');
  });

  it('caps the extents of every item together, before it holds one past the cap', () => {
    // The picture's one extent and an XMP item's in `n - 1`: MAX_EXTENTS in all, then one more.
    const extents = (n: number) =>
      makeHeif({
        primary: 1,
        properties: [box('hvcC', hvcC()), ispe(64, 64)],
        items: [
          { id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] },
          {
            id: 2,
            type: 'mime',
            hidden: true,
            data: new Uint8Array(n - 1).fill(0x78),
            extents: n - 1,
          },
        ],
      });
    expect(cleanImage(extents(MAX_EXTENTS))).toMatchObject({ ok: true, width: 64, height: 64 });
    expect(why(() => cleanHeif(extents(MAX_EXTENTS + 1)))).toBe('too many extents');
  });

  it('caps the units a decoder configuration holds, before it reads one past the cap', () => {
    // Its VPS, SPS and PPS, and SEI units to make `n` (the review's 2.4M filled a 64 MiB heap).
    const config = (n: number) =>
      box(
        'hvcC',
        hvcC([
          {
            type: 39,
            units: Array.from({ length: n - 3 }, (_, k) => nal(39, Uint8Array.of(5, 1, k + 1))),
          },
        ]),
      );
    const file = (n: number) =>
      makeHeif({
        primary: 1,
        properties: [config(n), ispe(64, 64)],
        items: [{ id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] }],
      });
    expect(cleanImage(file(MAX_HVCC_UNITS))).toMatchObject({ ok: true, width: 64, height: 64 });
    expect(why(() => cleanHeif(file(MAX_HVCC_UNITS + 1)))).toBe('too many parameter sets');
  });

  it('caps the boxes of any one list, before it holds one past the cap', () => {
    // `ftyp`, `meta` and `mdat`, and empty `free` boxes after them to make `n` at the top level.
    const file = (n: number) =>
      makeHeif({
        primary: 1,
        properties: [box('hvcC', hvcC()), ispe(64, 64)],
        items: [{ id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] }],
        after: Array<Uint8Array>(n - 3).fill(box('free')),
      });
    expect(cleanImage(file(MAX_BOXES))).toMatchObject({ ok: true, width: 64, height: 64 });
    expect(why(() => cleanHeif(file(MAX_BOXES + 1)))).toBe('too many boxes');
  });

  it('caps the locations an iloc lists, before it reads one', () => {
    // The picture's location and empty ones for ids no item has, to make `n`.
    const file = (n: number) =>
      makeHeif({
        primary: 1,
        properties: [box('hvcC', hvcC()), ispe(64, 64)],
        items: [{ id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] }],
        emptyLocations: n - 1,
      });
    expect(cleanImage(file(MAX_BOXES))).toMatchObject({ ok: true, width: 64, height: 64 });
    expect(why(() => cleanHeif(file(MAX_BOXES + 1)))).toBe('iloc count');
  });

  it('reads an ftyp of 4,096 bytes and no larger, in the sniffer and the cleaner', () => {
    // A header, the major brand and its version, and four bytes a compatible brand.
    const file = (size: number) =>
      makeHeif({
        brands: ['heic', ...Array<string>((size - 16) / 4).fill('mif1')],
        primary: 1,
        properties: [box('hvcC', hvcC()), ispe(64, 64)],
        items: [{ id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] }],
      });
    expect(cleanImage(file(4096))).toMatchObject({ ok: true, width: 64, height: 64 });
    expect(sniffImage(file(4100))).toBeNull();
    expect(cleanImage(file(4100))).toMatchObject({ ok: false, why: 'notAnImage' });
    expect(why(() => cleanHeif(file(4100)))).toBe('ftyp too large');
  });

  it('makes a property a key only up to the largest a cleaned file holds', () => {
    expect(latin1Key(new Uint8Array(MAX_KEYED).fill(0x41))).toHaveLength(MAX_KEYED);
    expect(why(() => latin1Key(new Uint8Array(MAX_KEYED + 1)))).toBe(
      'a property too long to compare',
    );
  });

  it('cleans a configuration the tiles share once, and writes it once', () => {
    const b = honestHeic(20_000, 2, 2);
    expect(count(b, 'hvcC')).toBe(1);
    const r = cleanImage(b);
    expect(r.ok).toBe(true);
    if (r.ok) expect(count(r.bytes, 'hvcC')).toBe(1);
  });
  // How `irot` and `imir` read is pinned by ImageIO's own files at all eight orientations
  // (`fixtures.test.ts`), not by a table worked by hand.
});

describe('JPEG', () => {
  // `tinyJpeg` defines three tables of its own: a quantization table and two Huffman tables.
  it('caps the table definitions a file holds', () => {
    expect(why(() => cleanJpeg(jpegManyTables(MAX_JPEG_TABLES - 3 + 1)))).toBe('too many tables');
    const r = cleanImage(jpegManyTables(MAX_JPEG_TABLES - 3));
    expect(r.ok).toBe(true);
    // Only the restart interval in force when the scan came is kept.
    if (r.ok) expect(r.bytes.length).toBe(tinyJpeg({ restart: 0 }).length);
  });

  it('caps the scans a frame may have', () => {
    const one = tinyJpeg();
    // The scan header (10 bytes) and its one byte of data, before EOI.
    const scan = one.subarray(one.length - 13, one.length - 2);
    const withScans = (n: number) =>
      concat([one.subarray(0, one.length - 2), ...Array(n - 1).fill(scan), one.subarray(-2)]);
    expect(why(() => cleanJpeg(withScans(maxScans(1) + 1)))).toBe('too many scans');
    expect(why(() => cleanJpeg(withScans(maxScans(1))))).toBeNull();
    expect(verifyJpeg(withScans(maxScans(1) + 1))).toBe('a scan after the last');
  });

  it('refuses at the first restart marker past those the frame needs, holding none', () => {
    expect(verifyJpeg(jpegManyRestarts(100_000))).toBe('restart count');
    expect(meter.restartMarkers).toBe(1);
    expect(verifyJpeg(jpegManyRestarts(0))).toBeNull();
    // A fault in the file's own scan, found by the verifier alone: the file is malformed.
    expect(cleanImage(jpegManyRestarts(100_000))).toMatchObject({ ok: false, why: 'malformed' });
  });

  it('gives a progressive frame’s bits the room the memory budget leaves, and no more', () => {
    // Four components at 4:4:4 (CMYK), so the room binds before the 80 MP pixel cap does: 65535
    // wide is 8192 blocks a row each, 262,144 bytes of bits a row of blocks.
    const four: [number, number, number][] = [1, 2, 3, 4].map((id) => [id, 0x11, 0]);
    const row = 4 * 8192 * BITSET_BYTES;
    const rows = (n: number) => jpegWideProgressive(65535, n * 8, four);
    let n = Math.floor(progressiveRoom(0) / row);
    while (n * row > progressiveRoom(rows(n).length)) n--;
    const at = rows(n);
    const past = rows(n + 1);
    expect((n + 1) * row).toBeGreaterThan(progressiveRoom(past.length));
    const kept = cleanImage(at);
    expect(kept.ok).toBe(true);
    // The call held the input, the output and the bits, and never passed its budget.
    expect(account.peak).toBeGreaterThan(n * row);
    expect(account.peak).toBeLessThanOrEqual(MEMORY_BUDGET);
    expect(cleanImage(past)).toMatchObject({ ok: false, why: 'tooLarge' });
    // The cleaner refuses it at its frame, before a scan is read.
    expect(why(() => cleanJpeg(past))).toBe('a progressive frame past the memory budget');
    // The verifier, in a call that already holds more (as `cleanImage`'s holds the input and the
    // output), checks the bits fit in what is left before it decodes a scan.
    expect(verifyJpeg(at)).toBeNull();
    expect(why(() => metered(MEMORY_BUDGET - n * row, () => checkJpeg(at)))).toBe(
      'a progressive frame past the memory budget',
    );
    // Decoding a frame at the budget twice is the proof: 26.6 s on a loaded CI runner (#257).
  }, 90_000);

  it('leaves a progressive frame the budget less the input twice, the growth cap and the reserve', () => {
    // At the 10 MiB input cap: 40 - 20 - 0.03 - 2 MiB, the 17.97 MiB the head of jpegScan.ts gives.
    expect(progressiveRoom(MAX_IMAGE_BYTES)).toBe(18_841_600);
    expect(progressiveRoom(MAX_IMAGE_BYTES)).toBe(
      MEMORY_BUDGET - 2 * MAX_IMAGE_BYTES - MAX_CLEAN_GROWTH - JPEG_RESERVE,
    );
  });

  it('refuses a Huffman table of more than 256 codes', () => {
    // Two codes of 15 bits and 255 of 16: a complete-enough code, but one symbol more than a byte has.
    const counts = new Uint8Array(16);
    counts[14] = 2;
    counts[15] = 255;
    const table = (n: number) => {
      const c = counts.slice();
      c[15] = n - 2;
      return seg(0xc4, concat([Uint8Array.of(0x01), c, new Uint8Array(n)]));
    };
    expect(cleanImage(tinyJpeg({ beforeFrame: [table(256)] })).ok).toBe(true);
    expect(why(() => cleanJpeg(tinyJpeg({ beforeFrame: [table(257)] })))).toBe('DHT count');
  });

  it('the verifier holds a frame to the pixel cap on its own', () => {
    // The smallest file, its frame's size made 65535 x 1221 (80.02 MP) and 10000 x 8000 (80 MP).
    const sized = (w: number, h: number) => {
      const b = tinyJpeg();
      const at = findMarker(b, 0xc0, 2);
      b.set(concat([be16(h), be16(w)]), at + 5);
      return b;
    };
    expect(why(() => checkJpeg(sized(65535, 1221)))).toBe('frame size');
    expect(why(() => checkJpeg(sized(10000, 8000)))).not.toBe('frame size');
  });

  it('joins ICC chunks only up to the largest profile it reads', () => {
    // Seventeen chunks of 65,519 bytes: 1.06 MiB, past MAX_ICC_INPUT. The profile is dropped
    // without the chunks ever joined: the call holds the input and its copy, and no third megabyte.
    const chunks = (n: number) =>
      Array.from({ length: n }, (_, k) =>
        seg(
          0xe2,
          concat([latin1('ICC_PROFILE\0'), Uint8Array.of(k + 1, n), new Uint8Array(65519)]),
        ),
      );
    expect(17 * 65519).toBeGreaterThan(MAX_ICC_INPUT);
    const b = tinyJpeg({ beforeFrame: chunks(17) });
    expect(cleanImage(b)).toMatchObject({ ok: true, width: 8, height: 8 });
    expect(account.peak).toBeLessThan(b.length + 64 * 1024);
    // A display profile that large is one ImageIO draws: refused, read from its header alone, even
    // split 40 bytes and 92 over the first two chunks. A device link's is dropped as before.
    const large = (deviceClass: string) => {
      const head = makeIcc({ token: makeToken(5) }).slice(0, 132);
      head.set(latin1(deviceClass), 12);
      const parts = [
        head.subarray(0, 40),
        head.subarray(40),
        ...Array(17).fill(new Uint8Array(65519)),
      ];
      head.set(be32(parts.reduce((n, c) => n + c.length, 0)), 0);
      return tinyJpeg({
        beforeFrame: parts.map((c, k) =>
          seg(0xe2, concat([latin1('ICC_PROFILE\0'), Uint8Array.of(k + 1, parts.length), c])),
        ),
      });
    };
    expect(cleanImage(large('mntr'))).toMatchObject({
      ok: false,
      detail: 'icc.colorProfilePast1Mib',
    });
    expect(cleanImage(large('link'))).toMatchObject({ ok: true, width: 8, height: 8 });
  });

  it('drops a table no scan selects, and the verifier refuses one', () => {
    const gray = makeJpeg({ width: 16, height: 16, components: [{ id: 1, h: 1, v: 1 }] });
    const dht = findMarker(gray, 0xc4, 2);
    const dhtEnd = dht + 2 + ((gray[dht + 2] as number) << 8) + (gray[dht + 3] as number);
    // The same file with the tables of slot 1 too, which its one component never selects, and a
    // quantization table of its own segment in slot 3.
    const extra = concat([
      gray.subarray(0, dht),
      seg(0xc4, dhtPayload(2)),
      seg(0xdb, concat([Uint8Array.of(3), new Uint8Array(64).fill(9)])),
      gray.subarray(dhtEnd),
    ]);
    const r = cleanImage(extra);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.bytes).toEqual(gray);
    expect(verifyJpeg(extra)).toBe('a table no scan uses');
    expect(verifyJpeg(gray)).toBeNull();
  });

  it('drops a table defined again before any scan used it, and the verifier refuses one', () => {
    const gray = makeJpeg({ width: 16, height: 16, components: [{ id: 1, h: 1, v: 1 }] });
    const dqt = findMarker(gray, 0xdb, 2);
    const dqtEnd = dqt + 2 + ((gray[dqt + 2] as number) << 8) + (gray[dqt + 3] as number);
    const twice = concat([gray.subarray(0, dqtEnd), gray.subarray(dqt)]);
    expect(cleanImage(twice)).toMatchObject({ ok: true, bytes: gray });
    expect(verifyJpeg(twice)).toBe('a table no scan uses');
  });

  it('refuses a scan that selects a table past the four a slot has', () => {
    const gray = makeJpeg({ width: 16, height: 16, components: [{ id: 1, h: 1, v: 1 }] });
    const sel = findMarker(gray, 0xda, 2) + 6;
    for (const v of [0x40, 0x04]) {
      const b = gray.slice();
      b[sel] = v;
      expect(why(() => cleanJpeg(b))).toBe('scan table selector');
      expect(verifyJpeg(b)).toBe('scan table selector');
    }
  });

  it('honest files of both kinds are kept as they are', () => {
    for (const progressive of [false, true]) {
      const b = honestJpeg(30_000, progressive);
      expect(cleanImage(b)).toMatchObject({ ok: true, bytes: b, orientation: 1 });
    }
  });
});

describe('PNG', () => {
  it('copies a run of IDATs as one range, however many', () => {
    const b = pngManyIdats(10_000);
    const r = cleanImage(b);
    expect(r).toMatchObject({ ok: true, bytes: b });
    expect(why(() => cleanPng(concat([b.subarray(0, 33), b.subarray(33)])))).toBeNull();
  });

  it('refuses bytes after the stream, in its last IDAT or one of their own', () => {
    for (const own of [false, true]) {
      const b = pngTrailingData('GPS 51.5007 N 0.1246 W', own);
      expect(verifyPng(b)).toBe('bytes after the stream');
      expect(cleanImage(b)).toMatchObject({ ok: false, why: 'malformed' });
    }
  });

  it('stops an inflate at the size its header implies, and refuses a stream short of it', () => {
    const size = 64 * 65;
    expect(verifyPng(zeroPng(64, 64, { extra: 100_000 }))).toBe('inflated past its size');
    // The window's worth it wrote before the stop, never the 100 KB the stream asks for.
    expect(meter.inflatedBytes).toBeLessThanOrEqual(size + 258);
    expect(verifyPng(zeroPng(64, 64, { chunk: 7 }))).toBeNull();
    expect(verifyPng(pngWithStream(8, 8, zeroStream(8 * 9 - 1)))).toBe(
      'image data short of its size',
    );
  });

  it('caps the dynamic blocks a stream may make it build tables for', () => {
    expect(verifyPng(pngWithStream(1, 1, dynamicBlocks(MAX_DYNAMIC_BLOCKS + 1)))).toBe(
      'too many deflate blocks',
    );
    expect(verifyPng(pngWithStream(1, 1, dynamicBlocks(MAX_DYNAMIC_BLOCKS)))).toBe(
      'image data short of its size',
    );
  });

  it('counts an interlaced image’s seven passes, each row with its filter byte', () => {
    const h = (width: number, height: number, interlaced: boolean) => ({
      width,
      height,
      depth: 8,
      color: 0,
      interlaced,
    });
    expect(pngDataSize(h(8, 8, false))).toBe(8 * 9);
    // Passes of 1x1, 1x1, 2x1, 2x2, 4x2, 4x4 and 8x4 pixels.
    expect(pngDataSize(h(8, 8, true))).toBe(2 + 2 + 3 + 6 + 10 + 20 + 36);
    // A 1 x 1 image has only the first pass.
    expect(pngDataSize(h(1, 1, true))).toBe(2);
    expect(verifyPng(zeroPng(8, 8, {}))).toBeNull();
  });

  it('refuses as too large an image whose data would inflate past the cap', () => {
    expect(16384 * 16384).toBe(MAX_PNG_INFLATED);
    // Width 16383 gray is 16384 bytes a row with its filter byte: the cap exactly.
    expect(why(() => cleanPng(pngWithStream(16383, 16384, zeroStream(0))))).toBeNull();
    const past = pngWithStream(16384, 16384, zeroStream(0));
    expect(cleanImage(past)).toMatchObject({ ok: false, why: 'tooLarge' });
    expect(verifyPng(past)).toBe('image data past the inflate cap');
  });

  it('inflates a profile only up to the largest profile it reads', () => {
    // An iCCP of 8 MiB of zeros, in 52 KiB: the inflate stops at MAX_ICC_INPUT, and again at the
    // header it reads to learn the profile is of no kind ImageIO draws, and drops it.
    const b = pngManyIccp(1, 8 << 20);
    expect(b.length).toBeLessThan(64 * 1024);
    expect(cleanImage(b)).toMatchObject({ ok: true, width: 8, height: 8 });
    expect(meter.inflatedBytes).toBeLessThanOrEqual(MAX_ICC_INPUT + 32 * 1024 + 1024);
  });

  describe('answers a profile past 1 MiB as JPEG and WebP do', () => {
    /** A display profile the rebuild reads, padded with zeros to `length`; its size field `size`. */
    const padded = (length: number, size = length, deviceClass = 'mntr') => {
      const p = new Uint8Array(length);
      p.set(makeIcc({ token: makeToken(5) }));
      p.set(be32(size), 0);
      p.set(latin1(deviceClass), 12);
      return p;
    };
    const png = (...before: Uint8Array[]) => makePng({ width: 8, height: 8 }, { before });
    const iccp = (p: Uint8Array) =>
      pngChunk('iCCP', concat([latin1('ICC profile'), Uint8Array.of(0, 0), deflate(p, 9)]));
    const big = MAX_ICC_INPUT + 4;
    const pastCap = { ok: false, why: 'tooLarge', detail: 'icc.colorProfilePast1Mib' };
    const dropped = (b: Uint8Array) => {
      const r = cleanImage(b);
      expect(r.ok && indexOf(r.bytes, latin1('iCCP')) === -1).toBe(true);
    };

    it('one ImageIO draws is refused, in a PNG as in a JPEG and a WebP', () => {
      expect(cleanImage(png(iccp(padded(big))))).toEqual(pastCap);
      const vp8x = riffChunk('VP8X', vp8xPayload(0x20, 8, 8));
      const webp = makeWebp([vp8x, riffChunk('ICCP', padded(big)), riffChunk('VP8 ', vp8(8, 8))]);
      expect(cleanImage(webp)).toEqual(pastCap);
      // Before, a PNG's was dropped: its inflate stopped at the MiB and the profile read as broken.
      expect(cleanImage(png(iccp(padded(MAX_ICC_INPUT))))).toMatchObject({ ok: true });
    });

    it('one of a kind ImageIO ignores, or whose size field runs past it, is dropped', () => {
      dropped(png(iccp(padded(big, big, 'link'))));
      dropped(png(iccp(padded(big, big + 4))));
      // Its size field past the 4 GiB a profile can be: counted to its end, 1.5 MiB, and dropped.
      dropped(png(iccp(padded(1.5 * MAX_ICC_INPUT, 0xffffffff))));
      // Cut short past the MiB, and short of its size field: no reader reads it. (Cut within the
      // MiB, the first inflate finds it broken, as it would any profile.)
      const z = deflate(padded(1.5 * MAX_ICC_INPUT), 9);
      const cut = pngChunk(
        'iCCP',
        concat([latin1('ICC profile'), Uint8Array.of(0, 0), z.subarray(0, z.length - 6)]),
      );
      dropped(png(cut));
    });

    it('passes on a spent budget while it counts, never reading it as a broken profile', () => {
      // The first inflate spends the MiB; the count runs out of work past it.
      const counted = png(iccp(padded(3 * MAX_ICC_INPUT, 0xffffffff)));
      expect(
        why(() =>
          metered(0, () => {
            spend(WORK_BUDGET - 2 * MAX_ICC_INPUT);
            return cleanPng(counted);
          }),
        ),
      ).toBe('past the work budget');
    });

    it('its length is counted within the text allowance, and refused where that ends', () => {
      const xmp = (n: number) =>
        pngChunk(
          'iTXt',
          concat([
            latin1('XML:com.adobe.xmp\0'),
            Uint8Array.of(1, 0, 0, 0),
            deflate(new Uint8Array(n), 9),
          ]),
        );
      // Two windows of profile past its MiB leave the allowance 126 empty packets, each charged its
      // window, rather than megabytes of inflated text.
      const window = 32 * 1024;
      const empties = (n: number) => Array<Uint8Array>(n).fill(xmp(0));
      const long = iccp(padded(MAX_ICC_INPUT + 2 * window, 0xffffffff));
      expect(MAX_TEXT_INFLATED / window).toBe(128);
      dropped(png(long, ...empties(126)));
      expect(cleanImage(png(long, ...empties(127)))).toEqual({
        ok: false,
        why: 'tooLarge',
        detail: 'png.textPastTheInflateCap',
      });
      // A size field past what the allowance lets it count: it could be drawn, so refused.
      expect(
        cleanImage(png(iccp(padded(MAX_ICC_INPUT + MAX_TEXT_INFLATED + 1, 0xffffffff)))),
      ).toEqual(pastCap);
      expect(
        cleanImage(png(iccp(padded(MAX_ICC_INPUT + MAX_TEXT_INFLATED, 0xffffffff)))),
      ).toMatchObject({ ok: true });
      // XMP before a large profile: the profile counts only to what is left. A MiB of text leaves
      // 3 MiB, so a profile of 4.5 MiB is still going where the allowance ends: refused, though
      // counted against the whole allowance it would end short of its size field and be dropped.
      expect(
        cleanImage(png(xmp(MAX_ICC_INPUT), iccp(padded(4.5 * MAX_ICC_INPUT, 0xfffffff0)))),
      ).toEqual(pastCap);
      // One that reaches its size field is refused there, its inflate stopped.
      meter.inflatedBytes = 0;
      const reached = padded(MAX_ICC_INPUT + MAX_TEXT_INFLATED + 1, MAX_ICC_INPUT + 8);
      expect(cleanImage(png(iccp(reached)))).toEqual(pastCap);
      expect(meter.inflatedBytes).toBeLessThan(2 * MAX_ICC_INPUT + 64 * 1024);
      // One of a kind ImageIO ignores is stopped at its header, and charges nothing: its first
      // MiB, inflated as every profile is, and the allowance's text, here its 128 empty packets.
      meter.inflatedBytes = 0;
      const link = iccp(padded(3 * MAX_ICC_INPUT, 0xffffffff, 'link'));
      dropped(png(link, ...empties(128)));
      expect(meter.inflatedBytes).toBeLessThan(MAX_ICC_INPUT + 64 * 1024);
      // Each case inflates its profile's first MiB, most twice, and two count 4 MiB past it: 13.7 s
      // on a loaded CI runner (#257) before its text became empty packets.
    }, 45_000);
  });

  it('a profile of many empty blocks is rebuilt, and honest files kept as they are', () => {
    expect(cleanImage(iccpEmptyBlocks(1000)).ok).toBe(true);
    const b = honestPng(40_000);
    expect(cleanImage(b)).toMatchObject({ ok: true, bytes: b });
  });
});

describe('WebP', () => {
  it('caps the chunks a file holds', () => {
    // The file's own two chunks, VP8X and VP8, count too.
    expect(why(() => cleanWebp(webpManyChunks(MAX_WEBP_CHUNKS - 2)))).toBeNull();
    expect(why(() => cleanWebp(webpManyChunks(MAX_WEBP_CHUNKS - 1)))).toBe('too many chunks');
    const b = honestWebp(20_000);
    expect(cleanImage(b)).toMatchObject({ ok: true, bytes: b });
  });
});

/**
 * A zlib stream of one final dynamic block that holds end-of-block alone (as `dynamicBlocks`),
 * whose code-length code gives a one-bit code to `clSymbols`, and whose end-of-block is written as
 * the bit `end` (0 is its code; 1 is no code at all).
 */
function oneDynamic(clSymbols: number[], end: number): Uint8Array {
  const w = new DeflateBits();
  w.bits(0x78, 8);
  w.bits(0x01, 8);
  w.bits(1, 1);
  w.bits(2, 2);
  w.bits(0, 5);
  w.bits(0, 5);
  w.bits(14, 4);
  for (const sym of [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1])
    w.bits(clSymbols.includes(sym) ? 1 : 0, 3);
  w.code(1, 1);
  w.bits(127, 7);
  w.code(1, 1);
  w.bits(107, 7);
  w.code(0, 1);
  w.code(0, 1);
  w.code(end, 1);
  return concat([w.bytes(), be32(1)]);
}

describe('zlib', () => {
  it('reads back only the stored form it writes, and no more blocks than a profile fills', () => {
    const full = new Uint8Array(65535);
    const block = (final: boolean, data: Uint8Array) =>
      concat([
        Uint8Array.of(final ? 1 : 0, data.length & 0xff, data.length >> 8),
        Uint8Array.of(~data.length & 0xff, (~data.length >> 8) & 0xff),
        data,
      ]);
    const stream = (blocks: Uint8Array[], check: Uint8Array) =>
      concat([Uint8Array.of(0x78, 0x01), ...blocks, be32(adler32(check))]);
    // Sixteen full blocks and a last one: a profile just under MAX_ICC_INPUT.
    const sixteen = Array<Uint8Array>(16).fill(block(false, full));
    const data = new Uint8Array(16 * 65535 + 3);
    expect(readStoredZlib(stream([...sixteen, block(true, Uint8Array.of(0, 0, 0))], data))).toEqual(
      data,
    );
    // A seventeenth full block is past any profile, its check true to its data.
    const more = stream(
      [...sixteen, block(false, full), block(true, new Uint8Array(0))],
      new Uint8Array(17 * 65535),
    );
    expect(readStoredZlib(more)).toBeNull();
    // A short block that isn't the last, one that runs past the stream, a stream cut short.
    const short = block(false, Uint8Array.of(1, 2));
    expect(readStoredZlib(stream([short, block(true, new Uint8Array(0))], data))).toBeNull();
    expect(
      readStoredZlib(concat([Uint8Array.of(0x78, 0x01), block(true, full).subarray(0, 99)])),
    ).toBeNull();
    expect(
      readStoredZlib(concat([Uint8Array.of(0x78, 0x01), block(false, full), Uint8Array.of(1, 0)])),
    ).toBeNull();
  });

  it('allows a data code of one one-bit code, as zlib does, and no other incomplete code', () => {
    expect(inflateZlib(oneDynamic([1, 18], 0), 10).length).toBe(0);
    // The bit no code was given: the bit-by-bit decoder finds no symbol.
    expect(why(() => inflateZlib(oneDynamic([1, 18], 1), 10))).toBe('deflate code');
    // A code-length code is never allowed to be incomplete.
    expect(why(() => inflateZlib(oneDynamic([1], 0), 10))).toBe('deflate code incomplete');
  });

  it('grows its output as it inflates, up to the cap and no further', () => {
    const out = inflateZlib(zeroStream(300_000), 300_000);
    expect(out.length).toBe(300_000);
    expect(out.every((v) => v === 0)).toBe(true);
    expect(why(() => inflateZlib(zeroStream(300_000), 299_999))).toBe('inflated past its size');
  });
});

describe('ICC', () => {
  it('builds, from any token, a profile the rebuild rebuilds (an attack that leans on one is real)', () => {
    for (const token of ['T', 'T7', 'T1023', 'short token', makeToken(5)]) {
      for (const spec of [
        {},
        { curve: { points: 4096 } },
        { curve: { points: 1500 }, distinctCurves: true },
        { gray: true },
        { v4: true, chad: true },
      ]) {
        const p = makeIcc({ token, ...spec });
        expect(u32be(p, 0)).toBe(p.length);
        expect(rebuildIcc(p)).not.toBeNull();
      }
    }
  });

  it('reads a tag table as long as the profile holds, passing over the tags it does not read', () => {
    // makeIcc's eleven tags and private ones past the 200 that once gave up: the same rebuild.
    const plain = rebuildIcc(makeIcc({ token: makeToken(5) }));
    expect(plain).not.toBeNull();
    for (const extraTags of [189, 190, 999]) {
      expect(rebuildIcc(makeIcc({ token: makeToken(5), extraTags }))).toEqual(plain);
    }
    // A count whose table runs past the profile, by one entry or by 2^32 - 1, is no profile.
    const p = makeIcc({ token: makeToken(5) });
    const size = p.length;
    const past = (n: number) => {
      const c = p.slice();
      c.set(be32(n), 128);
      return c;
    };
    expect(rebuildIcc(past(Math.floor((size - 132) / 12) + 1))).toBeNull();
    expect(rebuildIcc(past(0xffffffff))).toBeNull();
  });

  it('bounds the tag table by the profile’s own length, to the byte', () => {
    // A gray profile whose tags all lie inside its table, which ends where the profile does: the
    // white point's 20 bytes are one entry and two-thirds of the next, the curve (no points) is one.
    const gray = makeIcc({ token: makeToken(5), gray: true });
    const n = 6000;
    const entries: Uint8Array[] = [
      concat([latin1('wtpt'), be32(156), be32(20)]),
      concat([latin1('kTRC'), be32(180), be32(12)]),
      concat([latin1('XYZ '), be32(128), be32(0xf351)]),
      concat([be32(0x10000), be32(0x116cc), be32(0)]),
      concat([latin1('curv'), be32(128), be32(0)]),
    ];
    while (entries.length < n) entries.push(concat([latin1('zzzz'), be32(128), be32(0)]));
    const p = concat([gray.subarray(0, 128), be32(n), ...entries]);
    const end = 132 + 12 * n;
    p.set(be32(end), 0);
    expect(rebuildIcc(p)).not.toBeNull();
    // The same bytes, the profile ending 4 bytes into the table's last entry: its size field
    // (smaller than the profile, as ImageIO reads one) makes no difference.
    const cut = p.slice(0, end - 4);
    expect(rebuildIcc(cut)).toBeNull();
    cut.set(be32(end - 100), 0);
    expect(rebuildIcc(cut)).toBeNull();
  });

  it('rebuilds an RGB profile carrying a cicp tag past its lookup table or missing matrix, a gray one not', () => {
    const token = makeToken(5);
    const cicp = [12, 16, 0, 1] as const;
    const tail = (q: Uint8Array) => [...q.subarray(q.length - 4)];
    const sigs = (q: Uint8Array) => {
      const out: string[] = [];
      for (let i = 0; i < u32be(q, 128); i++)
        out.push(latin1Key(q.subarray(132 + 12 * i, 136 + 12 * i)));
      return out;
    };
    // ImageIO draws such a profile by its cicp alone for a PQ or HLG transfer (probed: a crushing
    // table or curves under it, another white point or class, maxdiff 0), so the white point and
    // cicp are what is carried — here from a hybrid, a table beside a whole matrix, the matrix not
    // carried.
    const minimal = rebuildIcc(makeIcc({ token, cicp, lookupTable: true, v4: true }));
    expect(minimal).not.toBeNull();
    expect(sigs(minimal as Uint8Array)).toEqual(['desc', 'cprt', 'wtpt', 'cicp']);
    expect(tail(minimal as Uint8Array)).toEqual([...cicp]);
    expect(isRebuiltIcc(minimal as Uint8Array)).toBe(true);
    // Without the table but without primaries and curves either: the same profile.
    expect(rebuildIcc(makeIcc({ token, cicp, noMatrix: true, v4: true }))).toEqual(minimal);
    // A table and no matrix: the same.
    expect(
      rebuildIcc(makeIcc({ token, cicp, lookupTable: true, noMatrix: true, v4: true })),
    ).toEqual(minimal);
    // A chad is carried with it, as in any rebuild.
    expect(
      sigs(rebuildIcc(makeIcc({ token, cicp, lookupTable: true, chad: true })) as Uint8Array),
    ).toEqual(['desc', 'cprt', 'wtpt', 'chad', 'cicp']);
    // Every cell ImageIO draws by the cicp is rebuilt so (the tenth review's grid: PQ and HLG over
    // primaries 1, 5, 9, 11 and 12); any other cell — an SDR transfer, which ImageIO draws by the
    // table (the ninth review), or other primaries — is a lookup-table profile like any other, dropped.
    for (const primaries of [1, 5, 9, 11, 12]) {
      for (const transfer of [16, 18]) {
        const at = [primaries, transfer, 0, 1] as const;
        for (const shape of [{ lookupTable: true }, { noMatrix: true }]) {
          const q = rebuildIcc(makeIcc({ token, cicp: at, ...shape, v4: true }));
          expect(sigs(q as Uint8Array)).toEqual(['desc', 'cprt', 'wtpt', 'cicp']);
          expect(tail(q as Uint8Array)).toEqual([...at]);
        }
      }
    }
    for (const [primaries, transfer] of [
      [1, 1],
      [1, 13],
      [12, 13],
      [9, 14],
      [9, 15],
      [12, 6],
      [1, 8],
      [12, 17],
      [9, 4],
      [2, 16],
      [4, 18],
      [22, 16],
      [3, 16],
      [12, 3],
      [6, 16],
      [5, 13],
      [11, 1],
    ] as const) {
      for (const shape of [{ lookupTable: true }, { noMatrix: true }]) {
        const at = [primaries, transfer, 0, 1] as const;
        expect(rebuildIcc(makeIcc({ token, cicp: at, ...shape, v4: true }))).toBeNull();
        // With a matrix and no table, the matrix and the cicp are carried, whatever the cell.
        expect(rebuildIcc(makeIcc({ token, cicp: at, v4: true }))).not.toBeNull();
      }
    }
    // A cicp of another form beside a table is refused, as anywhere.
    const odd = makeIcc({ token, cicp, lookupTable: true, v4: true });
    const at = indexOf(odd, latin1('cicp\0\0\0\0'));
    odd.set(latin1('cicP'), at);
    expect(() => rebuildIcc(odd)).toThrow('a cicp tag of another form');
    // With no cicp, a lookup-table profile or one with no matrix is dropped, as before.
    expect(rebuildIcc(makeIcc({ token, lookupTable: true }))).toBeNull();
    expect(rebuildIcc(makeIcc({ token, noMatrix: true }))).toBeNull();
    // A gray lookup-table profile with a cicp is dropped: ImageIO draws gray by cicp and curve both.
    expect(rebuildIcc(makeIcc({ token, cicp, lookupTable: true, gray: true }))).toBeNull();
    // A matrix with the cicp: the whole matrix carried, the cicp last.
    expect(sigs(rebuildIcc(makeIcc({ token, cicp })) as Uint8Array)).toEqual([
      'desc',
      'cprt',
      'wtpt',
      'rXYZ',
      'gXYZ',
      'bXYZ',
      'rTRC',
      'gTRC',
      'bTRC',
      'cicp',
    ]);
  });

  it('refuses two of a tag it reads, carries a cicp tag, drops a lookup table or another class, and bounds every tag', () => {
    const p = makeIcc({ token: makeToken(5), chad: true });
    const count = (p[131] as number) | ((p[130] as number) << 8);
    /** `p` with one more entry, `sig` at `offset` (past the end, `data` appended there). */
    const withEntry = (sig: string, data: Uint8Array, offset?: number) => {
      const table = new Uint8Array(12 * count);
      for (let i = 0; i < count; i++) {
        const at = 132 + 12 * i;
        table.set(p.subarray(at, at + 4), 12 * i);
        table.set(
          be32(
            (((p[at + 4] as number) << 24) |
              ((p[at + 5] as number) << 16) |
              ((p[at + 6] as number) << 8) |
              (p[at + 7] as number)) +
              12,
          ),
          12 * i + 4,
        );
        table.set(p.subarray(at + 8, at + 12), 12 * i + 8);
      }
      const total = p.length + 12 + (offset === undefined ? data.length : 0);
      const out = concat([
        p.subarray(0, 128),
        be32(count + 1),
        table,
        latin1(sig),
        be32(offset ?? p.length + 12),
        be32(data.length),
        p.subarray(132 + 12 * count),
        offset === undefined ? data : new Uint8Array(0),
      ]);
      out.set(be32(total), 0);
      return out;
    };
    const plain = rebuildIcc(p);
    expect(plain).not.toBeNull();
    // An unread tag past the end changes nothing.
    expect(rebuildIcc(withEntry('zzzz', be32(1)))).toEqual(plain);
    // A second of any tag the rebuild reads: ImageIO drops the profile for two curves and draws by
    // the first of two primaries, so neither choice is safe.
    const other = concat([latin1('XYZ '), be32(0), be32(0x10000), be32(0x10000), be32(0x10000)]);
    for (const sig of ['wtpt', 'rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC', 'chad']) {
      expect(() => rebuildIcc(withEntry(sig, other))).toThrow('a profile tag twice');
    }
    expect(() => rebuildIcc(withEntry('kTRC', other))).not.toThrow();
    // A cicp tag is carried: ImageIO draws by its four numbers over the curves. Its element is
    // read in exactly its 12-byte form, the reserved bytes written as zero; any other form, or two
    // of it, refuses the file.
    const cicp = (...b: number[]) => Uint8Array.of(0x63, 0x69, 0x63, 0x70, ...b);
    const carried = rebuildIcc(withEntry('cicp', cicp(0, 0, 0, 0, 12, 16, 0, 1))) as Uint8Array;
    expect(carried).not.toBeNull();
    expect(isRebuiltIcc(carried)).toBe(true);
    const at = indexOf(carried, cicp(0, 0, 0, 0));
    expect(at).toBeGreaterThan(132);
    expect([...carried.subarray(at + 8, at + 12)]).toEqual([12, 16, 0, 1]);
    expect(rebuildIcc(withEntry('cicp', cicp(1, 2, 3, 4, 12, 16, 0, 1)))).toEqual(carried);
    for (const bad of [
      cicp(0, 0, 0, 0, 12, 16, 0),
      cicp(0, 0, 0, 0, 12, 16, 0, 1, 0, 0, 0, 0),
      Uint8Array.of(0x43, 0x49, 0x43, 0x50, 0, 0, 0, 0, 12, 16, 0, 1),
      Uint8Array.of(0x58, 0x59, 0x5a, 0x20, 0, 0, 0, 0, 12, 16, 0, 1),
    ]) {
      expect(() => rebuildIcc(withEntry('cicp', bad))).toThrow('a cicp tag of another form');
    }
    const twice = withEntry('cicp', cicp(0, 0, 0, 0, 12, 16, 0, 1));
    const n = (twice[131] as number) | ((twice[130] as number) << 8);
    const last = 132 + 12 * (n - 1);
    // The same entry again: a second cicp tag pointing at the same element.
    const again = concat([
      twice.subarray(0, 128),
      be32(n + 1),
      twice.subarray(132, last + 12),
      twice.subarray(last, last + 12),
      twice.subarray(last + 12),
    ]);
    for (let i = 0; i < n + 1; i++) {
      const e = 132 + 12 * i;
      const off = u32be(again, e + 4);
      again.set(be32(off + 12), e + 4);
    }
    again.set(be32(again.length), 0);
    expect(() => rebuildIcc(again)).toThrow('a profile tag twice');
    // A lookup table beside the matrix: a lookup-table profile, dropped.
    for (const sig of ['A2B0', 'A2B3', 'B2A0', 'B2A2', 'D2B0', 'D2B3', 'B2D1', 'B2D3']) {
      expect(rebuildIcc(withEntry(sig, be32(0)))).toBeNull();
    }
    for (const sig of ['A2B4', 'B2A9', 'a2b0', 'D2BX']) {
      expect(rebuildIcc(withEntry(sig, be32(0)))).toEqual(plain);
    }
    // A class ImageIO doesn't draw a matrix/TRC profile of: dropped.
    const ofClass = (c: string) => {
      const q = p.slice();
      q.set(latin1(c), 12);
      return q;
    };
    for (const c of ['prtr', 'link', 'abst', 'nmcl', 'spac', 'zzzz', 'MNTR']) {
      expect(rebuildIcc(ofClass(c))).toBeNull();
    }
    // A scanner's is rebuilt as a display's, which ImageIO draws the same (maxdiff 0).
    expect(rebuildIcc(ofClass('scnr'))).toEqual(plain);
    // The verifier: a profile the rebuild refuses is no rebuilt profile.
    expect(isRebuiltIcc(withEntry('rTRC', other))).toBe(false);
    // A spent budget is no answer about the profile: passed on, not read as "not rebuilt".
    expect(
      why(() =>
        metered(0, () => {
          spend(WORK_BUDGET);
          return isRebuiltIcc(plain as Uint8Array);
        }),
      ),
    ).toBe('past the work budget');
    // A tag the rebuild doesn't read whose data would be the header's bytes is passed over (ImageIO
    // draws such a profile); one it reads lying there makes no profile (ImageIO ignores it). A tag
    // of any kind that ends where the profile does is read, one a byte past it is not.
    expect(rebuildIcc(withEntry('zzzz', new Uint8Array(4), 0))).toEqual(plain);
    expect(rebuildIcc(withEntry('zzzz', new Uint8Array(4), 124))).toEqual(plain);
    const inHeader = (offset: number) => {
      const q = p.slice();
      const at =
        132 + 12 * [...Array(count).keys()].findIndex((i) => fourcc(q, 132 + 12 * i) === 'rTRC');
      q.set(be32(offset), at + 4);
      return q;
    };
    // An identity curve written into the header's reserved bytes, the red curve pointed at it.
    const curveInHeader = inHeader(100);
    curveInHeader.set(concat([latin1('curv'), be32(0), be32(0)]), 100);
    expect(rebuildIcc(curveInHeader)).toBeNull();
    expect(rebuildIcc(inHeader(127))).toBeNull();
    const end = p.length + 12;
    expect(rebuildIcc(withEntry('zzzz', new Uint8Array(4), end - 4))).toEqual(plain);
    expect(rebuildIcc(withEntry('zzzz', new Uint8Array(4), end - 3))).toBeNull();
  });

  it('drops a profile whose curve or gray tone curve is missing or cut short, and leaves out a short adaptation', () => {
    /** `q` with the entry for `sig` given another size, or another signature. */
    const entry = (q: Uint8Array, sig: string, change: { size?: number; sig?: string }) => {
      const out = q.slice();
      const n = (out[131] as number) | ((out[130] as number) << 8);
      for (let i = 0; i < n; i++) {
        const at = 132 + 12 * i;
        if (fourcc(out, at) !== sig) continue;
        if (change.size !== undefined) out.set(be32(change.size), at + 8);
        if (change.sig !== undefined) out.set(latin1(change.sig), at);
      }
      return out;
    };
    const token = makeToken(6);
    const curv = makeIcc({ token, distinctCurves: true });
    expect(rebuildIcc(curv)).not.toBeNull();
    expect(rebuildIcc(entry(curv, 'rTRC', { size: 8 }))).toBeNull();
    const para = makeIcc({ token, curve: { para: 0 }, distinctCurves: true });
    expect(rebuildIcc(para)).not.toBeNull();
    expect(rebuildIcc(entry(para, 'rTRC', { size: 8 }))).toBeNull();
    const gray = makeIcc({ token, gray: true });
    expect(rebuildIcc(gray)).not.toBeNull();
    expect(rebuildIcc(entry(gray, 'kTRC', { sig: 'zzzz' }))).toBeNull();
    // A chromatic adaptation too short to read is left out, as no adaptation at all.
    const chad = makeIcc({ token, chad: true });
    const withChad = rebuildIcc(chad) as Uint8Array;
    expect(indexOf(withChad, latin1('sf32'))).toBeGreaterThan(0);
    expect(rebuildIcc(entry(chad, 'chad', { size: 40 }))).toEqual(rebuildIcc(makeIcc({ token })));
  });

  it('rebuilds a profile of MAX_ICC_INPUT bytes and no larger', () => {
    // A good profile, padded with zeros past its tags, its size field the padded length.
    const padded = (n: number) => {
      const p = new Uint8Array(n);
      p.set(makeIcc({ token: makeToken(5) }));
      p.set(be32(n), 0);
      return p;
    };
    expect(rebuildIcc(padded(MAX_ICC_INPUT))).not.toBeNull();
    // Past it, ImageIO still draws the profile: refused. One of a kind it ignores is dropped.
    expect(() => rebuildIcc(padded(MAX_ICC_INPUT + 4))).toThrow('a color profile past 1 MiB');
    const link = padded(MAX_ICC_INPUT + 4);
    link.set(latin1('link'), 12);
    expect(rebuildIcc(link)).toBeNull();
    const big = padded(MAX_ICC_INPUT + 4);
    big.set(be32(MAX_ICC_INPUT + 8), 0);
    expect(rebuildIcc(big)).toBeNull();
  });
});

describe('the size of a file', () => {
  /** A stand-in `length` bytes long whose every read but its length throws. */
  const unread = (length: number) =>
    new Proxy(new Uint8Array(0), {
      get(_, key) {
        if (key === 'length') return length;
        throw new Error(`read ${String(key)}`);
      },
    }) as Uint8Array;
  const overSizeCap = { ok: false, why: 'tooLarge', detail: 'image.overSizeCap' };

  it('is refused past the cap before a byte is read, by the cleaner and the verifier alike', () => {
    expect(cleanImage(unread(MAX_IMAGE_BYTES + 1))).toEqual(overSizeCap);
    // The verifier reads what the cleaner can keep: its input at the cap, grown by all it may grow.
    expect(MAX_VERIFIED_BYTES).toBe(MAX_IMAGE_BYTES + MAX_CLEAN_GROWTH);
    for (const type of KEPT_IMAGE_TYPES) {
      const rule = verifyCleanImage(type, unread(MAX_VERIFIED_BYTES + 1));
      expect(rule).toBe('over the size cap');
      expect(detailOf(rule as string)).toBe(overSizeCap.detail);
    }
    // At either cap the file is read: the stand-in's first read throws.
    expect(() => cleanImage(unread(MAX_IMAGE_BYTES))).toThrow('read');
    expect(() => verifyCleanImage('png', unread(MAX_VERIFIED_BYTES))).toThrow('read');
  });

  it('is refused past the memory budget by a call alone, never held as live bytes', () => {
    expect(why(() => metered(MEMORY_BUDGET + 1, () => 'read'))).toBe('past the memory budget');
    expect(metered(MEMORY_BUDGET, () => account.live)).toBe(MEMORY_BUDGET);
    expect(verifyPng(unread(MEMORY_BUDGET + 1))).toBe('past the memory budget');
  });

  it("at the verifier's cap, in the most chunks it can hold, verifies in one walk", () => {
    // An 8-bit gray picture one row high, its data stored in one IDAT, and as many empty IDATs
    // after it as the length holds: the walk with the most chunks, each one's CRC read.
    const sized = (total: number) => {
      const fixed = 8 + 25 + 12 + 12 + 11;
      const empties = Math.floor((total - fixed - 1000) / 12);
      const row = new Uint8Array(total - fixed - 12 * empties);
      const ihdr = new Uint8Array(13);
      ihdr.set(be32(row.length - 1), 0);
      ihdr.set(be32(1), 4);
      ihdr[8] = 8;
      const empty = pngChunk('IDAT', new Uint8Array(0));
      return concat([
        PNG_SIGNATURE,
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', storedZlib(row)),
        ...Array<Uint8Array>(empties).fill(empty),
        pngChunk('IEND', new Uint8Array(0)),
      ]);
    };
    const at = sized(MAX_VERIFIED_BYTES);
    expect(at.length).toBe(MAX_VERIFIED_BYTES);
    expect(verifyCleanImage('png', at)).toBeNull();
    const past = sized(MAX_VERIFIED_BYTES + 1);
    expect(past.length).toBe(MAX_VERIFIED_BYTES + 1);
    expect(verifyCleanImage('png', past)).toBe('over the size cap');
  });
});
