import {
  AUDIT_REASON_MAX,
  AUDIT_REASON_TOO_LONG,
  DORMANT_MIN_VISIBLE_ZOOM,
  HARD_MIN_SURFACE_AREA_SQM,
  isActive,
  meetsAreaFloor,
  type ReviewReason,
  satelliteImageryAvailable,
  standingOf,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test, vi } from 'vitest';
import { patchBody } from '../test/bodyFixtures';
import { bodiesCoveringBox } from '../test/oldNearRead';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { rebuildBodyLibrary } from './lib/bodyLibrary';
import { bodyWeatherCell } from './lib/sampling';
import schema from './schema';
import {
  AUTOSELECT_BUFFER_M,
  footprintMoved,
  MAP_TILE_LIMIT,
  RESOLVE_BUFFER_MAX_M,
  resolveBuffer,
  searchByNameImpl,
} from './waterBodies';

/**
 * D189's minimum set (A10-2: `posts.create` holds every new Report to it, and `reports.create` is
 * that path) in the two values nothing downstream reads — no corroboration, no filter, no card —
 * so a fixture stays about what its test is about.
 */
const OBSERVED = { suitability: 'experienced_only' as const, surfaceTags: ['glass' as const] };

const modules = import.meta.glob('./**/*.*s');

type Box = { minLat: number; minLng: number; maxLat: number; maxLng: number };

/**
 * The map's old viewport read, `listInViewport`, minus its favorites (B01-3x retired the query; the
 * tiles and `mapRowsForUser` replaced it): the shared cell walk at a zoom, whose rules these tests
 * pin and which `mapTiles.mapTile` and the containment lookups still run.
 */
async function viewportBodies(
  t: ReturnType<typeof convexTest>,
  { viewport, zoom, limit = MAP_TILE_LIMIT }: { viewport: Box; zoom: number; limit?: number },
) {
  return t.run(async (ctx) => [
    ...(await bodiesCoveringBox(ctx, viewport, { zoom: Math.floor(zoom), limit })).byId.values(),
  ]);
}

/** What one walk cost (the retired `viewportReadStats`), with a row budget `maxRows` for one call. */
async function viewportStats(
  t: ReturnType<typeof convexTest>,
  {
    viewport,
    zoom,
    maxRows,
    names,
  }: { viewport: Box; zoom: number; maxRows?: number; names?: boolean },
) {
  return t.run(async (ctx) => {
    const { byId, truncated, rowsRead, cellsScanned } = await bodiesCoveringBox(ctx, viewport, {
      zoom: Math.floor(zoom),
      limit: MAP_TILE_LIMIT,
      ...(maxRows === undefined ? {} : { maxRows }),
    });
    return {
      bodies: byId.size,
      cellsScanned,
      cellRowsRead: rowsRead,
      truncated,
      ...(names ? { names: [...byId.values()].map((b) => b.name) } : {}),
    };
  });
}

/** A `convexTest` instance. (It used to register the geospatial component; A01 retired it.) */
function convexTestWithGeo() {
  const t = convexTest(schema, modules);
  return t;
}

/** A viewport (bbox) centered on SAMPLE_BODY's centroid, and one far away. */
const VIEWPORT_CONTAINING = { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 };
const VIEWPORT_ELSEWHERE = { minLat: 40, minLng: -80, maxLat: 41, maxLng: -79 };

type Role = 'member' | 'moderator' | 'admin';
type Status = Doc<'profiles'>['status'];

const SAMPLE_BODY = {
  name: 'Lake Morey',
  searchText: 'Lake Morey',
  type: 'lakePond' as const,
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
};

/**
 * A canonical (OSM) body as the ETL would hand it to `importCanonical`.
 *
 * **`osmId` is now required in practice** (A07a / D93): the upsert keys on the catalog ids, and a
 * record carrying none cannot be identified at all — `resolveUpsert` returns `conflict` rather than
 * inventing one. It used to be derived from `source` + `externalId`, which is the conflation D93
 * exists to undo.
 */
const CANONICAL_ITEM = {
  source: 'osm' as const,
  externalId: 'osm/way/1',
  osmId: 'osm/way/1',
  name: 'Lake Champlain',
  type: 'lakePond' as const,
  polygon: SAMPLE_BODY.polygon,
  bbox: SAMPLE_BODY.bbox,
  centroid: SAMPLE_BODY.centroid,
  surfaceAreaSqM: 1_000_000,
  // The region rule's answer (D266) — every record carries one.
  states: ['VT'],
};

/** `onlyBodyId` from inside an existing `t.run` context. */
// biome-ignore lint/suspicious/noExplicitAny: convex-test's ctx type is not exported.
async function onlyBodyIdIn(ctx: any): Promise<Id<'waterBodies'>> {
  const rows = await ctx.db.query('waterBodies').collect();
  return rows[0]._id as Id<'waterBodies'>;
}

/** The `_id` of the single water body in the DB (import/seed helpers create exactly one). */
async function onlyBodyId(t: ReturnType<typeof convexTest>): Promise<Id<'waterBodies'>> {
  const bodies = await t.run((ctx) => ctx.db.query('waterBodies').collect());
  const id = bodies[0]?._id;
  if (!id) throw new Error('expected exactly one water body');
  return id;
}

/** Seed a provisioned profile with a given role/status and return an identity-scoped tester. */
async function seedUser(
  t: ReturnType<typeof convexTest>,
  subject: string,
  role: Role = 'member',
  status: Status = 'active',
  suspendedUntil?: number,
) {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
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
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status,
      ...(suspendedUntil !== undefined ? { suspendedUntil } : {}),
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject });
}

/**
 * Seed a recorded skate for `subject` and return the `create` args derived from it.
 *
 * Phase 08 made `waterBodies.create` **path-only** (D14/D36): the client cannot supply a polygon at
 * all — the server derives it from a trusted GPS track. So every create test now needs a real
 * recorded activity behind it, which is the point: there is no way to mint a body without one.
 *
 * The track is a ~1 km line well away from the fixtures at 0..1, so it never dedup-matches them.
 */
async function seedTrackCreateArgs(
  t: ReturnType<typeof convexTest>,
  subject: string,
  overrides: { name?: string; lat?: number; lng?: number } = {},
) {
  const lat = overrides.lat ?? 20;
  const lng = overrides.lng ?? 20;
  const profiles = await t.run((ctx) => ctx.db.query('profiles').collect());
  const profile = profiles.find((p) => p.clerkUserId === subject);
  if (!profile) throw new Error(`no profile for ${subject}`);
  const activityId = await t.run((ctx) =>
    ctx.db.insert('gpsActivities', {
      userId: profile._id,
      provider: 'native' as const,
      providerActivityId: `track-${subject}-${lat}-${lng}`,
      sportType: 'IceSkate',
      startTime: Date.now() - 3_600_000,
      endTime: Date.now(),
      path: {
        type: 'LineString' as const,
        coordinates: Array.from({ length: 12 }, (_, i) => [lng + i * 0.001, lat]),
      },
      promptState: 'pending' as const,
      detectedAt: Date.now(),
    }),
  );
  return {
    name: overrides.name ?? 'Lake Morey',
    type: 'lakePond' as const,
    activityId,
    confirmedNew: true,
  };
}

/**
 * A pond, and a skate whose recorder kept a point a kilometer: the pond lies at the middle of the
 * track, between two of its points, so matching the track finds nothing there while the shape drawn
 * from it does. That leaves the ranked matches, and the verdict stamped on the drawing, to say so.
 */
async function seedPondBetweenPoints(
  t: ReturnType<typeof convexTest>,
  asMember: ReturnType<ReturnType<typeof convexTest>['withIdentity']>,
) {
  const at = (lngs: number[]) => ({
    path: { type: 'LineString' as const, coordinates: lngs.map((lng) => [lng, 20]) },
  });
  const pond = await seedTrackCreateArgs(t, 'clerk_member', { name: 'Hidden Pond' });
  await t.run((ctx) =>
    ctx.db.patch(pond.activityId, at(Array.from({ length: 12 }, (_, i) => 20.0545 + i * 1e-4))),
  );
  const pondId = await asMember.mutation(api.waterBodies.create, pond);
  const skate = await seedTrackCreateArgs(t, 'clerk_member', {
    name: 'Hidden Pond',
    lng: 20.0001,
  });
  await t.run((ctx) =>
    ctx.db.patch(skate.activityId, at(Array.from({ length: 12 }, (_, i) => 20 + i * 0.01))),
  );
  return { pondId, skate };
}

describe('waterBodies.create (path-only, D14/D36)', () => {
  test('rejects unauthenticated callers', async () => {
    const t = convexTestWithGeo();
    await seedUser(t, 'clerk_member');
    const args = await seedTrackCreateArgs(t, 'clerk_member');
    await expect(t.mutation(api.waterBodies.create, args)).rejects.toThrow(/not authenticated/i);
  });

  test('rejects a minor — read-only (D41)', async () => {
    const t = convexTestWithGeo();
    await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: 'clerk_minor',
        displayName: 'minor',
        username: 'minor',
        driveTimePrefMinutes: 60,
        profileVisibility: 'private' as const,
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
        dateOfBirth: Date.UTC(new Date().getUTCFullYear() - 16, 0, 1),
        reputationPoints: 0,
        role: 'member' as const,
        status: 'active' as const,
        createdAt: Date.now(),
      }),
    );
    const asMinor = t.withIdentity({ subject: 'clerk_minor' });
    const args = await seedTrackCreateArgs(t, 'clerk_minor');
    await expect(asMinor.mutation(api.waterBodies.create, args)).rejects.toThrow(/under 18/i);
  });

  test('rejects a banned account (status gate, D37)', async () => {
    const t = convexTestWithGeo();
    const asBanned = await seedUser(t, 'clerk_banned', 'member', 'banned');
    const args = await seedTrackCreateArgs(t, 'clerk_banned');
    await expect(asBanned.mutation(api.waterBodies.create, args)).rejects.toThrow(/not active/i);
  });

  test('rejects an account under active suspension (D37)', async () => {
    const t = convexTestWithGeo();
    const future = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const asSuspended = await seedUser(t, 'clerk_susp', 'member', 'suspended', future);
    const args = await seedTrackCreateArgs(t, 'clerk_susp');
    await expect(asSuspended.mutation(api.waterBodies.create, args)).rejects.toThrow(/suspended/i);
  });

  test('allows an account whose suspension has lapsed (D37)', async () => {
    const t = convexTestWithGeo();
    const past = Date.now() - 1000;
    const asLapsed = await seedUser(t, 'clerk_lapsed', 'member', 'suspended', past);
    const args = await seedTrackCreateArgs(t, 'clerk_lapsed');
    await expect(asLapsed.mutation(api.waterBodies.create, args)).resolves.toBeDefined();
  });

  test('a client CANNOT supply geometry at all — there is no freehand path into the map', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const args = await seedTrackCreateArgs(t, 'clerk_member');
    // The old contract took a client polygon and validated its shape. The Phase 08 contract doesn't
    // take one, so a hand-drawn blob is rejected by the arg validator before any handler logic runs
    // — the "no freehand drawing, ever" rule enforced at the trust boundary rather than in the UI.
    await expect(
      asMember.mutation(api.waterBodies.create, {
        ...args,
        polygon: { type: 'Polygon', coordinates: [] },
      } as unknown as typeof args),
    ).rejects.toThrow();
  });

  test('rejects a skate that is not yours, and one with no recorded path', async () => {
    const t = convexTestWithGeo();
    await seedUser(t, 'clerk_owner');
    const asOther = await seedUser(t, 'clerk_other');
    const owned = await seedTrackCreateArgs(t, 'clerk_owner');
    await expect(asOther.mutation(api.waterBodies.create, owned)).rejects.toThrow(
      /Not your activity/i,
    );

    const pathless = await seedTrackCreateArgs(t, 'clerk_other', { lat: 25, lng: 25 });
    await t.run((ctx) => ctx.db.patch(pathless.activityId, { path: undefined }));
    await expect(asOther.mutation(api.waterBodies.create, pathless)).rejects.toThrow(
      /no recorded path/i,
    );
  });

  test('rejects a skate that already resolved to a known lake', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const args = await seedTrackCreateArgs(t, 'clerk_member');
    const existing = await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name: 'Known',
        searchText: 'Known',
        type: 'lakePond' as const,
        source: 'osm' as const,
        polygon: SAMPLE_BODY.polygon,
        bbox: SAMPLE_BODY.bbox,
        centroid: SAMPLE_BODY.centroid,
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      }),
    );
    await t.run((ctx) => ctx.db.patch(args.activityId, { waterBodyId: existing }));
    await expect(asMember.mutation(api.waterBodies.create, args)).rejects.toThrow(
      /already resolved/i,
    );
  });

  test('a member creates a pending, user-sourced body whose shape came from their track', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const args = await seedTrackCreateArgs(t, 'clerk_member');

    const id = await asMember.mutation(api.waterBodies.create, args);
    const body = await t.run((ctx) => ctx.db.get(id));

    expect(body?.source).toBe('user');
    expect(body?.reviewStatus).toBe('pending');
    expect(body?.dedupStatus).toBe('clean');
    expect(body?.name).toBe('Lake Morey');
    // The geometry is derived, not supplied — a real polygon around where they actually skated.
    expect(body?.polygon.type).toBe('Polygon');
    expect(body?.surfaceAreaSqM ?? 0).toBeGreaterThan(0);
    // ...and the skate is now bound to the water it discovered, so the report flow carries on.
    const activity = await t.run((ctx) => ctx.db.get(args.activityId));
    expect(activity?.waterBodyId).toBe(id);
    // Its geometry facts are owed at once (B01-3b): the creation re-celled it, which marks them.
    const facts = await t.run((ctx) =>
      ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', id))
        .first(),
    );
    expect(facts?.staleAt).toEqual(expect.any(Number));
  });

  test('refuses to mint a duplicate silently — the user must say "none of these" (D36)', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const { skate } = await seedPondBetweenPoints(t, asMember);
    await expect(
      asMember.mutation(api.waterBodies.create, { ...skate, confirmedNew: false }),
    ).rejects.toThrow(/already know about/i);
  });

  test('stamps the dedup verdict + candidates even when the user confirms it is new — this is what feeds the merge queue', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const { pondId, skate } = await seedPondBetweenPoints(t, asMember);
    const drawnId = await asMember.mutation(api.waterBodies.create, skate);
    const body = await t.run((ctx) => ctx.db.get(drawnId));

    expect(body?.dedupStatus).not.toBe('clean');
    expect(body?.duplicateCandidateIds).toContain(pondId);
    // ...and it is STILL listed: hiding it would take reports filed against it off the map on a
    // machine's guess (D3). A moderator merges it; the classifier never does.
    expect(body?.removedAt).toBeUndefined();
  });

  test('a drawing flagged on create writes why, and files no Duplicates task while in review (GR2)', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const { pondId, skate } = await seedPondBetweenPoints(t, asMember);
    const drawnId = await asMember.mutation(api.waterBodies.create, skate);
    const body = await t.run((ctx) => ctx.db.get(drawnId));
    expect(body?.duplicateCandidateIds).toEqual([pondId]);
    expect(body?.dedupEvidence).toEqual([
      expect.objectContaining({ otherId: pondId, reason: 'create-overlap' }),
    ]);
    // Both drawings are in review: the pair is the Inbox's, never a Duplicates task (D289).
    const tasks = await t.run((ctx) => ctx.db.query('corpusTasks').collect());
    expect(tasks.filter((x) => x.kind === 'pair')).toEqual([]);
  });

  test('a pond taken off the map can’t be drawn over from a track that only passed it', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const { pondId, skate } = await seedPondBetweenPoints(t, asMember);
    await t.run((ctx) =>
      patchBody(ctx, pondId, { removedAt: Date.now(), removalReason: 'landowner_request' }),
    );
    await expect(asMember.mutation(api.waterBodies.create, skate)).rejects.toMatchObject({
      data: { code: 'removed_water', waterBodyId: pondId },
    });
  });
});

describe('waterBodies.create matches the track again (D36)', () => {
  /** A pond two people skated before it was on the map: one has added it, the other is about to. */
  async function twoSkatesOnePond({ away = 0, name = 'Hidden Pond' } = {}) {
    const t = convexTestWithGeo();
    const first = await seedUser(t, 'clerk_first');
    const second = await seedUser(t, 'clerk_second');
    const theirs = await seedTrackCreateArgs(t, 'clerk_first', { name });
    const mine = await seedTrackCreateArgs(t, 'clerk_second', {
      name: 'Other Pond',
      lat: 20 + away,
    });
    const pondId = await first.mutation(api.waterBodies.create, theirs);
    return { t, second, mine, pondId };
  }

  test('a pond added since the skate was uploaded takes it, whatever was answered', async () => {
    const { t, second, mine, pondId } = await twoSkatesOnePond();
    for (const confirmedNew of [true, false]) {
      await expect(
        second.mutation(api.waterBodies.create, { ...mine, confirmedNew }),
      ).rejects.toMatchObject({
        data: {
          code: 'known_water',
          waterBodyId: pondId,
          message:
            'That skate was on or right beside Hidden Pond, which we already have. You can report it there.',
        },
      });
    }
    // Nothing was drawn, and the skate is still theirs to report there.
    const { bodies, skate } = await t.run(async (ctx) => ({
      bodies: await ctx.db.query('waterBodies').collect(),
      skate: await ctx.db.get(mine.activityId),
    }));
    expect(bodies.map((b) => b._id)).toEqual([pondId]);
    expect(skate?.waterBodyId).toBeUndefined();
  });

  test('beside one is on it, as it is at upload; water of its own down the way is new', async () => {
    // The pond reaches `PATH_BUFFER_M` from the skate it was drawn from, and a track matches within
    // 120 m of that.
    const beside = await twoSkatesOnePond({ away: 0.0011 });
    await expect(beside.second.mutation(api.waterBodies.create, beside.mine)).rejects.toMatchObject(
      { data: { code: 'known_water', waterBodyId: beside.pondId } },
    );
    const apart = await twoSkatesOnePond({ away: 0.004 });
    const id = await apart.second.mutation(api.waterBodies.create, apart.mine);
    expect(id).not.toBe(apart.pondId);
  });

  test('a lake with no name is still said', async () => {
    const { second, mine } = await twoSkatesOnePond({ name: '' });
    await expect(second.mutation(api.waterBodies.create, mine)).rejects.toThrow(
      /right beside Unnamed water, which we already have/,
    );
  });

  test('one taken off the map keeps the code the phone builds in the field know', async () => {
    const { t, second, mine, pondId } = await twoSkatesOnePond();
    await t.run((ctx) =>
      patchBody(ctx, pondId, { removedAt: Date.now(), removalReason: 'landowner_request' }),
    );
    await expect(second.mutation(api.waterBodies.create, mine)).rejects.toMatchObject({
      data: { code: 'removed_water', waterBodyId: pondId },
    });
  });

  test('a rejected drawing stops nobody', async () => {
    const { t, second, mine, pondId } = await twoSkatesOnePond();
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await asMod.mutation(api.waterBodies.reject, { waterBodyId: pondId });
    await expect(second.mutation(api.waterBodies.create, mine)).resolves.not.toBe(pondId);
  });
});

describe('waterBodies.approve (role gating + audit log, D37)', () => {
  async function seedPendingBody(t: ReturnType<typeof convexTest>): Promise<Id<'waterBodies'>> {
    const asMember = await seedUser(t, 'clerk_member');
    return asMember.mutation(api.waterBodies.create, await seedTrackCreateArgs(t, 'clerk_member'));
  }

  test('a member cannot approve', async () => {
    const t = convexTestWithGeo();
    const bodyId = await seedPendingBody(t);
    const asMember = t.withIdentity({ subject: 'clerk_member' });
    await expect(
      asMember.mutation(api.waterBodies.approve, { waterBodyId: bodyId }),
    ).rejects.toThrow(/moderator/i);
  });

  test('a moderator approves and writes exactly one audit row', async () => {
    const t = convexTestWithGeo();
    const bodyId = await seedPendingBody(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');

    const returned = await asMod.mutation(api.waterBodies.approve, { waterBodyId: bodyId });
    expect(returned.waterBodyId).toEqual(bodyId);

    const body = await t.run((ctx) => ctx.db.get(bodyId));
    expect(body?.reviewStatus).toBe('approved');

    const actions = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(actions).toHaveLength(1);
    expect(actions[0]?.action).toBe('approve_waterbody');
    expect(actions[0]?.targetType).toBe('waterbody');
    expect(actions[0]?.targetId).toBe(bodyId);
  });

  test('an admin may also approve (role precedence)', async () => {
    const t = convexTestWithGeo();
    const bodyId = await seedPendingBody(t);
    const asAdmin = await seedUser(t, 'clerk_admin', 'admin');

    await expect(
      asAdmin.mutation(api.waterBodies.approve, { waterBodyId: bodyId }),
    ).resolves.toMatchObject({ waterBodyId: bodyId });
  });

  test('cannot approve a body that is not pending (no rejection-reversal, no dup audit)', async () => {
    const t = convexTestWithGeo();
    const bodyId = await seedPendingBody(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');

    await asMod.mutation(api.waterBodies.approve, { waterBodyId: bodyId });
    // Second approve on the now-approved body must be rejected.
    await expect(asMod.mutation(api.waterBodies.approve, { waterBodyId: bodyId })).rejects.toThrow(
      'This has already been decided.',
    );

    const actions = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(actions).toHaveLength(1); // exactly one audit row, not two
  });

  test('cannot approve a canonical (non-user) body', async () => {
    const t = convexTestWithGeo();
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    const canonicalId = await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm',
        externalId: 'osm/123',
        osmId: 'osm/123',
        dedupStatus: 'clean',
        createdAt: Date.now(),
      }),
    );
    await expect(
      asMod.mutation(api.waterBodies.approve, { waterBodyId: canonicalId }),
    ).rejects.toThrow(/user-created/i);
  });

  test('approving a missing body throws', async () => {
    const t = convexTestWithGeo();
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    // Create then delete to obtain a well-formed but dangling id.
    const bodyId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'user',
        dedupStatus: 'clean',
        createdAt: Date.now(),
      });
      await ctx.db.delete(id);
      return id;
    });
    await expect(asMod.mutation(api.waterBodies.approve, { waterBodyId: bodyId })).rejects.toThrow(
      /not found/i,
    );
  });
});

