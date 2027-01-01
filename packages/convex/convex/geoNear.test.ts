/**
 * **Coord lookups and bay holders on the geo index give the old read's answers** (Ma214). The old
 * read walked the map's cells (`test/oldNearRead.ts`, production's until Ma214) and read every body
 * filed in a cell the box touched; the new one (`lib/geoNear.ts`) reads the geo index, tests each
 * row's box, and reads whole only the bodies that meet. Which lake a report, a track, a hazard or a
 * put-in lands on is decided from this answer, so the properties hold it to the old one exactly — the
 * same bodies in the same order — wherever the old read did not stop short, and to a brute force over
 * every body (no index at all) always.
 */

import {
  BAY_CANDIDATES_SHOWN,
  type BBox,
  bboxIntersects,
  geoColumns,
  standingOf,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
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
import { bodiesCoveringBox, oldListedBodiesNearCoord } from '../test/oldNearRead';
import type { Doc, Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { BAY_CANDIDATE_READ, bayCandidateBox, bayCandidates } from './lib/bayHolders';
import type { ShapeSource } from './lib/bodyShapes';
import { syncWaterBodyCells } from './lib/cellIndex';
import {
  listedBodiesMeetingBox,
  listedBodiesNearCoord,
  METERS_PER_DEG_LAT,
  NEAR_COLUMN_ROWS,
  NEAR_RESERVE,
} from './lib/geoNear';
import { isListed } from './lib/listing';
import schema from './schema';
import { scanBodyCells } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** Where the worlds sit: a patch of Vermont, crossing cell lines at most rungs. */
const ORIGIN = { lat: 44.5, lng: -73.2 };
/** The patch's half-width, in degrees. */
const SPREAD = 0.06;

/** One body to write: where, how big (meters), its score, and whether it stays listed. */
type Spec = { dx: number; dy: number; wM: number; hM: number; score: number; listed: boolean };

const specArb: fc.Arbitrary<Spec> = fc.record({
  dx: fc.double({ min: -SPREAD, max: SPREAD, noNaN: true }),
  dy: fc.double({ min: -SPREAD, max: SPREAD, noNaN: true }),
  // Ponds of 20 m to lakes of 12 km, log-uniform: every geo rung from z16 to z9 or so.
  wM: fc.double({ min: Math.log(20), max: Math.log(12_000), noNaN: true }).map(Math.exp),
  hM: fc.double({ min: Math.log(20), max: Math.log(12_000), noNaN: true }).map(Math.exp),
  score: fc.double({ min: 0, max: 1, noNaN: true }),
  listed: fc.integer({ min: 0, max: 99 }).map((n) => n < 85),
});

function worldBody(s: Spec, k: number): WorldBody {
  const polygon = ellipse(
    ORIGIN.lng + s.dx,
    ORIGIN.lat + s.dy,
    s.wM / 2 / LNG_M,
    s.hM / 2 / LAT_M,
    16,
  );
  return {
    name: `Body ${k}`,
    polygon,
    bbox: boxOfPolygon(polygon),
    score: s.score,
    active: k % 3 === 0,
  };
}

/**
 * Write the world through the writers (the cells, shape, map and geo rows), then unlist the bodies a
 * spec says to — a merge's own write: the body marked merged and its rows dropped by the cell writer.
 */
async function seed(t: T, specs: readonly Spec[]): Promise<Id<'waterBodies'>[]> {
  const ids = await writeWorld((fn) => t.run(fn), specs.map(worldBody), NOW);
  await t.run(async (ctx) => {
    for (const [k, s] of specs.entries()) {
      if (s.listed) continue;
      const id = ids[k] as Id<'waterBodies'>;
      await ctx.db.patch(id, { dedupStatus: 'merged' });
      const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
      await syncWaterBodyCells(ctx, id, {
        bbox: body.bbox,
        minVisibleZoom: body.minVisibleZoom ?? 14,
        listed: false,
        shape: body as ShapeSource,
      });
    }
  });
  return ids;
}

/** The box `listedBodiesNearCoord` reads around a coord (its own arithmetic, said again). */
function nearBox(coord: { lat: number; lng: number }, marginMeters?: number): BBox {
  const lat = marginMeters === undefined ? 0.01 : marginMeters / METERS_PER_DEG_LAT;
  const lng =
    marginMeters === undefined
      ? 0.01
      : marginMeters / (METERS_PER_DEG_LAT * Math.max(0.1, Math.cos((coord.lat * Math.PI) / 180)));
  return {
    minLat: coord.lat - lat,
    maxLat: coord.lat + lat,
    minLng: coord.lng - lng,
    maxLng: coord.lng + lng,
  };
}

/** A lookup's answer as plain values (a `t.run` must return a Convex value, never a `Map`). */
const plain = (r: {
  byId: Map<Id<'waterBodies'>, unknown>;
  truncated: boolean;
  rowsRead: number;
}) => ({
  ids: [...r.byId.keys()] as string[],
  truncated: r.truncated,
  rowsRead: r.rowsRead,
});
/** A coord lookup's ids, in its order. */
const keysOf = (m: Map<Id<'waterBodies'>, unknown>): string[] => [...m.keys()];

/** The brute force: every listed body whose box meets `box`, most prominent first, ties by id. */
async function brute(ctx: QueryCtx, box: BBox): Promise<string[]> {
  const all = await ctx.db.query('waterBodies').collect();
  return all
    .filter((b) => isListed(b) && bboxIntersects(b.bbox, box))
    .sort((a, b) =>
      (a.minVisibleZoom ?? 0) !== (b.minVisibleZoom ?? 0)
        ? (a.minVisibleZoom ?? 0) - (b.minVisibleZoom ?? 0)
        : a._id < b._id
          ? -1
          : 1,
    )
    .map((b) => b._id as string);
}

/** The old bay candidates (`bayCandidates` before Ma214): the old read, then the same filter. */
async function oldBayCandidates(ctx: QueryCtx, bay: Doc<'waterBodies'>) {
  const box = bayCandidateBox(bay);
  const { byId, truncated } = await bodiesCoveringBox(ctx, box, { limit: BAY_CANDIDATE_READ });
  // Whether the walk itself stopped short (a rung skipped, a budget spent), not just the limit.
  const walkShort = (await scanBodyCells(ctx, box, { limit: BAY_CANDIDATE_READ })).truncated;
  return { ...holdersOf(bay, [...byId.values()], truncated), walkShort };
}

/** What `bayCandidates` keeps of a ranked read: the filter, the cut and the capped flag. */
function holdersOf(
  bay: Doc<'waterBodies'>,
  read: readonly Doc<'waterBodies'>[],
  truncated: boolean,
) {
  const others = read.filter(
    (b) =>
      b._id !== bay._id && b.mergedIntoId === undefined && standingOf(b).standing !== 'removed',
  );
  return {
    candidates: others.slice(0, BAY_CANDIDATES_SHOWN).map((b) => b._id as string),
    capped: others.length > BAY_CANDIDATES_SHOWN || truncated,
  };
}

/** The bay's candidates by the brute force: every listed body meeting its box, ranked, cut. */
async function bruteBay(ctx: QueryCtx, bay: Doc<'waterBodies'>) {
  const ranked = await brute(ctx, bayCandidateBox(bay));
  const read = await Promise.all(
    ranked.slice(0, BAY_CANDIDATE_READ).map((id) => ctx.db.get(id as Id<'waterBodies'>)),
  );
  return holdersOf(bay, read as Doc<'waterBodies'>[], ranked.length > BAY_CANDIDATE_READ);
}

const coordArb = fc.record({
  lat: fc.double({ min: ORIGIN.lat - SPREAD * 1.2, max: ORIGIN.lat + SPREAD * 1.2, noNaN: true }),
  lng: fc.double({ min: ORIGIN.lng - SPREAD * 1.2, max: ORIGIN.lng + SPREAD * 1.2, noNaN: true }),
});
/** The margins the callers pass: none (resolution), a launch's 30 m, a lot's 250 m, an ask's 2 km. */
const marginArb = fc.constantFrom(undefined, 30, 150, 250, 2_000);

describe('a coord lookup over the geo index', () => {
  test('gives the old read’s bodies in the old read’s order wherever it did not stop short, and the brute force always', async () => {
    let compared = 0;
    let nonEmpty = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(specArb, { minLength: 10, maxLength: 40 }),
        fc.array(fc.tuple(coordArb, marginArb), { minLength: 6, maxLength: 12 }),
        async (specs, asks) => {
          const t = harness();
          await seed(t, specs);
          await t.run(async (ctx) => {
            for (const [coord, margin] of asks) {
              const fresh = [...(await listedBodiesNearCoord(ctx, coord, margin)).byId.keys()];
              const old = await oldListedBodiesNearCoord(ctx, coord, margin);
              expect(fresh).toEqual(await brute(ctx, nearBox(coord, margin)));
              if (!old.truncated) {
                compared++;
                expect(fresh).toEqual([...old.byId.keys()]);
              } else {
                // Stopped short below the limit (these worlds never reach a thousand): the complete
                // set, so what it found is all found again.
                for (const id of old.byId.keys()) expect(fresh).toContain(id);
              }
              if (fresh.length > 0) nonEmpty++;
            }
          });
        },
      ),
      { numRuns: 30, seed: 214, endOnFailure: true },
    );
    // The property compared real answers, not empty ones.
    expect(compared).toBeGreaterThan(100);
    expect(nonEmpty).toBeGreaterThan(50);
  }, 120_000);

  test('reads whole only the bodies whose box meets: a pond’s lookup beside a giant never reads the giant', async () => {
    const t = harness();
    // A giant lake whose box ends 2 km west of the pond, filed in a coarse cell the pond's box shares.
    const giant = ellipse(ORIGIN.lng - 0.15, ORIGIN.lat, 0.12, 0.08, 4_000);
    const pond = ellipse(ORIGIN.lng, ORIGIN.lat, 0.0004, 0.0003, 16);
    const ids = await writeWorld(
      (fn) => t.run(fn),
      [
        { name: 'Giant', polygon: giant, bbox: boxOfPolygon(giant), score: 0.99, active: true },
        { name: 'Pond', polygon: pond, bbox: boxOfPolygon(pond), score: 0.05, active: false },
      ],
      NOW,
    );
    const bytes = async (read: (ctx: QueryCtx) => Promise<unknown>) =>
      t.run(async (ctx) => {
        const before = (await ctx.meta.getTransactionMetrics()).bytesRead.used;
        await read(ctx).then(() => null);
        return (await ctx.meta.getTransactionMetrics()).bytesRead.used - before;
      });
    const coord = { lat: ORIGIN.lat, lng: ORIGIN.lng };
    expect(
      await t.run(async (ctx) => keysOf((await listedBodiesNearCoord(ctx, coord, 250)).byId)),
    ).toEqual([ids[1]]);
    const fresh = await bytes((ctx) => listedBodiesNearCoord(ctx, coord, 250));
    const old = await bytes((ctx) => oldListedBodiesNearCoord(ctx, coord, 250));
    const giantBytes = await bytes((ctx) => ctx.db.get(ids[0] as Id<'waterBodies'>));
    // The old read hydrated the giant to learn its box; the new one tests the box on its geo row.
    expect(old).toBeGreaterThan(giantBytes);
    expect(fresh).toBeLessThan(giantBytes / 4);
  });

  test('a body over the limit, or a column past its rows, says the answer stopped short', async () => {
    const t = harness();
    const ponds: WorldBody[] = Array.from({ length: 12 }, (_, k) => {
      const polygon = ellipse(ORIGIN.lng + k * 0.0002, ORIGIN.lat, 0.00005, 0.00004, 8);
      return { name: `P${k}`, polygon, bbox: boxOfPolygon(polygon), score: 0.01, active: false };
    });
    await writeWorld((fn) => t.run(fn), ponds, NOW);
    const box = nearBox(ORIGIN, 250);
    const all = await t.run(async (ctx) =>
      plain(await listedBodiesMeetingBox(ctx, box, { limit: 1000 })),
    );
    expect(all.ids).toHaveLength(12);
    expect(all.truncated).toBe(false);
    const cut = await t.run(async (ctx) =>
      plain(await listedBodiesMeetingBox(ctx, box, { limit: 5 })),
    );
    expect(cut.ids).toHaveLength(5);
    expect(cut.truncated).toBe(true);
    // The five are the first five of the whole answer: the same rank, cut.
    expect(cut.ids).toEqual(all.ids.slice(0, 5));
    expect(NEAR_COLUMN_ROWS).toBeGreaterThan(12);
    // Ranges for every column in one wave and three bodies: the fourth found has no room, so the
    // answer is partial though every column was read.
    const plan = geoColumns(box).length;
    expect(plan).toBeLessThanOrEqual(16);
    const three = await t.run(async (ctx) =>
      plain(
        await listedBodiesMeetingBox(ctx, box, {
          limit: 1000,
          cap: { queries: plan + 2 * 3 + 1, rows: 100_000 },
        }),
      ),
    );
    expect(three.ids).toHaveLength(3);
    expect(three.truncated).toBe(true);
  });

  test('a column holding more rows than one read takes marks the answer partial', async () => {
    const t = harness();
    // Tiny ponds, one z16 column (0.0055° wide): more of them than a column read takes.
    const n = NEAR_COLUMN_ROWS + 4;
    const x0 = Math.floor(((ORIGIN.lng + 180) / 360) * 2 ** 16) / 2 ** 16;
    const ponds: WorldBody[] = Array.from({ length: n }, (_, k) => {
      const polygon = ellipse(
        x0 * 360 - 180 + 0.002,
        ORIGIN.lat + (k - n / 2) * 0.00002,
        0.00002,
        0.000005,
        8,
      );
      return { name: `P${k}`, polygon, bbox: boxOfPolygon(polygon), score: 0.01, active: false };
    });
    await writeWorld((fn) => t.run(fn), ponds, NOW, 60);
    const box = nearBox({ lat: ORIGIN.lat, lng: x0 * 360 - 180 + 0.002 }, 30);
    const got = await t.run(async (ctx) =>
      plain(await listedBodiesMeetingBox(ctx, box, { limit: 1000 })),
    );
    expect(got.truncated).toBe(true);
    // The column's rows and the one past them that says it was cut.
    expect(got.rowsRead).toBe(NEAR_COLUMN_ROWS + 1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await t.run(async (ctx) =>
      keysOf(
        (await listedBodiesNearCoord(ctx, { lat: ORIGIN.lat, lng: x0 * 360 - 180 + 0.002 }, 30))
          .byId,
      ),
    );
    const said = warn.mock.calls.map(([m]) => String(m)).filter((m) => m.includes('stopped early'));
    expect(said).toHaveLength(1);
    // Never the point, which may be where somebody is standing.
    expect(said[0]).not.toContain(String(ORIGIN.lat));
    expect(said[0]).not.toMatch(/-?\d+\.\d/);
    warn.mockRestore();
  }, 60_000);

  test('a listed body with no cell row (never written so) is still found, ranked last', async () => {
    const t = harness();
    const a = ellipse(ORIGIN.lng, ORIGIN.lat, 0.001, 0.001, 12);
    const b = ellipse(ORIGIN.lng + 0.0005, ORIGIN.lat, 0.001, 0.001, 12);
    const [first, second] = await writeWorld(
      (fn) => t.run(fn),
      [
        { name: 'A', polygon: a, bbox: boxOfPolygon(a), score: 0.01, active: false },
        { name: 'B', polygon: b, bbox: boxOfPolygon(b), score: 0.99, active: true },
      ],
      NOW,
    );
    (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = true;
    await t.run(async (ctx) => {
      for (const row of await ctx.db
        .query('waterBodyCells')
        .withIndex('by_body', (q) => q.eq('waterBodyId', second as Id<'waterBodies'>))
        .collect()) {
        await ctx.db.delete(row._id);
      }
    });
    const got = await t.run(async (ctx) =>
      keysOf((await listedBodiesNearCoord(ctx, ORIGIN, 250)).byId),
    );
    expect(got).toEqual([first, second]);
  });
});

describe('an orphan bay’s candidates over the geo index', () => {
  test('a full read that loses two to the filter still says more are there', async () => {
    const t = harness();
    // The bay, two removed bodies (still listed, so read) ranked above everything, and thirteen
    // others: the read keeps fourteen — the two removed and twelve others — and stops short of the
    // thirteenth and the bay. Twelve are shown, and one more is there.
    const at = (k: number, r: number, score: number, active: boolean, name: string) => {
      const polygon = ellipse(ORIGIN.lng + k * 0.0004, ORIGIN.lat, r, r, 12);
      return { name, polygon, bbox: boxOfPolygon(polygon), score, active };
    };
    const ids = await writeWorld(
      (fn) => t.run(fn),
      [
        at(0, 0.002, 0.01, false, 'Bay'),
        at(1, 0.0001, 0.99, true, 'Removed A'),
        at(2, 0.0001, 0.99, true, 'Removed B'),
        ...Array.from({ length: 13 }, (_, k) => at(3 + k, 0.0001, 0.6, true, `Other ${k}`)),
      ],
      NOW,
    );
    // A removal's own write: the body marked removed, its rows rewritten by the cell writer.
    await t.run(async (ctx) => {
      for (const id of ids.slice(1, 3)) {
        await ctx.db.patch(id, { removedAt: NOW });
        const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
        await syncWaterBodyCells(ctx, id, {
          bbox: body.bbox,
          minVisibleZoom: body.minVisibleZoom ?? 14,
          listed: isListed(body),
          shape: body as ShapeSource,
        });
      }
    });
    const got = await t.run(async (ctx) => {
      const bay = (await ctx.db.get(ids[0] as Id<'waterBodies'>)) as Doc<'waterBodies'>;
      const read = await listedBodiesMeetingBox(ctx, bayCandidateBox(bay), {
        limit: BAY_CANDIDATE_READ,
      });
      const { candidates, capped } = await bayCandidates(ctx, bay);
      return {
        read: [...read.byId.keys()] as string[],
        candidates: candidates.map((b) => b._id as string),
        capped,
      };
    });
    expect(got.read).toHaveLength(BAY_CANDIDATE_READ);
    expect(got.read.slice(0, 2).sort()).toEqual(ids.slice(1, 3).sort());
    expect(got.candidates).toHaveLength(BAY_CANDIDATES_SHOWN);
    expect(got.candidates).not.toContain(ids[0]);
    expect(got.capped).toBe(true);
  });

  test('are the old read’s, in its order, with its capped flag, wherever it did not stop short, and the brute force always', async () => {
    let compared = 0;
    let walkShort = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(specArb, { minLength: 12, maxLength: 40 }),
        fc.array(fc.nat(), { minLength: 3, maxLength: 6 }),
        async (specs, picks) => {
          const t = harness();
          const ids = await seed(t, specs);
          await t.run(async (ctx) => {
            for (const pick of picks) {
              const bay = (await ctx.db.get(
                ids[pick % ids.length] as Id<'waterBodies'>,
              )) as Doc<'waterBodies'>;
              const fresh = await bayCandidates(ctx, bay);
              const got = {
                candidates: fresh.candidates.map((b) => b._id as string),
                capped: fresh.capped,
              };
              expect(got).toEqual(await bruteBay(ctx, bay));
              const old = await oldBayCandidates(ctx, bay);
              if (old.walkShort) {
                // A bay a few kilometers across: its box covers more z14 cells than the old walk
                // allowed a rung, so it skipped z14 and finer and never saw the small bodies there.
                // The geo index reads every rung: the brute force's answer, above.
                walkShort++;
                continue;
              }
              compared++;
              expect(got).toEqual({ candidates: old.candidates, capped: old.capped });
            }
          });
        },
      ),
      { numRuns: 25, seed: 7214, endOnFailure: true },
    );
    expect(compared).toBeGreaterThan(40);
    // Large bays did reach the old walk's rung guard: the case where the answer is now more.
    expect(walkShort).toBeGreaterThan(0);
  }, 120_000);
});

