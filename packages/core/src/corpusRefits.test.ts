import fc from 'fast-check';
import type { MultiPolygon, Polygon } from 'geojson';
import { describe, expect, test } from 'vitest';
import {
  mouthMovedOf,
  REFIT_RING_MAX_POINTS,
  refitChange,
  refitDay,
  refitFacetOf,
  refitFiguresOf,
  refitOutcomeOf,
  refitRatioFigure,
  refitWords,
  ringsOf,
  SHORE_BEFORE_MAX_POINTS,
  shoreNear,
  simplifyRing,
  simplifyRings,
} from './corpusRefits';
import { haversineMeters } from './geometry';

/** A closed ring of `n` points around a circle (lng, lat), radius in degrees. */
function circle(n: number, r = 0.01, cx = -72, cy = 44): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    ring.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  ring.push(ring[0] as [number, number]);
  return ring;
}

const square = (r: number, cx = -72, cy = 44): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [cx - r, cy - r],
      [cx - r, cy + r],
      [cx + r, cy + r],
      [cx + r, cy - r],
      [cx - r, cy - r],
    ],
  ],
});

describe('a re-fit’s tab and outcome (GR17)', () => {
  test('held back for a kept review, applied unseen otherwise', () => {
    expect(refitFacetOf('kept')).toBe('heldBack');
    expect(refitFacetOf('refitted')).toBe('appliedUnseen');
    expect(refitFacetOf('stale')).toBe('appliedUnseen');
  });

  test('a stale mouth outranks the review it came after; a bay with neither asks nothing', () => {
    expect(refitOutcomeOf({})).toBeNull();
    expect(refitOutcomeOf({ mouthReview: { outcome: 'kept' } })).toBe('kept');
    expect(refitOutcomeOf({ mouthReview: { outcome: 'refitted' } })).toBe('refitted');
    expect(refitOutcomeOf({ mouthStale: 'moved', mouthReview: { outcome: 'kept' } })).toBe('stale');
    expect(refitOutcomeOf({ mouthStale: '' })).toBeNull();
  });
});

describe('simplifyRing (GR25)', () => {
  test('a ring within the cap comes back as it was', () => {
    const ring = circle(12);
    expect(simplifyRing(ring)).toEqual(ring);
    expect(simplifyRing(ring)).not.toBe(ring);
  });

  test('a long ring comes back closed, at the cap, keeping its extremes', () => {
    const ring = circle(5000);
    const out = simplifyRing(ring);
    expect(out.length).toBeLessThanOrEqual(REFIT_RING_MAX_POINTS);
    expect(out.length).toBeGreaterThan(REFIT_RING_MAX_POINTS / 2);
    expect(out[0]).toEqual(out[out.length - 1]);
    // Its first point is kept (the anchor), and its far side too.
    expect(out[0]).toEqual(ring[0]);
    expect(out.some((p) => p[0] < -72.0099)).toBe(true);
  });

  test('an open path stays open; a tiny cap still draws a triangle', () => {
    const path = circle(400).slice(0, 300);
    const out = simplifyRing(path, 50);
    expect(out.length).toBeLessThanOrEqual(50);
    expect(out[0]).not.toEqual(out[out.length - 1]);
    expect(simplifyRing(circle(400), 2).length).toBe(4);
    expect(simplifyRing(path, 1).length).toBe(3);
  });

  test('a degenerate line of points still answers a triangle of its own points', () => {
    const line: [number, number][] = Array.from({ length: 50 }, (_, i) => [-72 + i * 1e-4, 44]);
    const out = simplifyRing(line, 10);
    expect(out.length).toBeGreaterThanOrEqual(3);
    expect(out.length).toBeLessThanOrEqual(10);
    for (const p of out) expect(line).toContainEqual(p);
  });

  test('property: at most the cap, at least a triangle, closed iff it came closed, its own points in order', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 900 }),
        fc.integer({ min: 2, max: 300 }),
        fc.boolean(),
        fc.array(fc.double({ min: -0.004, max: 0.004, noNaN: true }), {
          minLength: 900,
          maxLength: 900,
        }),
        (n, cap, closed, jitter) => {
          const base = circle(n, 0.02).slice(0, -1);
          const pts = base.map(
            ([x, y], i) =>
              [x + (jitter[i] ?? 0), y + (jitter[(i + 7) % 900] ?? 0)] as [number, number],
          );
          const ring = closed ? [...pts, pts[0] as [number, number]] : pts;
          const out = simplifyRing(ring, cap);
          const floor = closed ? 4 : 3;
          expect(out.length).toBeLessThanOrEqual(Math.max(cap, floor));
          expect(out.length).toBeGreaterThanOrEqual(Math.min(floor, ring.length));
          const isClosed = (r: [number, number][]) =>
            r.length > 1 &&
            r[0]?.[0] === r[r.length - 1]?.[0] &&
            r[0]?.[1] === r[r.length - 1]?.[1];
          expect(isClosed(out)).toBe(isClosed(ring));
          // Every point is the ring's own, in the ring's order.
          const body = isClosed(out) ? out.slice(0, -1) : out;
          let at = -1;
          for (const p of body) {
            const i = ring.findIndex((q, k) => k > at && q[0] === p[0] && q[1] === p[1]);
            expect(i).toBeGreaterThan(at);
            at = i;
          }
        },
      ),
      { numRuns: 120 },
    );
  });

  test('a polygon’s rings simplified, and whole', () => {
    const multi: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: [[circle(1000)], [circle(30, 0.001, -71.9)]],
    };
    const rings = simplifyRings(multi);
    expect(rings).toHaveLength(2);
    expect(rings[0]?.length).toBeLessThanOrEqual(REFIT_RING_MAX_POINTS);
    expect(rings[1]).toHaveLength(31);
    expect(ringsOf(multi)[0]).toHaveLength(1001);
    expect(ringsOf(square(0.01))[0]).toHaveLength(5);
    expect(simplifyRings(square(0.01))).toEqual(ringsOf(square(0.01)));
  });
});

