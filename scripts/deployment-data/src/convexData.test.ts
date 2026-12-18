import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  checkImportFile,
  emptyProduction,
  exportDeployment,
  importDeployment,
  partialOf,
} from './convexData';
import { importOutcome } from './importOutcome';
import { type CliRunner, PROBE } from './preflight';
import { row, tempDir, writeSnapshot } from './testing';

let dir: string;
let cleanup: () => Promise<void>;
let n = 0;
beforeAll(async () => ({ dir, cleanup } = await tempDir()));
afterAll(() => cleanup());
const path = (name = `f${n++}.zip`) => join(dir, name);

const notFound = (type: string, name: string) =>
  `✖ Environment variable "${PROBE}" not found (on \u001b[1m${type}\u001b[22m deployment \u001b[1m${name}\u001b[22m)\n`;

/**
 * A CLI that answers the probe as `type`/`name`, then does `then` for the export or import; records
 * every call with the files of the folder it ran in.
 */
type Answer = { code: number; stdout: string; stderr: string };
const noTables: Answer = { code: 0, stdout: '', stderr: 'There are no tables in the database.\n' };

function fakeCli(
  type: string,
  name: string,
  then: (args: readonly string[]) => Promise<Answer>,
  data: () => Answer = () => noTables,
) {
  const seen: { args: readonly string[]; files: string[] }[] = [];
  const run: CliRunner = async (args, cwd) => {
    seen.push({ args, files: await readdir(cwd) });
    if (args[0] === 'env') return { code: 0, stdout: '', stderr: notFound(type, name) };
    if (args[0] === 'data') return data();
    return then(args);
  };
  return { run, seen };
}

const writesTo = (args: readonly string[]) => args[args.indexOf('--path') + 1] as string;

describe('export-data', () => {
  test('proves the deployment, exports without file storage to a partial, and moves it into place', async () => {
    const out = path('dev.zip');
    const { run, seen } = fakeCli('dev', 'happy-animal-123', async (args) => {
      await writeFile(writesTo(args), 'zip bytes');
      return { code: 0, stdout: '', stderr: `✔ Downloaded snapshot export to ${writesTo(args)}` };
    });
    const done = await exportDeployment('happy-animal-123', 'dev', out, run);
    expect(done).toEqual({ type: 'dev', name: 'happy-animal-123', bytes: 9 });
    expect(seen).toEqual([
      { args: ['env', 'get', PROBE, '--deployment', 'happy-animal-123'], files: ['package.json'] },
      {
        args: [
          'export',
          '--deployment',
          'happy-animal-123',
          '--path',
          join(dir, 'dev.partial.zip'),
        ],
        files: ['package.json'],
      },
    ]);
    expect(await readFile(out, 'utf8')).toBe('zip bytes');
    expect(existsSync(partialOf(out))).toBe(false);
  });

  test('refuses before asking anything: an output that exists, a partial left, a name it can’t prove', async () => {
    const never = fakeCli('dev', 'happy-animal-123', async () => {
      throw new Error('never asked');
    });
    const there = path();
    await writeFile(there, '');
    await expect(exportDeployment('happy-animal-123', 'dev', there, never.run)).rejects.toThrow(
      `refused: ${there} already exists`,
    );
    const left = path();
    await writeFile(partialOf(left), '');
    await expect(exportDeployment('happy-animal-123', 'dev', left, never.run)).rejects.toThrow(
      'is left from an earlier run',
    );
    expect(() => partialOf(path('dev.json'))).toThrow('must end in .zip');
    for (const name of ['prod', 'dev', 'team:project:prod', 'local']) {
      await expect(exportDeployment(name, 'dev', path(), never.run)).rejects.toThrow(
        'name the deployment by its own name',
      );
    }
    expect(never.seen).toHaveLength(0);
    // Another deployment, or another tier, answering: nothing is exported.
    for (const [type, name] of [
      ['dev', 'other-animal-9'],
      ['prod', 'happy-animal-123'],
    ] as const) {
      const other = fakeCli(type, name, async () => {
        throw new Error('never asked');
      });
      await expect(exportDeployment('happy-animal-123', 'dev', path(), other.run)).rejects.toThrow(
        'nothing was done',
      );
      expect(other.seen).toHaveLength(1);
    }
  });

  test('a failed export leaves no partial, and its error is redacted', async () => {
    const out = path();
    const { run } = fakeCli('dev', 'happy-animal-123', async (args) => {
      await writeFile(writesTo(args), 'half');
      return { code: 1, stdout: '', stderr: 'Error: export failed for "jane@example.com"' };
    });
    const error = await exportDeployment('happy-animal-123', 'dev', out, run).catch(
      (e: Error) => e,
    );
    expect((error as Error).message).toBe(
      'convex export failed (exit 1): Error: export failed for …',
    );
    expect(existsSync(partialOf(out))).toBe(false);
    expect(existsSync(out)).toBe(false);
    const ignored = fakeCli('dev', 'happy-animal-123', async () => ({
      code: 0,
      stdout: '',
      stderr: 'Ignoring `--deployment` and using deployment from CONVEX_DEPLOY_KEY',
    }));
    await expect(exportDeployment('happy-animal-123', 'dev', path(), ignored.run)).rejects.toThrow(
      'the CLI ignored the deployment named',
    );
    const nothing = fakeCli('dev', 'happy-animal-123', async () => ({
      code: 0,
      stdout: '',
      stderr: '',
    }));
    await expect(exportDeployment('happy-animal-123', 'dev', path(), nothing.run)).rejects.toThrow(
      'convex export finished but wrote no file',
    );
  });
});

