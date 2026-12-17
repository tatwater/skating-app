import { seasonOf, seasonStartMs } from '@skating/core';
import { getDocumentSize } from 'convex/values';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { mergedNewestFirst, TAKEN_DOWN_CAP } from './hazardTakedowns';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

type T = ReturnType<typeof convexTest>;

const NOTIF_PREFS = {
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
};

async function seedUser(t: T, subject: string, role: 'member' | 'moderator' | 'admin' = 'member') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedBody(t: T, name = 'Mascoma Lake') {
  const id = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [1, 0],
            [0, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  );
  await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: id });
  return id;
}

/** A pin `m` meters east of the lake's middle, far enough apart that none merges into another. */
async function pin(
  as: ReturnType<T['withIdentity']>,
  waterBodyId: Id<'waterBodies'>,
  m: number,
  type = 'open_water' as const,
) {
  return as.mutation(api.hazards.create, {
    waterBodyId,
    type,
    geometryKind: 'point_radius' as const,
    geometry: { type: 'Point' as const, coordinates: [0.2 + m / 111_320, 0.5] },
    radiusMeters: 20,
  });
}

const SEASON = seasonOf(Date.now());

const list = (as: ReturnType<T['withIdentity']>, waterBodyId: Id<'waterBodies'>, season = SEASON) =>
  as.query(api.hazardTakedowns.listForBody, { waterBodyId, season });

describe('hazardTakedowns.listForBody', () => {
  test('the pins taken down this winter, newest first: who, when, why, and Restore', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'avery', 'moderator');
    const sam = await seedUser(t, 'sam');
    const lake = await seedBody(t);
    const up = await pin(sam.as, lake, 0);
    const hidden = await pin(sam.as, lake, 500, 'thin_ice' as never);
    const removed = await pin(sam.as, lake, 1_000);
    const withdrawn = await pin(sam.as, lake, 1_500);
    // Each first reported a minute apart, in the order drawn.
    await t.run(async (ctx) => {
      for (const [k, id] of [up, hidden, removed, withdrawn].entries()) {
        await ctx.db.patch(id, { firstReportedAt: Date.now() - (4 - k) * 60_000 });
      }
    });
    await mod.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: hidden,
      status: 'hidden',
      reason: 'A test pin',
    });
    await mod.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: removed,
      status: 'removed',
      reason: 'Abuse',
    });
    await sam.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: withdrawn });

    const got = await list(mod.as, lake);
    expect(got.capped).toBe(false);
    expect(got.decisionsShown).toBe(true);
    // The pin still up is never among them.
    expect(got.rows.map((r) => r.hazardId)).toEqual([withdrawn, removed, hidden]);
    const [w, r, h] = got.rows;
    expect(h).toMatchObject({
      type: 'thin_ice',
      reportedBy: { name: 'sam', handle: 'sam', deleted: false },
      status: 'active',
      withdrawnAt: null,
      eraseAt: null,
      decision: { kind: 'hidden', by: { name: 'avery' }, reason: 'A test pin' },
      restore: { ok: true },
    });
    expect(typeof h?.decision?.at).toBe('number');
    expect(r).toMatchObject({
      decision: { kind: 'removed', by: { name: 'avery' }, reason: 'Abuse' },
      restore: { ok: true },
    });
    // Withdrawn by its author: when, when it is erased, and never restored.
    expect(w).toMatchObject({ decision: null, restore: { ok: false } });
    expect(typeof w?.withdrawnAt).toBe('number');
    expect(typeof w?.eraseAt).toBe('number');
  });

  test('restored, a pin leaves the list; erased, it shows nothing of itself', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'avery', 'moderator');
    const sam = await seedUser(t, 'sam');
    const lake = await seedBody(t);
    const a = await pin(sam.as, lake, 0);
    const b = await pin(sam.as, lake, 500);
    for (const id of [a, b]) {
      await mod.as.mutation(api.moderation.setModerationStatus, {
        targetType: 'hazard',
        targetId: id,
        status: 'hidden',
        reason: 'x',
      });
    }
    await mod.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: a,
      status: 'visible',
    });
    expect((await list(mod.as, lake)).rows.map((r) => r.hazardId)).toEqual([b]);
    await t.run((ctx) => ctx.db.delete(b));
    expect((await list(mod.as, lake)).rows).toEqual([]);
  });

  test('another lake’s and another winter’s are not this list', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'avery', 'moderator');
    const sam = await seedUser(t, 'sam');
    const lake = await seedBody(t);
    const other = await seedBody(t, 'Lake Sunapee');
    const lastWinter = await pin(sam.as, lake, 0);
    const elsewhere = await pin(sam.as, other, 0);
    for (const id of [lastWinter, elsewhere]) {
      await mod.as.mutation(api.moderation.setModerationStatus, {
        targetType: 'hazard',
        targetId: id,
        status: 'hidden',
        reason: 'x',
      });
    }
    await t.run((ctx) =>
      ctx.db.patch(lastWinter, { firstReportedAt: seasonStartMs(SEASON) - 60_000 }),
    );
    expect((await list(mod.as, lake)).rows).toEqual([]);
    expect((await list(mod.as, lake, SEASON - 1)).rows.map((r) => r.hazardId)).toEqual([
      lastWinter,
    ]);
    expect((await list(mod.as, other)).rows.map((r) => r.hazardId)).toEqual([elsewhere]);
  });

  test('a moderator’s own pin is never theirs to restore; a skater reads nothing', async () => {
    const t = convexTest(schema, modules);
    const avery = await seedUser(t, 'avery', 'moderator');
    const blake = await seedUser(t, 'blake', 'moderator');
    const lake = await seedBody(t);
    const own = await pin(avery.as, lake, 0);
    await blake.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: own,
      status: 'hidden',
      reason: 'x',
    });
    const [row] = (await list(avery.as, lake)).rows;
    expect(row?.restore.ok).toBe(false);
    const sam = await seedUser(t, 'sam');
    await expect(list(sam.as, lake)).rejects.toThrow();
  });

  test('a takedown from before the verdicts were kept still names its decision from History', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'avery', 'moderator');
    const sam = await seedUser(t, 'sam');
    const lake = await seedBody(t);
    const id = await pin(sam.as, lake, 0);
    await mod.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: id,
      status: 'removed',
      reason: 'Old removal',
    });
    await t.run(async (ctx) => {
      for (const v of await ctx.db.query('contentVerdicts').collect()) await ctx.db.delete(v._id);
    });
    const [row] = (await list(mod.as, lake)).rows;
    expect(row?.decision).toMatchObject({
      kind: 'removed',
      by: { name: 'avery' },
      reason: 'Old removal',
    });
    // Hidden with no audit row at all: the kind, and nothing said of who or when.
    await t.run(async (ctx) => {
      for (const a of await ctx.db.query('moderationActions').collect()) await ctx.db.delete(a._id);
    });
    expect((await list(mod.as, lake)).rows[0]?.decision).toEqual({
      kind: 'removed',
      at: null,
      by: null,
      reason: null,
    });
  });

  test(`at most ${TAKEN_DOWN_CAP} pins, said capped past them`, async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'avery', 'moderator');
    const sam = await seedUser(t, 'sam');
    const lake = await seedBody(t);
    const ids: Id<'hazards'>[] = [];
    for (let k = 0; k < TAKEN_DOWN_CAP + 2; k++) ids.push(await pin(sam.as, lake, k * 300));
    await t.run(async (ctx) => {
      for (const [k, id] of ids.entries()) {
        // Alternately hidden and removed: the two ranges interleave.
        await ctx.db.patch(id, {
          moderationStatus: k % 2 === 0 ? 'hidden' : 'removed',
          firstReportedAt: Date.now() - (ids.length - k) * 60_000,
        });
      }
    });
    const got = await list(mod.as, lake);
    expect(got.capped).toBe(true);
    expect(got.rows.map((r) => r.hazardId)).toEqual(ids.slice().reverse().slice(0, TAKEN_DOWN_CAP));
  });

  test('heavy pins: the list stops at what its budget reads, newest first, said capped', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'avery', 'moderator');
    const sam = await seedUser(t, 'sam');
    const lake = await seedBody(t);
    const ring = (k: number) =>
      Array.from({ length: 7_500 }, (_, j) => [0.4 + k * 1e-3 + j * 1e-8, 0.5 + j * 1e-8]);
    const heavy = {
      type: 'MultiPolygon' as const,
      coordinates: [0, 1, 2, 3, 4, 5].map((k) => [[...ring(k), ring(k)[0] as number[]]]),
    };
    const ids: Id<'hazards'>[] = [];
    for (let k = 0; k < 14; k++) ids.push(await pin(sam.as, lake, k * 300));
    await t.run(async (ctx) => {
      for (const [k, id] of ids.entries()) {
        await ctx.db.patch(id, {
          moderationStatus: k % 2 === 0 ? 'hidden' : 'removed',
          clippedFootprint: heavy,
          firstReportedAt: Date.now() - (ids.length - k) * 60_000,
        });
      }
    });
    const weight = await t.run(async (ctx) =>
      getDocumentSize((await ctx.db.get(ids[0] as Id<'hazards'>)) as never),
    );
    expect(weight).toBeGreaterThan(850_000);
    const got = await list(mod.as, lake);
    expect(got.capped).toBe(true);
    expect(got.rows.length).toBeGreaterThan(0);
    expect(got.rows.length).toBeLessThan(ids.length);
    // The newest, in order, with none skipped.
    expect(got.rows.map((r) => r.hazardId)).toEqual(
      ids.slice().reverse().slice(0, got.rows.length),
    );
  });
});

