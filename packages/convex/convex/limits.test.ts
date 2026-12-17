/**
 * **The per-person limits and the daily ceilings, through the functions they guard** (B07-2). The
 * window math is core's (`rateLimits.test.ts`, property-tested); here each limited write is refused
 * at its limit with nothing written, a retry of the same write counts once, staff are never counted,
 * the ceilings refuse a person's call and alert staff once a day, and the prune clears emptied rows.
 * The action-side limits (weather, geocoding, Google Photos, Strava, group replies) are tested beside
 * their own fixtures in those functions' suites.
 */

import {
  CEILINGS,
  LIMIT_REFUSAL_CODE,
  LIMITS,
  type LimitAction,
  SIGHTINGS,
  type Sighting,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { HAZARD_MAX_PER_REPORT } from './hazards';
import { recordApiCall } from './lib/apiMeter';
import { PERSON_LIMITS_PAGE } from './limits';
import { profileFor } from './limits.testing';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

const T0 = Date.UTC(2027, 0, 12, 15);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

beforeEach(() => {
  // Fake timers keep each scheduled job (an isochrone, an export build) from running on its own.
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type T = ReturnType<typeof convexTest>;

async function person(t: T, subject: string, role: 'member' | 'moderator' | 'admin' = 'member') {
  const id = await profileFor(t, subject, role);
  return { id, as: t.withIdentity({ subject }) };
}

/** `n` acts of `action` already counted for `profileId`, all inside the last half of its window. */
async function counted(t: T, profileId: Id<'profiles'>, action: LimitAction, n: number) {
  const step = Math.min(MINUTE, Math.floor(LIMITS[action].windowMs / (2 * Math.max(n, 1))));
  const stamps = Array.from({ length: n }, (_, i) => T0 - (n - i) * step);
  await t.run((ctx) =>
    ctx.db.insert('personLimits', {
      profileId,
      action,
      stamps,
      expiresAt: (stamps[stamps.length - 1] ?? T0) + LIMITS[action].windowMs,
    }),
  );
}

async function stampsOf(t: T, profileId: Id<'profiles'>, action: LimitAction) {
  const rows = await t.run((ctx) => ctx.db.query('personLimits').collect());
  return rows.find((r) => r.profileId === profileId && r.action === action)?.stamps ?? [];
}

/** The data of the `ConvexError` `p` rejects with. */
async function refusalOf(p: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await p;
  } catch (e) {
    const data = (e as { data?: unknown }).data;
    if (data !== null && typeof data === 'object') return data as Record<string, unknown>;
    throw e;
  }
  throw new Error('expected a refusal');
}

async function seedBody(t: T): Promise<Id<'waterBodies'>> {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      source: 'osm',
      name: 'Lake Morey',
      searchText: 'Lake Morey',
      type: 'lakePond',
      polygon: {
        type: 'Polygon',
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
      dedupStatus: 'clean',
      createdAt: T0,
    }),
  );
}

/** The id of a lake that is no longer there. */
async function seedGone(t: T): Promise<Id<'waterBodies'>> {
  const id = await seedBody(t);
  await t.run((ctx) => ctx.db.delete(id));
  return id;
}

async function meterAt(t: T, provider: string, count: number) {
  await t.run((ctx) =>
    ctx.db.insert('externalApiCalls', {
      provider,
      dayMs: Math.floor(T0 / DAY) * DAY,
      calls: count,
      weightedCalls: count,
      updatedAt: T0,
    }),
  );
}

async function scheduledNames(t: T): Promise<string[]> {
  return t.run(async (ctx) =>
    (await ctx.db.system.query('_scheduled_functions').collect()).map((j) => j.name),
  );
}

const SQUARE = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [0.2, 0.2],
      [0.2, 0.4],
      [0.4, 0.4],
      [0.4, 0.2],
      [0.2, 0.2],
    ],
  ],
};

const REPORT = { suitability: 'experienced_only' as const, surfaceTags: ['glass' as const] };

// ── The limiter itself ──────────────────────────────────────────────────────────────────────────

