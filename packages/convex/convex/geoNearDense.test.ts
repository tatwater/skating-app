/**
 * **A lookup never throws, however dense the water** (Ma214, the review's finding): the geo read
 * spends what the transaction has left past `lib/geoNear`'s `NEAR_RESERVE` (a bay capped further at
 * `NEAR_BAY_BUDGET`), which holds it inside Convex's 4,096 index ranges and 32,000 documents at the
 * density the review measured — where the first cut of the read threw ("Too many index ranges
 * read") — and through the 24 lookups one track shares a transaction among, each of which places
 * its point on the brute force's body or on none. The worlds are thousands of bodies, so these run
 * apart from `geoNear.test.ts`'s properties.
 */

import { BAY_CANDIDATES_SHOWN, nearestBodyForPoint, pointInPolygon } from '@skating/core';
import { convexTest } from 'convex-test';
import type { MultiPolygon, Polygon } from 'geojson';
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
import { resolveTrackSamples } from './gpsActivities';
import { bayCandidates } from './lib/bayHolders';
import { listedBodiesMeetingBox, NEAR_BAY_BUDGET, NEAR_RESERVE } from './lib/geoNear';
import { isListed } from './lib/listing';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);
const ORIGIN = { lat: 44.5, lng: -73.2 };
/** Ranges the harness charges a function before its handler runs (`vitest.config.ts`). */
const START_RANGES = 96;
/** Convex's per-transaction limits, which the harness enforces. */
const MAX_RANGES = 4_096;
const MAX_DOCUMENTS = 32_000;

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

  test('a track’s 24 lookups over dense water share one transaction, each point right or none', async () => {
    const t = harness();
    // 24 samples 0.02° apart over a strip of 2,000 ponds, about 80 in each 0.02° stretch. Each sample
    // is looked up over its own 120 m, so a fresh transaction reads them all whole; squeezed, the 24
    // share what is left, and each gets its part.
    const strip = {
      minLat: ORIGIN.lat - 0.01,
      maxLat: ORIGIN.lat + 0.01,
      minLng: ORIGIN.lng - 0.01,
      maxLng: ORIGIN.lng + 0.47,
    };
    const ponds = pondsOver(strip, 2_000, 3);
    await writeBigWorld(t, ponds);
    // Half the samples on a pond's middle, half wherever the vertex falls.
    const samples = Array.from({ length: 24 }, (_, k) => {
      const at = { lat: ORIGIN.lat, lng: ORIGIN.lng + 0.005 + k * 0.02 };
      if (k % 2 === 1) return at;
      const pond = ponds.reduce((best, p) =>
        Math.abs((p.bbox.minLng + p.bbox.maxLng) / 2 - at.lng) <
        Math.abs((best.bbox.minLng + best.bbox.maxLng) / 2 - at.lng)
          ? p
          : best,
      );
      return {
        lat: (pond.bbox.minLat + pond.bbox.maxLat) / 2,
        lng: (pond.bbox.minLng + pond.bbox.maxLng) / 2,
      };
    });
    // Each sample's brute-force answer, over every listed body.
    const want = await t.run(async (ctx) => {
      const shaped = (await ctx.db.query('waterBodies').collect()).filter(isListed).map((b) => ({
        ref: b._id as string,
        polygon: b.polygon as unknown as Polygon | MultiPolygon,
        surfaceAreaSqM: b.surfaceAreaSqM ?? 0,
      }));
      return samples.map((p) => {
        const holding = shaped.filter((c) => pointInPolygon(p, c.polygon)).map((c) => c.ref);
        if (holding.length > 0) return holding.sort();
        const near = nearestBodyForPoint(p, shaped, 120);
        return near === null ? [] : [near];
      });
    });
    // The track's lookups, after `spend` ranges of the transaction went elsewhere.
    const track = async (spend: number) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const got = await t.run(async (ctx) => {
        for (let k = (await spent(ctx)).ranges; k < spend; k++) {
          await ctx.db
            .query('reports')
            .withIndex('by_creation_time', (q) => q.eq('_creationTime', k))
            .first();
        }
        return { placed: await resolveTrackSamples(ctx, samples), ...(await spent(ctx)) };
      });
      const partial = warn.mock.calls.filter(([m]) => String(m).includes('stopped early')).length;
      warn.mockRestore();
      expect(got.ranges).toBeLessThanOrEqual(MAX_RANGES - NEAR_RESERVE.queries);
      expect(got.documents).toBeLessThanOrEqual(MAX_DOCUMENTS - NEAR_RESERVE.rows);
      let placed = 0;
      for (const [k, answer] of got.placed.entries()) {
        if (answer === null) continue;
        placed++;
        expect([...answer].sort()).toEqual(want[k]);
      }
      return { placed, partial };
    };
    // A transaction of its own: every lookup over its 120 m reads it all, and every sample is placed.
    expect(await track(0)).toEqual({ placed: 24, partial: 0 });
    // Most of the transaction gone: lookups cut short, each sample right or none, some still right.
    const squeezed = await track(3_500);
    expect(squeezed.partial).toBeGreaterThan(0);
    expect(squeezed.placed).toBeGreaterThan(0);
    expect(squeezed.placed).toBeLessThan(24);
  }, 600_000);
});
