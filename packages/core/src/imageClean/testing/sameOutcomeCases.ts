/**
 * **Files whose cleaning was pinned before the facts reader landed** (`../sameOutcome.test.ts`):
 * each format with its EXIF where the reader now looks, written by the suite's own makers, and a few
 * refusals. Built only from makers that predate the reader, so the same builders run against the
 * module as it was give the pins the test holds.
 */

import { be32, concat, latin1 } from '../bytes';
import { pngChunk } from '../png';
import { tinyJpeg, zeroPng } from './attacks';
import {
  hvcCBox,
  imir,
  irot,
  ispe,
  makeHeif,
  makePng,
  makeWebp,
  nclx,
  picture,
  riffChunk,
  vp8,
  vp8l,
  vp8xPayload,
} from './containerMakers';
import { makeJpeg, seg, withSegments } from './jpegMaker';
import { makeToken, plantedTiff, plantedXmp } from './plant';

const TOKEN = makeToken(41);
const exifApp1 = (tiff: Uint8Array) => seg(0xe1, concat([latin1('Exif\0\0'), tiff]));

/** The cases, by name. */
export function sameOutcomeCases(): Record<string, Uint8Array> {
  const jpeg = makeJpeg({ width: 24, height: 16, seed: 7 });
  const progressive = makeJpeg({ width: 24, height: 16, seed: 8, progressive: true });
  const png = { width: 12, height: 8 };
  const webpExt = (flags: number, image: Uint8Array, ...rest: Uint8Array[]) =>
    makeWebp([riffChunk('VP8X', vp8xPayload(flags, 30, 20)), image, ...rest]);
  const heic = (exif: Uint8Array, extents?: number) =>
    makeHeif({
      primary: 1,
      properties: [hvcCBox(undefined, [64, 48]), ispe(64, 48), irot(1), imir(0), nclx()],
      items: [
        { id: 1, type: 'hvc1', data: picture(5), props: ['!1', 2, '!3', '!4', 5] },
        { id: 2, type: 'Exif', data: exif, extents },
        { id: 3, type: 'mime', name: 'XMP', data: latin1(plantedXmp(TOKEN)) },
      ],
      refs: [
        { type: 'cdsc', from: 2, to: [1] },
        { type: 'cdsc', from: 3, to: [1] },
      ],
    });
  const apple = (tiff: Uint8Array) => concat([be32(6), latin1('Exif\0\0'), tiff]);
  return {
    'jpeg, EXIF big-endian': withSegments(jpeg, { head: [exifApp1(plantedTiff(6, TOKEN))] }),
    'jpeg, EXIF little-endian': withSegments(jpeg, {
      head: [exifApp1(plantedTiff(3, TOKEN, true))],
    }),
    'jpeg, two EXIF blocks': withSegments(jpeg, {
      head: [exifApp1(plantedTiff(8, TOKEN)), exifApp1(plantedTiff(2, TOKEN, true))],
    }),
    'jpeg progressive, EXIF': withSegments(progressive, {
      head: [exifApp1(plantedTiff(5, TOKEN))],
    }),
    'jpeg, EXIF cut short': withSegments(jpeg, {
      head: [exifApp1(plantedTiff(6, TOKEN).subarray(0, 30))],
    }),
    'jpeg, none': tinyJpeg(),
    'png, eXIf before the image data': makePng(png, {
      before: [pngChunk('eXIf', plantedTiff(6, TOKEN))],
    }),
    'png, eXIf after the image data': makePng(png, {
      after: [pngChunk('eXIf', plantedTiff(6, TOKEN, true))],
    }),
    'png, none': zeroPng(8, 8),
    'webp lossy, EXIF': webpExt(
      0x08,
      riffChunk('VP8 ', vp8(30, 20)),
      riffChunk('EXIF', plantedTiff(6, TOKEN)),
    ),
    'webp lossless, EXIF with its prefix': webpExt(
      0x08,
      riffChunk('VP8L', vp8l(30, 20, false)),
      riffChunk('EXIF', concat([latin1('Exif\0\0'), plantedTiff(1, TOKEN, true)])),
    ),
    'heic, EXIF item': heic(apple(plantedTiff(3, TOKEN))),
    'heic, EXIF item in two extents': heic(apple(plantedTiff(3, TOKEN)), 2),
    'heic, EXIF item with no prefix': heic(concat([be32(0), plantedTiff(6, TOKEN, true)])),
    'heic, EXIF item whose offset runs past it': heic(
      concat([be32(1 << 20), plantedTiff(6, TOKEN)]),
    ),
    'jpeg, truncated': withSegments(jpeg, { head: [exifApp1(plantedTiff(6, TOKEN))] }).subarray(
      0,
      200,
    ),
  };
}