describe('the action-side take (`limits.take`)', () => {
  test('counts to the limit, then refuses with when to come back, writing nothing', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    for (let i = 0; i < LIMITS.comment.max; i++) {
      vi.setSystemTime(T0 + i * 1000);
      expect(await skater.as.mutation(internal.limits.take, { action: 'comment' })).toBeNull();
    }
    vi.setSystemTime(T0 + 10 * MINUTE);
    const refusal = await skater.as.mutation(internal.limits.take, { action: 'comment' });
    expect(refusal).toMatchObject({
      code: LIMIT_REFUSAL_CODE,
      limit: 'comment',
      retryAt: T0 + HOUR,
    });
    expect(refusal?.message).toMatch(/in about 50 minutes/);
    expect(await stampsOf(t, skater.id, 'comment')).toHaveLength(LIMITS.comment.max);
    // The first act leaves its window, and there is room for one more.
    vi.setSystemTime(T0 + HOUR);
    expect(await skater.as.mutation(internal.limits.take, { action: 'comment' })).toBeNull();
  });

  test('a cost is counted whole or not at all', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    await counted(t, skater.id, 'report', LIMITS.report.max - 2);
    expect(
      await skater.as.mutation(internal.limits.take, { action: 'report', cost: 3 }),
    ).toMatchObject({ code: LIMIT_REFUSAL_CODE, limit: 'report' });
    expect(await stampsOf(t, skater.id, 'report')).toHaveLength(LIMITS.report.max - 2);
    expect(
      await skater.as.mutation(internal.limits.take, { action: 'report', cost: 2 }),
    ).toBeNull();
    expect(await stampsOf(t, skater.id, 'report')).toHaveLength(LIMITS.report.max);
  });

  test('staff are never counted, and never refused', async () => {
    const t = convexTest(schema, modules);
    for (const role of ['moderator', 'admin'] as const) {
      const staff = await person(t, role, role);
      for (let i = 0; i <= LIMITS.dataExport.max + 2; i++) {
        expect(await staff.as.mutation(internal.limits.take, { action: 'dataExport' })).toBeNull();
      }
    }
    expect(await t.run((ctx) => ctx.db.query('personLimits').collect())).toEqual([]);
  });

  test('counts a suspended person too; an identity with no profile is refused', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    await t.run((ctx) =>
      ctx.db.patch(skater.id, { status: 'suspended', suspendedUntil: T0 + DAY }),
    );
    expect(await skater.as.mutation(internal.limits.take, { action: 'weatherMiss' })).toBeNull();
    expect(await stampsOf(t, skater.id, 'weatherMiss')).toHaveLength(1);
    await expect(
      t
        .withIdentity({ subject: 'nobody' })
        .mutation(internal.limits.take, { action: 'weatherMiss' }),
    ).rejects.toThrow(/Not authenticated/);
  });
});

// ── The limited writes ──────────────────────────────────────────────────────────────────────────

