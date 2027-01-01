import {
  buildReportInput,
  coveredFraction,
  emptyReportForm,
  type HazardShape,
  hazardFootprint,
  LIMITS,
  reportFormFromReport,
  representativePoint,
  sectorFrame,
  sectorPolygons,
  sectorWitness,
} from '@skating/core';
import { defineSchema } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { patchBody } from '../test/bodyFixtures';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { syncReportSubAreas } from './lib/reportSubAreas';
import { createPhotoAs } from './limits.testing';
import { RECENT_COUNTS_MAX_BODIES } from './reports';
import schema from './schema';

/** A signed-in caller with no profile: what an anonymous read meant before reads were gated (B07-2). */
const READER = { subject: 'reader' };

/**
 * The member cards of a Post page (A10 / D186). Every Post here has one Report, so the report-era
 * assertions read exactly as they did against the report feed.
 */
function cards<T>(res: { page: { reports: T[] }[] }): T[] {
  return res.page.flatMap((p) => p.reports);
}

/**
 * D189's minimum set (A10-2: `posts.create` holds every new Report to it, and `reports.create` is
 * that path) in the two values nothing downstream reads — no corroboration, no filter, no card —
 * so a fixture stays about what its test is about.
 */
const OBSERVED = { suitability: 'experienced_only' as const, surfaceTags: ['glass' as const] };

/**
 * Stamp a report into a bay by hand — the row *and* its `reportSubAreas` join row (A09), which is
 * what the bay-scoped read actually serves. A fixture that patched only the row would test a path
 * nothing reads any more.
 */
async function stampInBay(
  t: ReturnType<typeof convexTest>,
  reportId: Id<'reports'>,
  subAreaId: Id<'waterBodySubAreas'>,
) {
  await t.run(async (ctx) => {
    await ctx.db.patch(reportId, { subAreaId });
    const report = await ctx.db.get(reportId);
    if (!report) throw new Error('report vanished');
    await syncReportSubAreas(ctx, report, [subAreaId]);
  });
}

const modules = import.meta.glob('./**/*.*s');

/** The conditions half of a form state, with only the air-temp field filled in. */
const FORM_CONDITIONS = (airTempF: string) => ({
  airTempF,
  windMph: '',
  windDir: '',
  sky: '' as const,
  precip: '' as const,
});

/**
 * **The clock is pinned, because a report now has a season** (A05a/D63).
 *
 * Every read here defaults to `seasonOf(now)`, so a fixture dated January 2026 is in this season when
 * the suite runs in February and in a *hidden* one when it runs in August — a test that passes for
 * seven months and then fails, on a real behavior change, reading as a flake. Pinning `now` inside the
 * same season as `SKATE_TIME` makes these tests about what they are about (pagination, moderation,
 * sub-areas) and leaves the seasonal behavior to the tests that assert it deliberately.
 *
 * Same convention and the same reason as `accountDeletion.test.ts`: once time is semantic, a fixture
 * against a real wall clock is a slow-moving assertion about the day you happened to run it.
 */
const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

function convexTestWithGeo() {
  const t = convexTest(schema, modules);
  return t;
}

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

/** Seed a provisioned profile; `minor` true = an under-18 account (read-only — can't post, D41). */
async function seedUser(t: ReturnType<typeof convexTest>, subject: string, minor = false) {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: minor ? ('private' as const) : ('public' as const),
      notificationPrefs: NOTIF_PREFS,
      // Adult by default; a minor gets a DOB ~16 years ago so `isMinor` is true at test time.
      dateOfBirth: minor ? Date.UTC(new Date().getUTCFullYear() - 16, 0, 1) : Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject });
}

const POLYGON = {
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
};

/** Seed a canonical water body and return its id + centroid. */
async function seedBody(
  t: ReturnType<typeof convexTest>,
  externalId = 'osm/1',
  name = 'Lake Morey',
) {
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm',
        states: ['VT'],
        externalId,
        osmId: externalId,
        name,
        type: 'lakePond',
        polygon: POLYGON,
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        centroid: { lat: 0.5, lng: 0.5 },
        surfaceAreaSqM: 1_000_000,
      },
    ],
  });
  const body = (await t.run((ctx) => ctx.db.query('waterBodies').collect())).find(
    (b) => b.externalId === externalId,
  );
  if (!body) throw new Error('seed failed');
  return { id: body._id, centroid: body.centroid };
}

const SKATE_TIME = Date.UTC(2026, 0, 10);

