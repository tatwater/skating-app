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
 * **A call can be given a time limit (D369).** The command runs as its own process group, so the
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
 * its second the time limit in milliseconds (0: none); its third, `shielded`, when a signal to the tee
 * must not reach the command (below).
 */
export const TEE = `
const { spawn } = require('node:child_process');
const { writeSync } = require('node:fs');
const [command, ...args] = JSON.parse(process.argv[1]);
const limit = Number(process.argv[2]) || 0;
const shielded = process.argv[3] === 'shielded';
const kept = [];
const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
const group = (signal) => {
  try {
    if (child.pid !== undefined) process.kill(-child.pid, signal);
  } catch {}
};
// The caller may be gone (a loader a Ctrl-C ended outright, while the tee forwarded it): a write to
// its pipes then fails, and that is nothing to print a stack over.
const toCaller = (data) => {
  try {
    writeSync(3, data);
  } catch {}
};
// Nor is a terminal that has gone (stderr's reader, a pnpm a Ctrl-C ended): the tee lives on, so
// the command keeps its time limit and its result still comes back.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});
child.stdout.pipe(process.stdout);
child.stderr.on('data', (chunk) => {
  try {
    process.stderr.write(chunk);
  } catch {}
  kept.push(chunk);
});
let timer;
let started = true;
child.on('error', (err) => {
  clearTimeout(timer);
  started = false;
  toCaller(String(err && err.message));
  process.exitCode = 127;
});
let closed = false;
// However the tee ends, its command never outlives it: the group is its own, so nothing else would end it.
process.on('exit', () => {
  if (!closed) group('SIGKILL');
});
child.on('close', (code) => {
  closed = true;
  // A command that finished is never then reported as given up.
  clearTimeout(timer);
  if (!started) return;
  toCaller(Buffer.concat(kept));
  process.exitCode = code === null ? 1 : code;
});
// Shielded, a signal is taken and dropped: the command finishes, bounded by its limit alone.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    if (!shielded) group(signal);
  });
}
if (limit > 0) {
  timer = setTimeout(() => {
    group('SIGKILL');
    toCaller(${JSON.stringify(TIMED_OUT_MARK)});
    process.exit(${TIMED_OUT_STATUS});
  }, limit);
  timer.unref();
}
`;

/**
 * The longest limit a timer can hold (Node fires any longer delay after 1 ms): past it, or not a
 * finite number, a call has no limit.
 */
const MAX_TIMER_MS = 2_147_483_647 - TEE_GRACE_MS;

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
 *
 * `shielded`: a Ctrl-C (or a hang-up, a SIGTERM) sent to this process's group doesn't reach the
 * command — for a call that must land though the operator is pressing Ctrl-C again, as the run row's
 * close made on the way out of a process a first Ctrl-C ended (`RunLogger`). Its time limit still
 * bounds it.
 *
 * `env`: variables the command is given over this process's own (a loader's frozen choice of
 * deployment, `deploymentTier.ts`); `cwd`: the folder it runs in, this process's when absent.
 */
export function runTeed(
  command: string,
  args: readonly string[],
  options: {
    timeoutMs?: number;
    shielded?: boolean;
    maxBufferBytes?: number;
    env?: Readonly<Record<string, string>>;
    cwd?: string;
  } = {},
): Teed {
  const asked = options.timeoutMs ?? 0;
  const limit = Number.isFinite(asked) && asked > 0 && asked <= MAX_TIMER_MS ? Math.ceil(asked) : 0;
  const res = spawnSync(
    process.execPath,
    [
      '-e',
      TEE,
      JSON.stringify([command, ...args]),
      String(limit),
      ...(options.shielded === true ? ['shielded'] : []),
    ],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit', 'pipe'],
      maxBuffer: options.maxBufferBytes ?? 64 * 1024 * 1024,
      // The tee passes its own environment and folder on to the command.
      ...(options.env !== undefined && { env: { ...process.env, ...options.env } }),
      ...(options.cwd !== undefined && { cwd: options.cwd }),
      ...(limit > 0 && { timeout: limit + TEE_GRACE_MS, killSignal: 'SIGKILL' as const }),
      // Shielded, the tee starts in a process group of its own, so the terminal's signal never
      // reaches it — not even in the moment before its own handlers are installed.
      ...(options.shielded === true && { detached: true }),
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
