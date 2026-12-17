/**
 * **Geometry's two walks, as their rows keep them** (B01-8i): the drift check's lap and the weekly
 * walk's sums. The lap is proven against a simulated drift walk: whatever the table's size and the
 * order its rows come in, a closed lap counts the table's rows give or take one tick's.
 */

import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  type DriftLap,
  driftLapOf,
  type MissingWalk,
  missingWalkOf,
  nextDriftLap,
  nextMissingWalk,
} from './geometryWalks';

const BATCH = 40;
const TICK = 1_800_000;

/**
 * The drift walk over `rows` facts rows: each tick checks the `BATCH` checked longest ago (never
 * checked first), stamps them, and moves the lap on as the cron does. Answers the closed laps.
 */
function simulate(rows: number, ticks: number, stamps: (number | undefined)[]) {
  const checkedAt = Array.from({ length: rows }, (_, i) => stamps[i]);
  let lap: DriftLap | null = null;
  const closed: { rows: number; ms: number }[] = [];
  for (let k = 1; k <= ticks; k++) {
    const now = 10 * TICK + k * TICK;
    const order = checkedAt
      .map((at, i) => ({ at, i }))
      .sort((a, b) => (a.at ?? -1) - (b.at ?? -1) || a.i - b.i)
      .slice(0, BATCH);
    const start = lap?.lapStartedAt ?? null;
    let wrapAt: number | null = null;
    for (const [n, r] of order.entries()) {
      if (wrapAt === null && start !== null && r.at !== undefined && r.at >= start) wrapAt = n;
      checkedAt[r.i] = now;
    }
    const before: DriftLap | null = lap;
    lap = nextDriftLap(lap, { checked: order.length, wrapAt, now });
    if (before !== null && lap.lastLapRows !== undefined && lap.lapStartedAt === now) {
      closed.push({ rows: lap.lastLapRows, ms: lap.lastLapMs ?? 0 });
    }
  }
  return closed;
}

describe('nextDriftLap', () => {
  test('the first tick begins a lap; a tick that reads no lapped row adds its rows', () => {
    const first = nextDriftLap(null, { checked: 40, wrapAt: null, now: 100 });
    expect(first).toEqual({ lapStartedAt: 100, lapChecked: 40 });
    expect(nextDriftLap(first, { checked: 40, wrapAt: null, now: 200 })).toEqual({
      lapStartedAt: 100,
      lapChecked: 80,
    });
  });

  test('a tick that comes round closes the lap and begins the next', () => {
    const lap = { lapStartedAt: 100, lapChecked: 80 };
    expect(nextDriftLap(lap, { checked: 40, wrapAt: 15, now: 500 })).toEqual({
      lapStartedAt: 500,
      lapChecked: 40,
      lastLapRows: 95,
      lastLapMs: 400,
    });
  });

  test('over any table and any first stamps, a closed lap counts its rows within a tick', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 300 }),
        fc.array(fc.option(fc.integer({ min: 0, max: 9 * TICK }), { nil: undefined }), {
          maxLength: 300,
        }),
        (rows, stamps) => {
          const ticks = Math.ceil(rows / BATCH) * 3 + 2;
          const laps = simulate(rows, ticks, stamps);
          // At least one lap closes within three walks of the table.
          expect(laps.length).toBeGreaterThan(0);
          for (const lap of laps) {
            expect(Math.abs(lap.rows - rows)).toBeLessThanOrEqual(BATCH);
            expect(lap.ms).toBeGreaterThan(0);
          }
        },
      ),
    );
  });

  test('read back from a row: nothing before the first tick', () => {
    expect(driftLapOf(null)).toBeNull();
    const row = { _id: 'x', _creationTime: 0, kind: 'drift', updatedAt: 0 } as never;
    expect(driftLapOf(row)).toBeNull();
    expect(
      driftLapOf({ ...(row as object), lapStartedAt: 5, lastLapRows: 9, lastLapMs: 3 } as never),
    ).toEqual({ lapStartedAt: 5, lapChecked: 0, lastLapRows: 9, lastLapMs: 3 });
  });
});

