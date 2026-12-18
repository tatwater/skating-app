import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  COUNT_KEYS_CAP,
  COVERAGE_KEY_NAMES,
  type CountFootprint,
  type CoverageKeyNames,
  CURRENT_COVERAGE_KEYS,
  clampPageSize,
  completeOption,
  countAddress,
  countDeltas,
  countKeysOf,
  coverageKeysOf,
  DRIFT_BATCH_MAX,
  DRIFT_BATCH_MIN,
  DRIFT_LAP_DAYS,
  driftBatchFor,
  driftLapDays,
  facetOptionsOf,
  LIBRARY_FACET_IDS,
  LIBRARY_FACETS,
  LIBRARY_LANES,
  LIBRARY_MAX_START,
  LIBRARY_PAGE_SIZE,
  type LibraryCoverageFacts,
  type LibraryFacetFacts,
  laneOf,
  libraryScopes,
  librarySearchText,
  libraryStandingOf,
  matchedAlias,
  matchesFacets,
  nameSortKey,
  parseCountAddress,
  SCOPE_ALL,
  servedCounts,
  sizeOption,
  storedDepthSource,
  tallyCounts,
  textMatches,
  UNKNOWN_LAST_ASC,
  UNKNOWN_LAST_DESC,
  unknownLastKeys,
} from './bodyLibrary';
import {
  COVER_COUNTED_KEY,
  COVER_KEYS,
  COVERAGE_COUNT_KEYS,
  COVERAGE_VERSION,
  depthSourceKey,
} from './enrichmentPlan';
import { DEPTH_SOURCES, type DepthSource } from './lakeDepth';
import { WATER_BODY_CLASSES } from './types';

const ACRE = 4046.8564224;

const FACTS: LibraryFacetFacts = {
  bodyClass: 'lakePond',
  areaSqM: 500 * ACRE,
  outline: 'catalog',
  hasPutIns: true,
  reports: 3,
  everReported: true,
  completeHave: 9,
  completeOf: 10,
  curated: true,
  asks: 2,
  intake: false,
  awaitingEnrichment: false,
};

describe('standing and lanes', () => {
  const base = { dedupStatus: 'clean' as const };
  it('files every standing, and a merged body nowhere', () => {
    expect(libraryStandingOf(base)).toBe('active');
    expect(libraryStandingOf({ ...base, dedupStatus: 'merged' })).toBeNull();
    expect(libraryStandingOf({ ...base, reviewStatus: 'rejected' })).toBe('rejected');
    expect(libraryStandingOf({ ...base, removedAt: 1 })).toBe('removed');
    expect(libraryStandingOf({ ...base, publicAccess: { verdict: 'none', decidedAt: 1 } })).toBe(
      'no_public_access',
    );
    expect(libraryStandingOf({ ...base, dormant: { since: 1, reason: 'moderator' } })).toBe(
      'moderator',
    );
  });
  it('files rejected under removed, every other standing under its own lane', () => {
    expect(laneOf('rejected')).toBe('removed');
    for (const lane of LIBRARY_LANES) expect(laneOf(lane)).toBe(lane);
  });
});

describe('scopes', () => {
  it('lists a body under * and each state once, dropping a malformed code', () => {
    expect(libraryScopes(['vt', 'NY', 'VT', 'Vermont', ''])).toEqual([SCOPE_ALL, 'NY', 'VT']);
    expect(libraryScopes(undefined)).toEqual([SCOPE_ALL]);
  });
});