describe('reports.create', () => {
  test('requires authentication', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    await expect(
      t.mutation(api.reports.create, { ...OBSERVED, waterBodyId: id, skateEndTime: SKATE_TIME }),
    ).rejects.toThrow(/not authenticated/i);
  });

  test('creates a native, visible report and defaults point to the body centroid', async () => {
    const t = convexTestWithGeo();
    const { id, centroid } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');

    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      iceTypes: ['black_ice'],
      notes: '  glassy  ',
    });
    const report = await t.run((ctx) => ctx.db.get(reportId));
    expect(report?.source).toBe('native');
    expect(report?.moderationStatus).toBe('visible');
    expect(report?.point).toEqual(centroid); // no put-in pin → centroid
    expect(report?.notes).toBe('glassy'); // normalized (trimmed)
    expect(report?.reportTime).toBeGreaterThan(0);
  });

  test('stores a fully-populated report (all optional sections)', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const reportId = await asUser.mutation(api.reports.create, {
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      iceTypes: ['black_ice'],
      surfaceTags: ['glass'],
      skateQuality: 'great',
      iceThickness: { readings: [{ valueCm: 12, method: 'measured' }] },
      snowCoverCm: 2,
      conditions: { airTempC: -6, sky: 'clear' },
      notes: 'perfect',
      point: { lat: 0.5, lng: 0.5 },
    });
    const r = await t.run((ctx) => ctx.db.get(reportId));
    expect(r?.skateQuality).toBe('great');
    expect(r?.iceThickness?.readings[0]?.valueCm).toBe(12);
    // The pre-A10 number lands as the D194 depth (`snowCoverCm` is not a stored field any more).
    expect(r?.snow).toEqual({ depthCm: 2 });
    expect(r?.conditions?.source).toBe('user'); // defaulted (D19)
    expect(r?.conditions?.sky).toBe('clear');
  });

  test('stores the A10 sheet fields: located chips, snow facets, a poke, How was it?, provenance', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const reportId = await asUser.mutation(api.reports.create, {
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      skateEndPrecision: 'half_hour',
      observedFrom: 'on_ice',
      iceTypes: [{ type: 'black_ice', where: { sector: 'N', extent: 'mostly' } }, 'shell_ice'],
      surfaceTags: [{ type: 'glass', note: ' except the middle ' }],
      skateQuality: 'great',
      suitability: 'not_for_beginners',
      iceThickness: {
        scope: 'at_spot',
        readings: [
          { method: 'poke', pokeCount: 5, minCm: 7, supportable: true },
          { method: 'estimated', minCm: 10 },
        ],
      },
      snow: { coverage: 'lanes', impediment: 'didnt_matter', plowedPath: false },
    });
    const r = await t.run((ctx) => ctx.db.get(reportId));
    expect(r?.skateEndPrecision).toBe('half_hour');
    expect(r?.observedFrom).toBe('on_ice');
    expect(r?.iceTypes).toEqual([
      { type: 'black_ice', where: { sector: 'N', extent: 'mostly' } },
      { type: 'shell_ice' },
    ]);
    expect(r?.surfaceTags).toEqual([{ type: 'glass', note: 'except the middle' }]);
    expect(r?.suitability).toBe('not_for_beginners');
    expect(r?.iceThickness).toEqual({
      scope: 'at_spot',
      readings: [
        { method: 'poke', pokeCount: 5, minCm: 7, supportable: true },
        { method: 'estimated', minCm: 10 },
      ],
    });
    expect(r?.snow).toEqual({ coverage: 'lanes', impediment: 'didnt_matter', plowedPath: false });
  });

  test('a where may name only a live bay of this body (D193)', async () => {
    const t = convexTestWithGeo();
    const { id: morey } = await seedBody(t, 'osm/1');
    const { id: champlain } = await seedBody(t, 'osm/2');
    const asUser = await seedUser(t, 'clerk_a');
    const bay = async (parent: Id<'waterBodies'>, removed = false) => {
      const authorId = await t.run(async (ctx) => (await ctx.db.query('profiles').first())?._id);
      if (!authorId) throw new Error('seed a profile first');
      return t.run((ctx) =>
        ctx.db.insert('waterBodySubAreas', {
          waterBodyId: parent,
          name: 'Bay',
          searchText: 'bay',
          polygon: POLYGON,
          bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
          centroid: { lat: 0.5, lng: 0.5 },
          surfaceAreaSqM: 100_000,
          displayScore: 1,
          minVisibleZoom: 10,
          createdByUserId: authorId,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          ...(removed ? { removedAt: Date.now() } : {}),
        }),
      );
    };
    const ownBay = await bay(morey);
    const otherBay = await bay(champlain);
    const goneBay = await bay(morey, true);
    const post = (subAreaId: string) =>
      asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: morey,
        skateEndTime: SKATE_TIME,
        iceTypes: [{ type: 'black_ice', where: { subAreaId, sector: 'head' } }],
        iceThickness: { readings: [{ method: 'estimated', minCm: 5, where: { subAreaId } }] },
      });
    await expect(post(otherBay)).rejects.toThrow(/not a bay of this water body/);
    await expect(post(goneBay)).rejects.toThrow(/not a bay of this water body/);
    await expect(post('not-an-id')).rejects.toThrow(/not a bay of this water body/);
    const reportId = await post(ownBay);
    const r = await t.run((ctx) => ctx.db.get(reportId));
    expect(r?.iceTypes[0]?.where?.subAreaId).toBe(ownBay);
  });

  test('a whole-body sighting from the ice is rejected at the trust boundary (D189, D210)', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    await expect(
      asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        observedFrom: 'on_ice',
        sighting: 'open',
      }),
    ).rejects.toThrow(/sighting/);
    // The pre-D210 single sighting still posts from shore, stored as the list.
    const fromShore = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      observedFrom: 'shore',
      sighting: 'open',
    });
    const r = await t.run((ctx) => ctx.db.get(fromShore));
    expect(r?.sightings).toEqual([{ type: 'open' }]);
    expect(r && 'sighting' in r).toBe(false);
    // From the ice, a part of the lake the author saw but did not skate.
    const located = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      observedFrom: 'on_ice',
      sightings: [{ type: 'open', where: { sector: 'S' } }],
    });
    const l = await t.run((ctx) => ctx.db.get(located));
    expect(l?.sightings).toEqual([{ type: 'open', where: { sector: 'S' } }]);
  });

  describe('a located open or skim sighting is a hazard pin too (D210, Greptile P1 on #82)', () => {
    const hazardsOf = (t: ReturnType<typeof convexTest>) =>
      t.run((ctx) => ctx.db.query('hazards').collect());

    test('open water seen at the south end pins open_water over the south of the lake, on the report', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      const asUser = await seedUser(t, 'clerk_a');
      const reportId = await asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        observedFrom: 'on_ice',
        sightings: [
          { type: 'open', where: { sector: 'S' } },
          { type: 'frozen', where: { sector: 'N' } },
        ],
      });
      const hazards = await hazardsOf(t);
      expect(hazards).toHaveLength(1); // frozen over is not a hazard
      expect(hazards[0]).toMatchObject({
        type: 'open_water',
        geometryKind: 'polygon',
        originReportId: reportId,
        description: 'Seen, not skated: Open water, south end',
      });
      const report = await t.run((ctx) => ctx.db.get(reportId));
      expect(report?.hazardIdsCreated).toEqual([hazards[0]?._id]);
    });

    test('a named place with next to no water is pinned as the band it draws as, and the report files', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      const asUser = await seedUser(t, 'clerk_a');
      const { lng, lat } = representativePoint(POLYGON);
      const d = 0.000004; // under half a meter
      const subAreaId = await t.run(async (ctx) => {
        const by = await ctx.db.query('profiles').first();
        return ctx.db.insert('waterBodySubAreas', {
          waterBodyId: id as Id<'waterBodies'>,
          name: 'The Culvert',
          searchText: 'The Culvert',
          centroid: { lat, lng },
          surfaceAreaSqM: 0.2,
          displayScore: 1,
          minVisibleZoom: 10,
          createdByUserId: by?._id as Id<'profiles'>,
          updatedAt: SKATE_TIME,
          createdAt: SKATE_TIME,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [lng, lat],
                [lng + d, lat],
                [lng + d, lat + d],
                [lng, lat],
              ],
            ],
          },
          bbox: { minLat: lat, minLng: lng, maxLat: lat + d, maxLng: lng + d },
        });
      });
      const reportId = await asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        observedFrom: 'on_ice',
        sightings: [{ type: 'open', where: { subAreaId } }],
      });
      const [pin] = await hazardsOf(t);
      expect(pin).toMatchObject({
        type: 'open_water',
        status: 'active',
        geometryKind: 'line',
        bufferMeters: 10,
        originReportId: reportId,
      });
    });

    test('derives nothing for the whole lake, for a restricted poster, or where the author drew all of it', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      const asUser = await seedUser(t, 'clerk_a');
      // From shore, the whole lake still open: the lake's state, not a spot.
      await asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        observedFrom: 'shore',
        sightings: [{ type: 'open' }],
      });
      expect(await hazardsOf(t)).toHaveLength(0);
      // The author drew open water over the whole lake already, the south end and all: one pin,
      // the drawn one.
      await asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        observedFrom: 'on_ice',
        sightings: [{ type: 'open', where: { sector: 'S' } }],
        hazards: [{ type: 'open_water', geometryKind: 'polygon', geometry: POLYGON }],
      });
      const afterDrawn = await hazardsOf(t);
      expect(afterDrawn).toHaveLength(1);
      expect(afterDrawn[0]?.geometryKind).toBe('polygon');
      expect(afterDrawn[0]?.description).toBeUndefined(); // not "Seen, not skated: …"
      // A poster whose hazard posting is restricted keeps the sighting and gets no pin.
      const restricted = await seedUser(t, 'clerk_r');
      await t.run(async (ctx) => {
        const p = await ctx.db
          .query('profiles')
          .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', 'clerk_r'))
          .unique();
        if (p) await ctx.db.patch(p._id, { canPostHazards: false });
      });
      const rid = await restricted.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        observedFrom: 'on_ice',
        sightings: [{ type: 'skim', where: { sector: 'N' } }],
      });
      expect(await hazardsOf(t)).toHaveLength(1);
      expect((await t.run((ctx) => ctx.db.get(rid)))?.sightings).toEqual([
        { type: 'skim', where: { sector: 'N' } },
      ]);
    });

    test('a smaller pin drawn inside the reported area does not shrink its warning (Greptile P1 on #82)', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      const asUser = await seedUser(t, 'clerk_a');
      // A 40 m pin at the south wedge's own witness point, from the same frame the server derives
      // from — touching the wedge, covering almost none of it.
      const body = await t.run((ctx) => ctx.db.get(id as Id<'waterBodies'>));
      const frame = sectorFrame(POLYGON, body?.interiorPoint ?? undefined);
      if (!frame) throw new Error('the fixture has a frame');
      const south = sectorWitness(frame, POLYGON, 'S');
      if (!south) throw new Error('the south end has water');
      const reportId = await asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        observedFrom: 'on_ice',
        sightings: [{ type: 'open', where: { sector: 'S' } }],
        hazards: [
          {
            type: 'open_water',
            geometryKind: 'point_radius',
            geometry: { type: 'Point', coordinates: [south.lng, south.lat] },
            radiusMeters: 40,
          },
        ],
      });
      const hazards = await hazardsOf(t);
      expect(hazards.map((h) => h.geometryKind).sort()).toEqual(['point_radius', 'polygon']);
      // The pins left standing warn over the whole wedge.
      const wedge = sectorPolygons(frame, POLYGON).S;
      if (!wedge) throw new Error('the fixture has a south wedge');
      const standing = hazards.filter((h) => h.mergedIntoHazardId === undefined);
      const covered = Math.max(
        ...standing.map((h) =>
          coveredFraction(
            wedge,
            (h.clippedFootprint as ReturnType<typeof hazardFootprint> | undefined) ??
              hazardFootprint({
                geometryKind: h.geometryKind,
                geometry: h.geometry as HazardShape['geometry'],
                ...(h.radiusMeters !== undefined ? { radiusMeters: h.radiusMeters } : {}),
              }),
          ),
        ),
      );
      expect(covered).toBeGreaterThan(0.999);
      const report = await t.run((ctx) => ctx.db.get(reportId));
      expect(report?.hazardIdsCreated?.length).toBeGreaterThan(0);
    });

    test('a pin is dated by the day it was seen, not the day the report was written, an edit’s too', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      const asUser = await seedUser(t, 'clerk_a');
      const now = Date.now();
      const base = {
        ...OBSERVED,
        skateEndTime: now - 5 * 86_400_000,
        observedFrom: 'on_ice' as const,
      };
      const south = { type: 'open' as const, where: { sector: 'S' as const } };
      const reportId = await asUser.mutation(api.reports.create, {
        ...base,
        waterBodyId: id,
        sightings: [south],
      });
      const [pin] = await hazardsOf(t);
      expect(pin).toMatchObject({
        firstReportedAt: base.skateEndTime,
        lastConfirmedAt: base.skateEndTime,
      });
      // When it was posted is still its own fact, and it's on the map: faded, never gone.
      expect(pin?.createdAt).toBeGreaterThanOrEqual(now);
      const view = await asUser.query(api.hazards.get, { hazardId: pin?._id as Id<'hazards'> });
      expect(view).toMatchObject({ status: 'active' });
      expect(view?.freshness).not.toBe('fresh');
      // An edit is never held to the week, so neither is what it adds. (One that would move a pin it
      // has already is: `reportPins.test.ts`.)
      const skateEndTime = now - 20 * 86_400_000;
      const bare = await asUser.mutation(api.reports.create, { ...base, waterBodyId: id });
      await asUser.mutation(api.reports.update, {
        ...base,
        skateEndTime,
        reportId: bare,
        sightings: [{ type: 'skim', where: { sector: 'N' } }],
      });
      expect(reportId).not.toBe(bare);
      const added = (await hazardsOf(t)).find((h) => h.type === 'thin_ice');
      expect(added).toMatchObject({
        firstReportedAt: skateEndTime,
        lastConfirmedAt: skateEndTime,
      });
    });

    test('an edit pins only the sightings it adds, never the ones it kept', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      const asUser = await seedUser(t, 'clerk_a');
      const base = { ...OBSERVED, skateEndTime: SKATE_TIME, observedFrom: 'on_ice' as const };
      const reportId = await asUser.mutation(api.reports.create, {
        ...base,
        waterBodyId: id,
        sightings: [{ type: 'open', where: { sector: 'S' } }],
      });
      expect(await hazardsOf(t)).toHaveLength(1);
      await asUser.mutation(api.reports.update, {
        ...base,
        reportId,
        sightings: [{ type: 'open', where: { sector: 'S' } }],
        notes: 'Just the words.',
      });
      expect(await hazardsOf(t)).toHaveLength(1);
      await asUser.mutation(api.reports.update, {
        ...base,
        reportId,
        sightings: [
          { type: 'open', where: { sector: 'S' } },
          { type: 'skim', where: { sector: 'N' } },
        ],
      });
      const hazards = await hazardsOf(t);
      expect(hazards.map((h) => h.type).sort()).toEqual(['open_water', 'thin_ice']);
      expect((await t.run((ctx) => ctx.db.get(reportId)))?.hazardIdsCreated).toHaveLength(2);
    });
  });

  test('honors a dropped put-in pin as the report point', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const point = { lat: 0.4, lng: 1 };
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      point,
    });
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.point).toEqual(point);
  });

  test('a put-in is stored on its lake’s shore, and one nowhere near it isn’t stored at all (D508)', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const post = async (point: { lat: number; lng: number }) => {
      const reportId = await asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        point,
      });
      return { reportId, row: await t.run((ctx) => ctx.db.get(reportId)) };
    };
    // Out on the ice, and a parking lot's walk inland: both the shore nearest them.
    for (const lng of [0.2, -0.002]) {
      const { row } = await post({ lat: 0.5, lng });
      expect(row?.point.lng).toBeCloseTo(0, 6);
      expect(row?.pointPlaced).toBe(true);
    }
    // A fix taken at home: the report goes without a put-in, at its lake's default.
    const { reportId, row } = await post({ lat: 0.5, lng: -3 });
    expect(row).not.toHaveProperty('pointPlaced');
    expect(row?.point.lng).toBeGreaterThan(0);
    // An edit can't move it off the lake either: it stays where it was.
    await asUser.mutation(api.reports.update, {
      reportId,
      skateEndTime: SKATE_TIME,
      notes: 'ok',
      point: { lat: 0.5, lng: -4 },
    });
    expect(await t.run((ctx) => ctx.db.get(reportId))).toMatchObject({ point: row?.point });
    expect(await t.run((ctx) => ctx.db.get(reportId))).not.toHaveProperty('pointPlaced');
  });

  test('stores the put-in opt-out, and leaves it unset when the form does not send it', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    // Only the opt-out travels (`buildReportInput`); a shown put-in is the field's unset default.
    const hidden = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      showPutIn: false,
    });
    const shown = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    expect((await t.run((ctx) => ctx.db.get(hidden)))?.showPutIn).toBe(false);
    expect((await t.run((ctx) => ctx.db.get(shown)))?.showPutIn).toBeUndefined();
  });

  test('a new report’s put-in switch is where the next one starts, and an edit’s is not', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const next = async () => (await asUser.query(api.profiles.current, {}))?.showPutInDefault;
    const post = (put: { showPutIn?: boolean; showPutInChosen?: boolean } = {}) =>
      asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        ...put,
      });
    const shown = await post();
    expect(await next()).toBeUndefined();

    await post({ showPutIn: false, showPutInChosen: true });
    expect(await next()).toBe(false);

    // One whose switch nobody pressed (a draft from before they changed it) moves it neither way.
    await post();
    expect(await next()).toBe(false);
    await post({ showPutInChosen: true });
    expect(await next()).toBe(true);
    const kept = await post({ showPutIn: false });
    expect(await next()).toBe(true);
    // It still keeps its own launch back, and which way it was said isn't kept on it.
    const row = await t.run((ctx) => ctx.db.get(kept));
    expect(row?.showPutIn).toBe(false);
    expect(row).not.toHaveProperty('showPutInChosen');

    // Kept off an old report: that report's own business.
    await asUser.mutation(api.reports.update, {
      reportId: shown,
      skateEndTime: SKATE_TIME,
      notes: 'ok',
      showPutIn: false,
      showPutInChosen: true,
    });
    expect(await next()).toBe(true);
  });

  test('a minor cannot create a report — read-only (D13/D41)', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asMinor = await seedUser(t, 'clerk_minor', true);
    // All reports are public (D13), so an under-18 author is refused outright.
    await expect(
      asMinor.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
      }),
    ).rejects.toThrow(/under 18/i);
  });

  test('rejects an invalid report at the server boundary (D37)', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    await expect(
      asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME + 400 * 24 * 60 * 60 * 1000, // absurdly future
      }),
    ).rejects.toThrow(/invalid_report/i);
  });

  test('attaches to the surviving body when the target was merged (D36)', async () => {
    const t = convexTestWithGeo();
    const loser = await seedBody(t, 'osm/loser');
    const survivor = await seedBody(t, 'osm/survivor');
    await t.run((ctx) =>
      ctx.db.patch(loser.id, { dedupStatus: 'merged', mergedIntoId: survivor.id }),
    );
    const asUser = await seedUser(t, 'clerk_a');
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: loser.id,
      skateEndTime: SKATE_TIME,
    });
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.waterBodyId).toEqual(survivor.id);
  });

  test('refuses a report on an unlisted (rejected) body', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    await t.run((ctx) => ctx.db.patch(id, { reviewStatus: 'rejected' }));
    const asUser = await seedUser(t, 'clerk_a');
    await expect(
      asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
      }),
    ).rejects.toThrow(/not found/i);
  });

  /**
   * A07b: a removed body is reachable — the landowner skating their own taken-down pond, or a resident
   * of a private lake, files against the row that carries the takedown. The report exists; the body
   * stays removed (a report is not evidence the public may go there); nothing fans out.
   */
  test('accepts a report on a removed body without un-removing it', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    await t.run((ctx) =>
      patchBody(ctx, id, { removedAt: Date.now(), removalReason: 'landowner_request' }),
    );
    const asUser = await seedUser(t, 'clerk_a');
    await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    const body = await t.run((ctx) => ctx.db.get(id as Id<'waterBodies'>));
    expect(body?.removedAt).toBeDefined();
  });

  test('rejects a photo the author does not own', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asOwner = await seedUser(t, 'clerk_owner');
    const photoId = await createPhotoAs(asOwner, {
      storageId: await t.run((ctx) => ctx.storage.store(new Blob(['x']))),
      thumbStorageId: await t.run((ctx) => ctx.storage.store(new Blob(['t']))),
      placeOnMap: false,
    });
    const asOther = await seedUser(t, 'clerk_other');
    await expect(
      asOther.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        photoIds: [photoId],
      }),
    ).rejects.toThrow(/not owned/i);
  });
});

describe('reports.putInId — the known put-in the pin snapped to (A10 §7.1 / D198)', () => {
  async function seedPutIn(
    t: ReturnType<typeof convexTest>,
    waterBodyId: Id<'waterBodies'>,
    status: 'visible' | 'hidden' = 'visible',
  ) {
    return t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId,
        coord: { lat: 0.9, lng: 0.5 },
        source: 'osm' as const,
        status,
        createdAt: Date.now(),
      }),
    );
  }

  test('stores a live put-in of the body on create; an edit re-sends or clears it', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const putInId = await seedPutIn(t, id);
    const asUser = await seedUser(t, 'clerk_a');
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: Date.now() - 60_000,
      putInId,
    });
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.putInId).toBe(putInId);

    await asUser.mutation(api.reports.update, {
      ...OBSERVED,
      reportId,
      skateEndTime: Date.now() - 60_000,
    });
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.putInId).toBeUndefined();
  });

  test('refuses a hidden put-in, another lake’s put-in, and a string that is no put-in', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const other = await seedBody(t, 'osm/2');
    const hidden = await seedPutIn(t, id, 'hidden');
    const foreign = await seedPutIn(t, other.id);
    const asUser = await seedUser(t, 'clerk_a');
    for (const putInId of [hidden, foreign, 'not-a-put-in']) {
      await expect(
        asUser.mutation(api.reports.create, {
          ...OBSERVED,
          waterBodyId: id,
          skateEndTime: Date.now() - 60_000,
          putInId,
        }),
      ).rejects.toThrow(/not a put-in of this water body/);
    }
  });

  test('a launch taken off while the report waited on a phone costs it the launch, not the report', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const putInId = await seedPutIn(t, id);
    await t.run((ctx) => ctx.db.delete(putInId));
    const asUser = await seedUser(t, 'clerk_a');
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: Date.now() - 60_000,
      putInId,
    });
    const report = await t.run((ctx) => ctx.db.get(reportId));
    expect(report).toMatchObject({ waterBodyId: id });
    expect(report?.putInId).toBeUndefined();
  });
});

