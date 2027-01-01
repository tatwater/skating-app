import { describe, expect, it } from 'vitest';
import {
  isRecommendable,
  type RecommendableReport,
  rankRecommendations,
  selectRecommended,
} from './recommended';

const NOW = 1_700_000_000_000;
const HOUR = 60 * 60 * 1000;

/** A report that clears every clause of the exceptional bar — tests knock out one dimension at a time. */
function passing(overrides: Partial<RecommendableReport> = {}): RecommendableReport {
  return {
    reportId: 'r1',
    waterBodyId: 'b1',
    skateEndTime: NOW - HOUR,
    skateQuality: 'great',
    observedFrom: 'on_ice',
    iceTypes: ['black_ice'],
    iceThickness: undefined,
    photoCount: 2,
    corroborationCount: 3,
    authorTrust: 'expert',
    ...overrides,
  };
}

describe('isRecommendable — a lake that was only looked at', () => {
  it('is never recommended, and one who didn’t say how they saw it still is', () => {
    expect(isRecommendable(passing({ observedFrom: 'shore' }), NOW)).toBe(false);
    expect(isRecommendable(passing({ observedFrom: 'secondhand' }), NOW)).toBe(false);
    expect(isRecommendable(passing({ observedFrom: undefined }), NOW)).toBe(true);
  });
});

describe('isRecommendable — a report under 2″ (D502)', () => {
  const measured = (inches: number) => ({
    readings: [{ method: 'measured' as const, valueCm: inches * 2.54 }],
  });

  it('is never recommended, however good the skate was', () => {
    expect(isRecommendable(passing({ iceThickness: measured(1.5) }), NOW)).toBe(false);
    expect(
      isRecommendable(
        passing({ iceThickness: { readings: [{ method: 'poke', pokeCount: 2, valueCm: 10 }] } }),
        NOW,
      ),
    ).toBe(false);
    // One thin reading among thick ones is enough.
    expect(
      isRecommendable(
        passing({
          iceThickness: {
            readings: [...measured(5).readings, ...measured(1.75).readings],
          },
        }),
        NOW,
      ),
    ).toBe(false);
  });

  it('leaves the bar where it was at exactly 2″, over it, and with nothing measured', () => {
    for (const iceThickness of [measured(2), measured(2.5), measured(5), undefined]) {
      expect(isRecommendable(passing({ iceThickness }), NOW)).toBe(true);
    }
  });
});

describe('isRecommendable — black ice claimed of the lake, not of a corner (A10 §12.2)', () => {
  it('a located or patchy black-ice chip does not recommend the lake; a whole-lake one does', () => {
    expect(
      isRecommendable(passing({ iceTypes: [{ type: 'black_ice', where: { sector: 'N' } }] }), NOW),
    ).toBe(false);
    expect(
      isRecommendable(
        passing({ iceTypes: [{ type: 'black_ice', where: { subAreaId: 'bay' } }] }),
        NOW,
      ),
    ).toBe(false);
    expect(
      isRecommendable(
        passing({ iceTypes: [{ type: 'black_ice', where: { extent: 'patches' } }] }),
        NOW,
      ),
    ).toBe(false);
    expect(
      isRecommendable(
        passing({ iceTypes: [{ type: 'black_ice', where: { extent: 'mostly' } }] }),
        NOW,
      ),
    ).toBe(true);
    expect(isRecommendable(passing({ iceTypes: [{ type: 'black_ice' }] }), NOW)).toBe(true);
  });
});

