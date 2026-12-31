import {
  CROSSING_TOO_OLD_MESSAGE,
  distanceToHazard,
  FUTURE_HAZARD_MESSAGE,
  FUTURE_SIGHTING_MESSAGE,
  type HazardShape,
  hazardBbox,
  isValidHazardShape,
  LIMITS,
  MERGE_GROUP_MAX,
  polygonShape,
  STALE_HAZARD_MESSAGE,
  STALE_SIGHTING_MESSAGE,
  seasonOf,
  seasonStartMs,
} from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { describe, expect, test } from 'vitest';
import { boxOfPolygon, ellipse, writeWorld } from '../test/geoWorld';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  grantUpload,
  MAX_UPLOAD_GRANTS,
  spendUploadGrants,
  UPLOAD_GRANT_LIFE_MS,
  UPLOAD_GRANTS,
} from './lib/limits';
import { assertOwnedPhotos, HAZARD_PHOTO_ELSEWHERE } from './lib/photoAccess';
import { UPLOADS_NOT_ORDINARY } from './photos';
import schema from './schema';

/**
 * D189's minimum set (A10-2: `posts.create` holds every new Report to it, and `reports.create` is
 * that path) in the two values nothing downstream reads — no corroboration, no filter, no card —
 * so a fixture stays about what its test is about.
 */
const OBSERVED = { suitability: 'experienced_only' as const, surfaceTags: ['glass' as const] };

const modules = import.meta.glob('./**/*.*s');

/** `reports.create` resolves a place label through the adminAreas cell index. */
function harness() {
  const t = convexTest(schema, modules);
  return t;
}

/** A photo row backed by real stored blobs, so `storage.getUrl` resolves. */
async function seedPhoto(t: ReturnType<typeof convexTest>, uploaderId: Id<'profiles'>) {
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob(['full'])));
  const thumbStorageId = await t.run((ctx) => ctx.storage.store(new Blob(['thumb'])));
  return t.run((ctx) =>
    ctx.db.insert('photos', {
      moderationStatus: 'visible' as const,
      storageId,
      thumbStorageId,
      uploaderId,
      placeOnMap: false,
      createdAt: Date.now(),
    }),
  );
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

const ADULT_DOB = Date.UTC(1990, 0, 1);
const MINOR_DOB = Date.UTC(2015, 0, 1);

async function seedUser(
  t: ReturnType<typeof convexTest>,
  subject: string,
  overrides: { role?: 'member' | 'moderator' | 'admin'; dateOfBirth?: number } = {},
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: overrides.dateOfBirth ?? ADULT_DOB,
      reputationPoints: 0,
      role: overrides.role ?? ('member' as const),
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedBody(t: ReturnType<typeof convexTest>) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Shelburne Pond',
      searchText: 'Shelburne Pond',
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
}

const POINT = { type: 'Point' as const, coordinates: [0.5, 0.5] };

/** Two corners and a repeat: closed, uncrossed, and no size at all. */
const FLAT_AREA = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [0.5, 0.5],
      [0.501, 0.5],
      [0.501, 0.5],
      [0.5, 0.5],
    ],
  ],
};

function createArgs(waterBodyId: Id<'waterBodies'>, overrides = {}) {
  return {
    waterBodyId,
    type: 'open_water' as const,
    geometryKind: 'point_radius' as const,
    geometry: POINT,
    radiusMeters: 40,
    ...overrides,
  };
}

describe('hazards.create', () => {
  test('creates a hazard with derived bbox and initial lifecycle state', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);

    const hazardId = await user.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const hazard = await t.run((ctx) => ctx.db.get(hazardId));

    expect(hazard?.type).toBe('open_water');
    expect(hazard?.status).toBe('active');
    expect(hazard?.moderationStatus).toBe('visible');
    expect(hazard?.confirmCount).toBe(0);
    expect(hazard?.goneCount).toBe(0);
    expect(hazard?.originReportId).toBeUndefined();
    // The bbox is of the *footprint* (point grown by its radius), not the bare point.
    expect(hazard?.bbox.maxLat).toBeGreaterThan(0.5);
    expect(hazard?.bbox.minLat).toBeLessThan(0.5);
  });

  // Drawn while writing up a day on the ice: it was seen that day, whenever it is posted.
  test('one seen days ago is stored, and starts fading, from the day it was seen', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const before = Date.now();
    const seenAt = before - 5 * 24 * 60 * 60 * 1000;

    const hazardId = await user.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { seenAt }),
    );
    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    expect(hazard?.firstReportedAt).toBe(seenAt);
    expect(hazard?.lastConfirmedAt).toBe(seenAt);
    // When it was posted is still its own fact.
    expect(hazard?.createdAt).toBeGreaterThanOrEqual(before);
    // Read back faded, still there, and never as gone.
    const view = await user.as.query(api.hazards.get, { hazardId });
    expect(view?.freshness).not.toBe('fresh');
    expect(view?.status).toBe('active');
  });

  test('refuses a seen time a report could not have, in words, and writes nothing', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const HOUR = 60 * 60 * 1000;
    const send = (ago: number, over = {}) =>
      user.as.mutation(
        api.hazards.create,
        createArgs(waterBodyId, { seenAt: Date.now() - ago * HOUR, ...over }),
      );

    // On its own, in its own words; drawn in a report, in the report's.
    await expect(send(8 * 24)).rejects.toThrow(STALE_SIGHTING_MESSAGE);
    await expect(send(-2)).rejects.toThrow(FUTURE_SIGHTING_MESSAGE);
    await expect(send(8 * 24, { drawnInReport: 'k' })).rejects.toThrow(STALE_HAZARD_MESSAGE);
    await expect(send(-2, { drawnInReport: 'k' })).rejects.toThrow(FUTURE_HAZARD_MESSAGE);
    // A crossing that would be off the map as it went up.
    await expect(send(73, { type: 'ridge_crossing' })).rejects.toThrow(CROSSING_TOO_OLD_MESSAGE);
    expect(await t.run((ctx) => ctx.db.query('hazards').collect())).toEqual([]);
  });

  test('a clock a few minutes fast is let through as now, never stored as the future', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardId = await user.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { seenAt: Date.now() + 5 * 60 * 1000 }),
    );
    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    expect(hazard?.firstReportedAt).toBeLessThanOrEqual(Date.now());
    expect(hazard?.lastConfirmedAt).toBe(hazard?.firstReportedAt);
  });

  test('one that waited on a phone fades from when it was captured, however old, never refused', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const waterBodyId = await seedBody(t);
    const DAY = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const send = async (capturedAt: number, over = {}) => {
      const id = await user.as.mutation(
        api.hazards.create,
        createArgs(waterBodyId, { capturedAt, ...over }),
      );
      const row = await t.run((ctx) => ctx.db.get(id));
      if (row === null) throw new Error('hazard vanished');
      return row;
    };
    const old = await send(now - 10 * DAY);
    expect(old).toMatchObject({
      firstReportedAt: now - 10 * DAY,
      lastConfirmedAt: now - 10 * DAY,
      status: 'active',
    });
    expect((await user.as.query(api.hazards.get, { hazardId: old._id }))?.freshness).toBe('stale');
    // A phone whose clock is ahead, or gives no time at all: its warning goes up, seen now.
    for (const wrong of [now + 3 * DAY, Number.NaN, Number.NEGATIVE_INFINITY]) {
      const row = await send(wrong, { type: 'pressure_ridge' });
      expect(row.firstReportedAt).toBeGreaterThanOrEqual(now);
      expect(row.firstReportedAt).toBeLessThanOrEqual(Date.now());
      expect(row.lastConfirmedAt).toBe(row.firstReportedAt);
      await t.run((ctx) => ctx.db.delete(row._id));
    }
    // A crossing nobody has looked at in three days is off the map, waiting on a phone or not (D64).
    const crossing = await send(now - 4 * DAY, { type: 'ridge_crossing' });
    const listed = await user.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed.map((h) => h._id)).toEqual([old._id]);
    expect((await user.as.query(api.hazards.get, { hazardId: crossing._id }))?.expired).toBe(true);
  });

  test('says nothing to a reader of which report a pin was drawn in, and refuses a key no app mints', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const waterBodyId = await seedBody(t);
    const send = (drawnInReport: string) =>
      user.as.mutation(api.hazards.create, createArgs(waterBodyId, { drawnInReport }));
    await expect(send('k'.repeat(201))).rejects.toThrow('Idempotency key too long');
    const id = await send('report-key');
    expect((await t.run((ctx) => ctx.db.get(id)))?.drawnInReport).toBe('report-key');
    const [listed] = await user.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed).not.toHaveProperty('drawnInReport');
    expect(await user.as.query(api.hazards.get, { hazardId: id })).not.toHaveProperty(
      'drawnInReport',
    );
  });

  test('fills the type-aware radius default when the client omits one', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);

    const hazardId = await user.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { type: 'drilled_hole', radiusMeters: undefined }),
    );
    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    // A drilled hole is meters across, not tens of meters.
    expect(hazard?.radiusMeters).toBe(5);
  });

  test('rejects a degenerate geometry rather than storing an invisible hazard', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);

    await expect(
      user.as.mutation(
        api.hazards.create,
        createArgs(waterBodyId, {
          geometryKind: 'line',
          geometry: { type: 'LineString', coordinates: [[0.5, 0.5]] },
          radiusMeters: undefined,
        }),
      ),
    ).rejects.toThrow(/Invalid hazard geometry/);
  });

  test('requires authentication', async () => {
    const t = harness();
    const waterBodyId = await seedBody(t);
    await expect(t.mutation(api.hazards.create, createArgs(waterBodyId))).rejects.toThrow(
      /Not authenticated/,
    );
  });

  // Minors are read-only (D41) — a hazard is public safety content.
  test('rejects minors', async () => {
    const t = harness();
    const minor = await seedUser(t, 'minor', { dateOfBirth: MINOR_DOB });
    const waterBodyId = await seedBody(t);
    await expect(minor.as.mutation(api.hazards.create, createArgs(waterBodyId))).rejects.toThrow(
      /under 18/,
    );
  });

  test('rejects a photo the author does not own', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const stranger = await seedUser(t, 'stranger');
    const waterBodyId = await seedBody(t);
    const photoId = await seedPhoto(t, stranger.id);

    await expect(
      author.as.mutation(api.hazards.create, createArgs(waterBodyId, { photoIds: [photoId] })),
    ).rejects.toThrow(/not owned/);
  });
});