describe('the viewport cell walk, `bodiesCoveringBox` (the ladder-grid read path, D5/A01)', () => {
  test('a pending user body is auto-visible (D37/D48) and stays visible after approval', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const bodyId = await asMember.mutation(
      api.waterBodies.create,
      await seedTrackCreateArgs(t, 'clerk_member', { lat: 0.5, lng: 0.5 }),
    );

    // D48 fix: a fresh (pending) user body is listed immediately — not hidden until approved.
    const whilePending = await viewportBodies(t, {
      viewport: VIEWPORT_CONTAINING,
      zoom: 14,
    });
    expect(whilePending.map((b) => b._id)).toEqual([bodyId]);
    expect(whilePending[0]?.name).toBe('Lake Morey');

    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await asMod.mutation(api.waterBodies.approve, { waterBodyId: bodyId });

    const afterApprove = await viewportBodies(t, {
      viewport: VIEWPORT_CONTAINING,
      zoom: 14,
    });
    expect(afterApprove.map((b) => b._id)).toEqual([bodyId]);
  });

  test('excludes a body whose bbox does not intersect the viewport', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    await asMember.mutation(
      api.waterBodies.create,
      await seedTrackCreateArgs(t, 'clerk_member', { lat: 0.5, lng: 0.5 }),
    );

    const elsewhere = await viewportBodies(t, {
      viewport: VIEWPORT_ELSEWHERE,
      zoom: 14,
    });
    expect(elsewhere).toHaveLength(0);
  });

  test('returns a large body whose centroid is off-screen but whose bbox overlaps (tier-2, D5)', async () => {
    const t = convexTestWithGeo();
    // The exact case that regressed at corpus scale: a big lake centered at (0.8, 0.8) — well
    // outside the tiny viewport AND outside the tier-1 margin — but whose bbox spans it. Only
    // the tier-2 large-body scan can catch it; tier 1's small margin never reaches its centroid.
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          source: 'osm',
          states: ['VT'],
          externalId: 'osm/big',
          osmId: 'osm/big',
          name: 'Big Lake',
          type: 'lakePond',
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [-1, -1],
                [-1, 1],
                [1, 1],
                [1, -1],
                [-1, -1],
              ],
            ],
          },
          bbox: { minLat: -1, minLng: -1, maxLat: 1, maxLng: 1 },
          centroid: { lat: 0.8, lng: 0.8 },
        },
      ],
    });
    const tinyViewport = { minLat: 0, minLng: 0, maxLat: 0.1, maxLng: 0.1 };
    const inView = await viewportBodies(t, {
      viewport: tinyViewport,
      zoom: 14,
    });
    expect(inView.map((b) => b.name)).toEqual(['Big Lake']);
  });

  test('refines out a body that shares a cell with the viewport but whose bbox is not in view', async () => {
    const t = convexTestWithGeo();
    // A cell is coarser than the viewport at every rung but the finest, so "in one of these cells"
    // is a *superset* of "in view" — this pond (bbox 0.11–0.14) sits in a neighboring cell that
    // the covering touches, and the bboxIntersects refine is what drops it.
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          source: 'osm',
          states: ['VT'],
          externalId: 'osm/near',
          osmId: 'osm/near',
          name: 'Near Pond',
          type: 'lakePond',
          polygon: SAMPLE_BODY.polygon,
          bbox: { minLat: 0.11, minLng: 0.11, maxLat: 0.14, maxLng: 0.14 },
          centroid: { lat: 0.13, lng: 0.13 },
        },
      ],
    });
    const tinyViewport = { minLat: 0, minLng: 0, maxLat: 0.1, maxLng: 0.1 };
    expect(await viewportBodies(t, { viewport: tinyViewport, zoom: 14 })).toHaveLength(0);
  });

  test('finds a small body at city zoom via the tier-1 centroid prefilter', async () => {
    const t = convexTestWithGeo();
    // A small pond fully inside a small viewport — the common case tier 1 serves.
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          source: 'osm',
          states: ['VT'],
          externalId: 'osm/small',
          osmId: 'osm/small',
          name: 'Small Pond',
          type: 'lakePond',
          polygon: SAMPLE_BODY.polygon,
          bbox: { minLat: 0.04, minLng: 0.04, maxLat: 0.06, maxLng: 0.06 },
          centroid: { lat: 0.05, lng: 0.05 },
        },
      ],
    });
    const cityViewport = { minLat: 0, minLng: 0, maxLat: 0.1, maxLng: 0.1 };
    const inView = await viewportBodies(t, {
      viewport: cityViewport,
      zoom: 14,
    });
    expect(inView.map((b) => b.name)).toEqual(['Small Pond']);
  });

  test('excludes a large body whose bbox does not intersect the viewport (tier-2 refine)', async () => {
    const t = convexTestWithGeo();
    // A large body (extent 2°, so it rides a coarse rung a wide query scans) far from the viewport.
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          source: 'osm',
          states: ['VT'],
          externalId: 'osm/far-big',
          osmId: 'osm/far-big',
          name: 'Far Big Lake',
          type: 'lakePond',
          polygon: SAMPLE_BODY.polygon,
          bbox: { minLat: 40, minLng: 40, maxLat: 42, maxLng: 42 },
          centroid: { lat: 41, lng: 41 },
        },
      ],
    });
    const tinyViewport = { minLat: 0, minLng: 0, maxLat: 0.1, maxLng: 0.1 };
    expect(await viewportBodies(t, { viewport: tinyViewport, zoom: 14 })).toHaveLength(0);
  });

  test('says it truncated (does not silently drop) when the render budget binds at a wide zoom (D5/D49)', async () => {
    const t = convexTestWithGeo();
    // Three prominent bodies inside a region-wide viewport; a limit of 2 forces the render budget
    // to truncate. Prominence matters: a 1°-wide viewport IS a wide zoom, and D49 only draws
    // prominent bodies there — so these carry a real area rather than being invisible ponds.
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [0.3, 0.5, 0.7].map((c) => ({
        source: 'osm' as const,
        states: ['VT'],
        externalId: `osm/${c}`,
        osmId: `osm/${c}`,
        name: `Body ${c}`,
        type: 'lakePond' as const,
        polygon: SAMPLE_BODY.polygon,
        bbox: { minLat: c - 0.01, minLng: c - 0.01, maxLat: c + 0.01, maxLng: c + 0.01 },
        centroid: { lat: c, lng: c },
        surfaceAreaSqM: 1e9, // prominent enough to draw at the widest zoom
      })),
    });
    // The walk flags it; its caller logs it (`mapTiles.mapTile`'s "stopped early" line).
    const { kept, truncated } = await t.run(async (ctx) => {
      const walk = await bodiesCoveringBox(ctx, VIEWPORT_CONTAINING, { zoom: 8, limit: 2 });
      return { kept: walk.byId.size, truncated: walk.truncated };
    });
    expect(kept).toBe(2); // capped
    expect(truncated).toBe(true);
  });

  test('returns all 300 in-view bodies — the old 256 clamp used to drop the tail (A01)', async () => {
    // The user-visible half of A01. `MAX_VIEWPORT_LIMIT` was 256, measured as a *safety* number
    // against Vermont's 9,967 bodies; across the Phase-02b corpus a dense viewport exceeds it, so
    // lakes silently stopped being drawn. With reads bounded by geometry the limit is only a render
    // budget, and 300 prominent bodies in view all come back.
    const t = convexTestWithGeo();
    const COUNT = 300;
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: Array.from({ length: COUNT }, (_, i) => {
        const c = 0.001 + (i * 0.998) / COUNT; // spread across [0,1), inside VIEWPORT_CONTAINING
        return {
          source: 'osm' as const,
          states: ['VT'],
          externalId: `osm/dense/${i}`,
          osmId: `osm/dense/${i}`,
          name: `Body ${i}`,
          type: 'lakePond' as const,
          polygon: SAMPLE_BODY.polygon,
          bbox: { minLat: c - 0.0005, minLng: c - 0.0005, maxLat: c + 0.0005, maxLng: c + 0.0005 },
          centroid: { lat: c, lng: c },
          surfaceAreaSqM: 1e9, // prominent, so the D49 cutoff isn't what's being measured here
        };
      }),
    });
    const atDefault = await viewportBodies(t, {
      viewport: VIEWPORT_CONTAINING,
      zoom: 8,
    });
    expect(atDefault).toHaveLength(COUNT); // nothing dropped — this was 256 before

    // Seeding 300 bodies + a viewport walk runs past vitest's 5 s default on a slow CI runner;
    // inherently heavy, not flaky logic, so give it headroom rather than shrinking the corpus. And
    // the mark walk the import queues (300 listings) runs in the test's drain: before the geo index's
    // gate it walks the map's cells, where these 300 prominent bodies share one coarse cell, so every
    // box pages that crowded column — about four walker pages a box, each an action's mutation.
  }, 180_000);

  test('returns only the bodies inside the viewport when several exist', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');

    // Inside VIEWPORT_CONTAINING — a skate at (0.5, 0.5) derives a body there.
    const insideId = await asMember.mutation(
      api.waterBodies.create,
      await seedTrackCreateArgs(t, 'clerk_member', { lat: 0.5, lng: 0.5 }),
    );
    // Outside: a skate at (50, 50).
    const outsideId = await asMember.mutation(
      api.waterBodies.create,
      await seedTrackCreateArgs(t, 'clerk_member', { name: 'Far Pond', lat: 50, lng: 50 }),
    );
    await asMod.mutation(api.waterBodies.approve, { waterBodyId: insideId });
    await asMod.mutation(api.waterBodies.approve, { waterBodyId: outsideId });

    const inView = await viewportBodies(t, {
      viewport: VIEWPORT_CONTAINING,
      zoom: 14,
    });
    expect(inView.map((b) => b._id)).toEqual([insideId]);
  });
});

describe('waterBodies name claims and searchText (A07a)', () => {
  /** Auburn's own water supply: NHD's `gnis_name` is "The Basin", OSM says "Lake Auburn". */
  const AUBURN = {
    ...CANONICAL_ITEM,
    name: 'The Basin',
    nameClaims: [
      { source: 'nhd' as const, value: 'The Basin' },
      { source: 'osm' as const, value: 'Lake Auburn' },
    ],
  };

  test('keeps the losing name, so the lake stays findable under it', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [AUBURN] });
    const body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.name).toBe('The Basin');
    // The whole point: the string search covers is not the stored name.
    expect(body?.searchText).toBe('The Basin Lake Auburn');
  });

  // The rule the depth override and `curatedBoost` already follow: a human's decision is not
  // something the next campaign gets to undo. Without this, re-imposing the authority ranking would
  // silently revert the moderator's pick every campaign, for ever.
  test('a moderator pick outranks the import and survives a re-import', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [AUBURN] });
    const bodyId = await onlyBodyId(t);

    // The picker's write, as `/admin/water/$id` makes it.
    await t.run((ctx) =>
      ctx.db.patch(bodyId, {
        name: 'Lake Auburn',
        nameClaims: [
          { source: 'user', value: 'Lake Auburn' },
          { source: 'nhd', value: 'The Basin' },
        ],
      }),
    );

    // The very same catalog record arrives again, still insisting on "The Basin".
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [AUBURN] });
    const after = await t.run((ctx) => ctx.db.get(bodyId));
    expect(after?.name).toBe('Lake Auburn');
    // …and the refused name is still searchable, because a display preference must not cost a name.
    expect(after?.searchText).toBe('Lake Auburn The Basin');
    expect(after?.nameClaims?.[0]).toEqual({ source: 'user', value: 'Lake Auburn' });
  });

  test('a body every publisher agrees on carries no aliases at all', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          ...CANONICAL_ITEM,
          name: 'Long Pond',
          nameClaims: [
            { source: 'nhd' as const, value: 'Long Pond' },
            { source: 'osm' as const, value: 'Long Pond' },
          ],
        },
      ],
    });
    const body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.searchText).toBe('Long Pond');
    expect(body?.nameClaims).toEqual([{ source: 'nhd', value: 'Long Pond' }]);
  });

  test('a moderator can pick which claim displays, and it survives the next import', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [AUBURN] });
    const bodyId = await onlyBodyId(t);
    const asMod = await seedUser(t, 'clerk_name_mod', 'moderator');

    await asMod.mutation(api.waterBodies.setWaterBodyName, {
      waterBodyId: bodyId,
      name: 'Lake Auburn',
    });

    const picked = await t.run((ctx) => ctx.db.get(bodyId));
    expect(picked?.name).toBe('Lake Auburn');
    expect(picked?.nameClaims?.[0]).toEqual({ source: 'user', value: 'Lake Auburn' });
    // Choosing what displays must never cost a name — both stay searchable.
    expect(picked?.searchText).toBe('Lake Auburn The Basin');

    // The catalog insists on "The Basin" again; the moderator's decision wins.
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [AUBURN] });
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.name).toBe('Lake Auburn');

    // …and Clear hands it back to the authority ranking.
    await asMod.mutation(api.waterBodies.setWaterBodyName, { waterBodyId: bodyId, name: null });
    const cleared = await t.run((ctx) => ctx.db.get(bodyId));
    expect(cleared?.name).toBe('The Basin');
    expect(cleared?.nameClaims?.some((c) => c.source === 'user')).toBe(false);
    expect(cleared?.searchText).toBe('The Basin Lake Auburn');
  });

  // Every name on the row promises attribution. Free text would put an unattributable string in the
  // one field that guarantees one — and a typo would become the stored name of a lake with nothing
  // to distinguish it from a real variant.
  test('refuses a name no publisher claimed', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [AUBURN] });
    const bodyId = await onlyBodyId(t);
    const asMod = await seedUser(t, 'clerk_typo_mod', 'moderator');
    await expect(
      asMod.mutation(api.waterBodies.setWaterBodyName, {
        waterBodyId: bodyId,
        name: 'Lake Aubrun',
      }),
    ).rejects.toThrow(/not one of this body's recorded names/);
  });

  // The one case free text is right: nobody named it. Low Plains in Elkins is an unnamed NHD row
  // the community has a name for; the moderator's word is the only attribution it will ever have.
  test('names an unnamed body from free text, and the name survives a re-import', async () => {
    const t = convexTestWithGeo();
    const UNNAMED = { ...CANONICAL_ITEM, externalId: 'nhd/1', name: '', nameClaims: [] };
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [UNNAMED] });
    const bodyId = await onlyBodyId(t);
    const asMod = await seedUser(t, 'clerk_name_mod2', 'moderator');

    await asMod.mutation(api.waterBodies.setWaterBodyName, {
      waterBodyId: bodyId,
      name: '  Low Plains ',
    });
    const named = await t.run((ctx) => ctx.db.get(bodyId));
    expect(named?.name).toBe('Low Plains');
    expect(named?.nameClaims).toEqual([{ source: 'user', value: 'Low Plains' }]);
    expect(named?.searchText).toBe('Low Plains');
    const audit = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(audit.at(-1)?.reason).toBe(
      'Community name "Low Plains" for an unnamed body (no catalog claim)',
    );

    // The catalog still has nothing to say; the community name stays.
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [UNNAMED] });
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.name).toBe('Low Plains');

    // A typo in a community name is fixable — the row is still "named only by a community claim".
    await asMod.mutation(api.waterBodies.setWaterBodyName, {
      waterBodyId: bodyId,
      name: 'Low Plain',
    });
    const fixed = await t.run((ctx) => ctx.db.get(bodyId));
    expect(fixed?.name).toBe('Low Plain');
    expect(fixed?.nameClaims).toEqual([{ source: 'user', value: 'Low Plain' }]);

    // Clear returns it to nameless, not to the typed name.
    await asMod.mutation(api.waterBodies.setWaterBodyName, { waterBodyId: bodyId, name: null });
    const cleared = await t.run((ctx) => ctx.db.get(bodyId));
    expect(cleared?.name).toBe('');
    expect(cleared?.nameClaims).toBeUndefined();
    expect(cleared?.searchText).toBe('');
    const audit2 = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(audit2.at(-1)?.reason).toBe(
      'Cleared the community name; back to unnamed (no catalog claim)',
    );
  });

  test('refuses an empty community name', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, name: '', nameClaims: [] }],
    });
    const bodyId = await onlyBodyId(t);
    const asMod = await seedUser(t, 'clerk_name_mod3', 'moderator');
    await expect(
      asMod.mutation(api.waterBodies.setWaterBodyName, { waterBodyId: bodyId, name: '   ' }),
    ).rejects.toThrow(/name is required/);
  });

  // A skater-drawn body has a name and no catalog claim — free text must not reach it, or Clear
  // would leave the drawn body nameless with nothing to restore.
  test('a drawn body with a name and no claims is still the picker rule, not free text', async () => {
    const t = convexTestWithGeo();
    const asMod = await seedUser(t, 'clerk_name_mod4', 'moderator');
    const bodyId = await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name: 'Drawn Pond',
        searchText: 'Drawn Pond',
        type: 'lakePond',
        source: 'user',
        polygon: SAMPLE_BODY.polygon,
        bbox: SAMPLE_BODY.bbox,
        centroid: SAMPLE_BODY.centroid,
        surfaceAreaSqM: 1000,
        dedupStatus: 'clean',
        createdAt: Date.now(),
      }),
    );
    await expect(
      asMod.mutation(api.waterBodies.setWaterBodyName, { waterBodyId: bodyId, name: 'Other' }),
    ).rejects.toThrow(/not one of this body's recorded names/);
  });

  // **A stale value, not an absent one.** `searchText` is required now, so no row can lack it — the
  // backfill's remaining job is repair: recomputing every row after `searchTextFor` changes, which
  // is the one way the stored string can stop matching the claims beside it.
  test('backfillSearchText repairs a stale value and is idempotent', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [AUBURN] });
    const bodyId = await onlyBodyId(t);
    await t.run((ctx) => ctx.db.patch(bodyId, { searchText: 'stale' }));

    // Dry by default — the scope is readable before it moves, like every other prune and backfill.
    expect(await t.mutation(internal.waterBodies.backfillSearchText, {})).toMatchObject({
      applied: false,
      written: 1,
      withAliases: 1,
    });
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.searchText).toBe('stale');

    expect(
      await t.mutation(internal.waterBodies.backfillSearchText, { apply: true }),
    ).toMatchObject({ applied: true, written: 1, isDone: true });
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.searchText).toBe('The Basin Lake Auburn');

    // Re-running costs reads and no writes, so it can chase the loader rather than race it.
    expect(
      await t.mutation(internal.waterBodies.backfillSearchText, { apply: true }),
    ).toMatchObject({ written: 0, alreadyCorrect: 1 });
  });
});

describe('waterBodies.backfillRepresentativePoint (the centroid rename transition)', () => {
  test('fills the new field from the old one, and is idempotent', async () => {
    // The rename cannot be atomic: Convex validates the schema against existing data on push, and
    // dev holds 116,070 rows written before the field existed. So representativePoint ships
    // optional, every writer sets both, and this fills the backlog.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const bodyId = await onlyBodyId(t);

    // Simulate a pre-rename row.
    await t.run((ctx) => patchBody(ctx, bodyId, { representativePoint: undefined }));
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.representativePoint).toBeUndefined();

    const first = await t.mutation(internal.waterBodies.backfillRepresentativePoint, {
      table: 'waterBodies',
    });
    expect(first).toMatchObject({ filled: 1, isDone: true });
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.representativePoint).toEqual(
      CANONICAL_ITEM.centroid,
    );

    // Re-running costs reads and no writes.
    expect(
      await t.mutation(internal.waterBodies.backfillRepresentativePoint, { table: 'waterBodies' }),
    ).toMatchObject({ filled: 0 });
  });

  test('a canonical import writes both fields, so nothing needs backfilling', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.representativePoint).toEqual(body?.centroid);
    expect(
      await t.mutation(internal.waterBodies.backfillRepresentativePoint, { table: 'waterBodies' }),
    ).toMatchObject({ filled: 0 });
  });
});

describe('waterBodies profile-richness prominence (A06c / A06c §4.2)', () => {
  test('contour coverage feeds the richness score, and a re-tile can take it away', async () => {
    // Coverage is a property of the TILESET, not the body, so it lives in a side table keyed on
    // externalId — which is also why a body that drops out of a re-tile cannot keep claiming a
    // state survey we no longer draw.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const bodyId = await onlyBodyId(t);

    await t.mutation(internal.waterBodies.backfillCells, {});
    const withoutContours = (await t.run((ctx) => ctx.db.get(bodyId)))?.displayScore ?? 0;

    expect(
      await t.mutation(internal.contourCoverage.add, {
        rows: [{ source: 'osm', externalId: CANONICAL_ITEM.externalId }],
      }),
    ).toMatchObject({ inserted: 1 });
    await t.mutation(internal.waterBodies.backfillCells, {});
    const withContours = (await t.run((ctx) => ctx.db.get(bodyId)))?.displayScore ?? 0;
    expect(withContours).toBeGreaterThan(withoutContours);

    // A re-tile that no longer draws this lake clears its row (the refresh's clear, D371).
    await t.mutation(internal.contourCoverage.clear, {
      rows: [{ source: 'osm', externalId: CANONICAL_ITEM.externalId }],
    });
    await t.mutation(internal.waterBodies.backfillCells, {});
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.displayScore).toBeCloseTo(
      withoutContours,
      10,
    );
  });

  test('a coverage add is idempotent: a retried batch never makes a second row', async () => {
    const t = convexTestWithGeo();
    const rows = [
      { source: 'osm' as const, externalId: 'way/1' },
      { source: 'osm' as const, externalId: 'way/2' },
    ];
    await t.mutation(internal.contourCoverage.add, { rows });
    expect(await t.mutation(internal.contourCoverage.add, { rows })).toEqual({
      inserted: 0,
      already: 2,
    });
    expect(await t.run((ctx) => ctx.db.query('bathymetryCoverage').collect())).toHaveLength(2);
  });

  test('backfillCells raises a body that has a report, and leaves a bare one alone', async () => {
    // The founder's ask: real-world documentation should out-rank hand-curation. Activity is the
    // only term that is evidence of USE rather than of data, so it is the one that moves a body.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const bodyId = await onlyBodyId(t);
    const before = (await t.run((ctx) => ctx.db.get(bodyId)))?.displayScore ?? 0;

    // A re-score with no activity changes nothing — richness is a boost, never a penalty.
    await t.mutation(internal.waterBodies.backfillCells, {});
    const bare = (await t.run((ctx) => ctx.db.get(bodyId)))?.displayScore ?? 0;
    expect(bare).toBeGreaterThanOrEqual(before);

    const author = await seedUser(t, 'clerk_reporter', 'member');
    await author.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: Date.now(),
      iceTypes: ['black_ice'],
      surfaceTags: [],
      photoIds: [],
    });
    await t.mutation(internal.waterBodies.backfillCells, {});
    const withReport = (await t.run((ctx) => ctx.db.get(bodyId)))?.displayScore ?? 0;
    expect(withReport).toBeGreaterThan(bare);
  });

  test('a canonical re-import carries the richness term; the re-score keeps it (B01-7b)', async () => {
    // It used to drop it until the backfill ran (two index reads a body was the cost of reading it):
    // the import now carries the stored term forward with no reads, so a campaign never lowers a
    // score it can't read, and the backfill corrects only what richness itself changed.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const bodyId = await onlyBodyId(t);
    const author = await seedUser(t, 'clerk_reporter2', 'member');
    await author.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: Date.now(),
      iceTypes: ['black_ice'],
      surfaceTags: [],
      photoIds: [],
    });

    await t.mutation(internal.waterBodies.backfillCells, {});
    const enriched = (await t.run((ctx) => ctx.db.get(bodyId)))?.displayScore ?? 0;

    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.displayScore).toBe(enriched);

    // …and the re-score finds nothing to change.
    expect(await t.mutation(internal.waterBodies.backfillCells, {})).toMatchObject({ rescored: 0 });
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.displayScore).toBeCloseTo(enriched, 10);
  });
});

describe('waterBodies wind rose (A06c §1.4b)', () => {
  const FETCH = [
    1900, 500, 300, 200, 200, 200, 400, 4500, 1900, 1300, 1100, 1000, 1200, 1100, 1300, 3000,
  ];
  const ROSE = Array.from({ length: 16 }, () => 1 / 16);

  async function seedBody(t: ReturnType<typeof convexTest>, extra: Record<string, unknown> = {}) {
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, fetchProfileM: FETCH }],
    });
    const id = await onlyBodyId(t);
    if (Object.keys(extra).length > 0) await t.run((ctx) => ctx.db.patch(id, extra));
    return id;
  }

  test('only offers bodies that could ever render a wind clause', async () => {
    // Requests are the scarce resource (10k/day, one point-year each), so a body whose longest
    // fetch is under the caption's own floor must not cost any: nothing would ever render it.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, fetchProfileM: Array.from({ length: 16 }, () => 100) }],
    });
    expect((await t.query(internal.waterBodies.listNeedingWindRose, {})).targets).toEqual([]);
  });

  test('offers a body with real open water, sampled at its interior point', async () => {
    const t = convexTestWithGeo();
    const at = { lat: 44.5, lng: -73.3 };
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, fetchProfileM: FETCH, interiorPoint: at }],
    });
    const id = await onlyBodyId(t);
    expect((await t.query(internal.waterBodies.listNeedingWindRose, {})).targets).toEqual([
      { waterBodyId: id, lat: at.lat, lng: at.lng },
    ]);
  });

  test('skips a body with no fetch profile at all', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    expect((await t.query(internal.waterBodies.listNeedingWindRose, {})).targets).toEqual([]);
  });

  test('resumes rather than restarts, unless asked to refresh', async () => {
    const t = convexTestWithGeo();
    await seedBody(t, { windRose: ROSE });
    expect((await t.query(internal.waterBodies.listNeedingWindRose, {})).targets).toEqual([]);
    expect(
      (await t.query(internal.waterBodies.listNeedingWindRose, { refresh: true })).targets,
    ).toHaveLength(1);
  });

  test('stores a normalized rose and REJECTS raw counts', async () => {
    // Raw hour counts are still sixteen plausible numbers; stored, they would scale every exposure
    // index by the hours sampled — invisible in a ranking, fatal to any threshold.
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    expect(
      await t.mutation(internal.waterBodies.importWindRoses, {
        roses: [{ waterBodyId: id, rose: ROSE }],
      }),
    ).toMatchObject({ updated: 1, malformed: 0 });
    expect((await t.run((ctx) => ctx.db.get(id)))?.windRoseSource).toBe('wtk_2km');

    expect(
      await t.mutation(internal.waterBodies.importWindRoses, {
        roses: [{ waterBodyId: id, rose: Array.from({ length: 16 }, () => 900) }],
      }),
    ).toMatchObject({ updated: 0, malformed: 1 });
    // The good rose survives the bad write.
    expect((await t.run((ctx) => ctx.db.get(id)))?.windRose?.[0]).toBeCloseTo(1 / 16, 10);
  });

  test('rejects a wrong-length rose', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    expect(
      await t.mutation(internal.waterBodies.importWindRoses, {
        roses: [{ waterBodyId: id, rose: [0.5, 0.5] }],
      }),
    ).toMatchObject({ updated: 0, malformed: 1 });
  });

  test('a wind rose survives a canonical re-import', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    await t.mutation(internal.waterBodies.importWindRoses, {
      roses: [{ waterBodyId: id, rose: ROSE }],
    });
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, fetchProfileM: FETCH, name: 'renamed' }],
    });
    const body = await t.run((ctx) => ctx.db.get(id));
    expect(body?.name).toBe('renamed');
    expect(body?.windRose).toHaveLength(16);
  });
});

