import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { checkImportFile, exportDeployment, importDeployment, partialOf } from './convexData';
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
function fakeCli(
  type: string,
  name: string,
  then: (args: readonly string[]) => Promise<{ code: number; stdout: string; stderr: string }>,
) {
  const seen: { args: readonly string[]; files: string[] }[] = [];
  const run: CliRunner = async (args, cwd) => {
    seen.push({ args, files: await readdir(cwd) });
    if (args[0] === 'env') return { code: 0, stdout: '', stderr: notFound(type, name) };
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

  test('onto production: proven, the default mode (empty tables only), a seed only', async () => {
    const file = await seedZip();
    const { run, seen } = fakeCli('prod', 'happy-animal-123', added(2));
    expect(await importDeployment('happy-animal-123', 'production', file, run)).toEqual({
      type: 'prod',
      name: 'happy-animal-123',
      added: 2,
    });
    expect(seen.map((s) => s.args)).toEqual([
      ['env', 'get', PROBE, '--deployment', 'happy-animal-123'],
      ['import', '--deployment', 'happy-animal-123', '--yes', file],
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
    expect(never.seen).toHaveLength(0);
  });

  test('onto dev: proven, by replacing, a refresh’s ZIP only', async () => {
    const file = await refreshZip();
    const { run, seen } = fakeCli('dev', 'happy-animal-123', added(1));
    expect((await importDeployment('happy-animal-123', 'dev', file, run)).added).toBe(1);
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
      stderr: 'Error: Table "putIns" is not empty',
    }));
    await expect(importDeployment('happy-animal-123', 'dev', file, failed.run)).rejects.toThrow(
      'convex import failed (exit 1): Error: Table …',
    );
    const quiet = fakeCli('dev', 'happy-animal-123', async () => ({
      code: 0,
      stdout: '',
      stderr: '',
    }));
    expect((await importDeployment('happy-animal-123', 'dev', file, quiet.run)).added).toBeNull();
  });
});