describe('import-data', () => {
  const seedZip = () =>
    writeSnapshot(path(), { rows: { profiles: [row('profiles', 1)], putIns: [row('putIns', 1)] } });
  const refreshZip = () =>
    writeSnapshot(path(), {
      tables: ['putIns', 'regionStats'],
      rows: { putIns: [row('putIns', 1)] },
    });
  const added = (count: number) => async () => ({
    code: 0,
    stdout: '',
    stderr: `✔ Added ${count} documents.\n`,
  });

  test('onto production: proven, says what it will write, the default mode (empty tables only), a seed only', async () => {
    const file = await seedZip();
    const { run, seen } = fakeCli('prod', 'happy-animal-123', added(2));
    const said: string[] = [];
    expect(
      await importDeployment('happy-animal-123', 'production', file, run, (l) => said.push(l)),
    ).toEqual({
      type: 'prod',
      name: 'happy-animal-123',
      added: 2,
    });
    expect(seen.map((s) => s.args)).toEqual([
      ['env', 'get', PROBE, '--deployment', 'happy-animal-123'],
      ['data', '--deployment', 'happy-animal-123'],
      // No --yes on production: with another import running the CLI refuses rather than start one.
      ['import', '--deployment', 'happy-animal-123', file],
    ]);
    const tables = (await checkImportFile(file, 'production')).tables;
    expect(tables).toBeGreaterThan(100);
    expect(said).toEqual([
      `about to import into prod deployment happy-animal-123: ${file}, ${tables} table(s), 2 row(s), into empty tables only; it lists 0 table(s) now`,
    ]);
    // A full export isn't a seed: refused before the CLI is asked anything.
    const full = await writeSnapshot(path(), {
      rows: { profiles: [row('profiles', 1), row('profiles', 2)] },
    });
    const never = fakeCli('prod', 'happy-animal-123', added(0));
    await expect(
      importDeployment('happy-animal-123', 'production', full, never.run),
    ).rejects.toThrow('holds 2 profile rows; a seed holds the founder’s alone');
    const noProfiles = await writeSnapshot(path(), { tables: ['putIns'], rows: {} });
    await expect(checkImportFile(noProfiles, 'production')).rejects.toThrow(
      'has no profiles table, so it isn’t a seed',
    );
    // One profile isn't enough: an export with rows where the seed writes none isn't a seed either.
    const onePerson = await writeSnapshot(path(), {
      rows: { profiles: [row('profiles', 1)], cronTicks: [row('cronTicks', 1)] },
    });
    await expect(
      importDeployment('happy-animal-123', 'production', onePerson, never.run),
    ).rejects.toThrow('holds rows in 1 table(s) the seed never fills (cronTicks)');
    expect(never.seen).toHaveLength(0);
  });

  test('a failed import onto production says production is still empty only once the import has ended', async () => {
    const file = await seedZip();
    const ended = async () => ({
      code: 1,
      stdout: '',
      stderr: `✖ Importing data from "${file}" (on prod deployment happy-animal-123) failed\n\nTable auditBodyLinks already exists. Please choose a new table name or use replace/append modes.\n`,
    });
    const listing = (...answers: Answer[]) => {
      let i = 0;
      return () => answers[Math.min(i++, answers.length - 1)] as Answer;
    };
    const tables = (n: number): Answer => ({
      code: 0,
      stdout: Array.from({ length: n }, (_, i) => `table${i}`).join('\n'),
      stderr: '',
    });
    for (const [answers, says] of [
      [[noTables], 'The import ended, and production is still empty: it lists no tables.'],
      [
        [noTables, tables(3)],
        'The import ended, but production now lists 3 table(s) (0 before the import), so it may not be empty',
      ],
      [
        [noTables, { code: 1, stdout: '', stderr: 'network' }],
        'whether production is still empty couldn’t be told',
      ],
      [
        [{ code: 0, stdout: 'not a table!', stderr: '' }, tables(2)],
        'production now lists 2 table(s) (an unknown number before the import)',
      ],
      [[{ code: 0, stdout: '', stderr: '' }], 'couldn’t be told'],
    ] as const) {
      const cli = fakeCli('prod', 'happy-animal-123', ended, listing(...answers));
      const error = (await importDeployment('happy-animal-123', 'production', file, cli.run).catch(
        (e: unknown) => e,
      )) as Error;
      // The refusal keeps the table's name through the redaction; the file's path doesn't show.
      expect(error.message).toContain(
        'convex import failed (exit 1): ✖ Importing data from … | Table auditBodyLinks already exists.',
      );
      expect(error.message).toContain(says);
    }
  });

  test('an import that may still be running never reads as failed, nor production as empty', async () => {
    const file = await seedZip();
    const cases = [
      [
        '- Importing\n✖ WARNING: Import is continuing to run on the server. Visit https://dashboard.convex.dev/d/happy-animal-123/data?showImports=true to monitor its progress.\n',
        'The import is still running on prod deployment happy-animal-123. Wait for it to finish there',
      ],
      [
        'There is already a snapshot import in progress. You can view its progress at https://dashboard.convex.dev/d/happy-animal-123/data?showImports=true.\n✖ Cannot prompt for input in non-interactive terminals. (Start another import?)\n',
        'Nothing was started: another import is still running on prod deployment happy-animal-123.',
      ],
      [
        '',
        'The import may still be running on prod deployment happy-animal-123: look for one in progress',
      ],
      ['Error: fetch failed\n', 'The import may still be running'],
    ] as const;
    for (const [stderr, says] of cases) {
      const cli = fakeCli('prod', 'happy-animal-123', async () => ({
        code: 1,
        stdout: '',
        stderr,
      }));
      const error = (await importDeployment('happy-animal-123', 'production', file, cli.run).catch(
        (e: unknown) => e,
      )) as Error;
      expect(error.message).toContain(says);
      expect(error.message).toContain('before doing anything else');
      expect(error.message).not.toContain('still empty');
      // Production isn't asked for its tables after a failure that may still be writing.
      expect(cli.seen.filter((s) => s.args[0] === 'data')).toHaveLength(1);
    }
  });

  test('the outcome is read from the CLI’s own words', () => {
    expect(importOutcome('✖ Importing data from "x.zip" failed\n\nboom')).toBe('ended');
    expect(importOutcome('WARNING: Import is continuing to run on the server.')).toBe('running');
    expect(
      importOutcome('There is already a snapshot import in progress.\n(Start another import?)'),
    ).toBe('another');
    // With --yes (dev) the CLI notes the other import and starts its own: not "nothing was started".
    expect(
      importOutcome(
        'There is already a snapshot import in progress.\n✖ Importing data from "x" failed',
      ),
    ).toBe('ended');
    expect(importOutcome('Killed')).toBe('unknown');
    // With or without the CLI's colors.
    expect(
      importOutcome('\u001b[33mWARNING: Import is continuing to run on the server.\u001b[39m'),
    ).toBe('running');
  });

  test('onto dev: proven, by replacing, a refresh’s ZIP only', async () => {
    const file = await refreshZip();
    const { run, seen } = fakeCli('dev', 'happy-animal-123', added(1));
    const said: string[] = [];
    expect(
      (await importDeployment('happy-animal-123', 'dev', file, run, (l) => said.push(l))).added,
    ).toBe(1);
    expect(said).toEqual([
      `about to import into dev deployment happy-animal-123: ${file}, 2 table(s), 1 row(s), replacing each table it lists`,
    ]);
    expect(seen.map((s) => s.args[0])).not.toContain('data');
    expect(seen.map((s) => s.args).at(-1)).toEqual([
      'import',
      '--deployment',
      'happy-animal-123',
      '--replace',
      '--yes',
      file,
    ]);
    const never = fakeCli('dev', 'happy-animal-123', added(0));
    await expect(
      importDeployment('happy-animal-123', 'dev', await seedZip(), never.run),
    ).rejects.toThrow(
      /lists \d+ table\(s\) a refresh never writes \(.*\)\. An import onto dev replaces each table it lists/,
    );
    expect(never.seen).toHaveLength(0);
  });

  test('stops on the wrong deployment, an ignored name, or a failed import', async () => {
    const file = await refreshZip();
    const prodAnswers = fakeCli('prod', 'happy-animal-123', added(1));
    await expect(
      importDeployment('happy-animal-123', 'dev', file, prodAnswers.run),
    ).rejects.toThrow('is a prod deployment, not dev; nothing was done');
    expect(prodAnswers.seen).toHaveLength(1);
    const ignored = fakeCli('dev', 'happy-animal-123', async () => ({
      code: 0,
      stdout: '',
      stderr: 'Ignoring `--deployment` flags',
    }));
    await expect(importDeployment('happy-animal-123', 'dev', file, ignored.run)).rejects.toThrow(
      'the CLI ignored the deployment named',
    );
    const failed = fakeCli('dev', 'happy-animal-123', async () => ({
      code: 1,
      stdout: '',
      stderr:
        '✖ Importing data from "x.zip" failed\n\nError: Table "putIns" is not empty, nor "someone@example.com"',
    }));
    // A table of ours keeps its name though the CLI quotes it; anything else quoted is cut.
    await expect(importDeployment('happy-animal-123', 'dev', file, failed.run)).rejects.toThrow(
      'convex import failed (exit 1): ✖ Importing data from … | Error: Table putIns is not empty, nor …\nThe import ended without writing anything to dev deployment happy-animal-123.',
    );
    const quiet = fakeCli('dev', 'happy-animal-123', async () => ({
      code: 0,
      stdout: '',
      stderr: '',
    }));
    expect((await importDeployment('happy-animal-123', 'dev', file, quiet.run)).added).toBeNull();
  });
});

