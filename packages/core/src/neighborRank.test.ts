import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import {
  NEIGHBOR_TESTED,
  PRUNE_SLACK_METERS,
  rectNearOutline,
  rectOutlineMeters,
} from './geoIndex';
import { type BBox, TOUCH_METERS } from './geometry';
import { type GeoCandidate, rankNeighbors } from './neighborRank';

/** Meters of latitude in a degree, as the prune measures them. */
const LAT_M = (Math.PI / 180) * 6_371_008.8;

/** A rectangle outline from its box. */
function rect(b: BBox): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [b.minLng, b.minLat],
        [b.maxLng, b.minLat],
        [b.maxLng, b.maxLat],
        [b.minLng, b.maxLat],
        [b.minLng, b.minLat],
      ],
    ],
  };
}

/** The body: a lake 0.04° wide at 44° N. Its padded box reaches far enough for every test here. */
const LAKE: BBox = { minLng: -72.02, maxLng: -71.98, minLat: 44, maxLat: 44.01 };
const OUTLINE = rect(LAKE);
const PADDED: BBox = { minLng: -72.03, maxLng: -71.97, minLat: 43.99, maxLat: 44.02 };

/** A small box `gap` meters north of the lake's north shore, at `lng`. */
function north(id: string, lng: number, gap: number): GeoCandidate {
  const minLat = LAKE.maxLat + gap / LAT_M;
  return { id, bbox: { minLng: lng, maxLng: lng + 0.0002, minLat, maxLat: minLat + 0.0002 } };
}

const ids = (cs: readonly GeoCandidate[]) => cs.map((c) => c.id);

