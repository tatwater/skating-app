/**
 * **A shell script's target, proven once** (B07-5): `pnpm --silent --filter @skating/run-log
 * confirm-target [--prod]` asks the deployment `convex run` would reach (with `--prod`, production)
 * what it is, prints its tier alone on stdout (`dev` or `production`) and exits 0; or says why not on
 * stderr and exits 1. A shell campaign runs it before its first pass and exports the answer as
 * `RUN_TARGET_TIER`, so every pass is held to it (`deploymentTier.ts`); a script that calls
 * `convex run` itself (`scripts/basemap/upload.sh`) runs it first, with the same `--prod`.
 */

import type { ConvexRunner } from './deploymentTier';

import process from 'node:process';
import { convexRun } from './convexRun';
import { resolveTarget } from './deploymentTier';

export function confirmFromCommandLine(
  args: readonly string[],
  run: ConvexRunner = convexRun,
  out: (text: string) => void = (text) => process.stdout.write(text),
  err: (text: string) => void = (text) => process.stderr.write(text),
): number {
  const unknown = args.filter((a) => a !== '--prod');
  if (unknown.length > 0) {
    err(`[confirm-target] usage: confirm-target [--prod] (not ${unknown.join(' ')})\n`);
    return 1;
  }
  const result = resolveTarget(run, args.includes('--prod'));
  if (!result.ok) {
    err(`[confirm-target] ${result.why}.\n`);
    return 1;
  }
  err(
    `[confirm-target] the deployment that answered says it is ${result.opened.tier} (${result.opened.target.label}).\n`,
  );
  out(`${result.opened.tier}\n`);
  return 0;
}

if (import.meta.main) process.exitCode = confirmFromCommandLine(process.argv.slice(2));
