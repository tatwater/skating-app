import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CONTOUR_CATALOGS,
  type CoverageRef,
  coverageRefKey,
  inBatches,
  planCoverageRefresh,
  searchDayMs,
  searchDayOf,
  searchDayProblem,
} from './contourCoverage';

const ref = (source: CoverageRef['source'], externalId: string): CoverageRef => ({
  source,
  externalId,
});

/** A small universe, so the generated sets overlap often. */
const arbRef = fc.record({
  source: fc.constantFrom(...CONTOUR_CATALOGS),
  externalId: fc.constantFrom('way/1', 'way/2', '103455946', 'relation/7', 'a-b-c'),
});

/** The table as the server keeps it: a multiset, so a double insert would show. */
type Table = CoverageRef[];

/** `contourCoverage.add`: insert each pair the table lacks (an index probe, then an insert). */
function add(table: Table, rows: readonly CoverageRef[]): Table {
  const out = [...table];
  for (const r of rows) {
    if (!out.some((x) => coverageRefKey(x) === coverageRefKey(r))) out.push(r);
  }
  return out;
}

/** `contourCoverage.clear`: delete every row matching each pair. */
function clear(table: Table, rows: readonly CoverageRef[]): Table {
  const gone = new Set(rows.map(coverageRefKey));
  return table.filter((x) => !gone.has(coverageRefKey(x)));
}

/** The loader's writes, in order: every add batch, then every clear batch. */
function steps(table: Table, wanted: readonly CoverageRef[], size: number) {
  const plan = planCoverageRefresh(table, wanted);
  return [
    ...inBatches(plan.insert, size).map((b) => (t: Table) => add(t, b)),
    ...inBatches(plan.clear, size).map((b) => (t: Table) => clear(t, b)),
  ];
}

const keys = (t: readonly CoverageRef[]) => new Set(t.map(coverageRefKey));

describe('planCoverageRefresh', () => {
  it('adds what the table lacks and clears what it should not hold, each once and in order', () => {
    const plan = planCoverageRefresh(
      [ref('osm', '103455946'), ref('osm', 'way/1'), ref('osm', 'way/1')],
      [ref('nhd', '103455946'), ref('osm', 'way/1'), ref('nhd', '103455946')],
    );
    expect(plan).toEqual({
      insert: [ref('nhd', '103455946')],
      clear: [ref('osm', '103455946')],
      unchanged: 1,
    });
  });

  it('never leaves a lake covered before and after uncovered, never doubles a row, and a re-run from any crash converges', () => {
    fc.assert(
      fc.property(
        fc.array(arbRef, { maxLength: 12 }),
        fc.array(arbRef, { maxLength: 12 }),
        fc.integer({ min: 1, max: 4 }),
        fc.nat(),
        (before, wanted, size, crashAt) => {
          // The table as it stands: distinct pairs, as `add` keeps it.
          const start = add([], before);
          const keep = [...keys(start)].filter((k) => keys(wanted).has(k));
          const either = new Set([...keys(start), ...keys(wanted)]);
          const run = steps(start, wanted, size);
          const crash = crashAt % (run.length + 1);
          let table = start;
          const check = (t: Table) => {
            // Every lake covered before that should stay covered reads as covered…
            for (const k of keep) expect(keys(t).has(k)).toBe(true);
            // …no pair is ever counted twice…
            expect(keys(t).size).toBe(t.length);
            // …and nothing appears that is in neither set.
            for (const k of keys(t)) expect(either.has(k)).toBe(true);
          };
          for (const step of run.slice(0, crash)) {
            table = step(table);
            check(table);
          }
          // The run died after `crash` writes (or finished). A re-run plans from what is there.
          for (const step of steps(table, wanted, size)) {
            table = step(table);
            check(table);
          }
          expect(keys(table)).toEqual(keys(wanted));
          expect(table).toHaveLength(keys(wanted).size);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('is a no-op on a table that already matches', () => {
    const rows = [ref('osm', 'way/1'), ref('nhd', '77')];
    expect(planCoverageRefresh(rows, [...rows].reverse())).toEqual({
      insert: [],
      clear: [],
      unchanged: 2,
    });
  });
});

describe('inBatches', () => {
  it('splits in order and refuses a size that is not a positive integer', () => {
    expect(inBatches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(inBatches([], 400)).toEqual([]);
    expect(() => inBatches([1], 0)).toThrow(/size 0/);
    expect(() => inBatches([1], 1.5)).toThrow(/size 1.5/);
  });
});

describe('the search day', () => {
  it('is a real calendar date, kept as its UTC midnight', () => {
    expect(searchDayMs('2026-08-01')).toBe(Date.UTC(2026, 7, 1));
    expect(searchDayMs('2024-02-29')).toBe(Date.UTC(2024, 1, 29));
    for (const bad of [
      '2026-02-30',
      '2025-02-29',
      '2026-13-01',
      '2026-8-1',
      '20260801',
      ' 2026-08-01',
      'yesterday',
    ]) {
      expect(searchDayMs(bad)).toBeNull();
    }
  });

  it('reads back as the same day whatever the machine’s time zone', () => {
    // `TZ=Etc/GMT-14` and `TZ=Etc/GMT+11` run this suite too (the PR's gates).
    expect(searchDayOf(Date.UTC(2026, 7, 1))).toBe('2026-08-01');
    expect(searchDayOf(Date.UTC(2026, 7, 1, 23, 59, 59, 999))).toBe('2026-08-01');
    expect(searchDayOf(Date.parse('2026-08-01T00:11:32.815Z'))).toBe('2026-08-01');
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 50 * 365 }), (n) => {
        const day = searchDayOf(Date.UTC(2000, 0, 1) + n * 86_400_000);
        expect(searchDayOf(searchDayMs(day) as number)).toBe(day);
      }),
    );
  });

  it('names what is wrong with a day it refuses', () => {
    const now = Date.UTC(2026, 10, 30, 3);
    expect(searchDayProblem('2026-08-01', now)).toBeNull();
    expect(searchDayProblem('2026-11-30', now)).toBeNull();
    expect(searchDayProblem('2026-12-01', now)).toMatch(/in the future/);
    expect(searchDayProblem('1999-12-31', now)).toMatch(/before 2000-01-01/);
    expect(searchDayProblem('2026-02-30', now)).toMatch(/not a date/);
  });
});