describe('rankNeighbors', () => {
  it('never counts the body itself, a repeat, or a box that misses the padded box', () => {
    const near = north('b', -72, 5);
    const r = rankNeighbors(
      [
        { id: 'self', bbox: LAKE },
        near,
        { ...near, bbox: { ...near.bbox, minLat: 50, maxLat: 51 } },
        { id: 'far', bbox: { minLng: -71, maxLng: -70.9, minLat: 44, maxLat: 44.1 } },
      ],
      'self',
      PADDED,
      OUTLINE,
    );
    expect(r).toEqual({ tested: [near], candidates: 1, survivors: 1, capped: false });
  });

  it('prunes a box past 30 m that still meets the padded box, and keeps one inside', () => {
    const r = rankNeighbors(
      [north('in', -72, 29), north('out', -71.99, 60)],
      'self',
      PADDED,
      OUTLINE,
    );
    expect(r.candidates).toBe(2);
    expect(r.survivors).toBe(1);
    expect(ids(r.tested)).toEqual(['in']);
  });

  it('keeps the prune’s slack: a box measured between 30 m and 30 m plus the slack survives', () => {
    // The gap the prune measures for a box `g` meters north, found by bisection so it falls in the
    // band the slack holds open (the touching test can reach it by floating-point error alone).
    let lo = 29;
    let hi = 31;
    for (let k = 0; k < 80; k++) {
      const mid = (lo + hi) / 2;
      if (
        rectOutlineMeters(north('x', -72, mid).bbox, OUTLINE) <=
        TOUCH_METERS + PRUNE_SLACK_METERS / 2
      )
        lo = mid;
      else hi = mid;
    }
    const inBand = north('band', -72, lo);
    const d = rectOutlineMeters(inBand.bbox, OUTLINE);
    expect(d).toBeGreaterThan(TOUCH_METERS);
    expect(d).toBeLessThanOrEqual(TOUCH_METERS + PRUNE_SLACK_METERS);
    expect(rankNeighbors([inBand], 'self', PADDED, OUTLINE).survivors).toBe(1);
    const past = north('past', -72, lo + 2 * PRUNE_SLACK_METERS);
    expect(rankNeighbors([past], 'self', PADDED, OUTLINE).survivors).toBe(0);
  });

  it('tests the nearest first, ties by id, whatever order they were found in', () => {
    const cs = [
      north('d', -72.0, 20),
      north('a', -71.995, 20),
      north('c', -71.99, 0),
      north('b', -71.985, 10),
      north('e', -71.98, 25),
    ];
    for (const order of [cs, [...cs].reverse()]) {
      expect(ids(rankNeighbors(order, 'self', PADDED, OUTLINE, 3).tested)).toEqual(['c', 'b', 'a']);
    }
  });

  it('caps only past T: exactly T survivors is uncapped, one more is capped', () => {
    const at = (n: number) =>
      Array.from({ length: n }, (_, k) =>
        north(`p${String(k).padStart(3, '0')}`, -72 + k * 0.0005, 1),
      );
    const exact = rankNeighbors(at(NEIGHBOR_TESTED), 'self', PADDED, OUTLINE);
    expect(exact.capped).toBe(false);
    expect(exact.tested).toHaveLength(NEIGHBOR_TESTED);
    const over = rankNeighbors(at(NEIGHBOR_TESTED + 1), 'self', PADDED, OUTLINE);
    expect(over.capped).toBe(true);
    expect(over.survivors).toBe(NEIGHBOR_TESTED + 1);
    expect(over.tested).toHaveLength(NEIGHBOR_TESTED);
    // The one left untested is the last by id (every gap is the same).
    expect(ids(over.tested)).not.toContain(`p${String(NEIGHBOR_TESTED).padStart(3, '0')}`);
  });

  const arbCandidate = fc.record({
    id: fc.string({ minLength: 1, maxLength: 4 }),
    lng: fc.double({ min: -72.035, max: -71.97, noNaN: true }),
    lat: fc.double({ min: 43.985, max: 44.025, noNaN: true }),
    w: fc.double({ min: 0, max: 0.004, noNaN: true }),
    h: fc.double({ min: 0, max: 0.004, noNaN: true }),
    score: fc.double({ noNaN: true }),
  });
  const toCandidate = (c: { id: string; lng: number; lat: number; w: number; h: number }) => ({
    id: c.id,
    bbox: { minLng: c.lng, maxLng: c.lng + c.w, minLat: c.lat, maxLat: c.lat + c.h },
  });

  it('keeps exactly what rectNearOutline keeps, in (distance, id) order, the first T tested', () => {
    fc.assert(
      fc.property(
        fc.array(arbCandidate, { maxLength: 60 }),
        fc.integer({ min: 0, max: 12 }),
        (raw, t) => {
          const cs = raw.map(toCandidate);
          const r = rankNeighbors(cs, 'self', PADDED, OUTLINE, t);
          const firsts = new Map<string, GeoCandidate>();
          for (const c of cs) if (c.id !== 'self' && !firsts.has(c.id)) firsts.set(c.id, c);
          const meet = [...firsts.values()].filter(
            (c) =>
              c.bbox.minLng <= PADDED.maxLng &&
              c.bbox.maxLng >= PADDED.minLng &&
              c.bbox.minLat <= PADDED.maxLat &&
              c.bbox.maxLat >= PADDED.minLat,
          );
          const kept = meet.filter((c) => rectNearOutline(c.bbox, OUTLINE));
          expect(r.candidates).toBe(meet.length);
          expect(r.survivors).toBe(kept.length);
          expect(r.capped).toBe(kept.length > t);
          const key = (c: GeoCandidate) => [rectOutlineMeters(c.bbox, OUTLINE), c.id] as const;
          const want = [...kept].sort((a, b) => {
            const [da, ia] = key(a);
            const [db, ib] = key(b);
            return da - db || (ia < ib ? -1 : ia > ib ? 1 : 0);
          });
          expect(ids(r.tested)).toEqual(ids(want.slice(0, t)));
        },
      ),
      { numRuns: 500 },
    );
  });

  it('reads nothing but the id and the box: a score riding along never moves the answer', () => {
    fc.assert(
      fc.property(fc.array(arbCandidate, { maxLength: 40 }), (raw) => {
        const plain = raw.map(toCandidate);
        const scored = raw.map((c) => ({ ...toCandidate(c), prominence: c.score }));
        const reScored = raw.map((c) => ({ ...toCandidate(c), prominence: -c.score }));
        const a = rankNeighbors(plain, 'self', PADDED, OUTLINE, 5);
        const b = rankNeighbors(scored, 'self', PADDED, OUTLINE, 5);
        const c = rankNeighbors(reScored, 'self', PADDED, OUTLINE, 5);
        expect(ids(b.tested)).toEqual(ids(a.tested));
        expect(ids(c.tested)).toEqual(ids(a.tested));
      }),
      { numRuns: 200 },
    );
  });
});
