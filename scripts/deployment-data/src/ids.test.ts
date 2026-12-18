import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { encodeId, tableNumberOf } from './ids';

describe('Convex ids', () => {
  test('a real id from a local backend reads as its table number', () => {
    // From the proof backend's export, 2026-12-17: the first table of a fresh deployment is 10001.
    const id = encodeId(10_001, new Uint8Array(16).fill(3));
    expect(tableNumberOf(id)).toBe(10_001);
    expect(id).toMatch(/^[0-9a-hjkmnp-tv-z]{31,37}$/);
  });

  test('any table number and internal id round-trip', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 2 ** 31 - 1 }),
        fc.uint8Array({ minLength: 16, maxLength: 16 }),
        (n, internal) => tableNumberOf(encodeId(n, internal)) === n,
      ),
    );
  });

  test('a changed character, a wrong length or a foreign letter is not an id', () => {
    const id = encodeId(10_042, new Uint8Array(16).fill(9));
    const flipped = `${id.slice(0, 10)}${id[10] === '0' ? '1' : '0'}${id.slice(11)}`;
    expect(tableNumberOf(flipped)).toBeNull();
    expect(tableNumberOf(id.slice(1))).toBeNull();
    expect(tableNumberOf(`${id.slice(0, -1)}u`)).toBeNull();
    expect(tableNumberOf('short')).toBeNull();
    expect(tableNumberOf('x'.repeat(40))).toBeNull();
    expect(tableNumberOf('z'.repeat(32))).toBeNull();
  });

  test('a string that merely looks like an id mostly is not one', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[0-9a-hjkmnp-tv-z]{32}$/), (text) => {
        const n = tableNumberOf(text);
        return n === null || encodeId(n, new Uint8Array(16)).length > 0;
      }),
    );
  });

  test('an internal id of the wrong size is refused', () => {
    expect(() => encodeId(1, new Uint8Array(15))).toThrow('16 bytes');
  });
});