describe('waterBodies elevation (A06c §1.1)', () => {
  const AT = { lat: 44.5, lng: -73.3 };

  async function seedBody(
    t: ReturnType<typeof convexTest>,
    extra: Record<string, unknown> = {},
  ): Promise<Id<'waterBodies'>> {
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, interiorPoint: AT }],
    });
    const id = await onlyBodyId(t);
    if (Object.keys(extra).length > 0) await t.run((ctx) => ctx.db.patch(id, extra));
    return id;
  }

  test('listNeedingElevation samples interiorPoint, not centroid', async () => {
    // A DEM read taken on a bank is biased upward by the bank, and `centroid` is Turf's
    // pointOnFeature, which lands on the shoreline for any curved or narrow lake.
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const page = await t.query(internal.waterBodies.listNeedingElevation, {});
    // `toMatchObject`, not `toEqual`: the claim is about *which coordinate* is sampled, and pinning
    // the whole shape made an additive field (`surfaceAreaSqM`, so a caller can scope to the bodies
    // the radar geocode can reach) fail a test that has nothing to say about it.
    expect(page.targets).toHaveLength(1);
    expect(page.targets[0]).toMatchObject({ waterBodyId: id, lat: AT.lat, lng: AT.lng });
  });

  test('falls back to centroid for a body the re-import has not reached yet', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const page = await t.query(internal.waterBodies.listNeedingElevation, {});
    expect(page.targets[0]).toMatchObject({
      lat: CANONICAL_ITEM.centroid.lat,
      lng: CANONICAL_ITEM.centroid.lng,
    });
  });

  test('skips rows already stamped, so an interrupted 116k pass resumes rather than restarts', async () => {
    const t = convexTestWithGeo();
    await seedBody(t, { elevationM: 350, elevationSource: 'dem_glo90' });
    expect((await t.query(internal.waterBodies.listNeedingElevation, {})).targets).toEqual([]);
    // …unless explicitly asked to re-read, for the day the DEM changes.
    expect(
      (await t.query(internal.waterBodies.listNeedingElevation, { refresh: true })).targets,
    ).toHaveLength(1);
  });

  test('never returns or overwrites an operator elevation (D68 precedence)', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t, { elevationM: 412, elevationSource: 'operator' });

    // Not offered to the pass, even with --refresh: a moderator's value costs no quota.
    expect((await t.query(internal.waterBodies.listNeedingElevation, {})).targets).toEqual([]);
    expect(
      (await t.query(internal.waterBodies.listNeedingElevation, { refresh: true })).targets,
    ).toEqual([]);

    // And re-checked at WRITE time, because the read and the write are separate transactions and a
    // 116k pass takes minutes — a moderator can set an override in between, and losing it would be
    // silent.
    const result = await t.mutation(internal.waterBodies.importElevations, {
      elevations: [{ waterBodyId: id, elevationM: 999 }],
      source: 'dem_3dep',
    });
    expect(result).toMatchObject({ updated: 0, operatorHeld: 1 });
    const body = await t.run((ctx) => ctx.db.get(id));
    expect(body?.elevationM).toBe(412);
    expect(body?.elevationSource).toBe('operator');
  });

  test('stores a plausible reading and drops a sentinel', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    expect(
      await t.mutation(internal.waterBodies.importElevations, {
        elevations: [{ waterBodyId: id, elevationM: 357, resolutionM: 1, rasterId: 4321 }],
        source: 'dem_3dep',
      }),
    ).toMatchObject({ updated: 1, implausible: 0 });
    const stamped = await t.run((ctx) => ctx.db.get(id));
    expect(stamped?.elevationSource).toBe('dem_3dep');
    // D104: the raster is stored so the 443 bodies that came off a coarse one can be found again
    // without re-fetching 25,044 points to diff them.
    expect(stamped?.elevationResolutionM).toBe(1);
    expect(stamped?.elevationRasterId).toBe(4321);

    expect(
      await t.mutation(internal.waterBodies.importElevations, {
        elevations: [{ waterBodyId: id, elevationM: -9999 }],
        source: 'dem_3dep',
      }),
    ).toMatchObject({ updated: 0, implausible: 1 });
    // The good value survives the bad write.
    expect((await t.run((ctx) => ctx.db.get(id)))?.elevationM).toBe(357);
  });

  test('elevation survives a canonical re-import', async () => {
    // importCanonical patches a named field list; elevation is deliberately not in it, so the
    // geometry pass and the depth pass can run in either order.
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    await t.mutation(internal.waterBodies.importElevations, {
      elevations: [{ waterBodyId: id, elevationM: 357 }],
      source: 'dem_3dep',
    });
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, name: 'renamed' }],
    });
    const body = await t.run((ctx) => ctx.db.get(id));
    expect(body?.name).toBe('renamed');
    expect(body?.elevationM).toBe(357);
    expect(body?.elevationSource).toBe('dem_3dep');
  });

  test('refuses to import at the operator rung, which is a human override', async () => {
    // A bulk pass claiming `operator` would be able to overwrite itself forever after, which makes
    // the one value the ladder protects unprotectable.
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    await expect(
      t.mutation(internal.waterBodies.importElevations, {
        elevations: [{ waterBodyId: id, elevationM: 357 }],
        source: 'operator',
      }),
    ).rejects.toThrow(/refuses the `operator` rung/);
  });

  test('clears a previous source’s raster metadata rather than leaving it stale', async () => {
    // A 1 m label sitting on a reading that came from a source with no raster id is worse than no
    // label — it is a claim about precision that nothing behind it supports.
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    await t.mutation(internal.waterBodies.importElevations, {
      elevations: [{ waterBodyId: id, elevationM: 357, resolutionM: 1, rasterId: 4321 }],
      source: 'dem_3dep',
    });
    await t.mutation(internal.waterBodies.importElevations, {
      elevations: [{ waterBodyId: id, elevationM: 361 }],
      source: 'dem_glo90',
    });
    const body = await t.run((ctx) => ctx.db.get(id));
    expect(body?.elevationSource).toBe('dem_glo90');
    expect(body?.elevationResolutionM).toBeUndefined();
    expect(body?.elevationRasterId).toBeUndefined();
  });

  test('hands the loader what the row already holds, so a datum shift can be measured (D101)', async () => {
    const t = convexTestWithGeo();
    await seedBody(t, { elevationM: 412, elevationSource: 'dem_glo90' });
    const { targets } = await t.query(internal.waterBodies.listNeedingElevation, { refresh: true });
    expect(targets[0]).toMatchObject({ storedElevationM: 412, storedSource: 'dem_glo90' });
  });

  test('⚠ retracts a value we no longer believe, which no additive write path could', async () => {
    // Every other write here proposes a number and lets the ladder judge it. A pass that decides a
    // stored reading is a river bottom produces no number to propose, so nothing was ever sent and
    // the value outlived the rule that would now reject it — how an unnamed body near Albany still
    // carried −10.62 m, the dredged navigation channel read as a lake surface.
    const t = convexTestWithGeo();
    const id = await seedBody(t, {
      elevationM: -10.62,
      elevationSource: 'dem_3dep',
      elevationResolutionM: 10,
      elevationRasterId: 5478,
    });

    expect(
      await t.mutation(internal.waterBodies.retractElevations, {
        waterBodyIds: [id],
        reason: 'below-surface',
      }),
    ).toMatchObject({ retracted: 1, operatorHeld: 0, alreadyEmpty: 0, missing: 0 });

    const body = await t.run((ctx) => ctx.db.get(id));
    expect(body?.elevationM).toBeUndefined();
    // The raster metadata goes with the reading: provenance for a number that is not there would
    // make the row look stamped to anything counting coverage by source.
    expect(body?.elevationSource).toBeUndefined();
    expect(body?.elevationResolutionM).toBeUndefined();
    expect(body?.elevationRasterId).toBeUndefined();

    // And the row is now offered to the next pass, rather than being stuck holding a refusal.
    const { targets } = await t.query(internal.waterBodies.listNeedingElevation, {});
    expect(targets).toHaveLength(1);
  });

  test('⚠ will not retract a moderator’s elevation', async () => {
    // The same rule `canOverwriteElevation` enforces on the way in. A sweep that quietly reverted a
    // human would make the override worthless the next time any pass ran.
    const t = convexTestWithGeo();
    const id = await seedBody(t, { elevationM: 412, elevationSource: 'operator' });

    expect(
      await t.mutation(internal.waterBodies.retractElevations, {
        waterBodyIds: [id],
        reason: 'below-surface',
      }),
    ).toMatchObject({ retracted: 0, operatorHeld: 1 });
    expect((await t.run((ctx) => ctx.db.get(id)))?.elevationM).toBe(412);
  });

  test('counts a row with nothing to retract as resumable, not as a failure', async () => {
    // An ordinary state: a pass re-run after an interruption re-visits rows it already cleared.
    const t = convexTestWithGeo();
    const empty = await seedBody(t);
    expect(
      await t.mutation(internal.waterBodies.retractElevations, {
        waterBodyIds: [empty],
        reason: 'disputed',
      }),
    ).toMatchObject({ retracted: 0, alreadyEmpty: 1, missing: 0 });
  });

  test('counts a row that is gone separately, because that is the corpus moving', async () => {
    // A different fact from "nothing to clear", and worth its own number: rows vanish between the
    // read that selected them and the write, which is a merge having run, not a data problem.
    const t = convexTestWithGeo();
    const gone = await seedBody(t);
    await t.run((ctx) => ctx.db.delete(gone));
    expect(
      await t.mutation(internal.waterBodies.retractElevations, {
        waterBodyIds: [gone],
        reason: 'disputed',
      }),
    ).toMatchObject({ retracted: 0, alreadyEmpty: 0, missing: 1 });
  });
});

describe('waterBodies.importCanonical (idempotent OSM upsert, D14/D48)', () => {
  test('inserts a canonical body (listed) and is idempotent on re-import', async () => {
    const t = convexTestWithGeo();

    const r1 = await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    expect(r1).toMatchObject({ inserted: 1, updated: 0, queuedForMerge: 0, conflicts: 0 });

    // Re-import with a changed name: same row updated, geometry/name patched, no new row.
    const r2 = await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, name: 'Lake Champlain (renamed)' }],
    });
    expect(r2).toMatchObject({ inserted: 0, updated: 1, queuedForMerge: 0, conflicts: 0 });

    const all = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    expect(all).toHaveLength(1);
    expect(all[0]?.source).toBe('osm');
    expect(all[0]?.name).toBe('Lake Champlain (renamed)');

    // Canonical bodies are auto-listed (no reviewStatus), so they render on the map.
    const inView = await viewportBodies(t, {
      viewport: VIEWPORT_CONTAINING,
      zoom: 14,
    });
    expect(inView.map((b) => b._id)).toEqual([all[0]?._id]);
  });

  test('a removed canonical body stays removed across re-import (landowner takedown, D48)', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const bodyId = await onlyBodyId(t);

    const asAdmin = await seedUser(t, 'clerk_admin', 'admin');
    await asAdmin.mutation(api.waterBodies.remove, {
      waterBodyId: bodyId,
      reason: 'landowner_request',
    });
    expect(await viewportBodies(t, { viewport: VIEWPORT_CONTAINING, zoom: 14 })).toHaveLength(0);

    // The idempotent re-import must NOT resurrect the takedown.
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const body = await t.run((ctx) => ctx.db.get(bodyId));
    expect(body?.removedAt).toBeDefined();
    expect(await viewportBodies(t, { viewport: VIEWPORT_CONTAINING, zoom: 14 })).toHaveLength(0);
  });

  test('a removal’s note reaches History and the removed lane, and the body stays removed across re-import (D266)', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const bodyId = await onlyBodyId(t);
    const asAdmin = await seedUser(t, 'clerk_admin', 'admin');
    await asAdmin.mutation(api.waterBodies.remove, {
      waterBodyId: bodyId,
      reason: 'other',
      note: '  Outside the loaded states — in Quebec  ',
    });
    const row = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target_action', (q) =>
          q.eq('targetType', 'waterbody').eq('targetId', bodyId).eq('action', 'remove'),
        )
        .first(),
    );
    expect(row).toMatchObject({
      reason: 'Removed from map (other): Outside the loaded states — in Quebec',
      metadata: { removalReason: 'other', note: 'Outside the loaded states — in Quebec' },
    });
    const facts = await asAdmin.query(api.bodyConsole.removedFacts, { waterBodyId: bodyId });
    expect(facts?.left).toMatchObject({
      action: 'remove',
      removalReason: 'other',
      note: 'Outside the loaded states — in Quebec',
    });
    // A re-import never revives it, and the note stays where it was written.
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.removedAt).toBeDefined();
    expect(
      (await asAdmin.query(api.bodyConsole.removedFacts, { waterBodyId: bodyId }))?.left?.note,
    ).toBe('Outside the loaded states — in Quebec');
  });

  test('a removal note past its cap is refused and nothing is written; no note (or only spaces) is today’s removal', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const bodyId = await onlyBodyId(t);
    const asAdmin = await seedUser(t, 'clerk_admin', 'admin');
    await expect(
      asAdmin.mutation(api.waterBodies.remove, {
        waterBodyId: bodyId,
        reason: 'other',
        note: 'x'.repeat(AUDIT_REASON_MAX + 1),
      }),
    ).rejects.toThrow(AUDIT_REASON_TOO_LONG);
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.removedAt).toBeUndefined();
    await asAdmin.mutation(api.waterBodies.remove, {
      waterBodyId: bodyId,
      reason: 'junk',
      note: '   ',
    });
    const row = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target_action', (q) =>
          q.eq('targetType', 'waterbody').eq('targetId', bodyId).eq('action', 'remove'),
        )
        .first(),
    );
    expect(row?.reason).toBe('Removed from map (junk)');
    expect(row?.metadata).toEqual({ removalReason: 'junk' });
    expect(
      (await asAdmin.query(api.bodyConsole.removedFacts, { waterBodyId: bodyId }))?.left?.note,
    ).toBeNull();
  });

  test('carries the A06c shape stats onto the row, and clears them when a re-import cannot measure them', async () => {
    const t = convexTestWithGeo();

    // `importCanonical` patches a NAMED field list, which is what lets depth, curatedBoost and the
    // removal state survive a re-import. The cost of that discipline is that a new field which
    // isn't named simply never lands — silently, and visible only as a column of blanks later.
    const stats = {
      interiorPoint: { lat: 44.5, lng: -73.3 },
      shorelineM: 984_500,
      longAxisM: 171_000,
      longAxisBearingDeg: 8.5,
      shortAxisM: 23_800,
      fetchProfileM: Array.from({ length: 16 }, (_, i) => 1000 * (i + 1)),
    };
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, ...stats }],
    });
    const bodyId = await onlyBodyId(t);
    expect(await t.run((ctx) => ctx.db.get(bodyId))).toMatchObject(stats);

    // And the update path, which is a different field list in the same mutation.
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, ...stats, shorelineM: 990_000 }],
    });
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.shorelineM).toBe(990_000);

    // A re-import whose geometry no longer supports a stat must CLEAR it. A stale shoreline beside
    // a fresh outline is worse than no shoreline, and an omitted key would have left it in place.
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const cleared = await t.run((ctx) => ctx.db.get(bodyId));
    expect(cleared?.shorelineM).toBeUndefined();
    expect(cleared?.fetchProfileM).toBeUndefined();
    expect(cleared?.interiorPoint).toBeUndefined();
  });

  test('keeps OSM and NHD distinct when they share an externalId but not an identity', async () => {
    // This used to be guaranteed by `source` being half the upsert key. It is now guaranteed by
    // something stronger: the two records assert *different catalog ids*, so `resolveUpsert` finds
    // nothing in common. A shared `externalId` is a coincidence of string formatting and means
    // nothing to the upsert at all — which is the point of splitting the two fields.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          ...CANONICAL_ITEM,
          source: 'osm' as const,
          states: ['VT'],
          externalId: 'shared/1',
          osmId: 'shared/1',
          name: 'From OSM',
        },
        {
          ...CANONICAL_ITEM,
          source: 'nhd' as const,
          states: ['VT'],
          externalId: 'shared/1',
          osmId: undefined,
          nhdId: 'shared/1',
          name: 'From NHD',
        },
      ],
    });
    const all = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    expect(all).toHaveLength(2); // not collapsed into one
    expect(all.map((b) => b.source).sort()).toEqual(['nhd', 'osm']);
  });

  test('two records claiming the SAME osmId are one lake, however they arrived', async () => {
    // The mirror of the test above, and the behavior change worth stating out loud: identity is the
    // catalog id now, so two records asserting `osmId: 'shared/1'` are the same body even when
    // their `source` and `externalId` differ. Under the old key they would have been two rows.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        { ...CANONICAL_ITEM, externalId: 'from-extract', osmId: 'shared/1', name: 'First' },
        { ...CANONICAL_ITEM, externalId: 'from-merge', osmId: 'shared/1', name: 'Second' },
      ],
    });
    const all = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    expect(all).toHaveLength(1);
    expect(all[0]?.name).toBe('Second');
  });

  test('cells a body at a rung matching its size — a big body rides a coarser one (A01)', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          ...CANONICAL_ITEM,
          externalId: 'osm/big',
          osmId: 'osm/big',
          name: 'Big',
          surfaceAreaSqM: 1e9,
          bbox: { minLat: 0, minLng: 0, maxLat: 0.2, maxLng: 0.02 },
        },
        {
          ...CANONICAL_ITEM,
          externalId: 'osm/small',
          osmId: 'osm/small',
          name: 'Small',
          surfaceAreaSqM: 200,
          bbox: { minLat: 0, minLng: 0, maxLat: 0.02, maxLng: 0.02 },
        },
      ],
    });
    const bodies = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    const cells = await t.run((ctx) => ctx.db.query('waterBodyCells').collect());
    const levelOf = (name: string) => {
      const id = bodies.find((b) => b.name === name)?._id;
      return cells.filter((c) => c.waterBodyId === id).map((c) => c.z);
    };
    // Every row for a body sits on ONE rung, and the big prominent lake's is coarser than the tiny
    // pond's — which is what lets a wide query find it without a separate large-body scan. (The
    // rung is min(size, visibility): a body is never indexed finer than the zoom it draws at.)
    expect(new Set(levelOf('Big')).size).toBe(1);
    expect(new Set(levelOf('Small')).size).toBe(1);
    expect(levelOf('Big')[0]).toBeLessThan(levelOf('Small')[0] as number);
    // Theorem 2: never more than four rows per body.
    expect(levelOf('Big').length).toBeLessThanOrEqual(4);
    expect(levelOf('Small').length).toBeLessThanOrEqual(4);
  });

  test('re-import re-cells a body that grows onto a coarser rung', async () => {
    const t = convexTestWithGeo();
    const small = { ...CANONICAL_ITEM, bbox: { minLat: 0, minLng: 0, maxLat: 0.02, maxLng: 0.02 } };
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [small] });
    const before = await t.run((ctx) => ctx.db.query('waterBodyCells').collect());

    // Same body, now much bigger — its old fine-rung rows must go, or a wide viewport would still
    // be looking for it on a rung it no longer occupies.
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...small, bbox: { minLat: 0, minLng: 0, maxLat: 0.9, maxLng: 0.9 } }],
    });
    const after = await t.run((ctx) => ctx.db.query('waterBodyCells').collect());
    expect(new Set(after.map((c) => c.z)).size).toBe(1); // no leftovers on the old rung
    expect(after[0]?.z).toBeLessThan(before[0]?.z as number);
  });

  test('rejects an unknown state code before any write (Phase 02b guard)', async () => {
    const t = convexTestWithGeo();
    await expect(
      t.mutation(internal.waterBodies.importCanonical, {
        bodies: [
          { ...CANONICAL_ITEM, osmId: 'way/ok', externalId: 'way/ok' },
          { ...CANONICAL_ITEM, states: ['VE'] },
        ],
      }),
    ).rejects.toThrow(/unknown state code/i);
    // The whole batch is rejected — nothing is persisted, not even the good record before it.
    expect(await t.run((ctx) => ctx.db.query('waterBodies').collect())).toHaveLength(0);
  });
});

describe('waterBodies.backfillCells (the migration onto the ladder grid, A01)', () => {
  test('cells a body that has no index rows so it becomes queryable', async () => {
    const t = convexTestWithGeo();
    // A row written directly, with no cell rows — what every body in the deployed corpus looks
    // like the moment before this migration runs.
    const bodyId = await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm',
        externalId: 'osm/stale',
        osmId: 'osm/stale',
        dedupStatus: 'clean',
        createdAt: Date.now(),
      }),
    );
    // Not on the map before the backfill.
    expect(await viewportBodies(t, { viewport: VIEWPORT_CONTAINING, zoom: 14 })).toHaveLength(0);

    const result = await t.mutation(internal.waterBodies.backfillCells, {});
    expect(result.reindexed).toBe(1);
    expect(result.isDone).toBe(true);

    // It also re-derives the D49 prominence fields the cell rows are keyed on.
    expect((await t.run((ctx) => ctx.db.get(bodyId)))?.minVisibleZoom).toBeDefined();

    // Now visible.
    const inView = await viewportBodies(t, {
      viewport: VIEWPORT_CONTAINING,
      zoom: 14,
    });
    expect(inView.map((b) => b._id)).toEqual([bodyId]);
  });

  test('resumes from its cursor instead of restarting — the ~116k-corpus path', async () => {
    const t = convexTestWithGeo();
    for (let i = 0; i < 5; i++) {
      await t.run((ctx) =>
        ctx.db.insert('waterBodies', {
          ...SAMPLE_BODY,
          source: 'osm',
          externalId: `osm/batch-${i}`,
          osmId: `osm/batch-${i}`,
          dedupStatus: 'clean',
          createdAt: Date.now(),
        }),
      );
    }

    let cursor: string | undefined;
    let done = false;
    let batches = 0;
    let total = 0;
    while (!done && batches < 10) {
      const page: { reindexed: number; cursor: string; isDone: boolean } = await t.mutation(
        internal.waterBodies.backfillCells,
        { cursor, batchSize: 2 },
      );
      cursor = page.cursor;
      done = page.isDone;
      total += page.reindexed;
      batches++;
    }
    expect(done).toBe(true);
    expect(total).toBe(5);
    expect(batches).toBeGreaterThan(1); // it really did page, rather than swallowing the batchSize

    const inView = await viewportBodies(t, {
      viewport: VIEWPORT_CONTAINING,
      zoom: 14,
    });
    expect(inView).toHaveLength(5);
  });
});

