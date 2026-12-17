import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { inputPath, outputPath, repoRoot, runFolder } from './paths';
import { tempDir } from './testing';

let dir: string;
let cleanup: () => Promise<void>;
beforeAll(async () => ({ dir, cleanup } = await tempDir()));
afterAll(() => cleanup());

describe('where the commands read and write', () => {
  test('a relative path is taken from where the command was run', async () => {
    expect(runFolder({ INIT_CWD: '/somewhere' })).toBe('/somewhere');
    expect(runFolder({})).toBe(process.cwd());
    await writeFile(join(dir, 'snap.zip'), '');
    expect(await inputPath('snap.zip', 'snapshot', dir)).toBe(join(dir, 'snap.zip'));
    expect(outputPath('out/seed.zip', dir, '/nowhere')).toBe(join(dir, 'out/seed.zip'));
  });

  test('a missing input names the path it looked for', async () => {
    await expect(inputPath('gone.zip', 'snapshot', dir)).rejects.toThrow(
      `no snapshot at ${join(dir, 'gone.zip')}`,
    );
    await mkdir(join(dir, 'a-folder.zip'));
    await expect(inputPath('a-folder.zip', 'snapshot', dir)).rejects.toThrow('no snapshot at');
  });

  test('an output inside the repository is refused, however it is reached', () => {
    const root = repoRoot();
    const pkg = join(root, 'scripts/deployment-data');
    for (const [path, from] of [
      ['seed.zip', root],
      [relative(pkg, join(root, 'seed.zip')), pkg], // two folders up, from this package
      [join(root, 'plans/new-folder/x.zip'), dir],
      [root, dir],
    ] as const) {
      expect(() => outputPath(path, from, root)).toThrow(
        /is inside the repository; write outside it/,
      );
    }
    // Beside the repository is outside it.
    expect(() => outputPath(`${root}-sibling/x.zip`, dir, root)).not.toThrow();
  });
});