describe('reports.parkingAreaId — the lot they parked at, whatever they said of it', () => {
  async function atALot(served: 'its lake' | 'another too' | 'another only' = 'its lake') {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const other = await seedBody(t, 'osm/2');
    const lotOn = (bodies: Id<'waterBodies'>[], status: 'visible' | 'hidden' = 'visible') =>
      t.run(async (ctx) => {
        const lot = await ctx.db.insert('parkingAreas', {
          coord: { lat: 0.9, lng: 0.5 },
          name: 'Church lot',
          amenities: [],
          source: 'osm' as const,
          status,
          createdAt: Date.now(),
        });
        for (const waterBodyId of bodies)
          await ctx.db.insert('parkingAreaBodies', {
            parkingAreaId: lot,
            waterBodyId,
            inferred: false,
            createdAt: Date.now(),
          });
        return lot;
      });
    const lot = await lotOn(
      served === 'its lake' ? [id] : served === 'another too' ? [other.id, id] : [other.id],
    );
    const asUser = await seedUser(t, 'clerk_a');
    const words = { ...OBSERVED, skateEndTime: Date.now() - 60_000 };
    const create = (parkingAreaId: string | null) =>
      asUser.mutation(api.reports.create, { ...words, waterBodyId: id, parkingAreaId });
    const update = (reportId: Id<'reports'>, content: { parkingAreaId?: string | null } = {}) =>
      asUser.mutation(api.reports.update, { ...words, reportId, ...content });
    const stored = async (reportId: Id<'reports'>) =>
      (await t.run((ctx) => ctx.db.get(reportId)))?.parkingAreaId;
    return { t, id, lot, lotOn, create, update, stored };
  }

  test('is kept with nothing said of it, on a lot that serves several lakes too', async () => {
    for (const served of ['its lake', 'another too'] as const) {
      const { create, stored, lot } = await atALot(served);
      expect(await stored(await create(lot))).toBe(lot);
    }
  });

  test('costs the report nothing when the lake doesn’t list the lot, or there is none', async () => {
    const { t, id, create, stored, lotOn } = await atALot();
    const gone = await lotOn([id]);
    await t.run((ctx) => ctx.db.delete(gone));
    const elsewhere = await atALot('another only');
    expect(await elsewhere.stored(await elsewhere.create(elsewhere.lot))).toBeUndefined();
    for (const sent of [await lotOn([id], 'hidden'), gone, 'not-a-lot', null])
      expect(await stored(await create(sent))).toBeUndefined();
  });

  test('an edit changes it or takes it off, and one that doesn’t mention it leaves it', async () => {
    const { t, id, create, update, stored, lot, lotOn } = await atALot();
    const second = await lotOn([id]);
    const reportId = await create(lot);
    await update(reportId);
    expect(await stored(reportId)).toBe(lot);
    await update(reportId, { parkingAreaId: second });
    expect(await stored(reportId)).toBe(second);
    // A lot a moderator has hidden since is still where they parked.
    await t.run((ctx) => ctx.db.patch(second, { status: 'hidden' }));
    await update(reportId, { parkingAreaId: second });
    expect(await stored(reportId)).toBe(second);
    await update(reportId, { parkingAreaId: null });
    expect(await stored(reportId)).toBeUndefined();
    // And what it was is in the history a moderator reads.
    const before = await t.run((ctx) => ctx.db.query('contentRevisions').collect());
    expect(before.map((r) => r.snapshot.parkingAreaId)).toEqual([lot, lot, second, second]);
  });

  test('is kept back with the put-in, from everyone but the author and staff', async () => {
    const { t, create, lot } = await atALot();
    const reportId = await create(lot);
    const seenBy = (as: Pick<typeof t, 'query'>) => as.query(api.reports.get, { reportId });
    const reader = await seedUser(t, 'clerk_reader');
    const author = t.withIdentity({ subject: 'clerk_a' });
    expect((await seenBy(reader))?.parkingAreaId).toBe(lot);
    await t.run((ctx) => ctx.db.patch(reportId, { showPutIn: false }));
    expect(await seenBy(reader)).not.toHaveProperty('parkingAreaId');
    expect((await seenBy(author))?.parkingAreaId).toBe(lot);
  });
});

describe('reports.listByWaterBody (all public, D13)', () => {
  test('sorts by skate time desc and excludes moderation-hidden reports', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_author');

    // Two public reports (different skate times) + one hidden by moderation.
    const older = await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME - 1000,
    });
    const newer = await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    const hidden = await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    await t.run((ctx) => ctx.db.patch(hidden, { moderationStatus: 'hidden' }));

    // Every signed-in viewer sees the same public, non-hidden reports, newest skate time first.
    const expected = [newer, older];
    const asViewer = await seedUser(t, 'clerk_viewer');
    const page = { numItems: 50, cursor: null };
    const listFor = async (caller: { query: typeof t.query }) =>
      (await caller.query(api.reports.listByWaterBody, { waterBodyId: id, paginationOpts: page }))
        .page;

    // Author and another member alike see the same public feed (D13); a caller with no identity
    // sees none (B07-2: reports are for signed-in readers).
    expect((await listFor(asViewer)).map((r) => r._id)).toEqual(expected);
    expect((await listFor(asAuthor)).map((r) => r._id)).toEqual(expected);
    expect(await listFor(t)).toEqual([]);
  });

  test('paginates a body feed across pages, newest skate-end first', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_author');
    // Five reports with ascending skate-end times; the feed returns them newest-first.
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      ids.push(
        await asAuthor.mutation(api.reports.create, {
          ...OBSERVED,
          waterBodyId: id,
          skateEndTime: SKATE_TIME + i,
        }),
      );
    }
    const first = await t.withIdentity(READER).query(api.reports.listByWaterBody, {
      waterBodyId: id,
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(first.page.map((r) => r._id)).toEqual([ids[4], ids[3]]);
    expect(first.isDone).toBe(false);
    const second = await t.withIdentity(READER).query(api.reports.listByWaterBody, {
      waterBodyId: id,
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    });
    expect(second.page.map((r) => r._id)).toEqual([ids[2], ids[1]]);
  });

  // The bay filter reads an index keyed by sub-area alone (A02/D60), so the body in the args does no
  // work in that read — the pairing has to be enforced, or one lake's page serves another's reports.
  describe('sub-area filter (A02/D60)', () => {
    const PAGE = { numItems: 50, cursor: null };

    /** A minimal bay row on `parent` — the query only reads its parent link. */
    async function seedSubArea(
      t: ReturnType<typeof convexTest>,
      parent: Id<'waterBodies'>,
      name: string,
    ) {
      const author = await t.run(async (ctx) => {
        const profile = await ctx.db.query('profiles').first();
        if (!profile) throw new Error('seed a profile first — a bay records who drew it');
        return profile._id;
      });
      return t.run((ctx) =>
        ctx.db.insert('waterBodySubAreas', {
          waterBodyId: parent,
          name,
          searchText: name,
          polygon: POLYGON,
          bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
          centroid: { lat: 0.5, lng: 0.5 },
          surfaceAreaSqM: 100_000,
          displayScore: 1,
          minVisibleZoom: 10,
          createdByUserId: author,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }),
      );
    }

    test('narrows to the named bay, and refuses one belonging to another lake', async () => {
      const t = convexTestWithGeo();
      const { id: morey } = await seedBody(t, 'osm/1');
      const { id: champlain } = await seedBody(t, 'osm/2');
      const asAuthor = await seedUser(t, 'clerk_author');
      // Reports first, then the bay, then the stamp by hand: the fixture bay covers the whole fixture
      // lake, so letting `create` resolve the stamp would put *both* reports in it.
      const inBay = await asAuthor.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: morey,
        skateEndTime: SKATE_TIME,
      });
      await asAuthor.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: morey,
        skateEndTime: SKATE_TIME - 1000,
      });
      const bay = await seedSubArea(t, morey, 'Malletts Bay');
      await stampInBay(t, inBay, bay);

      const narrowed = await t.withIdentity(READER).query(api.reports.listByWaterBody, {
        waterBodyId: morey,
        subAreaId: bay,
        paginationOpts: PAGE,
      });
      expect(narrowed.page.map((r) => r._id)).toEqual([inBay]);

      // The cross-lake pair: Champlain's page must not serve Morey's bay.
      await expect(
        t.withIdentity(READER).query(api.reports.listByWaterBody, {
          waterBodyId: champlain,
          subAreaId: bay,
          paginationOpts: PAGE,
        }),
      ).rejects.toThrow(/not on this water body/i);
    });

    test('accepts a bay whose parent is the survivor of the requested body (D36)', async () => {
      const t = convexTestWithGeo();
      const { id: survivor } = await seedBody(t, 'osm/1');
      const { id: loser } = await seedBody(t, 'osm/2');
      const asAuthor = await seedUser(t, 'clerk_author');
      // A merge repoints the loser's bays onto the survivor, so a stale link naming the loser is a
      // legitimate pair — it must not be rejected as a cross-lake one.
      await t.run((ctx) => ctx.db.patch(loser, { mergedIntoId: survivor }));
      const inBay = await asAuthor.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: survivor,
        skateEndTime: SKATE_TIME,
      });
      const bay = await seedSubArea(t, survivor, 'Malletts Bay');
      await stampInBay(t, inBay, bay);

      const page = await t.withIdentity(READER).query(api.reports.listByWaterBody, {
        waterBodyId: loser,
        subAreaId: bay,
        paginationOpts: PAGE,
      });
      expect(page.page.map((r) => r._id)).toEqual([inBay]);
    });
  });

  // The founder ask this phase started from: the map and the lists show **this** season's ice, and
  // everything else is history you go and look at on purpose. Hidden, never deleted, never unreachable.
  describe('seasonal scoping (A05a/D63)', () => {
    const PAGE = { numItems: 50, cursor: null };
    /** Last season, backdated past the boundary — a genuine `'24/'25` report on the same lake. */
    const LAST_SEASON = Date.UTC(2025, 1, 10);

    /** `create` refuses a skate this far in the past? No — but it stamps `reportTime`, so backdate. */
    async function seedLastSeason(
      t: ReturnType<typeof convexTest>,
      author: Id<'profiles'>,
      waterBodyId: Id<'waterBodies'>,
    ) {
      // Inserted directly (the window, D199, would refuse a create this old), inside the one-Report
      // Post every report has (A10 / D186) so the Post feed can see it.
      return t.run(async (ctx) => {
        const reportId = await ctx.db.insert('reports', {
          authorId: author,
          waterBodyId,
          point: { lat: 0.5, lng: 0.5 },
          skateEndTime: LAST_SEASON,
          reportTime: LAST_SEASON,
          source: 'native' as const,
          iceTypes: [],
          surfaceTags: [],
          photoIds: [],
          moderationStatus: 'visible' as const,
          hazardIdsCreated: [],
          createdAt: LAST_SEASON,
          updatedAt: LAST_SEASON,
        });
        const postId = await ctx.db.insert('posts', {
          authorId: author,
          reportIds: [reportId],
          photoIds: [],
          latestSkateEndTime: LAST_SEASON,
          moderationStatus: 'visible' as const,
          createdAt: LAST_SEASON,
          updatedAt: LAST_SEASON,
        });
        await ctx.db.patch(reportId, { postId });
        return reportId;
      });
    }

    test('a lake lists this season only, and the season arg is the way back', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      const asAuthor = await seedUser(t, 'clerk_author');
      const authorId = await t.run(async (ctx) => {
        const p = await ctx.db.query('profiles').first();
        if (!p) throw new Error('seed failed');
        return p._id;
      });
      const thisSeason = await asAuthor.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
      });
      const lastSeason = await seedLastSeason(t, authorId, id);

      const current = await t.withIdentity(READER).query(api.reports.listByWaterBody, {
        waterBodyId: id,
        paginationOpts: PAGE,
      });
      expect(current.page.map((r) => r._id)).toEqual([thisSeason]);

      const past = await t.withIdentity(READER).query(api.reports.listByWaterBody, {
        waterBodyId: id,
        season: 2024,
        paginationOpts: PAGE,
      });
      expect(past.page.map((r) => r._id)).toEqual([lastSeason]);
    });

    test('a hidden season still resolves by permalink — hiding is not a 404', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      await seedUser(t, 'clerk_author');
      const authorId = await t.run(async (ctx) => {
        const p = await ctx.db.query('profiles').first();
        if (!p) throw new Error('seed failed');
        return p._id;
      });
      const lastSeason = await seedLastSeason(t, authorId, id);

      // Someone holds a link, a bookmark or an old notification. A URL that used to work must not lie.
      const report = await t.withIdentity(READER).query(api.reports.get, { reportId: lastSeason });
      expect(report?._id).toBe(lastSeason);
    });

    test('the feed falls back to the newest season that has anything, and says which', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      await seedUser(t, 'clerk_author');
      const authorId = await t.run(async (ctx) => {
        const p = await ctx.db.query('profiles').first();
        if (!p) throw new Error('seed failed');
        return p._id;
      });
      const lastSeason = await seedLastSeason(t, authorId, id);

      // Nothing has been skated this season — which, from July until first ice, is every year.
      const feed = await t.withIdentity(READER).query(api.posts.listFeed, { paginationOpts: PAGE });
      expect(cards(feed).map((c) => c.reportId)).toEqual([lastSeason]);
      expect(feed.season).toBe(2024);
      expect(feed.isPastSeason).toBe(true);
    });

    test('an app with no reports at all serves this season, not a fallback to nowhere', async () => {
      const t = convexTestWithGeo();
      await seedBody(t);
      const feed = await t.withIdentity(READER).query(api.posts.listFeed, { paginationOpts: PAGE });
      expect(feed.page).toEqual([]);
      expect(feed.season).toBe(2025);
      expect(feed.isPastSeason).toBe(false);
    });

    test('one report from this season ends the fallback', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      const asAuthor = await seedUser(t, 'clerk_author');
      const authorId = await t.run(async (ctx) => {
        const p = await ctx.db.query('profiles').first();
        if (!p) throw new Error('seed failed');
        return p._id;
      });
      await seedLastSeason(t, authorId, id);
      const thisSeason = await asAuthor.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
      });

      const feed = await t.withIdentity(READER).query(api.posts.listFeed, { paginationOpts: PAGE });
      expect(cards(feed).map((c) => c.reportId)).toEqual([thisSeason]);
      expect(feed.season).toBe(2025);
      expect(feed.isPastSeason).toBe(false);
    });

    test('the selector offers every season from the first report to now, newest first', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      await seedUser(t, 'clerk_author');
      const authorId = await t.run(async (ctx) => {
        const p = await ctx.db.query('profiles').first();
        if (!p) throw new Error('seed failed');
        return p._id;
      });
      await seedLastSeason(t, authorId, id);

      const { seasons, current } = await t.query(api.reports.seasonsForBody, { waterBodyId: id });
      expect(seasons).toEqual([2025, 2024]);
      expect(current).toBe(2025);
    });

    test('a lake with no reports at all still offers the season it is showing', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      const { seasons, current } = await t.query(api.reports.seasonsForBody, { waterBodyId: id });
      expect(seasons).toEqual([2025]);
      expect(current).toBe(2025);
    });

    test('a body that no longer exists offers the current season rather than throwing', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      await t.run((ctx) => ctx.db.delete(id));
      // A stale bookmark shouldn't blow up a control that renders before its page's data arrives.
      const { seasons, current } = await t.query(api.reports.seasonsForBody, { waterBodyId: id });
      expect(seasons).toEqual([2025]);
      expect(current).toBe(2025);
    });

    test('the bay filter narrows to a season too, in the index', async () => {
      const t = convexTestWithGeo();
      const { id } = await seedBody(t);
      const asAuthor = await seedUser(t, 'clerk_author');
      const authorId = await t.run(async (ctx) => {
        const p = await ctx.db.query('profiles').first();
        if (!p) throw new Error('seed failed');
        return p._id;
      });
      const bay = await t.run((ctx) =>
        ctx.db.insert('waterBodySubAreas', {
          waterBodyId: id,
          name: 'Malletts Bay',
          searchText: 'malletts bay',
          polygon: POLYGON,
          bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
          centroid: { lat: 0.5, lng: 0.5 },
          surfaceAreaSqM: 100_000,
          displayScore: 1,
          minVisibleZoom: 10,
          createdByUserId: authorId,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }),
      );
      const thisSeason = await asAuthor.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
      });
      const lastSeason = await seedLastSeason(t, authorId, id);
      await stampInBay(t, thisSeason, bay);
      await stampInBay(t, lastSeason, bay);

      const current = await t.withIdentity(READER).query(api.reports.listByWaterBody, {
        waterBodyId: id,
        subAreaId: bay,
        paginationOpts: PAGE,
      });
      expect(current.page.map((r) => r._id)).toEqual([thisSeason]);

      const past = await t.withIdentity(READER).query(api.reports.listByWaterBody, {
        waterBodyId: id,
        subAreaId: bay,
        season: 2024,
        paginationOpts: PAGE,
      });
      expect(past.page.map((r) => r._id)).toEqual([lastSeason]);
    });
  });
});

