/**
 * `readInWaves` and `bytesAfford` (B01), against a fake transaction meter: over random rows of real
 * weight up to a document's, a random allowance and a random reserve, the reads never pass what was
 * left past the reserve, the answer is a prefix of the items read and the rest unread, and the walk
 * stops only when not one more row's worst case fits.
 */

import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { bytesAfford, DOC_MAX, READ_WAVE, readInWaves } from './readBudget';

/** A context whose meter counts down by each row's weight as its read settles. */
function meter(remaining: number) {
  const state = { remaining, read: 0, waves: 0, inFlight: 0, widest: 0 };
  const ctx = {
    meta: {
      getTransactionMetrics: async () => {
        state.waves++;
        return { bytesRead: { remaining: state.remaining } };
      },
    },
  };
  const read = async (weight: number) => {
    state.inFlight++;
    state.widest = Math.max(state.widest, state.inFlight);
    await Promise.resolve();
    state.remaining -= weight;
    state.read += weight;
    state.inFlight--;
    return weight;
  };
  return { ctx, read, state };
}

describe('readInWaves', () => {
  test('reads every item when the rows are light, a wave at a time', async () => {
    const { ctx, read, state } = meter(16 * DOC_MAX);
    const items = Array.from({ length: 60 }, () => 2_000);
    const got = await readInWaves(ctx, items, read);
    expect(got).toEqual(items);
    expect(state.widest).toBeLessThanOrEqual(READ_WAVE);
  });

  test('stops before the first item no wave can afford at its worst, and leaves the rest unread', async () => {
    const { ctx, read } = meter(3 * DOC_MAX + 10);
    const got = await readInWaves(ctx, [DOC_MAX, DOC_MAX, DOC_MAX, 5, 5], read, {
      reserve: DOC_MAX,
    });
    expect(got).toEqual([DOC_MAX, DOC_MAX, undefined, undefined, undefined]);
  });

  test('a smaller worst case reads more at once', async () => {
    const { ctx, read } = meter(1_000);
    const got = await readInWaves(ctx, [100, 100, 100, 100], read, { worst: 300 });
    // 1,000 / 300 = 3 at first; then 700 / 300 = 2, but only one is left.
    expect(got).toEqual([100, 100, 100, 100]);
  });

  test('never reads past what was left past the reserve (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: DOC_MAX }), { maxLength: 80 }),
        fc.integer({ min: 0, max: 20 * DOC_MAX }),
        fc.integer({ min: 0, max: 4 * DOC_MAX }),
        async (weights, remaining, reserve) => {
          const { ctx, read, state } = meter(remaining);
          const got = await readInWaves(ctx, weights, read, { reserve });
          expect(state.read).toBeLessThanOrEqual(Math.max(0, remaining - reserve));
          const firstUnread = got.indexOf(undefined);
          const readCount = firstUnread < 0 ? got.length : firstUnread;
          expect(got.slice(0, readCount)).toEqual(weights.slice(0, readCount));
          expect(got.slice(readCount).every((r) => r === undefined)).toBe(true);
          if (readCount < weights.length) {
            // Stopped: not one more worst case fit.
            expect(state.remaining - reserve).toBeLessThan(DOC_MAX);
          }
        },
      ),
      { seed: 20261216, numRuns: 300 },
    );
  });
});

describe('bytesAfford', () => {
  test('is the meter’s remaining past the reserve, against the bytes asked', async () => {
    const { ctx } = meter(5 * DOC_MAX);
    expect(await bytesAfford(ctx, 4 * DOC_MAX, DOC_MAX)).toBe(true);
    expect(await bytesAfford(ctx, 4 * DOC_MAX + 1, DOC_MAX)).toBe(false);
  });
});
