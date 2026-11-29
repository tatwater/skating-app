/**
 * **Only the redirect names the retired imports page** (B01-8d-2, D351). The old page retired into
 * Machinery's Corpus and Enrichment; its path survives only as a redirect for URLs already printed in
 * old terminal logs (Ma67). Anything else that names it — a link, a log line, a README, a comment — sends
 * someone to a page that no longer draws, so over every tracked file outside `plans/` (which keeps
 * its history) nothing spells the path but:
 *
 * - the redirect's route file and its test;
 * - the route tree TanStack generates from that file.
 *
 * The path is built from parts here, so this guard is not among the files that spell it. Read off
 * disk across packages, so it lives here (D236).
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = resolve(__dirname, '../../..');

/** The retired page's path, spelled so this file never matches itself. */
const OLD_PAGE = ['', 'admin', 'imports'].join('/');

/** The files allowed to spell it: the redirect, its test, and the tree generated from it. */
const ALLOWED: ReadonlySet<string> = new Set([
  'apps/web/src/routes/admin.imports.tsx',
  'apps/web/src/routes/-admin.imports.test.tsx',
  'apps/web/src/routeTree.gen.ts',
]);

/** Binary and generated-data files nobody reads for a link. */
const SKIPPED =
  /\.(png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|otf|pmtiles|mbtiles|zip|gz|br|lock|snap)$/i;

const FILES = execSync('git ls-files', { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n')
  .filter((f) => f !== '' && !f.startsWith('plans/') && !SKIPPED.test(f));

/** The tracked files (outside the allowed ones) whose text names `path`. */
function namingFiles(
  files: readonly string[],
  read: (file: string) => string | null,
  path: string = OLD_PAGE,
): string[] {
  const named = new RegExp(`${path.replaceAll('/', '\\/')}(?![A-Za-z0-9_-])`);
  return files.filter((f) => {
    if (ALLOWED.has(f)) return false;
    const body = read(f);
    return body !== null && named.test(body);
  });
}

const readText = (file: string): string | null => {
  try {
    const body = readFileSync(resolve(REPO, file), 'utf8');
    // A binary file the extension list missed reads with NULs: not text, not a link.
    return body.includes('\u0000') ? null : body;
  } catch {
    // Listed but gone from the working tree (a deletion not yet committed): nothing to read.
    return null;
  }
};

describe('the retired imports page', () => {
  it('reads the files it means to', () => {
    // Floors, so a guard that read nothing can't pass.
    expect(FILES.length).toBeGreaterThan(2_000);
    expect(FILES.filter((f) => f.startsWith('apps/web/src/')).length).toBeGreaterThan(500);
    expect(FILES.filter((f) => f.startsWith('scripts/')).length).toBeGreaterThan(200);
    for (const f of ALLOWED) expect(FILES, f).toContain(f);
  });

  it('is named only by its redirect, its test and the generated route tree', () => {
    expect(namingFiles(FILES, readText)).toEqual([]);
  });

  it('still has its redirect, which names it', () => {
    for (const f of ['apps/web/src/routes/admin.imports.tsx', 'apps/web/src/routeTree.gen.ts']) {
      expect(readText(f), f).toContain(OLD_PAGE);
    }
  });

  it('catches a file that names it, and nothing that only starts the same way', () => {
    const bodies: Record<string, string> = {
      'docs/a.md': `See ${OLD_PAGE}?run=x for the run.`,
      'scripts/b.sh': `echo "${OLD_PAGE}"`,
      'apps/web/src/c.ts': `const p = '${OLD_PAGE}-legacy';`,
      'apps/web/src/d.ts': `const p = '${OLD_PAGE}s';`,
      'apps/web/src/e.ts': "const p = '/admin/machinery/enrichment';",
      'apps/web/src/routes/admin.imports.tsx': `createFileRoute('${OLD_PAGE}')`,
    };
    expect(namingFiles(Object.keys(bodies), (f) => bodies[f] ?? null)).toEqual([
      'docs/a.md',
      'scripts/b.sh',
    ]);
  });
});