describe('facet options', () => {
  it('buckets area by acres, and an unknown area under no size', () => {
    expect(sizeOption(9.99 * ACRE)).toBe('under-10');
    expect(sizeOption(10 * ACRE)).toBe('10-100');
    expect(sizeOption(999 * ACRE)).toBe('100-1000');
    expect(sizeOption(1000 * ACRE)).toBe('1000-up');
    expect(sizeOption(undefined)).toBeNull();
    expect(sizeOption(0)).toBeNull();
    expect(sizeOption(Number.NaN)).toBeNull();
  });
  it('files completeness as all, eight or more, or under eight', () => {
    expect(completeOption(10, 10)).toBe('all');
    expect(completeOption(8, 10)).toBe('most');
    expect(completeOption(7, 10)).toBe('under-8');
  });
  it('reads each facet from the facts', () => {
    expect(facetOptionsOf(FACTS)).toEqual({
      class: ['lakePond'],
      size: ['100-1000'],
      outline: ['catalog'],
      putins: ['some'],
      reports: ['season'],
      complete: ['most'],
      curation: ['curated', 'asks'],
    });
    const quiet = {
      ...FACTS,
      areaSqM: null,
      hasPutIns: false,
      reports: 0,
      everReported: false,
      curated: false,
      asks: 0,
      intake: true,
      awaitingEnrichment: true,
    };
    expect(facetOptionsOf(quiet)).toMatchObject({
      size: [],
      putins: ['none'],
      reports: ['never'],
      curation: ['intake', 'enrichment'],
    });
  });
  it('keys the total and every option the row falls under', () => {
    expect(countKeysOf(FACTS)).toEqual([
      'total',
      'class:lakePond',
      'size:100-1000',
      'outline:catalog',
      'putins:some',
      'reports:season',
      'complete:most',
      'curation:curated',
      'curation:asks',
    ]);
  });
  it('widens within a facet and narrows across facets', () => {
    expect(matchesFacets(FACTS, {})).toBe(true);
    expect(matchesFacets(FACTS, { class: ['bay', 'lakePond'] })).toBe(true);
    expect(matchesFacets(FACTS, { class: ['lakePond'], size: ['1000-up'] })).toBe(false);
    expect(matchesFacets(FACTS, { size: [] })).toBe(true);
    expect(matchesFacets({ ...FACTS, areaSqM: null }, { size: ['under-10'] })).toBe(false);
  });
  it('offers the page ids', () => {
    expect(LIBRARY_FACETS.class).toEqual(WATER_BODY_CLASSES);
    expect(LIBRARY_FACET_IDS).toEqual([
      'class',
      'size',
      'outline',
      'putins',
      'reports',
      'complete',
      'curation',
    ]);
  });
});

describe('servedCounts', () => {
  it('answers every facet and the total with nothing applied', () => {
    expect(servedCounts({})).toEqual({ facets: LIBRARY_FACET_IDS, total: true });
    expect(servedCounts({ size: ['nope'] })).toEqual({ facets: LIBRARY_FACET_IDS, total: true });
  });
  it('answers only the applied facet, and its total unless a body can hold two options', () => {
    expect(servedCounts({ size: ['1000-up'] })).toEqual({ facets: ['size'], total: true });
    expect(servedCounts({ curation: ['asks'] })).toEqual({ facets: ['curation'], total: false });
  });
  it('answers nothing with two applied', () => {
    expect(servedCounts({ size: ['1000-up'], class: ['bay'] })).toEqual({
      facets: [],
      total: false,
    });
  });
});

// ── The counts are the tally of the rows ─────────────────────────────────────────────────────

const footprint = fc.record({
  lane: fc.constantFrom(...LIBRARY_LANES),
  scopes: fc.subarray(['NY', 'VT', 'NH', 'ME', 'MA']).map((s) => [SCOPE_ALL, ...s]),
  keys: fc
    .subarray(['class:bay', 'size:10-100', 'putins:some', 'putins:none', 'curation:asks'])
    .map((k) => ['total', ...k]),
}) as fc.Arbitrary<CountFootprint>;

describe('countDeltas (property)', () => {
  it('any sequence of row writes keeps the counts equal to the tally of the rows', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 0, max: 5 }), fc.option(footprint)), {
          maxLength: 40,
        }),
        (writes) => {
          const rows = new Map<number, CountFootprint>();
          const counts = new Map<string, number>();
          for (const [body, next] of writes) {
            const before = rows.get(body) ?? null;
            for (const [a, d] of countDeltas(before, next)) {
              counts.set(a, (counts.get(a) ?? 0) + d);
            }
            if (next === null) rows.delete(body);
            else rows.set(body, next);
          }
          const tally = tallyCounts([...rows.values()]);
          for (const [a, n] of counts) expect(n).toBe(tally.get(a) ?? 0);
          for (const [a, n] of tally) expect(counts.get(a)).toBe(n);
          for (const n of counts.values()) expect(n).toBeGreaterThanOrEqual(0);
        },
      ),
    );
  });
  it('a row written unchanged moves nothing', () => {
    fc.assert(
      fc.property(footprint, (fp) => {
        expect(countDeltas(fp, fp).size).toBe(0);
      }),
    );
  });
  it('every body counts under its lane and under all', () => {
    const d = countDeltas(null, { lane: 'moderator', scopes: ['*'], keys: ['total'] });
    expect([...d.keys()].map(parseCountAddress)).toEqual([
      { lane: 'all', scope: '*', key: 'total' },
      { lane: 'moderator', scope: '*', key: 'total' },
    ]);
    expect(parseCountAddress(countAddress('a', 'b', 'c'))).toEqual({
      lane: 'a',
      scope: 'b',
      key: 'c',
    });
  });
});