describe('reports.get (single, moderation-checked)', () => {
  /**
   * The put-in opt-out (Phase 04 #7) is honored at the API: a served report with `showPutIn: false`
   * carries the body's anchor point in place of its own for anyone but the author and moderators —
   * otherwise the drawer's camera, the profile's history cards and a lake's list would fly every
   * viewer to the launch the switch promised to keep off the map. The row itself keeps the point.
   */
  test('substitutes the body point for a hidden put-in — except for the author and moderators', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_author');
    const launch = { lat: 0.9, lng: 0 }; // on the shore, far from the anchor
    const putInId = await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: id,
        coord: launch,
        name: 'Town ramp',
        source: 'osm',
        status: 'visible',
        createdAt: SKATE_TIME,
      }),
    );
    const reportId = await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      point: launch,
      putInId,
      showPutIn: false,
    });
    const asOther = await seedUser(t, 'clerk_other');
    const asMod = await seedUser(t, 'clerk_mod');
    await t.run(async (ctx) => {
      const mod = await ctx.db
        .query('profiles')
        .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', 'clerk_mod'))
        .unique();
      if (mod) await ctx.db.patch(mod._id, { role: 'moderator' });
    });

    const served = await asOther.query(api.reports.get, { reportId });
    expect(served?.point).not.toEqual(launch);
    expect(served?.point).toBeDefined();
    expect(served?.showPutIn).toBe(false);
    expect(served?.place).toEqual((await t.run((ctx) => ctx.db.get(reportId)))?.place);
    // Anonymous viewers get the same substitution.
    expect((await t.withIdentity(READER).query(api.reports.get, { reportId }))?.point).not.toEqual(
      launch,
    );
    // The author and a moderator see the real point.
    expect((await asAuthor.query(api.reports.get, { reportId }))?.point).toEqual(launch);
    expect((await asMod.query(api.reports.get, { reportId }))?.point).toEqual(launch);
    // The launch's id would name the spot as well as the point does, so it goes with it.
    expect(served).not.toHaveProperty('putInId');
    expect(await t.withIdentity(READER).query(api.reports.get, { reportId })).not.toHaveProperty(
      'putInId',
    );
    for (const as of [asAuthor, asMod])
      expect((await as.query(api.reports.get, { reportId }))?.putInId).toBe(putInId);
    // The row is untouched — hide a marker, never scrub a location.
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.point).toEqual(launch);

    // The lake's report list and the author's public history serve the same redaction.
    const listed = await asOther.query(api.reports.listByWaterBody, {
      waterBodyId: id,
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(listed.page.map((r) => r.point)).not.toContainEqual(launch);
    expect(listed.page[0]).not.toHaveProperty('putInId');
    expect(listed.page).toHaveLength(1);
    const profile = await asOther.query(api.profiles.getPublicProfile, {
      username: 'clerk_author',
    });
    if (!profile || profile.private) throw new Error('expected a public profile');
    // The history card's silhouette carries no pin for a withheld put-in (A10 §12.3).
    expect(profile.posts).toHaveLength(1);
    expect(profile.posts[0]?.reports[0]?.silhouette?.putIn).toBeUndefined();

    // A report that shows its put-in is served as stored.
    const shown = await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME - 60_000,
      point: launch,
      putInId,
    });
    expect(await asOther.query(api.reports.get, { reportId: shown })).toMatchObject({
      point: launch,
      putInId,
    });
  });

  test('hides a moderation-hidden report from everyone', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_author');
    const reportId = await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' }));
    const asOther = await seedUser(t, 'clerk_other');
    expect(await asOther.query(api.reports.get, { reportId })).toBeNull();
    expect(await asAuthor.query(api.reports.get, { reportId })).toBeNull();
  });

  test('returns null for a missing report; shows a public report to an anon viewer', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_author');
    const reportId = await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    await t.run((ctx) => ctx.db.delete(reportId));
    expect(await t.withIdentity(READER).query(api.reports.get, { reportId })).toBeNull(); // missing

    const live = await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    expect((await t.withIdentity(READER).query(api.reports.get, { reportId: live }))?._id).toEqual(
      live,
    ); // anon sees public
  });
});

