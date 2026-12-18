/**
 * **Enrichment coverage in the library's stored counts** (B01-8d-2, D352): the coverage keys, the
 * `coverageV` gate that counts each row once while the drift repair fills them, and Enrichment's
 * head, which reads *Counting* until every row is in.
 */

import {
  COVERAGE_VERSION,
  countAddress,
  countKeysOf,
  type DepthSource,
  tallyCounts,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { factsOfRow, refreshBodyLibrary } from './lib/bodyLibrary';
import { headOfCounts } from './machineryEnrichment';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const DAY = 86_400_000;
const NOW = Date.UTC(2027, 0, 15, 12);
const ROSE = Array.from({ length: 16 }, () => 1 / 16);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

function square(): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [-72.01, 43.99],
        [-71.99, 43.99],
        [-71.99, 44.01],
        [-72.01, 44.01],
        [-72.01, 43.99],
      ],
    ],
  };
}

let seq = 0;
async function seedBody(t: T, over: Partial<Doc<'waterBodies'>> = {}) {
  const name = `Pond ${seq++}`;
  return (await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: square(),
      bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
      centroid: { lat: 44, lng: -72 },
      states: ['VT'],
      dedupStatus: 'clean' as const,
      activatedAt: NOW - 100 * DAY,
      createdAt: NOW - 100 * DAY,
      ...over,
    }),
  )) as Id<'waterBodies'>;
}

async function seedAdmin(t: T) {
  const subject = `cov-admin-${seq++}`;
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: 'Ada',
      username: subject,
      dateOfBirth: Date.UTC(1990, 0, 1),
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: {
        activityDetected: true,
        bountyRequest: true,
        hazardConfirmation: true,
        bountyAnswered: true,
        reportRated: true,
        reportCommented: true,
        contentFlagResolved: true,
        favoriteReport: true,
        nearbyReportDigest: false,
        greatReportNearby: false,
        moderatorDecision: false,
        supportEmailReceived: false,
      },
      reputationPoints: 0,
      role: 'admin' as const,
      status: 'active' as const,
      createdAt: NOW,
    }),
  );
  return t.withIdentity({ subject });
}

const refresh = (t: T, id: Id<'waterBodies'>) =>
  t.run(async (ctx) => {
    await refreshBodyLibrary(ctx, id, { now: Date.now() });
  });

/** Every stored count, keyed by its address. */
async function storedCounts(t: T): Promise<Map<string, number>> {
  const counts = await t.run((ctx) => ctx.db.query('bodyLibraryCounts').collect());
  return new Map(counts.map((c) => [countAddress(c.lane, c.scope, c.key), c.count]));
}

/** The counts a recount of the stored rows gives — what the stored counts must always equal. */
async function recount(t: T): Promise<Map<string, number>> {
  const rows = await t.run((ctx) => ctx.db.query('bodyLibraryRows').collect());
  const byBody = new Map<string, Doc<'bodyLibraryRows'>[]>();
  for (const r of rows) byBody.set(r.waterBodyId, [...(byBody.get(r.waterBodyId) ?? []), r]);
  return tallyCounts(
    [...byBody.values()].map((rs) => {
      const all = rs.find((r) => r.scope === '*') as Doc<'bodyLibraryRows'>;
      return { lane: all.lane, scopes: rs.map((r) => r.scope), keys: countKeysOf(factsOfRow(all)) };
    }),
  );
}

async function expectCountsAreTheRecount(t: T) {
  expect(Object.fromEntries(await storedCounts(t))).toEqual(Object.fromEntries(await recount(t)));
}

/**
 * The library as it stood before B01-8d-2: every row without `coverageV` or `depthSource`, and the
 * counts the tally of those rows (so no coverage key anywhere). Built by refreshing each body and
 * stripping the two fields, then recounting.
 */
async function asBeforeTheDeploy(t: T, ids: readonly Id<'waterBodies'>[]) {
  for (const id of ids) await refresh(t, id);
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query('bodyLibraryRows').collect()) {
      const { _id, _creationTime, coverageV: _v, depthSource: _d, ...rest } = row;
      await ctx.db.replace(_id, rest);
    }
    for (const c of await ctx.db.query('bodyLibraryCounts').collect()) await ctx.db.delete(c._id);
  });
  const tally = await recount(t);
  await t.run(async (ctx) => {
    for (const [address, count] of tally) {
      const [lane = '', scope = '', key = ''] = address.split('\u0001');
      await ctx.db.insert('bodyLibraryCounts', { lane, scope, key, count });
    }
  });
}

const allCount = async (t: T, key: string) =>
  (await storedCounts(t)).get(countAddress('all', '*', key)) ?? 0;