describe('an area with no size sent by an app from before the rule (D3)', () => {
  const A = { lat: 0.5, lng: 0.5 };
  const B = { lat: 0.5, lng: 0.501 };

  /** What such a build sends for corners the skater tapped (`apps/mobile`'s `createHazard`). */
  function oldPayload(corners: { lat: number; lng: number }[], over = {}) {
    const drawn = polygonShape(corners, 12);
    return {
      type: 'thin_ice' as const,
      geometryKind: drawn.geometryKind,
      geometry: drawn.geometry,
      bufferMeters: 12,
      description: 'Went through with my pole here',
      photoIds: [],
      ...over,
    };
  }
  async function setup() {
    // Convex's real per-transaction limits, enforced: what passes here fits a deployment.
    const t = convexTest({ schema, modules, transactionLimits: true });
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const pins = () => t.run((ctx) => ctx.db.query('hazards').collect());
    return { t, user, waterBodyId, pins };
  }
  const shapeOf = (h: Doc<'hazards'>): HazardShape => ({
    geometryKind: h.geometryKind,
    geometry: h.geometry as HazardShape['geometry'],
    ...(h.radiusMeters !== undefined ? { radiusMeters: h.radiusMeters } : {}),
    ...(h.bufferMeters !== undefined ? { bufferMeters: h.bufferMeters } : {}),
  });
  /** On the map, in the skater's own words and type, as the band along what they drew. */
  function expectBand(pin: Doc<'hazards'> | null | undefined) {
    if (!pin) throw new Error('the hazard was lost');
    expect(pin).toMatchObject({
      type: 'thin_ice',
      description: 'Went through with my pole here',
      status: 'active',
      moderationStatus: 'visible',
      geometryKind: 'line',
      bufferMeters: 12,
    });
    const shape = shapeOf(pin);
    expect(isValidHazardShape(shape)).toBe(true);
    // Everything measured from it is the stored band's own.
    expect(pin.bbox).toEqual(hazardBbox(shape));
    for (const at of [A, B, { lat: 0.5, lng: 0.5005 }]) expect(distanceToHazard(at, shape)).toBe(0);
  }

  test('alone: stored as the band it drew as, and on the map', async () => {
    const { t, user, waterBodyId, pins } = await setup();
    const hazardId = await user.as.mutation(api.hazards.create, {
      ...oldPayload([A, B, B]),
      waterBodyId,
      idempotencyKey: 'queued-1',
      capturedAt: Date.now() - 60_000,
    });
    expect(await pins()).toHaveLength(1);
    expectBand(await t.run((ctx) => ctx.db.get(hazardId)));
    const listed = await user.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed.map((h) => h._id)).toEqual([hazardId]);
  });

  test('bundled by a Post, or sent inside one: the Post goes too', async () => {
    const { t, user, waterBodyId, pins } = await setup();
    const skateEndTime = Date.now() - 60_000;
    const hazardId = await user.as.mutation(api.hazards.create, {
      ...oldPayload([A, B, B]),
      waterBodyId,
      idempotencyKey: 'queued-1',
    });
    const bundling = await user.as.mutation(api.posts.create, {
      reports: [{ ...OBSERVED, waterBodyId, skateEndTime, attachHazardIds: [hazardId] }],
    });
    const far = [
      { lat: 0.2, lng: 0.2 },
      { lat: 0.2, lng: 0.201 },
    ] as const;
    const inside = await user.as.mutation(api.posts.create, {
      reports: [
        {
          ...OBSERVED,
          waterBodyId,
          skateEndTime,
          hazards: [oldPayload([far[0], far[1], far[1]])],
        },
      ],
    });
    const reports = await t.run((ctx) =>
      Promise.all([...bundling.reportIds, ...inside.reportIds].map((id) => ctx.db.get(id))),
    );
    const stored = await pins();
    expect(stored).toHaveLength(2);
    expect(reports.map((r) => r?.hazardIdsCreated)).toEqual(stored.map((h) => [h._id]));
    expectBand(stored[0]);
    expect(stored[1]).toMatchObject({
      type: 'thin_ice',
      description: 'Went through with my pole here',
      status: 'active',
      geometryKind: 'line',
      bufferMeters: 12,
    });
  });

  test('three corners in a line are a band; every corner on one spot is that spot’s circle', async () => {
    const { user, waterBodyId, pins } = await setup();
    await user.as.mutation(api.hazards.create, {
      ...oldPayload([A, { lat: 0.501, lng: 0.501 }, { lat: 0.502, lng: 0.502 }]),
      waterBodyId,
    });
    await user.as.mutation(api.hazards.create, {
      ...oldPayload([
        { lat: 0.2, lng: 0.2 },
        { lat: 0.2, lng: 0.2 },
        { lat: 0.2, lng: 0.2 },
      ]),
      waterBodyId,
    });
    expect((await pins()).map((h) => [h.geometryKind, h.bufferMeters, h.radiusMeters])).toEqual([
      ['line', 12, undefined],
      ['point_radius', undefined, 12],
    ]);
  });

  test('takes its type’s margin when it was sent with none, and folds into the same thing somebody else marked', async () => {
    const { t, user, waterBodyId, pins } = await setup();
    const { bufferMeters: _none, ...bare } = oldPayload([A, B, B]);
    const first = await user.as.mutation(api.hazards.create, { ...bare, waterBodyId });
    const other = await seedUser(t, 'other');
    const again = await other.as.mutation(api.hazards.create, { ...bare, waterBodyId });
    const [pin] = await pins();
    expect(pin).toMatchObject({ geometryKind: 'line', bufferMeters: 10 });
    expect(again).toBe(first);
  });

  test('an area with a size stays an area, and one nothing can be made of is refused', async () => {
    const { user, waterBodyId, pins } = await setup();
    await user.as.mutation(api.hazards.create, {
      ...oldPayload([A, B, { lat: 0.501, lng: 0.501 }]),
      waterBodyId,
    });
    expect((await pins()).map((h) => h.geometryKind)).toEqual(['polygon']);
    // Two corners never closed into a ring, and a bowtie.
    for (const corners of [
      [A, B],
      [A, { lat: 0.501, lng: 0.501 }, B, { lat: 0.501, lng: 0.5 }],
    ]) {
      await expect(
        user.as.mutation(api.hazards.create, { ...oldPayload(corners), waterBodyId }),
      ).rejects.toThrow(/Invalid hazard geometry/);
    }
    expect(await pins()).toHaveLength(1);
  });
});

describe('an area with no size stored before the rule', () => {
  /** Stored as the old gate let it be: only the write checks a shape, so nothing here goes near it. */
  async function stored() {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { idempotencyKey: 'sent-before' }),
    );
    await t.run((ctx) =>
      ctx.db.patch(hazardId, {
        geometryKind: 'polygon',
        geometry: FLAT_AREA,
        radiusMeters: undefined,
        bufferMeters: 10,
      }),
    );
    const vote = async (name: string, verdict: 'still_there' | 'fully_healed') => {
      const { as } = await seedUser(t, name);
      await as.mutation(api.hazardConfirmations.confirm, {
        hazardId,
        verdict,
        via: 'app_open_nearby',
      });
    };
    return { t, author, waterBodyId, hazardId, vote };
  }

  test('still draws, opens, and takes votes until it’s cleared', async () => {
    const { t, author, waterBodyId, hazardId, vote } = await stored();
    const listed = await author.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed.map((h) => [h._id, h.geometry])).toEqual([[hazardId, FLAT_AREA]]);
    const view = await author.as.query(api.hazards.get, { hazardId });
    expect(view).toMatchObject({ _id: hazardId, geometry: FLAT_AREA });

    await vote('first', 'still_there');
    expect((await t.run((ctx) => ctx.db.get(hazardId)))?.confirmCount).toBe(1);
    await vote('second', 'fully_healed');
    await vote('third', 'fully_healed');
    expect((await t.run((ctx) => ctx.db.get(hazardId)))?.status).toBe('archived');
  });

  test('can be taken down by a moderator, and by its author', async () => {
    const { t, hazardId } = await stored();
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    await mod.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: hazardId,
      status: 'hidden',
      reason: 'not an area',
    });
    expect((await t.run((ctx) => ctx.db.get(hazardId)))?.moderationStatus).toBe('hidden');

    const other = await stored();
    await other.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: other.hazardId });
    const gone = await other.t.run((ctx) => ctx.db.get(other.hazardId));
    expect(gone?.authorDeletedAt).toBeDefined();
  });

  test('answers the phone that sent it and never heard back', async () => {
    const { author, waterBodyId, hazardId } = await stored();
    // Sent once, its answer lost: the same key again, shaped as that phone still has it.
    const flat = {
      geometryKind: 'polygon',
      geometry: FLAT_AREA,
      radiusMeters: undefined,
      bufferMeters: 10,
    };
    expect(
      await author.as.mutation(
        api.hazards.create,
        createArgs(waterBodyId, { ...flat, idempotencyKey: 'sent-before' }),
      ),
    ).toBe(hazardId);
  });
});

describe('hazards clip-to-body (Phase 09b)', () => {
  // A hazard well inside the lake needs no clip — the footprint is already all water, so nothing is
  // stored and reads fall back to the live footprint.
  test('stores no clipped footprint for a hazard well inside the body', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);

    const hazardId = await user.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    expect(hazard?.clippedFootprint).toBeUndefined();
  });

  test('a stretch of shore is kept as it was drawn, less the half on land', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t); // unit square, lng/lat 0..1
    const band = (west: number, east: number) => ({
      type: 'Polygon' as const,
      coordinates: [
        [
          [west, 0.5],
          [east, 0.5],
          [east, 0.501],
          [west, 0.501],
          [west, 0.5],
        ],
      ],
    });
    const hazardId = await user.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, {
        type: 'thin_ice',
        geometryKind: 'polygon',
        geometry: band(-0.0003, 0.0003),
        radiusMeters: undefined,
        bufferMeters: 0,
      }),
    );
    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    // Nothing, and never the type's usual margin in its place.
    expect(hazard?.bufferMeters).toBe(0);
    expect(hazard?.bbox.minLat).toBeCloseTo(0.5, 9);
    expect(hazard?.bbox.maxLat).toBeCloseTo(0.501, 9);
    expect(hazard?.bbox.minLng).toBeCloseTo(0, 9);
    expect(hazard?.bbox.maxLng).toBeCloseTo(0.0003, 9);
  });

  // A hazard dropped on the shoreline buffers into a circle that spills off the lake; the stored clip
  // confines it, and the stored bbox is pulled back to the shore rather than bulging past it.
  test('clips a shoreline hazard to the body and tightens its bbox', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t); // unit square, lng/lat 0..1

    const hazardId = await user.as.mutation(
      api.hazards.create,
      // Right on the western edge (lng 0): the 40 m circle's western half falls outside the body.
      createArgs(waterBodyId, { geometry: { type: 'Point', coordinates: [0, 0.5] } }),
    );
    const hazard = await t.run((ctx) => ctx.db.get(hazardId));

    expect(hazard?.clippedFootprint).toBeDefined();
    expect(['Polygon', 'MultiPolygon']).toContain(hazard?.clippedFootprint?.type);
    // The clip drives the bbox: its western edge is the shoreline (lng 0), not the circle's raw bulge
    // into the land west of it.
    expect(hazard?.bbox.minLng).toBeGreaterThanOrEqual(-1e-6);
  });
});

describe('a hazard is on its lake (D508)', () => {
  /** `m` meters west of the lake's western shore. */
  const west = (m: number, lat = 0.5) => [-m / 111_195, lat];

  test('one that only reaches the water from the bank has its middle brought to the shore', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardId = await user.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: { type: 'Point', coordinates: west(30) } }),
    );
    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    const middle = hazard?.geometry as unknown as { coordinates: [number, number] };
    expect(middle.coordinates[0]).toBeCloseTo(0, 6);
    // As big as it was said to be, and none of it shown on land.
    expect(hazard?.radiusMeters).toBe(40);
    expect(hazard?.bbox.minLng).toBeGreaterThanOrEqual(-1e-6);
  });

  test('one nowhere on the water is refused in words, whatever it was drawn as', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const file = (overrides: object) =>
      user.as.mutation(api.hazards.create, createArgs(waterBodyId, overrides));
    await expect(file({ geometry: { type: 'Point', coordinates: west(60) } })).rejects.toThrow(
      'off the lake',
    );
    await expect(
      file({
        geometryKind: 'line',
        geometry: { type: 'LineString', coordinates: [west(300), west(100)] },
        radiusMeters: undefined,
        bufferMeters: 10,
      }),
    ).rejects.toThrow('off the lake');
    expect(await t.run((ctx) => ctx.db.query('hazards').collect())).toEqual([]);
  });

  test('open water seen at a spot on land is a line on the card, and the report still posts', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const seen = (coordinates: number[]) => ({
      type: 'open' as const,
      where: {
        point: { coord: { lng: coordinates[0] ?? 0, lat: coordinates[1] ?? 0 }, radiusMeters: 50 },
      },
    });
    const { reportIds } = await user.as.mutation(api.posts.create, {
      reports: [
        {
          ...OBSERVED,
          waterBodyId,
          skateEndTime: Date.now() - 60_000,
          observedFrom: 'on_ice',
          sightings: [seen(west(500)), seen([0.3, 0.3])],
        },
      ],
    });
    const report = await t.run((ctx) => ctx.db.get(reportIds[0] as Id<'reports'>));
    expect(report?.sightings).toHaveLength(2);
    expect(report?.hazardIdsCreated).toHaveLength(1);
  });
});

