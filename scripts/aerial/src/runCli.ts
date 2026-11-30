/**
 * **A stage CLI that ends without finishing fails loudly** (D367). Every stage CLI runs its `main`
 * through {@link runCli}. Node ends a process when nothing is left for it to wait on, **with status
 * 0**, even while `main`'s promise is still pending — a promise waiting on something that can no
 * longer happen keeps nothing alive. That is how the first launch of campaign `naip-20261130`'s select
 * ended (B05 §11, *What the full run found*): one second after its row opened it was gone, having
 * printed nothing and written no manifest, and `run-aerial.sh` read the 0 as done and went on to
 * tiles. Here, if the loop empties before `main` settles (`beforeExit`), the stage says so on stderr
 * and exits {@link UNFINISHED_EXIT}, so the script stops at that stage; its run row, still open, is
 * closed failed by the run logger on the way out.
 *
 * Once `main` settles, its status is the stage's: at once (`exitAtOnce`, for a stage that may leave a
 * timer or a child behind, as tiles and verify always have) or when the loop empties.
 */

import process from 'node:process';

/** The status of a stage whose `main` never settled. */
export const UNFINISHED_EXIT = 1;

/** The slice of `process` the wrapper uses (an `EventEmitter` in the tests). */
export interface CliProcess {
  once(event: 'beforeExit', listener: () => void): unknown;
  off(event: 'beforeExit', listener: () => void): unknown;
  exit(code: number): void;
  exitCode?: number | string | null | undefined;
  stderr: { write(text: string): unknown };
}

export interface CliOptions {
  /** The stage's name, for the line it prints when it ends without finishing. */
  name: string;
  /** Says why `main` failed, on stderr, and gives the status to exit with. */
  onError: (e: unknown) => number;
  /** Exit as soon as `main` settles, rather than when nothing is left to run. */
  exitAtOnce?: boolean;
  /** Default: `process`. */
  proc?: CliProcess;
}

/** The line a stage that ended without finishing prints. */
export function unfinishedLine(name: string): string {
  return `[${name}] ended without finishing: it was still waiting on a step that can no longer finish, so nothing more will happen. Exiting ${UNFINISHED_EXIT}: run the stage again.\n`;
}

/**
 * Run a stage's `main`: the number it resolves with (0 for anything else) is the exit status, a throw is `onError`'s, and a
 * `main` still pending when the loop empties is {@link UNFINISHED_EXIT}, said on stderr. Resolves once
 * `main` has settled (the tests wait on it; the CLIs don't).
 */
export async function runCli(main: () => Promise<unknown>, options: CliOptions): Promise<void> {
  const proc = options.proc ?? process;
  const unfinished = (): void => {
    proc.stderr.write(unfinishedLine(options.name));
    proc.exit(UNFINISHED_EXIT);
  };
  proc.once('beforeExit', unfinished);
  let code: number;
  try {
    const done = await main();
    code = typeof done === 'number' ? done : 0;
  } catch (e) {
    code = options.onError(e);
  } finally {
    proc.off('beforeExit', unfinished);
  }
  if (options.exitAtOnce) proc.exit(code);
  else proc.exitCode = code;
}
