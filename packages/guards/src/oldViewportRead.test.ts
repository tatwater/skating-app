/**
 * **Nothing names the retired whole-body viewport read** (B01-3x). The skater map read
 * `listInViewport` on `waterBodies`: no sign-in, a thousand whole body documents a pan (moderator
 * ids and notes among them), cached per person and per pan, and re-run for every open map by each
 * report on a lake in view. The map now reads tiles, the favorites' map rows and kept outlines, and the query is
 * gone. A typed caller (`api.waterBodies…`) fails to compile, but a string one doesn't — a
 * `convex run` line, a test's fake keyed by function name, a script — so over every tracked source
 * file outside `plans/` (which keeps its history) nothing spells it, in either form.
 *
 * The live viewport reads of other tables, `subAreas.listInViewport` and `hazards.listInViewport`,
 * are not this and stay matched by nothing here. The name is built from parts, so this guard is not
 * among the files that spell it. Read off disk across packages, so it lives here (D236).
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = resolve(__dirname, '../../..');

/** The retired read's two parts, never written joined in this file. */
const [TABLE, READ_NAME] = ['waterBodies', 'listInViewport'];

/** The table and the read joined by `.` (a typed reference) or `:` (a function name), never another table's. */
const RETIRED = new RegExp(`(?<![A-Za-z0-9_])${TABLE}[.:]${READ_NAME}\\b`);

/** Source and docs worth reading; binaries and lockfiles are not. */
const READ = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|sh|ya?ml)$/i;

const FILES = execSync('git ls-files', { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n')
  .filter((f) => f !== '' && !f.startsWith('plans/') && READ.test(f));

const readText = (file: string): string | null => {
  try {
    return readFileSync(resolve(REPO, file), 'utf8');
  } catch {
    // Listed but gone from the working tree (a deletion not yet committed): nothing to read.
    return null;
  }
};

/** The files whose text names the retired read. */
function namingFiles(files: readonly string[], read: (file: string) => string | null): string[] {
  return files.filter((f) => {
    const body = read(f);
    return body !== null && RETIRED.test(body);
  });
}

describe('the retired whole-body viewport read', () => {
  it('is named by no tracked source outside plans/', () => {
    expect(namingFiles(FILES, readText)).toEqual([]);
  });

  it('matches both spellings and no other table’s viewport read', () => {
    const text: Record<string, string> = {
      'a.ts': `useQuery(api.${TABLE}.${READ_NAME}, args)`,
      'b.ts': `results.set('${TABLE}:${READ_NAME}', [])`,
      'c.ts': 'useQuery(api.subAreas.listInViewport, args)',
      'd.ts': "results.set('hazards:listInViewport', [])",
      'e.ts': 'the old `listInViewport` read',
      'f.ts': `api.${TABLE}.${READ_NAME}Stats`,
    };
    expect(namingFiles(Object.keys(text), (f) => text[f] ?? null)).toEqual(['a.ts', 'b.ts']);
  });

  it('reads every app and package source', () => {
    for (const root of ['apps/web/src/', 'apps/mobile/src/', 'packages/convex/convex/']) {
      expect(FILES.some((f) => f.startsWith(root))).toBe(true);
    }
  });
});