describe('hazards.create idempotency (offline flush)', () => {
  // A hazard is flagged standing next to it, which is exactly where there's no signal — so the
  // offline flush is the common path, and a lost ack must not drop a second pin meters from the
  // first. Duplicate hazards are worse than duplicate reports: two overlapping footprints read as
  // two dangers, and the confirm loop then has to retire both.
  test('replays to the same hazard instead of creating a second pin', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const args = createArgs(waterBodyId, { idempotencyKey: 'key-1' });

    const first = await user.as.mutation(api.hazards.create, args);
    const second = await user.as.mutation(api.hazards.create, args);

    expect(second).toBe(first);
    const all = await t.run((ctx) => ctx.db.query('hazards').collect());
    expect(all).toHaveLength(1);
  });

  test('a different key is a different sighting', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);

    await user.as.mutation(api.hazards.create, createArgs(waterBodyId, { idempotencyKey: 'a' }));
    await user.as.mutation(api.hazards.create, createArgs(waterBodyId, { idempotencyKey: 'b' }));

    const all = await t.run((ctx) => ctx.db.query('hazards').collect());
    expect(all).toHaveLength(2);
  });

  // Scoped to the author so a (UUID-collision-improbable) shared key can never hand back someone
  // else's pin.
  test('rejects a key that belongs to another author', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const other = await seedUser(t, 'other');
    const waterBodyId = await seedBody(t);

    await author.as.mutation(api.hazards.create, createArgs(waterBodyId, { idempotencyKey: 'k' }));
    await expect(
      other.as.mutation(api.hazards.create, createArgs(waterBodyId, { idempotencyKey: 'k' })),
    ).rejects.toThrow(/Idempotency key conflict/);
  });

  test('online callers omit the key and always create', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);

    await user.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await user.as.mutation(api.hazards.create, createArgs(waterBodyId));

    const all = await t.run((ctx) => ctx.db.query('hazards').collect());
    expect(all).toHaveLength(2);
    expect(all.every((h) => h.idempotencyKey === undefined)).toBe(true);
  });
});

describe('hazards.listForBody', () => {
  test('derives freshness and provisional status at read time', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    await user.as.mutation(api.hazards.create, createArgs(waterBodyId));

    const [hazard] = await user.as.query(api.hazards.listForBody, { waterBodyId });
    expect(hazard?.freshness).toBe('fresh');
    expect(hazard?.provisional).toBe(true); // nobody else has confirmed it yet
  });

  // Dropping stale hazards would make "unconfirmed lately" indistinguishable from "gone" (D3).
  test('still returns stale hazards, annotated rather than filtered', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardId = await user.as.mutation(api.hazards.create, createArgs(waterBodyId));
    // open_water goes stale after 72h.
    await t.run((ctx) =>
      ctx.db.patch(hazardId, { lastConfirmedAt: Date.now() - 100 * 60 * 60 * 1000 }),
    );

    const [hazard] = await user.as.query(api.hazards.listForBody, { waterBodyId });
    expect(hazard?.freshness).toBe('stale');
  });

  test('hides moderator-hidden hazards', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardId = await user.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await t.run((ctx) => ctx.db.patch(hazardId, { moderationStatus: 'hidden' }));

    expect(await user.as.query(api.hazards.listForBody, { waterBodyId })).toHaveLength(0);
  });

  test('excludes archived hazards by default and includes them on request', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardId = await user.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await t.run((ctx) => ctx.db.patch(hazardId, { status: 'archived' }));

    expect(await user.as.query(api.hazards.listForBody, { waterBodyId })).toHaveLength(0);
    expect(
      await user.as.query(api.hazards.listForBody, { waterBodyId, includeArchived: true }),
    ).toHaveLength(1);
  });

  // The hardest call in A05a, and the one most likely to be "fixed" back: a hazard's season is the
  // clock **nobody can move**, so a single confirmation can't carry last winter's ridge into this one.
  describe('seasonal scoping (A05a/D63)', () => {
    /** Backdate a hazard's first sighting past the July boundary, leaving its confirmation fresh. */
    const lastSeasonStart = () => seasonStartMs(seasonOf(Date.now())) - 1;

    test('a hazard first reported last season is hidden, however recently it was confirmed', async () => {
      const t = harness();
      const user = await seedUser(t, 'author');
      const waterBodyId = await seedBody(t);
      const hazardId = await user.as.mutation(api.hazards.create, createArgs(waterBodyId));
      // Six other skaters confirmed it yesterday — the most current thing on that shore, and still
      // last season's ridge. `lastConfirmedAt` is what the redaction sweep and the decay curve read;
      // the season reads `firstReportedAt` precisely so the community can't move it.
      await t.run((ctx) =>
        ctx.db.patch(hazardId, { firstReportedAt: lastSeasonStart(), lastConfirmedAt: Date.now() }),
      );

      expect(await user.as.query(api.hazards.listForBody, { waterBodyId })).toHaveLength(0);
    });

    test('and is right there under last season, still fresh', async () => {
      const t = harness();
      const user = await seedUser(t, 'author');
      const waterBodyId = await seedBody(t);
      const hazardId = await user.as.mutation(api.hazards.create, createArgs(waterBodyId));
      await t.run((ctx) =>
        ctx.db.patch(hazardId, { firstReportedAt: lastSeasonStart(), lastConfirmedAt: Date.now() }),
      );

      const past = await user.as.query(api.hazards.listForBody, {
        waterBodyId,
        season: seasonOf(Date.now()) - 1,
      });
      expect(past).toHaveLength(1);
      // Hidden, not deleted, and not degraded on the way out: the pin browses exactly as it was.
      expect(past[0]?.freshness).toBe('fresh');
    });

    test('this season’s hazards are untouched by the bound', async () => {
      const t = harness();
      const user = await seedUser(t, 'author');
      const waterBodyId = await seedBody(t);
      await user.as.mutation(api.hazards.create, createArgs(waterBodyId));

      expect(await user.as.query(api.hazards.listForBody, { waterBodyId })).toHaveLength(1);
    });
  });
});

// Hazards are moderated through the shared `moderation.setModerationStatus` (targetType: 'hazard'), so
// the Phase 07 takedown queue has one entry point rather than a hazard-only mutation to also wire up.
describe('hazard moderation (moderation.setModerationStatus)', () => {
  // The full flag → hide path a phone now reaches (mobile gained a flag control): a member flags a bad
  // pin through `contentFlags`, a moderator resolves it and hides the hazard, and it leaves the map.
  test('a flagged pin can be reviewed and hidden end to end', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const reporter = await seedUser(t, 'reporter');
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(api.hazards.create, createArgs(waterBodyId));

    const flagId = await reporter.as.mutation(api.contentFlags.flag, {
      targetType: 'hazard',
      targetId: hazardId,
      reason: 'unsafe_false_report',
    });
    await mod.as.mutation(api.moderation.resolveFlag, {
      flagId,
      resolution: 'actioned',
      reason: 'confirmed fake',
    });
    await mod.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: hazardId,
      status: 'hidden',
      reason: 'confirmed fake',
    });

    expect(await reporter.as.query(api.hazards.listForBody, { waterBodyId })).toHaveLength(0);
  });

  test('hides a bad pin without touching its lifecycle status', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(api.hazards.create, createArgs(waterBodyId));

    await mod.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: hazardId,
      status: 'hidden',
      reason: 'fake pin',
    });

    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    expect(hazard?.moderationStatus).toBe('hidden');
    // The two axes are separate on purpose: a moderator hiding a pin must never read as the community
    // clearing a hazard (D3).
    expect(hazard?.status).toBe('active');
  });

  test('writes an audit row', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(api.hazards.create, createArgs(waterBodyId));

    await mod.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: hazardId,
      status: 'hidden',
      reason: 'spam',
    });

    const actions = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(actions).toHaveLength(1);
    expect(actions[0]?.targetType).toBe('hazard');
    expect(actions[0]?.action).toBe('hide');
    expect(actions[0]?.reason).toBe('spam');
  });

  test('removing a hazard filters it out of every read path', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(api.hazards.create, createArgs(waterBodyId));

    await mod.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: hazardId,
      status: 'removed',
      reason: 'abuse',
    });

    expect(await author.as.query(api.hazards.get, { hazardId })).toBeNull();
    const listed = await author.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed).toHaveLength(0);
  });

  test('requires the moderator role and a non-blank reason', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(api.hazards.create, createArgs(waterBodyId));

    await expect(
      author.as.mutation(api.moderation.setModerationStatus, {
        targetType: 'hazard',
        targetId: hazardId,
        status: 'hidden',
        reason: 'x',
      }),
    ).rejects.toThrow(/moderator/);
    await expect(
      mod.as.mutation(api.moderation.setModerationStatus, {
        targetType: 'hazard',
        targetId: hazardId,
        status: 'hidden',
        reason: '  ',
      }),
    ).rejects.toThrow(/reason is required/);
  });
});

describe('hazards.get reporter line (Phase 09b)', () => {
  test("resolves the reporter's display name for the drawer's author line", async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const viewer = await seedUser(t, 'viewer');
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(api.hazards.create, createArgs(waterBodyId));

    const view = await viewer.as.query(api.hazards.get, { hazardId });
    expect(view?.reporterName).toBe('author');
  });

  test('withholds the reporter name when viewer and author have blocked each other, but keeps the hazard visible (D3/D32)', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const viewer = await seedUser(t, 'viewer');
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await t.run((ctx) =>
      ctx.db.insert('blocks', {
        blockerId: viewer.id,
        blockedId: author.id,
        createdAt: Date.now(),
      }),
    );

    const view = await viewer.as.query(api.hazards.get, { hazardId });
    // The name is suppressed the way a blocked comment's author is — but the safety observation itself
    // is untouched: a block never pulls a hazard off the map.
    expect(view).not.toBeNull();
    expect(view?.reporterName).toBeUndefined();
  });

  test('does not attach a reporter name on the map list path', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    await author.as.mutation(api.hazards.create, createArgs(waterBodyId));

    const rows = await author.as.query(api.hazards.listForBody, { waterBodyId });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.reporterName).toBeUndefined();
  });
});

describe('hazards.listBundleCandidates (D55)', () => {
  test("offers the author's own unattached hazards inside the skate window", async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(api.hazards.create, createArgs(waterBodyId));

    const candidates = await author.as.query(api.hazards.listBundleCandidates, {
      waterBodyId,
      skateEndTime: Date.now() + 1000,
    });
    expect(candidates.map((c) => c._id)).toEqual([hazardId]);
  });

  test("never offers another skater's hazard", async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const other = await seedUser(t, 'other');
    const waterBodyId = await seedBody(t);
    await other.as.mutation(api.hazards.create, createArgs(waterBodyId));

    const candidates = await author.as.query(api.hazards.listBundleCandidates, {
      waterBodyId,
      skateEndTime: Date.now() + 1000,
    });
    expect(candidates).toHaveLength(0);
  });

  test('never offers a hazard already attached to a report', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const reportId = await author.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId,
      skateEndTime: Date.now(),
      attachHazardIds: [hazardId],
    });
    expect(reportId).toBeDefined();

    const candidates = await author.as.query(api.hazards.listBundleCandidates, {
      waterBodyId,
      skateEndTime: Date.now() + 1000,
    });
    expect(candidates).toHaveLength(0);
  });

  test('bundles an offline hazard captured during the skate but flushed after it ended', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const now = Date.now();
    const skateEndTime = now - 45 * 60 * 1000; // skate ended 45 min ago
    const capturedAt = now - 90 * 60 * 1000; // hazard captured mid-skate, 90 min ago
    // Flush happens *now* (signal came back after leaving the ice) — but capturedAt lands it in-window.
    const hazardId = await author.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { idempotencyKey: 'k', capturedAt }),
    );

    const candidates = await author.as.query(api.hazards.listBundleCandidates, {
      waterBodyId,
      skateEndTime,
    });
    expect(candidates.map((c) => c._id)).toEqual([hazardId]);
  });

  test('excludes hazards outside the skate window', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(api.hazards.create, createArgs(waterBodyId));
    // Flagged a week before this skate.
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    await t.run((ctx) => ctx.db.patch(hazardId, { firstReportedAt: weekAgo }));

    const candidates = await author.as.query(api.hazards.listBundleCandidates, {
      waterBodyId,
      skateEndTime: Date.now(),
    });
    expect(candidates).toHaveLength(0);
  });

  // A merge tombstone is represented by its survivor, so offering it here would pre-check a pin that
  // isn't on the map.
  test('never offers a pin that has been folded into another', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const other = await seedUser(t, 'other');
    await other.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const drawAt = (meters: number) =>
      author.as.mutation(
        api.hazards.create,
        createArgs(waterBodyId, {
          geometry: { type: 'Point' as const, coordinates: [0.5 + meters / 111_320, 0.5] },
        }),
      );
    await drawAt(5);
    const standing = await drawAt(5_000);

    const candidates = await author.as.query(api.hazards.listBundleCandidates, {
      waterBodyId,
      skateEndTime: Date.now(),
    });
    expect(candidates.map((c) => c._id)).toEqual([standing]);
  });

  // The query is a suggestion; the write is the record. A client holding a list from before the merge
  // would still send the stale id, so the guard has to be on the attach as well.
  test('refuses to bind a tombstone to a report even when asked directly', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const other = await seedUser(t, 'other');
    await other.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await author.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, {
        geometry: { type: 'Point' as const, coordinates: [0.5 + 5 / 111_320, 0.5] },
      }),
    );
    const loser = await t.run(async (ctx) =>
      (await ctx.db.query('hazards').collect()).find((h) => h.mergedIntoHazardId !== undefined),
    );
    // Merged away: when it left the lake as its own pin is recorded (B01-3b).
    expect(loser?.leftLakeAt).toEqual(expect.any(Number));

    const reportId = await author.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId,
      skateEndTime: Date.now(),
      attachHazardIds: [loser?._id as Id<'hazards'>],
    });
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.hazardIdsCreated).toEqual([]);
    // And the tombstone is left exactly as it was — refusing to bundle it is not the same as editing
    // it. (`t.run` serializes an absent field as `null` on the way out, hence the loose check.)
    expect(
      await t.run(async (ctx) => (await ctx.db.get(loser?._id as Id<'hazards'>))?.originReportId),
    ).toBeFalsy();
  });
});