describe('waterBodies.pruneBelowAreaFloor (bringing the stored corpus to D91)', () => {
  const SMALL = 4 * 4046.8564224; // 4 acres — under the floor
  const BIG = 40 * 4046.8564224; // 40 acres — over it

  /** Insert a body directly, so the test controls fields `importCanonical` would derive. */
  async function seedBody(
    t: ReturnType<typeof convexTest>,
    overrides: Partial<Doc<'waterBodies'>> & { externalId: string },
  ): Promise<Id<'waterBodies'>> {
    return await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        name: '',
        searchText: '',
        source: 'osm',
        dedupStatus: 'clean',
        surfaceAreaSqM: SMALL,
        createdAt: Date.now(),
        ...overrides,
      } as Doc<'waterBodies'>),
    );
  }

  /** Drive the paginated prune to completion, summing its tallies. */
  async function runPrune(t: ReturnType<typeof convexTest>, apply: boolean) {
    let cursor: string | undefined;
    let done = false;
    let deleted = 0;
    let scanned = 0;
    const attachedBy: Record<string, number> = {};
    const kept: Record<string, number> = {};
    while (!done) {
      const page = await t.mutation(internal.waterBodies.pruneBelowAreaFloor, {
        cursor,
        batchSize: 2,
        apply,
      });
      cursor = page.cursor;
      done = page.isDone;
      deleted += page.deleted;
      scanned += page.scanned;
      for (const [k, v] of Object.entries(page.kept)) kept[k] = (kept[k] ?? 0) + v;
      for (const [k, v] of Object.entries(page.attachedBy))
        attachedBy[k] = (attachedBy[k] ?? 0) + v;
    }
    return { deleted, scanned, kept, attachedBy };
  }

  /**
   * The bodies still **active** — since A07b the prune demotes rather than deletes, so "what
   * survived" means what is still on the active map. `stillStored` below pins that nothing left.
   */
  async function remaining(t: ReturnType<typeof convexTest>): Promise<string[]> {
    const rows = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    return rows
      .filter((r) => isActive(r))
      .map((r) => r.externalId ?? '(none)')
      .sort();
  }

  async function stillStored(t: ReturnType<typeof convexTest>): Promise<number> {
    return (await t.run((ctx) => ctx.db.query('waterBodies').collect())).length;
  }

  test('D96: removes unnamed wetland over five acres, keeps named wetland and unnamed lakes', async () => {
    const t = convexTestWithGeo();
    await seedBody(t, { externalId: 'osm/bog', type: 'wetland', surfaceAreaSqM: BIG });
    // A long-axis exemption was designed and measured for this class, then dropped (founder,
    // 2026-08-03, "for now"). A07b's includedByRequest is what makes dropping it recoverable.
    await seedBody(t, {
      externalId: 'osm/bog-long',
      type: 'wetland',
      surfaceAreaSqM: BIG,
      longAxisM: 3000,
    });
    await seedBody(t, {
      externalId: 'osm/bog-named',
      type: 'wetland',
      surfaceAreaSqM: BIG,
      name: 'Ninemile Swamp',
    });
    await seedBody(t, { externalId: 'osm/lake', surfaceAreaSqM: BIG });

    const res = await runPrune(t, true);
    expect(res.deleted).toBe(2);
    expect(await remaining(t)).toEqual(['osm/bog-named', 'osm/lake']);
  });

  test('D96: removes a NAMED wetland in the 1-5 acre band, where a named pond survives', async () => {
    const t = convexTestWithGeo();
    await seedBody(t, { externalId: 'osm/marsh-named-small', type: 'wetland', name: 'Little Bog' });
    await seedBody(t, {
      externalId: 'osm/pond-named-small',
      type: 'lakePond',
      name: 'Keiser Pond',
    });
    const res = await runPrune(t, true);
    expect(res.deleted).toBe(1);
    expect(await remaining(t)).toEqual(['osm/pond-named-small']);
  });

  test('A07b: keeps a body admitted by request, however far under the floor', async () => {
    const t = convexTestWithGeo();
    await seedBody(t, {
      externalId: 'osm/requested',
      surfaceAreaSqM: 0.4 * 4046.8564224, // sub-acre: nothing else would save it
      includedByRequest: true,
    });
    const res = await runPrune(t, true);
    expect(res.deleted).toBe(0);
    expect(await remaining(t)).toEqual(['osm/requested']);
  });

  test('deletes an unnamed sub-floor body and its cell rows, keeping named and large ones', async () => {
    const t = convexTestWithGeo();
    const doomed = await seedBody(t, { externalId: 'osm/puddle' });
    await seedBody(t, { externalId: 'osm/named', name: 'Someones Pond' });
    await seedBody(t, { externalId: 'osm/big', surfaceAreaSqM: BIG });
    // Named but under an acre — the 2026-08-02 amendment: no name saves anything down there.
    await seedBody(t, {
      externalId: 'osm/named-puddle',
      name: 'Quarry Pond',
      surfaceAreaSqM: 0.5 * 4046.8564224,
    });
    await t.mutation(internal.waterBodies.backfillCells, {}); // give them all cell rows

    const result = await runPrune(t, true);
    expect(result.deleted).toBe(2);
    expect(result.kept.clearsFloor).toBe(2);
    expect(await remaining(t)).toEqual(['osm/big', 'osm/named']);
    // Demoted, not deleted (A07b): the row is still there, dormant with the prune's reason, and its
    // cell rows moved to the dormant rung — reachable by someone standing on it, invisible to
    // anyone browsing.
    expect(await stillStored(t)).toBe(4);
    const row = await t.run((ctx) => ctx.db.get(doomed));
    expect(row?.dormant?.reason).toBe('not_in_campaign');
    expect(row?.minVisibleZoom).toBe(DORMANT_MIN_VISIBLE_ZOOM);
    const cells = await t.run((ctx) =>
      ctx.db
        .query('waterBodyCells')
        .withIndex('by_body', (q) => q.eq('waterBodyId', doomed))
        .collect(),
    );
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.every((c) => c.minVisibleZoom === DORMANT_MIN_VISIBLE_ZOOM)).toBe(true);
    // Running it again finds nothing to do: the demoted rows are counted, not re-demoted.
    const again = await runPrune(t, true);
    expect(again.deleted).toBe(0);
    expect(again.kept.alreadyDormant).toBe(2);
  });

  test('dry by default: identical tallies, nothing written', async () => {
    const t = convexTestWithGeo();
    await seedBody(t, { externalId: 'osm/puddle' });

    const dry = await runPrune(t, false);
    expect(dry.deleted).toBe(1);
    expect(await remaining(t)).toEqual(['osm/puddle']); // still there

    const wet = await runPrune(t, true);
    expect(wet.deleted).toBe(dry.deleted);
    expect(await remaining(t)).toEqual([]);
    expect(await stillStored(t)).toBe(1); // demoted, never deleted
  });

  test('keeps a sub-floor body that anything is attached to, and names the table', async () => {
    const t = convexTestWithGeo();
    const bodyId = await seedBody(t, { externalId: 'osm/skated' });
    await seedUser(t, 'favoriter');
    await t.run(async (ctx) => {
      const profile = await ctx.db.query('profiles').first();
      if (!profile) throw new Error('expected the seeded profile');
      await ctx.db.insert('waterBodyFavorites', {
        userId: profile._id,
        waterBodyId: bodyId,
        createdAt: Date.now(),
      } as Doc<'waterBodyFavorites'>);
    });

    const result = await runPrune(t, true);
    expect(result.deleted).toBe(0);
    expect(result.kept.attached).toBe(1);
    expect(result.attachedBy).toEqual({ waterBodyFavorites: 1 });
    expect(await remaining(t)).toEqual(['osm/skated']);
  });

  test('keeps a sub-floor body an admin curated, delisted, merged, or drew from a track', async () => {
    const t = convexTestWithGeo();
    await seedBody(t, { externalId: 'osm/curated', curatedBoost: 2 });
    await seedBody(t, { externalId: 'osm/delisted', removedAt: Date.now() });
    await seedBody(t, { externalId: 'osm/dupe', dedupStatus: 'suspected_duplicate' });
    await seedBody(t, { externalId: 'user/drawn', source: 'user' });

    const result = await runPrune(t, true);
    expect(result.deleted).toBe(0);
    expect(result.kept).toMatchObject({
      curated: 1,
      delisted: 1,
      dedupOrMerged: 1,
      userCreated: 1,
    });
    // Three active, and the delisted one still stored (it was never active to begin with).
    expect(await remaining(t)).toHaveLength(3);
    expect(await stillStored(t)).toBe(4);
  });

  test('drops an unnamed 1–5 ac body even where a state agency surveyed it', async () => {
    // No bathymetry clause, on purpose (D91): agency coverage is downstream of the corpus, so a
    // clause reading it could only ever protect what a looser corpus had already found.
    const t = convexTestWithGeo();
    await seedBody(t, { externalId: 'osm/surveyed' });
    await t.run((ctx) =>
      ctx.db.insert('bathymetryCoverage', { source: 'osm', externalId: 'osm/surveyed' }),
    );

    const result = await runPrune(t, true);
    expect(result.deleted).toBe(1);
    expect(await remaining(t)).toEqual([]);
  });

  test('never demotes a body whose area we do not know — absent is not small', async () => {
    const t = convexTestWithGeo();
    await seedBody(t, { externalId: 'osm/unmeasured', surfaceAreaSqM: undefined });

    const result = await runPrune(t, true);
    expect(result.deleted).toBe(0);
    expect(result.kept.areaUnknown).toBe(1);
    expect(await remaining(t)).toEqual(['osm/unmeasured']);
  });

  test('agrees exactly with the importer: nothing it demotes would be re-imported', async () => {
    // The invariant that makes the prune safe to run repeatedly. If these two ever disagree, a
    // prune shelves rows the next canonical import puts straight back.
    const t = convexTestWithGeo();
    await seedBody(t, { externalId: 'osm/puddle' });
    await seedBody(t, { externalId: 'osm/named', name: 'Someones Pond' });
    await seedBody(t, { externalId: 'osm/big', surfaceAreaSqM: BIG });
    await runPrune(t, true);

    const survivors = (await t.run((ctx) => ctx.db.query('waterBodies').collect())).filter((b) =>
      isActive(b),
    );
    for (const body of survivors) {
      expect(meetsAreaFloor({ name: body.name, surfaceAreaSqM: body.surfaceAreaSqM ?? 0 })).toBe(
        true,
      );
    }
  });
});

describe('waterBodies.remove / restore (admin soft-delist, D48)', () => {
  async function seedCanonical(t: ReturnType<typeof convexTest>): Promise<Id<'waterBodies'>> {
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    return onlyBodyId(t);
  }

  test('a moderator cannot remove (admin-only)', async () => {
    const t = convexTestWithGeo();
    const id = await seedCanonical(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await expect(
      asMod.mutation(api.waterBodies.remove, { waterBodyId: id, reason: 'junk' }),
    ).rejects.toThrow(/admin/i);
  });

  test('an admin removes (off the map, audited) then restores (back on the map, audited)', async () => {
    const t = convexTestWithGeo();
    const id = await seedCanonical(t);
    const asAdmin = await seedUser(t, 'clerk_admin', 'admin');

    await asAdmin.mutation(api.waterBodies.remove, {
      waterBodyId: id,
      reason: 'landowner_request',
    });
    let body = await t.run((ctx) => ctx.db.get(id));
    expect(body?.removedAt).toBeDefined();
    expect(body?.removedByUserId).toBeDefined();
    expect(body?.removalReason).toBe('landowner_request');
    expect(await viewportBodies(t, { viewport: VIEWPORT_CONTAINING, zoom: 14 })).toHaveLength(0);

    await asAdmin.mutation(api.waterBodies.restore, { waterBodyId: id });
    body = await t.run((ctx) => ctx.db.get(id));
    expect(body?.removedAt).toBeUndefined();
    expect(body?.removedByUserId).toBeUndefined();
    expect(body?.removalReason).toBeUndefined();
    const restored = await viewportBodies(t, {
      viewport: VIEWPORT_CONTAINING,
      zoom: 14,
    });
    expect(restored.map((b) => b._id)).toEqual([id]);

    // One audit row per action, correctly typed, with the reason captured in metadata.
    const actions = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(actions.map((a) => a.action).sort()).toEqual(['remove', 'restore']);
    const removeRow = actions.find((a) => a.action === 'remove');
    expect(removeRow?.targetType).toBe('waterbody');
    expect(removeRow?.targetId).toBe(id);
    expect(removeRow?.metadata?.removalReason).toBe('landowner_request');
  });

  test('no double-remove or double-restore (idempotency guard, no duplicate audit rows)', async () => {
    const t = convexTestWithGeo();
    const id = await seedCanonical(t);
    const asAdmin = await seedUser(t, 'clerk_admin', 'admin');

    await asAdmin.mutation(api.waterBodies.remove, { waterBodyId: id, reason: 'junk' });
    await expect(
      asAdmin.mutation(api.waterBodies.remove, { waterBodyId: id, reason: 'junk' }),
    ).rejects.toThrow(/already removed/i);

    await asAdmin.mutation(api.waterBodies.restore, { waterBodyId: id });
    await expect(asAdmin.mutation(api.waterBodies.restore, { waterBodyId: id })).rejects.toThrow(
      /not removed/i,
    );

    const actions = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(actions).toHaveLength(2); // exactly one remove + one restore
  });

  test('remove/restore on a missing body throws', async () => {
    const t = convexTestWithGeo();
    const asAdmin = await seedUser(t, 'clerk_admin', 'admin');
    const danglingId = await t.run(async (ctx) => {
      const cid = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm',
        externalId: 'osm/gone',
        osmId: 'osm/gone',
        dedupStatus: 'clean',
        createdAt: Date.now(),
      });
      await ctx.db.delete(cid);
      return cid;
    });
    await expect(
      asAdmin.mutation(api.waterBodies.remove, { waterBodyId: danglingId, reason: 'other' }),
    ).rejects.toThrow(/not found/i);
    await expect(
      asAdmin.mutation(api.waterBodies.restore, { waterBodyId: danglingId }),
    ).rejects.toThrow(/not found/i);
  });
});

describe('waterBodies.listPendingReview', () => {
  test('a member cannot read the review queue', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    await expect(asMember.query(api.waterBodies.listPendingReview, {})).rejects.toThrow(
      /moderator/i,
    );
  });

  test('a moderator sees pending bodies but not approved ones', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const pendingId = await asMember.mutation(
      api.waterBodies.create,
      await seedTrackCreateArgs(t, 'clerk_member', { lat: 0.5, lng: 0.5 }),
    );
    const otherId = await asMember.mutation(
      api.waterBodies.create,
      await seedTrackCreateArgs(t, 'clerk_member', { name: 'Joes Pond', lat: 30, lng: 30 }),
    );

    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await asMod.mutation(api.waterBodies.approve, { waterBodyId: otherId });

    const queue = await asMod.query(api.waterBodies.listPendingReview, {});
    expect(queue).toHaveLength(1);
    expect(queue[0]?._id).toEqual(pendingId);
  });
});

describe('waterBodies.get (detail + merged redirect, D36/D47)', () => {
  test('returns a listed body', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await onlyBodyId(t);
    const result = await t.query(api.waterBodies.get, { waterBodyId: id });
    if (!result?.available) throw new Error('expected an available body');
    expect(result.body._id).toEqual(id);
  });

  test('follows mergedIntoId to the surviving body', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        { ...CANONICAL_ITEM, externalId: 'osm/loser', osmId: 'osm/loser', name: 'Loser' },
        { ...CANONICAL_ITEM, externalId: 'osm/survivor', osmId: 'osm/survivor', name: 'Survivor' },
      ],
    });
    const all = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    const loser = all.find((b) => b.name === 'Loser');
    const survivor = all.find((b) => b.name === 'Survivor');
    if (!loser || !survivor) throw new Error('seed failed');
    await t.run((ctx) =>
      ctx.db.patch(loser._id, { dedupStatus: 'merged', mergedIntoId: survivor._id }),
    );
    const result = await t.query(api.waterBodies.get, { waterBodyId: loser._id });
    if (!result?.available) throw new Error('expected the survivor');
    expect(result.body._id).toEqual(survivor._id);
  });

  test('returns a removed body whole, so the client can say why (A07b)', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await onlyBodyId(t);
    await t.run((ctx) =>
      patchBody(ctx, id, { removedAt: Date.now(), removalReason: 'landowner_request' }),
    );
    const result = await t.query(api.waterBodies.get, { waterBodyId: id });
    if (!result?.available) throw new Error('expected the body');
    expect(standingOf(result.body)).toMatchObject({
      standing: 'removed',
      reason: 'landowner_request',
    });
  });

  test('the sheet’s own query answers the lake’s zone from its newest weather row with one (D478)', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await onlyBodyId(t);
    const zoneOf = () => t.query(api.waterBodies.timeZone, { waterBodyId: id });
    // `get` keeps main's shape: no weather read on the query every lake page holds.
    expect(Object.keys((await t.query(api.waterBodies.get, { waterBodyId: id })) ?? {})).toEqual([
      'available',
      'body',
    ]);
    // Nobody has read this lake's weather: no zone, and the sheet places nothing by a wall clock.
    expect(await zoneOf()).toBeNull();
    const body = (await t.run((ctx) => ctx.db.get(id))) as Doc<'waterBodies'>;
    const day = (tier: 'browse' | 'filter', dayMs: number, timeZone?: string) =>
      t.run((ctx) =>
        ctx.db.insert('weatherDays', {
          cellKey: bodyWeatherCell(body, tier).key,
          tier,
          dayMs,
          localDate: new Date(dayMs).toISOString().slice(0, 10),
          source: 'archive',
          fetchedAt: dayMs,
          ...(timeZone !== undefined ? { timeZone } : {}),
        }),
      );
    // The season sweep's coarse cell answers when the browse cell has nothing.
    await day('filter', Date.UTC(2026, 0, 1), 'America/Chicago');
    expect(await zoneOf()).toBe('America/Chicago');
    // The browse cell's newest row with a real zone wins; a row from before the field, or with an
    // offset where a zone should be, is passed over.
    await day('browse', Date.UTC(2026, 0, 1), 'America/New_York');
    await day('browse', Date.UTC(2026, 0, 2), '+05:00');
    await day('browse', Date.UTC(2026, 0, 3));
    // A zone with no region (Open-Meteo's answer when its lookup misses) is no lake's zone.
    await day('browse', Date.UTC(2026, 0, 4), 'GMT');
    await day('browse', Date.UTC(2026, 0, 5), 'UTC');
    await day('browse', Date.UTC(2026, 0, 6), 'Etc/GMT+5');
    expect(await zoneOf()).toBe('America/New_York');
    // Unlisted, merged away to nothing, or gone: no zone.
    await t.run((ctx) => ctx.db.patch(id, { reviewStatus: 'rejected' }));
    expect(await zoneOf()).toBeNull();
  });

  test('signals unavailable (not null) for a rejected body', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await onlyBodyId(t);
    await t.run((ctx) => ctx.db.patch(id, { reviewStatus: 'rejected' }));
    expect(await t.query(api.waterBodies.get, { waterBodyId: id })).toEqual({ available: false });
  });

  test('returns null for a non-existent body', async () => {
    const t = convexTestWithGeo();
    const dangling = await t.run(async (ctx) => {
      const cid = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm',
        externalId: 'osm/gone',
        osmId: 'osm/gone',
        dedupStatus: 'clean',
        createdAt: Date.now(),
      });
      await ctx.db.delete(cid);
      return cid;
    });
    expect(await t.query(api.waterBodies.get, { waterBodyId: dangling })).toBeNull();
  });
});

describe('waterBodies.setCuratedBoost (D49, moderator — D37 refined 2026-07-23)', () => {
  test('a member cannot set the boost', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await onlyBodyId(t);
    const asMember = await seedUser(t, 'clerk_member');
    await expect(
      asMember.mutation(api.waterBodies.setCuratedBoost, { waterBodyId: id, curatedBoost: 0.5 }),
    ).rejects.toThrow(/moderator/i);
  });

  test('a moderator sets the boost — raises prominence + writes one audit row', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await onlyBodyId(t);
    const before = await t.run((ctx) => ctx.db.get(id));
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');

    await asMod.mutation(api.waterBodies.setCuratedBoost, { waterBodyId: id, curatedBoost: 1 });
    const after = await t.run((ctx) => ctx.db.get(id));
    expect(after?.curatedBoost).toBe(1);
    // A higher score ⇒ an equal-or-lower minVisibleZoom (drawn at a wider zoom).
    expect(after?.minVisibleZoom ?? 99).toBeLessThanOrEqual(before?.minVisibleZoom ?? 99);

    const actions = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(actions).toHaveLength(1);
    expect(actions[0]?.action).toBe('set_curated_boost');
    expect(actions[0]?.metadata?.curatedBoost).toBe(1);
  });

  test('throws for a missing body', async () => {
    const t = convexTestWithGeo();
    const asAdmin = await seedUser(t, 'clerk_admin', 'admin');
    const dangling = await t.run(async (ctx) => {
      const cid = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm',
        externalId: 'osm/gone',
        osmId: 'osm/gone',
        dedupStatus: 'clean',
        createdAt: Date.now(),
      });
      await ctx.db.delete(cid);
      return cid;
    });
    await expect(
      asAdmin.mutation(api.waterBodies.setCuratedBoost, { waterBodyId: dangling, curatedBoost: 1 }),
    ).rejects.toThrow(/not found/i);
  });
});

describe('waterBodies.setSatelliteImagery (A06c D70/D75, moderator)', () => {
  test('a member cannot override the satellite link', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await onlyBodyId(t);
    const asMember = await seedUser(t, 'clerk_member');
    await expect(
      asMember.mutation(api.waterBodies.setSatelliteImagery, { waterBodyId: id, mode: 'off' }),
    ).rejects.toThrow(/moderator/i);
  });

  test('`off` withholds the link on a body the area would have offered it to', async () => {
    const t = convexTestWithGeo();
    // 1,000,000 m² — ten times SATELLITE_MIN_AREA_SQM, so `auto` offers it.
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await onlyBodyId(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');

    await asMod.mutation(api.waterBodies.setSatelliteImagery, { waterBodyId: id, mode: 'off' });
    const after = await t.run((ctx) => ctx.db.get(id));
    expect(after?.satelliteImagery).toBe('off');
    expect(satelliteImageryAvailable(after as never)).toBe(false);

    const actions = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(actions).toHaveLength(1);
    expect(actions[0]?.action).toBe('set_satellite_imagery');
    // The audit records the verdict on both sides, not just the mode — see the mutation's note.
    expect(actions[0]?.metadata?.available).toBe(false);
    expect(actions[0]?.metadata?.prev?.available).toBe(true);
    expect(actions[0]?.metadata?.prev?.satelliteImagery).toBe('auto');
  });

  test('`on` offers the link on a pond too small for the threshold', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      // 4 ha — well under the 10 ha floor, so `auto` withholds.
      bodies: [{ ...CANONICAL_ITEM, surfaceAreaSqM: 40_000 }],
    });
    const id = await onlyBodyId(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');

    const before = await t.run((ctx) => ctx.db.get(id));
    expect(satelliteImageryAvailable(before as never)).toBe(false);

    await asMod.mutation(api.waterBodies.setSatelliteImagery, { waterBodyId: id, mode: 'on' });
    const after = await t.run((ctx) => ctx.db.get(id));
    expect(satelliteImageryAvailable(after as never)).toBe(true);
  });

  test('`auto` clears the field rather than storing the word', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await onlyBodyId(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');

    await asMod.mutation(api.waterBodies.setSatelliteImagery, { waterBodyId: id, mode: 'off' });
    await asMod.mutation(api.waterBodies.setSatelliteImagery, { waterBodyId: id, mode: 'auto' });

    const after = await t.run((ctx) => ctx.db.get(id));
    // Absent, not `'auto'` — the schema's "store only the exception" rule, so the row keeps
    // tracking SATELLITE_MIN_AREA_SQM if the constant ever moves.
    expect(after?.satelliteImagery).toBeUndefined();
    expect(satelliteImageryAvailable(after as never)).toBe(true);
  });

  test('an override survives a re-import', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await onlyBodyId(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await asMod.mutation(api.waterBodies.setSatelliteImagery, { waterBodyId: id, mode: 'off' });

    // The same discipline that keeps `curatedBoost`: `importCanonical` patches a named field list
    // and does not name this one. Worth pinning, because the failure is silent.
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const after = await t.run((ctx) => ctx.db.get(id));
    expect(after?.satelliteImagery).toBe('off');
  });

  test('throws for a missing body', async () => {
    const t = convexTestWithGeo();
    const asAdmin = await seedUser(t, 'clerk_admin', 'admin');
    const dangling = await t.run(async (ctx) => {
      const cid = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm',
        externalId: 'osm/gone2',
        osmId: 'osm/gone2',
        dedupStatus: 'clean',
        createdAt: Date.now(),
      });
      await ctx.db.delete(cid);
      return cid;
    });
    await expect(
      asAdmin.mutation(api.waterBodies.setSatelliteImagery, { waterBodyId: dangling, mode: 'on' }),
    ).rejects.toThrow(/not found/i);
  });
});

