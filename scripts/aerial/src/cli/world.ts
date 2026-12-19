/**
 * **The real world** (B05 §2.8): the `StageWorld` every stage CLI hands its body — the laptop's
 * rclone remote for R2, `spawn.sh` for Fly (the one file that knows about Fly: `status` and `drain` to read,
 * `tiles` and `assemble` to start), `convex run` for the rows, this process and the machine's one locks directory for the lock. A process
 * boundary, excluded from coverage by name as the CLIs are; the stages it serves are tested against
 * stand-ins (`stageHarness.ts`). Every value is read by name; nothing here prints one.
 */

import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir, hostname, tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { convexRun, RunLogger } from '@skating/run-log';
import { rcloneList, rcloneRun } from '../assemble/upload';
import { lockDir, releaseOnExit } from '../campaignLock';
import { flyStatus } from '../flyStatus';
import { AERIAL_SCRATCH } from '../keys';
import { type ConfirmedTarget, confirmedOpen } from '../runTarget';
import type { Bucket, BucketTarget, StageWorld } from '../world';

const HERE = dirname(fileURLToPath(import.meta.url));
/** `spawn.sh`, beside the package. */
export const SPAWN = join(HERE, '..', '..', 'spawn.sh');

/**
 * **A launcher never outlives this process** (PR #188's tenth review). `spawn.sh tiles` queues a
 * round's `fly machine run`s and spawns them a batch at a time, so a stage that exits mid-round — a
 * stop from the console (the run row's `process.exit(130)`), a crash — left it spawning paid
 * Machines for the rest of the round, past the released lock, while a re-run rewrote the units it
 * reads. Each launcher runs as its own process group, and this process's exit signals the whole
 * group (`spawn.sh`, its queued and in-flight spawn calls); Machines already started run on and land
 * their own shards. A Ctrl-C now reaches only this process, whose handlers exit (`releaseOnExit`),
 * which stops the group the same way. Prepended, so the group is signalled before the lock goes.
 */
export function launched(args: readonly string[]): ChildProcess & { stopGroup: () => void } {
  const child = spawn('bash', [...args], { stdio: 'inherit', detached: true });
  const stop = (): void => {
    try {
      if (child.pid !== undefined) process.kill(-child.pid, 'SIGTERM');
    } catch {
      // gone already
    }
  };
  process.prependListener('exit', stop);
  child.on('close', () => process.off('exit', stop));
  return Object.assign(child, { stopGroup: stop });
}

/** rclone's "not there" (`readObject`'s reading): exit 3 or 4, or an object/file/directory not found. */
const ABSENT = /exited [34]\b|\b(?:object|file|directory) not found\b/i;

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path));
    else out.push(path);
  }
  return out;
}

/** The bucket through the laptop's rclone remote. */
export function rcloneBucket(target: BucketTarget): Bucket {
  const at = (key: string) => `${target.remote}:${target.bucket}/${key}`;
  return {
    async read(key) {
      try {
        const text = await rcloneRun(target, ['cat', at(key)]);
        return text.trim() === '' ? null : text;
      } catch (e) {
        if (ABSENT.test((e as Error).message)) return null;
        throw e;
      }
    },
    async list(prefix) {
      return (await rcloneList(target, prefix))
        .filter((o) => !o.IsDir)
        .map((o) => ({ key: `${prefix}${o.Path}`, modified: new Date(o.ModTime) }));
    },
    async doneRecords(shardsPrefix) {
      // A temporary directory, never the campaign's scratch: a read leaves nothing behind. A prefix
      // with nothing under it yet copies nothing and exits 0; a failed listing exits non-zero.
      const dir = mkdtempSync(join(tmpdir(), 'aerial-done-'));
      try {
        await rcloneRun(target, ['copy', at(shardsPrefix), dir, '--include', '*.done.json']);
        const out = new Map<string, string>();
        for (const path of files(dir)) {
          out.set(relative(dir, path).replace(/\.done\.json$/, ''), readFileSync(path, 'utf8'));
        }
        return out;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    async upload(local, key) {
      await rcloneRun(target, ['copyto', local, at(key)]);
    },
    async deleteFile(key) {
      // A missing key is exit 4 ("object not found"): already gone.
      await rcloneRun(target, ['deletefile', at(key)]).catch((e: Error) => {
        if (!ABSENT.test(e.message)) throw e;
      });
    },
    async deletePrefix(prefix) {
      await rcloneRun(target, ['delete', at(prefix)]).catch((e: Error) => {
        if (!/directory not found/i.test(e.message)) throw e;
      });
    },
  };
}

/** Is a local process alive? `EPERM` is one that exists but isn't ours. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The real world. `stdout`/`stderr` are the process's. */
export function realWorld(): StageWorld {
  // The deployment asked what it is, once, with the stage's `--prod` or without; every row call after
  // goes through its pinned caller, which carries the same flag.
  let opened: ConfirmedTarget | undefined;
  const open = (prod: boolean): ConfirmedTarget => {
    opened ??= confirmedOpen(convexRun, prod);
    return opened;
  };
  const proven = (): ConfirmedTarget => {
    if (opened === undefined) throw new Error('a run row before its deployment was proven');
    return opened;
  };
  return {
    env: (name) => process.env[name],
    // Asked what it is before any row is written (`runTarget.ts`); a dry run never asks.
    deployment: (prod) => open(prod).target,
    scratch: AERIAL_SCRATCH,
    locks: lockDir((name) => process.env[name], homedir()),
    bucket: rcloneBucket,
    fly: {
      // Asynchronous and bounded (`flyStatus`): the tiles stage asks on every tick of its beat, and
      // a synchronous listing froze the beat's own timers for as long as Fly took to answer.
      live: (campaign) => flyStatus(SPAWN, campaign),
    },
    launch: {
      tiles: (campaign, unitsDir, list) =>
        // Not `spawnSync`: the round's beats run on this process's timers meanwhile.
        new Promise((done, fail) => {
          const child = launched([SPAWN, 'tiles', campaign, unitsDir, list, '--drain']);
          child.on('error', fail);
          child.on('close', done);
        }),
      drain: (campaign) =>
        new Promise((done, fail) => {
          const child = launched([SPAWN, 'drain', campaign]);
          child.on('error', fail);
          child.on('close', done);
        }),
      assemble(campaign, pilot) {
        const child = launched([SPAWN, 'assemble', campaign, ...(pilot ? ['--pilot', pilot] : [])]);
        let exit: number | null | undefined;
        child.on('close', (code) => {
          exit = code;
        });
        return { exit: () => exit, stop: () => child.stopGroup() };
      },
    },
    // The deployment `deployment()` asked, pinned to it and carrying its `--prod` (D473).
    row: (options) => new RunLogger({ ...options, call: proven().call }),
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    clock: () => Date.now(),
    process: {
      pid: process.pid,
      host: hostname(),
      alive,
      onInterrupt: releaseOnExit(process),
    },
  };
}
