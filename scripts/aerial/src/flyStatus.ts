/**
 * **Fly's listing, read without holding the stage** (`spawn.sh status`, read-only). Since B05-3 the
 * tiles stage asks it on every tick of its beat (how many of the campaign's Machines are up), so
 * the read must never be able to stop the stage's clock: it runs as a child process the event loop
 * keeps turning beside (never `spawnSync`, which froze every timer — the beat's included — for as
 * long as `fly machine list` took, and forever on one that hung), and it is given up after
 * {@link FLY_LIST_TIMEOUT_MS}, its whole process group signalled so no `fly` is left behind.
 */

import { spawn } from 'node:child_process';

/**
 * The longest a listing may take before it is given up. `spawn.sh status` retries a failing
 * `fly machine list` (five tries, five seconds apart), so a healthy answer is seconds and a
 * failing one under a minute; past two minutes it is a hang, and a hang is "can't tell".
 */
export const FLY_LIST_TIMEOUT_MS = 2 * 60_000;

/** What a bounded run gave: its exit (`null` on a signal), its output, and whether it timed out. */
export interface BoundedRun {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/**
 * Run `command` as its own process group and resolve with what it printed — or, once `timeoutMs`
 * passes, signal the whole group (the command and anything it started) and resolve `timedOut`.
 * Never rejects for the command's own failure: a spawn error resolves as exit 127.
 */
export function boundedRun(
  command: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<BoundedRun> {
  return new Promise((resolve) => {
    const child = spawn(command, [...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let done = false;
    child.stdout.setEncoding('utf8').on('data', (c: string) => {
      stdout += c;
    });
    child.stderr.setEncoding('utf8').on('data', (c: string) => {
      stderr += c;
    });
    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGTERM');
      } catch {
        // gone already
      }
      finish(null);
    }, timeoutMs);
    child.on('error', (e) => {
      stderr += e.message;
      finish(127);
    });
    child.on('close', (code) => finish(code));
  });
}

/** `spawn.sh status`'s lines: `assembler` when the campaign's assembler is up, `worktile <key>` each. */
export function parseFlyStatus(stdout: string): { assembler: boolean; workTiles: string[] } {
  const lines = stdout.split('\n').filter((l) => l !== '');
  return {
    assembler: lines.includes('assembler'),
    workTiles: lines.filter((l) => l.startsWith('worktile ')).map((l) => l.slice(9)),
  };
}

/** The campaign's live Machines through `spawn.sh status`, bounded; throws when it can't say. */
export async function flyStatus(
  spawnSh: string,
  campaign: string,
  timeoutMs = FLY_LIST_TIMEOUT_MS,
): Promise<{ assembler: boolean; workTiles: string[] }> {
  const res = await boundedRun('bash', [spawnSh, 'status', campaign], timeoutMs);
  if (res.timedOut) {
    throw new Error(`spawn.sh status gave no answer in ${Math.round(timeoutMs / 1000)} s`);
  }
  if (res.code !== 0) throw new Error(`spawn.sh status exited ${res.code}: ${res.stderr.trim()}`);
  return parseFlyStatus(res.stdout);
}