// ── Unknown sorts last both ways ─────────────────────────────────────────────────────────────

describe('unknownLastKeys (property)', () => {
  const value = fc.option(fc.double({ min: 0, max: 1e12, noNaN: true }), { nil: null });
  it('an unknown follows every known value ascending and descending', () => {
    fc.assert(
      fc.property(value, value, (a, b) => {
        const ka = unknownLastKeys(a);
        const kb = unknownLastKeys(b);
        if (a === null && b !== null) {
          expect(ka.asc).toBeGreaterThan(kb.asc);
          expect(ka.desc).toBeLessThan(kb.desc);
        }
        if (a !== null && b !== null) {
          expect(Math.sign(ka.asc - kb.asc)).toBe(Math.sign(a - b));
          expect(Math.sign(ka.desc - kb.desc)).toBe(Math.sign(a - b));
        }
      }),
    );
  });
  it('treats a non-finite value as unknown', () => {
    expect(unknownLastKeys(Number.POSITIVE_INFINITY)).toEqual({
      asc: UNKNOWN_LAST_ASC,
      desc: UNKNOWN_LAST_DESC,
    });
    expect(unknownLastKeys(undefined).desc).toBe(UNKNOWN_LAST_DESC);
  });
});

describe('search', () => {
  it('matches word starts, case and accents aside', () => {
    expect(textMatches('Lac Élan', 'el')).toBe(true);
    expect(textMatches('Morgan Pond', 'morg po')).toBe(true);
    expect(textMatches('Morgan Pond', 'organ')).toBe(false);
    expect(textMatches('Morgan Pond', '  ')).toBe(false);
  });
  it('names the alias a search matched where the name did not', () => {
    expect(matchedAlias('The Basin', ['Lake Auburn'], 'auburn')).toBe('Lake Auburn');
    expect(matchedAlias('The Basin', ['Lake Auburn'], 'basin')).toBeUndefined();
    expect(matchedAlias('The Basin', ['Lake Auburn'], '')).toBeUndefined();
    expect(matchedAlias('The Basin', ['Lake Auburn'], 'way')).toBeUndefined();
  });
  it('joins name, aliases and ids, dropping blanks', () => {
    expect(librarySearchText('A', ['', 'B'], ['way/1'])).toBe('A\nB\nway/1');
  });
  it('sorts names lowercase and trimmed', () => {
    expect(nameSortKey('  Lake X ')).toBe('lake x');
  });
});

describe('page sizes', () => {
  it('holds a starting page to one row and the most', () => {
    expect(clampPageSize(0)).toBe(1);
    expect(clampPageSize(120.7)).toBe(120);
    expect(clampPageSize(10_000)).toBe(LIBRARY_MAX_START);
    expect(clampPageSize(Number.NaN)).toBe(LIBRARY_PAGE_SIZE);
  });
});

// ── Coverage keys (D352) ─────────────────────────────────────────────────────────────────────

const COVER: LibraryCoverageFacts = {
  version: COVERAGE_VERSION,
  depth: true,
  elevation: true,
  wind: false,
  contours: true,
  depthSource: 'cslap',
};