describe('the figures (GR20)', () => {
  test('the mouth’s farther end, its distance and bearing', () => {
    const a = { lat: 44, lng: -72 };
    const b = { lat: 44.01, lng: -72 };
    expect(mouthMovedOf({ a, b }, { a, b })).toBeNull();
    const north = { lat: 44.012, lng: -72 };
    const moved = mouthMovedOf({ a, b }, { a: { lat: 44.0001, lng: -72 }, b: north });
    expect(moved?.end).toBe('b');
    expect(moved?.meters).toBeCloseTo(haversineMeters(b, north), 6);
    expect(moved?.bearingDeg).toBeCloseTo(0, 6);
    const east = mouthMovedOf({ a, b }, { a: { lat: 44, lng: -71.99 }, b });
    expect(east?.end).toBe('a');
    expect(east?.bearingDeg).toBeCloseTo(90, 6);
  });

  test('the area ratio and the overlap; neither guessed when it can’t be measured', () => {
    const f = refitFiguresOf(square(0.01), square(0.02));
    expect(f.areaRatio).toBeCloseTo(4, 2);
    expect(f.overlap).toBeCloseTo(0.25, 2);
    const apart = refitFiguresOf(square(0.01), square(0.01, -71.5));
    expect(apart.overlap).toBe(0);
    const flat: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [-72, 44],
          [-72, 44],
          [-72, 44],
          [-72, 44],
        ],
      ],
    };
    expect(refitFiguresOf(flat, square(0.01)).areaRatio).toBeNull();
  });

  test('the old shore near the bay: clipped to the grown box, far islands dropped, capped', () => {
    const lake: MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: [[circle(8000, 0.2)], [circle(20, 0.001, -70)]],
    };
    const bayBox = { minLat: 43.81, maxLat: 43.82, minLng: -72.01, maxLng: -71.99 };
    const near = shoreNear(lake, bayBox);
    expect(near).not.toBeNull();
    expect(near?.coordinates).toHaveLength(1);
    const ring = near?.coordinates[0]?.[0] ?? [];
    expect(ring.length).toBeLessThanOrEqual(SHORE_BEFORE_MAX_POINTS);
    for (const [lng, lat] of ring) {
      expect(lat as number).toBeLessThan(43.86);
      expect(lng as number).toBeGreaterThan(-72.06);
    }
    expect(shoreNear(square(0.01, -60), bayBox)).toBeNull();
    // A Polygon with an island inside the window keeps both.
    const holed: Polygon = {
      type: 'Polygon',
      coordinates: [square(0.05).coordinates[0] ?? [], circle(10, 0.001)],
    };
    expect(
      shoreNear(holed, { minLat: 43.999, maxLat: 44.001, minLng: -72.001, maxLng: -71.999 })
        ?.coordinates,
    ).toHaveLength(2);
  });
});

