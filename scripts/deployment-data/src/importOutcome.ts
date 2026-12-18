/**
 * **How a failed `convex import` ended**, read from the CLI's own words: the one rule for every import
 * the tools make, `import-data` and `empty-production` here (`convexData.ts`) and the refresh
 * workflow's import into dev (`.github/scripts/refresh.mjs`).
 *
 * The refresh workflow loads this file with plain Node (which strips its types), so it imports nothing
 * and uses only types Node can erase.
 */

/**
 * What a failed `convex import` says about the import, in the CLI's own words (1.50):
 *
 * - `running`: *Import is continuing to run on the server*: the CLI stopped waiting, the import didn't;
 * - `another`: *There is already a snapshot import in progress*, then *(Start another import?)*:
 *   without `--yes` the CLI can't ask, with no terminal, so it refuses to start a second; nothing
 *   was started, but one is running. With `--yes` it notes the other import and starts its own, so
 *   the first line alone isn't this;
 * - `ended`: *Importing data from … failed*: the server's import reached its final state, failed, and
 *   wrote nothing (an import is all or nothing);
 * - `unknown`: anything else, a killed command among them. An import may have started.
 */
export type ImportOutcome = 'running' | 'another' | 'ended' | 'unknown';

/** Color codes the CLI may print around its words. */
const COLOR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** The outcome of a failed import, from the CLI's standard error, with or without its colors. */
export function importOutcome(stderr: string): ImportOutcome {
  const said = stderr.replace(COLOR, '');
  if (/Import is continuing to run on the server/.test(said)) return 'running';
  if (
    /There is already a snapshot import in progress/.test(said) &&
    /\(Start another import\?\)/.test(said)
  ) {
    return 'another';
  }
  if (/Importing data from .* failed/.test(said)) return 'ended';
  return 'unknown';
}

/** Where a deployment's dashboard lists imports, as the rest of a sentence naming the deployment. */
export const IMPORTS_ON_THE_DASHBOARD =
  'its dashboard’s Data page lists snapshot imports and their state';
