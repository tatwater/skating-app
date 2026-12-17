/**
 * **Machinery › Geometry's own reads** (B01-8i, board 6.14): `overview` (the head's counts, the
 * drift lap, the last walk, the newest runs) and `parked` (the parked bodies, named): the gates, the
 * bounds and their caps, and what each count leaves out.
 */

import { SCOPE_ALL } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { rebuildBodyLibrary } from './lib/bodyLibrary';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { GEOMETRY_DUE_CAP, GEOMETRY_PARKED_CAP, GEOMETRY_PARKED_LISTED } from './machineryGeometry';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const T0 = Date.UTC(2026, 11, 1, 13, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

async function staff(t: T, role: 'member' | 'moderator' | 'admin') {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: `staff-${role}`,
      displayName: `${role} Person`,
      username: `staff-${role}`,
      email: `${role}@example.test`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: T0,
    }),
  );
  return t.withIdentity({ subject: `staff-${role}` });
}

/** A body, its library row too when `library`. */
async function body(ctx: MutationCtx, name: string, library = false): Promise<Id<'waterBodies'>> {
  const r = 0.01;
  const id = await ctx.db.insert('waterBodies', {
    name,
    searchText: name,
    type: 'lakePond',
    source: 'osm',
    polygon: {
      type: 'Polygon',
      coordinates: [
        [
          [-72 - r, 44 - r],
          [-72 + r, 44 - r],
          [-72 + r, 44 + r],
          [-72 - r, 44 + r],
          [-72 - r, 44 - r],
        ],
      ],
    },
    bbox: { minLng: -72 - r, maxLng: -72 + r, minLat: 44 - r, maxLat: 44 + r },
    centroid: { lat: 44, lng: -72 },
    states: ['NH', 'VT'],
    dedupStatus: 'clean',
    createdAt: T0,
  });
  if (library) await rebuildBodyLibrary(ctx, id);
  return id;
}

/** The computation's parked mirror row for `id`, as `recordFailure` leaves one. */
function parkedRow(ctx: MutationCtx, id: string, at: number, retriedAt?: number) {
  return ctx.db.insert('jobFailures', {
    job: 'bodyGeo',
    key: id,
    attempts: 3,
    errorClass: 'RangeError',
    firstFailedAt: at - 600_000,
    lastFailedAt: at,
    parkedAt: at,
    ...(retriedAt !== undefined && { retriedAt }),
  });
}

/** About 80 KB of ring: 4,000 points, under the array cap. */
const heavyRing = Array.from({ length: 4_000 }, (_, i) => [
  -72 + i / 4_000,
  44 + ((i * 7) % 4_000) / 4_000,
]);

/** `n` bodies, each with its library row's aliases near a MiB (they are uncapped). */
async function heavyLibraryBodies(t: T, n: number): Promise<Id<'waterBodies'>[]> {
  const aliases = Array.from({ length: 11 }, (_, i) => `${i}`.padEnd(80 * 1024, 'x'));
  const ids: Id<'waterBodies'>[] = [];
  for (let batch = 0; batch < n; batch += 5) {
    await t.run(async (ctx) => {
      for (let i = batch; i < Math.min(n, batch + 5); i++) {
        const id = await body(ctx, `Heavy ${i}`, true);
        const row = await ctx.db
          .query('bodyLibraryRows')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id).eq('scope', SCOPE_ALL))
          .first();
        if (row !== null) await ctx.db.patch(row._id, { aliases });
        ids.push(id);
      }
    });
  }
  return ids;
}

describe('the gates', () => {
  test('both reads are machinery.read', async () => {
    const t = harness();
    const member = await staff(t, 'member');
    await expect(member.query(api.machineryGeometry.overview, {})).rejects.toThrow();
    await expect(member.query(api.machineryGeometry.parked, {})).rejects.toThrow();
    const admin = await staff(t, 'admin');
    await expect(admin.query(api.machineryGeometry.overview, { now: T0 })).resolves.toMatchObject({
      answeredAt: T0,
    });
  });
});

