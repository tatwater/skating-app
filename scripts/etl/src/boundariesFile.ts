import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS = fileURLToPath(new URL('../..', import.meta.url));

/**
 * The five states' own outlines and their counties', whichever copy this machine has: the one
 * `build-region` writes beside the basemap's masks first, then an export from Convex in the merge's
 * scratch folder. The merge clips the corpus to them and the access pass asks which launches are in
 * them, so there is one answer to where they are.
 */
export function boundariesPath(scripts: string = SCRIPTS): string {
  const built = join(scripts, 'basemap', '.scratch', 'boundaries.ndjson');
  return existsSync(built) ? built : join(scripts, 'etl', '.scratch', 'merge', 'boundaries.ndjson');
}

/** Every row of {@link boundariesPath}'s file, or an error that says how to make it. */
export function readBoundaries<T>(file: string = boundariesPath()): T[] {
  if (!existsSync(file)) {
    throw new Error(
      `missing ${file} — build it first:\n` +
        '  pnpm --filter @skating/admin-areas build-region\n' +
        '(legacy fallback: convex run adminAreas:listBoundariesForClip, paged into ' +
        '.scratch/merge/boundaries.ndjson)',
    );
  }
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as T);
}