describe('the coverage keys on a row', () => {
  test('a new row carries its depth source and the version, and counts its coverage', async () => {
    const t = harness();
    const id = await seedBody(t, {
      maxDepthM: 12,
      maxDepthSource: 'state_agency',
      meanDepthM: 4,
      meanDepthSource: 'cslap',
      elevationM: 300,
    });
    await refresh(t, id);
    const [row] = await t.run((ctx) =>
      ctx.db
        .query('bodyLibraryRows')
        .withIndex('by_body', (q) => q.eq('waterBodyId', id).eq('scope', '*'))
        .collect(),
    );
    expect(row).toMatchObject({ depthSource: 'state_agency', coverageV: COVERAGE_VERSION });
    expect(await allCount(t, 'cover:counted')).toBe(1);
    expect(await allCount(t, 'cover:depth')).toBe(1);
    expect(await allCount(t, 'cover:elevation')).toBe(1);
    expect(await allCount(t, 'cover:wind')).toBe(0);
    expect(await allCount(t, 'depth:state_agency')).toBe(1);
    expect(await allCount(t, 'depth:cslap')).toBe(0);
    // Counted at every lane and scope the body sits in: all and active, * and VT.
    const counts = await storedCounts(t);
    for (const lane of ['all', 'active']) {
      for (const scope of ['*', 'VT']) {
        expect(counts.get(countAddress(lane, scope, 'cover:counted'))).toBe(1);
      }
    }
    await expectCountsAreTheRecount(t);
  });

  test('an old row refreshed adds exactly its keys, once; a second refresh moves nothing', async () => {
    const t = harness();
    const id = await seedBody(t, { maxDepthM: 9, maxDepthSource: 'lagos_us', windRose: ROSE });
    await asBeforeTheDeploy(t, [id]);
    expect(await allCount(t, 'cover:counted')).toBe(0);
    const before = await storedCounts(t);
    await refresh(t, id);
    const after = await storedCounts(t);
    const moved = [...after].filter(([a, n]) => (before.get(a) ?? 0) !== n);
    // cover:counted, cover:depth, cover:wind, depth:lagos_us — at all|*, all|VT, active|*, active|VT.
    expect(moved).toHaveLength(16);
    for (const [a, n] of moved) {
      expect(n - (before.get(a) ?? 0)).toBe(1);
      expect(a.split('\u0001')[2]).toMatch(/^(cover:(counted|depth|wind)|depth:lagos_us)$/);
    }
    await refresh(t, id);
    expect(Object.fromEntries(await storedCounts(t))).toEqual(Object.fromEntries(after));
    await expectCountsAreTheRecount(t);
  });

  test('a body losing its depth moves its source down; a better source moves it across', async () => {
    const t = harness();
    const id = await seedBody(t, { maxDepthM: 9, maxDepthSource: 'globathy' });
    await refresh(t, id);
    expect(await allCount(t, 'depth:globathy')).toBe(1);
    await t.run((ctx) => ctx.db.patch(id, { maxDepthM: 11, maxDepthSource: 'state_agency' }));
    await refresh(t, id);
    expect(await allCount(t, 'depth:globathy')).toBe(0);
    expect(await allCount(t, 'depth:state_agency')).toBe(1);
    await t.run((ctx) => ctx.db.patch(id, { maxDepthM: undefined, maxDepthSource: undefined }));
    await refresh(t, id);
    expect(await allCount(t, 'depth:state_agency')).toBe(0);
    expect(await allCount(t, 'cover:depth')).toBe(0);
    expect(await allCount(t, 'cover:counted')).toBe(1);
    await expectCountsAreTheRecount(t);
  });

  test('a body removed from the library takes its coverage keys with it', async () => {
    const t = harness();
    const id = await seedBody(t, { elevationM: 200 });
    await refresh(t, id);
    await t.run((ctx) => ctx.db.delete(id));
    await refresh(t, id);
    expect(await allCount(t, 'cover:counted')).toBe(0);
    expect(await allCount(t, 'cover:elevation')).toBe(0);
    await expectCountsAreTheRecount(t);
  });
});

