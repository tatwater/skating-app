/**
 * **Run a command, its stderr live and kept** — for `convexRun`, which must stay synchronous (every
 * loader calls it so) and yet both show the function's logs as they arrive (an ETL load runs for
 * hours, watched as it goes) and keep them, so a failed call throws the server's own sentence.
 *
 * A synchronous spawn can't do both, so the command runs under a small Node tee ({@link TEE}): the
 * tee passes the command's stderr through to the inherited stderr chunk by chunk, keeps a copy, and
 * hands the copy back on fd 3 when the command exits; the command's stdout is the tee's (captured,
 * as before, for the result). The tee exits with the command's status.
 *
 * **A call can be given a time limit (D367).** The command runs as its own process group, so the
 * tee can end it whole — `pnpm` and the `convex` CLI under it — when the limit passes: it kills the
 * group, says so on fd 3 ({@link TIMED_OUT_MARK}) and exits {@link TIMED_OUT_STATUS}. A synchronous
 * spawn's own `timeout` would kill only the tee and leave the CLI running, orphaned, holding
 * whatever it hung on (measured: the `pnpm` and the command under it outlived the tee). Because the
 * group is its own, a Ctrl-C, a hang-up or a `kill` of the tee is passed on to it, as the terminal
 * would have passed it before.
 */

import { spawnSync } from 'node:child_process';
import process from 'node:process';

/** The tee's status when it gave a command up at its limit — `timeout(1)`'s. */
export const TIMED_OUT_STATUS = 124;

/** What the tee writes on fd 3 when it gave the command up. */
export const TIMED_OUT_MARK = '[tee] gave the command up at its time limit';

/** How long past its limit the tee itself may take before the spawn kills it (the backstop). */
export const TEE_GRACE_MS = 5_000;

/**
 * The tee itself, run by `node -e`: its first argument is the command and its arguments, as JSON;
 * its second, when given, the time limit in milliseconds.
 */
export const TEE = `
const { spawn } = require('node:child_process');
const { writeSync } = require('node:fs');
const [command, ...args] = JSON.parse(process.argv[1]);
const limit = Number(process.argv[2]) || 0;
const kept = [];
const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
const group = (signal) => {
  try {
    if (child.pid !== undefined) process.kill(-child.pid, signal);
  } catch {}
};
child.stdout.pipe(process.stdout);
child.stderr.on('data', (chunk) => {
  process.stderr.write(chunk);
  kept.push(chunk);
});
let started = true;
child.on('error', (err) => {
  started = false;
  writeSync(3, String(err && err.message));
  process.exitCode = 127;
});
child.on('close', (code) => {
  if (!started) return;
  writeSync(3, Buffer.concat(kept));
  process.exitCode = code === null ? 1 : code;
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => group(signal));
if (limit > 0) {
  setTimeout(() => {
    group('SIGKILL');
    writeSync(3, ${JSON.stringify(TIMED_OUT_MARK)});
    process.exit(${TIMED_OUT_STATUS});
  }, limit).unref();
}
`;

/** What a teed run gave: its status, its stdout, and the stderr it showed as it ran. */
export interface Teed {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
  /** The command was given up at its time limit (and its process group killed). */
  timedOut?: boolean;
}

/**
 * Run `command` under the tee: stderr shown live and returned; stdout returned. With `timeoutMs`,
 * a command still running at that limit is killed, its whole group with it, and the result says
 * `timedOut`; the tee is killed in turn {@link TEE_GRACE_MS} later should it not have exited.
 */
export function runTeed(
  command: string,
  args: readonly string[],
  options: { timeoutMs?: number } = {},
): Teed {
  const limit = options.timeoutMs !== undefined && options.timeoutMs > 0 ? options.timeoutMs : 0;
  const res = spawnSync(
    process.execPath,
    ['-e', TEE, JSON.stringify([command, ...args]), ...(limit > 0 ? [String(limit)] : [])],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      ...(limit > 0 && { timeout: limit + TEE_GRACE_MS, killSignal: 'SIGKILL' as const }),
    },
  );
  const stderr = String(res.output?.[3] ?? '');
  const backstop = (res.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  const timedOut = backstop || (res.status === TIMED_OUT_STATUS && stderr.endsWith(TIMED_OUT_MARK));
  return {
    status: res.status,
    stdout: res.stdout ?? '',
    stderr,
    ...(res.error && !backstop ? { error: res.error } : {}),
    ...(timedOut && { timedOut: true }),
  };
}