describe('reports.update (author-only LWW, D25)', () => {
  async function seedReport(t: ReturnType<typeof convexTest>) {
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_author');
    const reportId = await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      skateQuality: 'good',
      notes: 'ok',
    });
    return { asAuthor, reportId };
  }

  /**
   * Only a point the author gave is a put-in (B08-3b's live test): a pinless report stores its
   * lake's default point, and the edit sheet re-sends whatever it was seeded with.
   */
  test('a placed point is recorded at create and when an edit moves it; the default re-sent is not', async () => {
    const t = convexTestWithGeo();
    const { asAuthor, reportId } = await seedReport(t);
    const read = () => t.run((ctx) => ctx.db.get(reportId));
    const before = await read();
    expect(before).not.toHaveProperty('pointPlaced');
    const fallback = before?.point as { lat: number; lng: number };

    // The sheet re-sends the default it was seeded with: still not a put-in.
    await asAuthor.mutation(api.reports.update, {
      reportId,
      skateEndTime: SKATE_TIME,
      notes: 'ok',
      point: fallback,
    });
    expect((await read())?.pointPlaced).toBeUndefined();

    // Moved, it's placed; an edit that sends no point after that keeps it placed.
    const moved = { lat: fallback.lat + 0.001, lng: 0 };
    await asAuthor.mutation(api.reports.update, {
      reportId,
      skateEndTime: SKATE_TIME,
      notes: 'ok',
      point: moved,
    });
    expect(await read()).toMatchObject({ point: moved, pointPlaced: true });
    await asAuthor.mutation(api.reports.update, { reportId, skateEndTime: SKATE_TIME, notes: 'k' });
    expect(await read()).toMatchObject({ point: moved, pointPlaced: true });

    // A report posted with its pin is placed from the start.
    const { id } = await seedBody(t, 'osm/2');
    const pinned = await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      point: moved,
    });
    expect((await t.run((ctx) => ctx.db.get(pinned)))?.pointPlaced).toBe(true);
  });

  test('a non-author cannot edit', async () => {
    const t = convexTestWithGeo();
    const { reportId } = await seedReport(t);
    const asOther = await seedUser(t, 'clerk_other');
    await expect(
      asOther.mutation(api.reports.update, { reportId, skateEndTime: SKATE_TIME, notes: 'hacked' }),
    ).rejects.toThrow(/only the author/i);
  });

  /**
   * `editedAt` is the byline's basis and `updatedAt` cannot be (A06f): the conditions autofill moves
   * `updatedAt` hours after posting on nearly every report, so a byline derived from it would mark
   * the whole corpus as edited by authors who never touched it.
   */
  test('re-dating a report moves its Post’s sort key (A10 / D186)', async () => {
    const t = convexTestWithGeo();
    const { asAuthor, reportId } = await seedReport(t);
    // Give the report its legacy Post, as the A10-1 backfill does.
    await t.mutation(internal.posts.backfillFromReports, {});
    const postId = (await t.run((ctx) => ctx.db.get(reportId)))?.postId;
    if (!postId) throw new Error('backfill gave the report no Post');
    expect((await t.run((ctx) => ctx.db.get(postId)))?.latestSkateEndTime).toBe(SKATE_TIME);

    await asAuthor.mutation(api.reports.update, {
      reportId,
      skateEndTime: SKATE_TIME + 3 * 60 * 60_000,
      notes: 'actually got off at three',
    });
    expect((await t.run((ctx) => ctx.db.get(postId)))?.latestSkateEndTime).toBe(
      SKATE_TIME + 3 * 60 * 60_000,
    );
  });

  /**
   * The put-in switch (Phase 04 decision #7) round-trips through the edit form in both directions.
   * The form only ever *sends* the opt-out (`buildReportInput` omits `showPutIn` when shown), so
   * `update` has to read absence as "shown" — the LWW rule every other content field follows — or a
   * hidden put-in could never be re-shown by its author.
   */
  test('the put-in opt-out is set, and cleared again, through the edit form round trip', async () => {
    const t = convexTestWithGeo();
    const { asAuthor, reportId } = await seedReport(t);
    const stored = async () => (await t.run((ctx) => ctx.db.get(reportId)))?.showPutIn;
    expect(await stored()).toBeUndefined();

    // Exactly what the edit form does: seed from the stored row, flip the switch, submit the whole
    // content block (`update` takes no `waterBodyId` — a report can't change lakes).
    const submit = async (showPutIn: boolean) => {
      const row = await t.run((ctx) => ctx.db.get(reportId));
      if (!row) throw new Error('seeded report vanished');
      const { waterBodyId: _body, ...content } = buildReportInput(
        { ...reportFormFromReport(row), showPutIn },
        'unused',
      );
      await asAuthor.mutation(api.reports.update, { reportId, ...content });
    };

    await submit(false);
    expect(await stored()).toBe(false);

    // Back on: the form sends no `showPutIn` at all (only the opt-out travels), which must read as
    // shown — otherwise this is the edit that silently never lands.
    await submit(true);
    expect(await stored()).toBeUndefined();
  });

  test('stamps editedAt, which a fresh report does not carry', async () => {
    const t = convexTestWithGeo();
    const { asAuthor, reportId } = await seedReport(t);
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.editedAt).toBeUndefined();

    await asAuthor.mutation(api.reports.update, {
      reportId,
      skateEndTime: SKATE_TIME,
      notes: 'fixed a typo',
    });
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.editedAt).toBeGreaterThan(0);
  });

  describe('looked-up weather follows the report’s day', () => {
    const DAY = 24 * 3_600_000;
    const HOUR = 3_600_000;
    const LOOKED_UP = {
      airTempC: 12.8,
      windSpeedKph: 24,
      windDir: 'SE',
      sky: 'precip' as const,
      precip: 'rain' as const,
      source: 'openmeteo' as const,
    };

    /** The archive as Open-Meteo answers it: every hour of two days, each day its own temperature. */
    const archive = () =>
      vi.fn(async () => {
        const from = Math.floor((SKATE_TIME - 3 * DAY) / HOUR) * 3600;
        const time = Array.from({ length: 24 * 4 }, (_, i) => from + i * 3600);
        const same = (n: number) => time.map(() => n);
        return new Response(
          JSON.stringify({
            hourly: {
              time,
              temperature_2m: time.map((s) => (s * 1000 < SKATE_TIME - DAY / 2 ? 2 : -8)),
              wind_speed_10m: same(10),
              wind_direction_10m: same(270),
              cloud_cover: same(0),
              rain: same(0),
              snowfall: same(0),
            },
          }),
          { status: 200 },
        );
      });

    async function posted(t: ReturnType<typeof convexTest>, conditions: object | undefined) {
      const seeded = await seedReport(t);
      await t.finishAllScheduledFunctions(() => vi.runAllTimers());
      await t.run((ctx) => ctx.db.patch(seeded.reportId, { conditions } as never));
      const read = async () => (await t.run((ctx) => ctx.db.get(seeded.reportId)))?.conditions;
      const lookups = () =>
        t.run(async (ctx) =>
          (await ctx.db.system.query('_scheduled_functions').collect()).filter(
            (f) => f.name.includes('autofillConditions') && f.state.kind === 'pending',
          ),
        );
      return { ...seeded, read, lookups };
    }

    beforeEach(() => {
      vi.useFakeTimers({ now: Date.now() });
      vi.stubGlobal('fetch', archive());
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    test('a report moved to another day drops the old day’s weather and gets the new day’s', async () => {
      const t = convexTestWithGeo();
      const { asAuthor, reportId, read } = await posted(t, LOOKED_UP);
      // As the sheet sends it: the block it opened with, untouched.
      await asAuthor.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME - DAY,
        conditions: LOOKED_UP,
      });
      expect(await read()).toBeUndefined();
      await t.finishAllScheduledFunctions(() => vi.runAllTimers());
      expect(await read()).toMatchObject({ airTempC: 2, windDir: 'W', source: 'openmeteo' });
    });

    test('an edit that stays in the same hour, or touches something else, looks nothing up', async () => {
      const t = convexTestWithGeo();
      const { asAuthor, reportId, read, lookups } = await posted(t, LOOKED_UP);
      await asAuthor.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        notes: 'fixed a typo',
        conditions: LOOKED_UP,
      });
      expect(await read()).toEqual(LOOKED_UP);
      expect(await lookups()).toEqual([]);
    });

    test('weather the author gave stays theirs on the new day', async () => {
      const t = convexTestWithGeo();
      const mine = { airTempC: -3, source: 'user' as const };
      const { asAuthor, reportId, read, lookups } = await posted(t, mine);
      await asAuthor.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME - DAY,
        conditions: mine,
      });
      expect(await read()).toEqual(mine);
      expect(await lookups()).toEqual([]);
    });

    test('correcting the weather and the day in one edit keeps the correction', async () => {
      const t = convexTestWithGeo();
      const { asAuthor, reportId, read } = await posted(t, LOOKED_UP);
      const mine = { airTempC: -3, source: 'user' as const };
      await asAuthor.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME - DAY,
        conditions: mine,
      });
      expect(await read()).toEqual(mine);
    });

    test('an edit with no weather of theirs never takes off what was looked up for that hour', async () => {
      const t = convexTestWithGeo();
      const { asAuthor, reportId, read, lookups } = await posted(t, LOOKED_UP);
      // They began to correct it and went back, or opened the sheet before the lookup landed.
      await asAuthor.mutation(api.reports.update, { reportId, skateEndTime: SKATE_TIME });
      expect(await read()).toEqual(LOOKED_UP);
      expect(await lookups()).toEqual([]);
      // To another day, that is the wrong day's.
      await asAuthor.mutation(api.reports.update, { reportId, skateEndTime: SKATE_TIME - DAY });
      expect(await read()).toBeUndefined();
      expect(await lookups()).toHaveLength(1);
    });

    test('is counted with the weather they look up, and past a day’s worth the edit still saves', async () => {
      const t = convexTestWithGeo();
      const { asAuthor, reportId, read, lookups } = await posted(t, LOOKED_UP);
      const move = (skateEndTime: number) =>
        asAuthor.mutation(api.reports.update, { reportId, skateEndTime });
      const count = () =>
        t.run(async (ctx) =>
          (await ctx.db.query('personLimits').collect()).filter((r) => r.action === 'weatherMiss'),
        );
      await move(SKATE_TIME - DAY);
      expect((await count())[0]?.stamps).toHaveLength(1);
      expect(await lookups()).toHaveLength(1);
      await t.run(async (ctx) => {
        for (const row of await ctx.db.query('personLimits').collect())
          if (row.action === 'weatherMiss')
            await ctx.db.patch(row._id, {
              stamps: Array.from({ length: LIMITS.weatherMiss.max }, () => Date.now()),
            });
      });
      await move(SKATE_TIME - 2 * DAY);
      expect((await t.run((ctx) => ctx.db.get(reportId)))?.skateEndTime).toBe(SKATE_TIME - 2 * DAY);
      expect(await read()).toBeUndefined();
      expect(await lookups()).toHaveLength(1);
    });

    test('taking your own back asks for the looked-up weather again', async () => {
      const t = convexTestWithGeo();
      const { asAuthor, reportId, read } = await posted(t, { airTempC: -3, source: 'user' });
      await asAuthor.mutation(api.reports.update, { reportId, skateEndTime: SKATE_TIME });
      expect(await read()).toBeUndefined();
      await t.finishAllScheduledFunctions(() => vi.runAllTimers());
      expect(await read()).toMatchObject({ airTempC: -8, source: 'openmeteo' });
    });
  });

  describe('conditions provenance survives an unrelated edit', () => {
    /** Post a report, then let the autofill stamp the weather `openmeteo`, as it does in production. */
    async function seedWithObservedWeather(t: ReturnType<typeof convexTest>) {
      const seeded = await seedReport(t);
      await t.run((ctx) =>
        ctx.db.patch(seeded.reportId, {
          conditions: { airTempC: -8, windSpeedKph: 12, source: 'openmeteo' as const },
        }),
      );
      return seeded;
    }

    test('editing the notes does not re-mark the weather as user-entered', async () => {
      const t = convexTestWithGeo();
      const { asAuthor, reportId } = await seedWithObservedWeather(t);

      // The form round-trips the same weather back, stamped `user` by `buildReportInput`.
      await asAuthor.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        notes: 'fixed a typo',
        conditions: { airTempC: -8, windSpeedKph: 12, source: 'user' },
      });

      expect((await t.run((ctx) => ctx.db.get(reportId)))?.conditions?.source).toBe('openmeteo');
    });

    test('actually changing a weather value makes it the author’s claim', async () => {
      const t = convexTestWithGeo();
      const { asAuthor, reportId } = await seedWithObservedWeather(t);

      await asAuthor.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        conditions: { airTempC: -2, windSpeedKph: 12, source: 'user' },
      });

      const after = await t.run((ctx) => ctx.db.get(reportId));
      expect(after?.conditions?.source).toBe('user');
      expect(after?.conditions?.airTempC).toBe(-2);
    });

    /**
     * The tests above use −8 °C and 12 kph, which happen to be whole-ish imperial units and so
     * survive an exact comparison. Open-Meteo has no reason to hand us one of those, and the real
     * client sends whatever the *form* round-tripped — so this drives the actual round trip rather
     * than hand-writing the numbers, and would have caught an exact `===` here.
     */
    test('an unedited modeled reading survives the form’s whole-unit rounding', async () => {
      const t = convexTestWithGeo();
      const { asAuthor, reportId } = await seedReport(t);
      const modeled = { airTempC: -3.4, windSpeedKph: 18.7, source: 'openmeteo' as const };
      await t.run((ctx) => ctx.db.patch(reportId, { conditions: modeled }));

      // Exactly what the edit form does: seed from the stored report, change only the notes, submit.
      const form = reportFormFromReport({ skateEndTime: SKATE_TIME, conditions: modeled });
      const input = buildReportInput({ ...form, notes: 'fixed a typo' }, 'unused');
      expect(input.conditions?.airTempC).not.toBe(modeled.airTempC); // the rounding really is lossy
      await asAuthor.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        notes: input.notes as string,
        ...(input.conditions ? { conditions: input.conditions } : {}),
      });

      const after = await t.run((ctx) => ctx.db.get(reportId));
      expect(after?.conditions?.source).toBe('openmeteo'); // not relabeled as the author's claim
      expect(after?.conditions?.airTempC).toBe(-3.4); // and not nudged by the round trip
      expect(after?.conditions?.windSpeedKph).toBe(18.7);
      expect(after?.notes).toBe('fixed a typo');
    });

    /**
     * The other side of the same line, and the reason the check predicts the round trip instead of
     * allowing a whole-unit tolerance: both inputs take decimals. A tolerance would read 26.4 °F
     * typed over a modeled 26 °F as unchanged and restore the model's number — discarding an edit
     * to protect provenance, which is worse than the bug the check exists to prevent.
     */
    test('a fractional edit inside the displayed unit is still the author’s', async () => {
      const t = convexTestWithGeo();
      const { asAuthor, reportId } = await seedReport(t);
      await t.run((ctx) =>
        ctx.db.patch(reportId, {
          conditions: { airTempC: -3.4, source: 'openmeteo' as const }, // shows as 26 °F
        }),
      );

      const typed = buildReportInput(
        { ...emptyReportForm(SKATE_TIME), conditions: FORM_CONDITIONS('26.4') },
        'unused',
      );
      await asAuthor.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        ...(typed.conditions ? { conditions: typed.conditions } : {}),
      });

      const after = await t.run((ctx) => ctx.db.get(reportId));
      expect(after?.conditions?.source).toBe('user'); // they changed it, so it's theirs
      expect(after?.conditions?.airTempC).toBe(typed.conditions?.airTempC); // and it was kept
    });

    /**
     * The value-level half of the fix stands on its own: a field the form could not have changed
     * keeps its stored number even on an edit that *did* make the block the author's.
     */
    test('editing one weather field does not nudge the other', async () => {
      const t = convexTestWithGeo();
      const { asAuthor, reportId } = await seedReport(t);
      const modeled = { airTempC: -3.4, windSpeedKph: 18.7, source: 'openmeteo' as const };
      await t.run((ctx) => ctx.db.patch(reportId, { conditions: modeled }));

      // Seed the form, retype the air temp (26 °F → 30 °F), leave the wind field alone — derived
      // rather than hand-written, because the untouched value is whatever the round trip emits.
      const form = reportFormFromReport({ skateEndTime: SKATE_TIME, conditions: modeled });
      const edited = buildReportInput(
        { ...form, conditions: { ...form.conditions, airTempF: '30' } },
        'unused',
      );
      await asAuthor.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        ...(edited.conditions ? { conditions: edited.conditions } : {}),
      });

      const after = await t.run((ctx) => ctx.db.get(reportId));
      expect(after?.conditions?.source).toBe('user'); // the block is the author's now
      expect(after?.conditions?.airTempC).toBeCloseTo(-1.11, 2); // their number, as typed
      expect(after?.conditions?.windSpeedKph).toBe(18.7); // the untouched one, exactly as stored
    });

    test('never launders a user’s number into an observation', async () => {
      const t = convexTestWithGeo();
      const { asAuthor, reportId } = await seedReport(t);
      await asAuthor.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        conditions: { airTempC: -8, source: 'user' },
      });
      // Stored is already `user`; an identical resubmit must not drift toward `openmeteo`.
      await asAuthor.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        conditions: { airTempC: -8, source: 'user' },
      });
      expect((await t.run((ctx) => ctx.db.get(reportId)))?.conditions?.source).toBe('user');
    });
  });

  test('re-validates on edit (rejects an invalid change)', async () => {
    const t = convexTestWithGeo();
    const { asAuthor, reportId } = await seedReport(t);
    await expect(
      asAuthor.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        snowCoverCm: -5, // invalid
      }),
    ).rejects.toThrow(/invalid_report/i);
  });

  test('a missing report throws', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_author');
    // A well-formed report id created then deleted → a dangling reference.
    const reportId = await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    await t.run((ctx) => ctx.db.delete(reportId));
    await expect(
      asAuthor.mutation(api.reports.update, { reportId, skateEndTime: SKATE_TIME }),
    ).rejects.toThrow(/not found/i);
  });

  test('the author edits, replacing content and bumping updatedAt', async () => {
    const t = convexTestWithGeo();
    const { asAuthor, reportId } = await seedReport(t);
    const before = await t.run((ctx) => ctx.db.get(reportId));
    await asAuthor.mutation(api.reports.update, {
      reportId,
      skateEndTime: SKATE_TIME,
      surfaceTags: ['glass'],
      // omit skateQuality + notes → LWW clears them
    });
    const after = await t.run((ctx) => ctx.db.get(reportId));
    expect(after?.surfaceTags).toEqual([{ type: 'glass' }]);
    expect(after?.skateQuality).toBeUndefined();
    expect(after?.notes).toBeUndefined();
    expect(after?.updatedAt ?? 0).toBeGreaterThanOrEqual(before?.updatedAt ?? 0);
  });
});

describe('report notes: capped at the write, and their lengths recorded', () => {
  const events = (t: ReturnType<typeof convexTest>) =>
    t.run((ctx) => ctx.db.query('textLengthEvents').collect());

  test('create and edit each record the stored length; a replay records nothing more', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const args = {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      notes: '  glassy  ',
      idempotencyKey: 'draft-lengths',
    };
    const reportId = await asUser.mutation(api.reports.create, args);
    await asUser.mutation(api.reports.create, args); // the offline flush, replayed
    await asUser.mutation(api.reports.update, {
      ...OBSERVED,
      reportId,
      skateEndTime: SKATE_TIME,
      notes: 'x'.repeat(4_800),
    });
    const rows = await events(t);
    expect(rows.map((r) => [r.kind, r.length, r.band, r.cap])).toEqual([
      ['report_notes', 6, 'to25', 5_000], // trimmed, as stored
      ['report_notes', 4_800, 'to99', 5_000], // the edit's new length; the old one stays counted
    ]);
    // Counts only: nothing names the report, its author or its words.
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(
      ['_creationTime', '_id', 'band', 'cap', 'day', 'kind', 'length'].sort(),
    );
  });

  test('a note past the cap is refused, says by how much, and stores nothing', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    await expect(
      asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        notes: 'x'.repeat(5_001),
      }),
    ).rejects.toThrow(/notes: are 5,001 characters; shorten them to 5,000 or fewer/);
    expect(await t.run((ctx) => ctx.db.query('reports').collect())).toEqual([]);
    expect(await events(t)).toEqual([]);
  });
});