describe('the fill through the drift repair', () => {
  test('converges to an exact recount, the head counting until every row is in', async () => {
    const t = harness();
    const admin = await seedAdmin(t);
    const ids: Id<'waterBodies'>[] = [];
    for (let i = 0; i < 23; i++) {
      ids.push(
        await seedBody(t, {
          ...(i % 2 === 0 ? { elevationM: 100 + i } : {}),
          ...(i % 3 === 0 ? { windRose: ROSE } : {}),
          ...(i % 4 === 0 ? { maxDepthM: 5, maxDepthSource: 'cslap' as DepthSource } : {}),
          ...(i % 5 === 0 ? { removedAt: NOW - DAY } : {}),
          ...(i % 7 === 0 ? { states: ['VT', 'NY'] } : {}),
        }),
      );
    }
    await asBeforeTheDeploy(t, ids);
    // The drift repair reads only rows refreshed a day ago or more.
    vi.setSystemTime(NOW + 2 * DAY);
    const head = () => admin.query(api.machineryEnrichment.head, { now: Date.now() });
    const first = await head();
    expect(first).toMatchObject({ listed: 18, counted: 0, elevation: null, depthBySource: null });
    let ticks = 0;
    for (;;) {
      const r = await t.mutation(internal.bodyLibrary.repairDrift, {});
      ticks++;
      await expectCountsAreTheRecount(t);
      const h = await head();
      if (h.counted !== h.listed) {
        expect(h.elevation).toBeNull();
        expect(h.depth).toBeNull();
      }
      if (r.refreshed === 0) break;
    }
    expect(ticks).toBe(4); // ten bodies a tick: 10, 10, 3, then nothing left
    const done = await head();
    expect(done).toEqual({
      listed: 18,
      counted: 18,
      elevation: ids.filter((_, i) => i % 2 === 0 && i % 5 !== 0).length,
      wind: ids.filter((_, i) => i % 3 === 0 && i % 5 !== 0).length,
      depth: ids.filter((_, i) => i % 4 === 0 && i % 5 !== 0).length,
      contours: 0,
      waiting: expect.any(Number),
      depthBySource: { cslap: ids.filter((_, i) => i % 4 === 0 && i % 5 !== 0).length },
      driftRunsHere: true,
    });
    // Waiting is the active lane's *awaiting enrichment*: activated, missing elevation, wind or depth.
    const awaiting = ids.filter(
      (_, i) => i % 5 !== 0 && !(i % 2 === 0 && i % 3 === 0 && i % 4 === 0),
    ).length;
    expect(done.waiting).toBe(awaiting);
  });

  test('reaches whole past a parked body and a failing one, counted from their rows as stored', async () => {
    const t = harness();
    const admin = await seedAdmin(t);
    const parked = await seedBody(t, { elevationM: 120, maxDepthM: 7, maxDepthSource: 'lagos_us' });
    const failing = await seedBody(t, { windRose: ROSE });
    const plain = await seedBody(t, { elevationM: 90 });
    await asBeforeTheDeploy(t, [parked, failing, plain]);
    // Rows as the library last wrote them; the bodies then change, but neither can be refreshed.
    await t.run(async (ctx) => {
      await ctx.db.insert('bodyLibraryQueue', {
        waterBodyId: parked,
        queuedAt: NOW,
        attempts: 3,
        lastErrorClass: 'Error',
        parkedAt: NOW,
      });
      await ctx.db.patch(parked, { maxDepthSource: 'state_agency' });
      // A refresh of this one throws: its outline is a point, and a report asks for its put-ins.
      await ctx.db.patch(failing, { polygon: { type: 'Point', coordinates: [-72, 44] } as never });
      const author = (await ctx.db.query('profiles').first()) as Doc<'profiles'>;
      await ctx.db.insert('reports', {
        authorId: author._id,
        waterBodyId: failing,
        point: { lat: 44, lng: -72 },
        pointPlaced: true,
        skateEndTime: NOW - DAY,
        reportTime: NOW - DAY,
        source: 'native' as const,
        iceTypes: [{ type: 'black_ice' as const }],
        surfaceTags: [],
        photoIds: [],
        moderationStatus: 'visible' as const,
        hazardIdsCreated: [],
        createdAt: NOW - DAY,
        updatedAt: NOW - DAY,
      });
    });
    vi.setSystemTime(NOW + 2 * DAY);
    const r = await t.mutation(internal.bodyLibrary.repairDrift, {});
    expect(r).toMatchObject({ refreshed: 1, skipped: 1, failed: 1 });
    await expectCountsAreTheRecount(t);
    const head = await admin.query(api.machineryEnrichment.head, { now: Date.now() });
    expect(head).toMatchObject({
      listed: 3,
      counted: 3,
      elevation: 2,
      wind: 1,
      depth: 1,
      driftRunsHere: true,
    });
    // Where the drift repair doesn't run (B07 §2.3: dev after the cutover), the head says so.
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    expect(
      (await admin.query(api.machineryEnrichment.head, { now: Date.now() })).driftRunsHere,
    ).toBe(false);
    vi.unstubAllEnvs();
    // The parked row says a depth is on file, so its source is the body's (one point read).
    expect(head.depthBySource).toEqual({ state_agency: 1 });
    // Stamped once: a second pass a day on moves no count.
    const before = await storedCounts(t);
    vi.setSystemTime(NOW + 4 * DAY);
    await t.mutation(internal.bodyLibrary.repairDrift, {});
    expect(Object.fromEntries(await storedCounts(t))).toEqual(Object.fromEntries(before));
  });

  // Ops on six bodies, interleaved: 0 a drift tick, 1 an enrichment write (elevation, wind or
  // depth set or cleared) refreshed, 2 the same body's refresh retried, 3 the body removed from the
  // library (rejected), 4 a removed one restored. After any interleaving the counts equal a recount,
  // `cover:counted` equals the rows stamped, and one more pass makes the fill whole.
  test('any interleaving of drift ticks, writes, retries and removals keeps the counts exact (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            op: fc.integer({ min: 0, max: 4 }),
            body: fc.integer({ min: 0, max: 5 }),
            field: fc.constantFrom('elevation', 'wind', 'depth'),
            on: fc.boolean(),
            source: fc.constantFrom<DepthSource>('cslap', 'globathy', 'operator', 'osm_tag'),
          }),
          { maxLength: 14 },
        ),
        async (ops) => {
          vi.setSystemTime(NOW);
          const t = harness();
          const ids: Id<'waterBodies'>[] = [];
          for (let i = 0; i < 6; i++) {
            ids.push(await seedBody(t, i % 2 === 0 ? { elevationM: 50 } : { windRose: ROSE }));
          }
          await asBeforeTheDeploy(t, ids);
          let clock = NOW + 2 * DAY;
          for (const o of ops) {
            clock += 60_000;
            vi.setSystemTime(clock);
            const id = ids[o.body] as Id<'waterBodies'>;
            if (o.op === 0) {
              await t.mutation(internal.bodyLibrary.repairDrift, {});
            } else if (o.op === 1 || o.op === 2) {
              const patch: Partial<Doc<'waterBodies'>> =
                o.field === 'elevation'
                  ? { elevationM: o.on ? 120 : undefined }
                  : o.field === 'wind'
                    ? { windRose: o.on ? ROSE : undefined }
                    : o.on
                      ? { maxDepthM: 7, maxDepthSource: o.source }
                      : { maxDepthM: undefined, maxDepthSource: undefined };
              if (o.op === 1) await t.run((ctx) => ctx.db.patch(id, patch));
              await refresh(t, id);
              if (o.op === 2) await refresh(t, id);
            } else if (o.op === 3) {
              await t.run((ctx) => ctx.db.patch(id, { removedAt: clock }));
              await refresh(t, id);
            } else {
              await t.run((ctx) => ctx.db.patch(id, { removedAt: undefined }));
              await refresh(t, id);
            }
            await expectCountsAreTheRecount(t);
          }
          const rows = await t.run((ctx) =>
            ctx.db
              .query('bodyLibraryRows')
              .filter((q) => q.eq(q.field('scope'), '*'))
              .collect(),
          );
          const stamped = rows.filter((r) => r.coverageV === COVERAGE_VERSION).length;
          expect(await allCount(t, 'cover:counted')).toBe(stamped);
          for (const id of ids) await refresh(t, id);
          expect(await allCount(t, 'cover:counted')).toBe(ids.length);
          await expectCountsAreTheRecount(t);
        },
      ),
      { numRuns: 25 },
    );
  });
});

