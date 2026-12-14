/**
 * **A lookup never throws, however dense the water** (Ma214, the review's finding): the geo read's
 * own budget (`lib/geoNear` `NEAR_COORD_BUDGET`, `NEAR_BAY_BUDGET`) holds it inside Convex's 4,096
 * index ranges and 32,000 documents at the density the review measured — where the first cut of the
 * read threw ("Too many index ranges read") — and through the 24 lookups one track runs. The worlds
 * are thousands of bodies, so these run apart from `geoNear.test.ts`'s properties.
 */

import { BAY_CANDIDATES_SHOWN } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  boxOfPolygon,
  ellipse,
  LAT_M,
  LNG_M,
  pondsOver,
  type WorldBody,
  writeWorld,
} from '../test/geoWorld';
import type { Doc, Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { resolveTrackToBodies } from './gpsActivities';
import { bayCandidates } from './lib/bayHolders';
import { listedBodiesMeetingBox, NEAR_BAY_BUDGET, NEAR_COORD_BUDGET } from './lib/geoNear';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);
const ORIGIN = { lat: 44.5, lng: -73.2 };
/** Ranges the harness charges a function before its handler runs (`vitest.config.ts`). */
const START_RANGES = 96;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  // The worlds are written by the writers alone; the suite's after-test shape audit reads every
  // body in one transaction, which thousands of bodies pass the limit of.
  (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = true;
});
afterEach(() => {
  vi.useRealTimers();
});

/** What a transaction has spent of Convex's limits so far: ranges and documents. */
async function spent(ctx: QueryCtx) {
  const m = await ctx.meta.getTransactionMetrics();
  return { ranges: m.databaseQueries.used, documents: m.documentsRead.used };
}

/**
 * Write a big world, then cancel the geo walks its listings scheduled: the lookups read the index
 * the writers wrote, and the walks would mark thousands of bodies for minutes with nothing to prove.
 */
async function writeBigWorld(t: T, bodies: readonly WorldBody[]): Promise<Id<'waterBodies'>[]> {
  const ids = await writeWorld((fn) => t.run(fn), bodies, NOW, 100);
  await t.run(async (ctx) => {
    for (const job of await ctx.db.system.query('_scheduled_functions').collect()) {
      if (job.state.kind === 'pending') await ctx.scheduler.cancel(job._id);
    }
  });
  return ids;
}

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
    // The square whole, at a coord lookup's budget and at a bay's: partial, never a throw.
    for (const budget of [NEAR_COORD_BUDGET, NEAR_BAY_BUDGET]) {
      const whole = await t.run(async (ctx) => {
        const r = await listedBodiesMeetingBox(ctx, square, { limit: 1000, budget });
        return { n: r.byId.size, truncated: r.truncated, ...(await spent(ctx)) };
      });
      expect(whole.truncated).toBe(true);
      expect(whole.n).toBeGreaterThan(0);
      expect(whole.ranges).toBeLessThanOrEqual(START_RANGES + budget.queries);
      expect(whole.documents).toBeLessThanOrEqual(budget.rows + budget.queries);
    }
  }, 600_000);

  test('a track’s 24 lookups over dense water fit one transaction', async () => {
    const t = harness();
    // A path 0.46° east, a vertex every 0.02° (24, so every one is a sample, each on its own 0.01°
    // grid cell), over a strip of 2,000 ponds: about 80 in each sample's ±0.01° box, more than one
    // lookup's budget keeps. Unbounded, the 24 lookups would read about 24 × (18 + 2 × 80) ranges.
    const strip = {
      minLat: ORIGIN.lat - 0.01,
      maxLat: ORIGIN.lat + 0.01,
      minLng: ORIGIN.lng - 0.01,
      maxLng: ORIGIN.lng + 0.47,
    };
    await writeBigWorld(t, pondsOver(strip, 2_000, 3));
    const path = {
      type: 'LineString' as const,
      coordinates: Array.from({ length: 24 }, (_, k) => [
        ORIGIN.lng + 0.005 + k * 0.02,
        ORIGIN.lat,
      ]),
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const got = await t.run(async (ctx) => {
      await resolveTrackToBodies(ctx, path);
      return spent(ctx);
    });
    const stopped = warn.mock.calls.filter(([m]) => String(m).includes('stopped early')).length;
    warn.mockRestore();
    expect(stopped).toBeGreaterThan(0);
    expect(got.ranges).toBeLessThanOrEqual(START_RANGES + 24 * NEAR_COORD_BUDGET.queries);
    expect(got.documents).toBeLessThanOrEqual(
      24 * (NEAR_COORD_BUDGET.rows + NEAR_COORD_BUDGET.queries),
    );
  }, 600_000);
});