describe('coverage keys', () => {
  it('claims none for a row never counted, and none for a version it does not know', () => {
    expect(coverageKeysOf(null)).toEqual([]);
    expect(coverageKeysOf(undefined)).toEqual([]);
    expect(coverageKeysOf({ ...COVER, version: 99 })).toEqual([]);
    expect(coverageKeysOf({ ...COVER, version: 0 })).toEqual([]);
    // A prototype key is no version.
    expect(coverageKeysOf({ ...COVER, version: 'toString' as unknown as number })).toEqual([]);
    expect(countKeysOf({ ...FACTS, coverage: null })).toEqual(countKeysOf(FACTS));
  });
  it('a counted row adds counted, each enrichment on file and its depth source: six at most', () => {
    expect(coverageKeysOf(COVER)).toEqual([
      'cover:counted',
      'cover:depth',
      'cover:elevation',
      'cover:contours',
      'depth:cslap',
    ]);
    expect(
      coverageKeysOf({
        ...COVER,
        depth: false,
        elevation: false,
        contours: false,
        depthSource: null,
      }),
    ).toEqual(['cover:counted']);
    fc.assert(
      fc.property(
        fc.record({
          version: fc.constant(COVERAGE_VERSION),
          depth: fc.boolean(),
          elevation: fc.boolean(),
          wind: fc.boolean(),
          contours: fc.boolean(),
          depthSource: fc.option(fc.constantFrom(...DEPTH_SOURCES), { nil: null }),
        }),
        (c) => {
          const keys = coverageKeysOf(c);
          expect(keys.length).toBeLessThanOrEqual(6);
          expect(new Set(keys).size).toBe(keys.length);
          for (const k of keys) expect(COVERAGE_COUNT_KEYS).toContain(k);
          expect(keys[0]).toBe(COVER_COUNTED_KEY);
        },
      ),
    );
  });
  it('appends them to the facet keys, which stay as they were', () => {
    const keys = countKeysOf({ ...FACTS, coverage: COVER });
    expect(keys.slice(0, countKeysOf(FACTS).length)).toEqual(countKeysOf(FACTS));
    expect(keys.slice(countKeysOf(FACTS).length)).toEqual(coverageKeysOf(COVER));
  });
  it('the current version names exactly core’s fourteen keys', () => {
    const names = CURRENT_COVERAGE_KEYS;
    expect(names.counted).toBe(COVER_COUNTED_KEY);
    expect(names.cover).toEqual(COVER_KEYS);
    const all = [
      names.counted,
      ...Object.values(names.cover),
      ...DEPTH_SOURCES.map((s) => names.source(s)),
    ];
    expect(all.sort()).toEqual([...COVERAGE_COUNT_KEYS].sort());
    expect(names.source('osm_tag')).toBe(depthSourceKey('osm_tag'));
  });
  it('each version counts under names of its own, so a bump restarts the count', () => {
    const versions = Object.keys(COVERAGE_KEY_NAMES);
    expect(versions).toContain(String(COVERAGE_VERSION));
    const namesOf = (n: CoverageKeyNames) => [
      n.counted,
      ...Object.values(n.cover),
      ...DEPTH_SOURCES.map((s) => n.source(s)),
    ];
    for (const a of versions) {
      for (const b of versions) {
        if (a === b) continue;
        const ka = new Set(namesOf(COVERAGE_KEY_NAMES[Number(a)] as CoverageKeyNames));
        for (const k of namesOf(COVERAGE_KEY_NAMES[Number(b)] as CoverageKeyNames)) {
          expect(ka.has(k)).toBe(false);
        }
      }
    }
  });
  it('a lane and scope’s keys fit the read cap', () => {
    const facetOptions = Object.values(LIBRARY_FACETS).reduce((n, o) => n + o.length, 0);
    expect(COUNT_KEYS_CAP).toBeGreaterThanOrEqual(1 + facetOptions + COVERAGE_COUNT_KEYS.length);
  });
});

