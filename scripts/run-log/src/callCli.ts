/**
 * **One call from a shell script, through the pinned route** (B07-6, D473):
 *
 *   pnpm --silent --filter @skating/run-log call [--prod] <module:function> ['<json args>']
 *
 * opens the deployment `--prod` chooses as every loader does (`openTarget`: the choice frozen, the
 * deployment asked its tier and name before anything else, and held to a campaign's
 * `RUN_TARGET_TIER` and `RUN_TARGET_NAME`), then makes the one call through that same pinned route
 * and prints its result as JSON on stdout. A shell script that used to call `convex run` itself
 * (`run-corpus.sh`'s by-hand loop, `scripts/basemap/upload.sh`) calls this instead, so each call is
 * proven again on its own, and one that reaches another deployment is refused before it is made.
 *
 * Exits 0 with the result, and 1 otherwise — a refusal, a failed call or a bad command line, each
 * said on stderr — as `confirm-target` does. One failure code because that is all a shell sees:
 * `pnpm --filter … call` reports any failing script as 1.
 */

import type { ConvexRunner } from './deploymentTier';

import process from 'node:process';
import { convexRun } from './convexRun';
import { tryOpenTarget } from './deploymentTier';

/** A function as `convex run` names it: `module/path:export`. */
const FUNCTION = /^[A-Za-z0-9_]+(\/[A-Za-z0-9_]+)*:[A-Za-z0-9_]+$/;

export function callFromCommandLine(
  args: readonly string[],
  run: ConvexRunner = convexRun,
  out: (text: string) => void = (text) => process.stdout.write(text),
  err: (text: string) => void = (text) => process.stderr.write(text),
): number {
  const prod = args.includes('--prod');
  const [fn, json, ...extra] = args.filter((a) => a !== '--prod');
  if (fn === undefined || !FUNCTION.test(fn) || extra.length > 0) {
    err("[call] usage: call [--prod] <module:function> ['<json args>']\n");
    return 1;
  }
  let callArgs: unknown = {};
  if (json !== undefined) {
    try {
      callArgs = JSON.parse(json);
    } catch {
      err(`[call] the arguments aren't JSON: ${json.slice(0, 80)}\n`);
      return 1;
    }
  }
  const opened = tryOpenTarget(run, { prod, tag: 'call' }, { say: (line) => err(`${line}\n`) });
  if (opened === null) return 1;
  try {
    out(`${JSON.stringify(opened.call(fn, callArgs) ?? null)}\n`);
    return 0;
  } catch (error) {
    err(`[call] ${fn} failed: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = callFromCommandLine(process.argv.slice(2));
