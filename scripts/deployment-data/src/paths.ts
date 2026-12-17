/**
 * **Where the commands read and write.** A relative path is taken from where the person ran the
 * command (`INIT_CWD`, which pnpm sets; `pnpm --filter` itself runs in this package's folder), not
 * from the package. A snapshot or an export holds everyone's data, so no output may land inside the
 * repository: this checkout, any checkout of the repository (its main one and every worktree), or a
 * checkout this one sits inside (the root `.gitignore` ignores `*.zip` and `*.partial` as well).
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Stop } from './stop';

/** The folder a relative path is taken from: where the command was run. */
export function runFolder(env: NodeJS.ProcessEnv = process.env): string {
  return env.INIT_CWD || process.cwd();
}

/** The repository's root: the nearest folder above this package holding `pnpm-workspace.yaml`. */
export function repoRoot(from = dirname(fileURLToPath(import.meta.url))): string {
  for (let dir = from; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return realpathSync.native(dir);
    if (dirname(dir) === dir) throw new Error('no pnpm-workspace.yaml above this package');
  }
}

/**
 * A path with its nearest existing folder's links resolved (`/tmp` is `/private/tmp` on macOS) and
 * its letters' case as the disk has it: on a case-insensitive disk `~/code/Skating` is the repository
 * too, and only the native call says so.
 */
function real(path: string): string {
  let dir = path;
  const rest: string[] = [];
  while (!existsSync(dir)) {
    rest.unshift(basename(dir));
    if (dirname(dir) === dir) break;
    dir = dirname(dir);
  }
  return join(realpathSync.native(dir), ...rest);
}

/** A folder as the disk names it, when it exists; as given otherwise. */
function realIfThere(path: string): string {
  return existsSync(path) ? realpathSync.native(path) : resolve(path);
}

/** Whether `path` is `folder` or inside it (a name merely starting with `..` is inside). */
export function isInside(path: string, folder: string): boolean {
  const within = relative(folder, path);
  return (
    within === '' || (within !== '..' && !within.startsWith(`..${sep}`) && !isAbsolute(within))
  );
}

/** The git directory a checkout's `.git` names: itself when a folder, its `gitdir:` when a file. */
function gitDirOf(checkout: string): string | null {
  const dotGit = join(checkout, '.git');
  const found = statSync(dotGit, { throwIfNoEntry: false });
  if (!found) return null;
  if (found.isDirectory()) return dotGit;
  const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'));
  return named ? resolve(checkout, (named[1] as string).trim()) : null;
}

/** The project a checkout holds, by its root `package.json`'s name; null when it has none. */
function projectOf(dir: string): string | null {
  try {
    const name = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: unknown })
      .name;
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
}

/**
 * Every folder an output may not land in: this checkout; the repository's other checkouts, read
 * from git's own files (its main checkout, when the shared git directory is a `.git` folder, and
 * each worktree it lists); and every checkout of the same project above this one, since a worktree
 * can sit inside the main checkout of another clone. Another project's checkout above (a home folder
 * kept in git) doesn't count. Reads files only; runs no git command.
 */
export function protectedFolders(root = repoRoot()): string[] {
  const folders = new Set<string>([root]);
  const gitDir = gitDirOf(root);
  if (gitDir) {
    const commonFile = join(gitDir, 'commondir');
    const common = existsSync(commonFile)
      ? resolve(gitDir, readFileSync(commonFile, 'utf8').trim())
      : gitDir;
    folders.add(realIfThere(common));
    if (basename(common) === '.git') folders.add(realIfThere(dirname(common)));
    const worktrees = join(common, 'worktrees');
    for (const name of existsSync(worktrees) ? readdirSync(worktrees) : []) {
      const pointer = join(worktrees, name, 'gitdir');
      if (existsSync(pointer))
        folders.add(realIfThere(dirname(readFileSync(pointer, 'utf8').trim())));
    }
  }
  const project = projectOf(root);
  for (let dir = dirname(root); dirname(dir) !== dir; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git')) && project !== null && projectOf(dir) === project) {
      folders.add(realIfThere(dir));
    }
  }
  return [...folders];
}

/** An input file, taken from where the command was run; stops naming the path it looked for. */
export async function inputPath(path: string, what: string, folder = runFolder()): Promise<string> {
  const full = resolve(folder, path);
  const found = await stat(full).then(
    (s) => s.isFile(),
    () => false,
  );
  if (!found) throw new Stop(`no ${what} at ${full}`);
  return full;
}

/**
 * An output file, taken from where the command was run; refused inside any checkout of the
 * repository ({@link protectedFolders}), and refused before any work when its folder doesn't exist
 * (a long run would otherwise fail only at its end).
 */
export function outputPath(
  path: string,
  folder = runFolder(),
  folders: readonly string[] = protectedFolders(),
): string {
  const full = resolve(folder, path);
  const where = real(full);
  if (folders.some((f) => isInside(where, f))) {
    throw new Stop(
      `refused: ${full} is inside the repository; write outside it (snapshots and exports hold everyone's data)`,
    );
  }
  const parent = dirname(full);
  if (!statSync(parent, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Stop(`no folder at ${parent} to write ${full} in; make it first`);
  }
  return full;
}
