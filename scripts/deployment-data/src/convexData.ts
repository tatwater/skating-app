/**
 * **Export and import** (B07 §3.2, §3.3, §5): the Convex CLI's `export` and `import`, run the way the
 * preflight runs it, so a file only ever comes from, or goes to, the deployment named.
 *
 * - The CLI runs from an empty temporary folder (no env file) without a deployment-choosing variable
 *   ({@link childEnv}), with `--deployment <its own name>`; before anything is read or written the
 *   deployment that answers is proven to be the one named, of the tier's type
 *   ({@link proveDeployment}). An *Ignoring `--…`* line from the CLI stops the run.
 * - `export` writes the snapshot without file storage to `<out>.partial.zip` (the CLI takes a path
 *   ending `.zip` as a file) and moves it into place only when the CLI has finished; an output inside
 *   the repository, one that exists, and a partial left by an earlier run are refused first.
 * - `import` onto production keeps the CLI's default mode, which refuses any table that holds rows,
 *   and takes only a seed (one profile row at most: the founder's). `import` onto dev is `--replace`,
 *   and takes only a refresh's ZIP (every table it lists in the refresh set), so a full export can
 *   never replace dev's own tables. `--yes` answers the CLI's confirmation, which the child (with no
 *   terminal) can't otherwise give.
 */

import { link, rm, stat, unlink } from 'node:fs/promises';
import { REFRESH_TABLES } from '@skating/convex/tableRulings';
import {
  type CliRunner,
  failure,
  inCliFolder,
  proveDeployment,
  refuseIgnored,
  runCli,
} from './preflight';
import { openSnapshot, rowsOf } from './snapshot';
import { Stop } from './stop';
import type { Tier } from './variables';

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

/** The partial file an export writes first: still a `.zip`, which the CLI needs to write a file. */
export function partialOf(out: string): string {
  if (!out.endsWith('.zip')) throw new Stop(`the export's --out must end in .zip: ${out}`);
  return `${out.slice(0, -'.zip'.length)}.partial.zip`;
}

/** Exports the deployment named, without file storage, to `out` (already refused inside the repo). */
export async function exportDeployment(
  deployment: string,
  tier: Tier,
  out: string,
  run: CliRunner = runCli,
): Promise<{ type: string; name: string; bytes: number }> {
  const partial = partialOf(out);
  if (await exists(out)) throw new Stop(`refused: ${out} already exists`);
  if (await exists(partial)) {
    throw new Stop(
      `refused: ${partial} is left from an earlier run; delete it once you've checked no other run is writing it`,
    );
  }
  return inCliFolder(async (dir) => {
    const proven = await proveDeployment(deployment, tier, dir, run);
    try {
      const done = await run(['export', '--deployment', deployment, '--path', partial], dir);
      refuseIgnored(done.stderr);
      if (done.code !== 0) throw failure('convex export', done.code, done.stderr);
      if (!(await exists(partial))) throw new Stop('convex export finished but wrote no file');
      await link(partial, out).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'EEXIST') throw new Stop(`refused: ${out} appeared while exporting`);
        throw error;
      });
      await unlink(partial);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
    return { ...proven, bytes: (await stat(out)).size };
  });
}

/** What the file will write: its tables and rows, counted from the ZIP itself. */
export interface ImportPlan {
  tables: number;
  rows: number;
}

/**
 * What a file must be to go to a tier, a seed to production and a refresh's ZIP to dev, and what it
 * holds.
 */
export async function checkImportFile(file: string, tier: Tier): Promise<ImportPlan> {
  const snapshot = await openSnapshot(file);
  if (tier === 'dev') {
    const refreshes = new Set<string>(REFRESH_TABLES);
    const foreign = snapshot.tables
      .map((t) => t.name)
      .filter((t) => !refreshes.has(t))
      .sort();
    if (foreign.length > 0) {
      throw new Stop(
        `refused: ${file} lists ${foreign.length} table(s) a refresh never writes (${foreign.slice(0, 3).join(', ')}${foreign.length > 3 ? ', …' : ''}). An import onto dev replaces each table it lists, so it takes only a refresh's ZIP.`,
      );
    }
  } else {
    if (!snapshot.tables.some((t) => t.name === 'profiles')) {
      throw new Stop(`refused: ${file} has no profiles table, so it isn’t a seed`);
    }
    let profiles = 0;
    for await (const _ of rowsOf(snapshot, 'profiles')) profiles++;
    if (profiles > 1) {
      throw new Stop(
        `refused: ${file} holds ${profiles} profile rows; a seed holds the founder’s alone, so this isn’t one. Production takes only the seed.`,
      );
    }
  }
  let rows = 0;
  for (const t of snapshot.tables) for await (const _ of rowsOf(snapshot, t.name)) rows++;
  return { tables: snapshot.tables.length, rows };
}

/** A name as the CLI lists a table. */
const TABLE_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * How many tables the deployment lists (`convex data`), or null when the CLI can't say. Table names
 * only; no row is read.
 */
export async function countTables(
  deployment: string,
  dir: string,
  run: CliRunner,
): Promise<number | null> {
  const listed = await run(['data', '--deployment', deployment], dir).catch(() => null);
  if (listed?.code !== 0 || /Ignoring `--/.test(listed.stderr)) return null;
  const names = listed.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (names.length === 0) return /no tables/.test(listed.stderr + listed.stdout) ? 0 : null;
  return names.every((n) => TABLE_NAME.test(n)) ? names.length : null;
}

/** What a failed import onto production left there, in words the operator can act on. */
function productionAfter(before: number | null, after: number | null): string {
  if (after === 0) return 'Production is still empty: it lists no tables.';
  if (after === null) {
    return 'Whether production is still empty couldn’t be told: look at its dashboard before trying again.';
  }
  return `Production now lists ${after} table(s) (${before ?? 'an unknown number'} before the import), so it may not be empty: look at its dashboard, and clear every table before trying again (import-data onto production takes only empty tables).`;
}

/**
 * Imports `file` into the deployment named: production only into empty tables, dev by replacing.
 * Before it starts it prints what it is about to write (the deployment, the file, its tables and
 * rows) and, on production, how many tables the deployment lists now; a failure on production says
 * whether production is still empty.
 */
export async function importDeployment(
  deployment: string,
  tier: Tier,
  file: string,
  run: CliRunner = runCli,
  print: (line: string) => void = () => undefined,
): Promise<{ type: string; name: string; added: number | null }> {
  const plan = await checkImportFile(file, tier);
  return inCliFolder(async (dir) => {
    const proven = await proveDeployment(deployment, tier, dir, run);
    const production = tier === 'production';
    const before = production ? await countTables(deployment, dir, run) : null;
    print(
      `about to import into ${proven.type} deployment ${proven.name}: ${file}, ${plan.tables} table(s), ${plan.rows} row(s)${
        production
          ? `, into empty tables only; it lists ${before ?? 'an unknown number of'} table(s) now`
          : ', replacing each table it lists'
      }`,
    );
    const mode = production ? [] : ['--replace'];
    const done = await run(['import', '--deployment', deployment, ...mode, '--yes', file], dir);
    refuseIgnored(done.stderr);
    if (done.code !== 0) {
      const stop = failure('convex import', done.code, done.stderr);
      if (production) {
        stop.message = `${stop.message}\n${productionAfter(before, await countTables(deployment, dir, run))}`;
      }
      throw stop;
    }
    const added = /Added (\d+) documents/.exec(done.stderr);
    return { ...proven, added: added ? Number(added[1]) : null };
  });
}