describe('storedDepthSource', () => {
  it('reads the max depth’s source, else the mean’s, only where a number is on file', () => {
    expect(
      storedDepthSource({
        maxDepthM: 10,
        maxDepthSource: 'state_agency',
        meanDepthM: 4,
        meanDepthSource: 'cslap',
      }),
    ).toBe('state_agency');
    expect(storedDepthSource({ meanDepthM: 4, meanDepthSource: 'cslap' })).toBe('cslap');
    // A moderator's tombstone rung (no number) is no depth: the mean's source stands.
    expect(
      storedDepthSource({ maxDepthSource: 'operator', meanDepthM: 4, meanDepthSource: 'cslap' }),
    ).toBe('cslap');
    expect(storedDepthSource({ maxDepthSource: 'operator' })).toBeNull();
    expect(storedDepthSource({ maxDepthM: 10 })).toBeNull();
    expect(storedDepthSource({ maxDepthM: Number.NaN, maxDepthSource: 'globathy' })).toBeNull();
    expect(storedDepthSource({ maxDepthM: 0, maxDepthSource: 'globathy' })).toBeNull();
    expect(storedDepthSource({})).toBeNull();
  });
});

// ── The rollout: every row counted under the coverage keys exactly once (property) ─────────

/** A stored row as the rollout sees it: its lane, scopes and facts, and the version it was counted under. */
type ModelRow = { lane: string; scopes: string[]; coverage: LibraryCoverageFacts | null };

const coverFacts = fc.record({
  depth: fc.boolean(),
  elevation: fc.boolean(),
  wind: fc.boolean(),
  contours: fc.boolean(),
  depthSource: fc.option(fc.constantFrom<DepthSource>(...DEPTH_SOURCES), { nil: null }),
});
const modelRow = fc.record({
  lane: fc.constantFrom(...LIBRARY_LANES),
  scopes: fc.subarray(['NY', 'VT', 'NH']).map((s) => [SCOPE_ALL, ...s]),
  facts: coverFacts,
});

function fpOf(row: ModelRow, table = COVERAGE_KEY_NAMES): CountFootprint {
  return {
    lane: row.lane as CountFootprint['lane'],
    scopes: row.scopes,
    keys: ['total', ...coverageKeysOf(row.coverage, table)],
  };
}

function applyTo(counts: Map<string, number>, deltas: Map<string, number>) {
  for (const [a, d] of deltas) counts.set(a, (counts.get(a) ?? 0) + d);
}

