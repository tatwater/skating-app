import type { convexRun } from './convexRun';

import { existsSync } from 'node:fs';
import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  beatLines,
  callsTo,
  Exited,
  recordedCounts,
  serve,
  useLoaderHarness,
} from './loaderTesting';
import { RunLogger } from './runLogger';

const call = vi.fn<typeof convexRun>();
const harness = useLoaderHarness(call, { beforeEach, afterEach, vi });

const target = { label: 'dev:fixture', isDev: true, isProd: false };

/** A loader of `batches` batches through the real logger: a beat each, then the close. */
function load(batches: number) {
  const logger = new RunLogger({
    kind: 'lake_depth',
    label: 'fixture',
    target,
    call: <T>(fn: string, args: unknown) => call(fn, args) as T,
  });
  logger.start();
  for (let i = 0; i < batches; i++) {
    const answer = call('fixture:write', { i }) as { n: number };
    logger.count('written', answer.n);
    logger.count(`only${i}`, i);
    logger.beat(`batch ${i + 1} of ${batches}`);
  }
  logger.succeed();
}

describe('the loaders’ stand-in deployment', () => {
  it('answers the logger, times the batches, and reads the counts back as the server keeps them', () => {
    expect(existsSync(harness.dir())).toBe(true);
    expect(process.env.CONVEX_DEPLOYMENT).toBe('dev:fixture');
    // A loader's refusal ends the test, never vitest.
    expect(() => process.exit(3)).toThrow(new Exited(3));
    serve(call, harness, {
      mutation: 'fixture:write',
      answer: (i) => ({ n: i + 1 }),
      msPerBatch: 61_000,
    });
    load(3);
    expect(callsTo(call, 'fixture:write')).toEqual([{ i: 0 }, { i: 1 }, { i: 2 }]);
    expect(callsTo(call, 'importRuns:progress')).toHaveLength(3);
    expect(beatLines(call).map((l) => l.text)).toEqual([
      'batch 1 of 3',
      'batch 2 of 3',
      'batch 3 of 3',
    ]);
    // Replace-by-name across the reports, sorted: the last value of each, every name once.
    expect(recordedCounts(call)).toEqual({ only0: 0, only1: 1, only2: 2, written: 3 });
  });

  it('throws from the call it is told is failing, and the logger carries on', () => {
    serve(call, harness, {
      mutation: 'fixture:write',
      answer: () => ({ n: 1 }),
      msPerBatch: 61_000,
      failing: 'importRuns:progress',
    });
    expect(() => load(2)).not.toThrow();
    expect(callsTo(call, 'importRuns:finish')).toHaveLength(1);
    expect(call.mock.results.filter((r) => r.type === 'throw')).toHaveLength(2);
    expect(call('anything:else', {})).toBeUndefined();
  });
});