describe('the viewport cell walk — zoom-scored prominence (D49)', () => {
  test('a wide zoom returns only prominent bodies; a deep zoom returns all', async () => {
    const t = convexTestWithGeo();
    // Both small-bbox (tier-1) and both inside VIEWPORT_CONTAINING, but very different areas:
    // a huge lake (minVisibleZoom ~6) vs. a tiny pond (~14).
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          ...CANONICAL_ITEM,
          externalId: 'osm/prominent',
          osmId: 'osm/prominent',
          name: 'Prominent',
          surfaceAreaSqM: 1_000_000_000,
          bbox: { minLat: 0.4, minLng: 0.4, maxLat: 0.42, maxLng: 0.42 },
          centroid: { lat: 0.41, lng: 0.41 },
        },
        {
          ...CANONICAL_ITEM,
          externalId: 'osm/tiny',
          osmId: 'osm/tiny',
          name: 'Tiny',
          surfaceAreaSqM: 200,
          bbox: { minLat: 0.5, minLng: 0.5, maxLat: 0.52, maxLng: 0.52 },
          centroid: { lat: 0.51, lng: 0.51 },
        },
      ],
    });
    const wide = await viewportBodies(t, {
      viewport: VIEWPORT_CONTAINING,
      zoom: 6,
    });
    expect(wide.map((b) => b.name)).toEqual(['Prominent']);

    // A deep zoom needs a viewport that could actually BE at that zoom — a 1°-wide box is a
    // zoom-8 view, and asking for its z14 rungs would mean ~2,000 cells. Frame on the pond.
    const deep = await viewportBodies(t, {
      viewport: { minLat: 0.49, minLng: 0.49, maxLat: 0.53, maxLng: 0.53 },
      zoom: 14,
    });
    expect(deep.map((b) => b.name).sort()).toEqual(['Tiny']);
  });

  test('the zoom cutoff drops a body that is physically large but faint (D49)', async () => {
    const t = convexTestWithGeo();
    // Big bbox, tiny area — a long marshy reach. Its size puts it on a coarse rung that a wide
    // query DOES scan, so only D49's cutoff keeps it off the map until you zoom in.
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          ...CANONICAL_ITEM,
          externalId: 'osm/bigfaint',
          osmId: 'osm/bigfaint',
          name: 'Big Faint',
          surfaceAreaSqM: 200, // tiny area ⇒ high minVisibleZoom
          bbox: { minLat: 0, minLng: 0, maxLat: 0.5, maxLng: 0.5 }, // wide ⇒ a coarse rung
          centroid: { lat: 0.25, lng: 0.25 },
        },
      ],
    });
    const wide = await viewportBodies(t, {
      viewport: VIEWPORT_CONTAINING,
      zoom: 6,
    });
    expect(wide).toHaveLength(0); // present spatially, but dropped by the zoom cutoff
    const deep = await viewportBodies(t, {
      viewport: VIEWPORT_CONTAINING,
      zoom: 14,
    });
    expect(deep.map((b) => b.name)).toEqual(['Big Faint']);
  });

  test('the render budget keeps the most prominent body in the box, not the first cell scanned', async () => {
    // Greptile PR #27: prominence is a *global* order, but the scan walks cells row-major. Both
    // bodies below sit on the same ladder rung (z6) in ADJACENT z6 cells, and the faint one is in
    // the cell the walk opens first — so accepting bodies as they were reached handed the render
    // budget to the pond and dropped the lake. The answer must not depend on traversal order.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          ...CANONICAL_ITEM,
          externalId: 'osm/faint-early-cell',
          osmId: 'osm/faint-early-cell',
          name: 'Faint (first cell)',
          // ~1.9e7 m² ⇒ minVisibleZoom 8; a 4°-wide bbox pins it to the z6 rung anyway.
          surfaceAreaSqM: 1.9e7,
          bbox: { minLat: 0.5, minLng: 0.5, maxLat: 4.5, maxLng: 4.5 },
          centroid: { lat: 2.5, lng: 2.5 },
        },
        {
          ...CANONICAL_ITEM,
          externalId: 'osm/prominent-later-cell',
          osmId: 'osm/prominent-later-cell',
          name: 'Prominent (later cell)',
          // Top score ⇒ minVisibleZoom 6, which is also the rung it indexes at. Small bbox, one
          // z6 cell east of the faint one (z6 cells are 5.625° wide; this straddles no boundary).
          surfaceAreaSqM: 1e10,
          bbox: { minLat: 1.0, minLng: 6.5, maxLat: 1.02, maxLng: 6.52 },
          centroid: { lat: 1.01, lng: 6.51 },
        },
      ],
    });
    const box = { minLat: 0, minLng: 0, maxLat: 5, maxLng: 7 };

    // A budget of one has to spend itself on the lake, even though the pond's cell is scanned first.
    const budgetOfOne = await viewportBodies(t, {
      viewport: box,
      limit: 1,
      zoom: 8,
    });
    expect(budgetOfOne.map((b) => b.name)).toEqual(['Prominent (later cell)']);

    // With room for both, both come back — most prominent first.
    const roomForBoth = await viewportBodies(t, { viewport: box, zoom: 8 });
    expect(roomForBoth.map((b) => b.name)).toEqual([
      'Prominent (later cell)',
      'Faint (first cell)',
    ]);
  });

  test('a bound row budget is shared across cells, so a later cell is not starved (A01)', async () => {
    // Greptile PR #27, round 2: ranking after the scan isn't enough on its own — if the early cells
    // can spend the whole row budget, the sort ranks a *spatially selected* prefix and the bias just
    // moves down a level. Here every cell in the box holds bodies, the row budget is tightened to 6,
    // and the single most prominent body sits in the LAST cell the walk reaches. First-come-first-
    // served spends all 6 rows on the first cell and never sees it.
    const t = convexTestWithGeo();
    // Three z6 cells across (5.625° each): lng ~1, ~7, ~13 at lat ~1. Twenty faint bodies in each of
    // the first two, one headline lake in the third.
    const bodies = [];
    for (const [cellIdx, lngBase] of [1, 7, 13].entries()) {
      for (let i = 0; i < (cellIdx === 2 ? 1 : 20); i++) {
        const lng = lngBase + i * 0.01;
        bodies.push({
          ...CANONICAL_ITEM,
          externalId: `osm/cell${cellIdx}/${i}`,
          osmId: `osm/cell${cellIdx}/${i}`,
          name: cellIdx === 2 && i === 0 ? 'Headline Lake' : `Pond ${cellIdx}-${i}`,
          // The headline lake is top-score (minVisibleZoom 6); everything else is mid (~8).
          surfaceAreaSqM: cellIdx === 2 && i === 0 ? 1e10 : 1.9e7,
          bbox: { minLat: 1.0, minLng: lng, maxLat: 1.02, maxLng: lng + 0.005 },
          centroid: { lat: 1.01, lng: lng + 0.002 },
        });
      }
    }
    // Every body needs to land on the z6 rung so the contest is between CELLS, not between rungs:
    // a 4°-wide bbox pins the faint ones there, and the headline lake's own score does the same.
    for (const b of bodies) {
      if (b.name.startsWith('Pond')) {
        b.bbox = { ...b.bbox, maxLat: b.bbox.minLat + 4, maxLng: b.bbox.minLng + 4 };
      }
    }
    await t.mutation(internal.waterBodies.importCanonical, { bodies });

    const box = { minLat: 0.5, minLng: 0.5, maxLat: 2, maxLng: 14 };
    const stats = await viewportStats(t, {
      viewport: box,
      zoom: 8,
      maxRows: 40, // binds against the 41 bodies in view, and stays above the 28-cell plan
      names: true,
    });
    expect(stats.truncated).toBe(true); // partial answer, and it says so (D5)
    expect(stats.names).toContain('Headline Lake');
  });

  test('a truncation in the LAST cell of the plan is still reported (A01)', async () => {
    // Greptile PR #27 round 6. Clamping the probe to the remaining budget made the row ceiling exact,
    // but created a boundary: when the budget cuts the probe short, "was there more?" goes unanswered.
    // On any cell but the last, the exhausted budget flags it on the next iteration — on the last one
    // nothing would have, and the scan would return a partial answer claiming to be whole. The one
    // failure mode D5 exists to prevent.
    //
    // Reaching that branch needs the budget to run out on the plan's FINAL cell, so the plan here is
    // exactly one cell: at zoom 6 (the ladder's coarsest rung) `scanLevels` yields a single rung, and
    // a viewport well inside one z6 cell covers a single cell of it.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: Array.from({ length: 8 }, (_, i) => {
        const lng = 1.05 + i * 0.01;
        return {
          ...CANONICAL_ITEM,
          externalId: `osm/lastcell/${i}`,
          osmId: `osm/lastcell/${i}`,
          name: `Crowded ${i}`,
          surfaceAreaSqM: 1e10, // top score ⇒ minVisibleZoom 6, so all eight draw at this zoom
          bbox: { minLat: 1.05, minLng: lng, maxLat: 1.06, maxLng: lng + 0.005 },
          centroid: { lat: 1.055, lng: lng + 0.002 },
        };
      }),
    });
    const stats = await viewportStats(t, {
      viewport: { minLat: 1.0, minLng: 1.0, maxLat: 1.2, maxLng: 1.2 },
      zoom: 6,
      maxRows: 5, // spent entirely inside the one and only cell, with rows left behind it
      names: true,
    });
    expect(stats.cellsScanned).toBe(1); // the plan really is a single cell — no next iteration
    expect(stats.cellRowsRead).toBe(5); // the ceiling means what it says
    expect(stats.bodies).toBe(5); // and three bodies were genuinely left out
    expect(stats.truncated).toBe(true); // …which is the part that has to be said out loud
  });

  test('an over-budget cell plan drops whole rungs, not the tail of one (A01)', async () => {
    // Greptile PR #27, round 7: the cell plan is built coarsest rung first and row-major within a
    // rung, so cutting it at `CELL_SCAN_BUDGET` blanked whichever corner of the box the walk reached
    // last — and pass 2 can't rank a body back in from a cell nobody looked up. The two ponds below
    // are identical in every way that the read is allowed to care about (same size, same score, same
    // z14 rung); only their longitude differs. Keeping one and dropping the other is the bug.
    //
    // The geometry is exact, not approximate. This box is 5.55° × 0.005°: wide and short, so every
    // rung stays under `MAX_CELLS_PER_LEVEL` (the finest is 254) while the ladder sums to 515 cells,
    // past the 512 budget. Rungs 6–13 are 261 cells; the old cut kept those plus the first 251 z14
    // cells, i.e. everything up to lng 6.5039 — head pond in, tail pond out.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          ...CANONICAL_ITEM,
          externalId: 'osm/anchor',
          osmId: 'osm/anchor',
          name: 'Anchor Lake',
          surfaceAreaSqM: 1e10, // top score ⇒ minVisibleZoom 6, so it rides the coarsest rung
          bbox: { minLat: 1.0, minLng: 3.0, maxLat: 1.002, maxLng: 3.002 },
          centroid: { lat: 1.001, lng: 3.001 },
        },
        {
          ...CANONICAL_ITEM,
          externalId: 'osm/head',
          osmId: 'osm/head',
          name: 'Head Pond',
          surfaceAreaSqM: 200, // ⇒ minVisibleZoom 14, and a tiny bbox ⇒ the z14 rung
          bbox: { minLat: 1.0, minLng: 1.015, maxLat: 1.002, maxLng: 1.017 },
          centroid: { lat: 1.001, lng: 1.016 },
        },
        {
          ...CANONICAL_ITEM,
          externalId: 'osm/tail',
          osmId: 'osm/tail',
          name: 'Tail Pond', // same rung, same score — three z14 cells from the end of the plan
          surfaceAreaSqM: 200,
          bbox: { minLat: 1.0, minLng: 6.53, maxLat: 1.002, maxLng: 6.532 },
          centroid: { lat: 1.001, lng: 6.531 },
        },
      ],
    });

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stats = await viewportStats(t, {
      viewport: { minLat: 1.0, minLng: 1.0, maxLat: 1.005, maxLng: 6.55 },
      zoom: 14,
      names: true,
    });
    // Whichever way the budget falls, it has to fall the same way on both ponds: the answer may not
    // depend on where in the box a body sits. (Old behavior: head in, tail out.)
    const names = stats.names ?? [];
    expect(names.includes('Head Pond')).toBe(names.includes('Tail Pond'));
    // What's dropped is the finest *rung* — the tier that only draws once you've zoomed all the way
    // in — so the rungs that did fit are scanned whole and their bodies are all here.
    expect(names).toContain('Anchor Lake');
    expect(stats.cellsScanned).toBe(261); // rungs 6–13 entire; not 512 cells cut mid-rung
    expect(stats.truncated).toBe(true); // and the partial answer says so (D5)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('skipped whole'));
    warn.mockRestore();
  });

  test('the row floor does not ration a viewport whose budget is ample', async () => {
    // The other half of the same trade: reserving rows for later cells must not cost completeness
    // when nothing is contended. An even up-front split would cap each cell of a 28-cell plan at a
    // handful of rows and truncate a read that fits with room to spare.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: Array.from({ length: 40 }, (_, i) => {
        const lng = 1 + i * 0.01;
        return {
          ...CANONICAL_ITEM,
          externalId: `osm/ample/${i}`,
          osmId: `osm/ample/${i}`,
          name: `Ample ${i}`,
          surfaceAreaSqM: 1.9e7,
          bbox: { minLat: 1.0, minLng: lng, maxLat: 5.0, maxLng: lng + 4 },
          centroid: { lat: 1.01, lng: lng + 0.002 },
        };
      }),
    });
    const stats = await viewportStats(t, {
      viewport: { minLat: 0.5, minLng: 0.5, maxLat: 2, maxLng: 14 },
      zoom: 8,
    });
    expect(stats.truncated).toBe(false);
    expect(stats.bodies).toBe(40);
  });
});

describe('waterBodies.searchByName (map search box)', () => {
  async function seedNamed(
    t: ReturnType<typeof convexTest>,
    name: string,
    extra: Record<string, unknown> = {},
  ) {
    return t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name,
        searchText: name,
        type: 'lakePond' as const,
        source: 'osm' as const,
        externalId: `osm/way/${name}`,
        osmId: `osm/way/${name}`,
        polygon: SAMPLE_BODY.polygon,
        bbox: SAMPLE_BODY.bbox,
        centroid: SAMPLE_BODY.centroid,
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
        ...extra,
      }),
    );
  }

  test('finds a listed body by name and returns light fly-to fields incl. states', async () => {
    const t = convexTestWithGeo();
    await seedNamed(t, 'Lake George', { states: ['NY'] });
    await seedNamed(t, 'George Pond'); // matches 'george' too, but carries no states tag
    const results = await t.query(api.waterBodies.searchByName, { query: 'george' });
    const george = results.find((r) => r.name === 'Lake George');
    expect(george).toMatchObject({
      type: 'lakePond',
      centroid: { lat: 0.5, lng: 0.5 },
      states: ['NY'],
    });
    expect(george?._id).toBeDefined();
    // A body with no states tag comes back with an empty array (not undefined).
    expect(results.find((r) => r.name === 'George Pond')?.states).toEqual([]);
  });

  test('excludes unlisted bodies (removed / merged / rejected)', async () => {
    const t = convexTestWithGeo();
    await seedNamed(t, 'Hidden Pond', { removedAt: Date.now() });
    await seedNamed(t, 'Merged Pond', { dedupStatus: 'merged' });
    await seedNamed(t, 'Rejected Pond', { source: 'user', reviewStatus: 'rejected' });
    await seedNamed(t, 'Visible Pond');
    const names = (await t.query(api.waterBodies.searchByName, { query: 'pond' })).map(
      (r) => r.name,
    );
    expect(names).toContain('Visible Pond');
    expect(names).not.toContain('Hidden Pond');
    expect(names).not.toContain('Merged Pond');
    expect(names).not.toContain('Rejected Pond');
  });

  test('a <2-char or blank query returns nothing (no index scan)', async () => {
    const t = convexTestWithGeo();
    await seedNamed(t, 'Lake Champlain');
    expect(await t.query(api.waterBodies.searchByName, { query: 'L' })).toEqual([]);
    expect(await t.query(api.waterBodies.searchByName, { query: '  ' })).toEqual([]);
  });

  test('respects the result limit', async () => {
    const t = convexTestWithGeo();
    for (let i = 0; i < 5; i++) await seedNamed(t, `Mill Pond ${i}`);
    const results = await t.query(api.waterBodies.searchByName, { query: 'mill pond', limit: 2 });
    expect(results.length).toBeLessThanOrEqual(2);
  });
});

describe('waterBodies.searchByName: dormant namesakes and stray bays never hide an active lake', () => {
  type T = ReturnType<typeof convexTest>;
  let made = 0;
  const DORMANT = { dormant: { since: 1, reason: 'inactive' as const } };
  /** A body as a deployment holds it: with its library row, which every write of one keeps. */
  async function lake(
    t: T,
    name: string,
    surfaceAreaSqM: number,
    extra: Record<string, unknown> = {},
    library = true,
  ): Promise<Id<'waterBodies'>> {
    const externalId = `osm/way/n${made++}`;
    return t.run(async (ctx) => {
      const id = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        name,
        searchText: name,
        source: 'osm' as const,
        externalId,
        osmId: externalId,
        surfaceAreaSqM,
        states: ['MA'],
        dedupStatus: 'clean' as const,
        createdAt: 1,
        ...extra,
      });
      if (library) await rebuildBodyLibrary(ctx, id);
      return id;
    });
  }
  const bay = (t: T, waterBodyId: Id<'waterBodies'>, name: string) =>
    t.run(async (ctx) => {
      const drawnBy = await ctx.db.query('profiles').first();
      if (!drawnBy) throw new Error('seed a moderator first');
      return ctx.db.insert('waterBodySubAreas', {
        waterBodyId,
        name,
        searchText: name,
        polygon: SAMPLE_BODY.polygon,
        bbox: SAMPLE_BODY.bbox,
        centroid: SAMPLE_BODY.centroid,
        surfaceAreaSqM: 5_000,
        displayScore: 1,
        minVisibleZoom: 10,
        createdByUserId: drawnBy._id,
        createdAt: 1,
        updatedAt: 1,
      });
    });
  const search = (t: T, query: string, limit = 6, bodiesOnly?: boolean) =>
    t.query(api.waterBodies.searchByName, {
      query,
      limit,
      ...(bodiesOnly !== undefined ? { bodiesOnly } : {}),
    });
  const ids = (hits: { _id: string }[]) => hits.map((h) => h._id);

  test.each([undefined, true])(
    'forty dormant namesakes ahead in the index: the active come first, larger first (bodiesOnly %s)',
    async (bodiesOnly) => {
      const t = convexTestWithGeo();
      for (let i = 0; i < 40; i++) await lake(t, 'Goose Pond', 1_000 + i, DORMANT);
      const small = await lake(t, 'Goose Pond', 160_000);
      const large = await lake(t, 'Goose Pond', 1_000_000);
      const hits = await search(t, 'goose pond', 6, bodiesOnly);
      expect(ids(hits).slice(0, 2)).toEqual([large, small]);
      expect(hits).toHaveLength(6);
      const rest = hits.slice(2);
      expect(rest.every((h) => h.inactive)).toBe(true);
      // The dormant ones too, larger first.
      const areas = rest.map((h) => h.surfaceAreaSqM ?? 0);
      expect(areas).toEqual([...areas].sort((a, b) => b - a));
    },
  );

  test('more active namesakes than rows: the largest are the ones shown', async () => {
    const t = convexTestWithGeo();
    for (let i = 0; i < 30; i++) await lake(t, 'Great Pond', 1_000 * (i + 1));
    const largest = await lake(t, 'Great Pond', 34_000_000);
    const hits = await search(t, 'great pond', 3);
    expect(ids(hits)[0]).toBe(largest);
    expect(hits.map((h) => h.surfaceAreaSqM)).toEqual([34_000_000, 30_000, 29_000]);
  });

  test('bays that only share a word take no row from a lake whose name matches', async () => {
    const t = convexTestWithGeo();
    await seedUser(t, 'mod', 'moderator');
    const parent = await lake(t, 'Stillwater Reservoir', 9_000_000);
    for (const name of ['Broad Lake', 'Loon Lake', 'Big Burnt Lake']) await bay(t, parent, name);
    for (let i = 0; i < 4; i++) await lake(t, 'Crystal Lake', 1_000 + i, DORMANT);
    const active = [
      await lake(t, 'Crystal Lake', 684_000),
      await lake(t, 'Crystal Lake', 50_000),
      await lake(t, 'Crystal Lake', 40_000),
    ];
    const hits = await search(t, 'crystal lake');
    expect(ids(hits).slice(0, 3)).toEqual(active);
    expect(hits.map((h) => h.name)).toEqual(Array(6).fill('Crystal Lake'));
  });

  test('a bay whose name matches keeps its share of a page the lakes would fill', async () => {
    const t = convexTestWithGeo();
    await seedUser(t, 'mod', 'moderator');
    const parent = await lake(t, 'Stillwater Reservoir', 9_000_000);
    const cove = await bay(t, parent, 'Crystal Lake Cove');
    for (let i = 0; i < 9; i++) await lake(t, 'Crystal Lake', 1_000 + i);
    const hits = await search(t, 'crystal lake');
    expect(hits).toHaveLength(6);
    expect(hits.at(-1)?._id).toBe(cove);
    expect(ids(await search(t, 'crystal lake', 6, true))).not.toContain(cove);
  });

  test('an active lake matching in part keeps rows beside dormant exact ones, which keep some too', async () => {
    const t = convexTestWithGeo();
    for (let i = 0; i < 12; i++) await lake(t, 'Mill Pond', 1_000 + i, DORMANT);
    const old = await lake(t, 'Old Mill Pond', 90_000);
    const hits = await search(t, 'mill pond');
    expect(ids(hits)).toContain(old);
    expect(hits.filter((h) => h.name === 'Mill Pond' && h.inactive)).toHaveLength(5);
    // And with active ones to spare, the dormant pond typed exactly is still found.
    for (let i = 0; i < 12; i++) await lake(t, 'Upper Mill Pond', 2_000 + i);
    const full = await search(t, 'mill pond');
    expect(full.filter((h) => h.inactive)).toHaveLength(3);
    expect(full.filter((h) => !h.inactive)).toHaveLength(3);
  });

  test('a bay is found by a short word, or by it in full', async () => {
    const t = convexTestWithGeo();
    await seedUser(t, 'mod', 'moderator');
    const parent = await lake(t, 'Lake Champlain', 9_000_000);
    const albans = await bay(t, parent, 'Saint Albans');
    const ann = await bay(t, parent, 'Ft. Ann Bay');
    expect(ids(await search(t, 'St.'))).toEqual([albans]);
    expect(ids(await search(t, 'St. Albans'))).toEqual([albans]);
    expect(ids(await search(t, 'Fort'))).toEqual([ann]);
  });

  test('the words typed in another order still match the name', async () => {
    const t = convexTestWithGeo();
    await lake(t, 'Morey East Bay', 900_000);
    const morey = await lake(t, 'Lake Morey', 200_000);
    expect(ids(await search(t, 'morey lake'))[0]).toBe(morey);
  });

  test('a stale library row never shows a dormant or removed lake as active', async () => {
    const t = convexTestWithGeo();
    const dormant = await lake(t, 'Loon Pond', 80_000);
    const removed = await lake(t, 'Loon Pond', 90_000);
    const live = await lake(t, 'Loon Pond', 10_000);
    await t.run(async (ctx) => {
      await ctx.db.patch(dormant, DORMANT);
      await ctx.db.patch(removed, { removedAt: 1 });
    });
    const hits = await search(t, 'loon pond');
    expect(ids(hits)).toEqual([live, dormant]);
    expect(hits[1]?.inactive).toBe(true);
  });

  test('an active lake with no library row yet is found through the body index', async () => {
    const t = convexTestWithGeo();
    const bare = await lake(t, 'Heron Pond', 10_000, {}, false);
    expect(ids(await search(t, 'heron pond'))).toEqual([bare]);
  });

  test('one search reads no more than it says, at the largest page', async () => {
    const t = convexTestWithGeo();
    await seedUser(t, 'mod', 'moderator');
    const parent = await lake(t, 'Long Pond', 9_000_000);
    for (let i = 0; i < 90; i++) await lake(t, 'Long Pond', 1_000 + i, DORMANT);
    for (let i = 0; i < 90; i++) await lake(t, 'Long Pond', 5_000 + i);
    for (let i = 0; i < 90; i++) await bay(t, parent, `Long Pond Cove ${i}`);
    const read = await t.run(async (ctx) => {
      const before = (await ctx.meta.getTransactionMetrics()).documentsRead.used;
      await searchByNameImpl(ctx, { query: 'long pond', limit: 20 });
      return (await ctx.meta.getTransactionMetrics()).documentsRead.used - before;
    });
    // Bodies, library rows and the bodies they name, survivors, bays and their parents; then the rows
    // the words find as a town, the bodies those name, and a row for each dormant hit (D605); and the
    // rows of every standing the words find as a name and a county (D575).
    expect(read).toBeLessThanOrEqual(4 * 20 + 64 + 20 + 8 + 2 * 4 * 20 + (3 * 32 + 2 * 20) + 32);
    expect(read).toBeGreaterThan(64);
  });
});

describe('waterBodies.applyCuratedBoostSeed (Phase 02b re-seed)', () => {
  const canonical = (externalId: string, name: string, surfaceAreaSqM: number) => ({
    source: 'osm' as const,
    externalId,
    osmId: externalId,
    name,
    type: 'lakePond' as const,
    polygon: SAMPLE_BODY.polygon,
    bbox: SAMPLE_BODY.bbox,
    centroid: SAMPLE_BODY.centroid,
    surfaceAreaSqM,
    states: ['VT'],
  });

  test('boosts a matched body (widens its minVisibleZoom) and reports a miss', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [canonical('osm/way/bp', 'Beloved Pond', 50_000)],
    });
    const id = await onlyBodyId(t);
    const before = await t.run((ctx) => ctx.db.get(id));

    const res = await t.mutation(internal.waterBodies.applyCuratedBoostSeed, {
      seed: [
        { name: 'Beloved Pond', boost: 0.5 },
        { name: 'Nonexistent Lake', boost: 0.5 },
      ],
    });
    const after = await t.run((ctx) => ctx.db.get(id));

    expect(after?.curatedBoost).toBe(0.5);
    // Higher score ⇒ lower (wider) minVisibleZoom bucket — the whole point of the boost.
    expect(after?.minVisibleZoom).toBeLessThan(before?.minVisibleZoom ?? Number.POSITIVE_INFINITY);
    expect(res.applied.map((a) => a.name)).toEqual(['Beloved Pond']);
    expect(res.notFound).toEqual(['Nonexistent Lake']);
  });

  test('disambiguates a repeated name by the state hint (over largest-area default)', async () => {
    const t = convexTestWithGeo();
    // Two "Twin Lake"s: the VT one is larger, so it would win the largest-area default…
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...canonical('osm/way/twin-vt', 'Twin Lake', 999_999), states: ['VT'] }],
    });
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...canonical('osm/way/twin-ny', 'Twin Lake', 10_000), states: ['NY'] }],
    });
    // …but the NY hint targets the smaller NY body instead.
    const res = await t.mutation(internal.waterBodies.applyCuratedBoostSeed, {
      seed: [{ name: 'Twin Lake', boost: 0.3, state: 'NY' }],
    });
    expect(res.applied).toHaveLength(1);
    expect(res.applied[0]?.states).toEqual(['NY']);
  });
});

describe('waterBodies.resolveBodyForCoord (Phase 02a §6.2 offline flush / coord→lake)', () => {
  async function seedCanonical(t: ReturnType<typeof convexTest>): Promise<Id<'waterBodies'>> {
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    return onlyBodyId(t);
  }

  test('resolves a coord inside a body to that body', async () => {
    const t = convexTestWithGeo();
    const id = await seedCanonical(t);
    const res = await t.query(api.waterBodies.resolveBodyForCoord, {
      coord: { lat: 0.5, lng: 0.5 },
    });
    expect(res?.waterBodyId).toBe(id);
    expect(res?.name).toBe('Lake Champlain');
  });

  test('resolves a coord in the parking/approach buffer (just off the shore)', async () => {
    const t = convexTestWithGeo();
    const id = await seedCanonical(t);
    // ~222 m east of the east edge (0.002°) — outside the polygon but inside the 300 m buffer.
    const res = await t.query(api.waterBodies.resolveBodyForCoord, {
      coord: { lat: 0.5, lng: 1.002 },
    });
    expect(res?.waterBodyId).toBe(id);
  });

  test('returns null when the coord is beyond the buffer', async () => {
    const t = convexTestWithGeo();
    await seedCanonical(t);
    const res = await t.query(api.waterBodies.resolveBodyForCoord, {
      coord: { lat: 0.5, lng: 1.002 },
      bufferMeters: 10,
    });
    expect(res).toBeNull();
  });

  test('the buffer is clamped to 300 m: a caller can’t widen the read', async () => {
    const t = convexTestWithGeo();
    const id = await seedCanonical(t);
    // ~556 m east of the east edge: past 300 m, inside the 1 km and 50 km a caller asks for.
    for (const bufferMeters of [1_000, 50_000, Number.POSITIVE_INFINITY]) {
      expect(
        await t.query(api.waterBodies.resolveBodyForCoord, {
          coord: { lat: 0.5, lng: 1.005 },
          bufferMeters,
        }),
      ).toBeNull();
    }
    // At the ceiling itself it still resolves (~222 m off the shore).
    const at = await t.query(api.waterBodies.resolveBodyForCoord, {
      coord: { lat: 0.5, lng: 1.002 },
      bufferMeters: 300,
    });
    expect(at?.waterBodyId).toBe(id);
  });

  test('a negative or non-finite buffer names no body, even inside one', async () => {
    const t = convexTestWithGeo();
    await seedCanonical(t);
    for (const bufferMeters of [-1, Number.NaN, Number.NEGATIVE_INFINITY]) {
      expect(
        await t.query(api.waterBodies.resolveBodyForCoord, {
          coord: { lat: 0.5, lng: 0.5 },
          bufferMeters,
        }),
      ).toBeNull();
    }
    expect(resolveBuffer(undefined)).toBe(AUTOSELECT_BUFFER_M);
    expect(resolveBuffer(50)).toBe(50);
    expect(resolveBuffer(0)).toBe(0);
    expect(resolveBuffer(5_000)).toBe(RESOLVE_BUFFER_MAX_M);
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY])
      expect(resolveBuffer(bad)).toBeNull();
  });

  test('returns null far from any body', async () => {
    const t = convexTestWithGeo();
    await seedCanonical(t);
    const res = await t.query(api.waterBodies.resolveBodyForCoord, {
      coord: { lat: 40, lng: -79 },
    });
    expect(res).toBeNull();
  });

  test('excludes an unlisted (rejected) body even when the coord is inside it', async () => {
    const t = convexTestWithGeo();
    const id = await seedCanonical(t);
    await t.run((ctx) => ctx.db.patch(id, { reviewStatus: 'rejected' }));
    await t.mutation(internal.waterBodies.backfillCells, {});
    const res = await t.query(api.waterBodies.resolveBodyForCoord, {
      coord: { lat: 0.5, lng: 0.5 },
    });
    expect(res).toBeNull();
  });

  /**
   * The A07b change, and the reason a removed body keeps its cell rows: the landowner skating their
   * own taken-down pond resolves to *that* row, so their report attaches to it rather than minting
   * a fresh public body over the takedown.
   */
  test('resolves a removed body when the coord is inside it (A07b)', async () => {
    const t = convexTestWithGeo();
    const id = await seedCanonical(t);
    const asAdmin = await seedUser(t, 'clerk_admin', 'admin');
    await asAdmin.mutation(api.waterBodies.remove, {
      waterBodyId: id,
      reason: 'landowner_request',
    });
    const res = await t.query(api.waterBodies.resolveBodyForCoord, {
      coord: { lat: 0.5, lng: 0.5 },
    });
    expect(res?.waterBodyId).toEqual(id);
  });
});