describe('headOfCounts', () => {
  const m = (o: Record<string, number>) => new Map(Object.entries(o));
  test('no counts at all: nothing to say', () => {
    expect(headOfCounts(new Map(), new Map(), 0)).toEqual({
      listed: null,
      counted: null,
      elevation: null,
      wind: null,
      depth: null,
      contours: null,
      waiting: null,
      depthBySource: null,
    });
  });
  test('counting: the totals so far, no figure drawn, waiting whole', () => {
    expect(
      headOfCounts(
        m({ total: 100, 'cover:counted': 60, 'cover:elevation': 50, 'depth:cslap': 9 }),
        m({ total: 10, 'cover:counted': 5 }),
        7,
      ),
    ).toEqual({
      listed: 90,
      counted: 55,
      elevation: null,
      wind: null,
      depth: null,
      contours: null,
      waiting: 7,
      depthBySource: null,
    });
  });
  test('whole: every figure net of Removed, and each source present', () => {
    expect(
      headOfCounts(
        m({
          total: 100,
          'cover:counted': 100,
          'cover:elevation': 80,
          'cover:wind': 70,
          'cover:depth': 40,
          'cover:contours': 3,
          'depth:cslap': 30,
          'depth:operator': 10,
        }),
        m({ total: 10, 'cover:counted': 10, 'cover:elevation': 9, 'depth:cslap': 2 }),
        12,
      ),
    ).toEqual({
      listed: 90,
      counted: 90,
      elevation: 71,
      wind: 70,
      depth: 40,
      contours: 3,
      waiting: 12,
      depthBySource: { cslap: 28, operator: 10 },
    });
  });
});