describe('Reports: counted as reports, whichever way they are posted', () => {
  test('a refused post writes nothing; a retry of a posted one is free; a Post costs its reports', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    const waterBodyId = await seedBody(t);
    await counted(t, skater.id, 'report', LIMITS.report.max - 2);

    const args = { ...REPORT, waterBodyId, skateEndTime: T0 - HOUR, idempotencyKey: 'r-1' };
    const first = await skater.as.mutation(api.reports.create, args);
    // The phone's resend of the same sheet: its key replays the first answer, uncounted.
    expect(await skater.as.mutation(api.reports.create, args)).toEqual(first);
    expect(await stampsOf(t, skater.id, 'report')).toHaveLength(LIMITS.report.max - 1);

    // A Post of two Reports costs two, and one is left: refused whole.
    const refused = await refusalOf(
      skater.as.mutation(api.posts.create, {
        idempotencyKey: 'post-2',
        reports: [
          { ...REPORT, waterBodyId, skateEndTime: T0 - 2 * HOUR },
          { ...REPORT, waterBodyId, skateEndTime: T0 - 3 * HOUR },
        ],
      }),
    );
    expect(refused).toMatchObject({ code: LIMIT_REFUSAL_CODE, limit: 'report' });
    expect(String(refused.message)).toMatch(/Your post is kept/);
    expect(await t.run((ctx) => ctx.db.query('posts').collect())).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query('reports').collect())).toHaveLength(1);

    await skater.as.mutation(api.posts.create, {
      idempotencyKey: 'post-3',
      reports: [{ ...REPORT, waterBodyId, skateEndTime: T0 - 2 * HOUR }],
    });
    expect(
      await refusalOf(skater.as.mutation(api.reports.create, { ...args, idempotencyKey: 'r-4' })),
    ).toMatchObject({ code: LIMIT_REFUSAL_CODE, limit: 'report' });
    expect(await t.run((ctx) => ctx.db.query('reports').collect())).toHaveLength(2);
  });

  test('a post that files a hazard is counted and never refused (D3)', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    const waterBodyId = await seedBody(t);
    await counted(t, skater.id, 'report', LIMITS.report.max);
    const at = (n: number) => ({ ...REPORT, waterBodyId, skateEndTime: T0 - n * HOUR });

    // A plain one is refused at the line…
    expect(
      await refusalOf(
        skater.as.mutation(api.reports.create, { ...at(1), idempotencyKey: 'plain' }),
      ),
    ).toMatchObject({ limit: 'report' });
    // …one with a drawn hazard, one with a sighting that pins one, and a Post holding either, post.
    await skater.as.mutation(api.reports.create, {
      ...at(1),
      hazards: [{ type: 'open_water', geometryKind: 'polygon', geometry: SQUARE }],
    });
    await skater.as.mutation(api.reports.create, {
      ...at(2),
      observedFrom: 'on_ice',
      sightings: [{ type: 'open', where: { sector: 'S' } }],
    });
    await skater.as.mutation(api.posts.create, {
      idempotencyKey: 'mixed',
      reports: [
        at(3),
        { ...at(4), observedFrom: 'on_ice', sightings: [{ type: 'open', where: { sector: 'N' } }] },
      ],
    });
    expect(await t.run((ctx) => ctx.db.query('reports').collect())).toHaveLength(4);
    // Each counted, the list kept to the line's length, so the next plain one waits as long as the
    // newest acts say.
    const stamps = await stampsOf(t, skater.id, 'report');
    expect(stamps).toHaveLength(LIMITS.report.max);
    expect(stamps.slice(-4).every((ms: number) => ms >= T0)).toBe(true);
    expect(stamps.filter((ms: number) => ms >= T0)).toHaveLength(4);
    // A sighting with no place pins nothing, so it is a plain report.
    expect(
      await refusalOf(
        skater.as.mutation(api.reports.create, {
          ...at(5),
          observedFrom: 'shore',
          sightings: [{ type: 'open' }],
        }),
      ),
    ).toMatchObject({ limit: 'report' });
  });

  test('only what was really filed counts: an id that attaches nothing is no way past the limit', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    const other = await person(t, 'other');
    const waterBodyId = await seedBody(t);
    const elsewhere = await seedBody(t);
    const pin = (body: Id<'waterBodies'>, lng: number) => ({
      waterBodyId: body,
      type: 'open_water' as const,
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [lng, 0.3] },
      radiusMeters: 40,
    });
    const theirs = await other.as.mutation(api.hazards.create, pin(waterBodyId, 0.3));
    const onAnotherLake = await skater.as.mutation(api.hazards.create, pin(elsewhere, 0.5));
    const mine = await skater.as.mutation(api.hazards.create, pin(waterBodyId, 0.7));
    const at = (n: number) => ({ ...REPORT, waterBodyId, skateEndTime: T0 - n * HOUR });
    // One short of the line; bundling `mine` files a hazard, so it is counted, and the line is reached.
    await counted(t, skater.id, 'report', LIMITS.report.max - 1);
    await skater.as.mutation(api.reports.create, { ...at(1), attachHazardIds: [mine] });
    expect(await stampsOf(t, skater.id, 'report')).toHaveLength(LIMITS.report.max);
    const reportsBefore = (await t.run((ctx) => ctx.db.query('reports').collect())).length;

    for (const [label, ids] of [
      ['someone else’s', [theirs]],
      ['on another lake', [onAnotherLake]],
      ['already bundled', [mine]],
    ] as const) {
      const refused = await refusalOf(
        skater.as.mutation(api.posts.create, {
          idempotencyKey: `attach-${label}`,
          reports: Array.from({ length: 3 }, (_, i) => ({
            ...at(i + 2),
            attachHazardIds: [...ids],
          })),
        }),
      );
      expect(refused, label).toMatchObject({ code: LIMIT_REFUSAL_CODE, limit: 'report' });
    }
    // A located sighting that pins nothing is plain too: here the report's hazard budget is spent
    // on ids that attach nothing, so the sighting the client reads as a pin derives none.
    expect(
      await refusalOf(
        skater.as.mutation(api.reports.create, {
          ...at(5),
          observedFrom: 'on_ice',
          sightings: [{ type: 'open', where: { sector: 'S' } }],
          attachHazardIds: Array.from({ length: HAZARD_MAX_PER_REPORT }, () => theirs),
        }),
      ),
    ).toMatchObject({ limit: 'report' });
    // Nothing written by any of them: the members rolled back with the refusal.
    expect(await t.run((ctx) => ctx.db.query('reports').collect())).toHaveLength(reportsBefore);
    expect((await t.run((ctx) => ctx.db.get(theirs)))?.originReportId).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(onAnotherLake)))?.originReportId).toBeUndefined();
    expect(await stampsOf(t, skater.id, 'report')).toHaveLength(LIMITS.report.max);
    // The author's own unbundled pin on this lake is a hazard really filed: counted, never refused.
    const fresh = await skater.as.mutation(api.hazards.create, pin(waterBodyId, 0.9));
    await skater.as.mutation(api.reports.create, { ...at(6), attachHazardIds: [fresh] });
    expect((await t.run((ctx) => ctx.db.get(fresh)))?.originReportId).toBeDefined();
  });

  test('an author whose hazards are restricted gets no way around the limit', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    await t.run((ctx) => ctx.db.patch(skater.id, { canPostHazards: false }));
    const waterBodyId = await seedBody(t);
    await counted(t, skater.id, 'report', LIMITS.report.max);
    expect(
      await refusalOf(
        skater.as.mutation(api.reports.create, {
          ...REPORT,
          waterBodyId,
          skateEndTime: T0 - HOUR,
          observedFrom: 'on_ice',
          sightings: [{ type: 'open', where: { sector: 'S' } }],
        }),
      ),
    ).toMatchObject({ limit: 'report' });
  });

  test('a post that cannot file a hazard is decided before anything is written', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    const waterBodyId = await seedBody(t);
    await counted(t, skater.id, 'report', LIMITS.report.max);
    // Nothing in it could pin, and its second Report names a lake that is not there: the late
    // check would have met the missing lake first, after writing the first Report. Decided early,
    // the limit answers, and no member was ever looked at.
    const refused = await refusalOf(
      skater.as.mutation(api.posts.create, {
        idempotencyKey: 'early',
        reports: [
          {
            ...REPORT,
            waterBodyId,
            skateEndTime: T0 - HOUR,
            observedFrom: 'shore',
            // A sighting with no place, and skim seen near shore (a place no pin can take).
            sightings: [{ type: 'open' }, { type: 'skim', where: { sector: 'near_shore' } }],
          },
          { ...REPORT, waterBodyId: await seedGone(t), skateEndTime: T0 - 2 * HOUR },
        ],
      }),
    );
    expect(refused).toMatchObject({ code: LIMIT_REFUSAL_CODE, limit: 'report' });
    expect(await t.run((ctx) => ctx.db.query('posts').collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query('reports').collect())).toHaveLength(0);
    expect(await stampsOf(t, skater.id, 'report')).toHaveLength(LIMITS.report.max);

    // Under the limit it is counted once, early, not again after the members are written.
    const under = await person(t, 'under');
    await under.as.mutation(api.posts.create, {
      idempotencyKey: 'counted-once',
      reports: [
        { ...REPORT, waterBodyId, skateEndTime: T0 - HOUR },
        { ...REPORT, waterBodyId, skateEndTime: T0 - 2 * HOUR },
      ],
    });
    expect(await stampsOf(t, under.id, 'report')).toHaveLength(2);
  });

  test('the early check never refuses a post the late check would let through (property)', async () => {
    type Where = 'none' | 'wedge' | 'nearShore' | 'tap' | 'extent';
    type Attach = 'none' | 'own' | 'theirs' | 'otherLake';
    type Spec = {
      restricted: boolean;
      reports: { drawn: boolean; attach: Attach; sightings: { type: Sighting; where: Where }[] }[];
    };
    const whereOf = (w: Where) =>
      w === 'none'
        ? {}
        : {
            where:
              w === 'wedge'
                ? { sector: 'N' as const }
                : w === 'nearShore'
                  ? { sector: 'near_shore' as const }
                  : w === 'extent'
                    ? { extent: 'patches' as const }
                    : { point: { coord: { lat: 0.6, lng: 0.6 }, radiusMeters: 30 } },
          };
    const spec = fc.record({
      // Weighted toward the posts the early check is about: no pin drawn, no id to bundle.
      restricted: fc.constantFrom(false, false, false, true),
      reports: fc.array(
        fc.record({
          drawn: fc.constantFrom(false, false, false, false, true),
          attach: fc.constantFrom<Attach>('none', 'none', 'none', 'own', 'theirs', 'otherLake'),
          sightings: fc.array(
            fc.record({
              type: fc.constantFrom(...SIGHTINGS),
              where: fc.constantFrom<Where>('none', 'wedge', 'nearShore', 'tap', 'extent'),
            }),
            { maxLength: 3 },
          ),
        }),
        { minLength: 1, maxLength: 2 },
      ),
    });
    /** Posts `s` for a fresh skater with `alreadyCounted` reports today, on a fresh world. */
    async function outcome(s: Spec, alreadyCounted: number) {
      const t = convexTest(schema, modules);
      const skater = await person(t, 'skater');
      const other = await person(t, 'other');
      const waterBodyId = await seedBody(t);
      const elsewhere = await seedBody(t);
      const pin = (body: Id<'waterBodies'>, lng: number) => ({
        waterBodyId: body,
        type: 'open_water' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point' as const, coordinates: [lng, 0.3] },
        radiusMeters: 40,
      });
      const ids = {
        own: await skater.as.mutation(api.hazards.create, pin(waterBodyId, 0.7)),
        theirs: await other.as.mutation(api.hazards.create, pin(waterBodyId, 0.3)),
        otherLake: await skater.as.mutation(api.hazards.create, pin(elsewhere, 0.5)),
      };
      if (s.restricted) await t.run((ctx) => ctx.db.patch(skater.id, { canPostHazards: false }));
      await counted(t, skater.id, 'report', alreadyCounted);
      const reports = s.reports.map((r, i) => ({
        ...REPORT,
        waterBodyId,
        skateEndTime: T0 - (i + 1) * HOUR,
        observedFrom: 'shore' as const,
        sightings: r.sightings.map((x) => ({ type: x.type, ...whereOf(x.where) })),
        ...(r.drawn
          ? {
              hazards: [
                { type: 'thin_ice' as const, geometryKind: 'polygon' as const, geometry: SQUARE },
              ],
            }
          : {}),
        ...(r.attach !== 'none' ? { attachHazardIds: [ids[r.attach]] } : {}),
      }));
      try {
        await skater.as.mutation(api.posts.create, { idempotencyKey: 'p', reports });
      } catch (e) {
        const data = (e as { data?: { code?: unknown } }).data;
        return data?.code === LIMIT_REFUSAL_CODE ? 'limited' : 'other';
      }
      const written = await t.run((ctx) => ctx.db.query('reports').collect());
      return written.some((r) => r.hazardIdsCreated.length > 0) ? 'filed' : 'plain';
    }
    await fc.assert(
      fc.asyncProperty(spec, async (s) => {
        const free = await outcome(s, 0);
        if (free === 'other') return; // refused for its own reasons (a restricted author's pin)
        expect(free).not.toBe('limited');
        // At the line, the late check lets through exactly the posts that filed a hazard; the early
        // check must refuse none of them, and the late check still refuses the rest.
        expect(await outcome(s, LIMITS.report.max)).toBe(free === 'filed' ? 'filed' : 'limited');
      }),
      { numRuns: 100 },
    );
  });

  test('for any limiter state, a post with a hazard lands (property, D3)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: 2 * DAY }), { maxLength: LIMITS.report.max + 5 }),
        fc.integer({ min: 1, max: 3 }),
        async (ages, reports) => {
          const t = convexTest(schema, modules);
          const skater = await person(t, 'skater');
          const waterBodyId = await seedBody(t);
          const stamps = ages.map((age) => T0 - age).sort((a, b) => a - b);
          await t.run((ctx) =>
            ctx.db.insert('personLimits', {
              profileId: skater.id,
              action: 'report',
              stamps,
              expiresAt: (stamps[stamps.length - 1] ?? T0) + DAY,
            }),
          );
          await skater.as.mutation(api.posts.create, {
            idempotencyKey: 'hazard-post',
            reports: Array.from({ length: reports }, (_, i) => ({
              ...REPORT,
              waterBodyId,
              skateEndTime: T0 - (i + 1) * HOUR,
              ...(i === 0
                ? {
                    hazards: [
                      {
                        type: 'open_water' as const,
                        geometryKind: 'polygon' as const,
                        geometry: SQUARE,
                      },
                    ],
                  }
                : {}),
            })),
          });
          expect(await t.run((ctx) => ctx.db.query('reports').collect())).toHaveLength(reports);
          expect((await stampsOf(t, skater.id, 'report')).length).toBeLessThanOrEqual(
            LIMITS.report.max,
          );
        },
      ),
      { numRuns: 20 },
    );
  });

  test('staff post past any limit', async () => {
    const t = convexTest(schema, modules);
    const mod = await person(t, 'mod', 'moderator');
    const waterBodyId = await seedBody(t);
    await counted(t, mod.id, 'report', LIMITS.report.max);
    await mod.as.mutation(api.reports.create, { ...REPORT, waterBodyId, skateEndTime: T0 - HOUR });
    expect(await t.run((ctx) => ctx.db.query('reports').collect())).toHaveLength(1);
  });
});