describe('reports.create with hazards', () => {
  test('creates in-report hazards stamped with originReportId', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);

    const reportId = await author.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId,
      skateEndTime: Date.now(),
      hazards: [
        {
          type: 'pressure_ridge' as const,
          geometryKind: 'point_radius' as const,
          geometry: POINT,
          radiusMeters: 25,
        },
      ],
    });

    const report = await t.run((ctx) => ctx.db.get(reportId));
    const createdId = report?.hazardIdsCreated[0];
    expect(report?.hazardIdsCreated).toHaveLength(1);
    expect(createdId).toBeDefined();

    if (!createdId) throw new Error('expected an in-report hazard');
    const hazard = await t.run((ctx) => ctx.db.get(createdId));
    expect(hazard?.originReportId).toBe(reportId);
    expect(hazard?.type).toBe('pressure_ridge');
  });

  // The report form is another way to draw a hazard, not another kind of hazard — so a pin filed this
  // way collapses into an existing duplicate exactly as a standalone one does. Leaving auto-merge off
  // this path would have made the report form the way to file a duplicate that never collapses.
  test('folds an in-report hazard into an existing duplicate, like any other', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const standing = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));

    const reportId = await sam.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId,
      skateEndTime: Date.now(),
      hazards: [
        {
          type: 'open_water' as const,
          geometryKind: 'point_radius' as const,
          geometry: { type: 'Point' as const, coordinates: [0.5 + 5 / 111_320, 0.5] },
          radiusMeters: 40,
        },
      ],
    });

    // The report records the **survivor**, never the tombstone it just wrote — otherwise the report
    // would link a pin the map does not draw.
    const report = await t.run((ctx) => ctx.db.get(reportId));
    expect(report?.hazardIdsCreated).toEqual([standing]);
    const listed = await sam.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed.map((h) => h._id)).toEqual([standing]);
  });

  test('a report that draws two on one spot has both, each its author’s to take back', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const at = (m: number) => ({ type: 'Point' as const, coordinates: [0.5 + m / 111_320, 0.5] });
    const hazard = (m: number) => ({
      type: 'open_water' as const,
      geometryKind: 'point_radius' as const,
      geometry: at(m),
      radiusMeters: 40,
    });

    const reportId = await author.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId,
      skateEndTime: Date.now(),
      hazards: [hazard(0), hazard(5)],
    });

    // They drew the second with the first in front of them (D527). Folded together, neither could be
    // told from the other, nor taken back.
    const ids = (await t.run((ctx) => ctx.db.get(reportId)))?.hazardIdsCreated ?? [];
    expect(ids).toHaveLength(2);
    const onMap = async () =>
      (await author.as.query(api.hazards.listForBody, { waterBodyId })).map((h) => h._id);
    expect((await onMap()).sort()).toEqual([...ids].sort());
    await author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: ids[0] as Id<'hazards'> });
    expect(await onMap()).toEqual([ids[1]]);
  });

  test("bundles the author's standalone hazards into the report (D55)", async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(api.hazards.create, createArgs(waterBodyId));

    const reportId = await author.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId,
      skateEndTime: Date.now(),
      attachHazardIds: [hazardId],
    });

    const report = await t.run((ctx) => ctx.db.get(reportId));
    expect(report?.hazardIdsCreated).toEqual([hazardId]);
    const hazard = await t.run((ctx) => ctx.db.get(hazardId));
    expect(hazard?.originReportId).toBe(reportId);
  });

  // Bundling someone else's observation would misattribute it — mis-sourced safety content is a D3
  // problem, so the server re-checks ownership rather than trusting the id list.
  test("silently skips another skater's hazard rather than stealing it", async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const other = await seedUser(t, 'other');
    const waterBodyId = await seedBody(t);
    const foreignId = await other.as.mutation(api.hazards.create, createArgs(waterBodyId));

    const reportId = await author.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId,
      skateEndTime: Date.now(),
      attachHazardIds: [foreignId],
    });

    const report = await t.run((ctx) => ctx.db.get(reportId));
    expect(report?.hazardIdsCreated).toEqual([]);
    const hazard = await t.run((ctx) => ctx.db.get(foreignId));
    expect(hazard?.originReportId).toBeUndefined();
  });

  test('does not re-attach a hazard already bound to another report', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardId = await author.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const firstReport = await author.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId,
      skateEndTime: Date.now(),
      attachHazardIds: [hazardId],
    });
    const secondReport = await author.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId,
      skateEndTime: Date.now(),
      attachHazardIds: [hazardId],
    });

    expect(await t.run((ctx) => ctx.db.get(secondReport))).toMatchObject({ hazardIdsCreated: [] });
    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({
      originReportId: firstReport,
    });
  });
});

describe('photos.getHazardUrls', () => {
  test("serves a standalone hazard's photos without needing a report", async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const photoId = await seedPhoto(t, author.id);
    const hazardId = await author.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { photoIds: [photoId] }),
    );

    const photos = await author.as.query(api.photos.getHazardUrls, { hazardId });
    expect(photos).toHaveLength(1);
    expect(photos[0]?.photoId).toBe(photoId);
  });

  test('serves nothing for a moderator-hidden hazard', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const photoId = await seedPhoto(t, author.id);
    const hazardId = await author.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { photoIds: [photoId] }),
    );
    await t.run((ctx) => ctx.db.patch(hazardId, { moderationStatus: 'hidden' }));

    expect(await author.as.query(api.photos.getHazardUrls, { hazardId })).toEqual([]);
  });
});

/**
 * The pre-first-ice pass (A05a). This list is the safety cover for hiding last winter's hazards, so
 * what it *omits* matters as much as what it ranks.
 */
describe('hazards.listPromotionCandidates', () => {
  const lastSeasonStart = () => seasonStartMs(seasonOf(Date.now()) - 1) + 1;

  test('offers last season’s recurring types, ranked, and never this season’s', async () => {
    const t = harness();
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const spring = await author.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { type: 'spring_current' }),
    );
    const ridge = await author.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { type: 'pressure_ridge' }),
    );
    const thisSeason = await author.as.mutation(
      api.hazards.create,
      // Deliberately elsewhere on the lake. Dropped on the same point it would auto-merge into the
      // spring above (D80) — same family, identical footprint — and this test is about the season
      // filter, not about duplicates.
      createArgs(waterBodyId, {
        type: 'spring_current',
        geometry: { type: 'Point' as const, coordinates: [0.7, 0.7] },
      }),
    );
    await t.run(async (ctx) => {
      await ctx.db.patch(spring, { firstReportedAt: lastSeasonStart() });
      await ctx.db.patch(ridge, { firstReportedAt: lastSeasonStart() });
    });

    const candidates = await mod.as.query(api.hazards.listPromotionCandidates, { waterBodyId });
    // Permanent behavior ahead of structural; this season's hazard isn't a question for this pass.
    expect(candidates.map((c) => c.hazardId)).toEqual([spring, ridge]);
    expect(candidates.map((c) => c.hazardId)).not.toContain(thisSeason);
    expect(candidates[0]?.promotesTo).toBe('spring_current');
  });

  test('leaves out the volatile types — an event has nothing to be promoted to', async () => {
    const t = harness();
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const lead = await author.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { type: 'open_water' }),
    );
    await t.run((ctx) => ctx.db.patch(lead, { firstReportedAt: lastSeasonStart() }));

    expect(await mod.as.query(api.hazards.listPromotionCandidates, { waterBodyId })).toEqual([]);
  });

  test('keeps a hazard the community voted healed — that is a fact about last winter', async () => {
    const t = harness();
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const ridge = await author.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { type: 'pressure_ridge' }),
    );
    await t.run((ctx) =>
      ctx.db.patch(ridge, { firstReportedAt: lastSeasonStart(), status: 'archived' }),
    );

    const candidates = await mod.as.query(api.hazards.listPromotionCandidates, { waterBodyId });
    expect(candidates.map((c) => c.hazardId)).toEqual([ridge]);
    expect(candidates[0]?.archived).toBe(true);
  });

  test('is a moderator surface — it lists content ordinary users can no longer see', async () => {
    const t = harness();
    const user = await seedUser(t, 'member');
    const waterBodyId = await seedBody(t);
    await expect(
      user.as.query(api.hazards.listPromotionCandidates, { waterBodyId }),
    ).rejects.toThrow(/moderator/i);
  });

  /**
   * `by_water_body` has no status or time key, so this read was a `.collect()` over every hazard a
   * lake had ever held — on a table seasons make permanent. Bounded now, newest-created first, which
   * is where last season's rows are relative to older ones.
   */
  test('reads the newest hazards rather than the whole lifetime of a lake', async () => {
    const t = harness();
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const recent = await author.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { type: 'spring_current' }),
    );
    await t.run((ctx) => ctx.db.patch(recent, { firstReportedAt: lastSeasonStart() }));

    const candidates = await mod.as.query(api.hazards.listPromotionCandidates, { waterBodyId });
    expect(candidates.map((c) => c.hazardId)).toEqual([recent]);
  });
});

/**
 * `season` arrives as a bare optional number, so it can be `NaN` or `1e15`. Neither throws — both
 * become index bounds matching nothing — and the resulting empty lake reads as "quiet winter" rather
 * than as a malformed request.
 */
describe('a nonsense season argument falls back rather than emptying the lake', () => {
  test('hazards.listForBody ignores a NaN season', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    await author.as.mutation(api.hazards.create, createArgs(waterBodyId));

    const asked = await author.as.query(api.hazards.listForBody, {
      waterBodyId,
      season: Number.NaN,
    });
    const bare = await author.as.query(api.hazards.listForBody, { waterBodyId });
    expect(asked).toHaveLength(1);
    expect(asked.map((h) => h._id)).toEqual(bare.map((h) => h._id));
  });

  test('a season nobody could be browsing is treated as no argument at all', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    await author.as.mutation(api.hazards.create, createArgs(waterBodyId));

    expect(
      await author.as.query(api.hazards.listForBody, { waterBodyId, season: 1e15 }),
    ).toHaveLength(1);
    // A real past season still hides it — the fallback must not mean "ignore the argument".
    expect(
      await author.as.query(api.hazards.listForBody, { waterBodyId, season: 2000 }),
    ).toHaveLength(0);
  });
});

/** A named bay of `parent`, square, around `at`. */
async function bay(
  t: ReturnType<typeof convexTest>,
  parent: Id<'waterBodies'>,
  { name, lat, lng, half = 0.002 }: { name: string; lat: number; lng: number; half?: number },
) {
  const mod = (await seedUser(t, `mod-${name}`, { role: 'moderator' })).id;
  return t.run((ctx) =>
    ctx.db.insert('waterBodySubAreas', {
      waterBodyId: parent,
      name,
      searchText: name,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [lng - half, lat - half],
            [lng + half, lat - half],
            [lng + half, lat + half],
            [lng - half, lat + half],
            [lng - half, lat - half],
          ],
        ],
      },
      bbox: { minLat: lat - half, minLng: lng - half, maxLat: lat + half, maxLng: lng + half },
      centroid: { lat, lng },
      surfaceAreaSqM: 1e5,
      displayScore: 1,
      minVisibleZoom: 10,
      createdByUserId: mod,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
}

/**
 * Cluster pooling (A05c / D80) — the gates read what the *cluster* knows, not what one row does.
 *
 * The seeded body is a 1°-square polygon around `[0.5, 0.5]`, so "40 m away" is a coordinate nudge of
 * about 0.00036°. Two 40 m-radius pins that close overlap comfortably inside `DUPLICATE_MATCH_METERS`.
 */
