import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SHRINK_LIMIT_MS, shrinkLimit } from './shrinkLimit';

/** A clock that only moves when a run says how long it took. */
function clock() {
  let at = 0;
  const took = (ms: number) => {
    at += ms;
  };
  return { now: () => at, took };
}

const big = fc.integer({ min: 0, max: 1_000_000 });
/** Shrinks one at a time from a million, so it'd go on for as long as it's let. */
const slowly = fc.constant(1_000_000).chain((n) => fc.nat(n));

describe('a property that fails', () => {
  it('stops looking for a smaller input once it has looked long enough, and still says what failed', () => {
    const { now, took } = clock();
    let runs = 0;
    const details = fc.check(
      fc.property(slowly, (n) => {
        runs++;
        took(10_000);
        return n < 10;
      }),
      { seed: 1, plugins: [shrinkLimit(30_000, now)] },
    );
    expect(details.failed).toBe(true);
    const [smallest] = details.counterexample as [number];
    expect(smallest).toBeGreaterThanOrEqual(10);
    expect(details.counterexamplePath).toEqual(expect.any(String));
    // Those before the first failure, that one, and the three that fit in the limit after it.
    expect(runs).toBeLessThanOrEqual(details.numRuns + 1 + 3);
  });

  it('is shrunk all the way when there’s time to', () => {
    const { now } = clock();
    const details = fc.check(
      fc.property(big, (n) => n < 10),
      { seed: 1, plugins: [shrinkLimit(30_000, now)] },
    );
    expect(details.counterexample).toEqual([10]);
  });

  it('is limited the same when it awaits', async () => {
    const { now, took } = clock();
    const details = await fc.check(
      fc.asyncProperty(slowly, async (n) => {
        took(40_000);
        return n < 10;
      }),
      { seed: 1, plugins: [shrinkLimit(30_000, now)] },
    );
    expect(details.failed).toBe(true);
    expect(details.numShrinks).toBe(0);
  });
});

describe('a property that holds', () => {
  it('has every run it asked for, however long they take, and those it skips don’t count', () => {
    const { now, took } = clock();
    let runs = 0;
    const details = fc.check(
      fc.property(big, (n) => {
        took(SHRINK_LIMIT_MS * 2);
        fc.pre(n % 2 === 0);
        runs++;
      }),
      { seed: 1, numRuns: 50, plugins: [shrinkLimit(SHRINK_LIMIT_MS, now)] },
    );
    expect(details.failed).toBe(false);
    expect(details.interrupted).toBe(false);
    expect(runs).toBe(50);
  });
});
