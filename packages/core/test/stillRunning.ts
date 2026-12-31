/**
 * **Says which test files are still going, while they are.** Vitest names a file when it finishes, so one
 * that doesn't leaves a log that just stops, and a job cancelled at its time limit never says on what
 * (2026-12-31: six runs, and the file was found by reading what the others weren't).
 *
 * It runs in Vitest's own process and each file in a worker, so one that never lets go of its thread can't
 * keep this quiet. The test's own name is only as good as what the worker sent before it got stuck.
 */

import type { Reporter, TestCase, TestModule } from 'vitest/node';

/** How long a file runs before it's named, and how long between one time and the next. */
export const STILL_RUNNING_EVERY_MS = 120_000;
/** Looked at more often than that, or a file that began just after a look would wait for two. */
const LOOKS = 8;

interface Going {
  file: string;
  since: number;
  /** How many times it's been named. */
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
      if (now - since < this.everyMs * (going.named + 1)) continue;
      going.named++;
      this.say(`Still running after ${took(now - since)}: ${file}${test ? ` > ${test}` : ''}`);
    }
  }
}
