/**
 * **A lookup never throws, however dense the water** (Ma214, the review's finding): the geo read
 * spends what the transaction has left past `lib/geoNear`'s `NEAR_RESERVE` (a bay capped further at
 * `NEAR_BAY_BUDGET`), which holds it inside Convex's 4,096 index ranges and 32,000 documents at the
 * density the review measured — where the first cut of the read threw ("Too many index ranges
 * read"). The world is thousands of bodies, so this runs apart from `geoNear.test.ts`'s properties;
 * a track's 24 lookups over dense water are `geoNearDenseTrack.test.ts` (one file until CI's shards,
 * which run the two side by side; `test/denseWater.ts` holds what they share).
 */

import { BAY_CANDIDATES_SHOWN } from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import {
  MAX_DOCUMENTS,
  MAX_RANGES,
  ORIGIN,
  pinDenseWaterClock,
  START_RANGES,
  spent,
  writeBigWorld,
} from '../test/denseWater';
import { boxOfPolygon, ellipse, LAT_M, LNG_M, pondsOver } from '../test/geoWorld';
import type { Doc, Id } from './_generated/dataModel';
import { bayCandidates } from './lib/bayHolders';
import { listedBodiesMeetingBox, NEAR_BAY_BUDGET, NEAR_RESERVE } from './lib/geoNear';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);

pinDenseWaterClock();

describe('a lookup never throws, however dense the water', () => {
  test('the review’s density: 4,200 ponds in 0.36°, a bay 0.1° across, and a box over all of it', async () => {
    const t = harness();
    const half = 0.18;
    const square = {
      minLat: ORIGIN.lat - half,
      maxLat: ORIGIN.lat + half,
      minLng: ORIGIN.lng - half,
      maxLng: ORIGIN.lng + half,
    };
    const bayShape = ellipse(ORIGIN.lng, ORIGIN.lat, 0.05, 0.05 * (LNG_M / LAT_M), 64);
    const [bayId] = await writeBigWorld(t, [
      { name: 'Bay', polygon: bayShape, bbox: boxOfPolygon(bayShape), score: 0.4, active: true },
      ...pondsOver(square, 4_200, 2),
    ]);
    const bay = await t.run(async (ctx) => {
      const b = (await ctx.db.get(bayId as Id<'waterBodies'>)) as Doc<'waterBodies'>;
      const got = await bayCandidates(ctx, b);
      return { n: got.candidates.length, capped: got.capped, ...(await spent(ctx)) };
    });
    // Twelve shown, more there, and the read inside its half of the transaction.
    expect(bay.n).toBe(BAY_CANDIDATES_SHOWN);
    expect(bay.capped).toBe(true);
    expect(bay.ranges).toBeLessThanOrEqual(START_RANGES + 1 + NEAR_BAY_BUDGET.queries);
    // The square whole, on the whole transaction and at a bay's cap: partial, never a throw, and the
    // reserve left standing.
    for (const cap of [undefined, NEAR_BAY_BUDGET]) {
      const whole = await t.run(async (ctx) => {
        const r = await listedBodiesMeetingBox(ctx, square, { limit: 1000, cap });
        return { n: r.byId.size, truncated: r.truncated, bound: r.bound, ...(await spent(ctx)) };
      });
      expect(whole.truncated).toBe(true);
      expect(whole.bound).not.toBeNull();
      expect(whole.n).toBeGreaterThan(0);
      expect(whole.ranges).toBeLessThanOrEqual(
        cap === undefined ? MAX_RANGES - NEAR_RESERVE.queries : START_RANGES + cap.queries,
      );
      expect(whole.documents).toBeLessThanOrEqual(
        cap === undefined ? MAX_DOCUMENTS - NEAR_RESERVE.rows : cap.rows + cap.queries,
      );
    }
  }, 600_000);
});