describe('photo uploads, comments, flags and exports', () => {
  test('an upload address is the photo limit’s; staff are not counted', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    const mod = await person(t, 'mod', 'moderator');
    await counted(t, skater.id, 'photoUpload', LIMITS.photoUpload.max - 1);
    await counted(t, mod.id, 'photoUpload', LIMITS.photoUpload.max);
    expect(typeof (await skater.as.mutation(api.photos.generateUploadUrl, {}))).toBe('string');
    expect(await refusalOf(skater.as.mutation(api.photos.generateUploadUrl, {}))).toMatchObject({
      code: LIMIT_REFUSAL_CODE,
      limit: 'photoUpload',
    });
    expect(typeof (await mod.as.mutation(api.photos.generateUploadUrl, {}))).toBe('string');
    // A hazard's photo counts apart (D3): the other photos spent never stand in front of it.
    expect(
      typeof (await skater.as.mutation(api.photos.generateUploadUrl, { purpose: 'hazard' })),
    ).toBe('string');
    expect(await stampsOf(t, skater.id, 'hazardPhotoUpload')).toHaveLength(1);
  });

  test('a comment past the limit is refused before it is written', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    const waterBodyId = await seedBody(t);
    const reportId = await skater.as.mutation(api.reports.create, {
      ...REPORT,
      waterBodyId,
      skateEndTime: T0 - HOUR,
    });
    await counted(t, skater.id, 'comment', LIMITS.comment.max - 1);
    await skater.as.mutation(api.comments.create, { reportId, body: 'Glass by the beach.' });
    expect(
      await refusalOf(skater.as.mutation(api.comments.create, { reportId, body: 'And again.' })),
    ).toMatchObject({ code: LIMIT_REFUSAL_CODE, limit: 'comment' });
    expect(await t.run((ctx) => ctx.db.query('comments').collect())).toHaveLength(1);
  });

  test('a repeat flag of the same thing is free; a new one past the limit is refused', async () => {
    const t = convexTest(schema, modules);
    const author = await person(t, 'author');
    const skater = await person(t, 'skater');
    const waterBodyId = await seedBody(t);
    const [a, b] = [
      await author.as.mutation(api.reports.create, {
        ...REPORT,
        waterBodyId,
        skateEndTime: T0 - HOUR,
      }),
      await author.as.mutation(api.reports.create, {
        ...REPORT,
        waterBodyId,
        skateEndTime: T0 - 2 * HOUR,
      }),
    ];
    await counted(t, skater.id, 'flag', LIMITS.flag.max - 1);
    const flag = (targetId: string) =>
      skater.as.mutation(api.contentFlags.flag, {
        targetType: 'report',
        targetId,
        reason: 'spam',
      });
    const first = await flag(a as string);
    expect(await flag(a as string)).toEqual(first);
    expect(await refusalOf(flag(b as string))).toMatchObject({
      code: LIMIT_REFUSAL_CODE,
      limit: 'flag',
    });
    expect(await t.run((ctx) => ctx.db.query('contentFlags').collect())).toHaveLength(1);
  });

  test('an export a day; asking again while one builds is the same export, free', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    const first = await skater.as.mutation(api.dataExport.requestExport, {});
    expect(await skater.as.mutation(api.dataExport.requestExport, {})).toEqual(first);
    await t.run((ctx) => ctx.db.patch(first, { status: 'ready' }));
    vi.setSystemTime(T0 + 2 * HOUR);
    const refused = await refusalOf(skater.as.mutation(api.dataExport.requestExport, {}));
    expect(refused).toMatchObject({ limit: 'dataExport', retryAt: T0 + DAY });
    expect(String(refused.message)).toMatch(/in about 22 hours/);
    expect(await t.run((ctx) => ctx.db.query('dataExports').collect())).toHaveLength(1);
  });
});

