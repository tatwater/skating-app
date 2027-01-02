import { beforeEach, describe, expect, it, vi } from 'vitest';

const exif = vi.hoisted(() => ({ gps: undefined as unknown }));
vi.mock('exifr', () => ({
  default: { gps: async () => exif.gps, parse: async () => undefined },
}));
vi.mock('browser-image-compression', () => ({ default: async (file: File) => file }));

import { processPhoto } from './photoPipeline';

describe('the location read from a photo’s file', () => {
  const read = async (gps: unknown) => {
    exif.gps = gps;
    return (await processPhoto(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).coord;
  };
  beforeEach(() => {
    exif.gps = undefined;
  });

  it('is the file’s, when it gives one', async () => {
    expect(await read({ latitude: 43.64, longitude: -72.13 })).toEqual({ lat: 43.64, lng: -72.13 });
  });

  it('is none when it has none, or has what a camera writes with no fix', async () => {
    expect(await read(undefined)).toBeUndefined();
    expect(await read({ latitude: 0, longitude: 0 })).toBeUndefined();
    expect(await read({ latitude: Number.NaN, longitude: -72.13 })).toBeUndefined();
  });
});
