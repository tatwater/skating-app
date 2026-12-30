import exifr from 'exifr';
import { expect, it } from 'vitest';
import { type Shot, withExif } from './exif';

/** The start and end of a JPEG: all a reader of EXIF needs around the block. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
// exifr is the reader the web app places photos with.
const read = (shot: Shot) => exifr.parse(withExif(JPEG, shot), { reviveValues: false });

it('says when and where, as a phone does', async () => {
  const found = await read({
    taken: { clock: '2026-12-27 13:05:09', offset: '-05:00' },
    place: { lat: 44.53124, lng: -73.21498 },
  });
  expect(found.DateTimeOriginal).toBe('2026:12:27 13:05:09');
  expect(found.OffsetTimeOriginal).toBe('-05:00');
  expect(found.latitude).toBeCloseTo(44.53124, 5);
  expect(found.longitude).toBeCloseTo(-73.21498, 5);
});

it('leaves out what it isn’t given', async () => {
  const timed = await read({ taken: { clock: '2026-12-27 13:05:09', offset: '-05:00' } });
  expect(timed.latitude).toBeUndefined();
  const bare = await read({});
  expect(bare.Model).toBe('Test camera');
  expect(bare.DateTimeOriginal).toBeUndefined();
});

it('refuses what isn’t a JPEG', () => {
  expect(() => withExif(Buffer.from('png'), {})).toThrow(/not a JPEG/);
});