describe('an export that failed', () => {
  test('gives its count back, so asking again is free; a delivered one waits', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    const first = await skater.as.mutation(api.dataExport.requestExport, {});
    expect(await stampsOf(t, skater.id, 'dataExport')).toHaveLength(1);
    await t.mutation(internal.dataExport.finishExport, {
      exportId: first,
      userId: skater.id,
      error: 'boom',
    });
    expect(await stampsOf(t, skater.id, 'dataExport')).toHaveLength(0);
    // A late second failure on the same row gives nothing more back.
    await t.mutation(internal.dataExport.finishExport, {
      exportId: first,
      userId: skater.id,
      error: 'boom again',
    });
    const second = await skater.as.mutation(api.dataExport.requestExport, {});
    expect(second).not.toEqual(first);
    expect(await stampsOf(t, skater.id, 'dataExport')).toHaveLength(1);
    await t.mutation(internal.dataExport.finishExport, {
      exportId: second,
      userId: skater.id,
      storageId: 'kg2bundle',
      sizeBytes: 10,
      photoCount: 0,
      omittedPhotoCount: 0,
    });
    expect(await refusalOf(skater.as.mutation(api.dataExport.requestExport, {}))).toMatchObject({
      limit: 'dataExport',
    });
  });

  test('stays free once its row is swept', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    const first = await skater.as.mutation(api.dataExport.requestExport, {});
    await t.mutation(internal.dataExport.finishExport, {
      exportId: first,
      userId: skater.id,
      error: 'boom',
    });
    await t.run((ctx) => ctx.db.delete(first));
    await skater.as.mutation(api.dataExport.requestExport, {});
    expect(await stampsOf(t, skater.id, 'dataExport')).toHaveLength(1);
  });
});