describe('hazards.listForBody — cluster consensus', () => {
  /** ~`meters` east of the body's center, at this latitude. */
  const eastOf = (meters: number) => ({
    type: 'Point' as const,
    coordinates: [0.5 + meters / 111_320, 0.5],
  });

  test('a lone hazard is untouched — no cluster fields, and the row is the answer', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    await author.as.mutation(api.hazards.create, createArgs(waterBodyId));

    const [only] = await author.as.query(api.hazards.listForBody, { waterBodyId });
    expect(only?.provisional).toBe(true);
    expect(only?.clusterMemberIds).toBeUndefined();
    expect(only?.clusterConfirmCount).toBeUndefined();
    expect(only?.clusterReporterCount).toBeUndefined();
  });

  test('two people marking the same spot corroborate each other, with no confirm taps', async () => {
    // The headline failure: today each pin sits at zero confirmations, so every phone on the lake gets
    // the soft "can you see it?" and nobody is ever warned about a ridge two people have drawn.
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(30) }));

    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed).toHaveLength(2);
    for (const h of listed) {
      expect(h.clusterMemberIds).toHaveLength(2);
      expect(h.clusterReporterCount).toBe(2);
      expect(h.clusterConfirmCount).toBe(1);
      // Above the threshold of 1, so the on-ice evaluator fires a real warning rather than a prompt.
      expect(h.provisional).toBe(false);
    }
  });

  test('one person’s two hazards stay two, and neither vouches for the other', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const waterBodyId = await seedBody(t);
    await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await alex.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(30) }));

    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed).toHaveLength(2);
    for (const h of listed) {
      expect(h.clusterMemberIds).toBeUndefined();
      expect(h.clusterConfirmCount).toBeUndefined();
      expect(h.provisional).toBe(true); // D54's confirm-gate survives clustering intact
    }
  });

  test('two kinds on one spot keep a mark and a name each', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { type: 'thin_ice', geometry: eastOf(5) }),
    );

    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed.map((h) => h.type).sort()).toEqual(['open_water', 'thin_ice']);
    for (const h of listed) {
      expect(h.clusterMemberIds).toBeUndefined();
      expect(h.provisional).toBe(true);
    }
  });

  test('confirmations cast on one duplicate count for the other', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const kim = await seedUser(t, 'kim');
    const lee = await seedUser(t, 'lee');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const second = await lee.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(30) }),
    );
    await sam.as.mutation(api.hazardConfirmations.confirm, {
      hazardId: first,
      verdict: 'still_there',
      via: 'app_open_nearby',
    });
    await kim.as.mutation(api.hazardConfirmations.confirm, {
      hazardId: second,
      verdict: 'still_there',
      via: 'app_open_nearby',
    });

    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    // Three people besides each pin's own author, though each stored row still shows one — the stored
    // counts are untouched, because pooling is a read-time judgment and never rewrites what was said.
    for (const h of listed) expect(h.clusterConfirmCount).toBe(3);
    const stored = await t.run(async (ctx) => (await ctx.db.get(first))?.confirmCount);
    expect(stored).toBe(1);
  });

  test('a fresh duplicate refreshes the whole cluster clock', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const old = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const twelveDaysAgo = Date.now() - 12 * 24 * 60 * 60 * 1000;
    await t.run((ctx) => ctx.db.patch(old, { lastConfirmedAt: twelveDaysAgo }));
    await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(30) }));

    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    const aged = listed.find((h) => h._id === old);
    // Somebody stood there today and drew the same thing. The old pin is not stale information.
    expect(aged?.freshness).toBe('fresh');
    // And the page can say which day that was, or "recently" stands beside a date two weeks old.
    expect(aged?.clusterLastConfirmedAt).toBe(listed.find((h) => h._id !== old)?.lastConfirmedAt);
    expect(aged?.lastConfirmedAt).toBe(twelveDaysAgo); // the stored row is never rewritten
  });

  test('different families in the same spot stay separate facts', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { type: 'spring_current', geometry: eastOf(10) }),
    );

    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    for (const h of listed) expect(h.clusterMemberIds).toBeUndefined();
  });

  test('clearance votes are never pooled — archival stays strictly per-row', async () => {
    // The unsafe direction, and the one this must never take: two people clearing one pin must not
    // retire the neighboring pin nobody looked at.
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const kim = await seedUser(t, 'kim');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const second = await alex.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(30) }),
    );
    for (const voter of [sam, kim]) {
      await voter.as.mutation(api.hazardConfirmations.confirm, {
        hazardId: first,
        verdict: 'fully_healed',
        via: 'app_open_nearby',
      });
    }

    const rows = await t.run(async (ctx) => ({
      first: await ctx.db.get(first),
      second: await ctx.db.get(second),
    }));
    expect(rows.first?.status).toBe('archived');
    expect(rows.second?.status).toBe('active');
    expect(rows.second?.goneCount).toBe(0);
  });

  test('the drawer agrees with the map about the same pin', async () => {
    // A pin drawn solid on the map and then labeled "Unconfirmed" the moment you open it is the app
    // disagreeing with itself about live ice.
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(30) }));

    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    const onMap = listed.find((h) => h._id === first);
    const inDrawer = await alex.as.query(api.hazards.get, { hazardId: first });
    expect(inDrawer?.provisional).toBe(onMap?.provisional);
    expect(inDrawer?.clusterConfirmCount).toBe(onMap?.clusterConfirmCount);
    expect(inDrawer?.freshness).toBe(onMap?.freshness);
  });

  test('a bay’s list counts the same people as the hazard’s own page, across the bay’s mouth', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const cove = await bay(t, waterBodyId, { name: 'Cove', lat: 0.5, lng: 0.5 });
    const inside = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const past = await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(30) }),
    );
    await t.run(async (ctx) => {
      await ctx.db.patch(inside, { subAreaId: cove });
      await ctx.db.patch(past, { subAreaId: undefined });
    });

    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId, subAreaId: cove });
    expect(listed.map((h) => h._id)).toEqual([inside]);
    const page = await alex.as.query(api.hazards.get, { hazardId: inside });
    expect(page?.clusterConfirmCount).toBe(1);
    expect(listed[0]?.clusterConfirmCount).toBe(page?.clusterConfirmCount);
    expect(listed[0]?.provisional).toBe(page?.provisional);
  });

  test('a retired marker beside a live one is no witness to it, in the list or on its page', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const live = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const gone = await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(30) }),
    );
    await t.run((ctx) => ctx.db.patch(gone, { status: 'archived' }));

    const all = await alex.as.query(api.hazards.listForBody, {
      waterBodyId,
      includeArchived: true,
    });
    expect(all).toHaveLength(2);
    for (const h of all) expect(h.clusterConfirmCount).toBeUndefined();
    const page = await alex.as.query(api.hazards.get, { hazardId: live });
    expect(page?.clusterConfirmCount).toBeUndefined();
  });

  test('a crossing never pools, however many are drawn on one spot', async () => {
    // A passage marker is the one pin where escalating too readily is the anti-conservative direction:
    // "reported crossable" carries people onto ice. Excluded structurally, not by a threshold.
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    await alex.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { type: 'ridge_crossing', radiusMeters: 15 }),
    );
    await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { type: 'ridge_crossing', radiusMeters: 15, geometry: eastOf(10) }),
    );

    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed).toHaveLength(2);
    for (const h of listed) {
      expect(h.clusterMemberIds).toBeUndefined();
      expect(h.provisional).toBe(true);
    }
  });

  test('records the pin a skater was shown and told us is different', async () => {
    // The nudge promised not to argue. Auto-merge is a strictly stronger claim than the 25 m match,
    // so without this a skater who tapped "no, this is different" could be merged a second later —
    // the same argument, held quietly.
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const second = await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(30), dismissedDuplicateOf: first }),
    );
    expect(await t.run(async (ctx) => (await ctx.db.get(second))?.dismissedDuplicateOf)).toBe(
      first,
    );
    // And their hazard keeps its own mark, name and count: a group would draw one mark over both, and
    // count each author as having seen what the other did, when one of them has said otherwise.
    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed).toHaveLength(2);
    for (const h of listed) {
      expect(h.clusterMemberIds).toBeUndefined();
      expect(h.provisional).toBe(true);
    }
    const page = await alex.as.query(api.hazards.get, { hazardId: first });
    expect(page?.clusterConfirmCount).toBeUndefined();
    expect(page?.confirmCount).toBe(0);
  });

  test('the drawer can name every pin behind a consensus outline', async () => {
    // Collapsing duplicates into one outline must not collapse *who saw it* — several people seeing a
    // thing separately is precisely what makes a cluster more convincing than one report.
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(30), description: 'right by the point' }),
    );

    const members = await alex.as.query(api.hazards.listClusterMembers, { hazardId: first });
    expect(members).toHaveLength(2);
    expect(members.map((m) => m.reporterName).sort()).toEqual(['alex', 'sam']);
    expect(members.find((m) => m.hazardId === first)?.isOpen).toBe(true);
    expect(members.find((m) => m.description === 'right by the point')).toBeDefined();
  });

  test('signed out, the same hazards in full, differing only in who (B07-2, D3)', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(30) }));
    await sam.as.mutation(api.hazardConfirmations.confirm, {
      hazardId: first,
      verdict: 'still_there',
      via: 'proximity_alert',
    });
    const reads = (as: { query: typeof t.query }) =>
      Promise.all([
        as.query(api.hazards.get, { hazardId: first }),
        as.query(api.hazards.listClusterMembers, { hazardId: first }),
        as.query(api.hazardConfirmations.listForHazard, { hazardId: first }),
        as.query(api.hazards.listForBody, { waterBodyId }),
        as.query(api.hazards.listInViewport, {
          viewport: { minLat: -90, minLng: -180, maxLat: 90, maxLng: 180 },
        }),
      ]);
    const [inGet, inMembers, inVotes, inList, inView] = await reads(alex.as);
    const [outGet, outMembers, outVotes, outList, outView] = await reads(t);
    // Who, signed in: the reporter, every sighting's reporter, every confirmer.
    expect(inGet).toMatchObject({ reporterName: 'alex', createdByUserId: alex.id });
    expect(inMembers.map((m) => m.reporterName).sort()).toEqual(['alex', 'sam']);
    expect(inVotes.map((v) => [v.displayName, v.userId])).toEqual([['sam', sam.id]]);
    // Signed out: the same hazard, sightings, votes and map, without a name or a profile id.
    const { createdByUserId: _id, reporterName: _name, ...hazard } = inGet ?? {};
    expect(outGet).toEqual(hazard);
    expect(outMembers).toEqual(inMembers.map(({ reporterName: _n, ...m }) => m));
    expect(outVotes).toEqual(inVotes.map(({ displayName: _n, userId: _u, ...v }) => v));
    // The map's lists: every hazard, in full, without its reporter's id, so one person's pins can't
    // be linked across the map.
    expect(inList.map((h) => h.createdByUserId).sort()).toEqual([alex.id, sam.id].sort());
    expect(outList).toEqual(inList.map(({ createdByUserId: _who, ...h }) => h));
    expect(inView.hazards).toHaveLength(inList.length);
    expect(outView).toEqual({
      ...inView,
      hazards: inView.hazards.map(({ createdByUserId: _who, ...h }) => h),
    });
  });

  test('a lone hazard has no cluster members to list', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const waterBodyId = await seedBody(t);
    const only = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    expect(await alex.as.query(api.hazards.listClusterMembers, { hazardId: only })).toEqual([]);
  });

  test('last season and this season are never one cluster', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const thisSeason = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const lastSeason = await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(30) }),
    );
    await t.run((ctx) =>
      // A pin from last February is not corroboration for one drawn this January.
      ctx.db.patch(lastSeason, { firstReportedAt: seasonStartMs(seasonOf(Date.now()) - 1) + 1000 }),
    );

    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed.map((h) => h._id)).toEqual([thisSeason]);
    expect(listed[0]?.clusterMemberIds).toBeUndefined();
  });
});

/**
 * Auto-merge (A05c / D80, layer 4) — the only destructive-looking layer, and the one whose safety rests
 * on three properties: the survivor takes the union, clearance votes are never pooled, and a moderator
 * can put both pins back.
 */
