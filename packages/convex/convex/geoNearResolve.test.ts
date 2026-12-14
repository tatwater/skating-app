/**
 * **A coordinate resolves to the body the brute force gives, or to none — never a different body**
 * (Ma214, the second review). A lookup that runs out of budget reads only part of the water around a
 * coord; every resolver (`resolveBodyForCoord`, an admit's `bodyUnder`, an ask's `nearestKnownOf`,
 * a track's samples) takes only what the read vouches for (`lib/geoNear`'s `vouches`) and otherwise
 * takes its "no body" path. And a loader whose batch ran out of transaction throws, so the operator
 * lowers the batch, where a lookup no fresh transaction completes is a reject that says so.
 */

import { distanceToPolygonMeters, nearestBodyForPoint, pointInPolygon } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { MultiPolygon, Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  bodyFields,
  boxOfPolygon,
  ellipse,
  LAT_M,
  LNG_M,
  rng,
  type WorldBody,
} from '../test/geoWorld';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { bodyUnder, NEAREST_KNOWN_MARGIN_M, nearestKnownOf } from './corpusRequests';
import { resolveTrackSamples } from './gpsActivities';
import type { ShapeSource } from './lib/bodyShapes';
import { syncWaterBodyCells } from './lib/cellIndex';
import { vouchedNearest } from './lib/geoNear';
import { isListed } from './lib/listing';
import schema from './schema';
import {
  AUTOSELECT_BUFFER_M,
  listedBodiesNearCoord,
  resolveCoordToBody,
  scoreAgainstNearby,
} from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);
const ORIGIN = { lat: 44.5, lng: -73.2 };
/** `ADMIT_KNOWN_WATER_MARGIN_M` (core), and the track's buffer (`gpsActivities`). */
const ADMIT_M = 50;
const TRACK_M = 120;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** A round body `d` meters across at `(lng, lat)`, with its area (the pick's tie-break). */
type RoundBody = WorldBody & { areaSqM: number };
function round(lng: number, lat: number, d: number, name: string, score = 0.2): RoundBody {
  const polygon = ellipse(lng, lat, d / 2 / LNG_M, d / 2 / LAT_M, 16);
  const areaSqM = Math.PI * (d / 2) ** 2;
  return { name, polygon, bbox: boxOfPolygon(polygon), score, active: score > 0.5, areaSqM };
}

/** Write `bodies` as the import leaves them (`test/geoWorld`'s writer), each with its surface area. */
async function write(t: T, bodies: readonly RoundBody[]): Promise<Id<'waterBodies'>[]> {
  const ids: Id<'waterBodies'>[] = [];
  for (let i = 0; i < bodies.length; i += 40) {
    ids.push(
      ...(await t.run(async (ctx) => {
        const out: Id<'waterBodies'>[] = [];
        for (const b of bodies.slice(i, i + 40)) {
          const fields = { ...bodyFields(b, NOW), surfaceAreaSqM: b.areaSqM };
          const id = await ctx.db.insert('waterBodies', fields);
          await syncWaterBodyCells(ctx, id, {
            bbox: fields.bbox,
            minVisibleZoom: fields.minVisibleZoom,
            listed: true,
            shape: (await ctx.db.get(id)) as ShapeSource,
          });
          out.push(id);
        }
        return out;
      })),
    );
  }
  return ids;
}

/**
 * Spend the transaction's index ranges until `used` reaches `to` (each a distinct, empty range of the
 * reports' index), so the lookup after it has only what is left.
 */
async function spendTo(ctx: QueryCtx, to: number): Promise<void> {
  const from = (await ctx.meta.getTransactionMetrics()).databaseQueries.used;
  for (let k = from; k < to; k++) {
    await ctx.db
      .query('reports')
      .withIndex('by_creation_time', (q) => q.eq('_creationTime', k))
      .first();
  }
}

/** Every listed body, in the read's order (the map's `minVisibleZoom`, then id). */
async function everyListed(ctx: QueryCtx): Promise<Doc<'waterBodies'>[]> {
  return (await ctx.db.query('waterBodies').collect())
    .filter(isListed)
    .sort((a, b) =>
      (a.minVisibleZoom ?? 0) !== (b.minVisibleZoom ?? 0)
        ? (a.minVisibleZoom ?? 0) - (b.minVisibleZoom ?? 0)
        : a._id < b._id
          ? -1
          : 1,
    );
}

const shapedOf = (bodies: readonly Doc<'waterBodies'>[]) =>
  bodies.map((b) => ({
    ref: b._id as string,
    polygon: b.polygon as unknown as Polygon | MultiPolygon,
    surfaceAreaSqM: b.surfaceAreaSqM ?? 0,
  }));

/** The brute force of each resolver: the same rule over every listed body. */
function brute(bodies: readonly Doc<'waterBodies'>[], p: { lat: number; lng: number }) {
  const shaped = shapedOf(bodies);
  let known: { id: string; meters: number } | null = null;
  for (const c of shaped) {
    const meters = distanceToPolygonMeters(p, c.polygon);
    if (meters <= NEAREST_KNOWN_MARGIN_M && (known === null || meters < known.meters)) {
      known = { id: c.ref, meters: Math.round(meters) };
    }
  }
  const holding = shaped.filter((c) => pointInPolygon(p, c.polygon)).map((c) => c.ref);
  const sampleNear = nearestBodyForPoint(p, shaped, TRACK_M);
  return {
    coord: nearestBodyForPoint(p, shaped, AUTOSELECT_BUFFER_M),
    admit: nearestBodyForPoint(p, shaped, ADMIT_M),
    known,
    sample: holding.length > 0 ? holding.sort() : sampleNear === null ? [] : [sampleNear],
  };
}

/** Each resolver's answer at `p`, in its own transaction spent to `spend` first. */
async function resolved(t: T, p: { lat: number; lng: number }, spend: number) {
  const run = <R>(fn: (ctx: QueryCtx) => Promise<R>) =>
    t.run(async (ctx) => {
      await spendTo(ctx, spend);
      return fn(ctx);
    });
  return {
    coord: await run(
      async (ctx) => (await resolveCoordToBody(ctx, p, AUTOSELECT_BUFFER_M))?._id ?? null,
    ),
    admit: await run(async (ctx) => (await bodyUnder(ctx, p))?._id ?? null),
    known: await run(async (ctx) => {
      const k = await nearestKnownOf(ctx, p);
      return k === null ? null : { id: k.waterBodyId as string, meters: k.meters };
    }),
    sample: await run(async (ctx) => {
      const [one] = await resolveTrackSamples(ctx, [p]);
      return one === null || one === undefined ? null : [...one].sort();
    }),
  };
}

describe('a coordinate resolves right or to none', () => {
  test('the review’s case: the pond a coord is in, beside seventy ponds and a lake — never the lake', async () => {
    const t = harness();
    const at = { lat: ORIGIN.lat, lng: ORIGIN.lng };
    const ponds: RoundBody[] = Array.from({ length: 70 }, (_, k) =>
      round(
        at.lng - (120 + (k % 10) * 75) / LNG_M,
        at.lat + (Math.floor(k / 10) - 3) * (75 / LAT_M),
        60,
        `West ${k}`,
      ),
    );
    const [pond, lake] = await write(t, [
      round(at.lng, at.lat, 80, 'Under', 0.05),
      round(at.lng + 450 / LNG_M, at.lat, 600, 'Lake', 0.9),
      ...ponds,
    ]);
    // Its own transaction: the whole of it, so the read is complete and the pond is the answer.
    const got = await t.query(api.waterBodies.resolveBodyForCoord, { coord: at });
    expect(got?.waterBodyId).toBe(pond);
    // Every budget from nothing to plenty: the pond or none, never the lake.
    const seen = new Set<string | null>();
    for (const spend of [0, 3_000, 3_600, 3_700, 3_760, 3_800, 3_820, 3_830, 3_840]) {
      const r = await resolved(t, at, spend);
      for (const answer of [r.coord, r.admit, r.known?.id ?? null]) {
        expect(answer === null || answer === pond).toBe(true);
        seen.add(answer);
      }
      expect(r.sample === null || (r.sample.length === 1 && r.sample[0] === pond)).toBe(true);
    }
    expect(seen.has(pond as string)).toBe(true);
    expect(seen.has(lake as string)).toBe(false);
    // Forty ranges: the coord's own cells read whole, the rest of the box not. The pond holds the
    // coord and no body the read missed can, so the partial read still names it.
    const squeezed = await t.run(async (ctx) => {
      await spendTo(ctx, 4_096 - 256 - 40);
      const near = await listedBodiesNearCoord(ctx, at, AUTOSELECT_BUFFER_M);
      const { body, sure } = vouchedNearest(near, AUTOSELECT_BUFFER_M);
      return { truncated: near.truncated, pointComplete: near.pointComplete, sure, id: body?._id };
    });
    expect(squeezed).toEqual({ truncated: true, pointComplete: true, sure: true, id: pond });
  }, 120_000);

  test('a pond inside a lake: the pond or none, never the lake around it', async () => {
    const t = harness();
    const at = { lat: ORIGIN.lat, lng: ORIGIN.lng };
    const draw = rng(11);
    // The lake is filed at a coarse rung, read first; the pond and the field at z16, read last.
    const field = Array.from({ length: 80 }, (_, k) =>
      round(
        at.lng + ((draw() * 2 - 1) * 280) / LNG_M,
        at.lat + ((draw() * 2 - 1) * 280) / LAT_M,
        20,
        `P${k}`,
      ),
    ).filter((b) => !pointInPolygon(at, b.polygon));
    // The pond written last, so its geo row comes after the field's in its cell: a read that runs
    // out partway through the cell reaches the lake and the field, not the pond.
    const ids = await write(t, [
      round(at.lng, at.lat, 1_200, 'Lake', 0.9),
      ...field,
      round(at.lng, at.lat, 30, 'Under', 0.05),
    ]);
    const [lake, pond] = [ids[0], ids.at(-1)];
    const answers = new Set<string | null>();
    for (const spend of [0, 3_600, 3_700, 3_760, 3_790, 3_800, 3_810, 3_820]) {
      const r = await resolved(t, at, spend);
      for (const answer of [r.coord, r.admit]) {
        expect(answer === null || answer === pond).toBe(true);
        answers.add(answer);
      }
      // An ask's nearest known body is the nearest, ties to the more prominent: the lake, 0 m.
      if (r.known !== null) expect(r.known).toEqual({ id: lake, meters: 0 });
      // A track counts every body that holds the point (D44): both, or none.
      if (r.sample !== null) expect(r.sample).toEqual([pond, lake].sort());
    }
    expect(answers.has(pond as string)).toBe(true);
  }, 120_000);

  test('a partial read never calls new water clean', async () => {
    const t = harness();
    const draw = rng(9);
    const field = Array.from({ length: 60 }, (_, k) =>
      round(
        ORIGIN.lng + ((draw() * 2 - 1) * 600) / LNG_M,
        ORIGIN.lat + ((draw() * 2 - 1) * 600) / LAT_M,
        30,
        `P${k}`,
      ),
    );
    await write(t, field);
    // New water 900 m north of the field: no body near enough to be its duplicate.
    const fresh = round(ORIGIN.lng, ORIGIN.lat + 900 / LAT_M, 40, 'New');
    const candidate = {
      name: 'New',
      geometry: fresh.polygon,
      bbox: fresh.bbox,
      centroid: {
        lat: (fresh.bbox.minLat + fresh.bbox.maxLat) / 2,
        lng: (fresh.bbox.minLng + fresh.bbox.maxLng) / 2,
      },
    };
    const status = (spend: number) =>
      t.run(async (ctx) => {
        await spendTo(ctx, spend);
        return (await scoreAgainstNearby(ctx, candidate)).status;
      });
    expect(await status(0)).toBe('clean');
    expect(await status(4_096 - 256 - 30)).toBe('suspected_duplicate');
  }, 120_000);

  test('every resolver, over dense fields at every budget, gives the brute force’s body or none', async () => {
    let sure = 0;
    let unsure = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 2 ** 31 - 1 }),
        fc.integer({ min: 30, max: 70 }),
        fc.array(fc.oneof(fc.constant(0), fc.integer({ min: 3_500, max: 3_845 })), {
          minLength: 2,
          maxLength: 3,
        }),
        async (seed, n, spends) => {
          const t = harness();
          const draw = rng(seed);
          const half = 0.003;
          const field: RoundBody[] = Array.from({ length: n }, (_, k) =>
            round(
              ORIGIN.lng + (draw() * 2 - 1) * half,
              ORIGIN.lat + (draw() * 2 - 1) * half,
              20 + draw() * 80,
              `P${k}`,
              draw(),
            ),
          );
          for (let k = 0; k < 2; k++) {
            field.push(
              round(
                ORIGIN.lng + (draw() * 2 - 1) * half * 2,
                ORIGIN.lat + (draw() * 2 - 1) * half * 2,
                300 + draw() * 500,
                `L${k}`,
                0.5 + draw() / 2,
              ),
            );
          }
          await write(t, field);
          // Points on a pond's middle and points anywhere.
          const points = [0, 1, 2, 3].map((k) => {
            const b = field[Math.floor(draw() * field.length)] as WorldBody;
            return k % 2 === 0
              ? {
                  lat: (b.bbox.minLat + b.bbox.maxLat) / 2,
                  lng: (b.bbox.minLng + b.bbox.maxLng) / 2,
                }
              : {
                  lat: ORIGIN.lat + (draw() * 2 - 1) * half,
                  lng: ORIGIN.lng + (draw() * 2 - 1) * half,
                };
          });
          for (const p of points) {
            const want = await t.run(async (ctx) => brute(await everyListed(ctx), p));
            for (const spend of spends) {
              const r = await resolved(t, p, spend);
              if (spend === 0) {
                // Nothing binds in a fresh transaction: the brute force's answer exactly.
                expect(r).toEqual(want);
                continue;
              }
              for (const k of ['coord', 'admit'] as const) {
                if (r[k] === null) unsure += want[k] === null ? 0 : 1;
                else {
                  sure++;
                  expect(r[k]).toBe(want[k]);
                }
              }
              if (r.known !== null) expect(r.known).toEqual(want.known);
              if (r.sample !== null) expect(r.sample).toEqual(want.sample);
            }
          }
        },
      ),
      { numRuns: 12, seed: 2140, endOnFailure: true },
    );
    // The budgets did bind (some answers withheld), and some partial reads still vouched.
    expect(unsure).toBeGreaterThan(0);
    expect(sure).toBeGreaterThan(0);
  }, 600_000);
});

