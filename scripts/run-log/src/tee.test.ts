import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';
import { runTeed, TEE, TIMED_OUT_MARK, TIMED_OUT_STATUS } from './tee';

/** Is a process alive? (`EPERM`: alive, not ours.) */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function until(test: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (test()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return test();
}

const dirs: string[] = [];
const pids: number[] = [];
afterEach(() => {
  for (const pid of pids.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // gone, as it should be
    }
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * A command that hangs as `pnpm … convex run` would, one process under another: a parent that
 * starts a child, writes the child's pid to `pidFile`, says so on stderr, and then both wait forever.
 */
function hungPair(pidFile: string): string[] {
  const child = 'setInterval(() => {}, 1000)';
  return [
    '-e',
    `const { spawn } = require('node:child_process');
     const { writeFileSync } = require('node:fs');
     const c = spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { stdio: 'ignore' });
     writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
     process.stderr.write('waiting\\n');
     setInterval(() => {}, 1000);`,
  ];
}

/** A fake child: writes to stderr, waits, writes again, then exits with `code`. */
const slowChild = (code: number) => [
  '-e',
  `process.stdout.write('{"r":1}');
   process.stderr.write('first\\n');
   setTimeout(() => { process.stderr.write('Uncaught Error: second\\n'); process.exitCode = ${code}; }, 600);`,
];

describe('the tee', () => {
  it('forwards a long-running child’s stderr as it arrives, before the child exits', async () => {
    // The tee as `convexRun` runs it, watched from outside: when each chunk reaches its stderr.
    const tee = spawn(
      process.execPath,
      ['-e', TEE, JSON.stringify([process.execPath, ...slowChild(0)])],
      {
        stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
      },
    );
    const seen: { text: string; at: number }[] = [];
    tee.stderr?.on('data', (c: Buffer) => seen.push({ text: c.toString(), at: Date.now() }));
    let kept = '';
    tee.stdio[3]?.on('data', (c: Buffer) => {
      kept += c.toString();
    });
    let out = '';
    tee.stdout?.on('data', (c: Buffer) => {
      out += c.toString();
    });
    const exited = await new Promise<{ code: number | null; at: number }>((resolve) =>
      tee.on('close', (code) => resolve({ code, at: Date.now() })),
    );
    const first = seen.find((s) => s.text.includes('first'));
    expect(first).toBeDefined();
    // Shown live: the first line reached the terminal well before the child finished.
    expect(exited.at - (first?.at ?? exited.at)).toBeGreaterThan(300);
    expect(seen.map((s) => s.text).join('')).toBe('first\nUncaught Error: second\n');
    // And kept whole for the sentence, the result on stdout, the child's status its own.
    expect(kept).toBe('first\nUncaught Error: second\n');
    expect(out).toBe('{"r":1}');
    expect(exited.code).toBe(0);
  });

  it('runTeed returns the status, the stdout and the stderr it showed', () => {
    expect(runTeed(process.execPath, slowChild(3))).toEqual({
      status: 3,
      stdout: '{"r":1}',
      stderr: 'first\nUncaught Error: second\n',
    });
  });

  it('a command that cannot start: the tee says why and exits 127', () => {
    const res = runTeed('/no/such/command-anywhere', []);
    expect(res.status).toBe(127);
    expect(res.stderr).toMatch(/ENOENT/);
  });

  it('a command past its limit is given up, its whole process group killed, and says so', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-log-tee-'));
    dirs.push(dir);
    const pidFile = join(dir, 'grandchild.pid');
    const started = Date.now();
    const res = runTeed(process.execPath, hungPair(pidFile), { timeoutMs: 1_500 });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(res.timedOut).toBe(true);
    expect(res.status).toBe(TIMED_OUT_STATUS);
    expect(res.error).toBeUndefined();
    // The command under the command went too: nothing is left holding what it hung on.
    const grandchild = Number(readFileSync(pidFile, 'utf8'));
    pids.push(grandchild);
    expect(await until(() => !alive(grandchild), 5_000)).toBe(true);
  });

  it('a command within its limit runs as before, its status its own', () => {
    expect(runTeed(process.execPath, slowChild(3), { timeoutMs: 15_000 })).toEqual({
      status: 3,
      stdout: '{"r":1}',
      stderr: 'first\nUncaught Error: second\n',
    });
  });

  it('a limit no timer can hold is no limit, never one that fires at once', () => {
    for (const timeoutMs of [Number.POSITIVE_INFINITY, Number.NaN, 2 ** 31]) {
      expect(runTeed(process.execPath, slowChild(3), { timeoutMs })).toEqual({
        status: 3,
        stdout: '{"r":1}',
        stderr: 'first\nUncaught Error: second\n',
      });
    }
  });

  it('a signal to the tee reaches its command’s group, as the terminal’s would have', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-log-tee-'));
    dirs.push(dir);
    const pidFile = join(dir, 'grandchild.pid');
    const tee = spawn(
      process.execPath,
      ['-e', TEE, JSON.stringify([process.execPath, ...hungPair(pidFile)])],
      { stdio: ['ignore', 'ignore', 'pipe', 'pipe'] },
    );
    if (tee.pid !== undefined) pids.push(tee.pid);
    // Once the command is up (it says so on stderr), the tee is sent what a Ctrl-C sends.
    await new Promise<void>((resolve) => tee.stderr?.once('data', () => resolve()));
    tee.kill('SIGINT');
    const code = await new Promise<number | null>((resolve) => tee.on('close', resolve));
    // The command died of it (a signal, so the tee reports 1), and so did the process under it.
    expect(code).toBe(1);
    const grandchild = Number(readFileSync(pidFile, 'utf8'));
    pids.push(grandchild);
    expect(await until(() => !alive(grandchild), 5_000)).toBe(true);
  });

  it('a shielded call’s tee runs in a process group of its own, out of a Ctrl-C’s reach', () => {
    const pgid = (pid: number) =>
      spawnSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
    const ours = pgid(process.pid);
    // The command reports its parent's (the tee's) process group.
    const teeGroup = (shielded: boolean) =>
      runTeed('sh', ['-c', 'ps -o pgid= -p $PPID'], { timeoutMs: 15_000, shielded }).stdout.trim();
    expect(teeGroup(false)).toBe(ours);
    expect(teeGroup(true)).not.toBe(ours);
  });

  it('a terminal that has gone (stderr’s reader closed) never ends the tee: the limit still holds, nothing is orphaned', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-log-tee-'));
    dirs.push(dir);
    const pidFile = join(dir, 'grandchild.pid');
    // A command that keeps writing to stderr, one process under another, and never ends by itself.
    const chatty = [
      '-e',
      `const { spawn } = require('node:child_process');
       const { writeFileSync } = require('node:fs');
       const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
       writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
       setInterval(() => process.stderr.write('still here\\n'), 20);`,
    ];
    const tee = spawn(
      process.execPath,
      ['-e', TEE, JSON.stringify([process.execPath, ...chatty]), '1500'],
      { stdio: ['ignore', 'ignore', 'pipe', 'pipe'], detached: true },
    );
    if (tee.pid !== undefined) pids.push(tee.pid);
    // The terminal goes as soon as the command has spoken.
    await new Promise<void>((resolve) => tee.stderr?.once('data', () => resolve()));
    tee.stderr?.destroy();
    let fd3 = '';
    tee.stdio[3]?.on('data', (c: Buffer) => {
      fd3 += c.toString();
    });
    const code = await new Promise<number | null>((resolve) => tee.on('close', resolve));
    // The tee lived to its limit and gave the command up, saying so; the command's group went too.
    expect(code).toBe(TIMED_OUT_STATUS);
    expect(fd3).toContain(TIMED_OUT_MARK);
    const grandchild = Number(readFileSync(pidFile, 'utf8'));
    pids.push(grandchild);
    expect(await until(() => !alive(grandchild), 5_000)).toBe(true);
  });
});