describe('nextMissingWalk', () => {
  const page = (o: Partial<Parameters<typeof nextMissingWalk>[1]> = {}) => ({
    tickAt: 1_000,
    first: false,
    checked: 500,
    missing: 0,
    failed: 0,
    isDone: false,
    ...o,
  });

  test('a walk’s pages sum to its totals, whatever each found', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            checked: fc.integer({ min: 0, max: 500 }),
            missing: fc.integer({ min: 0, max: 5 }),
            failed: fc.integer({ min: 0, max: 5 }),
          }),
          { minLength: 1, maxLength: 60 },
        ),
        fc.option(fc.integer({ min: 1, max: 999 }), { nil: undefined }),
        (pages, earlier) => {
          let walk: MissingWalk | null =
            earlier === undefined
              ? null
              : nextMissingWalk(
                  null,
                  page({ tickAt: 1, first: true, missing: earlier, isDone: true }),
                );
          for (const [i, p] of pages.entries()) {
            walk = nextMissingWalk(
              walk,
              page({ ...p, first: i === 0, isDone: i === pages.length - 1 }),
            );
          }
          const sum = (k: 'checked' | 'missing' | 'failed') => pages.reduce((n, p) => n + p[k], 0);
          expect(walk).toMatchObject({
            walkStartedAt: 1_000,
            pages: pages.length,
            checked: sum('checked'),
            missing: sum('missing'),
            failed: sum('failed'),
            done: true,
          });
          // The last walk that found any: this one when it did, else the earlier one, else none.
          if (sum('missing') > 0) {
            expect(walk).toMatchObject({ lastFoundAt: 1_000, lastFound: sum('missing') });
          } else if (earlier !== undefined) {
            expect(walk).toMatchObject({ lastFoundAt: 1, lastFound: earlier });
          } else {
            expect(walk?.lastFoundAt).toBeUndefined();
          }
        },
      ),
    );
  });

  test('a page of another walk, or before any walk, changes nothing', () => {
    expect(nextMissingWalk(null, page())).toBeNull();
    const walk = nextMissingWalk(null, page({ first: true }));
    expect(nextMissingWalk(walk, page({ tickAt: 2_000 }))).toBeNull();
  });

  test('a walk the switch stops is never done and never the last that found any; the next walk clears it (B07 §2.3)', () => {
    let walk = nextMissingWalk(null, page({ first: true, missing: 2 }));
    walk = nextMissingWalk(walk, page({ missing: 1, failed: 1 }));
    // The stop reads no page: every count stays as the walk left it, the pages included.
    walk = nextMissingWalk(walk, page({ checked: 0, stopped: true }));
    expect(walk).toMatchObject({
      pages: 2,
      checked: 1_000,
      missing: 3,
      failed: 1,
      done: false,
      stopped: true,
    });
    // A stop for another walk, or before any, changes nothing.
    expect(nextMissingWalk(walk, page({ tickAt: 2_000, stopped: true }))).toBeNull();
    expect(nextMissingWalk(null, page({ stopped: true }))).toBeNull();
    expect(walk?.lastFoundAt).toBeUndefined();
    // Even a stopping page that says it's the last: stopped is never done, and adds no page.
    expect(nextMissingWalk(walk, page({ stopped: true, isDone: true }))).toMatchObject({
      pages: 2,
      done: false,
      stopped: true,
    });
    const next = nextMissingWalk(walk, page({ tickAt: 9_000, first: true }));
    expect(next?.stopped).toBeUndefined();
    expect(next).toMatchObject({ walkStartedAt: 9_000, pages: 1 });
  });

  test('read back from a row: nothing before the first walk', () => {
    expect(missingWalkOf(null)).toBeNull();
    const row = { _id: 'x', _creationTime: 0, kind: 'missing', updatedAt: 0 } as never;
    expect(missingWalkOf(row)).toBeNull();
    expect(missingWalkOf({ ...(row as object), walkStartedAt: 7 } as never)).toEqual({
      walkStartedAt: 7,
      pages: 0,
      checked: 0,
      missing: 0,
      failed: 0,
      done: false,
    });
    expect(
      missingWalkOf({ ...(row as object), walkStartedAt: 7, stopped: true } as never),
    ).toMatchObject({ stopped: true, done: false });
  });
});
