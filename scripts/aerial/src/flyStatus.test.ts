/**
 * **Fly's listing never holds the stage's clock** (B05-3's review): the tiles stage asks
 * `spawn.sh status` on every tick of its beat, so the read runs beside the event loop and is given
 * up when it hangs, its process group signalled. Driven against stand-in `spawn.sh` scripts.
 */

import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { boundedRun, FLY_LIST_TIMEOUT_MS, flyStatus, parseFlyStatus } from './flyStatus';

const dir = mkdtempSync(join(tmpdir(), 'fly-status-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A stand-in `spawn.sh` whose `status` runs `body`. */
function standIn(name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!/usr/bin/env bash\n[[ "$1" == status ]] || exit 9\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('Fly’s listing (spawn.sh status)', () => {
  it('reads the assembler and the work tiles from its lines', () => {
    expect(parseFlyStatus('worktile 11/602/745\nassembler\nworktile 11/603/745\n\n')).toEqual({
      assembler: true,
      workTiles: ['11/602/745', '11/603/745'],
    });
    expect(parseFlyStatus('')).toEqual({ assembler: false, workTiles: [] });
  });

  it('answers what the script printed, and throws its stderr when it fails', async () => {
    const ok = standIn('ok.sh', 'echo "worktile 11/1/2"; echo assembler');
    await expect(flyStatus(ok, 'naip-20261201')).resolves.toEqual({
      assembler: true,
      workTiles: ['11/1/2'],
    });
    const failing = standIn(
      'failing.sh',
      'echo "[spawn] can\'t list the app\'s Machines" >&2; exit 1',
    );
    await expect(flyStatus(failing, 'naip-20261201')).rejects.toThrow(
      /spawn\.sh status exited 1: \[spawn\] can't list the app's Machines/,
    );
  });

  it('keeps the event loop turning while it reads — a beat’s timer fires during a slow listing', async () => {
    const slow = standIn('slow.sh', 'sleep 1; echo "worktile 11/1/2"');
    let fired = false;
    const timer = setTimeout(() => {
      fired = true;
    }, 100);
    const got = await flyStatus(slow, 'naip-20261201');
    clearTimeout(timer);
    expect(fired).toBe(true);
    expect(got.workTiles).toEqual(['11/1/2']);
  });

  it('gives a hung listing up, and signals its whole group so no child is left running', async () => {
    const pidFile = join(dir, 'child.pid');
    const hung = standIn('hung.sh', `sleep 60 & echo $! > ${pidFile}; wait`);
    const started = Date.now();
    await expect(flyStatus(hung, 'naip-20261201', 2_000)).rejects.toThrow(
      'spawn.sh status gave no answer in 2 s',
    );
    expect(Date.now() - started).toBeLessThan(15_000);
    const child = Number(readFileSync(pidFile, 'utf8').trim());
    // SIGTERM reaches the group; give the kernel a moment to reap.
    await new Promise((r) => setTimeout(r, 200));
    expect(alive(child)).toBe(false);
  });

  it('resolves a command that can’t start as exit 127, never a rejection', async () => {
    const res = await boundedRun(join(dir, 'no-such-command'), [], 1_000);
    expect(res.code).toBe(127);
    expect(res.timedOut).toBe(false);
  });

  it('bounds a listing at two minutes by default: retries are seconds, a hang is can’t-tell', () => {
    expect(FLY_LIST_TIMEOUT_MS).toBe(120_000);
  });
});