describe('a home or travel base: the person’s limit and the ORS ceiling', () => {
  test('a new place counts; clearing one never does, and is never refused', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    await counted(t, skater.id, 'baseChange', LIMITS.baseChange.max - 1);
    await skater.as.mutation(api.profiles.setHome, { homeCoord: { lat: 43.7, lng: -72.3 } });
    expect(
      await refusalOf(
        skater.as.mutation(api.profiles.setHome, { homeCoord: { lat: 43.8, lng: -72.3 } }),
      ),
    ).toMatchObject({ limit: 'baseChange' });
    expect(
      await refusalOf(
        skater.as.mutation(api.profiles.setTravelBase, {
          lat: 44,
          lng: -72,
          until: T0 + DAY,
        }),
      ),
    ).toMatchObject({ limit: 'baseChange' });
    await skater.as.mutation(api.profiles.setHome, {});
    await skater.as.mutation(api.profiles.clearTravelBase, {});
    expect((await t.run((ctx) => ctx.db.get(skater.id)))?.homeCoord).toBeUndefined();
  });

  test('clearing a home under a travel base asks ORS for nothing', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    await skater.as.mutation(api.profiles.setTravelBase, { lat: 44, lng: -72, until: T0 + DAY });
    const before = (await scheduledNames(t)).filter((n) => n === 'isochrones:recompute').length;
    for (let i = 0; i < 3; i++) await skater.as.mutation(api.profiles.setHome, {});
    expect((await scheduledNames(t)).filter((n) => n === 'isochrones:recompute')).toHaveLength(
      before,
    );
  });

  test('past the day’s ORS ceiling a new place waits for tomorrow, and nothing is counted', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    await meterAt(t, 'ors', CEILINGS.ors);
    const refused = await refusalOf(
      skater.as.mutation(api.profiles.setHome, { homeCoord: { lat: 43.7, lng: -72.3 } }),
    );
    expect(refused).toMatchObject({
      code: LIMIT_REFUSAL_CODE,
      limit: 'ors',
      retryAt: Math.floor(T0 / DAY) * DAY + DAY,
    });
    expect(await stampsOf(t, skater.id, 'baseChange')).toEqual([]);
    // Staff too: a ceiling is the service's, not the person's.
    const mod = await person(t, 'mod', 'moderator');
    expect(
      await refusalOf(
        mod.as.mutation(api.profiles.setTravelBase, { lat: 44, lng: -72, until: T0 + DAY }),
      ),
    ).toMatchObject({ limit: 'ors' });
  });
});

