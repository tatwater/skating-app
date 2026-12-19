/**
 * **A shell script's target, proven once** (B07-6, D473): `pnpm --silent --filter @skating/run-log
 * confirm-target [--prod]` asks the deployment `convex run` would reach (with `--prod`, production)
 * what it is, prints its tier and its name on one line on stdout and exits 0; or says why not on
 * stderr and exits 1. The line is exactly one of {@link CONFIRMED_ANSWER}'s: `dev <name>`, `dev -`
 * (a dev that gave no name: a local or older backend, judged by its tier alone), or `production
 * <name>` (production is opened only by its known name, so it always has one). A shell campaign runs
 * it before its first pass, refuses any other line (empty, a tier alone, anything else: a launcher
 * can exit 0 having printed nothing), and exports the two as `RUN_TARGET_TIER` and `RUN_TARGET_NAME`,
 * so every pass, and every call it makes through `run-log call`, is held to them
 * (`deploymentTier.ts`). The shells carry the same pattern, held equal by `packages/guards`'
 * `loaderShells.test.ts`.
 */

import type { ConvexRunner } from './deploymentTier';

import process from 'node:process';
import { convexRun } from './convexRun';
import { describeAnswer, resolveTarget } from './deploymentTier';

/** The only lines {@link confirmFromCommandLine} prints, and the only ones a shell accepts (bash ERE). */
export const CONFIRMED_ANSWER =
  '^(dev ([a-z]+(-[a-z]+)*-[0-9]+|-)|production [a-z]+(-[a-z]+)*-[0-9]+)$';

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
  const { tier, name } = result.opened;
  // Always one of CONFIRMED_ANSWER's lines: `--prod` opens production only by its name.
  err(`[confirm-target] the deployment that answered says it is ${describeAnswer(tier, name)}.\n`);
  out(`${tier} ${name ?? '-'}\n`);
  return 0;
}

if (import.meta.main) process.exitCode = confirmFromCommandLine(process.argv.slice(2));
