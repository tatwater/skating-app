import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bboxIntersects,
  destinationPoint,
  type LatLng,
  polygonBBox,
  polygonDistanceMeters,
  polygonIoU,
} from './geometry';
import { hazardFootprintOf } from './hazardCluster';
import {
  AUTOMERGE_MIN_FOOTPRINT_IOU,
  type MergeCandidate,
  mergeOverlapOf,
  mergeSurvivorOf,
  shouldAutoMerge,
} from './hazardMerge';
import type { HazardType } from './types';

const ORIGIN: LatLng = { lat: 44.5, lng: -72.5 };

function pin(
  id: string,
  overrides: Partial<MergeCandidate> & { metersEast?: number; radiusMeters?: number } = {},
): MergeCandidate {
  const { metersEast = 0, radiusMeters = 40, ...rest } = overrides;
  const at = destinationPoint(ORIGIN, 90, metersEast);
  return {
    id,
    type: 'thin_ice' as HazardType,
    geometryKind: 'point_radius',
    geometry: { type: 'Point', coordinates: [at.lng, at.lat] },
    radiusMeters,
    firstReportedAt: 1_000,
    season: 2026,
    moderationStatus: 'visible',
    ...rest,
  };
}

/** The refusal reason, or `'merged'` when it went through — reads better in a table of cases. */
function verdict(a: MergeCandidate, b: MergeCandidate, dismissedIds?: Set<string>): string {
  const result = shouldAutoMerge(a, b, dismissedIds ? { dismissedIds } : {});
  return result.merge ? 'merged' : result.reason;
}

describe('shouldAutoMerge', () => {
  it('merges two pins of the same thing drawn nearly on top of each other', () => {
    expect(verdict(pin('a'), pin('b', { metersEast: 5 }))).toBe('merged');
  });

  it('refuses a near miss — 25 m apart is "probably", overlapping is "yes"', () => {
    // Inside the *clustering* tolerance (so they pool and draw as one outline) but nowhere near the
    // automatic-merge bar, which is a claim strong enough to collapse a row without asking anyone.
    expect(verdict(pin('a'), pin('b', { metersEast: 95 }))).toBe('no_overlap');
  });

  it('refuses a big polygon that merely contains a small distinct pin', () => {
    // A 300 m thaw-rotten zone contains a 5 m drilled hole completely, and "contains" is not "is the
    // same as". This is what the IoU bar exists for; overlap alone would swallow it.
    expect(verdict(pin('big', { radiusMeters: 300 }), pin('small', { radiusMeters: 5 }))).toBe(
      'insufficient_overlap',
    );
  });

  it('never merges across families', () => {
    expect(verdict(pin('a'), pin('b', { type: 'spring_current' }))).toBe('different_family');
  });

  it('never merges passage markers', () => {
    expect(
      verdict(pin('a', { type: 'ridge_crossing' }), pin('b', { type: 'ridge_crossing' })),
    ).toBe(
      'different_family', // a crossing has no family at all — it never clusters, so it never merges
    );
  });

  it('never merges across a season boundary — that is recurrence’s question', () => {
    expect(verdict(pin('a'), pin('b', { season: 2025 }))).toBe('different_season');
  });

  it('has no time-window condition inside a season', () => {
    // December and February, overlapping: the same ridge, and the February reporter is exactly the
    // corroboration the pin had been missing.
    const december = pin('dec', { firstReportedAt: 1_000 });
    const february = pin('feb', { metersEast: 5, firstReportedAt: 5_000_000_000 });
    expect(verdict(december, february)).toBe('merged');
  });

  it('never re-decides something a human decided', () => {
    expect(verdict(pin('a'), pin('b', { metersEast: 5, promotedToFeatureId: 'f1' }))).toBe(
      'promoted',
    );
    expect(verdict(pin('a'), pin('b', { metersEast: 5, moderationStatus: 'hidden' }))).toBe(
      'moderator_hidden',
    );
    expect(verdict(pin('a'), pin('b', { metersEast: 5, mergedIntoHazardId: 'x' }))).toBe(
      'already_merged',
    );
  });

  it('honors a moderator who separated the pair', () => {
    // Otherwise Unmerge is a button that undoes nothing: the next create on the same spot re-merges
    // them by the same rule that merged them the first time.
    expect(verdict(pin('a', { noMergeWith: ['b'] }), pin('b', { metersEast: 5 }))).toBe(
      'previously_unmerged',
    );
    expect(verdict(pin('a'), pin('b', { metersEast: 5, noMergeWith: ['a'] }))).toBe(
      'previously_unmerged',
    );
  });

  it('honors a skater who was shown the pin and said theirs was different', () => {
    // The nudge promised not to argue. Merging anyway is the same argument, held quietly.
    expect(verdict(pin('a'), pin('b', { metersEast: 5, dismissedDuplicateOf: 'a' }))).toBe(
      'skater_said_different',
    );
  });

  // A dismissal names a row; a skater declines a *hazard*. The pin they were shown may since have been
  // folded into a survivor — on the offline path hours pass between the nudge and the flush — and a
  // sibling overlapping the same ice is, by this phase's own definition, the same hazard. Either would
  // absorb the new pin into the very thing they rejected, through a door the exact-id check leaves open.
  it('honors the dismissal against the survivor the shown pin was folded into', () => {
    // 'a' is what the skater declined; 'survivor' is what carries that hazard now.
    expect(
      verdict(pin('mine', { dismissedDuplicateOf: 'a' }), pin('survivor', { metersEast: 5 })),
    ).toBe('merged');
    expect(
      verdict(
        pin('mine', { dismissedDuplicateOf: 'a' }),
        pin('survivor', { metersEast: 5 }),
        new Set(['a', 'survivor']),
      ),
    ).toBe('skater_said_different');
  });

  it('honors it against a cluster sibling of the pin that was shown', () => {
    expect(
      verdict(
        pin('mine', { dismissedDuplicateOf: 'a' }),
        pin('sibling', { metersEast: 5 }),
        new Set(['a', 'sibling']),
      ),
    ).toBe('skater_said_different');
  });

  it('leaves an unrelated pin mergeable — the refusal is scoped to one hazard, not to the lake', () => {
    expect(
      verdict(
        pin('mine', { dismissedDuplicateOf: 'a' }),
        pin('elsewhere', { metersEast: 5 }),
        new Set(['a', 'sibling']),
      ),
    ).toBe('merged');
  });

  it('refuses a row whose geometry cannot be buffered rather than throwing', () => {
    const broken = pin('broken', {
      geometryKind: 'line',
      geometry: { type: 'LineString', coordinates: [] },
      bufferMeters: 10,
    });
    expect(verdict(pin('a'), broken)).toBe('unusable_geometry');
  });

  it('is symmetric', () => {
    const cases: [MergeCandidate, MergeCandidate][] = [
      [pin('a'), pin('b', { metersEast: 5 })],
      [pin('a'), pin('b', { metersEast: 95 })],
      [pin('a'), pin('b', { type: 'spring_current' })],
      [pin('a'), pin('b', { season: 2025 })],
      [pin('big', { radiusMeters: 300 }), pin('small', { radiusMeters: 5 })],
    ];
    for (const [a, b] of cases) {
      expect(shouldAutoMerge(a, b).merge).toBe(shouldAutoMerge(b, a).merge);
    }
  });

  it('never merges a row with itself', () => {
    expect(verdict(pin('a'), pin('a'))).toBe('same_row');
  });

  it('sits the bar above half the combined area', () => {
    expect(AUTOMERGE_MIN_FOOTPRINT_IOU).toBe(0.5);
  });
});

