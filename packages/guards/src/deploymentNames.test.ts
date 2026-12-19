/**
 * **run-log's copy of this project's deployment names is the backend's** (D473): `--prod` opens
 * only production by its name, and a choice naming dev must be answered by dev's, so run-log keeps
 * `PRODUCTION_DEPLOYMENT_NAME` and `DEV_DEPLOYMENT_NAME` of its own (it doesn't depend on the
 * backend). This holds them equal to `packages/convex/convex/lib/deployment.ts`' `PROD_DEPLOYMENT`
 * and `DEV_DEPLOYMENT`, so a rename can't leave the loaders proving the old one.
 *
 * Here because it reads another package's source, which only this uncached package may do (D236).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEV_DEPLOYMENT_NAME, PRODUCTION_DEPLOYMENT_NAME } from '@skating/run-log';
import { describe, expect, it } from 'vitest';

const BACKEND = resolve(__dirname, '../../convex/convex/lib/deployment.ts');

/** The string a backend constant is declared as. */
function declared(name: string): string | undefined {
  const text = readFileSync(BACKEND, 'utf8');
  return new RegExp(`export const ${name} = '([^']+)';`).exec(text)?.[1];
}

describe('the deployment names run-log proves', () => {
  it('are the backend’s own', () => {
    expect(declared('PROD_DEPLOYMENT')).toBe(PRODUCTION_DEPLOYMENT_NAME);
    expect(declared('DEV_DEPLOYMENT')).toBe(DEV_DEPLOYMENT_NAME);
  });

  it('reads a declaration that is there, and nothing for one that is not', () => {
    expect(declared('PROD_DEPLOYMENT')).toMatch(/^[a-z]+(?:-[a-z]+)*-[0-9]+$/);
    expect(declared('NO_SUCH_DEPLOYMENT')).toBeUndefined();
  });
});