describe('the coverage rollout (property)', () => {
  // Ops: 0 a refresh with the body's facts as they stand (the drift repair, a retry of a write that
  // already landed), 1 an enrichment write mid-fill (new facts, refreshed), 2 the body removed, 3
  // the body re-created (a new body).
  const op = fc.tuple(fc.integer({ min: 0, max: 7 }), fc.integer({ min: 0, max: 3 }), modelRow);

  it('counts every row once, whatever the order of refreshes, retries, edits and removals', () => {
    fc.assert(
      fc.property(
        fc.array(modelRow, { maxLength: 8 }),
        fc.array(op, { maxLength: 60 }),
        (start, ops) => {
          // Before the deploy: rows with no coverage version, counted under the old keys only.
          const rows = new Map<number, ModelRow>();
          const facts = new Map<number, ReturnType<typeof Object>>();
          start.forEach((r, i) => {
            rows.set(i, { lane: r.lane, scopes: r.scopes, coverage: null });
            facts.set(i, r);
          });
          const counts = tallyCounts([...rows.values()].map((r) => fpOf(r)));
          const refresh = (
            body: number,
            next: { lane: string; scopes: string[]; facts: object } | null,
          ) => {
            const before = rows.get(body) ?? null;
            const after: ModelRow | null =
              next === null
                ? null
                : {
                    lane: next.lane,
                    scopes: next.scopes,
                    coverage: {
                      version: COVERAGE_VERSION,
                      ...(next.facts as Omit<LibraryCoverageFacts, 'version'>),
                    },
                  };
            applyTo(counts, countDeltas(before && fpOf(before), after && fpOf(after)));
            if (after === null) rows.delete(body);
            else rows.set(body, after);
          };
          for (const [body, kind, r] of ops) {
            const known = facts.get(body) as
              | { lane: string; scopes: string[]; facts: object }
              | undefined;
            if (kind === 0 && known !== undefined && rows.has(body)) {
              refresh(body, known);
              refresh(body, known); // a retried write: nothing more moves
            } else if (kind === 1 && rows.has(body)) {
              facts.set(body, r);
              refresh(body, r);
            } else if (kind === 2) {
              refresh(body, null);
              facts.delete(body);
            } else if (kind === 3 && !rows.has(body)) {
              facts.set(body, r);
              refresh(body, r);
            }
          }
          const tally = tallyCounts([...rows.values()].map((r) => fpOf(r)));
          for (const [a, n] of counts) expect(n).toBe(tally.get(a) ?? 0);
          for (const [a, n] of tally) expect(counts.get(a) ?? 0).toBe(n);
          // `counted` is the rows stamped, never more.
          const stamped = [...rows.values()].filter((r) => r.coverage !== null).length;
          expect(counts.get(countAddress('all', SCOPE_ALL, COVER_COUNTED_KEY)) ?? 0).toBe(stamped);
          // Every row refreshed once more: the fill is whole and equals the rows.
          for (const [body, known] of facts) if (rows.has(body)) refresh(body, known as never);
          expect(counts.get(countAddress('all', SCOPE_ALL, COVER_COUNTED_KEY)) ?? 0).toBe(
            rows.size,
          );
          expect(counts.get(countAddress('all', SCOPE_ALL, 'total')) ?? 0).toBe(rows.size);
        },
      ),
    );
  });

  it('a version bump moves each row off the old names and restarts the count honestly', () => {
    const v2: CoverageKeyNames = {
      counted: 'cover2:counted',
      cover: {
        depth: 'cover2:depth',
        elevation: 'cover2:elevation',
        wind: 'cover2:wind',
        contours: 'cover2:contours',
      },
      source: (s) => `depth2:${s}`,
    };
    const table = { ...COVERAGE_KEY_NAMES, 2: v2 };
    fc.assert(
      fc.property(
        fc.array(modelRow, { minLength: 1, maxLength: 8 }),
        fc.array(fc.nat(7)),
        (start, order) => {
          const rows: ModelRow[] = start.map((r) => ({
            lane: r.lane,
            scopes: r.scopes,
            coverage: { version: 1, ...r.facts },
          }));
          const counts = tallyCounts(rows.map((r) => fpOf(r, table)));
          const v2Counted = () => counts.get(countAddress('all', SCOPE_ALL, v2.counted)) ?? 0;
          expect(v2Counted()).toBe(0);
          const restamp = (i: number) => {
            const before = rows[i] as ModelRow;
            if (before.coverage?.version === 2) return;
            const after = {
              ...before,
              coverage: { ...(before.coverage as LibraryCoverageFacts), version: 2 },
            };
            applyTo(counts, countDeltas(fpOf(before, table), fpOf(after, table)));
            rows[i] = after;
          };
          for (const i of order) if (i < rows.length) restamp(i);
          const stamped = rows.filter((r) => r.coverage?.version === 2).length;
          expect(v2Counted()).toBe(stamped);
          // The old names hold exactly the rows not yet moved; nothing is counted twice.
          expect(counts.get(countAddress('all', SCOPE_ALL, COVER_COUNTED_KEY)) ?? 0).toBe(
            rows.length - stamped,
          );
          for (let i = 0; i < rows.length; i++) restamp(i);
          expect(v2Counted()).toBe(rows.length);
          expect(counts.get(countAddress('all', SCOPE_ALL, COVER_COUNTED_KEY)) ?? 0).toBe(0);
          const tally = tallyCounts(rows.map((r) => fpOf(r, table)));
          for (const [a, n] of counts) expect(n).toBe(tally.get(a) ?? 0);
        },
      ),
    );
  });
});

describe('the drift repair’s lap', () => {
  it('holds a week to 50,400 bodies, then stretches as the batch is capped', () => {
    expect(driftBatchFor(0)).toBe(DRIFT_BATCH_MIN);
    expect(driftBatchFor(Number.NaN)).toBe(DRIFT_BATCH_MIN);
    expect(driftBatchFor(24_961)).toBe(10);
    expect(driftLapDays(24_961)).toBeCloseTo(6.93, 2);
    expect(driftBatchFor(50_400)).toBe(DRIFT_BATCH_MAX);
    expect(driftLapDays(50_400)).toBeCloseTo(DRIFT_LAP_DAYS, 5);
    expect(driftLapDays(60_000)).toBeCloseTo(8.33, 2);
    expect(driftLapDays(-5)).toBe(0);
  });
});