describe('reports.create idempotency (Phase 02a §6.2 offline flush, D30)', () => {
  test('reusing a key returns the same report — no duplicate (lost-ack retry)', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const args = {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      idempotencyKey: 'draft-abc',
    };
    const first = await asUser.mutation(api.reports.create, args);
    const second = await asUser.mutation(api.reports.create, args);
    expect(second).toBe(first);
    const all = await t.run((ctx) => ctx.db.query('reports').collect());
    expect(all).toHaveLength(1);
    expect(all[0]?.idempotencyKey).toBe('draft-abc');
  });

  test('a key on a pre-A10-2 Report (no key on its backfilled Post) still replays to that Report', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const args = {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      idempotencyKey: 'draft-legacy',
    };
    const reportId = await asUser.mutation(api.reports.create, args);
    // The shape a Report written before every create went through a Post has after the A10-1
    // backfill: its own key on the row, none on the Post.
    const legacyPostId = await t.run(async (ctx) => {
      const report = await ctx.db.get(reportId);
      if (!report?.postId) throw new Error('seed');
      await ctx.db.patch(report.postId, { idempotencyKey: undefined });
      return report.postId;
    });
    expect(await asUser.mutation(api.reports.create, args)).toBe(reportId);
    expect(await t.run((ctx) => ctx.db.query('reports').collect())).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query('posts').collect())).toHaveLength(1);
    expect((await t.run((ctx) => ctx.db.get(legacyPostId)))?.reportIds).toEqual([reportId]);
  });

  test('a different author reusing a key is rejected (never hands back another user report)', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asA = await seedUser(t, 'clerk_a');
    const asB = await seedUser(t, 'clerk_b');
    await asA.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      idempotencyKey: 'shared-key',
    });
    await expect(
      asB.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        idempotencyKey: 'shared-key',
      }),
    ).rejects.toThrow(/idempotency key conflict/i);
  });

  test('no key → each call is a distinct report (online path unaffected)', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const a = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    const b = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    expect(a).not.toBe(b);
  });
});

describe('reports.update / photos.create guards (review fixes)', () => {
  test('a moderated (hidden) report can no longer be edited', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' }));
    await expect(
      asUser.mutation(api.reports.update, { reportId, skateEndTime: SKATE_TIME, notes: 'edit' }),
    ).rejects.toThrow(/moderated/i);
  });

  /**
   * `photoIds` is part of the last-write-wins block, so the array the client sends **is** the
   * report's photo list — an edit form that only knows about this session's uploads posts `[]` and
   * detaches every image the report already had. Both clients therefore submit the kept ids ahead of
   * the new ones; these pin the two halves of that contract from the server's side.
   */
  describe('an edit replaces the photo list wholesale', () => {
    async function seedReportWithPhoto(t: ReturnType<typeof convexTest>) {
      const { id } = await seedBody(t);
      const asUser = await seedUser(t, 'clerk_a');
      const photoId = await createPhotoAs(asUser, {
        storageId: await t.run((ctx) => ctx.storage.store(new Blob(['x']))),
        thumbStorageId: await t.run((ctx) => ctx.storage.store(new Blob(['t']))),
        placeOnMap: false,
      });
      const reportId = await asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        photoIds: [photoId],
      });
      return { asUser, reportId, photoId };
    }

    test('resubmitting the kept ids keeps the photos attached', async () => {
      const t = convexTestWithGeo();
      const { asUser, reportId, photoId } = await seedReportWithPhoto(t);
      await asUser.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        notes: 'fixed a typo',
        photoIds: [photoId],
      });
      expect((await t.run((ctx) => ctx.db.get(reportId)))?.photoIds).toEqual([photoId]);
    });

    test('an empty list detaches them — which is why the client must send the kept ids', async () => {
      const t = convexTestWithGeo();
      const { asUser, reportId, photoId } = await seedReportWithPhoto(t);
      const postId = (await t.run((ctx) => ctx.db.get(reportId)))?.postId;
      if (!postId) throw new Error('report born without a Post');
      // The Post's album is the union over its members (A10-2), so it follows the edit both ways.
      expect((await t.run((ctx) => ctx.db.get(postId)))?.photoIds).toEqual([photoId]);
      await asUser.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        photoIds: [],
      });
      expect((await t.run((ctx) => ctx.db.get(reportId)))?.photoIds).toEqual([]);
      expect((await t.run((ctx) => ctx.db.get(postId)))?.photoIds).toEqual([]);
    });

    test('omitting the field entirely preserves them (the offline/partial-arg path)', async () => {
      const t = convexTestWithGeo();
      const { asUser, reportId, photoId } = await seedReportWithPhoto(t);
      await asUser.mutation(api.reports.update, { reportId, skateEndTime: SKATE_TIME });
      expect((await t.run((ctx) => ctx.db.get(reportId)))?.photoIds).toEqual([photoId]);
    });

    test('dropping a flagged photo withdraws it: attached as evidence, down for skaters, on the clock (B01-5e)', async () => {
      const t = convexTestWithGeo();
      const { asUser, reportId, photoId } = await seedReportWithPhoto(t);
      const asOther = await seedUser(t, 'clerk_other');
      await asOther.mutation(api.contentFlags.flag, {
        targetType: 'photo',
        targetId: photoId,
        reason: 'inappropriate',
      });
      await asUser.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        photoIds: [],
      });
      expect((await t.run((ctx) => ctx.db.get(reportId)))?.photoIds).toEqual([photoId]);
      const photo = await t.run((ctx) => ctx.db.get(photoId));
      expect(photo?.moderationStatus).toBe('removed');
      expect(photo?.purgeAt).toEqual(expect.any(Number));
      expect(photo?.reportId).toBe(reportId);
      const withdrawal = await t.run((ctx) =>
        ctx.db
          .query('moderationActions')
          .withIndex('by_target_action', (q) =>
            q.eq('targetType', 'photo').eq('targetId', photoId).eq('action', 'author_delete'),
          )
          .collect(),
      );
      expect(withdrawal).toHaveLength(1);
      expect(await asOther.query(api.photos.getUrls, { reportId })).toEqual([]);
    });

    test('dropping a photo already hidden leaves it as it is, attached', async () => {
      const t = convexTestWithGeo();
      const { asUser, reportId, photoId } = await seedReportWithPhoto(t);
      await t.run((ctx) => ctx.db.patch(photoId, { moderationStatus: 'hidden' }));
      await asUser.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        photoIds: [],
      });
      expect((await t.run((ctx) => ctx.db.get(reportId)))?.photoIds).toEqual([photoId]);
      const photo = await t.run((ctx) => ctx.db.get(photoId));
      expect(photo?.moderationStatus).toBe('hidden');
      expect(photo?.purgeAt).toBeUndefined();
    });
  });

  /**
   * `photos.reportId` is the back-link beside `reports.photoIds` (A10 / D186), and one id can only
   * point one way — so a photo documents one report, held at the write (Greptile P1 on PR #71):
   * both writers stamp the link, an edit clears it on a dropped photo, and a photo another report
   * already claims is refused rather than shared.
   */
  describe('the photo back-link (A10 / D186)', () => {
    async function seedUserWithPhoto(t: ReturnType<typeof convexTest>) {
      const { id } = await seedBody(t);
      const asUser = await seedUser(t, 'clerk_a');
      const photoOf = async () =>
        createPhotoAs(asUser, {
          storageId: await t.run((ctx) => ctx.storage.store(new Blob(['x']))),
          thumbStorageId: await t.run((ctx) => ctx.storage.store(new Blob(['t']))),
          placeOnMap: false,
        });
      return { bodyId: id, asUser, photoOf };
    }
    // `null` for "no link": a function result cannot carry `undefined`.
    const linkOf = (t: ReturnType<typeof convexTest>, photoId: Id<'photos'>) =>
      t.run(async (ctx) => (await ctx.db.get(photoId))?.reportId ?? null);

    test('create stamps it, and an edit moves it with the list', async () => {
      const t = convexTestWithGeo();
      const { bodyId, asUser, photoOf } = await seedUserWithPhoto(t);
      const first = await photoOf();
      const second = await photoOf();
      const reportId = await asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: bodyId,
        skateEndTime: SKATE_TIME,
        photoIds: [first, first], // the same id twice is one photo
      });
      expect((await t.run((ctx) => ctx.db.get(reportId)))?.photoIds).toEqual([first]);
      expect(await linkOf(t, first)).toBe(reportId);
      expect(await linkOf(t, second)).toBeNull();

      await asUser.mutation(api.reports.update, {
        reportId,
        skateEndTime: SKATE_TIME,
        photoIds: [second],
      });
      expect(await linkOf(t, first)).toBeNull();
      expect(await linkOf(t, second)).toBe(reportId);
    });

    test('a photo another report already documents is refused, on create and on edit', async () => {
      const t = convexTestWithGeo();
      const { bodyId, asUser, photoOf } = await seedUserWithPhoto(t);
      const shared = await photoOf();
      const owner = await asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: bodyId,
        skateEndTime: SKATE_TIME,
        photoIds: [shared],
      });
      await expect(
        asUser.mutation(api.reports.create, {
          ...OBSERVED,
          waterBodyId: bodyId,
          skateEndTime: SKATE_TIME,
          photoIds: [shared],
        }),
      ).rejects.toThrow(/another report/);
      const other = await asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: bodyId,
        skateEndTime: SKATE_TIME,
      });
      await expect(
        asUser.mutation(api.reports.update, {
          reportId: other,
          skateEndTime: SKATE_TIME,
          photoIds: [shared],
        }),
      ).rejects.toThrow(/another report/);
      // The refusal is the whole transaction: nothing moved.
      expect(await linkOf(t, shared)).toBe(owner);
      expect((await t.run((ctx) => ctx.db.get(other)))?.photoIds).toEqual([]);
    });
  });

  test('photos.create rejects an out-of-range coord (range guard, D42)', async () => {
    const t = convexTestWithGeo();
    const asUser = await seedUser(t, 'clerk_a');
    await expect(
      createPhotoAs(asUser, {
        storageId: await t.run((ctx) => ctx.storage.store(new Blob(['x']))),
        thumbStorageId: await t.run((ctx) => ctx.storage.store(new Blob(['t']))),
        placeOnMap: true,
        coord: { lat: 200, lng: 0 },
      }),
    ).rejects.toThrow(/out of range/i);
  });
});

/** An axis-aligned square polygon over [west,east]×[south,north] (coords are [lng, lat]). */
function square(west: number, south: number, east: number, north: number) {
  return {
    type: 'Polygon' as const,
    coordinates: [
      [
        [west, south],
        [east, south],
        [east, north],
        [west, north],
        [west, south],
      ],
    ],
  };
}

/** Seed nested VT town/county/state boundaries covering the seed body's centroid point {0.5, 0.5}. */
async function seedAdminAreas(t: ReturnType<typeof convexTest>) {
  await t.mutation(internal.adminAreas.importCanonical, {
    areas: [
      {
        externalId: 'relation/vt',
        name: 'Vermont',
        level: 'state' as const,
        state: 'VT',
        polygon: square(0, 0, 10, 10),
        bbox: { minLat: 0, minLng: 0, maxLat: 10, maxLng: 10 },
        centroid: { lat: 5, lng: 5 },
      },
      {
        externalId: 'relation/cc',
        name: 'Chittenden County',
        level: 'county' as const,
        state: 'VT',
        polygon: square(0, 0, 2, 2),
        bbox: { minLat: 0, minLng: 0, maxLat: 2, maxLng: 2 },
        centroid: { lat: 1, lng: 1 },
      },
      {
        externalId: 'relation/burl',
        name: 'Burlington',
        level: 'town' as const,
        state: 'VT',
        polygon: square(0, 0, 1, 1),
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        centroid: { lat: 0.5, lng: 0.5 },
      },
    ],
  });
}

const BURLINGTON_PLACE = { town: 'Burlington', county: 'Chittenden County', state: 'VT' };

describe('reports.create place stamp + skate window (Phase 05)', () => {
  test('stamps the point-derived place from the adminAreas resolver', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    await seedAdminAreas(t);
    const asUser = await seedUser(t, 'clerk_a');
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    const report = await t.run((ctx) => ctx.db.get(reportId));
    expect(report?.place).toEqual(BURLINGTON_PLACE);
  });

  test('omits place when the point resolves to no admin area', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t); // no admin areas seeded
    const asUser = await seedUser(t, 'clerk_a');
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    const report = await t.run((ctx) => ctx.db.get(reportId));
    expect(report?.place).toBeUndefined();
  });

  test('persists an optional skate start time', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const start = SKATE_TIME - 90 * 60 * 1000;
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      skateStartTime: start,
    });
    const report = await t.run((ctx) => ctx.db.get(reportId));
    expect(report?.skateStartTime).toBe(start);
    expect(report?.skateEndTime).toBe(SKATE_TIME);
  });

  test('rejects a start after the end (contract re-enforced server-side)', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    await expect(
      asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME,
        skateStartTime: SKATE_TIME + 1000,
      }),
    ).rejects.toThrow(/invalid_report/i);
  });

  test('refuses a skate of a day or more, on a create and an edit, and takes one a minute under', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const day = 24 * 60 * 60_000;
    const content = { ...OBSERVED, skateEndTime: SKATE_TIME };
    const words = /whole day or more on the ice/;
    await expect(
      asUser.mutation(api.reports.create, {
        ...content,
        waterBodyId: id,
        skateStartTime: SKATE_TIME - day,
      }),
    ).rejects.toThrow(words);
    const reportId = await asUser.mutation(api.reports.create, {
      ...content,
      waterBodyId: id,
      skateStartTime: SKATE_TIME - day + 60_000,
    });
    // One posted before there was a rule: any edit of it has to put the times right too.
    await t.run((ctx) => ctx.db.patch(reportId, { skateStartTime: SKATE_TIME - day - 3_600_000 }));
    const edit = (skateStartTime?: number) =>
      asUser.mutation(api.reports.update, {
        ...content,
        reportId,
        ...(skateStartTime !== undefined ? { skateStartTime } : {}),
      });
    await expect(edit(SKATE_TIME - day - 3_600_000)).rejects.toThrow(words);
    await edit();
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.skateStartTime).toBeUndefined();
  });
});

