/**
 * **The aerial's shells hold a bucket or an app name to core's one rule** (D474, PR #290's review). A cut or
 * an assembly on a Fly Machine writes every object to `r2:${R2_BUCKET}/<key>`, the app's staged
 * secret, so a value like `skating-imagery/dev` would land in production's bucket. Each shell that
 * writes to a named bucket refuses a name that isn't plain, spelling the pattern out in bash; this holds each
 * spelling to `@skating/core`'s `BUCKET_NAME`, the pattern the backend and the laptop's stages use,
 * so the three can't drift.
 *
 * Read off disk, so it lives here (D236): the shells are in other packages.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUCKET_NAME, FLY_APP_NAME, isBucketName } from '../../core/src/storageNames';

const REPO = resolve(__dirname, '../../..');

/**
 * Every shell that writes to a bucket the environment names: the Machines' (`r2:${R2_BUCKET}/…`,
 * the app's staged secret), the basemap's upload, and the raw archives' mirror (`RAW_BUCKET`).
 */
const SHELLS: readonly [file: string, variable: string][] = [
  ['scripts/imagery/cut-log.sh', 'R2_BUCKET'],
  ['scripts/aerial/cut-aerial.sh', 'R2_BUCKET'],
  ['scripts/aerial/assemble-aerial.sh', 'R2_BUCKET'],
  ['scripts/basemap/upload-r2.sh', 'R2_BUCKET'],
  ['scripts/lib/mirror-r2.sh', 'RAW_BUCKET'],
];

describe('a Machine’s bucket name, by core’s one rule', () => {
  it('each shell checks its bucket against exactly core’s pattern', () => {
    for (const [file, variable] of SHELLS) {
      const source = readFileSync(resolve(REPO, file), 'utf8');
      const check = new RegExp(`"\\$${variable}" =~ (\\S+) \\]\\]`, 'g');
      const checks = [...source.matchAll(check)].map((m) => m[1]);
      expect(checks, file).toEqual([BUCKET_NAME.source]);
    }
  });

  it('spawn.sh checks the app it launches on against core’s Fly pattern (bash has no `(?:`)', () => {
    const source = readFileSync(resolve(REPO, 'scripts/aerial/spawn.sh'), 'utf8');
    const checks = [...source.matchAll(/"\$APP" =~ (\S+) \]\]/g)].map((m) => m[1]);
    expect(checks).toEqual([FLY_APP_NAME.source.replace('(?:', '(')]);
  });

  it('the pattern is the one isBucketName applies', () => {
    expect(isBucketName('skating-imagery')).toBe(true);
    expect(isBucketName('skating-imagery/dev')).toBe(false);
    expect(new RegExp(BUCKET_NAME.source).test('skating-imagery/dev')).toBe(false);
  });
});