describe('hazards auto-merge', () => {
  // The earlier sighting survives a merge, so the pin that stays can be the one last seen longer ago.
  test('one seen days ago, folded with a newer pin of the same spot, fades from the newer look', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const seenAt = Date.now() - 5 * 24 * 60 * 60 * 1000;
    const survivor = await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { seenAt }));
    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed.map((h) => h._id)).toEqual([survivor]);
    expect(listed[0]).toMatchObject({ firstReportedAt: seenAt, freshness: 'fresh' });
    const one = await alex.as.query(api.hazards.get, { hazardId: survivor });
    expect(one?.freshness).toBe('fresh');
  });

  const eastOf = (meters: number) => ({
    type: 'Point' as const,
    coordinates: [0.5 + meters / 111_320, 0.5],
  });

  test('folds an overlapping duplicate into the earliest sighting and returns the survivor', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    // `create` returns the **survivor**, so a client navigating to what it just filed lands on the
    // live pin rather than on a tombstone.
    const returned = await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(5) }),
    );
    expect(returned).toBe(first);

    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed.map((h) => h._id)).toEqual([first]);
  });

  test('one that would be too many to draw as one stays a hazard of its own', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    for (let i = 1; i < MERGE_GROUP_MAX; i++) {
      const mark = createArgs(waterBodyId, { geometry: eastOf(i) });
      expect(await sam.as.mutation(api.hazards.create, mark)).toBe(first);
    }
    const before = await t.run((ctx) => ctx.db.get(first));
    const last = await sam.as.mutation(api.hazards.create, createArgs(waterBodyId));
    expect(last).not.toBe(first);
    expect(await t.run((ctx) => ctx.db.get(first))).toEqual(before);
    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed.map((h) => h._id).sort()).toEqual([first, last].sort());
  });

  test('the survivor takes the union, so a merge never shrinks the warned area', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const before = await t.run(async (ctx) => (await ctx.db.get(first))?.bbox);
    await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(20) }));
    const after = await t.run(async (ctx) => (await ctx.db.get(first))?.bbox);

    // The second pin sat further east, so the merged footprint reaches further east than the first
    // pin's ever did — more ice warned about, never less.
    expect(after?.maxLng).toBeGreaterThan(before?.maxLng as number);
    expect(after?.minLng).toBeLessThanOrEqual(before?.minLng as number);
  });

  test('counts the merged-away reporter as a witness without re-pointing their statement', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(5) }));

    const view = await alex.as.query(api.hazards.get, { hazardId: first });
    // Sam drew the thing independently, which is stronger evidence than a confirm tap.
    expect(view?.clusterConfirmCount).toBe(1);
    expect(view?.provisional).toBe(false);
    // The drawer still names both people. A merge collapses the geometry, never the record.
    const members = await alex.as.query(api.hazards.listClusterMembers, { hazardId: first });
    expect(members.map((m) => m.reporterName).sort()).toEqual(['alex', 'sam']);
    expect(members.find((m) => m.merged)).toBeDefined();
  });

  test('a permalink to a merged-away pin lands on the live one', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    // Grab the loser's id from the tombstone rather than the mutation, which returns the survivor.
    await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(5) }));
    const loser = await t.run(async (ctx) =>
      (await ctx.db.query('hazards').collect()).find((h) => h.mergedIntoHazardId !== undefined),
    );

    expect(
      (await alex.as.query(api.hazards.get, { hazardId: loser?._id as Id<'hazards'> }))?._id,
    ).toBe(first);
    // And a vote cast from a stale deep link lands on the pin actually carrying the warning.
    await sam.as.mutation(api.hazardConfirmations.confirm, {
      hazardId: loser?._id as Id<'hazards'>,
      verdict: 'still_there',
      via: 'proximity_alert',
    });
    expect(await t.run(async (ctx) => (await ctx.db.get(first))?.confirmCount)).toBe(1);

    // The confirmer list follows the same chain the count does. Reading it off the argument instead
    // would print the tombstone's confirmers under the survivor's count — two numbers about two
    // different pins, one line apart.
    const named = await alex.as.query(api.hazardConfirmations.listForHazard, {
      hazardId: loser?._id as Id<'hazards'>,
    });
    expect(named.map((v) => v.displayName)).toEqual(['sam']);
  });

  test('never merges what a skater said was different', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const second = await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(5), dismissedDuplicateOf: first }),
    );
    expect(second).not.toBe(first);
    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed).toHaveLength(2);
  });

  // A dismissal names a row, but a skater declines a *hazard* — and there are two ways for the app's
  // own notion of "the same hazard" to route around an exact-id check.
  test('never merges into the survivor the dismissed pin was folded into', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const kim = await seedUser(t, 'kim');
    const waterBodyId = await seedBody(t);

    // What the skater will be shown, and what it gets folded into a moment later. The earlier
    // `capturedAt` wins the survivor race, so `shown` becomes a tombstone pointing at `survivor`.
    const shown = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const survivor = await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, {
        geometry: eastOf(5),
        capturedAt: Date.now() - 60 * 60 * 1000,
      }),
    );
    expect(await t.run(async (ctx) => (await ctx.db.get(shown))?.mergedIntoHazardId)).toBe(
      survivor,
    );

    // Kim declined `shown` on the ice; by the time their pin flushes it is a tombstone. Refusing only
    // that id would hand the pin to the survivor — the very hazard they rejected, one hop away.
    const mine = await kim.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(5), dismissedDuplicateOf: shown }),
    );
    expect(mine).not.toBe(survivor);
    expect(await t.run(async (ctx) => (await ctx.db.get(mine))?.mergedIntoHazardId)).toBeFalsy();
  });

  test('never merges into a cluster sibling of the pin that was dismissed', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const kim = await seedUser(t, 'kim');
    const waterBodyId = await seedBody(t);

    // 30 m apart: one cluster (their footprints overlap), two rows (under the merge bar).
    const shown = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const sibling = await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(30) }),
    );
    expect(sibling).not.toBe(shown);

    // Kim declined `shown`, and draws right on top of its sibling. Folding into the sibling would put
    // the pin in exactly the cluster they rejected, by a different door.
    const mine = await kim.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(30), dismissedDuplicateOf: shown }),
    );
    expect(mine).not.toBe(sibling);
    const listed = await kim.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed).toHaveLength(3);
  });

  // The refusal is about what was on the map, not about the lake for good: somebody who comes along
  // later may well mean this very hazard.
  test('still merges a pin posted after the one that said it was different', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const kim = await seedUser(t, 'kim');
    const waterBodyId = await seedBody(t);
    const shown = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const mine = await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(70), dismissedDuplicateOf: shown }),
    );
    // Posted a while before Kim's, as it would be: one instant apart is what the rule reads.
    await t.run((ctx) => ctx.db.patch(mine, { createdAt: Date.now() - 60_000 }));
    const later = await kim.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(70) }),
    );
    expect(later).toBe(mine);
  });

  test('unmerge puts both pins back, and nothing re-merges them', async () => {
    const t = harness();
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(5) }));
    const loser = await t.run(async (ctx) =>
      (await ctx.db.query('hazards').collect()).find((h) => h.mergedIntoHazardId !== undefined),
    );

    expect(loser?.leftLakeAt).toEqual(expect.any(Number));
    await mod.as.mutation(api.hazards.unmerge, {
      hazardId: loser?._id as Id<'hazards'>,
      reason: 'These are two separate leads.',
    });
    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed).toHaveLength(2);
    // Back on the lake as its own pin, the merge's stamp is gone: an archiving vote later records
    // its real end, never the merge's day (D3).
    const separated = await t.run(async (ctx) => await ctx.db.get(loser?._id as Id<'hazards'>));
    expect(separated?.leftLakeAt).toBeUndefined();

    // The survivor's footprint goes back to its own shape — the merge is fully reversible, including
    // the geometry it widened.
    const restored = await t.run(async (ctx) => await ctx.db.get(first));
    expect(restored?.clippedFootprint).toBeUndefined();

    // And a third identical pin cannot re-merge the pair a moderator just separated, which is what
    // stops Unmerge being a button that undoes nothing.
    await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(5) }));
    const after = await t.run(async (ctx) =>
      (await ctx.db.query('hazards').collect()).filter((h) => h.mergedIntoHazardId !== undefined),
    );
    expect(after.every((h) => h._id !== loser?._id)).toBe(true);
  });

  // The reversibility above is easy to get right for two pins mid-lake and easy to get wrong for
  // three: recomputing the union from the survivor's *stored* footprint unions the answer with itself,
  // so the pin a moderator just pulled out leaves its area behind and Unmerge does nothing to the
  // outline it was pressed to undo. Every recomputation therefore starts from what was drawn.
  test('unmerging one of three gives back exactly that pin’s area, and no more', async () => {
    const t = harness();
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const kim = await seedUser(t, 'kim');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(5) }));
    const twoPinEast = await t.run(
      async (ctx) => (await ctx.db.get(first))?.bbox?.maxLng as number,
    );
    await kim.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(12) }));

    const all = await t.run((ctx) => ctx.db.query('hazards').collect());
    expect(all.filter((h) => h.mergedIntoHazardId !== undefined)).toHaveLength(2);
    const furthestEast = all.find((h) => h.createdByUserId === kim.id);
    const threePinEast = await t.run(
      async (ctx) => (await ctx.db.get(first))?.bbox?.maxLng as number,
    );
    expect(threePinEast).toBeGreaterThan(twoPinEast);

    await mod.as.mutation(api.hazards.unmerge, {
      hazardId: furthestEast?._id as Id<'hazards'>,
      reason: 'That eastern one is a separate lead.',
    });

    // Back to exactly the two-pin union — the third pin's reach east is gone, and the second pin's
    // is not, because only the pin that was pulled out was pulled out.
    const afterEast = await t.run(async (ctx) => (await ctx.db.get(first))?.bbox?.maxLng as number);
    expect(afterEast).toBeLessThan(threePinEast);
    expect(afterEast).toBeCloseTo(twoPinEast, 6);
    const listed = await alex.as.query(api.hazards.listForBody, { waterBodyId });
    expect(listed).toHaveLength(2);
  });

  test('every merge leaves an audit row, and the automatic ones name no actor', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(5) }));

    const merges = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .filter((q) => q.eq(q.field('action'), 'merge_hazards'))
        .collect(),
    );
    expect(merges).toHaveLength(1);
    // No human took this action, and naming the creating skater would record a member as having
    // moderated when they didn't.
    expect(merges[0]?.actorId).toBeUndefined();
    const loser = await t.run((ctx) => ctx.db.get(merges[0]?.targetId as Id<'hazards'>));
    expect(loser?.mergedIntoHazardId).toBeDefined();
  });

  test('clearance votes still archive one row at a time', async () => {
    // Merging reduces the N× retirement work by making duplicates one row — never by sharing their
    // clearance votes, which would let two people clearing one pin retire an unexamined neighbor.
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const kim = await seedUser(t, 'kim');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    await sam.as.mutation(api.hazards.create, createArgs(waterBodyId, { geometry: eastOf(5) }));
    const loser = await t.run(async (ctx) =>
      (await ctx.db.query('hazards').collect()).find((h) => h.mergedIntoHazardId !== undefined),
    );

    for (const voter of [sam, kim]) {
      await voter.as.mutation(api.hazardConfirmations.confirm, {
        hazardId: first,
        verdict: 'fully_healed',
        via: 'app_open_nearby',
      });
    }
    const rows = await t.run(async (ctx) => ({
      survivor: await ctx.db.get(first),
      loser: await ctx.db.get(loser?._id as Id<'hazards'>),
    }));
    expect(rows.survivor?.status).toBe('archived');
    expect(rows.loser?.goneCount).toBe(0);
  });

  // The survivor chain is the one place a data bug could hang a query rather than answer it wrong, so
  // the hop cap has to degrade into "we couldn't resolve this" — the same contract `resolveSurvivor`
  // holds for merged water bodies (D36).
  test('a merge cycle resolves to nothing rather than looping forever', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const first = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    const second = await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(5), dismissedDuplicateOf: first }),
    );
    // Only a bug could write this, which is exactly why the reader is capped rather than trusting.
    await t.run(async (ctx) => {
      await ctx.db.patch(first, { mergedIntoHazardId: second });
      await ctx.db.patch(second, { mergedIntoHazardId: first });
    });

    expect(await alex.as.query(api.hazards.get, { hazardId: first })).toBeNull();
    expect(await alex.as.query(api.hazards.listClusterMembers, { hazardId: first })).toEqual([]);
  });
});

/**
 * Pooling scope (A05c / D77) — which rows are even eligible to be one hazard. The exclusions matter more
 * than the matches: each one is a claim that some pin must *not* borrow another's evidence.
 */
