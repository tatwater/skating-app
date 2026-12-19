/**
 * `run-aerial.sh`'s refusals, before any stage starts (§3.1): its whole argument list read by
 * `stages.ts`' `parseStageArgs` — the same reader every stage CLI uses — then the run rows' target
 * checked by the same rule every stage applies (`runTarget.ts`): a pilot writes them to a throwaway
 * local backend only (G-8 a), a build to dev without `--prod` and to production with it (the founder,
 * 2026-12-18, superseding F-4 a's dev only). A dry run writes no row, so its target isn't checked, as
 * no stage checks it. On success prints the stages to run, one a line.
 *
 *   tsx src/tilesRunArgs.ts <campaign> [flags…]   → exit 0 and the stages, or 64 and why not
 */

import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { convexRun } from '@skating/run-log';
import { checkedTarget } from './preflight';
import { StageRefusal } from './refusals';
import { confirmedTarget, type DeploymentTarget } from './runTarget';
import { parseStageArgs, stagesToRun } from './stages';

export interface RunArgsIo {
  out: (line: string) => void;
  err: (line: string) => void;
  /** The environment the stages read (`R2_BUCKET`, `FLY_APP`: `--prod`'s imagery check). */
  env: (name: string) => string | undefined;
  target: (prod: boolean) => DeploymentTarget;
}

const defaultIo: RunArgsIo = {
  out: (l) => process.stdout.write(`${l}\n`),
  err: (l) => process.stderr.write(`${l}\n`),
  env: (name) => process.env[name],
  // The deployment that answers, asked what it is (`runTarget.ts`): never a label alone.
  target: (prod) => confirmedTarget(convexRun, prod),
};

export function main(argv: readonly string[], io: RunArgsIo = defaultIo): number {
  try {
    const args = parseStageArgs(argv);
    if (!args.dryRun) checkedTarget({ env: io.env, deployment: io.target }, args);
    for (const stage of stagesToRun(args.stage)) io.out(stage);
    return 0;
  } catch (e) {
    if (!(e instanceof StageRefusal)) throw e;
    io.err(`refused: ${e.message}`);
    return 64;
  }
}

// Run as a script (`tsx src/tilesRunArgs.ts …`), not when imported by a test.
if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2));