describe('posts.listFeed (global newsfeed, Phase 05)', () => {
  const ALL = { paginationOpts: { numItems: 50, cursor: null } };

  test('orders by skate-end time desc across bodies; excludes hidden/removed (D28/D32)', async () => {
    const t = convexTestWithGeo();
    const { id: a } = await seedBody(t, 'osm/a');
    const { id: b } = await seedBody(t, 'osm/b');
    const asUser = await seedUser(t, 'clerk_a');
    const older = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: a,
      skateEndTime: SKATE_TIME - 5000,
    });
    const newer = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: b,
      skateEndTime: SKATE_TIME,
    });
    const hidden = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: a,
      skateEndTime: SKATE_TIME + 1000,
    });
    await t.run((ctx) => ctx.db.patch(hidden, { moderationStatus: 'hidden' }));

    const res = await t.withIdentity(READER).query(api.posts.listFeed, ALL);
    expect(cards(res).map((c) => c.reportId)).toEqual([newer, older]);
  });

  test('hidden reports never consume page slots — a small page stays full of visible ones', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const asMod = await seedUser(t, 'clerk_mod');
    await t.run(async (ctx) => {
      const mod = await ctx.db
        .query('profiles')
        .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', 'clerk_mod'))
        .unique();
      if (mod) await ctx.db.patch(mod._id, { role: 'moderator' });
    });
    // Interleave hidden and visible so a naive filter-after-paginate would yield a short/empty page.
    // Hidden through moderation, which is what keeps the Post's gate stored (A10-2): the last visible
    // member going hides its Post, so the feed's index range never holds an empty Post.
    const created: { reportId: string; hidden: boolean }[] = [];
    for (let i = 0; i < 6; i++) {
      const reportId = await asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME + i,
      });
      const hidden = i % 2 === 0;
      if (hidden) {
        await asMod.mutation(api.moderation.setModerationStatus, {
          targetType: 'report',
          targetId: reportId,
          status: 'hidden',
          reason: 'test',
        });
      }
      created.push({ reportId, hidden });
    }
    const visibleIds = new Set(created.filter((c) => !c.hidden).map((c) => c.reportId));

    // A page of 2 must come back full — hidden rows are gated in-index, not after paginate.
    const first = await t.withIdentity(READER).query(api.posts.listFeed, {
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(first.page).toHaveLength(2);
    expect(cards(first).every((c) => visibleIds.has(c.reportId))).toBe(true);

    const second = await t.withIdentity(READER).query(api.posts.listFeed, {
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    });
    expect(second.page).toHaveLength(1);
    expect(second.isDone).toBe(true);
  });

  test("a blocked author's report is STILL returned, carrying blocked: true (D3)", async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_author');
    const asViewer = await seedUser(t, 'clerk_viewer');
    await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    await t.run(async (ctx) => {
      const profs = await ctx.db.query('profiles').collect();
      const author = profs.find((p) => p.clerkUserId === 'clerk_author');
      const viewer = profs.find((p) => p.clerkUserId === 'clerk_viewer');
      if (!author || !viewer) throw new Error('seed failed');
      await ctx.db.insert('blocks', {
        blockerId: viewer._id,
        blockedId: author._id,
        createdAt: Date.now(),
      });
    });

    const blocked = await asViewer.query(api.posts.listFeed, ALL);
    expect(blocked.page).toHaveLength(1);
    expect(cards(blocked)[0]?.blocked).toBe(true);

    // The one who was blocked is shown nothing of it, on the blocker's own report (D719).
    const { id: other } = await seedBody(t, 'osm/2', 'Lake Fairlee');
    const theirs = await asViewer.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: other,
      skateEndTime: SKATE_TIME,
    });
    const seen = cards(await asAuthor.query(api.posts.listFeed, ALL));
    expect(seen.find((c) => c.reportId === theirs)?.blocked).toBe(false);

    // An unrelated viewer (and anon) sees the same report, not de-emphasized.
    const anon = await t.withIdentity(READER).query(api.posts.listFeed, ALL);
    expect(cards(anon)[0]?.blocked).toBe(false);
  });

  test('enriches with body name, point-derived place, author, and photo thumbnails', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    await seedAdminAreas(t);
    const asUser = await seedUser(t, 'clerk_a');
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(['full'])));
    const thumbStorageId = await t.run((ctx) => ctx.storage.store(new Blob(['thumb'])));
    const photoId = await createPhotoAs(asUser, {
      storageId,
      thumbStorageId,
      placeOnMap: false,
    });
    await asUser.mutation(api.reports.create, {
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      iceTypes: ['black_ice'],
      skateQuality: 'great',
      photoIds: [photoId],
    });

    const res = await t.withIdentity(READER).query(api.posts.listFeed, ALL);
    const card = cards(res)[0];
    expect(card?.bodyName).toBe('Lake Morey');
    expect(card?.place).toEqual(BURLINGTON_PLACE);
    // A freshly-seeded author (0 points, createdAt = now) derives the cosmetic `new` trust class (D50).
    expect(card?.author).toEqual({
      displayName: 'clerk_a',
      username: 'clerk_a',
      trustClass: 'new',
    });
    expect(card?.skateQuality).toBe('great');
    expect(card?.iceTypes).toEqual(['black_ice']);
    expect(card?.photoThumbUrls).toHaveLength(1);
    expect(card?.photoThumbUrls[0]).toBeTruthy();
  });

  test('paginates via the cursor', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    for (let i = 0; i < 3; i++) {
      await asUser.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: SKATE_TIME + i,
      });
    }
    const first = await t.withIdentity(READER).query(api.posts.listFeed, {
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(first.page).toHaveLength(2);
    expect(first.isDone).toBe(false);
    const second = await t.withIdentity(READER).query(api.posts.listFeed, {
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    });
    expect(second.page).toHaveLength(1);
  });

  test('degrades gracefully when the author profile is gone (anonymized/deleted)', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_gone');
    await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    // Hard-delete the author row (a raw teardown the app never does — deletion anonymizes, D33).
    await t.run(async (ctx) => {
      const author = (await ctx.db.query('profiles').collect()).find(
        (p) => p.clerkUserId === 'clerk_gone',
      );
      if (author) await ctx.db.delete(author._id);
    });
    const res = await t.withIdentity(READER).query(api.posts.listFeed, ALL);
    expect(cards(res)[0]?.author).toEqual({
      displayName: 'Unknown',
      username: '',
      trustClass: null,
    });
  });

  test('resolves a merged body to its survivor name (D36)', async () => {
    (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = true; // a bare fixture write of a body's name (D359)
    const t = convexTestWithGeo();
    const { id: loser } = await seedBody(t, 'osm/loser');
    const { id: survivor } = await seedBody(t, 'osm/survivor');
    await t.run((ctx) => ctx.db.patch(survivor, { name: 'Survivor Lake' }));
    const asUser = await seedUser(t, 'clerk_a');
    // Report attaches to the loser; then the loser is merged into the survivor.
    await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: loser,
      skateEndTime: SKATE_TIME,
    });
    await t.run((ctx) => ctx.db.patch(loser, { mergedIntoId: survivor, dedupStatus: 'merged' }));

    const res = await t.withIdentity(READER).query(api.posts.listFeed, ALL);
    expect(cards(res)[0]?.bodyName).toBe('Survivor Lake');
  });
});

describe('posts.listFeed filters + the favorite flag (Phase 04, D292)', () => {
  const ALL = { paginationOpts: { numItems: 50, cursor: null } };

  test('quality floor narrows the feed but keeps reports missing a quality (include-unknown)', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const great = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME + 2,
      skateQuality: 'great',
    });
    const poor = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME + 1,
      skateQuality: 'poor',
    });
    const unrated = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });

    const res = await asUser.query(api.posts.listFeed, {
      ...ALL,
      filters: { qualityFloor: 'good' },
    });
    const ids = cards(res).map((c) => c.reportId);
    expect(ids).toContain(great);
    expect(ids).toContain(unrated); // missing quality ⇒ included
    expect(ids).not.toContain(poor);
  });

  test('distance filter drops out-of-band lakes but exempts favorites', async () => {
    const t = convexTestWithGeo();
    // Two bodies: one near the home (in the 30 band), one far (out of all bands).
    const near = await seedBody(t, 'osm/near');
    const far = await seedBody(t, 'osm/far');
    // Move the far body's centroid far away so it's beyond the outer radius.
    await t.run((ctx) => patchBody(ctx, far.id, { centroid: { lat: 40, lng: -100 } }));
    const asUser = await seedUser(t, 'clerk_a');
    const nearReport = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: near.id,
      skateEndTime: SKATE_TIME + 1,
    });
    const farReport = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: far.id,
      skateEndTime: SKATE_TIME,
    });

    // Give the viewer a 30-band polygon covering the near body (centroid 0.5,0.5) + a small outer radius.
    await t.run(async (ctx) => {
      const p = (await ctx.db.query('profiles').collect())[0];
      if (!p) throw new Error('no profile');
      await ctx.db.patch(p._id, {
        homeCoord: { lat: 0.5, lng: 0.5 },
        cachedIsochrones: {
          band30: {
            type: 'Polygon',
            coordinates: [
              [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 1],
                [0, 0],
              ],
            ],
          },
        },
        outerRadiusMeters: 50_000,
      });
    });

    // Radius filter at 30 keeps only the near body.
    const filtered = await asUser.query(api.posts.listFeed, {
      ...ALL,
      filters: { radiusMinutes: 30 },
    });
    expect(cards(filtered).map((c) => c.reportId)).toEqual([nearReport]);

    // Favorite the far body → it's exempt from the distance filter and comes back, flagged.
    await asUser.mutation(api.waterBodyFavorites.toggle, { waterBodyId: far.id });
    const withFav = await asUser.query(api.posts.listFeed, {
      ...ALL,
      filters: { radiusMinutes: 30 },
    });
    const ids = cards(withFav).map((c) => c.reportId);
    expect(ids).toContain(nearReport);
    expect(ids).toContain(farReport);
    expect(cards(withFav).find((c) => c.reportId === farReport)?.isFavorite).toBe(true);
    expect(cards(withFav).find((c) => c.reportId === nearReport)?.isFavorite).toBe(false);
  });

  test('a favorite is flagged but keeps its place: the page stays newest first (D292)', async () => {
    const t = convexTestWithGeo();
    const a = await seedBody(t, 'osm/a');
    const b = await seedBody(t, 'osm/b');
    const asUser = await seedUser(t, 'clerk_a');
    const newest = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: a.id,
      skateEndTime: SKATE_TIME + 10,
    });
    const oldestFav = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: b.id,
      skateEndTime: SKATE_TIME,
    });
    await asUser.mutation(api.waterBodyFavorites.toggle, { waterBodyId: b.id });

    const res = await asUser.query(api.posts.listFeed, ALL);
    // Both present, newest skate first: the client lifts a favorite within its recency section
    // (`latestFeedSections`); a server reorder would split one section around an older favorite.
    expect(cards(res).map((c) => c.reportId)).toEqual([newest, oldestFav]);
    expect(cards(res).map((c) => c.isFavorite)).toEqual([false, true]);
  });

  test('unfiltered feed for a viewer with no home/favorites is exactly Phase 05', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const r = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    const res = await asUser.query(api.posts.listFeed, ALL);
    expect(cards(res).map((c) => c.reportId)).toEqual([r]);
    expect(cards(res)[0]?.isFavorite).toBe(false);
  });
});

/** Like `convexTestWithGeo`, but with schema validation OFF — mirrors the Phase-03/5 migration dance
 *  (temporarily `schemaValidation: false` on a deployment with drift), so a legacy `skateTime`-shaped
 *  report can be seeded to exercise the rename migration. */
function convexTestNoValidation() {
  const t = convexTest(defineSchema(schema.tables, { schemaValidation: false }), modules);
  return t;
}

describe('reports.renameSkateTimeToSkateEndTime (Phase 05 migration)', () => {
  test('copies legacy skateTime → skateEndTime, drops the old field, and stamps place', async () => {
    const t = convexTestNoValidation();
    const { id } = await seedBody(t);
    await seedAdminAreas(t);
    await seedUser(t, 'clerk_a');
    const authorId = (await t.run((ctx) => ctx.db.query('profiles').collect()))[0]?._id;
    if (!authorId) throw new Error('seed failed');

    // A legacy report as it existed before the rename: `skateTime`, no `skateEndTime`, no `place`.
    // The field is off the current schema, so the value is cast past the typed insert (validation is
    // off on this instance, matching the production migration window).
    const legacyReport: Record<string, unknown> = {
      authorId,
      waterBodyId: id,
      point: { lat: 0.5, lng: 0.5 },
      skateTime: SKATE_TIME,
      reportTime: SKATE_TIME,
      source: 'native',
      iceTypes: [],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible',
      hazardIdsCreated: [],
      createdAt: SKATE_TIME,
      updatedAt: SKATE_TIME,
    };
    const legacyId = await t.run((ctx) => ctx.db.insert('reports', legacyReport as never));

    const result = await t.mutation(internal.reports.renameSkateTimeToSkateEndTime, {});
    expect(result.renamed).toBeGreaterThanOrEqual(1);
    expect(result.placed).toBeGreaterThanOrEqual(1);

    const migrated = await t.run((ctx) => ctx.db.get(legacyId));
    expect(migrated?.skateEndTime).toBe(SKATE_TIME);
    expect((migrated as { skateTime?: number }).skateTime).toBeUndefined();
    expect(migrated?.place).toEqual(BURLINGTON_PLACE);
  });

  test('is idempotent — a second run renames nothing and re-stamps nothing new', async () => {
    const t = convexTestNoValidation();
    const { id } = await seedBody(t);
    await seedAdminAreas(t);
    const asUser = await seedUser(t, 'clerk_a');
    // A modern report (already has skateEndTime + place) is untouched by the migration.
    await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    const result = await t.mutation(internal.reports.renameSkateTimeToSkateEndTime, {});
    expect(result).toMatchObject({ total: 1, renamed: 0, placed: 0, isDone: true }); // paginated (A01)
  });

  test('a cleanup-only patch (dangling skateTime, skateEndTime already set) is not counted as a rename', async () => {
    const t = convexTestNoValidation();
    const { id } = await seedBody(t);
    await seedAdminAreas(t);
    const asUser = await seedUser(t, 'clerk_a');
    // A report already migrated (has skateEndTime + place) but still carrying a dangling legacy
    // `skateTime` — a half-applied earlier run. The migration should drop the stray field without
    // reporting a rename that didn't happen.
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    await t.run((ctx) => ctx.db.patch(reportId, { skateTime: SKATE_TIME - 1 } as never));

    const result = await t.mutation(internal.reports.renameSkateTimeToSkateEndTime, {});
    expect(result.renamed).toBe(0);

    const cleaned = await t.run((ctx) => ctx.db.get(reportId));
    expect(cleaned?.skateEndTime).toBe(SKATE_TIME);
    expect((cleaned as { skateTime?: number }).skateTime).toBeUndefined();
  });
});