describe('empty-production', () => {
  const spec = (functions: unknown[]): Answer => ({
    code: 0,
    stdout: JSON.stringify({ url: 'https://x', functions }),
    stderr: '',
  });
  const tables = (n: number): Answer => ({
    code: 0,
    stdout: Array.from({ length: n }, (_, i) => `table${i}`).join('\n'),
    stderr: '',
  });
  /** Production before its first deploy: lists `before` tables, then `after` once emptied. */
  function production(answers: { spec?: Answer; importing?: Answer; after?: Answer } = {}) {
    let listed = 0;
    const seen: { args: readonly string[]; files: string[] }[] = [];
    const run: CliRunner = async (args, cwd) => {
      seen.push({ args, files: await readdir(cwd) });
      if (args[0] === 'env')
        return { code: 0, stdout: '', stderr: notFound('prod', 'happy-animal-123') };
      if (args[0] === 'function-spec') return answers.spec ?? spec([]);
      if (args[0] === 'data') return listed++ === 0 ? tables(153) : (answers.after ?? noTables);
      return answers.importing ?? { code: 0, stdout: '', stderr: '✔ Added 0 documents.\n' };
    };
    return { run, seen };
  }

  test('proves production, checks it was never deployed, says what it deletes, and replaces all with nothing', async () => {
    const { run, seen } = production();
    const said: string[] = [];
    expect(await emptyProduction('happy-animal-123', run, (l) => said.push(l))).toEqual({
      type: 'prod',
      name: 'happy-animal-123',
    });
    expect(said).toEqual([
      'about to delete every table on prod deployment happy-animal-123, which has never been deployed: it lists 153 table(s)',
    ]);
    const importing = seen.find((s) => s.args[0] === 'import');
    expect(importing?.args.slice(0, 5)).toEqual([
      'import',
      '--deployment',
      'happy-animal-123',
      '--replace-all',
      '--yes',
    ]);
    // The ZIP it imports lists no table, and is written in the CLI's own folder.
    expect(importing?.files.sort()).toEqual(['empty.zip', 'package.json']);
    expect(seen.map((s) => s.args[0])).toEqual(['env', 'function-spec', 'data', 'import', 'data']);
  });

  test('refuses a deployed production, a dev deployment, and a spec it can’t read, before deleting anything', async () => {
    const deployed = production({ spec: spec([{ identifier: 'a.js:b' }]) });
    await expect(emptyProduction('happy-animal-123', deployed.run)).rejects.toThrow(
      'prod deployment happy-animal-123 has been deployed (it lists 1 function(s)): the cutover is past its first deploy',
    );
    expect(deployed.seen.map((s) => s.args[0])).not.toContain('import');
    for (const answer of [
      { code: 0, stdout: 'not json', stderr: '' },
      { code: 0, stdout: '{}', stderr: '' },
    ]) {
      const unread = production({ spec: answer });
      await expect(emptyProduction('happy-animal-123', unread.run)).rejects.toThrow(
        'couldn’t tell whether prod deployment happy-animal-123 has been deployed; nothing was done',
      );
    }
    const failing = production({ spec: { code: 1, stdout: '', stderr: 'boom\n' } });
    await expect(emptyProduction('happy-animal-123', failing.run)).rejects.toThrow(
      'convex function-spec failed (exit 1): boom',
    );
    const dev = fakeCli('dev', 'happy-animal-123', async () => {
      throw new Error('never asked');
    });
    await expect(emptyProduction('happy-animal-123', dev.run)).rejects.toThrow(
      'is a dev deployment, not production; nothing was done',
    );
  });

  test('a failed or overtaken emptying says so, and never that production is empty', async () => {
    const running = production({
      importing: {
        code: 1,
        stdout: '',
        stderr: 'WARNING: Import is continuing to run on the server.\n',
      },
    });
    const error = (await emptyProduction('happy-animal-123', running.run).catch(
      (e: unknown) => e,
    )) as Error;
    expect(error.message).toContain(
      'The import is still running on prod deployment happy-animal-123',
    );
    const left = production({ after: tables(2) });
    await expect(emptyProduction('happy-animal-123', left.run)).rejects.toThrow(
      'the import ended, but prod deployment happy-animal-123 lists 2 table(s): look at its dashboard',
    );
  });
});
