/**
 * **A link a loader prints is where its run lists** (B01-8d-2, D351). The old imports page retired into
 * Machinery's Corpus and Enrichment pages, each run on the one `@skating/core`'s `RUN_LISTING` names.
 * A link printed by a loader or written in a `scripts/` README that pointed at the old page, or at
 * the wrong one of the two, sends the operator to a page that doesn't list the run (a redirect keeps
 * the old printed URLs landing, Ma67, but nothing new may print one).
 *
 * So, over every tracked file under `scripts/`:
 *
 * 1. nothing names the old page's path, but the one test that asserts the campaign script doesn't
 *    print it (escaped here, so a repo-wide grep for the path finds only that test);
 * 2. TypeScript never spells a Machinery path: it builds one with `@skating/run-log`'s
 *    `consolePagePath` / `consoleRunPath` / `corpusCampaignPath`, which read the listing table —
 *    only that module (`consoleUrl.ts`) and tests may spell one;
 * 3. a shell script that prints a Machinery path is in {@link SHELL_LINKS} with the kind its runs
 *    record, and every path it prints is that kind's page (or Corpus's campaign page for the
 *    campaign script) — a script's kinds moving pages fails here;
 * 4. a README names only a page that exists.
 *
 * Read off disk, so it lives here (D236): the scripts are in other packages.
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ImportRunKind } from '@skating/run-log';
import { describe, expect, it } from 'vitest';
import {
  CONSOLE_PAGE_PATHS,
  consolePagePath,
  MACHINERY_PATH,
} from '../../../scripts/run-log/src/consoleUrl';

const REPO = resolve(__dirname, '../../..');

/** The one file allowed to name the old page: it asserts the campaign script doesn't print it. */
const OLD_PAGE_ALLOWED = new Set(['scripts/etl/src/runCorpus.test.ts']);

/** Each shell script that prints a console link, and the kind of run it reports on. */
const SHELL_LINKS: Readonly<Record<string, ImportRunKind>> = {
  'scripts/etl/run-corpus.sh': 'corpus_campaign',
  'scripts/etl/run-canonical.sh': 'canonical_water',
  'scripts/aerial/run-aerial.sh': 'aerial_select',
};

/** The module that builds every link, the only TypeScript allowed to spell a path. */
const BUILDER = 'scripts/run-log/src/consoleUrl.ts';

const FILES = execSync('git ls-files scripts', { cwd: REPO, encoding: 'utf8' })
  .split('\n')
  .filter((f) => f !== '' && !f.includes('/.raw') && !f.includes('/.scratch'));

const text = (file: string) => readFileSync(resolve(REPO, file), 'utf8');

/** Every `/admin/machinery…` path in `body`, without a trailing query or punctuation. */
const machineryPaths = (body: string) =>
  [...body.matchAll(/\/admin\/machinery(?:\/[a-z]+)?/g)].map((m) => m[0]);

const PAGES = new Set([MACHINERY_PATH, ...Object.values(CONSOLE_PAGE_PATHS)]);

describe('the console links under scripts/', () => {
  it('reads the files it means to', () => {
    // Floors, so a guard that read nothing can't pass.
    expect(FILES.filter((f) => f.endsWith('.ts')).length).toBeGreaterThan(200);
    expect(FILES.filter((f) => f.endsWith('.sh')).length).toBeGreaterThanOrEqual(
      Object.keys(SHELL_LINKS).length,
    );
  });

  it('never names the retired imports page', () => {
    const naming = FILES.filter(
      (f) => !OLD_PAGE_ALLOWED.has(f) && /\/admin\/imports\b/.test(text(f)),
    );
    expect(naming).toEqual([]);
    for (const f of OLD_PAGE_ALLOWED) {
      expect(text(f)).toMatch(/not\.toContain\('\/admin\/imports'\)/);
    }
  });

  it("builds every TypeScript link with run-log's helper, never by hand", () => {
    const spelled = FILES.filter(
      (f) =>
        f.endsWith('.ts') &&
        !f.endsWith('.test.ts') &&
        f !== BUILDER &&
        machineryPaths(text(f)).length > 0,
    );
    expect(spelled).toEqual([]);
  });

  it("prints, from each shell script, its run's page", () => {
    const printing = FILES.filter((f) => f.endsWith('.sh') && machineryPaths(text(f)).length > 0);
    expect(printing.sort()).toEqual(Object.keys(SHELL_LINKS).sort());
    for (const [file, kind] of Object.entries(SHELL_LINKS)) {
      const paths = machineryPaths(text(file));
      expect(paths.length, `${file} prints no link`).toBeGreaterThan(0);
      for (const path of paths) expect(path, file).toBe(consolePagePath(kind));
    }
  });

  it('names only pages that exist in the READMEs', () => {
    const readmes = FILES.filter((f) => f.endsWith('.md'));
    expect(readmes.length).toBeGreaterThan(5);
    for (const f of readmes) {
      for (const path of machineryPaths(text(f)))
        expect(PAGES.has(path), `${f}: ${path}`).toBe(true);
    }
  });
});
