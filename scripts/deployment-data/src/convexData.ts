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

/** What a file must be to go to a tier: a seed to production, a refresh's ZIP to dev. */
export async function checkImportFile(file: string, tier: Tier): Promise<void> {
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
    return;
  }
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

/** Imports `file` into the deployment named: production only into empty tables, dev by replacing. */
export async function importDeployment(
  deployment: string,
  tier: Tier,
  file: string,
  run: CliRunner = runCli,
): Promise<{ type: string; name: string; added: number | null }> {
  await checkImportFile(file, tier);
  return inCliFolder(async (dir) => {
    const proven = await proveDeployment(deployment, tier, dir, run);
    const mode = tier === 'production' ? [] : ['--replace'];
    const done = await run(['import', '--deployment', deployment, ...mode, '--yes', file], dir);
    refuseIgnored(done.stderr);
    if (done.code !== 0) throw failure('convex import', done.code, done.stderr);
    const added = /Added (\d+) documents/.exec(done.stderr);
    return { ...proven, added: added ? Number(added[1]) : null };
  });
}