describe('waterBodies.findMatchCandidates (the "attach here?" steer, D36)', () => {
  test('returns no matches on genuinely new water, and reports the derived area', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const args = await seedTrackCreateArgs(t, 'clerk_member', { lat: 60, lng: 60 });

    const result = await asMember.query(api.waterBodies.findMatchCandidates, {
      activityId: args.activityId,
      name: 'Somewhere New',
    });
    expect(result.status).toBe('clean');
    expect(result.derivable).toBe(true);
    expect(result.matches).toEqual([]);
    expect(result.surfaceAreaSqM ?? 0).toBeGreaterThan(0);
  });

  test('ranks nearby existing water as candidates, scored against the shape that WOULD be stored', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const first = await seedTrackCreateArgs(t, 'clerk_member', { name: 'Hidden Pond', lat: 61 });
    await asMember.mutation(api.waterBodies.create, first);

    const second = await seedTrackCreateArgs(t, 'clerk_member', { lat: 61.0005 });
    const result = await asMember.query(api.waterBodies.findMatchCandidates, {
      activityId: second.activityId,
      name: 'Hidden Pond',
    });
    expect(result.status).not.toBe('clean');
    expect(result.matches.length).toBeGreaterThan(0);
    expect(result.matches[0]?.name).toBe('Hidden Pond');
    expect(result.matches[0]?.centroidDistanceM).toBeGreaterThanOrEqual(0);
  });

  test('reports a track it cannot derive a body from, rather than throwing', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_member');
    const args = await seedTrackCreateArgs(t, 'clerk_member', { lat: 62 });
    // A "skate" that never moved — the parking-lot pond `pathToBody` refuses to invent.
    await t.run((ctx) =>
      ctx.db.patch(args.activityId, {
        path: {
          type: 'LineString' as const,
          coordinates: [
            [62, 62],
            [62, 62],
          ],
        },
      }),
    );
    const result = await asMember.query(api.waterBodies.findMatchCandidates, {
      activityId: args.activityId,
    });
    expect(result.derivable).toBe(false);
    expect(result.matches).toEqual([]);
  });

  test("refuses to preview someone else's skate", async () => {
    const t = convexTestWithGeo();
    await seedUser(t, 'clerk_owner');
    const asOther = await seedUser(t, 'clerk_other');
    const owned = await seedTrackCreateArgs(t, 'clerk_owner', { lat: 63 });
    await expect(
      asOther.query(api.waterBodies.findMatchCandidates, { activityId: owned.activityId }),
    ).rejects.toThrow(/Not your activity/i);
  });
});

/**
 * Catalog identity — `osmId` / `nhdId` / `geometrySource` (A06b follow-up).
 *
 * These fields exist to separate *who a lake is* from *which key we imported it under*, so that a
 * body can eventually hold both an OSM and an NHD identity and draw from either. The tests that
 * matter are the two invariants a later NHD reconciliation depends on: an import must assert only
 * what it knows, and a re-import must not erase what reconciliation worked out.
 */
describe('waterBodies catalog identity', () => {
  test('a canonical import stamps osmId and geometrySource without a backfill', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.osmId).toBe('osm/way/1');
    expect(body?.geometrySource).toBe('osm');
    // An OSM import knows nothing about NHD and must not claim to.
    expect(body?.nhdId).toBeUndefined();
  });

  test('a re-import does not clear an id it merely fails to mention', async () => {
    // The failure this guards is a load that reports success and destroys 18,383 rows of geometric
    // work: nothing in the mutation can tell a complete merged record from a partial one, so an
    // "incoming is authoritative, write all of it" rule means one single-lane load wipes every
    // reconciliation in the corpus. Silence changes nothing.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await t.run(async (ctx) => onlyBodyIdIn(ctx));
    await t.run(async (ctx) => ctx.db.patch(id, { nhdId: '{C4A423E4-F036}' }));

    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, name: 'Lake Champlain (renamed upstream)' }],
    });
    const after = await t.run(async (ctx) => ctx.db.get(id));
    expect(after?.name).toBe('Lake Champlain (renamed upstream)'); // the import did land
    expect(after?.nhdId).toBe('{C4A423E4-F036}'); // …and did not clobber the reconciliation
  });

  test('a re-import DOES overwrite an id it asserts differently — the case that happens', async () => {
    // The other half of the rule, and the reason "never touch nhdId" was too strict: when the merge
    // re-runs and resolves a lake to a different NHD feature, the corpus has to be able to move.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await t.run(async (ctx) => onlyBodyIdIn(ctx));
    await t.run(async (ctx) => ctx.db.patch(id, { nhdId: 'was-wrong' }));

    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, nhdId: 'now-right' }],
    });
    expect((await t.run(async (ctx) => ctx.db.get(id)))?.nhdId).toBe('now-right');
  });

  test('stores the third catalog id and the gazetteer id D93 named', async () => {
    // `threeDhpId` is a third of `resolveUpsert`'s lookup and had no column until A07a step 5; `gnisId`
    // proposes candidates and must never decide identity (GNIS_IS_NOT_AN_UPSERT_KEY).
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, threeDhpId: 'MLBCG', gnisId: '00869848' }],
    });
    const body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.threeDhpId).toBe('MLBCG');
    expect(body?.gnisId).toBe('00869848');
  });

  test('the backfill restates what a row already carries, and never overwrites', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await t.run(async (ctx) => onlyBodyIdIn(ctx));
    // A row as it existed before these fields did, plus a reconciliation the backfill must respect.
    await t.run(async (ctx) =>
      ctx.db.patch(id, { osmId: undefined, geometrySource: undefined, nhdId: 'already-known' }),
    );

    const first = await t.mutation(internal.waterBodies.backfillCatalogIds, {});
    expect(first.patched).toBe(1);
    const body = await t.run(async (ctx) => ctx.db.get(id));
    expect(body?.osmId).toBe('osm/way/1');
    expect(body?.geometrySource).toBe('osm');
    expect(body?.nhdId).toBe('already-known');

    // Idempotent: a second pass over a corpus that is still changing must be a no-op, because it
    // will be re-run alongside the depth, elevation and wind passes rather than instead of them.
    const second = await t.mutation(internal.waterBodies.backfillCatalogIds, {});
    expect(second.patched).toBe(0);
    expect(second.alreadySet).toBe(1);
  });
});

describe('importCanonical keyed on catalog ids (A07a / D93)', () => {
  test('an NHD feature finds the OSM body it already is, instead of duplicating it', async () => {
    // **The failure this whole phase exists to prevent.** Under `(source, externalId)` an NHD record
    // could never match an OSM row, so importing the federal lane would have inserted a second copy
    // of every lake we hold — 18,383 duplicates, silently.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: 'way/1', nhdId: '141034078', name: 'Long Pond' }],
    });
    expect(await t.run((ctx) => ctx.db.query('waterBodies').collect())).toHaveLength(1);

    // Now the NHD lane arrives carrying only its own id — a different source, a different
    // externalId, the same lake.
    const res = await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          ...CANONICAL_ITEM,
          source: 'nhd' as const,
          states: ['VT'],
          externalId: '141034078',
          osmId: undefined,
          nhdId: '141034078',
          name: 'Long Pond (NHD)',
        },
      ],
    });
    expect(res).toMatchObject({ inserted: 0, updated: 1 });
    const all = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    expect(all).toHaveLength(1);
    expect(all[0]?.name).toBe('Long Pond (NHD)');
  });

  test('mints a waterBodyKey on insert, so no row waits on a backfill to have one', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.waterBodyKey).toMatch(/^wb_/);
  });

  test('patching never moves the _id, which is what keeps user content attached', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const before = await t.run(async (ctx) => onlyBodyIdIn(ctx));
    const key = (await t.run(async (ctx) => ctx.db.get(before)))?.waterBodyKey;

    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, name: 'Renamed' }],
    });
    const after = await t.run(async (ctx) => onlyBodyIdIn(ctx));
    expect(after).toBe(before);
    // …and the minted key is not re-minted either, or every contour tile stamp would break.
    expect((await t.run(async (ctx) => ctx.db.get(after)))?.waterBodyKey).toBe(key);
  });

  test('QUEUES a merge rather than performing it, and writes neither row away', async () => {
    // Two stored rows, one incoming record whose ids point at both. D93: an automatic merge that is
    // wrong is unrecoverable in a way a queued one is not, so this flags for D36's queue and moves on.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        { ...CANONICAL_ITEM, externalId: 'a', osmId: 'way/a', name: 'A' },
        {
          ...CANONICAL_ITEM,
          source: 'nhd' as const,
          states: ['VT'],
          externalId: 'n1',
          osmId: undefined,
          nhdId: 'n1',
          name: 'B',
        },
      ],
    });
    expect(await t.run((ctx) => ctx.db.query('waterBodies').collect())).toHaveLength(2);

    const res = await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        { ...CANONICAL_ITEM, externalId: 'a', osmId: 'way/a', nhdId: 'n1', name: 'Merged?' },
      ],
    });
    expect(res).toMatchObject({ queuedForMerge: 1, inserted: 0, updated: 0 });
    expect(res.unresolved[0]).toMatchObject({ action: 'merge' });

    const all = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    expect(all).toHaveLength(2); // nothing collapsed
    expect(all.map((b) => b.name).sort()).toEqual(['A', 'B']); // and nothing renamed
    // Both sides flagged, so whichever a moderator opens shows the other.
    expect(all.every((b) => b.dedupStatus === 'near_certain')).toBe(true);
  });

  test('refuses a record carrying no catalog id at all, rather than inventing one', async () => {
    const t = convexTestWithGeo();
    const res = await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: undefined, nhdId: undefined, threeDhpId: undefined }],
    });
    expect(res).toMatchObject({ conflicts: 1, inserted: 0, updated: 0 });
    expect(await t.run((ctx) => ctx.db.query('waterBodies').collect())).toHaveLength(0);
  });

  test('reports a conflict when one id resolves to two rows, without failing the batch', async () => {
    // A corrupt corpus is a finding, not a crash — and the other 149 bodies in the batch still load.
    const t = convexTestWithGeo();
    await t.run(async (ctx) => {
      for (const name of ['dup1', 'dup2']) {
        await ctx.db.insert('waterBodies', {
          ...SAMPLE_BODY,
          name,
          source: 'nhd',
          externalId: name,
          nhdId: 'same-id',
          dedupStatus: 'clean',
          createdAt: Date.now(),
        });
      }
    });

    const res = await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        { ...CANONICAL_ITEM, osmId: undefined, nhdId: 'same-id', name: 'ambiguous' },
        { ...CANONICAL_ITEM, externalId: 'fine', osmId: 'way/fine', name: 'Fine' },
      ],
    });
    expect(res).toMatchObject({ conflicts: 1, inserted: 1 });
    expect(res.unresolved[0]?.reason).toMatch(/unique/i);
    // The healthy body in the same batch still landed.
    const all = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    expect(all.map((b) => b.name)).toContain('Fine');
  });

  test('a conflict marks both rows for review, so step 6 cannot delete the evidence', async () => {
    // **The A07a second audit's hole.** The conflict branch wrote nothing at all, which was right
    // about the body and catastrophic next to step 6: neither row got a `lastCampaignId`, so
    // `pruneNotInCampaign` then saw two clean, unattached, un-reaffirmed rows and deleted BOTH —
    // resolving a corpus-uniqueness violation by destroying the evidence of it.
    const t = convexTestWithGeo();
    await t.run(async (ctx) => {
      for (const name of ['dup1', 'dup2']) {
        await ctx.db.insert('waterBodies', {
          ...SAMPLE_BODY,
          name,
          source: 'nhd',
          externalId: name,
          nhdId: 'same-id',
          dedupStatus: 'clean',
          createdAt: Date.now(),
        });
      }
    });
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: undefined, nhdId: 'same-id', name: 'ambiguous' }],
      campaignId: 'n7-2026-08-06',
    });
    const rows = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    expect(rows.map((r) => r.dedupStatus)).toEqual(['near_certain', 'near_certain']);

    // …and the prune's own protection list is what that buys: a flagged row is never deleted.
    const res = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: 'n7-2026-08-06',
      apply: true,
    });
    expect(res).toMatchObject({ deleted: 0, kept: expect.objectContaining({ dedupOrMerged: 2 }) });
  });

  test('a 3dhp-only feature can be stored — the lake neither other catalog draws', async () => {
    const t = convexTestWithGeo();
    const res = await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          ...CANONICAL_ITEM,
          source: '3dhp' as const,
          states: ['VT'],
          externalId: 'I6PYK',
          osmId: undefined,
          threeDhpId: 'I6PYK',
          geometrySource: '3dhp' as const,
          name: 'Unseen Pond',
        },
      ],
    });
    expect(res).toMatchObject({ inserted: 1 });
    const body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.threeDhpId).toBe('I6PYK');
    expect(body?.geometrySource).toBe('3dhp');
  });

  test('a removed body stays removed through a re-import (D48 landowner takedown)', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [CANONICAL_ITEM] });
    const id = await t.run(async (ctx) => onlyBodyIdIn(ctx));
    await t.run(async (ctx) =>
      patchBody(ctx, id, { removedAt: Date.now(), removalReason: 'landowner_request' }),
    );

    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, name: 'Back?' }],
    });
    const after = await t.run(async (ctx) => ctx.db.get(id));
    expect(after?.removedAt).toBeDefined();
    expect(after?.removalReason).toBe('landowner_request');
    // Since A07b a removed body keeps cell rows — at the dormant rung, so the browsable viewport
    // read (`minVisibleZoom <= zoom` at z14) cannot reach it, while a coordinate lookup can. The
    // re-import must re-derive that rung from the preserved `removedAt`, not from area + boost.
    expect(after?.minVisibleZoom).toBe(DORMANT_MIN_VISIBLE_ZOOM);
    const cells = await t.run((ctx) => ctx.db.query('waterBodyCells').collect());
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.every((c) => c.minVisibleZoom === DORMANT_MIN_VISIBLE_ZOOM)).toBe(true);
    expect(await viewportBodies(t, { viewport: VIEWPORT_CONTAINING, zoom: 14 })).toHaveLength(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// The wire contract between the merge and the loader (A07a audit)
// ─────────────────────────────────────────────────────────────────────────────

describe('the merged record is accepted and stored whole', () => {
  /**
   * Everything `scripts/etl`'s `toCanonicalBody` can emit, in one record.
   *
   * **This test exists because the contract was broken and nothing noticed.** `merge.ts` emitted
   * `states`, `CanonicalBody` declared it — and the `canonicalBody` validator did not have the field.
   * Convex object validators are exact, so a merged load would have been rejected batch by batch,
   * 27,074 bodies deep into a campaign, on a field the plan had already recorded as "the one thing
   * that was not on the list and had to be added".
   */
  const MERGED_ITEM = {
    ...CANONICAL_ITEM,
    osmId: 'way/1',
    nhdId: '141034078',
    threeDhpId: 'MLBCG',
    gnisId: '869848',
    geometrySource: 'nhd' as const,
    states: ['NY', 'VT'],
    sourceAreaSqM: 123_456,
    inRegionFraction: 0.42,
    confidence: { name: 'high' as const, polygon: 'medium' as const, cls: 'low' as const },
    reviewReasons: ['class-conflict' as const],
  };

  test('the validator accepts every field the merge emits', async () => {
    const t = convexTestWithGeo();
    await expect(
      t.mutation(internal.waterBodies.importCanonical, { bodies: [MERGED_ITEM] }),
    ).resolves.toMatchObject({ inserted: 1 });
  });

  test('stores the merge’s own states rather than waiting for a --state flag', async () => {
    // A merged corpus loads in **one pass**, so there are no per-state batches to tag. Adding the
    // field to the validator without teaching the handler to read it would have accepted the record
    // and written nothing from it: 27,074 rows with no state, and every regional filter silently
    // empty.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [MERGED_ITEM] });
    const body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.states).toEqual(['NY', 'VT']);
  });

  test('a record’s states replace, and nothing else can assign one: the extract tag is refused (D266)', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: 'way/1', states: ['VT', 'NY', 'VT'] }],
    });
    let body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.states).toEqual(['NY', 'VT']);
    // The merge knows the whole answer, so it replaces — a state a body no longer reaches goes.
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: 'way/1', states: ['ME'] }],
    });
    body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.states).toEqual(['ME']);
    // The old `--state` tag is no argument at all: the exact validator refuses it, so no loader can
    // stamp a batch with its extract's state.
    await expect(
      t.mutation(internal.waterBodies.importCanonical, {
        bodies: [{ ...CANONICAL_ITEM, osmId: 'way/1' }],
        state: 'NY',
      } as never),
    ).rejects.toThrow(/validator|extra field|state/i);
    body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.states).toEqual(['ME']);
  });

  test('a record with no region answer throws and writes nothing — never read as out of region (D266)', async () => {
    const t = convexTestWithGeo();
    const { states: _, ...unanswered } = CANONICAL_ITEM;
    await expect(
      t.mutation(internal.waterBodies.importCanonical, {
        bodies: [{ ...CANONICAL_ITEM, osmId: 'way/2', externalId: 'way/2' }, unanswered],
      }),
    ).rejects.toThrow(/carries no states/);
    expect(await t.run((ctx) => ctx.db.query('waterBodies').collect())).toHaveLength(0);
  });

  test('out of region: a new body is not inserted, a stored one keeps its states, both are named (D266)', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: 'way/kept', externalId: 'way/kept', states: ['NY'] }],
    });
    const keptId = await onlyBodyId(t);
    const res = await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        { ...CANONICAL_ITEM, osmId: 'way/new', externalId: 'way/new', states: [] },
        {
          ...CANONICAL_ITEM,
          osmId: 'way/kept',
          externalId: 'way/kept',
          name: 'Renamed',
          states: [],
        },
      ],
    });
    expect(res).toMatchObject({
      inserted: 0,
      updated: 1,
      outOfRegion: 1,
      outOfRegionKept: 1,
      outsideRegion: [
        { externalId: 'way/new', waterBodyId: null },
        { externalId: 'way/kept', waterBodyId: keptId },
      ],
    });
    const rows = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    expect(rows).toHaveLength(1);
    // Patched as any re-import patches — but never relabeled out of the map.
    expect(rows[0]).toMatchObject({ name: 'Renamed', states: ['NY'] });
  });

  test('persists the confidence scores and review reasons instead of discarding them', async () => {
    // `@skating/core`'s `confidence.ts` is fully tested and, until this landed, had no consumer:
    // the merge computed the scores, tallied them into three lines of terminal output and dropped
    // them, so a 1,388-body review queue could never be opened by anybody.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [MERGED_ITEM] });
    const body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.confidence).toEqual({ name: 'high', polygon: 'medium', cls: 'low' });
    expect(body?.reviewReasons).toEqual(['class-conflict']);
    expect(body?.inRegionFraction).toBeCloseTo(0.42);
  });

  test('a re-import CLEARS a review reason the new evidence no longer supports', async () => {
    // Written as explicit `undefined`s rather than omitted keys, like `shapeFields`: a stale
    // `reviewReasons` would keep a moderator looking at a conflict that has since resolved.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [MERGED_ITEM] });
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...MERGED_ITEM, reviewReasons: undefined, confidence: undefined }],
    });
    const body = await t.run(async (ctx) => ctx.db.get(await onlyBodyIdIn(ctx)));
    expect(body?.reviewReasons).toBeUndefined();
    expect(body?.confidence).toBeUndefined();
  });
});

describe('pruneNotInCampaign — campaign step 6', () => {
  const CAMPAIGN = 'n7-2026-08-06';

  test('demotes a stored body the master list did not re-affirm (deleted it, before A07b)', async () => {
    // `importCanonical` never deletes, so after a re-import the corpus is the UNION of the new master
    // list and whatever was there before — and neither set contains the other. A body the new rules
    // now refuse (a vetoed Great Lake, an out-of-region row, an unnamed wetland under the 50-acre
    // bar) survives forever: `pruneBelowAreaFloor` only sees area, `pruneOutsideCoverage` only sees
    // polygons handed to it. Since A07b the answer is dormancy, not deletion: the row stays, off
    // every push surface, and a report on it brings it back as `includedByRequest`.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: 'way/1', externalId: 'way/1' }],
    });
    const res = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(res).toMatchObject({ deleted: 1 });
    const rows = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.dormant?.reason).toBe('not_in_campaign');
    expect(isActive(rows[0] as Doc<'waterBodies'>)).toBe(false);
    // A second pass counts it rather than re-shelving it.
    const again = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(again).toMatchObject({
      deleted: 0,
      kept: expect.objectContaining({ alreadyDormant: 1 }),
    });
  });

  test('keeps a body this campaign re-affirmed', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: 'way/1' }],
      campaignId: CAMPAIGN,
    });
    const res = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(res).toMatchObject({ deleted: 0, kept: expect.objectContaining({ reaffirmed: 1 }) });
  });

  test('is dry by default, and the tallies are identical either way', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: 'way/1' }],
    });
    const dry = await t.mutation(internal.waterBodies.pruneNotInCampaign, { campaignId: CAMPAIGN });
    expect(dry).toMatchObject({ applied: false, deleted: 1 });
    expect(await t.run((ctx) => ctx.db.query('waterBodies').collect())).toHaveLength(1);
    expect(dry.sample[0]).toMatchObject({ externalId: CANONICAL_ITEM.externalId });
  });

  test('never deletes a body carrying user content, whatever the master list says', async () => {
    // D93's closing rule, and the reason the whole campaign patches in place: user content keys off
    // the Convex `_id`. A prune that can delete an attached body makes "change a lake's geometry
    // source" a migration again.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: 'way/1' }],
    });
    const bodyId = await t.run((ctx) => onlyBodyIdIn(ctx));
    await t.run(async (ctx) => {
      await ctx.db.insert('putIns', {
        waterBodyId: bodyId,
        coord: { lat: 44, lng: -70 },
        status: 'visible',
        source: 'official',
        createdAt: Date.now(),
      });
    });
    const res = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(res).toMatchObject({ deleted: 0, kept: expect.objectContaining({ attached: 1 }) });
  });

  test('never deletes a body with a lake cam, staff-only ones too', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: 'way/1' }],
    });
    const waterBodyId = await t.run((ctx) => onlyBodyIdIn(ctx));
    await t.run((ctx) =>
      ctx.db.insert('lakeCams', {
        waterBodyId,
        name: 'The marina',
        source: { kind: 'link' },
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const res = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(res).toMatchObject({ deleted: 0, attachedBy: { lakeCams: 1 } });
  });

  test('never deletes a body somebody asked for — A07b’s whole point', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: 'way/1' }],
    });
    const bodyId = await t.run((ctx) => onlyBodyIdIn(ctx));
    await t.run((ctx) => ctx.db.patch(bodyId, { includedByRequest: true }));
    const res = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(res).toMatchObject({
      deleted: 0,
      kept: expect.objectContaining({ includedByRequest: 1 }),
    });
  });

  test('refuses an empty campaignId rather than deleting the corpus', async () => {
    const t = convexTestWithGeo();
    await expect(
      t.mutation(internal.waterBodies.pruneNotInCampaign, { campaignId: '  ', apply: true }),
    ).rejects.toThrow(/campaignId/);
  });

  // ── The blast radius (A07a second audit) ──────────────────────────────────────
  //
  // The prune's premise is that an unstamped row is a row the master list did not contain. That
  // premise has one likely failure: `load.ts` deliberately survives isolated batch failures, and
  // every body in a skipped batch of ~150 is left unstamped and indistinguishable from a body the
  // rules now refuse. A load that reported success with three failed batches would hand this pass
  // 450 real lakes to delete, named twenty at a time in a summary nobody reads to the end.

  test('refuses a page that is mostly deletions — that is a failed load, not a rule change', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: Array.from({ length: 30 }, (_, i) => ({
        ...CANONICAL_ITEM,
        externalId: `way/${i}`,
        osmId: `way/${i}`,
      })),
    });
    await expect(
      t.mutation(internal.waterBodies.pruneNotInCampaign, { campaignId: CAMPAIGN, apply: true }),
    ).rejects.toThrow(/whole-corpus replacement/);
    // Nothing was deleted, and the refusal happened before any write.
    expect(await t.run((ctx) => ctx.db.query('waterBodies').collect())).toHaveLength(30);
  });

  test('refuses in DRY mode too, so the number is never printed for someone to act on', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: Array.from({ length: 30 }, (_, i) => ({
        ...CANONICAL_ITEM,
        externalId: `way/${i}`,
        osmId: `way/${i}`,
      })),
    });
    await expect(
      t.mutation(internal.waterBodies.pruneNotInCampaign, { campaignId: CAMPAIGN }),
    ).rejects.toThrow(/whole-corpus replacement/);
  });

  test('allows the ordinary case: a few percent of a page, which is what step 6 is for', async () => {
    const t = convexTestWithGeo();
    // 29 re-affirmed, 1 not — the shape of a real difference between two master lists.
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: Array.from({ length: 29 }, (_, i) => ({
        ...CANONICAL_ITEM,
        externalId: `way/${i}`,
        osmId: `way/${i}`,
      })),
      campaignId: CAMPAIGN,
    });
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, externalId: 'way/stale', osmId: 'way/stale' }],
    });
    const res = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(res).toMatchObject({ deleted: 1, deleteFraction: 0.033 });
  });

  test('an operator can raise the cap deliberately, per invocation', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: Array.from({ length: 30 }, (_, i) => ({
        ...CANONICAL_ITEM,
        externalId: `way/${i}`,
        osmId: `way/${i}`,
      })),
    });
    const res = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: CAMPAIGN,
      apply: true,
      maxDeleteFraction: 1,
    });
    expect(res).toMatchObject({ deleted: 30 });
  });

  test('caps the page at the READ budget, not at the caller’s number', async () => {
    // `bodyAttachmentKind` costs 11 index reads per un-reaffirmed body against Convex's 4,096-read
    // limit, so a 500-row page of candidates asks for 6,000 and dies mid-campaign. Found by running
    // it: the first real page had 11 candidates and sailed through, which is how a data-dependent
    // limit teaches an operator the wrong lesson.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: Array.from({ length: 30 }, (_, i) => ({
        ...CANONICAL_ITEM,
        externalId: `way/${i}`,
        osmId: `way/${i}`,
      })),
      campaignId: CAMPAIGN,
    });
    const res = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: CAMPAIGN,
      batchSize: 5000,
    });
    expect(res.scanned).toBeLessThanOrEqual(250);
  });

  test('does not fire on a page too small for a fraction to mean anything', async () => {
    // The tail page of any paginated run is short by construction, and a guard that fires there is
    // one somebody switches off.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, osmId: 'way/1' }],
    });
    const res = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(res).toMatchObject({ deleted: 1 });
  });
});