describe('mergedNewestFirst', () => {
  const row = (at: number, ct = at) =>
    ({ firstReportedAt: at, _creationTime: ct }) as Doc<'hazards'>;

  test('two ended ranges: every row, newest first', () => {
    expect(
      mergedNewestFirst(
        [
          { rows: [row(5), row(1)], ended: true },
          { rows: [row(4), row(3)], ended: true },
        ],
        10,
      ),
    ).toEqual({ rows: [row(5), row(4), row(3), row(1)], capped: false });
  });

  test('a range that stopped short: nothing older than its last row, said capped', () => {
    expect(
      mergedNewestFirst(
        [
          { rows: [row(9), row(6)], ended: false },
          { rows: [row(8), row(2)], ended: true },
        ],
        10,
      ),
    ).toEqual({ rows: [row(9), row(8), row(6)], capped: true });
  });

  test('a tie on the day goes by creation time, as the index does', () => {
    expect(
      mergedNewestFirst(
        [
          { rows: [row(5, 1)], ended: true },
          { rows: [row(5, 2)], ended: true },
        ],
        10,
      ).rows,
    ).toEqual([row(5, 2), row(5, 1)]);
  });

  test('past the cap: the newest, said capped', () => {
    expect(mergedNewestFirst([{ rows: [row(3), row(2), row(1)], ended: true }], 2)).toEqual({
      rows: [row(3), row(2)],
      capped: true,
    });
  });

  test('a range that stopped before its first row lists nothing, said capped', () => {
    expect(
      mergedNewestFirst(
        [
          { rows: [], ended: false },
          { rows: [row(1)], ended: true },
        ],
        10,
      ),
    ).toEqual({ rows: [], capped: true });
  });
});
