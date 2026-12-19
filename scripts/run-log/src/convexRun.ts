/**
 * `pnpm exec convex run <fn> <json>` as a function call.
 *
 * The CLI invokes internal functions with the deployment's admin credentials from
 * `packages/convex/.env.local`, which is why every loader shells out rather than holding a client.
 */

import type { CallOptions } from './deploymentTier';

import { parseConvexOutput } from './parseOutput';
import { identityArgs } from './runAs';
import { serverSentence } from './serverSentence';
import { runTeed } from './tee';

/**
 * **The longest a call may take before it is given up (D369)**: ten minutes, Convex's own limit on
 * an action. Nothing a loader calls is one — every function a script reaches through `convexRun` is
 * a query or a mutation, which Convex stops after a second of work — so a call still out after ten
 * minutes is hung (the CLI waiting on a connection that will never answer), not slow. It is then
 * killed, the `pnpm` and `convex` processes under it with it, and the call throws like any failed
 * call; a loader fails on it as on any failed write. The run logger's own calls are bounded far
 * tighter (`RUN_LOG_CALL_TIMEOUT_MS`, one beat).
 */
export const CONVEX_RUN_TIMEOUT_MS = 10 * 60_000;

/** What a call that was given up throws. */
export class ConvexRunTimeout extends Error {
  constructor(
    readonly functionName: string,
    readonly timeoutMs: number,
  ) {
    super(
      `convex run ${functionName} didn't answer within ${Math.round(timeoutMs / 1000)} s and was stopped`,
    );
    this.name = 'ConvexRunTimeout';
  }
}

/** How a call reaches the CLI: the command, the arguments before `<fn> <json>`, and its folder. */
export interface ConvexCli {
  command: string;
  args: readonly string[];
  cwd?: string;
}

/** The real CLI: `pnpm --filter @skating/convex exec convex run`, run from `packages/convex`. */
export const PNPM_CONVEX_RUN: ConvexCli = {
  command: 'pnpm',
  args: ['--filter', '@skating/convex', 'exec', 'convex', 'run'],
};

/**
 * Call a Convex function and parse its return value.
 *
 * `convex run` pretty-prints the return value on stdout as JSON and sends the function's own logs
 * to stderr, which is shown **live**, as it arrives, and kept (`runTeed`), so a failed call throws
 * **the server's own sentence** (`serverSentence`) — never pnpm's `Command failed …` line, which a
 * run log would otherwise record as why it failed.
 *
 * **`options.runAs` runs the call as a signed-in person, through this script.** Deployment
 * credentials carry no *user* identity, so a public mutation behind `requireContributorRole` —
 * `setCuratedBoost` is one — rejects a bare `convex run` with "Not authenticated". `convex run
 * --identity` supplies a `UserIdentity` for a dev deployment, and `lib/auth.ts` resolves the profile
 * from its `subject`. Per call, never global: a run carrying a user identity can reach *only* public
 * functions, so the internal reads a loader pages with (`listNamedForSeeding`) must keep going out
 * bare.
 *
 * **`as` is the operator's own Clerk user id — the person running the script, never just any
 * admin's.** The audit row names them as the actor, and `via` (the script's name, required) records
 * what they did it through, so the console reads "Teagan via seed-destinations" (D256). See
 * `runAs.ts`.
 *
 * **`options.prod`** runs it on the project's production deployment (`convex run --prod`): what a
 * script's own `--prod` must pass on, or it only lifts a guard and the call still goes where
 * `.env.local` points (B07-5). A caller confirms the deployment that answers first
 * (`deploymentTier.ts`).
 *
 * **`options.maxBufferBytes`** raises the 64 MB a call's answer may fill (a query that sends
 * whole shorelines back).
 *
 * **`options.env`** is given to the CLI over this process's environment: the choice of deployment a
 * loader froze when it opened its target (`deploymentTier.ts`, D473), so this call reaches the
 * deployment the proof reached whatever `.env.local` says now.
 *
 * **`options.timeoutMs`** bounds the call ({@link CONVEX_RUN_TIMEOUT_MS} when absent): past it the
 * call is stopped and throws {@link ConvexRunTimeout}. **`options.shielded`** keeps a signal to this
 * process's group from reaching the CLI (`runTeed`).
 */
export function convexRun<T>(
  functionName: string,
  args: unknown,
  options: CallOptions & { prod?: boolean } = {},
): T {
  return convexRunVia(PNPM_CONVEX_RUN)<T>(functionName, args, options);
}

/** {@link convexRun} through another CLI: a test's stand-in that resolves as the real one does. */
export function convexRunVia(cli: ConvexCli) {
  return <T>(
    functionName: string,
    args: unknown,
    options: CallOptions & { prod?: boolean } = {},
  ): T => {
    const identity = identityArgs(options.runAs);
    const timeoutMs = options.timeoutMs ?? CONVEX_RUN_TIMEOUT_MS;
    const res = runTeed(
      cli.command,
      [
        ...cli.args,
        functionName,
        JSON.stringify(args),
        ...identity,
        ...(options.prod === true ? ['--prod'] : []),
      ],
      {
        timeoutMs,
        ...(options.shielded === true && { shielded: true }),
        ...(options.maxBufferBytes !== undefined && { maxBufferBytes: options.maxBufferBytes }),
        ...(options.env !== undefined && { env: options.env }),
        ...(cli.cwd !== undefined && { cwd: cli.cwd }),
      },
    );
    if (res.timedOut) throw new ConvexRunTimeout(functionName, timeoutMs);
    if (res.error) throw res.error;
    if (res.status !== 0) throw new Error(serverSentence(res.stderr));
    return parseConvexOutput<T>(res.stdout);
  };
}