describe('hazards cluster scope', () => {
  const eastOf = (meters: number) => ({
    type: 'Point' as const,
    coordinates: [0.5 + meters / 111_320, 0.5],
  });

  // A pin the community voted healed must not read its freshness off a live neighbor — that is
  // pooling in the unsafe direction by the back door, and the `status: 'active'` bound is what stops
  // it. Asserted because the bound is a line in an index expression, not a visible guard.
  test('an archived pin neither borrows a cluster nor lends itself to one', async () => {
    const t = harness();
    const alex = await seedUser(t, 'alex');
    const sam = await seedUser(t, 'sam');
    const waterBodyId = await seedBody(t);
    const live = await alex.as.mutation(api.hazards.create, createArgs(waterBodyId));
    // 30 m apart: overlapping footprints, so they cluster — but under the merge bar, so they stay two.
    const healed = await sam.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { geometry: eastOf(30) }),
    );
    expect(healed).not.toBe(live);
    expect(
      (await alex.as.query(api.hazards.get, { hazardId: live }))?.clusterMemberIds,
    ).toHaveLength(2);

    await t.run((ctx) => ctx.db.patch(healed, { status: 'archived' }));

    // The live pin is alone again — an archived sighting is not evidence that something is there now.
    const stillHere = await alex.as.query(api.hazards.get, { hazardId: live });
    expect(stillHere?.clusterMemberIds).toBeUndefined();
    expect(stillHere?.clusterConfirmCount).toBeUndefined();
    // And the archived pin reads its own row rather than the live one's clock.
    const gone = await alex.as.query(api.hazards.get, { hazardId: healed });
    expect(gone?.clusterMemberIds).toBeUndefined();
    expect(gone?.lastConfirmedAt).toBe(
      await t.run(async (ctx) => (await ctx.db.get(healed))?.lastConfirmedAt),
    );
  });
});

describe('creation recomputes the SURVIVOR body’s card (Greptile P1, 2026-08-10)', () => {
  /**
   * `insertHazard` resolves the requested body through `resolveSurvivor` — an offline draft can
   * carry a body id merged away before the queue flushed (D36) — so the pin may land on a different
   * lake than the caller named. The card that has to move is the one the pin actually landed on.
   */
  test('a hazard drawn on a merged-away body updates the survivor’s card', async () => {
    const t = harness();
    const user = await seedUser(t, 'author');
    const loser = await seedBody(t);
    const survivor = await seedBody(t);
    await t.run((ctx) => ctx.db.patch(loser, { dedupStatus: 'merged', mergedIntoId: survivor }));

    await user.as.mutation(api.hazards.create, createArgs(loser));

    const survivorCard = await t.run(async (ctx) => (await ctx.db.get(survivor))?.summary);
    const loserCard = await t.run(async (ctx) => (await ctx.db.get(loser))?.summary);

    expect(survivorCard?.topHazardTypes).toEqual(['open_water']);
    expect(loserCard?.topHazardTypes ?? []).toEqual([]);
  });
});

/**
 * The repair for a pin that disagrees with itself: a hazard whose footprint is on one lake while
 * its `waterBodyId` names another. Dev shipped one — a pin drawn on Mascoma filed under an unnamed
 * body two states away — and nothing in the write path had ever checked the two agree.
 */
describe('hazards.refileToFootprintBody', () => {
  /** Degrees of latitude per meter, for placing a point a known distance off a shore. */
  const DEG_PER_M = 1 / 111_320;

  async function squareBody(
    t: ReturnType<typeof convexTest>,
    { name, lat, lng, half = 0.01 }: { name: string; lat: number; lng: number; half?: number },
  ): Promise<Id<'waterBodies'>> {
    const externalId = `way/${name.replace(/\s+/g, '-')}`;
    const polygon = {
      type: 'Polygon' as const,
      coordinates: [
        [
          [lng - half, lat - half],
          [lng + half, lat - half],
          [lng + half, lat + half],
          [lng - half, lat + half],
          [lng - half, lat - half],
        ],
      ],
    };
    const body = {
      name,
      type: 'lakePond' as const,
      source: 'osm' as const,
      externalId,
      osmId: externalId,
      polygon,
      bbox: { minLat: lat - half, minLng: lng - half, maxLat: lat + half, maxLng: lng + half },
      centroid: { lat, lng },
      surfaceAreaSqM: 1e6,
      states: ['VT'],
    };
    const id = (await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        ...body,
        searchText: name,
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      }),
    )) as Id<'waterBodies'>;
    // The A01 cell rows import builds are what `listedBodiesNearCoord` reads; a hand-inserted body
    // is unreachable from any spatial lookup.
    await t.mutation(internal.waterBodies.importCanonical, { bodies: [body] });
    return id;
  }

  /** A pin on `onLake`'s water, but filed under `filedUnder`. */
  async function strayHazard(
    t: ReturnType<typeof convexTest>,
    filedUnder: Id<'waterBodies'>,
    at: { lat: number; lng: number },
    extra: { clippedFootprint?: Polygon; mergedIntoHazardId?: Id<'hazards'>; who?: string } = {},
  ) {
    const author = (await seedUser(t, extra.who ?? 'author')).id;
    return t.run((ctx) =>
      ctx.db.insert('hazards', {
        ...(extra.clippedFootprint ? { clippedFootprint: extra.clippedFootprint } : {}),
        ...(extra.mergedIntoHazardId ? { mergedIntoHazardId: extra.mergedIntoHazardId } : {}),
        waterBodyId: filedUnder,
        type: 'open_water' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point' as const, coordinates: [at.lng, at.lat] },
        radiusMeters: 40,
        bbox: {
          minLat: at.lat - 0.0002,
          minLng: at.lng - 0.0002,
          maxLat: at.lat + 0.0002,
          maxLng: at.lng + 0.0002,
        },
        status: 'active' as const,
        moderationStatus: 'visible' as const,
        healingState: 'none' as const,
        confirmCount: 0,
        goneCount: 0,
        snowHidden: false,
        photoIds: [],
        createdByUserId: author,
        createdAt: Date.now(),
        firstReportedAt: Date.now(),
        lastConfirmedAt: Date.now(),
      }),
    );
  }

  test('refiles a pin to the lake its footprint is on', async () => {
    const t = harness();
    const here = await squareBody(t, { name: 'Mascoma', lat: 43.61, lng: -72.13 });
    const elsewhere = await squareBody(t, { name: 'Far Pond', lat: 42.61, lng: -73.87 });
    const hazardId = await strayHazard(t, elsewhere, { lat: 43.61, lng: -72.13 });

    const out = await t.mutation(internal.hazards.refileToFootprintBody, { hazardId, apply: true });
    expect(out).toMatchObject({ moved: true, reason: 'refiled', was: elsewhere, now: here });
    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({ waterBodyId: here });
  });

  test('a pin whose lookup comes back partial stays where it is', async () => {
    const t = harness();
    const elsewhere = await squareBody(t, { name: 'Far Pond', lat: 42.61, lng: -73.87 });
    // More tiny ponds in the pin's own z16 cell than one column read takes, none under the pin: the
    // read can't vouch for the nearest, so it moves nothing.
    const x0 = Math.floor(((-72.13 + 180) / 360) * 2 ** 16) / 2 ** 16;
    const at = { lat: 43.61, lng: x0 * 360 - 180 + 0.002 };
    const ponds = Array.from({ length: 262 }, (_, k) => {
      const polygon = ellipse(at.lng + 0.0001, at.lat + (k - 131) * 0.0000007, 0.00001, 0.00001, 8);
      return { name: `P${k}`, polygon, bbox: boxOfPolygon(polygon), score: 0.2, active: false };
    });
    await writeWorld((fn) => t.run(fn), ponds, Date.now(), 60);
    const hazardId = await strayHazard(t, elsewhere, at);
    const out = await t.mutation(internal.hazards.refileToFootprintBody, { hazardId, apply: true });
    expect(out).toMatchObject({ moved: false, reason: 'lookup-partial', was: elsewhere });
    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({ waterBodyId: elsewhere });
  });

  test('the pin is re-clipped to the lake it lands on: the halo stops at the new shore', async () => {
    const t = harness();
    const here = await squareBody(t, { name: 'Mascoma', lat: 43.61, lng: -72.13 });
    const elsewhere = await squareBody(t, { name: 'Far Pond', lat: 42.61, lng: -73.87 });
    // 10 m inside Mascoma's east shore, so the 40 m footprint reaches ~30 m past it. Filed under a
    // lake 150 km away, it never overlapped anything at create, so no clip was ever stored — the
    // halo is the whole circle, and refiling the id alone would draw it straight over dry land.
    const eastShore = -72.13 + 0.01;
    const lngPerM = DEG_PER_M / Math.cos((43.61 * Math.PI) / 180);
    const hazardId = await strayHazard(t, elsewhere, { lat: 43.61, lng: eastShore - 10 * lngPerM });
    const before = await t.run((ctx) => ctx.db.get(hazardId));
    expect(before?.clippedFootprint).toBeUndefined();

    await t.mutation(internal.hazards.refileToFootprintBody, { hazardId, apply: true });

    const after = await t.run((ctx) => ctx.db.get(hazardId));
    expect(after?.waterBodyId).toBe(here);
    // Clipped now, and the stored bbox — the index prefilter and the drawn halo are one shape —
    // stops at the shore instead of running 30 m past it.
    expect(after?.clippedFootprint).toBeDefined();
    expect(after?.bbox.maxLng).toBeLessThanOrEqual(eastShore + 1e-9);
  });

  test('a clip from the old lake is cleared, not carried onto the new one', async () => {
    const t = harness();
    const here = await squareBody(t, { name: 'Mascoma', lat: 43.61, lng: -72.13 });
    const elsewhere = await squareBody(t, { name: 'Far Pond', lat: 42.61, lng: -73.87 });
    // The worse case: the pin was near Far Pond's shore once, so it carries a polygon clipped to
    // *that* shoreline. Every reader prefers a stored clip to the live footprint, so carrying it
    // over would draw a 150 km-away shoreline's shape on Mascoma.
    const staleClip: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [-73.871, 42.609],
          [-73.869, 42.609],
          [-73.869, 42.611],
          [-73.871, 42.611],
          [-73.871, 42.609],
        ],
      ],
    };
    // Well inside Mascoma, so the footprint needs no clip at all there.
    const hazardId = await strayHazard(
      t,
      elsewhere,
      { lat: 43.61, lng: -72.13 },
      {
        clippedFootprint: staleClip,
      },
    );

    await t.mutation(internal.hazards.refileToFootprintBody, { hazardId, apply: true });

    const after = await t.run((ctx) => ctx.db.get(hazardId));
    expect(after?.waterBodyId).toBe(here);
    expect(after?.clippedFootprint).toBeUndefined();
    // And the bbox is the footprint's own, not the old lake's clip — 150 km of latitude apart.
    expect(after?.bbox.minLat).toBeGreaterThan(43.6);
  });

  test('a merge survivor keeps every folded-in pin’s warned ice, and they move with it', async () => {
    const t = harness();
    const here = await squareBody(t, { name: 'Mascoma', lat: 43.61, lng: -72.13 });
    const elsewhere = await squareBody(t, { name: 'Far Pond', lat: 42.61, lng: -73.87 });
    const lngPerM = DEG_PER_M / Math.cos((43.61 * Math.PI) / 180);
    // Two reporters, 100 m apart on Mascoma, both filed under Far Pond; the second folded into the
    // first. On a survivor, `clippedFootprint` is the *union* of both drawings — so a refile that
    // rebuilt the shape from the survivor's own circle would quietly un-warn the other 100 m.
    const survivor = await strayHazard(t, elsewhere, { lat: 43.61, lng: -72.13 });
    const foldedLng = -72.13 + 100 * lngPerM;
    const folded = await strayHazard(
      t,
      elsewhere,
      { lat: 43.61, lng: foldedLng },
      { mergedIntoHazardId: survivor, who: 'other' },
    );

    await t.mutation(internal.hazards.refileToFootprintBody, {
      hazardId: survivor,
      apply: true,
    });

    const after = await t.run((ctx) => ctx.db.get(survivor));
    expect(after?.waterBodyId).toBe(here);
    // The stored shape still reaches the folded pin: its halo and the proximity check are one
    // polygon, so a bbox that stopped at the survivor's own 40 m would be ice nobody is warned about.
    expect(after?.bbox.maxLng).toBeGreaterThanOrEqual(foldedLng);
    // And the folded pin moved too — `unmergeHazard` recomputes on its own `waterBodyId`, so left
    // behind it would come back filed under the lake this repair just corrected.
    expect(await t.run((ctx) => ctx.db.get(folded))).toMatchObject({ waterBodyId: here });
  });

  test('a folded-in pin separated after the repair comes back whole, on the new lake', async () => {
    const t = harness();
    const here = await squareBody(t, { name: 'Mascoma', lat: 43.61, lng: -72.13 });
    const elsewhere = await squareBody(t, { name: 'Far Pond', lat: 42.61, lng: -73.87 });
    const lngPerM = DEG_PER_M / Math.cos((43.61 * Math.PI) / 180);
    // The folded pin sits 10 m inside Mascoma's east shore, so its own 40 m footprint needs a clip
    // there — and it carries one from Far Pond's shoreline, 150 km away. Hidden while merged, so
    // nothing reads it; `unmergeHazard` is what makes it a visible pin again.
    const eastShore = -72.13 + 0.01;
    const survivor = await strayHazard(t, elsewhere, { lat: 43.61, lng: -72.13 });
    const staleClip: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [-73.871, 42.609],
          [-73.869, 42.609],
          [-73.869, 42.611],
          [-73.871, 42.611],
          [-73.871, 42.609],
        ],
      ],
    };
    const folded = await strayHazard(
      t,
      elsewhere,
      { lat: 43.61, lng: eastShore - 10 * lngPerM },
      { mergedIntoHazardId: survivor, clippedFootprint: staleClip, who: 'other' },
    );

    await t.mutation(internal.hazards.refileToFootprintBody, {
      hazardId: survivor,
      apply: true,
    });
    // A moderator separates it afterwards, and it's drawn on the lake the repair left it on.
    const mod = await seedUser(t, 'mod', { role: 'moderator' });
    await mod.as.mutation(api.hazards.unmerge, {
      hazardId: folded,
      reason: 'These are two separate leads.',
    });

    const back = await t.run((ctx) => ctx.db.get(folded));
    expect(back?.mergedIntoHazardId).toBeUndefined();
    expect(back?.waterBodyId).toBe(here);
    // Its own shape, clipped to Mascoma — not Far Pond's polygon, and not an untrimmed circle
    // reaching 30 m past the shore it is now beside.
    expect(back?.clippedFootprint).toBeDefined();
    expect(back?.bbox.minLat).toBeGreaterThan(43.6);
    expect(back?.bbox.maxLng).toBeLessThanOrEqual(eastShore + 1e-9);
  });

  test('says nothing until asked: a dry run reports the move and writes nothing', async () => {
    const t = harness();
    const here = await squareBody(t, { name: 'Mascoma', lat: 43.61, lng: -72.13 });
    const elsewhere = await squareBody(t, { name: 'Far Pond', lat: 42.61, lng: -73.87 });
    const hazardId = await strayHazard(t, elsewhere, { lat: 43.61, lng: -72.13 });

    const out = await t.mutation(internal.hazards.refileToFootprintBody, { hazardId });
    expect(out).toMatchObject({ moved: false, reason: 'dry-run', was: elsewhere, now: here });
    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({ waterBodyId: elsewhere });
  });

  test('leaves a pin that already agrees with itself alone', async () => {
    const t = harness();
    const here = await squareBody(t, { name: 'Mascoma', lat: 43.61, lng: -72.13 });
    const hazardId = await strayHazard(t, here, { lat: 43.61, lng: -72.13 });

    const out = await t.mutation(internal.hazards.refileToFootprintBody, { hazardId, apply: true });
    expect(out).toMatchObject({ moved: false, reason: 'already-correct', was: here });
  });

  test('refuses to guess when no listed body is under the footprint', async () => {
    const t = harness();
    const elsewhere = await squareBody(t, { name: 'Far Pond', lat: 42.61, lng: -73.87 });
    // Well clear of every shore: 2 km north of nothing at all.
    const hazardId = await strayHazard(t, elsewhere, {
      lat: 43.61 + 2000 * DEG_PER_M,
      lng: -72.13,
    });

    const out = await t.mutation(internal.hazards.refileToFootprintBody, { hazardId, apply: true });
    expect(out).toMatchObject({ moved: false, reason: 'no-body-at-footprint', was: elsewhere });
    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({ waterBodyId: elsewhere });
  });

  test('the lake it leaves stops listing it and the lake it joins starts', async () => {
    const t = harness();
    const here = await squareBody(t, { name: 'Mascoma', lat: 43.61, lng: -72.13 });
    const elsewhere = await squareBody(t, { name: 'Far Pond', lat: 42.61, lng: -73.87 });
    const hazardId = await strayHazard(t, elsewhere, { lat: 43.61, lng: -72.13 });

    await t.mutation(internal.hazards.refileToFootprintBody, { hazardId, apply: true });
    const onHere = await t.query(api.hazards.listForBody, { waterBodyId: here });
    const onElsewhere = await t.query(api.hazards.listForBody, { waterBodyId: elsewhere });
    expect(onHere.map((h) => h._id)).toContain(hazardId);
    expect(onElsewhere.map((h) => h._id)).not.toContain(hazardId);
  });

  /**
   * The bay stamp is derived from the body, so it has to move with it. Carrying it over left the
   * card saying "Far Pond — North Bay" with North Bay a bay of the lake the pin just left.
   */
  test('clears a bay stamp that belonged to the lake it left', async () => {
    const t = harness();
    await squareBody(t, { name: 'Mascoma', lat: 43.61, lng: -72.13 });
    const elsewhere = await squareBody(t, { name: 'Far Pond', lat: 42.61, lng: -73.87 });
    const hazardId = await strayHazard(t, elsewhere, { lat: 43.61, lng: -72.13 });
    const stale = await bay(t, elsewhere, { name: 'Far Bay', lat: 42.61, lng: -73.87 });
    await t.run((ctx) => ctx.db.patch(hazardId, { subAreaId: stale, subAreaName: 'Far Bay' }));

    await t.mutation(internal.hazards.refileToFootprintBody, { hazardId, apply: true });
    const row = await t.run((ctx) => ctx.db.get(hazardId));
    expect(row?.subAreaId).toBeUndefined();
    expect(row?.subAreaName).toBeUndefined();
  });

  test('re-stamps the bay of the lake it joins', async () => {
    const t = harness();
    const here = await squareBody(t, { name: 'Mascoma', lat: 43.61, lng: -72.13 });
    const elsewhere = await squareBody(t, { name: 'Far Pond', lat: 42.61, lng: -73.87 });
    const hazardId = await strayHazard(t, elsewhere, { lat: 43.61, lng: -72.13 });
    const cove = await bay(t, here, { name: 'Shaker Cove', lat: 43.61, lng: -72.13 });

    await t.mutation(internal.hazards.refileToFootprintBody, { hazardId, apply: true });
    expect(await t.run((ctx) => ctx.db.get(hazardId))).toMatchObject({
      waterBodyId: here,
      subAreaId: cove,
      subAreaName: 'Shaker Cove',
    });
  });
});

