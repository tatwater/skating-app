import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestCase, TestModule } from 'vitest/node';
import StillRunning, { STILL_RUNNING_EVERY_MS } from './stillRunning';

const file = (name: string) =>
  ({ moduleId: `/core/src/${name}`, relativeModuleId: `src/${name}` }) as TestModule;
const test = (module: TestModule, fullName: string) => ({ module, fullName }) as TestCase;

const stuck = file('stuck.test.ts');
const quick = file('quick.test.ts');

describe('files that are still running', () => {
  let said: string[];
  let reporter: StillRunning;
  beforeEach(() => {
    vi.useFakeTimers();
    said = [];
    reporter = new StillRunning({ say: (line) => said.push(line) });
    reporter.onTestRunStart();
  });
  afterEach(() => {
    reporter.onTestRunEnd();
    vi.useRealTimers();
  });

  it('are named with how long it’s been and the last test heard of, again and again', () => {
    reporter.onTestModuleQueued(stuck);
    reporter.onTestCaseReady(test(stuck, 'a shore > is read back'));
    vi.advanceTimersByTime(STILL_RUNNING_EVERY_MS);
    vi.advanceTimersByTime(STILL_RUNNING_EVERY_MS);
    expect(said).toEqual([
      'Still running after 2 min 0 s: src/stuck.test.ts (last heard of: a shore > is read back)',
      'Still running after 4 min 0 s: src/stuck.test.ts (last heard of: a shore > is read back)',
    ]);
  });

  it('are named before their first test, and between two', () => {
    reporter.onTestModuleQueued(stuck);
    vi.advanceTimersByTime(STILL_RUNNING_EVERY_MS);
    reporter.onTestCaseReady(test(stuck, 'one'));
    reporter.onTestCaseResult(test(stuck, 'one'));
    vi.advanceTimersByTime(STILL_RUNNING_EVERY_MS);
    expect(said).toEqual([
      'Still running after 2 min 0 s: src/stuck.test.ts',
      'Still running after 4 min 0 s: src/stuck.test.ts',
    ]);
  });

  it('keep the test they’re on when another that ran beside it ends', () => {
    reporter.onTestModuleQueued(stuck);
    reporter.onTestCaseReady(test(stuck, 'one'));
    reporter.onTestCaseReady(test(stuck, 'two'));
    reporter.onTestCaseResult(test(stuck, 'one'));
    vi.advanceTimersByTime(STILL_RUNNING_EVERY_MS);
    expect(said).toEqual(['Still running after 2 min 0 s: src/stuck.test.ts (last heard of: two)']);
  });

  it('aren’t the ones that finished, or have only just begun', () => {
    reporter.onTestModuleQueued(quick);
    reporter.onTestModuleEnd(quick);
    vi.advanceTimersByTime(STILL_RUNNING_EVERY_MS - 1000);
    reporter.onTestModuleQueued(stuck);
    vi.advanceTimersByTime(1000);
    expect(said).toEqual([]);
  });

  it('are named soon after two minutes, whenever they began', () => {
    vi.advanceTimersByTime(300);
    reporter.onTestModuleQueued(stuck);
    vi.advanceTimersByTime(STILL_RUNNING_EVERY_MS - 1);
    expect(said).toEqual([]);
    vi.advanceTimersByTime(15_000);
    expect(said).toEqual(['Still running after 2 min 15 s: src/stuck.test.ts']);
  });

  it('are named once after the machine slept, not once for every two minutes of it', () => {
    reporter.onTestModuleQueued(stuck);
    vi.setSystemTime(Date.now() + STILL_RUNNING_EVERY_MS * 30);
    vi.advanceTimersByTime(STILL_RUNNING_EVERY_MS / 2);
    expect(said).toEqual(['Still running after 60 min 15 s: src/stuck.test.ts']);
  });

  it('aren’t named once the run is over', () => {
    reporter.onTestModuleQueued(stuck);
    reporter.onTestRunEnd();
    vi.advanceTimersByTime(STILL_RUNNING_EVERY_MS * 3);
    expect(said).toEqual([]);
  });

  it('say so in seconds when asked sooner, on the console unless told where', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const soon = new StillRunning({ everyMs: 5000 });
    soon.onTestRunStart();
    soon.onTestModuleQueued(stuck);
    vi.advanceTimersByTime(5000);
    soon.onTestRunEnd();
    expect(log).toHaveBeenCalledExactlyOnceWith('Still running after 5 s: src/stuck.test.ts');
    log.mockRestore();
  });
});