describe('the proposed limits on the mutation side', () => {
  test('a lake ask past the day’s asks is refused, the open-ask caps aside', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    const waterBodyId = await seedBody(t);
    await counted(t, skater.id, 'corpusRequest', LIMITS.corpusRequest.max);
    expect(
      await refusalOf(
        skater.as.mutation(api.corpusRequests.create, {
          kind: 'takedown',
          coord: { lat: 0.5, lng: 0.5 },
          waterBodyId,
        }),
      ),
    ).toMatchObject({ limit: 'corpusRequest' });
    // An ask that would be refused anyway still says why, not "try later".
    await expect(
      skater.as.mutation(api.corpusRequests.create, {
        kind: 'activate',
        coord: { lat: 0.5, lng: 0.5 },
        waterBodyId,
      }),
    ).rejects.toThrow('already on the active map');
    expect(await t.run((ctx) => ctx.db.query('waterBodyRequests').collect())).toEqual([]);
  });

  test('a Google Photos pick past the day’s picks is refused before any state is minted', async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv('GOOGLE_PHOTOS_CLIENT_ID', 'gp-client');
    vi.stubEnv('GOOGLE_PHOTOS_CLIENT_SECRET', 'gp-secret');
    vi.stubEnv('WEB_APP_URL', 'https://gli.example/');
    const skater = await person(t, 'skater');
    await counted(t, skater.id, 'googlePhotosPick', LIMITS.googlePhotosPick.max);
    expect(await refusalOf(skater.as.mutation(api.googlePhotos.begin, {}))).toMatchObject({
      limit: 'googlePhotosPick',
    });
    expect(await t.run((ctx) => ctx.db.query('oauthStates').collect())).toEqual([]);
  });
});

