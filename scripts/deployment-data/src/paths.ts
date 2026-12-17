/**
 * **Where the commands read and write.** A relative path is taken from where the person ran the
 * command (`INIT_CWD`, which pnpm sets; `pnpm --filter` itself runs in this package's folder), not
 * from the package. A snapshot or an export holds everyone's data, so no output may land inside the
 * repository (the root `.gitignore` ignores `*.zip` and `*.partial` as well).
 */

import { existsSync, realpathSync, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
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
    rest.unshift(dir.slice(dirname(dir).length + 1));
    if (dirname(dir) === dir) break;
    dir = dirname(dir);
  }
  return join(realpathSync.native(dir), ...rest);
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
 * An output file, taken from where the command was run; refused inside the repository, and refused
 * before any work when its folder doesn't exist (a long run would otherwise fail only at its end).
 */
export function outputPath(path: string, folder = runFolder(), root = repoRoot()): string {
  const full = resolve(folder, path);
  const within = relative(root, real(full));
  if (within === '' || (!within.startsWith('..') && !isAbsolute(within))) {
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
