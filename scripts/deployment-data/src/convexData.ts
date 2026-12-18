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
 *   never replace dev's own tables. Onto dev, `--yes` answers the CLI's confirmation of the tables it
 *   replaces, which the child (with no terminal) can't otherwise give. Onto production there is no
 *   `--yes`: an import into empty tables asks nothing, and with another import still running there
 *   the CLI refuses to start rather than start a second.
 * - A failed import says whether it may still be running ({@link importOutcome}); "production is still
 *   empty" is said only once it is known to have ended.
 */

import { link, rm, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { REFRESH_TABLES, SEED_TABLES } from '@skating/convex/tableRulings';
import {
  ANSI,
  type CliRunner,
  failure,
  inCliFolder,
  proveDeployment,
  refuseIgnored,
  runCli,
} from './preflight';
import { openSnapshot, rowsOf, TABLES_ENTRY } from './snapshot';
import { Stop } from './stop';
import type { Tier } from './variables';
import { ZipWriter } from './zip';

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
  const outsideTheSeed: string[] = [];
  for (const t of snapshot.tables) {
    let held = 0;
    for await (const _ of rowsOf(snapshot, t.name)) held++;
    rows += held;
    if (tier === 'production' && held > 0 && !SEED_TABLES.has(t.name)) outsideTheSeed.push(t.name);
  }
  // The seed writes rows only into the carry and seed-only tables, so a file with rows anywhere
  // else (a dev export that happens to hold one profile, say) isn't a seed, however few its people.
  if (outsideTheSeed.length > 0) {
    outsideTheSeed.sort();
    throw new Stop(
      `refused: ${file} holds rows in ${outsideTheSeed.length} table(s) the seed never fills (${outsideTheSeed.slice(0, 3).join(', ')}${outsideTheSeed.length > 3 ? ', …' : ''}), so it isn't a seed. Production takes only the seed.`,
    );
  }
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

/**
 * What a failed `convex import` says about the import, in the CLI's own words (1.50):
 *
 * - `running`: *Import is continuing to run on the server*: the CLI stopped waiting, the import didn't;
 * - `another`: *There is already a snapshot import in progress*, then *(Start another import?)*:
 *   without `--yes` the CLI can't ask, with no terminal, so it refuses to start a second; nothing
 *   was started, but one is running;
 * - `ended`: *Importing data from … failed*: the server's import reached its final state, failed, and
 *   wrote nothing (an import is all or nothing);
 * - `unknown`: anything else, a killed command among them. An import may have started.
 */
export type ImportOutcome = 'running' | 'another' | 'ended' | 'unknown';

export function importOutcome(stderr: string): ImportOutcome {
  if (/Import is continuing to run on the server/.test(stderr)) return 'running';
  if (
    /There is already a snapshot import in progress/.test(stderr) &&
    /\(Start another import\?\)/.test(stderr)
  ) {
    return 'another';
  }
  if (/Importing data from .* failed/.test(stderr)) return 'ended';
  return 'unknown';
}

/** Where the dashboard lists imports, for the words below. */
const IMPORTS_ON_THE_DASHBOARD = 'its dashboard’s Data page lists snapshot imports and their state';

/**
 * What a failed import left on the deployment, in words the operator can act on. "Still empty" is
 * said only once the import is known to have ended: one still running could write a table a moment
 * later.
 */
export function afterFailure(
  outcome: ImportOutcome,
  where: string,
  production: boolean,
  before: number | null,
  after: number | null,
): string {
  if (outcome === 'running') {
    return `The import is still running on ${where}. Wait for it to finish there (${IMPORTS_ON_THE_DASHBOARD}) before doing anything else: don’t clear a table or try again until it has.`;
  }
  if (outcome === 'another') {
    return `Nothing was started: another import is still running on ${where}. Wait for it to finish (${IMPORTS_ON_THE_DASHBOARD}) before doing anything else.`;
  }
  if (outcome === 'unknown') {
    return `The import may still be running on ${where}: look for one in progress on its dashboard (${IMPORTS_ON_THE_DASHBOARD}), and wait for it to finish before doing anything else.`;
  }
  if (!production) return `The import ended without writing anything to ${where}.`;
  if (after === 0) return 'The import ended, and production is still empty: it lists no tables.';
  if (after === null) {
    return 'The import ended, but whether production is still empty couldn’t be told: look at its dashboard before trying again.';
  }
  return `The import ended, but production now lists ${after} table(s) (${before ?? 'an unknown number'} before the import), so it may not be empty: look at its dashboard, and clear every table before trying again (import-data onto production takes only empty tables).`;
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
    // Production: no `--yes`, so the CLI refuses to start while another import is running there (it
    // can't ask, with no terminal) rather than start a second. Dev: `--replace` asks to confirm the
    // tables it replaces, which `--yes` answers.
    const mode = production ? [] : ['--replace', '--yes'];
    const done = await run(['import', '--deployment', deployment, ...mode, file], dir);
    refuseIgnored(done.stderr);
    if (done.code !== 0) {
      const stop = failure('convex import', done.code, done.stderr);
      const outcome = importOutcome(done.stderr.replace(ANSI, ''));
      const after =
        production && outcome === 'ended' ? await countTables(deployment, dir, run) : null;
      stop.message = `${stop.message}\n${afterFailure(outcome, `${proven.type} deployment ${proven.name}`, production, before, after)}`;
      throw stop;
    }
    const added = /Added (\d+) documents/.exec(done.stderr);
    return { ...proven, added: added ? Number(added[1]) : null };
  });
}