// ── The ceilings ────────────────────────────────────────────────────────────────────────────────

describe('a ceiling reached', () => {
  test('alerts staff once, by the call that reaches it, whoever made it', async () => {
    const t = convexTest(schema, modules);
    await meterAt(t, 'geoapify', CEILINGS.geoapify - 2);
    for (let i = 0; i < 4; i++) {
      await t.mutation(internal.geocode.recordGeoapifyCallMutation, { nowMs: T0 + i });
    }
    const alerts = await t.run(async (ctx) =>
      (await ctx.db.system.query('_scheduled_functions').collect()).filter(
        (j) => j.name === 'operatorAlerts:broadcastToStaff',
      ),
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.args[0]).toMatchObject({ kind: 'quotaCeiling', ref: 'ceiling:geoapify' });
  });

  test('a meter with no ceiling (Resend) never alerts, however high it goes', async () => {
    const t = convexTest(schema, modules);
    await meterAt(t, 'resend', 1_000_000);
    await t.run((ctx) => recordApiCall(ctx, 'resend', 1, T0));
    expect(await scheduledNames(t)).not.toContain('operatorAlerts:broadcastToStaff');
  });

  test('a new report’s weather fill is skipped past Open-Meteo’s ceiling', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    const waterBodyId = await seedBody(t);
    const reportId = await skater.as.mutation(api.reports.create, {
      ...REPORT,
      waterBodyId,
      skateEndTime: T0 - HOUR,
    });
    await meterAt(t, 'open-meteo', CEILINGS['open-meteo']);
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await t.action(internal.conditions.autofillConditions, { reportId });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// ── The prune ───────────────────────────────────────────────────────────────────────────────────

describe('the prune of emptied windows', () => {
  test('deletes only rows whose newest act has left its window, a page at a time', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    await t.run(async (ctx) => {
      for (let i = 0; i < PERSON_LIMITS_PAGE + 3; i++) {
        await ctx.db.insert('personLimits', {
          profileId: skater.id,
          action: `old-${i}`,
          stamps: [T0 - 2 * DAY],
          expiresAt: T0 - DAY,
        });
      }
      await ctx.db.insert('personLimits', {
        profileId: skater.id,
        action: 'comment',
        stamps: [T0 - MINUTE],
        expiresAt: T0 - MINUTE + HOUR,
      });
    });
    const first = await t.mutation(internal.limits.pruneExpiredPage, { now: T0 });
    expect(first).toMatchObject({ changed: PERSON_LIMITS_PAGE, full: true });
    const second = await t.mutation(internal.limits.pruneExpiredPage, { now: T0 });
    expect(second).toMatchObject({ changed: 3, full: false, counts: { deleted: 3 } });
    expect(
      (await t.run((ctx) => ctx.db.query('personLimits').collect())).map((r) => r.action),
    ).toEqual(['comment']);
  });

  test('runs as the hourly cron', async () => {
    const t = convexTest(schema, modules);
    const skater = await person(t, 'skater');
    await counted(t, skater.id, 'comment', 1);
    vi.setSystemTime(T0 + 2 * HOUR);
    const { pruned } = await t.mutation(internal.limits.pruneExpired, {});
    expect(pruned).toBe(1);
  });
});
