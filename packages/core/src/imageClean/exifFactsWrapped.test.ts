/**
 * **Nothing the facts reader throws reaches a cleaning** (`index.ts`'s `factsOf`): with the reader
 * made to throw, a bug's error or a budget's refusal, every fixture is still kept, the same bytes,
 * with no facts. Its own file: the mock replaces the module for every test in it.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { TooLarge } from './bytes';
import { cleanImage, verifyCleanImage } from './index';

const thrown = vi.hoisted(() => ({ error: null as unknown, calls: 0 }));
vi.mock('./exifFacts', () => ({
  readExifFacts: () => {
    thrown.calls++;
    throw thrown.error;
  },
}));

const NAMES = [
  'jpeg-baseline-o1.jpg',
  'jpeg-progressive-o6.jpg',
  'png-o6.png',
  'heic-o6.heic',
  'webp-lossy-o6.webp',
  'webp-lossless-o1.webp',
];
const read = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./testing/fixtures/${name}`, import.meta.url)));

describe('a reader that throws', () => {
  for (const [what, error] of [
    ['an error', new Error('a bug')],
    ['a budget refusal', new TooLarge('past the work budget')],
    ['not even an Error', 'a string'],
  ] as const) {
    it(`${what}: every fixture still kept, with no facts`, () => {
      thrown.error = error;
      thrown.calls = 0;
      for (const name of NAMES) {
        const r = cleanImage(read(name));
        expect(r.ok).toBe(true);
        if (!r.ok) continue;
        expect(r.facts).toEqual({});
        expect(verifyCleanImage(r.type, r.bytes)).toBeNull();
      }
      // The reader ran, and threw, for every one of them.
      expect(thrown.calls).toBe(NAMES.length);
    });
  }
  it('the bytes are the same as when it reads (the pin in `sameOutcome.test.ts`)', () => {
    thrown.error = new Error('a bug');
    const r = cleanImage(read('jpeg-baseline-o1.jpg'));
    expect(r.ok && createHash('sha256').update(r.bytes).digest('hex')).toBe(
      '80497e35695b604bbe42ac34e01aab00f2212513d569e31c91daec492868631a',
    );
  });
});