describe('overview', () => {
  test('before anything ran: nothing due, nothing parked, no lap, no walk, no runs', async () => {
    const t = harness();
    const admin = await staff(t, 'admin');
    expect(await admin.query(api.machineryGeometry.overview, { now: T0 })).toEqual({
      answeredAt: T0,
      due: { n: 0, capped: false },
      notComputed: { n: 0, capped: false },
      libraryBodies: 0,
      parked: { n: 0, capped: false },
      drift: { batch: 40, perDay: 1_920, lap: null },
      walk: null,
      lastRuns: { retry: null, drift: null },
    });
  });

  test('due counts stale rows not parked; not computed, the ones never computed, parked too; library bodies from its count', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      const ids = [
        await body(ctx, 'New Pond', true),
        await body(ctx, 'Changed Pond', true),
        await body(ctx, 'Parked Pond', true),
        await body(ctx, 'Settled Pond', true),
      ];
      await ctx.db.insert('bodyGeoFacts', {
        waterBodyId: ids[0] as Id<'waterBodies'>,
        staleAt: T0,
      });
      await ctx.db.insert('bodyGeoFacts', {
        waterBodyId: ids[1] as Id<'waterBodies'>,
        staleAt: T0,
        computedAt: T0 - 1,
      });
      await ctx.db.insert('bodyGeoFacts', {
        waterBodyId: ids[2] as Id<'waterBodies'>,
        staleAt: T0,
        parkedAt: T0,
      });
      await ctx.db.insert('bodyGeoFacts', {
        waterBodyId: ids[3] as Id<'waterBodies'>,
        computedAt: T0 - 1,
      });
      await parkedRow(ctx, ids[2] as string, T0);
    });
    const admin = await staff(t, 'admin');
    expect(await admin.query(api.machineryGeometry.overview, {})).toMatchObject({
      due: { n: 2, capped: false },
      // The new body, and the one that parked before it was ever computed (out of the due range).
      notComputed: { n: 2, capped: false },
      libraryBodies: 4,
      parked: { n: 1, capped: false },
    });
  });

  test('a parked body computed before is not counted; past the parked cap the count is a floor', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      const computed = await body(ctx, 'Computed Then Parked');
      await ctx.db.insert('bodyGeoFacts', {
        waterBodyId: computed,
        staleAt: T0,
        computedAt: T0 - 1,
        parkedAt: T0,
      });
    });
    const admin = await staff(t, 'admin');
    expect((await admin.query(api.machineryGeometry.overview, {})).notComputed).toEqual({
      n: 0,
      capped: false,
    });
    await t.run(async (ctx) => {
      for (let i = 0; i <= GEOMETRY_PARKED_CAP; i++) {
        const id = await body(ctx, `Never ${i}`);
        await ctx.db.insert('bodyGeoFacts', { waterBodyId: id, staleAt: T0, parkedAt: T0 + i });
      }
    });
    // The read stops one past the cap: of the oldest-parked 20, 19 were never computed.
    expect((await admin.query(api.machineryGeometry.overview, {})).notComputed).toEqual({
      n: GEOMETRY_PARKED_CAP - 1,
      capped: true,
    });
  });

  test('each count stops one past its cap', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      for (let i = 0; i <= GEOMETRY_DUE_CAP; i++) {
        const id = await body(ctx, `Due ${i}`);
        await ctx.db.insert('bodyGeoFacts', { waterBodyId: id, staleAt: T0 });
      }
      for (let i = 0; i <= GEOMETRY_PARKED_CAP; i++) {
        await parkedRow(ctx, await body(ctx, `Parked ${i}`), T0 + i);
      }
    });
    const admin = await staff(t, 'admin');
    expect(await admin.query(api.machineryGeometry.overview, {})).toMatchObject({
      due: { n: GEOMETRY_DUE_CAP, capped: true },
      notComputed: { n: GEOMETRY_DUE_CAP, capped: true },
      parked: { n: GEOMETRY_PARKED_CAP, capped: true },
    });
  });

  test('facts rows near a MiB each: read within one budget, *due* and *not computed* as floors', async () => {
    const t = harness();
    // A computed row holds its neighbors' rings: 20 stale ones near a MiB, past the 16 MiB a query reads.
    for (let batch = 0; batch < 20; batch += 5) {
      await t.run(async (ctx) => {
        for (let i = batch; i < batch + 5; i++) {
          const id = await body(ctx, `Crowded ${i}`);
          await ctx.db.insert('bodyGeoFacts', {
            waterBodyId: id,
            // Ties on one mark: a load stamps its bodies alike.
            staleAt: T0 + Math.floor(i / 4),
            computedAt: T0 - 1,
            neighbors: Array.from({ length: 11 }, () => ({
              waterBodyId: id,
              name: 'Next Door Pond',
              ring: heavyRing,
            })),
          });
        }
      });
    }
    await t.run(async (ctx) => {
      const id = await body(ctx, 'Parked Pond');
      await ctx.db.insert('bodyGeoFacts', { waterBodyId: id, staleAt: T0, parkedAt: T0 });
    });
    const admin = await staff(t, 'admin');
    const view = await admin.query(api.machineryGeometry.overview, {});
    expect(view.due.capped).toBe(true);
    expect(view.due.n).toBeGreaterThanOrEqual(1);
    expect(view.due.n).toBeLessThan(20);
    // The parked facts' first row is always read: the body parked before it was computed counts.
    expect(view.notComputed).toEqual({ n: 1, capped: true });
  }, 60_000);

  test('the lap, the last walk and the newest runs, as their rows hold them', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      await ctx.db.insert('geometryWalks', {
        kind: 'drift',
        lapStartedAt: T0 - 86_400_000,
        lapChecked: 1_920,
        lastLapRows: 24_953,
        lastLapMs: 13 * 86_400_000,
        updatedAt: T0,
      });
      await ctx.db.insert('geometryWalks', {
        kind: 'missing',
        walkStartedAt: T0 - 3_600_000,
        pages: 50,
        checked: 24_953,
        missing: 0,
        failed: 0,
        done: true,
        lastFoundAt: T0 - 21 * 86_400_000,
        lastFound: 2,
        updatedAt: T0,
      });
      for (const [job, startedAt, counts] of [
        ['retry parked body geometry', T0 - 5_000, { tried: 3, freed: 0, failed: 3 }],
        ['repair body geometry drift', T0 - 9_000, { checked: 40, behind: 2, outline: 1 }],
        ['repair body geometry drift', T0 - 90_000, { checked: 40, behind: 1 }],
      ] as const) {
        await ctx.db.insert('cronRuns', {
          job,
          startedAt,
          finishedAt: startedAt + 1_000,
          outcome: 'ok',
          trigger: 'cron',
          counts,
          keepUntil: T0 + 86_400_000,
        } as never);
      }
    });
    const admin = await staff(t, 'admin');
    const view = await admin.query(api.machineryGeometry.overview, {});
    expect(view.drift.lap).toEqual({
      startedAt: T0 - 86_400_000,
      checked: 1_920,
      lastLapRows: 24_953,
      lastLapMs: 13 * 86_400_000,
    });
    expect(view.walk).toEqual({
      startedAt: T0 - 3_600_000,
      pages: 50,
      checked: 24_953,
      missing: 0,
      failed: 0,
      done: true,
      stopped: false,
      pageSize: 500,
      lastFoundAt: T0 - 21 * 86_400_000,
      lastFound: 2,
    });
    expect(view.lastRuns).toEqual({
      retry: { startedAt: T0 - 5_000, counts: { tried: 3, freed: 0, failed: 3 } },
      drift: { startedAt: T0 - 9_000, counts: { checked: 40, behind: 2, outline: 1 } },
    });
  });
});

