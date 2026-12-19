import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isBucketName, isFlyAppName, isRcloneRemoteName } from './storageNames';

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

describe('isRcloneRemoteName', () => {
  it('takes a remote’s plain name, capitals and underscores too', () => {
    for (const name of ['r2', 'loc', 'R2_prod', 'gli-dev', 'a'.repeat(64)]) {
      expect(isRcloneRemoteName(name), name).toBe(true);
    }
  });

  it('refuses a remote that carries a path, a colon or a space', () => {
    for (const name of [
      'r2:skating-imagery',
      'r2/x',
      '/abs/dir',
      'r 2',
      'r2.',
      '',
      'a'.repeat(65),
    ]) {
      expect(isRcloneRemoteName(name), JSON.stringify(name)).toBe(false);
    }
  });

  it('any name it accepts carries no `:`, `/`, `.` or space', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z0-9_./: -]{1,70}$/), (name) => {
        if (isRcloneRemoteName(name)) expect(name).not.toMatch(/[:/. ]/);
      }),
      { numRuns: 2000 },
    );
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