describe('refitWords: the row’s sentence, one rule (D3: a bay’s outline, never the ice)', () => {
  // 12 Oct 2026, 03:30 UTC: still the 11th in Vermont, already the 12th east of Greenwich.
  const at = Date.UTC(2026, 9, 12, 3, 30);
  const NY = 'America/New_York';
  test('each outcome, the board’s words and the cause’s date', () => {
    const campaign = { kind: 'campaign' as const, at, campaignId: 'c-1' };
    expect(refitWords({ outcome: 'kept', areaRatio: 1.7, cause: campaign }, 'UTC')).toBe(
      'The re-fit would be 1.7× the bay · after the 12 Oct campaign',
    );
    expect(refitWords({ outcome: 'kept', areaRatio: 1.7, cause: campaign }, NY)).toBe(
      'The re-fit would be 1.7× the bay · after the 11 Oct campaign',
    );
    expect(refitWords({ outcome: 'kept', areaRatio: 0.64, cause: campaign }, NY)).toBe(
      'The re-fit would be 36 % smaller · after the 11 Oct campaign',
    );
    expect(refitWords({ outcome: 'kept', areaRatio: null, cause: campaign }, NY)).toBe(
      'The re-fit would change the bay a lot · after the 11 Oct campaign',
    );
    const merge = { kind: 'merge' as const, at: Date.UTC(2026, 9, 9, 16), campaignId: null };
    expect(refitWords({ outcome: 'refitted', areaRatio: 2, cause: merge }, NY)).toBe(
      'The drawn outline no longer fit · after a merge 9 Oct',
    );
    const restore = { kind: 'restore' as const, at: Date.UTC(2026, 9, 9, 16), campaignId: null };
    expect(refitWords({ outcome: 'stale', areaRatio: null, cause: restore }, NY)).toBe(
      'The mouth no longer meets the shore · after a restore 9 Oct',
    );
    expect(refitWords({ outcome: 'refitted', areaRatio: 2, cause: restore }, NY)).toBe(
      'The drawn outline no longer fit · after a restore 9 Oct',
    );
    expect(refitWords({ outcome: 'kept', areaRatio: 1.7, cause: null })).toBe('Not recorded');
  });

  test('ratios and percents as the console writes them', () => {
    expect(refitRatioFigure(1.7)).toBe('1.7');
    expect(refitRatioFigure(1.04)).toBe('1');
    expect(refitRatioFigure(0.643)).toBe('0.64');
    // The floored percent every share figure reads: 57 %, never 56 % for a float's 0.43.
    expect(refitChange(0.43)).toBe('The re-fit would be 57 % smaller');
    expect(refitDay(Date.UTC(2026, 0, 1, 12), 'Pacific/Kiritimati')).toBe('2 Jan');
  });

  test('no word about the ice', () => {
    const banned = /\b(safe|skat|ice|thick|solid|good to go|open water|conditions?)\b/i;
    for (const outcome of ['kept', 'refitted', 'stale'] as const) {
      for (const kind of ['campaign', 'merge', 'restore'] as const) {
        for (const areaRatio of [null, 0.5, 1.5]) {
          expect(
            refitWords({ outcome, areaRatio, cause: { kind, at, campaignId: null } }),
          ).not.toMatch(banned);
        }
      }
    }
  });
});
