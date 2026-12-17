import { existsSync } from 'node:fs';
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
    await mkdir(join(dir, 'out'));
    expect(outputPath('out/seed.zip', dir, '/nowhere')).toBe(join(dir, 'out/seed.zip'));
  });

  test('an output whose folder doesn’t exist is refused before any work', () => {
    expect(() => outputPath('missing/seed.zip', dir, '/nowhere')).toThrow(
      `no folder at ${join(dir, 'missing')} to write ${join(dir, 'missing/seed.zip')} in; make it first`,
    );
    expect(() => outputPath('snap.zip/x.zip', dir, '/nowhere')).toThrow('no folder at');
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
    // On a case-insensitive disk (macOS's default) the repository reached in other letters is still it.
    const shouted = root.toUpperCase();
    if (shouted !== root && existsSync(shouted)) {
      expect(() => outputPath(join(shouted, 'x.zip'), dir, root)).toThrow(
        /is inside the repository/,
      );
    }
    // Beside the repository is outside it.
    expect(() => outputPath(`${root}-sibling/x.zip`, dir, root)).toThrow('no folder at');
  });
});