describe('the floor reads the area the import decided on', () => {
  test('a body admitted on its source area is not deleted on its simplified one', async () => {
    // The two differ by a fraction of a percent — the floor is applied to the source geometry, the
    // stored area is measured from the simplified polygon — and that was enough to make a body just
    // over a bar in one measure and just under it in the other. It was added by every import and
    // deleted by every prune, forever, with nothing to show for it but a row count that never settled.
    const t = convexTestWithGeo();
    const justOver = HARD_MIN_SURFACE_AREA_SQM * 1.0002;
    const justUnder = HARD_MIN_SURFACE_AREA_SQM * 0.9998;
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          ...CANONICAL_ITEM,
          osmId: 'way/1',
          name: 'Marginal Pond',
          surfaceAreaSqM: justUnder,
          sourceAreaSqM: justOver,
        },
      ],
    });
    const res = await t.mutation(internal.waterBodies.pruneBelowAreaFloor, { apply: true });
    expect(res).toMatchObject({ deleted: 0 });
  });

  test('falls back to the stored area for rows written before sourceAreaSqM existed', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          ...CANONICAL_ITEM,
          osmId: 'way/1',
          name: '',
          surfaceAreaSqM: HARD_MIN_SURFACE_AREA_SQM * 0.5,
        },
      ],
    });
    const res = await t.mutation(internal.waterBodies.pruneBelowAreaFloor, { apply: true });
    expect(res).toMatchObject({ deleted: 1 });
  });
});

describe('resolveCampaignDuplicates — the 61 the prune spared', () => {
  const CAMPAIGN = 'n7-2026-08-07';

  /** A flagged pair: `loser` carries the dedup pointer, `survivor` carries the campaign stamp. */
  const seedPair = async (
    t: ReturnType<typeof convexTestWithGeo>,
    over: Record<string, unknown> = {},
  ) =>
    t.run(async (ctx) => {
      const survivor = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        name: 'Long Pond',
        searchText: 'Long Pond',
        externalId: 'way/150404999',
        osmId: 'way/150404999',
        dedupStatus: 'near_certain',
        lastCampaignId: CAMPAIGN,
        createdAt: Date.now(),
      });
      const loser = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        name: 'Long Pond',
        searchText: 'Long Pond',
        externalId: 'relation/2602300',
        osmId: 'relation/2602300',
        dedupStatus: 'near_certain',
        duplicateCandidateIds: [survivor],
        createdAt: Date.now(),
        ...over,
      });
      await ctx.db.patch(survivor, { duplicateCandidateIds: [loser] });
      return { survivor, loser };
    });

  test('deletes the losing half and clears the pointer on the survivor', async () => {
    const t = convexTestWithGeo();
    const { survivor, loser } = await seedPair(t);
    const res = await t.mutation(internal.waterBodies.resolveCampaignDuplicates, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(res).toMatchObject({ deleted: 1, skipped: 0 });
    expect(await t.run((ctx) => ctx.db.get(loser))).toBeNull();
    // The survivor keeps its row and loses the dangling pointer — otherwise it references an id
    // that no longer loads, which is the failure `merge` learned to avoid.
    const kept = await t.run((ctx) => ctx.db.get(survivor));
    expect(kept?.duplicateCandidateIds).toBeUndefined();
    expect(kept?.dedupStatus).toBe('clean');
  });

  test('is dry by default and names every row it would touch', async () => {
    const t = convexTestWithGeo();
    const { loser } = await seedPair(t);
    const res = await t.mutation(internal.waterBodies.resolveCampaignDuplicates, {
      campaignId: CAMPAIGN,
    });
    expect(res.applied).toBe(false);
    expect(res.deletedRows[0]).toMatchObject({ externalId: 'relation/2602300' });
    expect(await t.run((ctx) => ctx.db.get(loser))).not.toBeNull();
  });

  test('NEVER deletes a body carrying user content', async () => {
    // The prune tests `dedupOrMerged` before `attached`, so these 61 short-circuited out of it and
    // had never been attachment-checked. This pass re-checks rather than inheriting the answer.
    const t = convexTestWithGeo();
    const { loser } = await seedPair(t);
    await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: loser,
        coord: { lat: 44, lng: -70 },
        status: 'visible',
        source: 'official',
        createdAt: Date.now(),
      }),
    );
    const res = await t.mutation(internal.waterBodies.resolveCampaignDuplicates, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(res).toMatchObject({ deleted: 0, skipped: 1 });
    expect(res.skippedRows[0]?.reason).toBe('attached');
    expect(await t.run((ctx) => ctx.db.get(loser))).not.toBeNull();
  });

  test('NEVER deletes a body whose partner did not survive the campaign', async () => {
    // Both halves orphaned means the master list refused the lake outright — that is the prune's
    // business, and deleting here would remove a lake on a justification that does not hold.
    const t = convexTestWithGeo();
    const { survivor, loser } = await seedPair(t);
    await t.run((ctx) => ctx.db.patch(survivor, { lastCampaignId: undefined }));
    const res = await t.mutation(internal.waterBodies.resolveCampaignDuplicates, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(res.skippedBy).toMatchObject({ 'no-surviving-partner': 2 });
    expect(await t.run((ctx) => ctx.db.get(loser))).not.toBeNull();
  });

  test('holds back a body a contour tileset points at, unless told otherwise', async () => {
    // `bathymetryCoverage` is keyed on (source, externalId), so no `waterBodyId` check can see it.
    const t = convexTestWithGeo();
    const { loser } = await seedPair(t);
    await t.run((ctx) =>
      ctx.db.insert('bathymetryCoverage', {
        source: 'osm' as const,
        externalId: 'relation/2602300',
      }),
    );
    const held = await t.mutation(internal.waterBodies.resolveCampaignDuplicates, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(held.skippedBy).toMatchObject({ 'bathymetry-coverage': 1 });
    expect(await t.run((ctx) => ctx.db.get(loser))).not.toBeNull();

    const forced = await t.mutation(internal.waterBodies.resolveCampaignDuplicates, {
      campaignId: CAMPAIGN,
      apply: true,
      includeCoverageReferenced: true,
    });
    expect(forced.deleted).toBe(1);
    expect(await t.run((ctx) => ctx.db.get(loser))).toBeNull();
  });

  test('holds back a body by its own catalog’s row, and only by that (D371)', async () => {
    // Each row names the lake's own catalog: an NHD or 3DHP loser is held by a row under that
    // catalog — not the `osm` the guard used to assume for anything not NHD — and a row under the
    // wrong catalog never stands in for it.
    for (const source of ['nhd', '3dhp'] as const) {
      const t = convexTestWithGeo();
      const { loser } = await seedPair(t, { source });
      await t.run((ctx) =>
        ctx.db.insert('bathymetryCoverage', { source: 'osm', externalId: 'relation/2602300' }),
      );
      // The row under `osm` is another catalog's lake: the loser is deleted.
      const unheld = await t.mutation(internal.waterBodies.resolveCampaignDuplicates, {
        campaignId: CAMPAIGN,
        apply: false,
      });
      expect(unheld.skippedBy).not.toHaveProperty('bathymetry-coverage');
      await t.run((ctx) =>
        ctx.db.insert('bathymetryCoverage', { source, externalId: 'relation/2602300' }),
      );
      const held = await t.mutation(internal.waterBodies.resolveCampaignDuplicates, {
        campaignId: CAMPAIGN,
        apply: true,
      });
      expect(held.skippedBy).toMatchObject({ 'bathymetry-coverage': 1 });
      expect(await t.run((ctx) => ctx.db.get(loser))).not.toBeNull();
    }
  });

  test('handles an unnamed NHD-sourced pair, and honors an explicit limit', async () => {
    // The unnamed path matters: 791 of the campaign's deletions carry no name at all, and the
    // coverage lookup keys on `source`, so an NHD-sourced loser reads a different side table.
    const t = convexTestWithGeo();
    const { loser } = await t.run(async (ctx) => {
      const survivor = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'nhd' as const,
        name: '',
        searchText: '',
        externalId: '141034078',
        nhdId: '141034078',
        dedupStatus: 'near_certain' as const,
        lastCampaignId: CAMPAIGN,
        createdAt: Date.now(),
      });
      const loser = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'nhd' as const,
        name: '',
        searchText: '',
        externalId: '141034079',
        nhdId: '141034079',
        dedupStatus: 'near_certain' as const,
        duplicateCandidateIds: [survivor],
        createdAt: Date.now(),
      });
      return { survivor, loser };
    });
    const res = await t.mutation(internal.waterBodies.resolveCampaignDuplicates, {
      campaignId: CAMPAIGN,
      apply: true,
      limit: 50,
    });
    expect(res).toMatchObject({ deleted: 1 });
    expect(res.deletedRows[0]?.name).toBe('(unnamed)');
    expect(res.deletedRows[0]?.survivor).toContain('(unnamed)');
    expect(await t.run((ctx) => ctx.db.get(loser))).toBeNull();
  });

  test('survives the rows that are missing the fields it reports on', async () => {
    // Two shapes that exist in a corpus this old: a `near_certain` flag with no candidate array at
    // all (a half-written match-on-create), and a survivor carrying no `externalId` (a body created
    // before the field was mandatory). Neither may throw — this pass runs unattended over the whole
    // dedup queue and one malformed row must not take the campaign down.
    const t = convexTestWithGeo();
    const { flagless, loser } = await t.run(async (ctx) => {
      const flagless = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        name: 'No Candidates',
        searchText: 'No Candidates',
        externalId: 'way/1',
        dedupStatus: 'near_certain' as const,
        createdAt: Date.now(),
      });
      const survivor = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        name: 'Idless Survivor',
        searchText: 'Idless Survivor',
        dedupStatus: 'near_certain' as const,
        lastCampaignId: CAMPAIGN,
        createdAt: Date.now(),
      });
      const loser = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        name: 'Idless Survivor',
        searchText: 'Idless Survivor',
        externalId: 'way/2',
        dedupStatus: 'near_certain' as const,
        duplicateCandidateIds: [survivor],
        createdAt: Date.now(),
      });
      return { flagless, loser };
    });
    const res = await t.mutation(internal.waterBodies.resolveCampaignDuplicates, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    // The candidate-less row has no survivor to point at, so it is reported rather than deleted…
    expect(res.skippedBy).toMatchObject({ 'no-surviving-partner': 1 });
    expect(await t.run((ctx) => ctx.db.get(flagless))).not.toBeNull();
    // …and the pair whose survivor has no `externalId` still resolves, naming it by `_id`.
    expect(res.deleted).toBe(1);
    expect(await t.run((ctx) => ctx.db.get(loser))).toBeNull();
  });

  test('refuses an empty campaignId rather than treating every row as an orphan', async () => {
    const t = convexTestWithGeo();
    await expect(
      t.mutation(internal.waterBodies.resolveCampaignDuplicates, { campaignId: ' ', apply: true }),
    ).rejects.toThrow(/campaignId/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// The campaign's own tooling — read-only counters, backfills, and a second prune
//
// These are the functions the A07a campaign was actually driven with, and every one of them was
// written and then run against the live corpus with no test behind it. `pruneOutsideCoverage` is
// the one that matters most: it **deletes**, and an untested delete path is the thing this whole
// audit exists to object to.
// ─────────────────────────────────────────────────────────────────────────────

describe('corpusStats — the paged census the campaign is measured against', () => {
  const at = (lng: number, lat: number) => ({
    polygon: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [lng, lat],
          [lng + 0.01, lat],
          [lng + 0.01, lat + 0.01],
          [lng, lat + 0.01],
          [lng, lat],
        ],
      ],
    },
    bbox: { minLat: lat, minLng: lng, maxLat: lat + 0.01, maxLng: lng + 0.01 },
    centroid: { lat: lat + 0.005, lng: lng + 0.005 },
  });

  test('accumulates across pages and reports every field the campaign reasons about', async () => {
    const t = convexTestWithGeo();
    await t.run(async (ctx) => {
      await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        ...at(-70, 44),
        name: 'Named Lake',
        searchText: 'Named Lake',
        type: 'lakePond' as const,
        source: 'osm' as const,
        externalId: 'way/1',
        osmId: 'way/1',
        nhdId: 'n1',
        geometrySource: 'osm' as const,
        surfaceAreaSqM: 400_000,
        states: ['ME', 'NH'],
        meanDepthM: 4,
        elevationM: 100,
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      });
      await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        ...at(-71, 44),
        name: '',
        searchText: '',
        type: 'wetland' as const,
        source: 'nhd' as const,
        externalId: 'n2',
        surfaceAreaSqM: 300 * 4046.8564224, // an unnamed wetland in the 100+ acre band
        states: ['VT'],
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      });
    });

    // Paged the way the campaign pages it: one row at a time, threading `running` through.
    let cursor: string | undefined;
    let running: unknown;
    let scanned = 0;
    for (;;) {
      const res: {
        running: Record<string, unknown>;
        scanned: number;
        cursor: string;
        isDone: boolean;
      } = await t.query(internal.waterBodies.corpusStats, {
        batchSize: 1,
        ...(cursor ? { cursor } : {}),
        ...(running ? { running } : {}),
      });
      running = res.running;
      scanned += res.scanned;
      if (res.isDone) break;
      cursor = res.cursor;
    }
    expect(scanned).toBe(2);
    expect(running).toMatchObject({
      total: 2,
      listed: 2,
      withOsmId: 1,
      withNhdId: 1,
      withGeometrySource: 1,
      withDepth: 1,
      withElevation: 1,
      withWindRose: 0,
      // A border-spanning body counts once per state, so these sum above `total` on purpose.
      byState: { ME: 1, NH: 1, VT: 1 },
      byType: { lakePond: 1, wetland: 1 },
      unnamedWetlandBands: { '100+': 1 },
    });
  });

  test('clamps a caller’s page size rather than trusting it', async () => {
    const t = convexTestWithGeo();
    const res = await t.query(internal.waterBodies.corpusStats, { batchSize: 99_999 });
    expect(res.scanned).toBeLessThanOrEqual(500);
  });
});

describe('pruneOutsideCoverage — the coverage cut that demotes', () => {
  const DOWNSTATE = {
    type: 'Polygon' as const,
    coordinates: [
      [
        [-74, 41],
        [-73, 41],
        [-73, 41.5],
        [-74, 41.5],
        [-74, 41],
      ],
    ],
  };
  const seedAt = (t: ReturnType<typeof convexTestWithGeo>, lng: number, lat: number, over = {}) =>
    t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        externalId: `way/${lng}_${lat}`,
        centroid: { lat, lng },
        bbox: { minLat: lat, minLng: lng, maxLat: lat, maxLng: lng },
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
        ...over,
      }),
    );

  test('demotes a body inside the excluded polygons and keeps one outside', async () => {
    const t = convexTestWithGeo();
    const inside = await seedAt(t, -73.5, 41.2);
    const outside = await seedAt(t, -70, 44);
    const res = await t.mutation(internal.waterBodies.pruneOutsideCoverage, {
      exclude: [DOWNSTATE],
      apply: true,
    });
    expect(res).toMatchObject({
      applied: true,
      deleted: 1,
      kept: expect.objectContaining({ inCoverage: 1 }),
    });
    // Dormant, not gone (A07b).
    const shelved = await t.run((ctx) => ctx.db.get(inside));
    expect(shelved?.dormant?.reason).toBe('not_in_campaign');
    const kept = await t.run((ctx) => ctx.db.get(outside));
    expect(kept?.dormant).toBeUndefined();
  });

  test('is dry by default', async () => {
    const t = convexTestWithGeo();
    const inside = await seedAt(t, -73.5, 41.2);
    const res = await t.mutation(internal.waterBodies.pruneOutsideCoverage, {
      exclude: [DOWNSTATE],
    });
    expect(res).toMatchObject({ applied: false, deleted: 1 });
    expect(await t.run((ctx) => ctx.db.get(inside))).not.toBeNull();
  });

  test('never deletes a user-created body, or one carrying content', async () => {
    // A coverage decision is about *our* data; a body someone drew or reported on has stopped
    // being only ours. Same rule `pruneBelowAreaFloor` and `pruneNotInCampaign` hold.
    const t = convexTestWithGeo();
    const drawn = await seedAt(t, -73.5, 41.2, { source: 'user' as const });
    const attached = await seedAt(t, -73.6, 41.3);
    await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: attached,
        coord: { lat: 41.3, lng: -73.6 },
        status: 'visible',
        source: 'official',
        createdAt: Date.now(),
      }),
    );
    const res = await t.mutation(internal.waterBodies.pruneOutsideCoverage, {
      exclude: [DOWNSTATE],
      apply: true,
    });
    expect(res).toMatchObject({
      deleted: 0,
      kept: expect.objectContaining({ userCreated: 1, attached: 1 }),
      attachedBy: { putIns: 1 },
    });
    expect(await t.run((ctx) => ctx.db.get(drawn))).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.get(attached))).not.toBeNull();
  });

  test('refuses to run with no polygons rather than treating everything as outside', async () => {
    const t = convexTestWithGeo();
    await expect(
      t.mutation(internal.waterBodies.pruneOutsideCoverage, { exclude: [], apply: true }),
    ).rejects.toThrow(/no polygons/);
  });
});

describe('importReconciliation — nhdIds from the offline matcher', () => {
  test('writes an id, never overwrites one, and counts a body that has gone', async () => {
    const t = convexTestWithGeo();
    const { blank, taken, gone } = await t.run(async (ctx) => {
      const blank = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        externalId: 'way/1',
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      });
      const taken = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        externalId: 'way/2',
        nhdId: 'already-here',
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      });
      const gone = await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        externalId: 'way/3',
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      });
      await ctx.db.delete(gone);
      return { blank, taken, gone };
    });
    const res = await t.mutation(internal.waterBodies.importReconciliation, {
      matches: [
        { key: blank, nhdId: 'n-new' },
        { key: taken, nhdId: 'n-ignored' },
        { key: gone, nhdId: 'n-missing' },
      ],
    });
    expect(res).toMatchObject({ idWritten: 1, idAlreadySet: 1, missing: 1 });
    expect((await t.run((ctx) => ctx.db.get(blank)))?.nhdId).toBe('n-new');
    // An existing id outranks a restatement — it came from a later reconciliation or from a human.
    expect((await t.run((ctx) => ctx.db.get(taken)))?.nhdId).toBe('already-here');
  });

  test('flags a duplicate group mutually, and skips one that has lost a member', async () => {
    const t = convexTestWithGeo();
    const { a, b, lonely } = await t.run(async (ctx) => {
      const mk = (externalId: string) =>
        ctx.db.insert('waterBodies', {
          ...SAMPLE_BODY,
          source: 'osm' as const,
          externalId,
          dedupStatus: 'clean' as const,
          createdAt: Date.now(),
        });
      return { a: await mk('way/a'), b: await mk('way/b'), lonely: await mk('way/c') };
    });
    const res = await t.mutation(internal.waterBodies.importReconciliation, {
      duplicateGroups: [[a, b], [lonely]],
    });
    expect(res.flagged).toBeGreaterThan(0);
    expect(res.flagSkipped).toBeGreaterThan(0);
    const rowA = await t.run((ctx) => ctx.db.get(a));
    expect(rowA?.dedupStatus).toBe('near_certain');
    expect(rowA?.duplicateCandidateIds).toEqual([b]);
    // A group of one is not a duplicate group.
    expect((await t.run((ctx) => ctx.db.get(lonely)))?.dedupStatus).toBe('clean');
  });
});

describe('the paged readers the offline passes export through', () => {
  const seed = (t: ReturnType<typeof convexTestWithGeo>, over = {}) =>
    t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        externalId: 'way/1',
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
        ...over,
      }),
    );

  test('listForReconcile hands out the geometry the matcher needs and nothing else', async () => {
    const t = convexTestWithGeo();
    await seed(t, { name: 'Lake Morey' });
    const res = await t.query(internal.waterBodies.listForReconcile, { batchSize: 1 });
    expect(res.bodies).toHaveLength(1);
    expect(res.bodies[0]).toMatchObject({ externalId: 'way/1', name: 'Lake Morey' });
    expect(res.bodies[0]?.polygon).toBeDefined();
    expect(res.isDone).toBe(true);
  });

  test('listForClassificationAudit projects the fields the class rules read, nulling absences', async () => {
    // Deliberately *without* geometry: the audit joins back to `.scratch/corpus.ndjson` for that
    // rather than paging 18,383 polygons a hundred at a time.
    const t = convexTestWithGeo();
    await seed(t, { name: 'Deep Pond', surfaceAreaSqM: 100 * 4046.8564224, maxDepthM: 12 });
    const res = await t.query(internal.waterBodies.listForClassificationAudit, { batchSize: 1 });
    expect(res.rows[0]).toMatchObject({
      name: 'Deep Pond',
      externalId: 'way/1',
      acres: 100,
      maxDepthM: 12,
      nhdId: null,
      meanDepthM: null,
      elevationM: null,
    });
    expect((res.rows[0] as { polygon?: unknown }).polygon).toBeUndefined();
  });

  test('backfillWaterBodyKeys mints one key per row and never re-mints', async () => {
    const t = convexTestWithGeo();
    const id = await seed(t);
    const first = await t.mutation(internal.waterBodies.backfillWaterBodyKeys, { batchSize: 10 });
    expect(first).toMatchObject({ minted: 1, alreadySet: 0, scanned: 1 });
    const key = (await t.run((ctx) => ctx.db.get(id)))?.waterBodyKey;
    expect(key).toMatch(/^wb_/);

    // Idempotent, and the key it minted is stable — the whole point of D93's identity.
    const second = await t.mutation(internal.waterBodies.backfillWaterBodyKeys, { batchSize: 10 });
    expect(second).toMatchObject({ minted: 0, alreadySet: 1 });
    expect((await t.run((ctx) => ctx.db.get(id)))?.waterBodyKey).toBe(key);
  });
});

describe('the metered passes skip what the floor would not admit (D100)', () => {
  /** Below the floor: unnamed and under an acre, so no metered request should be spent on it. */
  const TINY = { name: '', surfaceAreaSqM: 100 };

  test('listNeedingElevation counts a below-floor body rather than stamping it', async () => {
    const t = convexTestWithGeo();
    await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        ...TINY,
        source: 'osm' as const,
        externalId: 'way/tiny',
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      }),
    );
    const res = await t.query(internal.waterBodies.listNeedingElevation, {
      batchSize: 10,
      importFloorOnly: true,
    });
    expect(res.targets).toHaveLength(0);
    expect(res.belowFloor).toBe(1);
  });

  test('listNeedingWindRose does the same — 5.3 s and a WTK request each is the reason', async () => {
    const t = convexTestWithGeo();
    await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        ...TINY,
        source: 'osm' as const,
        externalId: 'way/tiny',
        dedupStatus: 'clean' as const,
        fetchProfileM: [100, 200, 300],
        createdAt: Date.now(),
      }),
    );
    const res = await t.query(internal.waterBodies.listNeedingWindRose, {
      batchSize: 10,
      importFloorOnly: true,
    });
    expect(res.targets).toHaveLength(0);
    expect(res.belowFloor).toBe(1);
  });
});