/**
 * **A hazard's upload addresses make only a hazard's photos** (B07-2). A hazard's photos count under
 * their own limit so other photos never stand in front of one; the purpose a file's addresses were
 * granted under binds what its photo row can be, so claiming the hazard's limit never adds ordinary
 * photos.
 */
describe('photos granted for a hazard', () => {
  async function storedPair(t: ReturnType<typeof convexTest>) {
    return {
      storageId: await t.run((ctx) => ctx.storage.store(new Blob(['full']))),
      thumbStorageId: await t.run((ctx) => ctx.storage.store(new Blob(['thumb']))),
      placeOnMap: false,
    };
  }

  test('an honest hazard with photos still posts when the ordinary photo limit is spent', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const now = Date.now();
    await t.run((ctx) =>
      ctx.db.insert('personLimits', {
        profileId: author.id,
        action: 'photoUpload',
        stamps: Array.from({ length: LIMITS.photoUpload.max }, () => now),
        expiresAt: now + LIMITS.photoUpload.windowMs,
      }),
    );
    await expect(author.as.mutation(api.photos.generateUploadUrl, {})).rejects.toThrow();

    await author.as.mutation(api.photos.generateUploadUrl, { purpose: 'hazard' });
    await author.as.mutation(api.photos.generateUploadUrl, { purpose: 'hazard' });
    const photoId = await author.as.mutation(api.photos.create, {
      ...(await storedPair(t)),
      purpose: 'hazard',
    });
    const hazardId = await author.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { photoIds: [photoId] }),
    );

    expect((await t.run((ctx) => ctx.db.get(hazardId)))?.photoIds).toEqual([photoId]);
    expect((await t.run((ctx) => ctx.db.get(photoId)))?.purpose).toBe('hazard');
  });

  test("a hazard's addresses can't make an ordinary photo", async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    await author.as.mutation(api.photos.generateUploadUrl, { purpose: 'hazard' });
    await author.as.mutation(api.photos.generateUploadUrl, { purpose: 'hazard' });

    await expect(author.as.mutation(api.photos.create, await storedPair(t))).rejects.toThrow(
      UPLOADS_NOT_ORDINARY,
    );
  });

  test('an ordinary photo spends two ordinary addresses, once', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    await author.as.mutation(api.photos.generateUploadUrl, {});
    await author.as.mutation(api.photos.generateUploadUrl, {});
    await author.as.mutation(api.photos.create, await storedPair(t));

    await expect(author.as.mutation(api.photos.create, await storedPair(t))).rejects.toThrow(
      UPLOADS_NOT_ORDINARY,
    );
  });

  test("a hazard's photo goes only on a hazard; an ordinary photo goes on a hazard too", async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const waterBodyId = await seedBody(t);
    const hazardPhoto = await author.as.mutation(api.photos.create, {
      ...(await storedPair(t)),
      purpose: 'hazard',
    });

    await expect(
      t.run((ctx) => assertOwnedPhotos(ctx, [hazardPhoto], author.id, { reportId: null })),
    ).rejects.toThrow(HAZARD_PHOTO_ELSEWHERE);
    await t.run((ctx) => assertOwnedPhotos(ctx, [hazardPhoto], author.id, undefined, true));

    // An older phone build's hazard photo came from ordinary addresses: still a hazard's to hold.
    const ordinary = await seedPhoto(t, author.id);
    const hazardId = await author.as.mutation(
      api.hazards.create,
      createArgs(waterBodyId, { photoIds: [ordinary] }),
    );
    expect((await t.run((ctx) => ctx.db.get(hazardId)))?.photoIds).toEqual([ordinary]);
  });

  test('staff, never limited, need no grant', async () => {
    const t = harness();
    const moderator = await seedUser(t, 'mod', { role: 'moderator' });
    await moderator.as.mutation(api.photos.generateUploadUrl, {});
    const photoId = await moderator.as.mutation(api.photos.create, await storedPair(t));
    expect((await t.run((ctx) => ctx.db.get(photoId)))?.purpose).toBeUndefined();
    const rows = await t.run((ctx) => ctx.db.query('personLimits').collect());
    expect(rows.filter((r) => r.action === UPLOAD_GRANTS)).toEqual([]);
  });

  test('a queued upload keeps its grants for days; unused, they lapse after a month, and a person holds at most the cap', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const profile = { _id: author.id, role: 'member' as const };
    const start = Date.UTC(2026, 0, 1);
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_UPLOAD_GRANTS + 2; i += 1) await grantUpload(ctx, profile, start + i);
    });
    const held = await t.run((ctx) =>
      ctx.db
        .query('personLimits')
        .withIndex('by_profile_action', (q) =>
          q.eq('profileId', author.id).eq('action', UPLOAD_GRANTS),
        )
        .unique(),
    );
    expect(held?.stamps).toHaveLength(MAX_UPLOAD_GRANTS);
    expect(held?.expiresAt).toBe(start + MAX_UPLOAD_GRANTS + 1 + UPLOAD_GRANT_LIFE_MS);

    const later = start + MAX_UPLOAD_GRANTS + 1 + UPLOAD_GRANT_LIFE_MS;
    expect(await t.run((ctx) => spendUploadGrants(ctx, profile, 2, later))).toBe(false);
    // Both files sent, then no signal for three days: the photo row is still made when it's back.
    const threeDays = 3 * 24 * 60 * 60 * 1000;
    expect(await t.run((ctx) => spendUploadGrants(ctx, profile, 2, start + threeDays))).toBe(true);
  });
});
