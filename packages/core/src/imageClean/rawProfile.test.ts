/**
 * **ImageMagick's raw profile, read only in the form ImageMagick writes** (`rawProfile.ts`).
 */

import { describe, expect, it } from 'vitest';
import { concat, latin1 } from './bytes';
import { RawProfile } from './rawProfile';

/** The text ImageMagick writes for `data` under `name` (its `Magick_png_write_raw_profile`). */
function rawProfileText(name: string, data: Uint8Array): string {
  let s = `\n${name}\n${String(data.length).padStart(8)}`;
  data.forEach((v, i) => {
    if (i % 36 === 0) s += '\n';
    s += v.toString(16).padStart(2, '0');
  });
  return `${s}\n`;
}

/** What the reader decodes from `text`, fed in pieces of `step` bytes. */
function read(text: string, name = 'exif', max = 1 << 20, step = text.length || 1): Uint8Array {
  const parts: Uint8Array[] = [];
  const r = new RawProfile(name, (b) => parts.push(b.slice()), max);
  const b = latin1(text);
  for (let at = 0; at < b.length; at += step) r.feed(b.subarray(at, at + step));
  r.end();
  return concat(parts);
}

const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 0xff);

describe('a raw profile', () => {
  it('decodes the form ImageMagick writes, however it is fed', () => {
    for (const n of [1, 2, 35, 36, 37, 71, 72, 73, 1024, 1025, 3000]) {
      const data = bytes(n);
      const text = rawProfileText('exif', data);
      expect(read(text)).toEqual(data);
      for (const step of [1, 7, 1024]) expect(read(text, 'exif', 1 << 20, step)).toEqual(data);
    }
    expect(read(rawProfileText('xmp', bytes(40)), 'xmp')).toEqual(bytes(40));
  });

  it('refuses every other form', () => {
    const good = rawProfileText('exif', bytes(40));
    const others = [
      good.slice(1),
      `${good}\n`,
      good.slice(0, -1),
      good.slice(0, -3) + good.slice(-1),
      `${good}x`,
      good.replace('exif', 'EXIF'),
      good.replace('exif', 'xmp'),
      good
        .split('\n')
        .map((l, i) => (i >= 3 ? l.toUpperCase() : l))
        .join('\n'),
      good.replace('      40', '40'),
      good.replace('      40', '     040'),
      good.replace('      40', '       40'),
      good.replace('      40', '      41'),
      good.replace('      40', '      39'),
      good.replace('      40', '       0'),
      good.replace('      40', '        '),
      good.replace('      40', '      4 '),
      good.replace('      40', '     40 '),
      good.replace(/\n/g, '\r\n'),
      good.replace(/([0-9a-f]{8})/, '$1 '),
      good.replace(/\n([0-9a-f]{72})\n/, '$1\n'),
      good.replace(/([0-9a-f]{70})([0-9a-f]{2})\n([0-9a-f])/, '$1\n$2$3'),
      good.replace(/[0-9a-f]\n$/, 'g\n'),
      `${good.slice(0, -1)}x`,
      good.replace(/\n([0-9a-f]{2})/, ' $1'),
      '',
    ];
    for (const text of others) {
      expect(() => read(text)).toThrow('a raw profile of another form');
    }
  });

  it('refuses a length past its cap, before reading any of it', () => {
    expect(read(rawProfileText('exif', bytes(64)), 'exif', 64)).toEqual(bytes(64));
    expect(() => read(rawProfileText('exif', bytes(65)), 'exif', 64)).toThrow(
      'a raw profile past its cap',
    );
    expect(() => read('\nexif\n99999999\n00', 'exif', 1 << 20)).toThrow(
      'a raw profile past its cap',
    );
  });
});