describe('a loader’s lookup that comes back partial', () => {
  /** Lakes for the depth loader at one spot. */
  const lakesAt = (p: { lat: number; lng: number }, n: number) =>
    Array.from({ length: n }, (_, k) => ({ key: `lake-${k}`, point: p }));

  test('throws when its batch ran out of transaction, so the operator lowers the batch', async () => {
    const t = harness();
    // 150 ponds within 300 m: twenty lookups sharing one transaction can't each read them all.
    const draw = rng(5);
    const field = Array.from({ length: 150 }, (_, k) =>
      round(
        ORIGIN.lng + ((draw() * 2 - 1) * 300) / LNG_M,
        ORIGIN.lat + ((draw() * 2 - 1) * 300) / LAT_M,
        25,
        `P${k}`,
      ),
    );
    await write(t, field);
    await expect(
      t.mutation(internal.waterBodies.matchAndImportDepths, { lakes: lakesAt(ORIGIN, 20) }),
    ).rejects.toThrow(/read too much data for one transaction/);
    await expect(
      t.query(internal.waterBodies.matchBathymetryLakes, { lakes: lakesAt(ORIGIN, 20) }),
    ).rejects.toThrow(/read too much data/);
    // One lake alone reads it all: no partial reject.
    const one = await t.mutation(internal.waterBodies.matchAndImportDepths, {
      lakes: lakesAt(ORIGIN, 1),
    });
    expect(one.rejects.some((r: { reason: string }) => r.reason.startsWith('lookup partial'))).toBe(
      false,
    );
  }, 120_000);

  test('names a lookup no fresh transaction completes, and never calls it no water', async () => {
    const t = harness();
    // More ponds in one z16 column, all within the lake point's box, than one column read takes.
    const x0 = Math.floor(((ORIGIN.lng + 180) / 360) * 2 ** 16) / 2 ** 16;
    const lng = x0 * 360 - 180 + 0.002;
    const field = Array.from({ length: 262 }, (_, k) =>
      round(lng, ORIGIN.lat + (k - 131) * 0.00003, 2, `P${k}`),
    );
    await write(t, field);
    const at = { lat: ORIGIN.lat + 0.00001, lng: lng + 0.0001 };
    for (const n of [1, 2]) {
      const got = await t.mutation(internal.waterBodies.matchAndImportDepths, {
        lakes: lakesAt(at, n),
      });
      expect(got.rejects).toHaveLength(n);
      for (const r of got.rejects as { reason: string }[]) {
        expect(r.reason).toMatch(/^lookup partial/);
      }
    }
  }, 120_000);

  test('the access loader notes a partial lookup, never "not near water"', async () => {
    const t = harness();
    // More tiny ponds in one z16 cell than one column read takes, all within a launch's 30 m.
    const x0 = Math.floor(((ORIGIN.lng + 180) / 360) * 2 ** 16) / 2 ** 16;
    const lng = x0 * 360 - 180 + 0.002;
    await write(
      t,
      Array.from({ length: 262 }, (_, k) =>
        round(lng, ORIGIN.lat + (k - 131) * 0.0000007, 2, `P${k}`),
      ),
    );
    const point = { lat: ORIGIN.lat, lng: lng + 0.0001 };
    const lots = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ externalId: 'way/lot-1', point, amenities: [] }],
    });
    expect(lots.notes).toEqual([
      { key: 'way/lot-1', reason: expect.stringMatching(/^lookup partial/) },
    ]);
    expect(lots).toMatchObject({ created: 0, notNearWater: 0, lookupPartial: 1, linksPartial: 0 });
    // A lot a launch claims is stored on the pairing alone: it lands, with no guessed links.
    const paired = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ externalId: 'way/lot-2', point, amenities: [], paired: true }],
    });
    expect(paired).toMatchObject({
      created: 1,
      withoutBody: 0,
      linksCreated: 0,
      lookupPartial: 0,
      linksPartial: 1,
    });
    expect(paired.notes).toEqual([
      { key: 'way/lot-2', reason: expect.stringMatching(/^lookup partial/) },
    ]);
    const rows = await t.run(async (ctx) => ({
      lots: (await ctx.db.query('parkingAreas').collect()).map((r) => r.externalId),
      links: (await ctx.db.query('parkingAreaBodies').collect()).length,
    }));
    expect(rows).toEqual({ lots: ['way/lot-2'], links: 0 });
    const putIns = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [{ externalId: 'node/launch-1', name: 'Town Beach', point }],
    });
    expect(putIns.notes).toEqual([
      { key: 'node/launch-1', reason: expect.stringMatching(/^lookup partial/) },
    ]);
    expect(putIns).toMatchObject({ created: 0, noBodyNearby: 0, lookupPartial: 1 });
  }, 120_000);
});