describe('mergeOverlapOf', () => {
  it('is 1 for one footprint drawn twice, and what the bar judged for two', () => {
    expect(mergeOverlapOf(pin('a'), pin('b'))).toBeCloseTo(1, 5);
    const near = mergeOverlapOf(pin('a'), pin('b', { metersEast: 5 }));
    expect(near).toBeGreaterThan(AUTOMERGE_MIN_FOOTPRINT_IOU);
    expect(near).toBeLessThan(1);
  });

  it('is 0 for two that never touch', () => {
    expect(mergeOverlapOf(pin('a'), pin('b', { metersEast: 500 }))).toBe(0);
  });

  it('is null for a pin with no usable footprint', () => {
    const shapeless = pin('b', { geometry: { type: 'Point', coordinates: [Number.NaN, 0] } });
    expect(mergeOverlapOf(pin('a'), { ...shapeless, radiusMeters: 0 })).toBeNull();
  });
});

describe('mergeSurvivorOf', () => {
  it('keeps the earliest sighting', () => {
    // The honest first-seen date, and the one recurrence keys a season off (D63). Keeping the newer
    // row would walk a hazard's first-seen date forward every time somebody re-marked it.
    const early = { id: 'early', firstReportedAt: 100 };
    const late = { id: 'late', firstReportedAt: 900 };
    expect(mergeSurvivorOf(early, late).id).toBe('early');
    expect(mergeSurvivorOf(late, early).id).toBe('early');
  });

  it('breaks a tie deterministically, so two clients agree', () => {
    const a = { id: 'aaa', firstReportedAt: 100 };
    const b = { id: 'bbb', firstReportedAt: 100 };
    expect(mergeSurvivorOf(a, b).id).toBe('aaa');
    expect(mergeSurvivorOf(b, a).id).toBe('aaa');
  });
});

