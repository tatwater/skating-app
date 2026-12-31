/**
 * **Says which test files are still going, while they are.** Vitest names a file when it finishes, so one
 * that doesn't leaves a log that just stops, and a job canceled at its time limit never says on what
 * (2026-12-31: six runs, and the file was found by reading what the others weren't).
 *
 * It runs in Vitest's own process and each file in a worker, so one that never lets go of its thread can't
 * keep this quiet. The test is only the last one the worker sent word of: it sends every tenth of a second, so
 * one that holds the thread from its first line is never heard of, and the one before it may be named instead.
 *
 * On CI it needs the job to stream its log (`TURBO_LOG_ORDER` in `ci.yml`), or Turbo keeps these lines too.
 */

import type { Reporter, TestCase, TestModule } from 'vitest/node';

/** How long a file runs before it's named, and how long between one time and the next. */
export const STILL_RUNNING_EVERY_MS = 120_000;
/** Looked at more often than that, or a file that began just after a look would wait for two. */
const LOOKS = 8;

interface Going {
  file: string;
  since: number;
  /** How many whole waits had gone by when it was last named. */
  named: number;
  /** The last test it said it started, until it says that one ended. */
  test: string | null;
}

const took = (ms: number): string => {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
};

export default class StillRunning implements Reporter {
  private readonly going = new Map<string, Going>();
  private timer: NodeJS.Timeout | undefined;

  private readonly everyMs: number;
  private readonly say: (line: string) => void;

  /** Vitest makes it with an empty object when the config names it by its path. */
  constructor({
    everyMs = STILL_RUNNING_EVERY_MS,
    say = (line) => console.log(line),
  }: { everyMs?: number; say?: (line: string) => void } = {}) {
    this.everyMs = everyMs;
    this.say = say;
  }

  onTestRunStart(): void {
    this.stop();
    this.timer = setInterval(() => this.tell(), this.everyMs / LOOKS);
    // Never what keeps the run alive.
    this.timer.unref();
  }

  // Queued, not started: a file can be stuck before its first test, while it's being read.
  onTestModuleQueued({ moduleId, relativeModuleId }: TestModule): void {
    this.going.set(moduleId, { file: relativeModuleId, since: Date.now(), named: 0, test: null });
  }

  onTestCaseReady({ module, fullName }: TestCase): void {
    const file = this.going.get(module.moduleId);
    if (file) file.test = fullName;
  }

  onTestCaseResult({ module, fullName }: TestCase): void {
    const file = this.going.get(module.moduleId);
    if (file?.test === fullName) file.test = null;
  }

  onTestModuleEnd({ moduleId }: TestModule): void {
    this.going.delete(moduleId);
  }

  onTestRunEnd(): void {
    this.stop();
  }

  private stop(): void {
    clearInterval(this.timer);
    this.going.clear();
  }

  private tell(): void {
    const now = Date.now();
    for (const going of this.going.values()) {
      const { file, since, test } = going;
      // Counted from the clock, or a laptop that slept would be told once for every wait it slept through.
      const waits = Math.floor((now - since) / this.everyMs);
      if (waits <= going.named) continue;
      going.named = waits;
      const last = test ? ` (last heard of: ${test})` : '';
      this.say(`Still running after ${took(now - since)}: ${file}${last}`);
    }
  }
}