describe('reports counters + offline read-cache', () => {
  test('create increments the author’s reportCount (the profile total)', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_author');
    await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME + 1,
    });
    const author = await t.run((ctx) =>
      ctx.db
        .query('profiles')
        .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', 'clerk_author'))
        .unique(),
    );
    expect(author?.reportCount).toBe(2);
  });

  test('recentCardsForBodies returns the freshest ≤5 cards per body within 72h, newest first', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_author');
    const now = Date.now();
    // Six recent reports + one older than the 72h window.
    for (let i = 0; i < 6; i++) {
      await asAuthor.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: now - i * 1000,
      });
    }
    await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: now - 100 * 60 * 60 * 1000, // ~100h ago — outside the window
    });

    const cards = await t
      .withIdentity(READER)
      .query(api.reports.recentCardsForBodies, { waterBodyIds: [id] });
    expect(cards).toHaveLength(5); // capped at 5, the stale one excluded
    expect(cards.every((c) => c.waterBodyId === id)).toBe(true);
    // Newest-first within the window.
    for (let i = 1; i < cards.length; i++) {
      expect(cards[i - 1]?.skateEndTime).toBeGreaterThan(cards[i]?.skateEndTime ?? 0);
    }
  });

  test('recentCardsForBodies is empty for no ids', async () => {
    const t = convexTestWithGeo();
    expect(
      await t.withIdentity(READER).query(api.reports.recentCardsForBodies, { waterBodyIds: [] }),
    ).toEqual([]);
  });

  test("a blocked author's report is carried, flagged, and counted — one rule for every count (D13)", async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_author');
    const asViewer = await seedUser(t, 'clerk_viewer');
    await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: Date.now(),
    });
    const [viewerId, authorId] = await t.run(async (ctx) => {
      const byClerk = (c: string) =>
        ctx.db
          .query('profiles')
          .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', c))
          .unique();
      return [(await byClerk('clerk_viewer'))?._id, (await byClerk('clerk_author'))?._id];
    });
    if (!viewerId || !authorId) throw new Error('seed');
    await t.run((ctx) =>
      ctx.db.insert('blocks', { blockerId: viewerId, blockedId: authorId, createdAt: Date.now() }),
    );
    const cards = await asViewer.query(api.reports.recentCardsForBodies, { waterBodyIds: [id] });
    expect(cards.map((c) => c.blocked)).toEqual([true]);
    const counts = await asViewer.query(api.reports.recentCountsForBodies, { waterBodyIds: [id] });
    expect(counts[id]?.count).toBe(1);
  });

  test('recentCountsForBodies: count and cap per body over the same window as the cards', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const { id: quiet } = await seedBody(t, 'osm/2');
    const asAuthor = await seedUser(t, 'clerk_author');
    const now = Date.now();
    for (let i = 0; i < 6; i++) {
      await asAuthor.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: id,
        skateEndTime: now - i * 1000,
      });
    }
    await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: quiet,
      skateEndTime: now - 100 * 60 * 60 * 1000, // outside the window
    });
    const counts = await t.query(api.reports.recentCountsForBodies, {
      waterBodyIds: [id, quiet, id],
    });
    expect(counts).toEqual({
      [id]: { count: 5, capped: true, newestSkateEndTime: now },
      [quiet]: { count: 0, capped: false },
    });
  });

  test('recentCountsForBodies refuses an unbounded ask', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const many = Array.from({ length: RECENT_COUNTS_MAX_BODIES + 1 }, () => id);
    // Duplicates collapse, so the same id many times is one body.
    expect(
      Object.keys(await t.query(api.reports.recentCountsForBodies, { waterBodyIds: many })),
    ).toHaveLength(1);
    const ids = await t.run(async (ctx) => {
      const out = [];
      for (let i = 0; i <= RECENT_COUNTS_MAX_BODIES; i++) {
        out.push(
          await ctx.db.insert('waterBodies', {
            source: 'osm',
            name: `P${i}`,
            searchText: `P${i}`,
            type: 'lakePond',
            polygon: POLYGON,
            bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
            centroid: { lat: 0.5, lng: 0.5 },
            dedupStatus: 'clean',
            createdAt: NOW,
          }),
        );
      }
      return out;
    });
    await expect(t.query(api.reports.recentCountsForBodies, { waterBodyIds: ids })).rejects.toThrow(
      /At most/,
    );
  });
});

/**
 * A body's map summary (A06c §5). `seedBody` returns an untyped id, so `db.get` widens to the union of
 * every table's document and `summary` is invisible without narrowing.
 */
async function cardFor(t: ReturnType<typeof convexTest>, bodyId: string) {
  return t.run(async (ctx) => (await ctx.db.get(bodyId as Id<'waterBodies'>))?.summary);
}

describe('reports.update refreshes the map summary (Greptile P1, 2026-08-10)', () => {
  const DAY = 86_400_000;

  /**
   * `update` patches `skateEndTime` and `skateQuality`, and both feed `waterBodies.summary`
   * directly. Before this fix nothing recomputed on edit, so a re-dated or re-rated report left the
   * map card wrong until the six-hourly sweep — while `lib/bodySummary.ts` claimed the write paths
   * were "exact by construction rather than exact-until-a-path-is-missed".
   */
  test('re-dating a report out of the window drops it from the card immediately', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asAuthor = await seedUser(t, 'clerk_edit_window');
    const recent = Date.now() - 2 * DAY;

    const reportId = await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: recent,
      skateQuality: 'good',
    });
    expect((await cardFor(t, id))?.recentReportCount).toBe(1);

    // Push it well outside SUMMARY_RECENT_DAYS.
    await asAuthor.mutation(api.reports.update, {
      reportId,
      skateEndTime: Date.now() - 40 * DAY,
      skateQuality: 'good',
    });

    expect((await cardFor(t, id))?.recentReportCount).toBe(0);
  });

  test('re-rating a report moves the D86 mark without waiting for the sweep', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const recent = Date.now() - 2 * DAY;

    // Three rated reports clear the quorum; all "poor" ⇒ one dot.
    const authors = [];
    for (let i = 0; i < 3; i++) authors.push(await seedUser(t, `clerk_edit_rate_${i}`));
    const ids = [];
    for (const author of authors) {
      ids.push(
        await author.mutation(api.reports.create, {
          ...OBSERVED,
          waterBodyId: id,
          skateEndTime: recent,
          skateQuality: 'poor',
        }),
      );
    }
    expect((await cardFor(t, id))?.qualityDots).toBe(1);

    // One author changes their mind: (1 + 1 + 4) / 3 = 2 ⇒ two dots.
    await authors[0]?.mutation(api.reports.update, {
      reportId: ids[0] as Id<'reports'>,
      skateEndTime: recent,
      skateQuality: 'great',
    });

    expect((await cardFor(t, id))?.qualityDots).toBe(2);
  });
});

describe('creation recomputes the SURVIVOR body’s card (Greptile P1, 2026-08-10)', () => {
  const DAY = 86_400_000;

  /**
   * An offline draft can hold a body id that was merged away before the queue flushed (D36, Phase 02a §6.2).
   * `create` sends the report to the canonical survivor — so the card that must move is the
   * survivor's. Recomputing the requested id refreshes a row nothing renders (a merged body is
   * unlisted) and leaves the visible card stale until the sweep.
   */
  test('a report filed against a merged-away body updates the survivor’s card, not the loser’s', async () => {
    const t = convexTestWithGeo();
    const loser = await seedBody(t, 'osm/loser');
    const survivor = await seedBody(t, 'osm/survivor');
    await t.run((ctx) =>
      ctx.db.patch(loser.id, { dedupStatus: 'merged', mergedIntoId: survivor.id }),
    );
    const asAuthor = await seedUser(t, 'clerk_merged_card');

    await asAuthor.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: loser.id, // the stale id the draft was carrying
      skateEndTime: Date.now() - 2 * DAY,
      skateQuality: 'good',
    });

    expect((await cardFor(t, survivor.id))?.recentReportCount).toBe(1);
    // And the loser's card stays empty — it is not where the report went.
    expect((await cardFor(t, loser.id))?.recentReportCount ?? 0).toBe(0);
  });
});

describe('signed out, reports, their photos and people’s names read as nothing (B07-2)', () => {
  test('every gated read answers empty without an identity, and in full with one', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      // Inside the 72 hours the recent cards read.
      skateEndTime: NOW - 3_600_000,
      notes: 'glassy',
    });
    const authorId = (await t.run((ctx) => ctx.db.get(reportId)))?.authorId as Id<'profiles'>;
    const page = { paginationOpts: { numItems: 10, cursor: null } };
    const reads = (as: { query: typeof t.query }) =>
      Promise.all([
        as.query(api.reports.get, { reportId }),
        as.query(api.reports.listCardsByWaterBody, { waterBodyId: id, ...page }),
        as.query(api.reports.listByWaterBody, { waterBodyId: id, ...page }),
        as.query(api.reports.recentCardsForBodies, { waterBodyIds: [id] }),
        as.query(api.posts.listFeed, page),
        as.query(api.posts.searchFeed, { query: 'glassy', ...page }),
        as.query(api.posts.getForReport, { reportId }),
        as.query(api.profiles.publicByIds, { profileIds: [authorId] }),
        as.query(api.profiles.getPublicProfile, { username: 'clerk_a' }),
        as.query(api.search.resolveRecents, {
          picks: [
            { kind: 'skater', id: 'clerk_a' },
            { kind: 'water_body', id },
          ],
        }),
      ]);
    const [report, cards, docs, recent, feed, search, post, names, profile, recents] =
      await reads(t);
    expect(report).toBeNull();
    expect(cards.page).toEqual([]);
    expect(docs.page).toEqual([]);
    expect(recent).toEqual([]);
    expect(feed.page).toEqual([]);
    expect(search.page).toEqual([]);
    expect(post).toBeNull();
    expect(names).toEqual({});
    expect(profile).toBeNull();
    // The lake still resolves; the skater's name and avatar do not.
    expect(recents[0]).toBeNull();
    expect(recents[1]).toMatchObject({ kind: 'water_body' });

    const signedIn = await reads(t.withIdentity(READER));
    expect(signedIn[0]?._id).toBe(reportId);
    expect(signedIn[1].page).toHaveLength(1);
    expect(signedIn[2].page).toHaveLength(1);
    expect(signedIn[3]).toHaveLength(1);
    expect(signedIn[4].page).toHaveLength(1);
    expect(signedIn[7][authorId]?.displayName).toBe('clerk_a');
    expect(signedIn[8]?.displayName).toBe('clerk_a');
    expect(signedIn[9][0]).toMatchObject({ kind: 'skater', displayName: 'clerk_a' });
  });

  test('the rest of a report answer empty too: comments, photos, its track, the asks', async () => {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    expect(await t.query(api.comments.listByReport, { reportId })).toEqual([]);
    expect(await t.query(api.photos.getUrls, { reportId })).toEqual([]);
    expect(await t.query(api.gpsActivities.getForReport, { reportId })).toBeNull();
    expect(await t.query(api.reports.recommended, {})).toEqual([]);
    expect(await t.query(api.posts.listFavoritePosts, {})).toEqual([]);
    expect(await t.query(api.profiles.searchProfiles, { query: 'clerk' })).toEqual([]);
    expect(await t.query(api.bounties.listForBody, { waterBodyId: id })).toEqual([]);
    expect(await t.query(api.bounties.listOpen, {})).toEqual([]);
  });
});

describe('reports.lakeOfLink: what a report’s link says to somebody signed out (D672)', () => {
  async function seedLinked() {
    const t = convexTestWithGeo();
    const { id } = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      notes: 'glassy',
    });
    return { t, lakeId: id, reportId, ask: () => t.query(api.reports.lakeOfLink, { reportId }) };
  }

  test('the lake’s name, and only that', async () => {
    const { ask } = await seedLinked();
    // The whole answer: a string has nowhere to put an author, a day or what it said.
    expect(await ask()).toBe('Lake Morey');
  });

  test('hidden, removed, gone and mistyped are one answer', async () => {
    const { t, reportId, ask } = await seedLinked();
    for (const moderationStatus of ['hidden', 'removed'] as const) {
      await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus }));
      expect(await ask()).toBeNull();
    }
    await t.run((ctx) => ctx.db.delete(reportId));
    expect(await ask()).toBeNull();
    expect(await t.query(api.reports.lakeOfLink, { reportId: 'no-such-report' })).toBeNull();
  });

  test('another table’s id is nobody’s report', async () => {
    const { t, lakeId } = await seedLinked();
    expect(await t.query(api.reports.lakeOfLink, { reportId: lakeId })).toBeNull();
  });

  test('a merged lake is named as the one it became', async () => {
    const { t, lakeId, ask } = await seedLinked();
    const { id: survivorId } = await seedBody(t, 'osm/2', 'Lake Fairlee');
    await t.run((ctx) =>
      patchBody(ctx, lakeId, { mergedIntoId: survivorId, dedupStatus: 'merged' }),
    );
    expect(await ask()).toBe('Lake Fairlee');
  });

  test('a lake with no name, or not on the map, is not said', async () => {
    const { t, lakeId, ask } = await seedLinked();
    await t.run((ctx) => patchBody(ctx, lakeId, { name: '' }));
    expect(await ask()).toBeNull();
    await t.run((ctx) => patchBody(ctx, lakeId, { name: 'Lake Morey', reviewStatus: 'rejected' }));
    expect(await ask()).toBeNull();
  });
});