describe('parked', () => {
  test('each parked body named from its library row, its tries and clocks; one gone is unnamed', async () => {
    const t = harness();
    const ids = await t.run(async (ctx) => {
      const named = await body(ctx, 'Lake Winnipesaukee', true);
      const gone = await body(ctx, 'Gone Pond');
      await parkedRow(ctx, named, T0 - 2_000, T0 - 1_000);
      await parkedRow(ctx, gone, T0 - 3_000);
      // Failing, not parked: not listed.
      await ctx.db.insert('jobFailures', {
        job: 'bodyGeo',
        key: await body(ctx, 'Failing Pond'),
        attempts: 1,
        errorClass: 'TypeError',
        firstFailedAt: T0,
        lastFailedAt: T0,
      });
      // Another job's parked row: not this one's.
      await ctx.db.insert('jobFailures', {
        job: 'geoDrift',
        key: named,
        attempts: 3,
        errorClass: 'TypeError',
        firstFailedAt: T0,
        lastFailedAt: T0,
        parkedAt: T0,
      });
      return { named, gone };
    });
    const admin = await staff(t, 'admin');
    expect(await admin.query(api.machineryGeometry.parked, { now: T0 })).toEqual({
      answeredAt: T0,
      more: false,
      bodies: [
        {
          waterBodyId: ids.gone,
          name: null,
          states: [],
          attempts: 3,
          errorClass: 'RangeError',
          parkedAt: T0 - 3_000,
          firstFailedAt: T0 - 603_000,
          retriedAt: null,
        },
        {
          waterBodyId: ids.named,
          name: 'Lake Winnipesaukee',
          states: ['NH', 'VT'],
          attempts: 3,
          errorClass: 'RangeError',
          parkedAt: T0 - 2_000,
          firstFailedAt: T0 - 602_000,
          retriedAt: T0 - 1_000,
        },
      ],
    });
  });

  test('library rows near a MiB each: the list stops before one the budget can’t hold, and says more', async () => {
    const t = harness();
    const ids = await heavyLibraryBodies(t, 20);
    await t.run(async (ctx) => {
      for (const [i, id] of ids.entries()) await parkedRow(ctx, id, T0 - 100_000 + i);
    });
    const admin = await staff(t, 'admin');
    const view = await admin.query(api.machineryGeometry.parked, { now: T0 });
    expect(view.more).toBe(true);
    expect(view.bodies.length).toBeGreaterThanOrEqual(1);
    expect(view.bodies.length).toBeLessThan(20);
    // Every body listed is named: none reads as unlisted for want of room.
    expect(view.bodies.every((b) => b.name?.startsWith('Heavy '))).toBe(true);
  }, 60_000);

  test('past its list, it says there are more; a key that is no body is passed', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      await parkedRow(ctx, 'not-a-body-id', T0 - 1_000_000);
      for (let i = 0; i < GEOMETRY_PARKED_LISTED; i++) {
        await parkedRow(ctx, await body(ctx, `Parked ${i}`), T0 + i);
      }
    });
    const admin = await staff(t, 'admin');
    const view = await admin.query(api.machineryGeometry.parked, {});
    expect(view.more).toBe(true);
    expect(view.bodies).toHaveLength(GEOMETRY_PARKED_LISTED - 1);
  });
});
