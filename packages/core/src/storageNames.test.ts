import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isBucketName, isFlyAppName } from './storageNames';

const NOT_PLAIN = [
  'skating-imagery/dev',
  'dev-bucket/../skating-imagery',
  '..',
  'skating-imagery/',
  'Skating-imagery',
  'skating imagery',
  'skating-imagery?x=1',
  'r2:skating-imagery',
  '-skating-imagery',
  'skating-imagery-',
  '',
];

describe('isBucketName', () => {
  it('takes R2’s plain names', () => {
    for (const name of ['skating-imagery', 'gli-imagery-dev', 'abc', 'a'.repeat(63)]) {
      expect(isBucketName(name), name).toBe(true);
    }
  });

  it('refuses a folder, a parent, a trailing slash, a capital, a space, a query, a remote, an end hyphen, and the lengths R2 refuses', () => {
    for (const name of [...NOT_PLAIN, 'ab', 'a'.repeat(64)]) {
      expect(isBucketName(name), JSON.stringify(name)).toBe(false);
    }
  });
});

describe('isFlyAppName', () => {
  it('takes Fly’s plain names, one character up', () => {
    for (const name of ['skating-imagery', 'skating-imagery-dev', 'a', 'a'.repeat(63)]) {
      expect(isFlyAppName(name), name).toBe(true);
    }
  });

  it('refuses the same shapes, and a name over 63', () => {
    for (const name of [...NOT_PLAIN, 'a'.repeat(64)]) {
      expect(isFlyAppName(name), JSON.stringify(name)).toBe(false);
    }
  });
});

describe('a plain name never carries a character a path, a URL or a shell reads', () => {
  it('any string either rule accepts is lowercase letters, digits and hyphens alone', () => {
    const outside = /[^a-z0-9-]/;
    fc.assert(
      fc.property(fc.string({ maxLength: 70 }), (name) => {
        if (isBucketName(name) || isFlyAppName(name)) expect(name).not.toMatch(outside);
      }),
      { numRuns: 2000 },
    );
    // Strings near the rule, so the property also meets ones it accepts.
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z0-9./?: A-Z-]{1,70}$/), (name) => {
        if (isBucketName(name) || isFlyAppName(name)) expect(name).not.toMatch(outside);
      }),
      { numRuns: 2000 },
    );
  });
});
