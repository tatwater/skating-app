import { existsSync, realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { inputPath, isInside, outputPath, protectedFolders, repoRoot, runFolder } from './paths';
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
    expect(outputPath('out/seed.zip', dir, ['/nowhere'])).toBe(join(dir, 'out/seed.zip'));
  });

  test('an output whose folder doesn’t exist is refused before any work', () => {
    expect(() => outputPath('missing/seed.zip', dir, ['/nowhere'])).toThrow(
      `no folder at ${join(dir, 'missing')} to write ${join(dir, 'missing/seed.zip')} in; make it first`,
    );
    expect(() => outputPath('snap.zip/x.zip', dir, ['/nowhere'])).toThrow('no folder at');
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
      expect(() => outputPath(path, from, [root])).toThrow(
        /is inside the repository; write outside it/,
      );
    }
    // On a case-insensitive disk (macOS's default) the repository reached in other letters is still it.
    const shouted = root.toUpperCase();
    if (shouted !== root && existsSync(shouted)) {
      expect(() => outputPath(join(shouted, 'x.zip'), dir, [root])).toThrow(
        /is inside the repository/,
      );
    }
    // Beside the repository is outside it.
    expect(() => outputPath(`${root}-sibling/x.zip`, dir, [root])).toThrow('no folder at');
    // A folder inside it whose name starts with `..` is inside it.
    expect(() => outputPath(join(root, '..cache/x.zip'), dir, [root])).toThrow(
      /is inside the repository/,
    );
    expect(isInside(join(root, '..cache'), root)).toBe(true);
    expect(isInside(join(root, '..', 'x'), root)).toBe(false);
    // A path whose folders don't exist yet keeps every letter of each, the one below `/` included.
    expect(() => outputPath('/zz-not-here-b07/x.zip', dir, ['/zz-not-here-b07'])).toThrow(
      /is inside the repository/,
    );
    expect(protectedFolders(root)).toContain(root);
  });

  test('every checkout of the repository is refused: its main one, each worktree, and any it sits in', async () => {
    // A main checkout holding its git folder and one worktree inside it, and a worktree beside it.
    const main = join(dir, 'layout/main');
    const common = join(main, '.git');
    const inner = join(main, '.worktrees/one');
    const beside = join(dir, 'layout/two');
    for (const d of [join(common, 'worktrees/one'), join(common, 'worktrees/two'), inner, beside]) {
      await mkdir(d, { recursive: true });
    }
    for (const [checkout, name] of [
      [inner, 'one'],
      [beside, 'two'],
    ] as const) {
      await writeFile(join(checkout, '.git'), `gitdir: ${join(common, 'worktrees', name)}\n`);
      await writeFile(join(common, 'worktrees', name, 'commondir'), '../..\n');
      await writeFile(join(common, 'worktrees', name, 'gitdir'), `${join(checkout, '.git')}\n`);
    }
    const real = (p: string) => realpathSync.native(p);
    const folders = protectedFolders(real(inner));
    for (const f of [inner, main, common, beside]) expect(folders, f).toContain(real(f));
    // From the inner worktree, an output into the main checkout or the other worktree is refused.
    for (const target of [join(main, 'x.zip'), join(beside, 'x.zip')]) {
      expect(() => outputPath(target, dir, folders)).toThrow(/is inside the repository/);
    }
    // A checkout of the same project above this one counts, even from another clone; another
    // project's checkout (a home folder kept in git) and a plain folder don't.
    const home = join(dir, 'home');
    const outer = join(home, 'outer');
    const nested = join(outer, 'deep/repo');
    for (const d of [join(home, '.git'), join(outer, '.git'), nested]) {
      await mkdir(d, { recursive: true });
    }
    await writeFile(join(home, 'package.json'), '{"name":"dotfiles"}');
    await writeFile(join(outer, 'package.json'), '{"name":"skating"}');
    await writeFile(join(nested, 'package.json'), '{"name":"skating"}');
    expect(protectedFolders(real(nested))).toEqual([real(nested), real(outer)]);
    expect(protectedFolders(real(beside))).toContain(real(main));
  });
});