/** What a transaction has spent of Convex's limits so far: ranges and documents. */
async function spent(ctx: QueryCtx) {
  const m = await ctx.meta.getTransactionMetrics();
  return { ranges: m.databaseQueries.used, documents: m.documentsRead.used };
}

describe('a lookup never throws, however dense the water', () => {
  test('an overfull column is cut and every later column is still read', async () => {
    const t = harness();
    // One z12 column (360 / 2^12 = 0.0879° wide): 260 lakes 0.06° wide filed there, all in its west
    // three quarters, and a pond filed at z16 in the east column of a ±0.01° box beside them. The box
    // plans more columns than one wave reads (16), coarse rungs first: the z12 column (overfull: 257
    // rows, none meeting) falls in the first wave and the pond's in the second, so a read that stopped
    // at the overfull column's wave would lose the pond.
    const w = 360 / 2 ** 12;
    const west = Math.floor(((ORIGIN.lng + 180) / 360) * 2 ** 12) * w - 180;
    const lakes: WorldBody[] = Array.from({ length: NEAR_COLUMN_ROWS + 4 }, (_, k) => {
      const polygon = ellipse(west + 0.004 + 0.03, ORIGIN.lat + k * 0.000001, 0.03, 0.002, 8);
      return { name: `L${k}`, polygon, bbox: boxOfPolygon(polygon), score: 0.5, active: true };
    });
    const box = {
      minLat: ORIGIN.lat - 0.01,
      maxLat: ORIGIN.lat + 0.01,
      minLng: west + 0.065,
      maxLng: west + 0.085,
    };
    const plan = geoColumns(box);
    expect(plan.length).toBeGreaterThan(16);
    const at = { lat: ORIGIN.lat, lng: box.maxLng - 0.0008 };
    const pond = ellipse(at.lng, at.lat, 0.0001, 0.0001, 8);
    await writeWorld((fn) => t.run(fn), lakes, NOW, 60);
    const [pondId] = await writeWorld(
      (fn) => t.run(fn),
      [{ name: 'Pond', polygon: pond, bbox: boxOfPolygon(pond), score: 0.01, active: false }],
      NOW,
    );
    const got = await t.run(async (ctx) => {
      const r = await listedBodiesMeetingBox(ctx, box, { limit: 1000 });
      return { ...plain(r), bound: r.bound };
    });
    expect(got.ids).toEqual([pondId]);
    // Still partial, and by density: the overfull column's unread rows could have met.
    expect(got.truncated).toBe(true);
    expect(got.bound).toBe('density');
    expect(got.rowsRead).toBe(NEAR_COLUMN_ROWS + 1 + 1);
  }, 120_000);

  test('a column cut by the budget’s rows binds the transaction, not density', async () => {
    const t = harness();
    const area = {
      minLat: ORIGIN.lat,
      maxLat: ORIGIN.lat + 0.002,
      minLng: ORIGIN.lng,
      maxLng: ORIGIN.lng + 0.002,
    };
    await writeWorld((fn) => t.run(fn), pondsOver(area, 100, 4), NOW, 60);
    // The area lies in one z16 column, the last one the read plans (coarse rungs first).
    const read = (cap: { queries: number; rows: number }) =>
      t.run(async (ctx) => {
        const r = await listedBodiesMeetingBox(ctx, area, { limit: 1000, cap });
        return { n: r.byId.size, bound: r.bound };
      });
    // Fifty rows can't hold the column's hundred: a fresh, larger budget reads on, so a loader
    // lowers its batch rather than record the lake as partial.
    expect((await read({ queries: 1_000, rows: 50 })).bound).toBe('transaction');
    expect(await read({ queries: 1_000, rows: 5_000 })).toEqual({ n: 100, bound: null });
  }, 120_000);

  test('a transaction near its limits gets a partial answer, never a throw', async () => {
    const t = harness();
    const area = {
      minLat: ORIGIN.lat,
      maxLat: ORIGIN.lat + 0.01,
      minLng: ORIGIN.lng,
      maxLng: ORIGIN.lng + 0.01,
    };
    await writeWorld((fn) => t.run(fn), pondsOver(area, 30, 1), NOW, 60);
    const center = { lat: ORIGIN.lat + 0.005, lng: ORIGIN.lng + 0.005 };
    const whole = await t.run(async (ctx) =>
      plain(await listedBodiesMeetingBox(ctx, nearBox(center), { limit: 1000 })),
    );
    expect(whole.ids).toHaveLength(30);
    expect(whole.truncated).toBe(false);
    // Ranges spent to within the reserve (each a distinct, empty range of the reports' index):
    // nothing more is read, and the transaction still fits.
    const ranges = await t.run(async (ctx) => {
      const start = (await spent(ctx)).ranges;
      for (let k = start; k < 4_096 - NEAR_RESERVE.queries + 10; k++) {
        await ctx.db
          .query('reports')
          .withIndex('by_creation_time', (q) => q.eq('_creationTime', k))
          .first();
      }
      const before = await spent(ctx);
      const r = plain(await listedBodiesMeetingBox(ctx, nearBox(center), { limit: 1000 }));
      return { r, before, after: await spent(ctx) };
    });
    expect(ranges.r).toEqual({ ids: [], truncated: true, rowsRead: 0 });
    expect(ranges.after.ranges).toBe(ranges.before.ranges);
    // Forty ranges past the reserve: what they afford, partial, and the reserve left whole.
    const some = await t.run(async (ctx) => {
      const start = (await spent(ctx)).ranges;
      for (let k = start; k < 4_096 - NEAR_RESERVE.queries - 40; k++) {
        await ctx.db
          .query('reports')
          .withIndex('by_creation_time', (q) => q.eq('_creationTime', k))
          .first();
      }
      const r = plain(await listedBodiesMeetingBox(ctx, nearBox(center), { limit: 1000 }));
      return { r, after: await spent(ctx) };
    });
    expect(some.r.ids.length).toBeGreaterThan(0);
    expect(some.r.ids.length).toBeLessThan(30);
    expect(some.r.truncated).toBe(true);
    expect(some.after.ranges).toBeLessThanOrEqual(4_096 - NEAR_RESERVE.queries);
    // A budget of three rows: never a fourth read, and the answer partial.
    const rows = await t.run(async (ctx) =>
      plain(
        await listedBodiesMeetingBox(ctx, nearBox(center), {
          limit: 1000,
          cap: { queries: 1_000, rows: 3 },
        }),
      ),
    );
    expect(rows.rowsRead).toBeLessThanOrEqual(3);
    // …yet the rows it could afford were read: the column was taken short, not skipped.
    expect(rows.ids.length).toBeGreaterThan(0);
    expect(rows.ids.length).toBeLessThanOrEqual(2);
    expect(rows.truncated).toBe(true);
  }, 120_000);
});