describe('the remaining edges of the corpus tooling', () => {
  test('corpusStats bands an unnamed wetland into every bucket the D96 tuning reads', async () => {
    // The distribution D96 says is the thing most likely to be re-tuned — so every band has to be
    // reachable, not just the one the fixture happened to land in.
    const t = convexTestWithGeo();
    const acres = (n: number) => n * 4046.8564224;
    await t.run(async (ctx) => {
      for (const [i, a] of [7, 15, 27, 40, 75, 300].entries()) {
        await ctx.db.insert('waterBodies', {
          ...SAMPLE_BODY,
          name: '',
          searchText: '',
          type: 'wetland' as const,
          source: 'osm' as const,
          externalId: `way/${i}`,
          surfaceAreaSqM: acres(a),
          dedupStatus: 'clean' as const,
          createdAt: Date.now(),
        });
      }
    });
    const res = await t.query(internal.waterBodies.corpusStats, { batchSize: 500 });
    expect(res.running.unnamedWetlandBands).toEqual({
      '5-10': 1,
      '10-25': 1,
      '25-30': 1,
      '30-50': 1,
      '50-100': 1,
      '100+': 1,
    });
  });

  test('corpusStats bands by the area the RULE ran on, not the one we draw', async () => {
    // The straddle band: admitted on `sourceAreaSqM`, stored fractionally under the bar. The prune
    // already prefers the source area for exactly this reason; the census did not, and so reported
    // four unnamed wetlands below a 50-acre floor that had never actually broken it.
    const t = convexTestWithGeo();
    const acres = (n: number) => n * 4046.8564224;
    await t.run(async (ctx) => {
      await ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        name: '',
        searchText: '',
        type: 'wetland' as const,
        source: 'osm' as const,
        externalId: 'way/straddle',
        // Stored at 49.9 acres, admitted at 50.1 — the real shape of all four bodies that provoked
        // this. It belongs in the band the rule put it in.
        surfaceAreaSqM: acres(49.9),
        sourceAreaSqM: acres(50.1),
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      });
    });
    const res = await t.query(internal.waterBodies.corpusStats, { batchSize: 500 });
    expect(res.running.unnamedWetlandBands).toEqual({ '50-100': 1 });
    expect(res.running.depthByAreaBand['50-100']?.total).toBe(1);
  });

  test('corpusStats splits depth coverage at the floor every global source shares', async () => {
    // "Depth is 24.2%" averages bands where a source exists against bands where none does. 24.71
    // acres is 10 ha — HydroLAKES' and GLOBathy's floor — so the two bands either side of it answer
    // different questions and must not be blended.
    const t = convexTestWithGeo();
    const acres = (n: number) => n * 4046.8564224;
    await t.run(async (ctx) => {
      const rows = [
        // above the 10 ha floor: one measured, one modeled, one with nothing
        { id: 'a', a: 60, max: 12, src: 'state_agency' as const },
        { id: 'b', a: 60, max: 9, src: 'globathy' as const },
        { id: 'c', a: 60, max: undefined, src: undefined },
        // below it, where no global source reaches at all
        { id: 'd', a: 8, max: undefined, src: undefined },
      ];
      for (const r of rows) {
        await ctx.db.insert('waterBodies', {
          ...SAMPLE_BODY,
          name: `Pond ${r.id}`,
          searchText: `pond ${r.id}`,
          source: 'osm' as const,
          externalId: `way/${r.id}`,
          surfaceAreaSqM: acres(r.a),
          ...(r.max !== undefined ? { maxDepthM: r.max, maxDepthSource: r.src } : {}),
          dedupStatus: 'clean' as const,
          createdAt: Date.now(),
        });
      }
    });
    const res = await t.query(internal.waterBodies.corpusStats, { batchSize: 500 });
    expect(res.running.depthByAreaBand['50-100']).toEqual({
      total: 3,
      withDepth: 2,
      withMeasuredDepth: 1,
      wetland: 0,
    });
    expect(res.running.depthByAreaBand['5-10']).toEqual({
      total: 1,
      withDepth: 0,
      withMeasuredDepth: 0,
      wetland: 0,
    });
  });

  test('corpusStats accumulates depth bands across pages rather than restarting', async () => {
    // The census is resumable by handing `running` back, and a nested record is the one shape that
    // silently drops history if it is spread shallowly. One body per page proves it does not.
    const t = convexTestWithGeo();
    const acres = (n: number) => n * 4046.8564224;
    await t.run(async (ctx) => {
      for (const i of [0, 1, 2]) {
        await ctx.db.insert('waterBodies', {
          ...SAMPLE_BODY,
          name: `Pond ${i}`,
          searchText: `pond ${i}`,
          source: 'osm' as const,
          externalId: `way/page-${i}`,
          surfaceAreaSqM: acres(60),
          maxDepthM: 4,
          maxDepthSource: 'lagos_us' as const,
          dedupStatus: 'clean' as const,
          createdAt: Date.now(),
        });
      }
    });
    let cursor: string | undefined;
    let running: unknown;
    for (let page = 0; page < 4; page++) {
      const res = await t.query(internal.waterBodies.corpusStats, {
        batchSize: 1,
        ...(cursor ? { cursor } : {}),
        ...(running ? { running } : {}),
      });
      running = res.running;
      cursor = res.cursor;
      if (res.isDone) break;
    }
    const bands = (running as { depthByAreaBand: Record<string, { total: number }> })
      .depthByAreaBand;
    expect(bands['50-100']).toEqual({
      total: 3,
      withDepth: 3,
      withMeasuredDepth: 3,
      wetland: 0,
    });
  });

  test('footprintMoved counts a MultiPolygon’s rings, and reads a non-polygon as zero', async () => {
    // The cheap fingerprint that decides whether a re-import re-clips every sub-area on a body.
    const square = (o: number) => [
      [
        [o, 0],
        [o + 1, 0],
        [o + 1, 1],
        [o, 1],
        [o, 0],
      ],
    ];
    const one = { type: 'MultiPolygon' as const, coordinates: [square(0)] };
    const two = { type: 'MultiPolygon' as const, coordinates: [square(0), square(2)] };
    const bbox = { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 };
    // Same bbox and area, different vertex count — the case a bbox check alone would miss.
    expect(
      footprintMoved(
        { bbox, surfaceAreaSqM: 1, polygon: one },
        { bbox, surfaceAreaSqM: 1, polygon: two },
      ),
    ).toBe(true);
    // A geometry that is neither shape counts as zero vertices rather than throwing.
    expect(
      footprintMoved(
        { bbox, surfaceAreaSqM: 1, polygon: { type: 'Point' as const, coordinates: [0, 0] } },
        { bbox, surfaceAreaSqM: 1, polygon: { type: 'Point' as const, coordinates: [1, 1] } },
      ),
    ).toBe(false);
  });
});

describe('a boost of zero is not a curation decision', () => {
  const CAMPAIGN = 'n7-2026-08-07';

  test('a no-op boost no longer shields a body from the campaign prune', async () => {
    // It used to read `curatedBoost !== undefined`, so the field merely being *present* protected a
    // body for ever. `pruneBelowAreaFloor` — written first — already tested `!== 0`, so the two
    // prunes disagreed about what "curated" means. Measured on dev: South Bay (3,737 ac) and Half
    // Moon Cove (330 ac), both tidal water the salt veto had refused, survived two campaigns on a
    // value that changes nothing about how they draw.
    const t = convexTestWithGeo();
    const id = await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        externalId: 'relation/13332188',
        name: 'South Bay',
        searchText: 'South Bay',
        curatedBoost: 0,
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      }),
    );
    const res = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(res).toMatchObject({ deleted: 1, kept: expect.objectContaining({ curated: 0 }) });
    expect((await t.run((ctx) => ctx.db.get(id)))?.dormant?.reason).toBe('not_in_campaign');
  });

  test('a real boost still protects, and so does a NEGATIVE one', async () => {
    // A negative boost is an admin demoting a body — a decision, not an absence. Hence `!== 0`
    // rather than `> 0`.
    const t = convexTestWithGeo();
    await t.run(async (ctx) => {
      for (const [i, boost] of [0.3, -0.5].entries()) {
        await ctx.db.insert('waterBodies', {
          ...SAMPLE_BODY,
          source: 'osm' as const,
          externalId: `way/${i}`,
          curatedBoost: boost,
          dedupStatus: 'clean' as const,
          createdAt: Date.now(),
        });
      }
    });
    const res = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: CAMPAIGN,
      apply: true,
    });
    expect(res).toMatchObject({ deleted: 0, kept: expect.objectContaining({ curated: 2 }) });
  });
});

describe('setIncludedByRequest — A07b’s primitive', () => {
  /** A minimal admin profile — the audit row needs a real `profiles` id to attribute the write to. */
  const actor = (t: ReturnType<typeof convexTestWithGeo>) =>
    t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: 'user_test',
        displayName: 'Admin',
        username: 'admin',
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
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role: 'admin' as const,
        status: 'active' as const,
        createdAt: Date.now(),
      }),
    );

  test('keeps a body the admission rules refuse, and audits the decision', async () => {
    const t = convexTestWithGeo();
    const actorUserId = await actor(t);
    const id = await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        externalId: 'way/1304098167',
        osmId: 'way/1304098167',
        name: '',
        searchText: '',
        type: 'wetland' as const,
        surfaceAreaSqM: 5 * 4046.8564224, // an unnamed wetland D96 refuses under fifty acres
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      }),
    );
    const res = await t.mutation(internal.waterBodies.setIncludedByRequest, {
      actorUserId,
      osmId: 'way/1304098167',
      included: true,
      reason: 'Carries an active open-water hazard',
    });
    expect(res).toMatchObject({ waterBodyId: id, includedByRequest: true });
    expect((await t.run((ctx) => ctx.db.get(id)))?.includedByRequest).toBe(true);

    // …and the prune now spares it by decision rather than by the attachment technicality.
    const prune = await t.mutation(internal.waterBodies.pruneNotInCampaign, {
      campaignId: 'n7-2026-08-07',
      apply: true,
    });
    expect(prune).toMatchObject({
      deleted: 0,
      kept: expect.objectContaining({ includedByRequest: 1 }),
    });

    const audit = await t.run((ctx) => ctx.db.query('moderationActions').first());
    expect(audit).toMatchObject({ action: 'set_included_by_request', targetId: id });
  });

  test('clears the flag when asked, so the decision is reversible', async () => {
    const t = convexTestWithGeo();
    const actorUserId = await actor(t);
    const id = await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        ...SAMPLE_BODY,
        source: 'osm' as const,
        externalId: 'way/1',
        osmId: 'way/1',
        includedByRequest: true,
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      }),
    );
    await t.mutation(internal.waterBodies.setIncludedByRequest, {
      actorUserId,
      osmId: 'way/1',
      included: false,
    });
    expect((await t.run((ctx) => ctx.db.get(id)))?.includedByRequest).toBeUndefined();
  });

  test('refuses to guess: no id, an unknown id, or an id on two rows', async () => {
    const t = convexTestWithGeo();
    const actorUserId = await actor(t);
    await expect(
      t.mutation(internal.waterBodies.setIncludedByRequest, { actorUserId, included: true }),
    ).rejects.toThrow(/osmId or nhdId/);
    await expect(
      t.mutation(internal.waterBodies.setIncludedByRequest, {
        actorUserId,
        osmId: 'way/nope',
        included: true,
      }),
    ).rejects.toThrow(/no body carries that id/);

    // The same refusal `resolveUpsert` makes — an id on two rows is a finding, not a coin toss.
    await t.run(async (ctx) => {
      for (const externalId of ['a', 'b']) {
        await ctx.db.insert('waterBodies', {
          ...SAMPLE_BODY,
          source: 'osm' as const,
          externalId,
          osmId: 'way/dup',
          dedupStatus: 'clean' as const,
          createdAt: Date.now(),
        });
      }
    });
    await expect(
      t.mutation(internal.waterBodies.setIncludedByRequest, {
        actorUserId,
        osmId: 'way/dup',
        included: true,
      }),
    ).rejects.toThrow(/resolves to 2 bodies/);
  });
});

describe('the review queue (A07a)', () => {
  /** A queued body, as the merge emits one. */
  const queued = (
    id: string,
    reviewReasons: ReviewReason[],
    over: Record<string, unknown> = {},
  ) => ({
    source: 'osm' as const,
    externalId: id,
    osmId: id,
    name: `Body ${id}`,
    type: 'lakePond' as const,
    polygon: SAMPLE_BODY.polygon,
    bbox: SAMPLE_BODY.bbox,
    centroid: SAMPLE_BODY.centroid,
    surfaceAreaSqM: 1_000_000,
    states: ['VT'],
    reviewReasons,
    ...over,
  });

  test('files a body under the worst thing wrong with it, and counts it there', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        queued('a', ['name-conflict', 'duplicate-candidate']),
        queued('b', ['class-conflict']),
        queued('c', []),
      ],
    });
    const asMod = await seedUser(t, 'clerk_queue_mod', 'moderator');

    // A body with nothing wrong never enters the index at all — which is what keeps it small.
    const counts = await asMod.query(api.waterBodies.reviewQueueCounts, {});
    expect(counts['duplicate-candidate']).toMatchObject({ count: 1, capped: false });
    // …and NOT under its lesser reason, or the same body is work twice.
    expect(counts['name-conflict']).toMatchObject({ count: 0 });
    expect(counts['class-conflict']).toMatchObject({ count: 1 });
    expect(counts['same-source-duplicate']).toMatchObject({ count: 0 });
  });

  // The harm behind a name conflict is fixed the moment every claim is stored and searchable, so it
  // is a curation list rather than a repair list — and 463 rows of optional work buried inside 2,010
  // rows of repair is how a queue stops being opened.
  test('separates advisory work from repair', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [queued('n', ['name-conflict'])],
    });
    const asMod = await seedUser(t, 'clerk_advisory_mod', 'moderator');
    const counts = await asMod.query(api.waterBodies.reviewQueueCounts, {});
    expect(counts['name-conflict']).toMatchObject({ count: 1, advisory: true });
    expect(counts['class-conflict']).toMatchObject({ advisory: false });
  });

  test('a re-import that resolves the conflict takes the body out of the queue', async () => {
    // `mergeFields` writes explicit `undefined`s so a re-import can CLEAR a value the new evidence no
    // longer supports — the stored scalar has to follow the array, or the queue keeps a row nobody
    // can act on.
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [queued('r', ['class-conflict'])],
    });
    const asMod = await seedUser(t, 'clerk_resolve_mod', 'moderator');
    const classConflicts = async () =>
      (await asMod.query(api.waterBodies.reviewQueueCounts, {}))['class-conflict']?.count;
    expect(await classConflicts()).toBe(1);

    await t.mutation(internal.waterBodies.importCanonical, { bodies: [queued('r', [])] });
    expect(await classConflicts()).toBe(0);
  });

  test('is moderator-only', async () => {
    const t = convexTestWithGeo();
    const asMember = await seedUser(t, 'clerk_queue_member', 'member');
    await expect(asMember.query(api.waterBodies.reviewQueueCounts, {})).rejects.toThrow();
  });
});

describe('importCanonical duplicate flagging (A07a)', () => {
  // The run-7 load flagged 220 rows `near_certain` and 0 of them carried a partner, so
  // `resolveCampaignDuplicates` — which finds its survivor by walking `duplicateCandidateIds` —
  // reported `no-surviving-partner` for every pair in the queue it was built to clear.
  test('a merge verdict records WHICH rows are duplicates, not just that they are', async () => {
    const t = convexTestWithGeo();
    // Two stored rows, one carrying the OSM id and one the NHD id — the shape run 6 left behind.
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        { ...CANONICAL_ITEM, externalId: 'way/1', osmId: 'way/1', nhdId: undefined },
        {
          ...CANONICAL_ITEM,
          source: 'nhd' as const,
          states: ['VT'],
          externalId: 'nhd-1',
          osmId: undefined,
          nhdId: 'nhd-1',
        },
      ],
    });
    const before = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    expect(before).toHaveLength(2);

    // The new master list emits ONE record carrying both ids.
    const result = await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, externalId: 'way/1', osmId: 'way/1', nhdId: 'nhd-1' }],
    });
    expect(result).toMatchObject({ queuedForMerge: 1 });

    const after = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    // Flag, never collapse (D93): nothing is deleted and no third row is created.
    expect(after).toHaveLength(2);
    for (const row of after) {
      expect(row.dedupStatus).toBe('near_certain');
      // …and each one points at the other, which is what makes the queue workable.
      expect(row.duplicateCandidateIds).toHaveLength(1);
      const partner = after.find((r) => r._id !== row._id);
      expect(row.duplicateCandidateIds?.[0]).toBe(partner?._id);
    }
  });

  test('is additive — a pointer D36 already wrote survives', async () => {
    const t = convexTestWithGeo();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        { ...CANONICAL_ITEM, externalId: 'way/1', osmId: 'way/1', nhdId: undefined },
        {
          ...CANONICAL_ITEM,
          source: 'nhd' as const,
          states: ['VT'],
          externalId: 'nhd-1',
          osmId: undefined,
          nhdId: 'nhd-1',
        },
      ],
    });
    const rows = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    const [first, second] = rows;
    if (!first || !second) throw new Error('expected two seeded bodies');
    const stranger = first._id;
    // A pointer from the other independent system, at the row that is about to be flagged.
    await t.run((ctx) => ctx.db.patch(second._id, { duplicateCandidateIds: [stranger] }));

    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, externalId: 'way/1', osmId: 'way/1', nhdId: 'nhd-1' }],
    });
    const after = await t.run((ctx) => ctx.db.get(second._id));
    // Two systems agreeing is the evidence that made the last one-time resolution safe; dropping
    // either verdict would throw half of it away.
    expect(after?.duplicateCandidateIds).toEqual([stranger]);
  });
});

describe('resolveIncomingMergeDuplicates (A07a)', () => {
  /** The corpus shape run 7 met: two stored rows the new master list emits as one record. */
  async function seedSplitPair(t: ReturnType<typeof convexTest>) {
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        { ...CANONICAL_ITEM, externalId: 'way/1', osmId: 'way/1', nhdId: undefined },
        {
          ...CANONICAL_ITEM,
          source: 'nhd' as const,
          states: ['VT'],
          externalId: 'nhd-1',
          osmId: undefined,
          nhdId: 'nhd-1',
        },
      ],
    });
    return { externalId: 'way/1', osmId: 'way/1', nhdId: 'nhd-1' };
  }

  test('keeps the row carrying the arrival key and deletes the other', async () => {
    const t = convexTestWithGeo();
    const record = await seedSplitPair(t);

    // Dry by default — the deletion is named before it happens.
    const dry = await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [record],
    });
    expect(dry).toMatchObject({ applied: false, deletedCount: 1 });
    expect(dry.deleted[0]).toMatchObject({ externalId: 'nhd-1', survivor: 'way/1' });
    expect(await t.run((ctx) => ctx.db.query('waterBodies').collect())).toHaveLength(2);

    const applied = await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [record],
      apply: true,
    });
    expect(applied).toMatchObject({ applied: true, deletedCount: 1 });
    const rows = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    expect(rows).toHaveLength(1);
    // `externalId` is the arrival key AND the contour tile stamp (D93) — keeping any other row
    // leaves the corpus stamped with a key no tile resolves.
    expect(rows[0]?.externalId).toBe('way/1');
    // And the survivor stops claiming a duplicate that no longer exists.
    expect(rows[0]?.dedupStatus).toBe('clean');
    expect(rows[0]?.duplicateCandidateIds ?? []).toEqual([]);
  });

  test('after resolving, the load that was declined finally lands', async () => {
    const t = convexTestWithGeo();
    const record = await seedSplitPair(t);
    await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [record],
      apply: true,
    });
    const result = await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...CANONICAL_ITEM, externalId: 'way/1', osmId: 'way/1', nhdId: 'nhd-1' }],
      campaignId: 'n7-test',
    });
    expect(result).toMatchObject({ updated: 1, queuedForMerge: 0 });
    const rows = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.nhdId).toBe('nhd-1');
    expect(rows[0]?.lastCampaignId).toBe('n7-test');
  });

  test('refuses rather than guesses when no row carries the arrival key', async () => {
    const t = convexTestWithGeo();
    await seedSplitPair(t);
    const out = await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [{ externalId: '3dhp-XYZ', osmId: 'way/1', nhdId: 'nhd-1' }],
      apply: true,
    });
    expect(out.deletedCount).toBe(0);
    expect(out.skipped[0]).toMatchObject({ reason: 'no-row-carries-the-arrival-key' });
    expect(await t.run((ctx) => ctx.db.query('waterBodies').collect())).toHaveLength(2);
  });

  test('never deletes a loser somebody has attached content to', async () => {
    const t = convexTestWithGeo();
    const record = await seedSplitPair(t);
    const rows = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    const loser = rows.find((r) => r.externalId === 'nhd-1');
    if (!loser) throw new Error('expected the nhd row');
    const author = await seedUser(t, 'clerk_attach_author', 'member');
    await t.run(async (ctx) => {
      const profile = (await ctx.db.query('profiles').first())?._id;
      if (!profile) throw new Error('expected a profile');
      await ctx.db.insert('putIns', {
        waterBodyId: loser._id,
        coord: CANONICAL_ITEM.centroid,
        source: 'official',
        status: 'visible',
        createdAt: Date.now(),
      });
    });
    void author;

    const out = await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [record],
      apply: true,
    });
    expect(out.deletedCount).toBe(0);
    expect(out.skipped[0]).toMatchObject({ reason: 'loser-is-attached' });
    expect(await t.run((ctx) => ctx.db.query('waterBodies').collect())).toHaveLength(2);
  });

  // 9 of run 7's 109 losers carried a depth and 5 an elevation. None was operator-set, so the depth
  // pass would re-stamp them — but that is an assumption doing real work: the join matches a source
  // lake to a body by containment and area ratio, and the survivor's outline is not the loser's.
  test('carries enrichment the survivor lacks before deleting the row that holds it', async () => {
    const t = convexTestWithGeo();
    const record = await seedSplitPair(t);
    const rows = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    const loser = rows.find((r) => r.externalId === 'nhd-1');
    const survivor = rows.find((r) => r.externalId === 'way/1');
    if (!loser || !survivor) throw new Error('expected both halves');
    await t.run((ctx) =>
      patchBody(ctx, loser._id, {
        maxDepthM: 4,
        maxDepthSource: 'lagos_us',
        elevationM: 120,
      }),
    );
    // The survivor already knows its own mean depth, from a different rung.
    await t.run((ctx) =>
      ctx.db.patch(survivor._id, { meanDepthM: 2, meanDepthSource: 'globathy' }),
    );

    const out = await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [record],
      apply: true,
    });
    expect(out.deleted[0]?.inherited).toEqual(['maxDepthM', 'maxDepthSource', 'elevationM']);

    const kept = await t.run((ctx) => ctx.db.get(survivor._id));
    expect(kept?.maxDepthM).toBe(4);
    expect(kept?.elevationM).toBe(120);
    // …and a value the survivor already held is NOT overwritten: it was chosen by its own rung of
    // the D68 ladder and outranks anything inherited from a row we are deleting.
    expect(kept?.meanDepthM).toBe(2);
    expect(kept?.meanDepthSource).toBe('globathy');
  });

  test('keeps a loser its own catalog’s coverage row points at, and only that row (D371)', async () => {
    const t = convexTestWithGeo();
    const record = await seedSplitPair(t);
    // The loser is the NHD half. A row filed under `osm` for its id is not its row.
    await t.run((ctx) =>
      ctx.db.insert('bathymetryCoverage', { source: 'osm', externalId: 'nhd-1' }),
    );
    const unheld = await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [record],
    });
    expect(unheld.deleted.map((d) => d.externalId)).toEqual(['nhd-1']);
    await t.run((ctx) =>
      ctx.db.insert('bathymetryCoverage', { source: 'nhd', externalId: 'nhd-1' }),
    );
    const held = await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [record],
      apply: true,
    });
    expect(held.deleted).toEqual([]);
    expect(held.skipped).toEqual([
      { externalId: 'way/1', reason: 'loser-has-contour-coverage', detail: 'nhd-1' },
    ]);
  });

  test('inherits nothing on a dry run', async () => {
    const t = convexTestWithGeo();
    const record = await seedSplitPair(t);
    const rows = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    const loser = rows.find((r) => r.externalId === 'nhd-1');
    const survivor = rows.find((r) => r.externalId === 'way/1');
    if (!loser || !survivor) throw new Error('expected both halves');
    await t.run((ctx) => ctx.db.patch(loser._id, { elevationM: 120 }));

    const dry = await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [record],
    });
    // Named in the plan, so a reviewer sees what would move — and not written.
    expect(dry.deleted[0]?.inherited).toEqual(['elevationM']);
    expect((await t.run((ctx) => ctx.db.get(survivor._id)))?.elevationM).toBeUndefined();
  });

  // Losing a modeled depth costs a recompute. Losing a curation decision costs a human judgment
  // with no trace of it ever having been made — and both survive every prune precisely because they
  // are decisions rather than data.
  test('carries a curation decision across, never revokes it by deleting the row', async () => {
    const t = convexTestWithGeo();
    const record = await seedSplitPair(t);
    const rows = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    const loser = rows.find((r) => r.externalId === 'nhd-1');
    if (!loser) throw new Error('expected the nhd row');
    await t.run((ctx) => ctx.db.patch(loser._id, { curatedBoost: 0.3, includedByRequest: true }));

    const out = await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [record],
      apply: true,
    });
    expect(out.deleted[0]?.inherited).toEqual(['curatedBoost', 'includedByRequest']);
    const kept = await t.run(async (ctx) => (await ctx.db.query('waterBodies').collect())[0]);
    expect(kept?.curatedBoost).toBe(0.3);
    expect(kept?.includedByRequest).toBe(true);
  });

  // A boost of zero is not a curation decision — the same rule both prunes settled on 2026-08-07.
  test('does not treat a no-op boost as a decision worth carrying', async () => {
    const t = convexTestWithGeo();
    const record = await seedSplitPair(t);
    const rows = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    const loser = rows.find((r) => r.externalId === 'nhd-1');
    if (!loser) throw new Error('expected the nhd row');
    await t.run((ctx) => ctx.db.patch(loser._id, { curatedBoost: 0 }));
    const out = await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [record],
      apply: true,
    });
    expect(out.deleted[0]?.inherited).toBeUndefined();
  });

  test('is a no-op once the pair is already one row', async () => {
    const t = convexTestWithGeo();
    const record = await seedSplitPair(t);
    await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [record],
      apply: true,
    });
    const again = await t.mutation(internal.waterBodies.resolveIncomingMergeDuplicates, {
      records: [record],
      apply: true,
    });
    expect(again).toMatchObject({ deletedCount: 0, alreadyResolved: 1 });
  });
});