describe('isRecommendable', () => {
  it('accepts a report that clears every clause', () => {
    expect(isRecommendable(passing(), NOW)).toBe(true);
    expect(isRecommendable(passing({ authorTrust: 'leader' }), NOW)).toBe(true);
  });

  it('rejects when any single clause fails', () => {
    expect(isRecommendable(passing({ corroborationCount: 2 }), NOW)).toBe(false);
    expect(isRecommendable(passing({ authorTrust: 'trusted' }), NOW)).toBe(false);
    expect(isRecommendable(passing({ authorTrust: null }), NOW)).toBe(false);
    expect(isRecommendable(passing({ photoCount: 1 }), NOW)).toBe(false);
    expect(isRecommendable(passing({ skateQuality: 'good' }), NOW)).toBe(false);
    expect(isRecommendable(passing({ skateQuality: undefined }), NOW)).toBe(false);
    expect(isRecommendable(passing({ iceTypes: ['white_ice'] }), NOW)).toBe(false);
    expect(isRecommendable(passing({ iceTypes: undefined }), NOW)).toBe(false);
    expect(isRecommendable(passing({ skateEndTime: NOW - 49 * HOUR }), NOW)).toBe(false);
  });

  it('honors threshold overrides', () => {
    expect(isRecommendable(passing({ photoCount: 1 }), NOW, { minPhotos: 1 })).toBe(true);
    expect(
      isRecommendable(passing({ authorTrust: 'trusted' }), NOW, { minTrustClass: 'trusted' }),
    ).toBe(true);
  });
});

describe('rankRecommendations', () => {
  it('orders by corroboration, then photos, then recency', () => {
    const a = passing({ reportId: 'a', corroborationCount: 5 });
    const b = passing({ reportId: 'b', corroborationCount: 3, photoCount: 4 });
    const c = passing({ reportId: 'c', corroborationCount: 3, photoCount: 2, skateEndTime: NOW });
    const d = passing({
      reportId: 'd',
      corroborationCount: 3,
      photoCount: 2,
      skateEndTime: NOW - HOUR,
    });
    expect(rankRecommendations([d, c, b, a]).map((r) => r.reportId)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('selectRecommended', () => {
  it('bundles the top reports per body and caps unique bodies', () => {
    const candidates = [
      passing({ reportId: 'b1r1', waterBodyId: 'b1', corroborationCount: 6 }),
      passing({ reportId: 'b1r2', waterBodyId: 'b1', corroborationCount: 5 }),
      passing({ reportId: 'b1r3', waterBodyId: 'b1', corroborationCount: 4 }),
      passing({ reportId: 'b2r1', waterBodyId: 'b2', corroborationCount: 3 }),
      passing({ reportId: 'b3r1', waterBodyId: 'b3', corroborationCount: 3 }),
    ];
    const cards = selectRecommended(candidates, { now: NOW });
    expect(cards).toEqual([
      { waterBodyId: 'b1', reportIds: ['b1r1', 'b1r2'] }, // bundle top-2, best first
      { waterBodyId: 'b2', reportIds: ['b2r1'] },
    ]); // b3 dropped by the ≤2-bodies daily cap
  });

  it('excludes recently-recommended bodies (dedup)', () => {
    const candidates = [
      passing({ reportId: 'b1r1', waterBodyId: 'b1' }),
      passing({ reportId: 'b2r1', waterBodyId: 'b2' }),
    ];
    const cards = selectRecommended(candidates, { now: NOW, excludeBodyIds: new Set(['b1']) });
    expect(cards).toEqual([{ waterBodyId: 'b2', reportIds: ['b2r1'] }]);
  });

  it('drops non-recommendable candidates before selecting', () => {
    const cards = selectRecommended([passing({ corroborationCount: 1 })], { now: NOW });
    expect(cards).toEqual([]);
  });

  it('returns nothing when the daily budget is exhausted', () => {
    expect(selectRecommended([passing()], { now: NOW, maxBodies: 0 })).toEqual([]);
  });

  it('honors a custom bundle size', () => {
    const candidates = [
      passing({ reportId: 'r1', corroborationCount: 6 }),
      passing({ reportId: 'r2', corroborationCount: 5 }),
    ];
    expect(selectRecommended(candidates, { now: NOW, bundleSize: 1 })).toEqual([
      { waterBodyId: 'b1', reportIds: ['r1'] },
    ]);
  });
});
