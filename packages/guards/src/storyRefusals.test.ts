/**
 * **The stories' fake server refuses in the real server's words.** Machinery's run pages draw their
 * writes in stories against a fake server (`apps/web/.../corpus/runBoard.tsx`), whose refusals show
 * as toasts. The web can't import the Convex module that holds the real sentences
 * (`packages/convex/convex/machineryWrites.ts` isn't one of `@skating/convex`'s exports), so the
 * story support mirrors them — and this guard fails the day a mirror and its sentence part, so a
 * story never shows a refusal the console can't. Read off disk across packages, so it lives here
 * (D236).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = resolve(__dirname, '../../..');
const read = (path: string) => readFileSync(resolve(REPO, path), 'utf8');

const SERVER = read('packages/convex/convex/machineryWrites.ts');
const STORIES = read('apps/web/src/components/admin/machinery/corpus/runBoard.tsx');

/** A module's `export const NAME = '…';`, or `null` when it doesn't export one. */
function exported(source: string, name: string): string | null {
  const m = new RegExp(`export const ${name} =\\s*'([^']*)';`).exec(source);
  return m === null ? null : (m[1] as string);
}

/** The story mirror → the server's constant it mirrors. */
const MIRRORS: ReadonlyArray<[mirror: string, server: string]> = [
  ['MARK_REFUSED', 'RUN_NOT_RUNNING'],
  ['WAIT_REFUSED', 'WAIT_ALREADY'],
];

describe('the stories’ fake server refuses in the server’s own words', () => {
  for (const [mirror, server] of MIRRORS) {
    it(`${mirror} is the server’s ${server}`, () => {
      const said = exported(SERVER, server);
      expect(said, `${server} in machineryWrites.ts`).not.toBeNull();
      expect(exported(STORIES, mirror), `${mirror} in runBoard.tsx`).toBe(said);
    });
  }
});