/**
 * **Empties production before its first deploy** (B07 §3, a cutover abandoned after the seed's
 * import): the CLI's `import --replace-all` of a ZIP that lists no table, which on a deployment with
 * no schema deletes every table. The seed's import keeps the empty-tables mode, which refuses a table
 * that exists even when it holds no rows, so the tables must go, not only their rows.
 *
 * Production only, and only while it has never been deployed (`convex function-spec` lists no
 * function): after the first deploy the cutover is done, and emptying production is a new decision
 * for the founder, never this command. Says what it is about to delete before it does, and ends by
 * listing production's tables again.
 */
export async function emptyProduction(
  deployment: string,
  run: CliRunner = runCli,
  print: (line: string) => void = () => undefined,
): Promise<{ type: string; name: string }> {
  return inCliFolder(async (dir) => {
    const proven = await proveDeployment(deployment, 'production', dir, run);
    const where = `${proven.type} deployment ${proven.name}`;
    const spec = await run(['function-spec', '--deployment', deployment], dir);
    refuseIgnored(spec.stderr);
    if (spec.code !== 0) throw failure('convex function-spec', spec.code, spec.stderr);
    let functions: unknown;
    try {
      functions = (JSON.parse(spec.stdout) as { functions?: unknown }).functions;
    } catch {
      functions = undefined;
    }
    if (!Array.isArray(functions)) {
      throw new Stop(`couldn’t tell whether ${where} has been deployed; nothing was done`);
    }
    if (functions.length > 0) {
      throw new Stop(
        `${where} has been deployed (it lists ${functions.length} function(s)): the cutover is past its first deploy, so emptying it is the founder’s new decision, not this command’s; nothing was done`,
      );
    }
    const before = await countTables(deployment, dir, run);
    print(
      `about to delete every table on ${where}, which has never been deployed: it lists ${before ?? 'an unknown number of'} table(s)`,
    );
    const empty = join(dir, 'empty.zip');
    const zip = await ZipWriter.create(empty);
    await zip.add(TABLES_ENTRY, '');
    await zip.finish();
    // `--yes`: a replace asks to confirm what it deletes, which the child can't answer.
    const done = await run(
      ['import', '--deployment', deployment, '--replace-all', '--yes', empty],
      dir,
    );
    refuseIgnored(done.stderr);
    if (done.code !== 0) {
      const stop = failure('convex import --replace-all', done.code, done.stderr);
      stop.message = `${stop.message}\n${afterFailure(importOutcome(done.stderr.replace(ANSI, '')), where, false, before, null)}`;
      throw stop;
    }
    const after = await countTables(deployment, dir, run);
    if (after !== 0) {
      throw new Stop(
        `the import ended, but ${where} lists ${after ?? 'an unknown number of'} table(s): look at its dashboard (another import may have been running)`,
      );
    }
    return proven;
  });
}
