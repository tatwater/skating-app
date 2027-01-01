/**
 * **A track's lookups never throw, however dense the water** (Ma214, the review's finding): the 24
 * lookups one track shares a transaction among each spend what the transaction has left past
 * `lib/geoNear`'s `NEAR_RESERVE`, inside Convex's 4,096 index ranges and 32,000 documents, and each
 * places its point on the brute force's body or on none. The world is thousands of bodies, so this
 * runs apart from `geoNear.test.ts`'s properties; the review's density over a box and a bay is
 * `geoNearDenseBox.test.ts` (one file until CI's shards, which run the two side by side;
 * `test/denseWater.ts` holds what they share).
 */

import { nearestBodyForPoint, pointInPolygon } from '@skating/core';
import { convexTest } from 'convex-test';
import type { MultiPolygon, Polygon } from 'geojson';
import { describe, expect, test, vi } from 'vitest';
import {
  MAX_DOCUMENTS,
  MAX_RANGES,
  ORIGIN,
  pinDenseWaterClock,
  spent,
  writeBigWorld,
} from '../test/denseWater';
import { pondsOver } from '../test/geoWorld';
import { NEAR_RESERVE } from './lib/geoNear';
import { isListed } from './lib/listing';
import { resolveTrackSamples } from './lib/trackBodies';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);

pinDenseWaterClock();

describe('a lookup never throws, however dense the water', () => {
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