describe('the box check before the overlap test (B07)', () => {
  /** `shouldAutoMerge`'s geometric verdict as it was before the box check, for two mergeable pins. */
  function verdictBefore(a: MergeCandidate, b: MergeCandidate): string {
    const footA = hazardFootprintOf(a);
    const footB = hazardFootprintOf(b);
    if (!footA || !footB) return 'unusable_geometry';
    if (polygonDistanceMeters(footA, footB) > 0) return 'no_overlap';
    if (polygonIoU(footA, footB) < AUTOMERGE_MIN_FOOTPRINT_IOU) return 'insufficient_overlap';
    return 'merged';
  }

  /** A circle, or a drawn polygon of a few points, of about `radius` round `at`. */
  function shapeAt(
    id: string,
    at: LatLng,
    radius: number,
    drawn: boolean,
    n: number,
  ): MergeCandidate {
    if (!drawn)
      return pin(id, {
        geometry: { type: 'Point', coordinates: [at.lng, at.lat] },
        radiusMeters: radius,
      });
    const ring = Array.from({ length: n }, (_, k) => {
      const p = destinationPoint(at, (360 * k) / n, radius * (0.6 + 0.4 * Math.sin(k * 7)));
      return [p.lng, p.lat];
    });
    ring.push(ring[0] as number[]);
    const { radiusMeters: _r, ...rest } = pin(id);
    return { ...rest, geometryKind: 'polygon', geometry: { type: 'Polygon', coordinates: [ring] } };
  }

  const shape = fc.record({
    radius: fc.double({ min: 3, max: 250, noNaN: true }),
    drawn: fc.boolean(),
    n: fc.integer({ min: 3, max: 12 }),
  });

  /**
   * Two pins anywhere near each other, or set off on a diagonal just past touching — where the boxes
   * meet though the shapes do not, the case the box check must leave to the full test.
   */
  const pair = fc
    .record({
      a: shape,
      b: shape,
      east: fc.double({ min: -400, max: 400, noNaN: true }),
      north: fc.double({ min: -400, max: 400, noNaN: true }),
      diagonal: fc.boolean(),
      quarter: fc.integer({ min: 0, max: 3 }),
      past: fc.double({ min: 1, max: 1.4, noNaN: true }),
    })
    .map(({ a, b, east, north, diagonal, quarter, past }): [MergeCandidate, MergeCandidate] => {
      const at = diagonal
        ? destinationPoint(ORIGIN, 45 + 90 * quarter, (a.radius + b.radius) * past)
        : destinationPoint(destinationPoint(ORIGIN, 90, east), 0, north);
      return [
        shapeAt('a', ORIGIN, a.radius, a.drawn, a.n),
        shapeAt('b', at, b.radius, b.drawn, b.n),
      ];
    });

  it('gives every pair the verdict the overlap test gave without it (property)', () => {
    const seen = new Map<string, number>();
    fc.assert(
      fc.property(pair, ([a, b]) => {
        const was = verdictBefore(a, b);
        expect(verdict(a, b)).toBe(was);
        const footA = hazardFootprintOf(a);
        const footB = hazardFootprintOf(b);
        const apart = footA && footB && !bboxIntersects(polygonBBox(footA), polygonBBox(footB));
        const key = apart ? 'boxes apart' : was;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }),
      { numRuns: 2000 },
    );
    // Every way through: boxes apart, boxes meeting with a gap, overlapping short of the bar, merged.
    expect(seen.get('boxes apart')).toBeGreaterThan(200);
    expect(seen.get('no_overlap')).toBeGreaterThan(20);
    expect(seen.get('insufficient_overlap')).toBeGreaterThan(200);
    expect(seen.get('merged')).toBeGreaterThan(5);
  });

  it('agrees where the boxes only just touch', () => {
    // Two squares sharing an edge: their boxes meet, so the full test runs and finds them touching.
    const square = (id: string, west: number): MergeCandidate => {
      const { radiusMeters: _r, ...rest } = pin(id);
      const e = west + 0.001;
      return {
        ...rest,
        geometryKind: 'polygon',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [west, 44.5],
              [e, 44.5],
              [e, 44.501],
              [west, 44.501],
              [west, 44.5],
            ],
          ],
        },
      };
    };
    expect(verdict(square('a', -72.5), square('b', -72.499))).toBe(
      verdictBefore(square('a', -72.5), square('b', -72.499)),
    );
    expect(verdict(square('a', -72.5), square('b', -72.4989))).toBe('no_overlap');
  });
});
