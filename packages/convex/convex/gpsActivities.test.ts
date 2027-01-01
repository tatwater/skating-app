import {
  FUTURE_REPORT_MESSAGE,
  SKATE_TIME_FUTURE_TOLERANCE_MS,
  STALE_REPORT_MESSAGE,
  seasonOf,
  seasonStartMs,
  TRACK_LAYER,
  trackRecencyWeight,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { patchBody } from '../test/bodyFixtures';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { MAX_TRACK_POINTS, trackRefusal } from './gpsActivities';
import schema from './schema';

/** A signed-in caller with no profile: what an anonymous read meant before reads were gated (B07-2). */
const READER = { subject: 'reader' };

/**
 * D189's minimum set (A10-2: `posts.create` holds every new Report to it, and `reports.create` is
 * that path) in the two values nothing downstream reads — no corroboration, no filter, no card —
 * so a fixture stays about what its test is about.
 */
const OBSERVED = { suitability: 'experienced_only' as const, surfaceTags: ['glass' as const] };

const modules = import.meta.glob('./**/*.*s');

function harness() {
  const t = convexTest(schema, modules);
  return t;
}

/**
 * **Pinned inside `T0`'s season** (A05a/D63): the aggregate layer now reads one season at a time, off
 * the activity's `startTime`. Un-pinned, a fixture skated in January is in the current season for half
 * the year and in a hidden one for the other half — and the failure would look like a privacy-chain
 * regression rather than the calendar moving. See the note in `reports.test.ts`.
 */
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0 + 2 * 60 * 60 * 1000);
});
afterEach(() => {
  vi.useRealTimers();
});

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
const T0 = Date.UTC(2026, 0, 15, 14, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

async function seedUser(
  t: ReturnType<typeof convexTest>,
  subject: string,
  overrides: { dateOfBirth?: number; role?: 'member' | 'moderator' | 'admin' } = {},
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

/**
 * A square lake spanning lat/lng 0..1, seeded through the **real** import path so it lands in the
 * A01 cell index the resolver reads. (It used to be a bare `db.insert` carrying `isLarge: true`, to
 * be picked up by the old tier-2 large-body scan — which meant the test never touched the spatial
 * index at all, and so couldn't have caught it being wrong.)
 */
async function seedBody(
  t: ReturnType<typeof convexTest>,
  overrides: { name?: string; offset?: number } = {},
) {
  const o = overrides.offset ?? 0;
  const externalId = `osm/seed-${o}`;
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId,
        osmId: externalId,
        name: overrides.name ?? 'Shelburne Pond',
        type: 'lakePond' as const,
        polygon: {
          type: 'Polygon' as const,
          coordinates: [
            [
              [o, o],
              [o, o + 1],
              [o + 1, o + 1],
              [o + 1, o],
              [o, o],
            ],
          ],
        },
        bbox: { minLat: o, minLng: o, maxLat: o + 1, maxLng: o + 1 },
        centroid: { lat: o + 0.5, lng: o + 0.5 },
      },
    ],
  });
  const bodies = await t.run((ctx) => ctx.db.query('waterBodies').collect());
  const body = bodies.find((b) => b.externalId === externalId);
  if (!body) throw new Error('seedBody: import did not produce a body');
  return body._id;
}

/** A believable recorded path across the seeded lake. */
function trackPath(offset = 0) {
  return {
    type: 'LineString' as const,
    coordinates: Array.from({ length: 20 }, (_, i) => [
      offset + 0.2 + i * 0.03,
      offset + 0.5,
    ]) as number[][],
  };
}

function ingestArgs(over: Record<string, unknown> = {}) {
  return {
    idempotencyKey: 'session-1',
    path: trackPath(),
    startTime: T0,
    endTime: T0 + 45 * 60_000,
    elapsedSeconds: 2400,
    ...over,
  };
}

describe('gpsActivities.ingestTrack', () => {
  test('stores a native track and resolves it to the lake it was skated on (D44)', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);

    const activityId = await user.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const activity = await t.run((ctx) => ctx.db.get(activityId));

    expect(activity?.provider).toBe('native');
    expect(activity?.providerActivityId).toBe('session-1');
    expect(activity?.sportType).toBe('IceSkate');
    expect(activity?.waterBodyId).toBe(bodyId);
    expect(activity?.promptState).toBe('pending');
    expect(activity?.linkedReportId).toBeUndefined();
    // A single-body skate stores no `waterBodyIds` array — it would be noise on every ordinary row.
    expect(activity?.waterBodyIds).toBeUndefined();
  });

  test('is idempotent on the session key — a re-flushed skate returns the original row', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    await seedBody(t);

    const first = await user.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const second = await user.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    expect(second).toBe(first);

    const all = await t.run((ctx) => ctx.db.query('gpsActivities').collect());
    expect(all).toHaveLength(1);
  });

  test("another user's replay of the same key is rejected, not silently handed the track", async () => {
    const t = harness();
    const owner = await seedUser(t, 'owner');
    const other = await seedUser(t, 'other');
    await seedBody(t);

    await owner.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    await expect(other.as.mutation(api.gpsActivities.ingestTrack, ingestArgs())).rejects.toThrow(
      /Idempotency key conflict/,
    );
  });

  test('a track matching NO known body still ingests — that is the D14 new-water case, not an error', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    await seedBody(t); // lake at 0..1; the track below is far away

    const activityId = await user.as.mutation(
      api.gpsActivities.ingestTrack,
      ingestArgs({ path: trackPath(40) }),
    );
    const activity = await t.run((ctx) => ctx.db.get(activityId));
    expect(activity).not.toBeNull();
    expect(activity?.waterBodyId).toBeUndefined();
  });

  test('a minor may record for themselves — the recorder is not a publishing surface (D41/D58)', async () => {
    const t = harness();
    const minor = await seedUser(t, 'teen', { dateOfBirth: MINOR_DOB });
    await seedBody(t);

    const activityId = await minor.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const activity = await t.run((ctx) => ctx.db.get(activityId));
    // It exists, it's theirs, and it is linked to no report — so it can never reach the aggregate.
    expect(activity?.userId).toBe(minor.id);
    expect(activity?.linkedReportId).toBeUndefined();
  });

  test('rejects geometry that is not a LineString, and a track that ends before it starts', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    await seedBody(t);

    await expect(
      user.as.mutation(
        api.gpsActivities.ingestTrack,
        ingestArgs({ path: { type: 'Point', coordinates: [0.5, 0.5] } }),
      ),
    ).rejects.toThrow(/LineString/);
    await expect(
      user.as.mutation(api.gpsActivities.ingestTrack, ingestArgs({ endTime: T0 - 1000 })),
    ).rejects.toThrow(/ends before it starts/);
    await expect(
      user.as.mutation(
        api.gpsActivities.ingestTrack,
        ingestArgs({ path: { type: 'LineString', coordinates: [[0.5, 0.5]] } }),
      ),
    ).rejects.toThrow(/too few points/);
  });

  test('a stale client-supplied body hint is re-resolved rather than trusted', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const realBody = await seedBody(t);
    // A body the device cached that has since been merged away — `isListed` is false, so the hint
    // is dropped and the track re-resolves from its own geometry. (A *removed* body would be
    // honored: since A07b it is reachable, so the landowner's own skate lands on it — see
    // `resolveBodyForCoord`'s test in waterBodies.)
    const mergedBody = await seedBody(t, { name: 'Merged Pond', offset: 10 });
    await t.run((ctx) =>
      ctx.db.patch(mergedBody, { dedupStatus: 'merged', mergedIntoId: realBody }),
    );

    const activityId = await user.as.mutation(
      api.gpsActivities.ingestTrack,
      ingestArgs({ waterBodyId: mergedBody }),
    );
    const activity = await t.run((ctx) => ctx.db.get(activityId));
    expect(activity?.waterBodyId).toBe(realBody);
  });

  test('requires a signed-in user', async () => {
    const t = harness();
    await seedBody(t);
    await expect(t.mutation(api.gpsActivities.ingestTrack, ingestArgs())).rejects.toThrow();
  });
});

describe('a track is validated the same whatever brought it in (B03 §11)', () => {
  const line = (coordinates: number[][]) => ({ type: 'LineString' as const, coordinates });

  test.each([
    [
      'a position past the poles',
      line([
        [-72, 95],
        [-72, 44],
      ]),
      'invalid point',
    ],
    [
      'a position past the antimeridian',
      line([
        [-190, 44],
        [-72, 44],
      ]),
      'invalid point',
    ],
    ['a position with no latitude', line([[-72], [-72, 44]]), 'invalid point'],
    [
      'a position with extra values',
      line([
        [-72, 44, 100, 7],
        [-72, 44],
      ]),
      'invalid point',
    ],
    [
      'a NaN coordinate',
      line([
        [Number.NaN, 44],
        [-72, 44],
      ]),
      'invalid point',
    ],
    [
      'a NaN elevation',
      line([
        [-72, 44, Number.NaN],
        [-72, 44],
      ]),
      'invalid point',
    ],
    ['one point', line([[-72, 44]]), 'too few points'],
    ['a polygon', { type: 'Polygon' as const, coordinates: [] }, 'LineString'],
  ])('%s is refused', (_label, path, message) => {
    expect(trackRefusal({ path, startTime: 1, endTime: 2 })).toContain(message);
  });

  test('a track at the array limit passes and one past it is refused in words', () => {
    const points = (n: number) => line(Array.from({ length: n }, () => [-72, 44]));
    const times = { startTime: 1, endTime: 2 };
    expect(trackRefusal({ path: points(MAX_TRACK_POINTS), ...times })).toBeNull();
    expect(trackRefusal({ path: points(MAX_TRACK_POINTS + 1), ...times })).toContain('too many');
  });

  test('times have to be real and in order, and an elevation is allowed', () => {
    const path = line([
      [-72, 44, 210],
      [-72.1, 44.1, 212],
    ]);
    expect(trackRefusal({ path, startTime: 1, endTime: 2 })).toBeNull();
    expect(trackRefusal({ path, startTime: 2, endTime: 1 })).toContain('ends before');
    expect(trackRefusal({ path, startTime: Number.NaN, endTime: 2 })).toContain('invalid time');
    expect(trackRefusal({ path, startTime: 1, endTime: Infinity })).toContain('invalid time');
    expect(trackRefusal({ path, startTime: 1, endTime: 2, elapsedSeconds: -1 })).toContain(
      'moving time',
    );
    expect(trackRefusal({ path, startTime: 1, endTime: 2, elapsedSeconds: 1 })).toBeNull();
  });

  test('ingest applies them to a recording and a file alike', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bad = {
      ...ingestArgs(),
      path: line([
        [-72, 95],
        [-72, 44],
      ]),
    };
    await expect(user.as.mutation(api.gpsActivities.ingestTrack, bad)).rejects.toThrow(
      'invalid point',
    );
    await expect(
      user.as.mutation(api.gpsActivities.ingestTrack, { ...bad, provider: 'gpx' }),
    ).rejects.toThrow('invalid point');
  });
});

describe('an imported GPX (D239, fully trusted for now)', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const gpxArgs = (overrides: Record<string, unknown> = {}) => ({
    ...ingestArgs(),
    idempotencyKey: 'file-1',
    provider: 'gpx' as const,
    ...overrides,
  });

  test('lands labeled gpx, resolved to its lake and pending like a recording', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const id = await user.as.mutation(api.gpsActivities.ingestTrack, gpxArgs());
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      provider: 'gpx',
      providerActivityId: 'file-1',
      waterBodyId: bodyId,
      promptState: 'pending',
    });
  });

  test('its path is drawn on the public report, as a recording is', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const waterBodyId = await seedBody(t);
    const activityId = await user.as.mutation(api.gpsActivities.ingestTrack, gpxArgs());
    const reportId = await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId,
      activityId,
      skateEndTime: Date.now() - 60_000,
    });
    const view = await t.withIdentity(READER).query(api.gpsActivities.getForReport, { reportId });
    expect(view?.activityId).toBe(activityId);
    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId });
    expect(tracks.map((track) => track.activityId)).toEqual([activityId]);
  });

  test('a phone that predates the argument is still read as an import, by its key', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    await seedBody(t);
    const { provider: _absent, ...oldPhone } = gpxArgs({ idempotencyKey: 'gpx:r1:1:2:3' });
    const id = await user.as.mutation(api.gpsActivities.ingestTrack, oldPhone);
    expect((await t.run((ctx) => ctx.db.get(id)))?.provider).toBe('gpx');
  });

  test('a recording stays native, and the two providers keep separate key spaces', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    await seedBody(t);
    const recorded = await user.as.mutation(
      api.gpsActivities.ingestTrack,
      ingestArgs({ idempotencyKey: 'shared' }),
    );
    const imported = await user.as.mutation(
      api.gpsActivities.ingestTrack,
      gpxArgs({ idempotencyKey: 'shared' }),
    );
    expect(imported).not.toBe(recorded);
    expect((await t.run((ctx) => ctx.db.get(recorded)))?.provider).toBe('native');
  });

  test('a re-import of one file returns the original row; another skater with that key is refused', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const other = await seedUser(t, 'other');
    await seedBody(t);
    const first = await user.as.mutation(api.gpsActivities.ingestTrack, gpxArgs());
    expect(await user.as.mutation(api.gpsActivities.ingestTrack, gpxArgs())).toBe(first);
    await expect(other.as.mutation(api.gpsActivities.ingestTrack, gpxArgs())).rejects.toThrow(
      'Idempotency key conflict',
    );
  });

  describe('the D199 window', () => {
    const endingDaysAgo = (days: number) => ({
      startTime: Date.now() - days * DAY - 3_600_000,
      endTime: Date.now() - days * DAY,
    });

    test('a file inside the seven days lands; one older is refused in the words a report gets', async () => {
      const t = harness();
      const user = await seedUser(t, 'skater');
      await seedBody(t);
      const fresh = await user.as.mutation(
        api.gpsActivities.ingestTrack,
        gpxArgs(endingDaysAgo(6.9)),
      );
      expect(fresh).toBeTruthy();
      await expect(
        user.as.mutation(
          api.gpsActivities.ingestTrack,
          gpxArgs({ idempotencyKey: 'old', ...endingDaysAgo(7.1) }),
        ),
      ).rejects.toThrow(STALE_REPORT_MESSAGE);
    });

    test('a file ending in the future is refused', async () => {
      const t = harness();
      const user = await seedUser(t, 'skater');
      await seedBody(t);
      await expect(
        user.as.mutation(api.gpsActivities.ingestTrack, gpxArgs(endingDaysAgo(-1))),
      ).rejects.toThrow(FUTURE_REPORT_MESSAGE);
    });

    test('a refused file writes nothing, so an old lake is not woken and nobody is prompted', async () => {
      const t = harness();
      const user = await seedUser(t, 'skater');
      await seedBody(t);
      await expect(
        user.as.mutation(api.gpsActivities.ingestTrack, gpxArgs(endingDaysAgo(30))),
      ).rejects.toThrow();
      expect(await t.run((ctx) => ctx.db.query('gpsActivities').collect())).toEqual([]);
    });

    test('a recording flushed late is still kept: the window binds its report, not the record', async () => {
      const t = harness();
      const user = await seedUser(t, 'skater');
      await seedBody(t);
      const id = await user.as.mutation(
        api.gpsActivities.ingestTrack,
        ingestArgs(endingDaysAgo(30)),
      );
      expect((await t.run((ctx) => ctx.db.get(id)))?.provider).toBe('native');
    });

    test('a file imported in time cannot be attached once it has aged out', async () => {
      const t = harness();
      const user = await seedUser(t, 'skater');
      const waterBodyId = await seedBody(t);
      const activityId = await user.as.mutation(
        api.gpsActivities.ingestTrack,
        gpxArgs(endingDaysAgo(6)),
      );
      vi.setSystemTime(Date.now() + 2 * DAY);
      await expect(
        user.as.mutation(api.reports.create, {
          ...OBSERVED,
          waterBodyId,
          activityId,
          skateEndTime: Date.now() - 60_000,
        }),
      ).rejects.toThrow(STALE_REPORT_MESSAGE);
    });
  });

  test('the dedup keeps the recording when a file repeats the same skate', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    await seedBody(t);
    const imported = await user.as.mutation(api.gpsActivities.ingestTrack, gpxArgs());
    const recorded = await user.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 4 * 60 * 60 * 1000,
    });
    const loser = await t.run((ctx) => ctx.db.get(imported));
    expect(loser?.supersededByActivityId).toBe(recorded);
  });

  test('the backfill relabels file imports stored as native, and nothing else', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    await seedBody(t);
    const [legacy, recording] = await t.run(async (ctx) => {
      const row = {
        userId: user.id,
        provider: 'native' as const,
        sportType: 'IceSkate',
        startTime: T0,
        promptState: 'pending' as const,
        detectedAt: T0,
      };
      return [
        await ctx.db.insert('gpsActivities', { ...row, providerActivityId: 'gpx:r1:1:2:3' }),
        await ctx.db.insert('gpsActivities', { ...row, providerActivityId: 'session-1' }),
      ];
    });
    expect(await t.mutation(internal.gpsActivities.backfillGpxProvider, {})).toEqual({
      relabeled: 1,
    });
    expect((await t.run((ctx) => ctx.db.get(legacy)))?.provider).toBe('gpx');
    expect((await t.run((ctx) => ctx.db.get(recording)))?.provider).toBe('native');
    expect(await t.mutation(internal.gpsActivities.backfillGpxProvider, {})).toEqual({
      relabeled: 0,
    });
  });

  test('a replay before the backfill finds the import stored as native, and mints no second row', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    await seedBody(t);
    const legacy = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: user.id,
        provider: 'native',
        providerActivityId: 'gpx:r1:1:2:3',
        sportType: 'IceSkate',
        startTime: T0,
        promptState: 'pending',
        detectedAt: T0,
      }),
    );
    const replay = await user.as.mutation(
      api.gpsActivities.ingestTrack,
      gpxArgs({ idempotencyKey: 'gpx:r1:1:2:3' }),
    );
    expect(replay).toBe(legacy);
    // Relabeled afterward, the key still names one row, so the next replay still resolves.
    await t.mutation(internal.gpsActivities.backfillGpxProvider, {});
    expect(
      await user.as.mutation(
        api.gpsActivities.ingestTrack,
        gpxArgs({ idempotencyKey: 'gpx:r1:1:2:3' }),
      ),
    ).toBe(legacy);
    const rows = await t.run((ctx) => ctx.db.query('gpsActivities').collect());
    expect(rows).toHaveLength(1);
  });

  test('the backfill takes another pass when a batch comes back full', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    await t.run(async (ctx) => {
      for (let i = 0; i < 201; i++) {
        await ctx.db.insert('gpsActivities', {
          userId: user.id,
          provider: 'native',
          providerActivityId: `gpx:r${i}:1:2:3`,
          sportType: 'IceSkate',
          startTime: T0,
          promptState: 'pending',
          detectedAt: T0,
        });
      }
    });
    await t.mutation(internal.gpsActivities.backfillGpxProvider, {});
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    const rows = await t.run((ctx) => ctx.db.query('gpsActivities').collect());
    expect(rows.every((row) => row.provider === 'gpx')).toBe(true);
  });
});

describe('linking a track to a report', () => {
  const reportArgs = (waterBodyId: Id<'waterBodies'>, activityId: Id<'gpsActivities'>) => ({
    ...OBSERVED,
    waterBodyId,
    activityId,
    skateEndTime: T0 + 45 * 60_000,
    skateStartTime: T0,
    iceTypes: [{ type: 'black_ice' as const }],
    surfaceTags: [],
  });

  test('reports.create back-links both sides in one transaction and flips source to activity', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const activityId = await user.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());

    const reportId = await user.as.mutation(api.reports.create, reportArgs(bodyId, activityId));

    const report = await t.run((ctx) => ctx.db.get(reportId));
    const activity = await t.run((ctx) => ctx.db.get(activityId));
    expect(report?.source).toBe('activity');
    expect(report?.activityId).toBe(activityId);
    expect(activity?.linkedReportId).toBe(reportId);
    // Linking is what "converted" means — the report prompt is answered.
    expect(activity?.promptState).toBe('converted');
  });

  test("a user cannot attach someone else's skate to their report", async () => {
    const t = harness();
    const owner = await seedUser(t, 'owner');
    const thief = await seedUser(t, 'thief');
    const bodyId = await seedBody(t);
    const activityId = await owner.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());

    await expect(
      thief.as.mutation(api.reports.create, reportArgs(bodyId, activityId)),
    ).rejects.toThrow(/Not your activity/);
  });

  test('a skate cannot be attached to two different reports', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const activityId = await user.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());

    await user.as.mutation(api.reports.create, reportArgs(bodyId, activityId));
    await expect(
      user.as.mutation(api.reports.create, reportArgs(bodyId, activityId)),
    ).rejects.toThrow(/already attached/);
  });

  test('a report without a track is still perfectly valid (D24) and stays source: native', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const reportId = await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0,
      iceTypes: [{ type: 'black_ice' as const }],
      surfaceTags: [],
    });
    const report = await t.run((ctx) => ctx.db.get(reportId));
    expect(report?.source).toBe('native');
    expect(report?.activityId).toBeUndefined();
  });
});

describe('a skate reported on a lake that came onto the map after it was uploaded (D36)', () => {
  const settle = (t: ReturnType<typeof harness>) =>
    t.finishAllScheduledFunctions(() => vi.runAllTimers());
  const post = (
    user: Awaited<ReturnType<typeof seedUser>>,
    waterBodyId: Id<'waterBodies'>,
    activityId: Id<'gpsActivities'>,
  ) =>
    user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId,
      activityId,
      skateStartTime: T0,
      skateEndTime: T0 + 45 * 60_000,
      // The author's own, so nothing looks the weather up.
      conditions: { airTempC: -7, windSpeedKph: 8 },
    });

  test('drawing it is refused, and its report puts the track on that lake’s map', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const activityId = await user.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    expect((await t.run((ctx) => ctx.db.get(activityId)))?.waterBodyId).toBeUndefined();
    const bodyId = await seedBody(t);
    await expect(
      user.as.mutation(api.waterBodies.create, {
        name: 'My Pond',
        type: 'lakePond',
        activityId,
        confirmedNew: true,
      }),
    ).rejects.toMatchObject({ data: { code: 'known_water', waterBodyId: bodyId } });

    await post(user, bodyId, activityId);
    await settle(t);
    const skate = await t.run((ctx) => ctx.db.get(activityId));
    expect(skate?.waterBodyId).toBe(bodyId);
    expect(skate?.waterBodyIds).toBeUndefined();
    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(tracks).toHaveLength(1);
  });

  test('one that ran over two lakes carries both, and draws on the one it was reported on', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    // Most of it on the next lake: the upload's own rule would lead with that one.
    const coordinates = Array.from({ length: 20 }, (_, i) => [0.8 + i * 0.05, 0.8 + i * 0.05]);
    const activityId = await user.as.mutation(
      api.gpsActivities.ingestTrack,
      ingestArgs({ path: { type: 'LineString', coordinates } }),
    );
    const here = await seedBody(t);
    const next = await seedBody(t, { name: 'The next one', offset: 1 });
    await post(user, here, activityId);
    await settle(t);
    const skate = await t.run((ctx) => ctx.db.get(activityId));
    expect(skate?.waterBodyId).toBe(here);
    expect(skate?.waterBodyIds).toEqual([here, next]);
    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: here });
    expect(tracks).toHaveLength(1);
  });

  test('a small pond the prompt offered from between two recorded points draws it too', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    // A point a kilometer, and a pond at the middle, 500 m from the nearest.
    const lngs = Array.from({ length: 12 }, (_, i) => 20 + i * 0.01);
    const activityId = await user.as.mutation(
      api.gpsActivities.ingestTrack,
      ingestArgs({ path: { type: 'LineString', coordinates: lngs.map((lng) => [lng, 20]) } }),
    );
    const theirs = await user.as.mutation(
      api.gpsActivities.ingestTrack,
      ingestArgs({
        idempotencyKey: 'session-2',
        path: { type: 'LineString', coordinates: lngs.map((_, i) => [20.0545 + i * 1e-4, 20]) },
      }),
    );
    const pond = await user.as.mutation(api.waterBodies.create, {
      name: 'Hidden Pond',
      type: 'lakePond',
      activityId: theirs,
      confirmedNew: true,
    });
    const offered = await user.as.query(api.waterBodies.findMatchCandidates, { activityId });
    expect(offered.matches.map((m) => m.waterBodyId)).toEqual([pond]);
    await post(user, pond, activityId);
    await settle(t);
    const skate = await t.run((ctx) => ctx.db.get(activityId));
    expect(skate?.waterBodyId).toBe(pond);
    expect(skate?.waterBodyIds).toBeUndefined();
  });

  test('a report on a lake the track was nowhere near leaves the skate as it was', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const activityId = await user.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    await seedBody(t);
    const elsewhere = await seedBody(t, { name: 'Elsewhere', offset: 5 });
    await post(user, elsewhere, activityId);
    await settle(t);
    expect((await t.run((ctx) => ctx.db.get(activityId)))?.waterBodyId).toBeUndefined();
  });

  test('a track too short to draw a shape from is matched by its points alone', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const still = [
      [0.5, 0.5],
      [0.5, 0.5],
    ];
    const activityId = await user.as.mutation(
      api.gpsActivities.ingestTrack,
      ingestArgs({ path: { type: 'LineString', coordinates: still } }),
    );
    const elsewhere = await seedBody(t, { name: 'Elsewhere', offset: 5 });
    await post(user, elsewhere, activityId);
    await settle(t);
    expect((await t.run((ctx) => ctx.db.get(activityId)))?.waterBodyId).toBeUndefined();
  });

  test('one no report holds, or already matched, or with no track, is left alone', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const activityId = await user.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const bodyId = await seedBody(t);
    const match = () => t.mutation(internal.gpsActivities.matchReportedSkate, { activityId });
    const lakeOf = async () => (await t.run((ctx) => ctx.db.get(activityId)))?.waterBodyId;
    await match();
    expect(await lakeOf()).toBeUndefined();
    await post(user, bodyId, activityId);
    await t.run((ctx) => ctx.db.patch(activityId, { path: undefined }));
    await settle(t);
    expect(await lakeOf()).toBeUndefined();
    const other = await seedBody(t, { name: 'Elsewhere', offset: 5 });
    await t.run((ctx) => ctx.db.patch(activityId, { waterBodyId: other, path: trackPath() }));
    await match();
    expect(await lakeOf()).toBe(other);
  });
});

describe('gpsActivities.getForReport (the report-detail path render)', () => {
  test('returns the linked path to any viewer — publishing the report is the consent (D58)', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const stranger = await seedUser(t, 'stranger');
    const bodyId = await seedBody(t);
    const activityId = await author.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const reportId = await author.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId,
      skateEndTime: T0,
      iceTypes: [{ type: 'black_ice' as const }],
      surfaceTags: [],
    });

    const view = await stranger.as.query(api.gpsActivities.getForReport, { reportId });
    expect(view?.path.type).toBe('LineString');
    expect(view?.path.coordinates.length).toBeGreaterThan(1);
    expect(view?.startTime).toBe(T0);
  });

  test('returns null for a report with no track', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const reportId = await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0,
      iceTypes: [{ type: 'black_ice' as const }],
      surfaceTags: [],
    });
    expect(await user.as.query(api.gpsActivities.getForReport, { reportId })).toBeNull();
  });

  test('a moderation-hidden report does not leak its path to strangers, but the author still sees it', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const stranger = await seedUser(t, 'stranger');
    const bodyId = await seedBody(t);
    const activityId = await author.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const reportId = await author.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId,
      skateEndTime: T0,
      iceTypes: [{ type: 'black_ice' as const }],
      surfaceTags: [],
    });
    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' as const }));

    expect(await stranger.as.query(api.gpsActivities.getForReport, { reportId })).toBeNull();
    expect(await author.as.query(api.gpsActivities.getForReport, { reportId })).not.toBeNull();
  });

  /**
   * The A03 fix. Before it, `showPutIn === false` was honored by the aggregate layer and by the put-in
   * pin list, and silently ignored here — so the one query a stranger actually hits from a report page
   * served the raw path, first and last 150 m included. These four tests are the regression fence.
   */
  describe('put-in clipping (D58 §3, fixed in A03)', () => {
    async function seedWithdrawnPutIn(t: ReturnType<typeof convexTest>) {
      const author = await seedUser(t, 'author');
      const bodyId = await seedBody(t);
      const activityId = await author.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
      const reportId = await author.as.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: bodyId,
        activityId,
        skateEndTime: T0,
        iceTypes: [{ type: 'black_ice' as const }],
        surfaceTags: [],
        showPutIn: false,
      });
      const full = await t.run(async (ctx) => (await ctx.db.get(activityId))?.path);
      return { author, reportId, fullCoords: (full as { coordinates: number[][] }).coordinates };
    }

    test('a stranger gets the ends trimmed when the author withheld their put-in', async () => {
      const t = harness();
      const { reportId, fullCoords } = await seedWithdrawnPutIn(t);
      const stranger = await seedUser(t, 'stranger');

      const view = await stranger.as.query(api.gpsActivities.getForReport, { reportId });
      expect(view?.clipped).toBe(true);
      expect(view?.path.coordinates.length).toBeLessThan(fullCoords.length);
      // The specific thing being protected: neither real endpoint survives.
      expect(view?.path.coordinates[0]).not.toEqual(fullCoords[0]);
      expect(view?.path.coordinates.at(-1)).not.toEqual(fullCoords.at(-1));
    });

    test('a signed-out viewer is clipped too — the leak was not auth-gated', async () => {
      const t = harness();
      const { reportId, fullCoords } = await seedWithdrawnPutIn(t);

      const view = await t.withIdentity(READER).query(api.gpsActivities.getForReport, { reportId });
      expect(view?.clipped).toBe(true);
      expect(view?.path.coordinates.length).toBeLessThan(fullCoords.length);
    });

    test('the author and moderators still get their whole line back', async () => {
      const t = harness();
      const { author, reportId, fullCoords } = await seedWithdrawnPutIn(t);
      const mod = await seedUser(t, 'mod', { role: 'moderator' });

      for (const viewer of [author, mod]) {
        const view = await viewer.as.query(api.gpsActivities.getForReport, { reportId });
        expect(view?.clipped).toBe(false);
        expect(view?.path.coordinates).toEqual(fullCoords);
      }
    });

    test('sharing the put-in leaves the path whole for everyone (and so does never being asked)', async () => {
      const t = harness();
      const author = await seedUser(t, 'author');
      const stranger = await seedUser(t, 'stranger');
      const bodyId = await seedBody(t);

      for (const [key, showPutIn] of [
        ['shared', true],
        ['unset', undefined],
      ] as const) {
        const activityId = await author.as.mutation(
          api.gpsActivities.ingestTrack,
          ingestArgs({ idempotencyKey: `putin-${key}` }),
        );
        const reportId = await author.as.mutation(api.reports.create, {
          ...OBSERVED,
          waterBodyId: bodyId,
          activityId,
          skateEndTime: T0,
          iceTypes: [{ type: 'black_ice' as const }],
          surfaceTags: [],
          ...(showPutIn !== undefined ? { showPutIn } : {}),
        });
        const view = await stranger.as.query(api.gpsActivities.getForReport, { reportId });
        expect(view?.clipped).toBe(false);
        expect(view?.path.coordinates.length).toBe(trackPath().coordinates.length);
      }
    });
  });
});

describe('gpsActivities.listMine (owner-scoped by construction)', () => {
  test('returns only the signed-in user’s own skates', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const them = await seedUser(t, 'them');
    await seedBody(t);
    await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs({ idempotencyKey: 'mine' }));
    await them.as.mutation(api.gpsActivities.ingestTrack, ingestArgs({ idempotencyKey: 'theirs' }));

    const mine = await me.as.query(api.gpsActivities.listMine, {});
    expect(mine).toHaveLength(1);
    expect(mine[0]?.waterBodyName).toBe('Shelburne Pond');
  });

  test('returns nothing when signed out', async () => {
    const t = harness();
    expect(await t.query(api.gpsActivities.listMine, {})).toEqual([]);
  });
});

describe('gpsActivities.setPromptState', () => {
  test('the owner can advance the prompt lifecycle; a stranger cannot touch it', async () => {
    const t = harness();
    const owner = await seedUser(t, 'owner');
    const stranger = await seedUser(t, 'stranger');
    await seedBody(t);
    const activityId = await owner.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());

    await owner.as.mutation(api.gpsActivities.setPromptState, {
      activityId,
      promptState: 'dismissed',
    });
    expect(await t.run((ctx) => ctx.db.get(activityId))).toMatchObject({
      promptState: 'dismissed',
    });

    await expect(
      stranger.as.mutation(api.gpsActivities.setPromptState, {
        activityId,
        promptState: 'converted',
      }),
    ).rejects.toThrow(/Not your activity/);
  });
});

describe('gpsActivities.listTracksForBody — the D58 privacy chain', () => {
  /** Record a skate, file a report on it, and return both ids. */
  async function skateAndReport(
    user: {
      id: Id<'profiles'>;
      as: ReturnType<typeof convexTest>['withIdentity'] extends (...a: never[]) => infer R
        ? R
        : never;
    },
    bodyId: Id<'waterBodies'>,
    over: { key?: string; showPutIn?: boolean; skateEndTime?: number } = {},
  ) {
    const activityId = await user.as.mutation(
      api.gpsActivities.ingestTrack,
      ingestArgs({ idempotencyKey: over.key ?? 'session-1' }),
    );
    const reportId = await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId,
      // Defaults to "just now" — a minute before the pinned clock, two hours after the track it
      // belongs to — so the freshness assertions read a live value rather than the D59 floor.
      skateEndTime: over.skateEndTime ?? Date.now() - 60_000,
      iceTypes: [{ type: 'black_ice' as const }],
      surfaceTags: [],
      ...(over.showPutIn !== undefined ? { showPutIn: over.showPutIn } : {}),
    });
    return { activityId, reportId };
  }

  test('a superseded copy draws when its winner cannot — the winner’s report was hidden (PR #53 review)', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    // Two copies of one skate, both reported from: the sweep supersedes the watch copy and its
    // link stays (the phone copy has a report of its own). Then the phone copy's report is hidden.
    const { activityId: phoneId, reportId: phoneReport } = await skateAndReport(me, bodyId);
    const watchId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'garmin',
        providerActivityId: 'garmin-hidden',
        sportType: 'IceSkate',
        startTime: T0 + 2 * 60_000,
        endTime: T0 + 44 * 60_000,
        path: trackPath(),
        waterBodyId: bodyId,
        promptState: 'converted',
        detectedAt: Date.now(),
        supersededByActivityId: phoneId,
      }),
    );
    const watchReport = await t.run((ctx) => ctx.db.get(phoneReport));
    if (!watchReport) throw new Error('unreachable');
    const watchReportId = await t.run((ctx) => {
      const { _id, _creationTime, ...rest } = watchReport;
      return ctx.db.insert('reports', { ...rest, activityId: watchId });
    });
    await t.run((ctx) => ctx.db.patch(watchId, { linkedReportId: watchReportId }));

    // Winner drawable: the skate draws once, from the winner.
    let { tracks } = await me.as.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
    });
    expect(tracks.map((tr) => tr.activityId)).toEqual([phoneId]);

    // Winner's report hidden: the winner fails its own gate, so the loser — still a visible,
    // published track — is the copy that draws. Neither would have been the wrong answer.
    await t.run((ctx) => ctx.db.patch(phoneReport, { moderationStatus: 'hidden' }));
    ({ tracks } = await me.as.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId }));
    expect(tracks.map((tr) => tr.activityId)).toEqual([watchId]);
  });

  test('a supersession chain yields to the terminal winner, not the next hop — one skate, once (PR #53 review)', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    // Tick 1: a reported apple_health copy (A) lost to a path-less garmin stub (B) — the link
    // couldn't move, so A kept it. Tick 2: the native recording (C) arrived and out-ranked B.
    // C is reported from too. The chain is A → B → C; B can't draw, C can.
    const { activityId: cId } = await skateAndReport(me, bodyId, { key: 'c' });
    const bId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'garmin',
        providerActivityId: 'garmin-stub',
        sportType: 'IceSkate',
        startTime: T0 + 60_000,
        endTime: T0 + 44 * 60_000,
        waterBodyId: bodyId,
        promptState: 'dismissed',
        detectedAt: Date.now(),
        supersededByActivityId: cId,
      }),
    );
    const aId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'apple_health',
        providerActivityId: 'health-1',
        sportType: 'IceSkate',
        startTime: T0 + 2 * 60_000,
        endTime: T0 + 43 * 60_000,
        path: trackPath(),
        waterBodyId: bodyId,
        promptState: 'converted',
        detectedAt: Date.now(),
        supersededByActivityId: bId,
      }),
    );
    const cReport = await t.run(async (ctx) => (await ctx.db.query('reports').first()) ?? null);
    if (!cReport) throw new Error('unreachable');
    const aReportId = await t.run((ctx) => {
      const { _id, _creationTime, ...rest } = cReport;
      return ctx.db.insert('reports', { ...rest, activityId: aId });
    });
    await t.run((ctx) => ctx.db.patch(aId, { linkedReportId: aReportId }));

    // One hop would see only B (undrawable) and let A draw beside C. The chain says: C draws.
    let { tracks } = await me.as.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
    });
    expect(tracks.map((tr) => tr.activityId)).toEqual([cId]);

    // And when C can't draw either, A — the only drawable copy left — does.
    await t.run((ctx) => ctx.db.patch(cReport._id, { moderationStatus: 'hidden' }));
    ({ tracks } = await me.as.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId }));
    expect(tracks.map((tr) => tr.activityId)).toEqual([aId]);
  });

  test('undrawable rows at the top of the index do not spend the limit — the scan fills past them (PR #53 review)', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    // Three published tracks, oldest first…
    const a = await skateAndReport(me, bodyId, { key: 'a' });
    await t.run((ctx) => ctx.db.patch(a.activityId, { startTime: T0 - 3 * HOUR }));
    const b = await skateAndReport(me, bodyId, { key: 'b' });
    await t.run((ctx) => ctx.db.patch(b.activityId, { startTime: T0 - 2 * HOUR }));
    const c = await skateAndReport(me, bodyId, { key: 'c' });
    await t.run((ctx) => ctx.db.patch(c.activityId, { startTime: T0 - 1 * HOUR }));
    // …and four newer rows that cannot draw: unlinked recordings, which the old `take(limit + 1)`
    // let fill the window before any track was reached.
    await t.run(async (ctx) => {
      for (let i = 0; i < 4; i++) {
        await ctx.db.insert('gpsActivities', {
          userId: me.id,
          provider: 'native',
          providerActivityId: `unreported-${i}`,
          sportType: 'IceSkate',
          startTime: T0 + i * 60_000,
          endTime: T0 + 45 * 60_000,
          path: trackPath(),
          waterBodyId: bodyId,
          promptState: 'pending',
          detectedAt: Date.now(),
        });
      }
    });
    // A limit of two yields the two newest *drawable* tracks and says there is more.
    const two = await me.as.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
      limit: 2,
    });
    expect(two.tracks.map((tr) => tr.activityId)).toEqual([c.activityId, b.activityId]);
    expect(two.truncated).toBe(1);
    // A limit of three yields all three and says so.
    const three = await me.as.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
      limit: 3,
    });
    expect(three.tracks).toHaveLength(3);
    expect(three.truncated).toBe(0);
  });

  test('a single public track renders — there is deliberately NO contributor-count gate (D58)', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    await skateAndReport(user, bodyId);

    const { tracks, truncated } = await t.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
    });
    expect(tracks).toHaveLength(1);
    expect(truncated).toBe(0);
    expect(tracks[0]?.path.type).toBe('LineString');
    // Freshly skated ⇒ near-full opacity, and never above 1.
    expect(tracks[0]?.opacity).toBeGreaterThan(0.5);
    expect(tracks[0]?.opacity).toBeLessThanOrEqual(1);
  });

  test('only the last ten days count: a skate just inside draws, one just outside is never read (D488)', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const inside = await skateAndReport(user, bodyId, { key: 'inside' });
    const outside = await skateAndReport(user, bodyId, { key: 'outside' });
    const windowMs = TRACK_LAYER.windowDays * DAY;
    await t.run(async (ctx) => {
      await ctx.db.patch(inside.activityId, { startTime: Date.now() - windowMs + 1 });
      await ctx.db.patch(outside.activityId, { startTime: Date.now() - windowMs });
    });

    const { tracks, truncated } = await t.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
    });
    expect(tracks.map((tr) => tr.activityId)).toEqual([inside.activityId]);
    expect(truncated).toBe(0);
    // At the very edge it counts for almost nothing, never for less than nothing.
    expect(tracks[0]?.opacity).toBeGreaterThanOrEqual(0);
    expect(tracks[0]?.opacity).toBeLessThan(0.01);
  });

  test('a skate counts by its own age: in full for two days, half at six, whatever its report says (D488)', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const fresh = await skateAndReport(user, bodyId, { key: 'fresh' });
    const older = await skateAndReport(user, bodyId, { key: 'older' });
    const sixDaysAgo = Date.now() - 6 * DAY;
    await t.run(async (ctx) => {
      await ctx.db.patch(older.activityId, { startTime: sixDaysAgo });
      // The report's own age no longer moves its path: the layer asks where people went lately.
      await ctx.db.patch(fresh.reportId, { skateEndTime: Date.now() - 300 * DAY });
    });

    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    const byId = new Map(tracks.map((tr) => [tr.activityId, tr]));
    expect(byId.get(fresh.activityId)?.opacity).toBe(1);
    expect(byId.get(older.activityId)?.opacity).toBeCloseTo(0.5);
    // The clock goes out with it, so a map can weigh the skate at its own time.
    expect(byId.get(older.activityId)?.startTime).toBe(sixDaysAgo);
    expect(byId.get(fresh.activityId)?.startTime).toBe(T0);
  });

  test('a skate’s start goes out to the hour, not the minute, and its weight is on that hour (D488)', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const { activityId } = await skateAndReport(user, bodyId);
    const exact = Date.now() - 3 * DAY - 37 * 60_000 - 12_345;
    await t.run((ctx) => ctx.db.patch(activityId, { startTime: exact }));
    expect(exact % HOUR).not.toBe(0);

    // Signed out, the way any caller can ask.
    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    const published = Math.floor(exact / HOUR) * HOUR;
    expect(tracks[0]?.startTime).toBe(published);
    expect(tracks[0]?.opacity).toBeCloseTo(trackRecencyWeight(published, Date.now()), 6);
  });

  test('a start dated past the hour of clock skew is never read: it would count in full for months', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const skewed = await skateAndReport(user, bodyId, { key: 'skewed' });
    const future = await skateAndReport(user, bodyId, { key: 'future' });
    await t.run(async (ctx) => {
      await ctx.db.patch(skewed.activityId, {
        startTime: Date.now() + SKATE_TIME_FUTURE_TOLERANCE_MS - 60_000,
      });
      await ctx.db.patch(future.activityId, {
        startTime: Date.now() + SKATE_TIME_FUTURE_TOLERANCE_MS + 60_000,
      });
    });

    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(tracks.map((tr) => tr.activityId)).toEqual([skewed.activityId]);
  });

  test('a run of future-dated starts never spends the scan: the real skates under them still draw', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const real = await skateAndReport(user, bodyId, { key: 'real' });
    // More future rows than the scan may read, all newer than the real skate in the index.
    await t.run(async (ctx) => {
      for (let i = 0; i < 2 * 200 + 5; i++) {
        await ctx.db.insert('gpsActivities', {
          userId: user.id,
          provider: 'native',
          providerActivityId: `future-${i}`,
          sportType: 'IceSkate',
          startTime: Date.now() + 30 * DAY + i,
          endTime: Date.now() + 30 * DAY + i + 60_000,
          path: trackPath(),
          waterBodyId: bodyId,
          promptState: 'pending',
          detectedAt: Date.now(),
        });
      }
    });
    const { tracks, truncated } = await t.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
    });
    expect(tracks.map((tr) => tr.activityId)).toEqual([real.activityId]);
    expect(truncated).toBe(0);
  });

  test('the window stays inside this season: a late-June skate is last season’s on July 3 (D63, D488)', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const { activityId } = await skateAndReport(user, bodyId);
    const boundary = seasonStartMs(seasonOf(Date.now()) + 1);
    await t.run((ctx) => ctx.db.patch(activityId, { startTime: boundary - DAY }));
    vi.setSystemTime(boundary + 2 * DAY);

    const current = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(current.tracks).toEqual([]);
    // It is the season boundary that keeps it off, not its age: under its own season it draws.
    const own = await t.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
      season: seasonOf(boundary - DAY),
    });
    expect(own.tracks.map((tr) => tr.activityId)).toEqual([activityId]);
  });

  test('a past season answers with no paths at all — its skates are long out of the window (D488)', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const { activityId } = await skateAndReport(user, bodyId);
    const lastSeason = seasonStartMs(seasonOf(Date.now())) - DAY;
    await t.run((ctx) => ctx.db.patch(activityId, { startTime: lastSeason }));

    const current = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(current.tracks).toEqual([]);
    const past = await t.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
      season: seasonOf(Date.now()) - 1,
    });
    expect(past).toEqual({ tracks: [], truncated: 0, makers: [] });
  });

  test('an older phone’s call is still answered, in the shape it draws lines from (D488)', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    await skateAndReport(user, bodyId, { showPutIn: false });

    // The two calls an installed build makes: the lake alone, and the lake with this season.
    const plain = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    const seasoned = await t.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
      season: seasonOf(Date.now()),
    });
    expect(seasoned).toEqual(plain);
    expect(plain.truncated).toBe(0);
    const [track] = plain.tracks;
    expect(track?.path.type).toBe('LineString');
    expect(track?.path.coordinates.length).toBeGreaterThan(1);
    expect(typeof track?.opacity).toBe('number');
    expect(track?.opacity).toBeGreaterThan(0);
    expect(track?.opacity).toBeLessThanOrEqual(1);
    // And the privacy gates still hold for it: its report withheld the put-in, so it is clipped.
    expect(track?.clipped).toBe(true);
  });

  test('a skate past the window is never read, even with every gate open', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const { activityId } = await skateAndReport(user, bodyId, { showPutIn: true });
    await t.run((ctx) => ctx.db.patch(activityId, { startTime: Date.now() - 30 * DAY }));
    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(tracks).toEqual([]);
  });

  test('an UNLINKED recording never aggregates — publishing the report IS the consent', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    await user.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());

    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(tracks).toEqual([]);
  });

  test("a minor's recording can never reach the layer — by construction, not by an age check", async () => {
    const t = harness();
    const minor = await seedUser(t, 'teen', { dateOfBirth: MINOR_DOB });
    const bodyId = await seedBody(t);
    await minor.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    // The minor cannot file the report the track would need to aggregate (D41)...
    await expect(
      minor.as.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: bodyId,
        skateEndTime: T0,
        iceTypes: [{ type: 'black_ice' as const }],
        surfaceTags: [],
      }),
    ).rejects.toThrow(/under 18/i);
    // ...so the layer is empty without anything having to check an age.
    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(tracks).toEqual([]);
  });

  test('a hidden report takes its track off the map with it', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const { reportId } = await skateAndReport(user, bodyId);

    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' as const }));
    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(tracks).toEqual([]);
  });

  test('withholding the put-in clips both ends — a skate from a back yard cannot point at the house', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const { activityId } = await skateAndReport(user, bodyId, { showPutIn: false });

    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.clipped).toBe(true);

    const stored = await t.run((ctx) => ctx.db.get(activityId));
    const full = (stored?.path as { coordinates: number[][] } | undefined)?.coordinates ?? [];
    const drawn = tracks[0]?.path.coordinates as number[][];
    expect(drawn.length).toBeLessThan(full.length);
    expect(drawn[0]).not.toEqual(full[0]);
    expect(drawn.at(-1)).not.toEqual(full.at(-1));
  });

  test('sharing the put-in leaves the path whole — it is a declared public access point', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const { activityId } = await skateAndReport(user, bodyId, { showPutIn: true });

    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(tracks[0]?.clipped).toBe(false);
    const stored = await t.run((ctx) => ctx.db.get(activityId));
    const full = (stored?.path as { coordinates: number[][] } | undefined)?.coordinates ?? [];
    expect(tracks[0]?.path.coordinates).toHaveLength(full.length);
  });

  test('the global opt-out drops a person’s tracks RETROACTIVELY (D58)', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    await skateAndReport(user, bodyId);

    expect(
      (await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId })).tracks,
    ).toHaveLength(1);

    // Flipping the person-level preference removes the track they already contributed — which is the
    // whole reason the flag lives on the profile rather than on each activity.
    await t.run((ctx) => ctx.db.patch(user.id, { excludeTracksFromAggregate: true }));
    expect(
      (await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId })).tracks,
    ).toEqual([]);
  });

  test('returns nothing for a removed body — a takedown reaches the tracks too', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    await skateAndReport(user, bodyId);
    await t.run((ctx) => patchBody(ctx, bodyId, { removedAt: Date.now() }));

    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(tracks).toEqual([]);
  });

  test('still returns tracks for a dormant body — its history is why it may come back (A07b)', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    await skateAndReport(user, bodyId);
    await t.run((ctx) =>
      patchBody(ctx, bodyId, { dormant: { since: Date.now(), reason: 'inactive' } }),
    );

    const { tracks } = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(tracks).toHaveLength(1);
  });

  test('names the watch makers among the drawn skates, never which skate is whose (B09 §6.4)', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    const bodyId = await seedBody(t);
    const { activityId } = await skateAndReport(user, bodyId);
    await skateAndReport(user, bodyId, { key: 'session-2' });
    const before = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(before.makers).toEqual([]);
    // One of the two came from a watch (as a posted watch skate stays, with its device).
    await t.run((ctx) => ctx.db.patch(activityId, { provider: 'garmin', deviceModel: 'fēnix 8' }));
    const after = await t.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId });
    expect(after.makers).toEqual(['garmin']);
    expect(after.tracks).toHaveLength(2);
    for (const track of after.tracks) {
      expect(Object.keys(track).sort()).toEqual([
        'activityId',
        'clipped',
        'opacity',
        'path',
        'startTime',
      ]);
    }
  });
});

// ── The activity_detected sweep (A08 §2.4 + §2.4a) ────────────────────────────────────────────────────

/** Make every queued notification due and flush it — the settle window (A08 / D169), fast-forwarded. */
async function flushAllDue(t: ReturnType<typeof convexTest>) {
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query('notificationQueue').collect()) {
      await ctx.db.patch(row._id, { flushAfter: Date.now() - 1 });
    }
  });
  await t.mutation(internal.notifications.flushNotificationQueue, {});
  return t.run((ctx) => ctx.db.query('notifications').collect());
}

const HOUR = 60 * 60 * 1000;

describe('gpsActivities.sweepUnpromptedActivities', () => {
  test('asks once about a skate left pending past the delay, and never again', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    const activityId = await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());

    // Too soon: the recorder's own prompt and the offline flush get first go.
    const early = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 1 * HOUR,
    });
    expect(early).toMatchObject({ prompted: 0 });

    const late = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 4 * HOUR,
    });
    expect(late).toMatchObject({ prompted: 1, superseded: 0 });
    expect((await t.run((ctx) => ctx.db.get(activityId)))?.promptState).toBe('prompted');

    const notes = await flushAllDue(t);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      userId: me.id,
      type: 'activity_detected',
      payload: { kind: 'activity', activityId, waterBodyId: bodyId, startTime: T0 },
    });
    // The row left the `pending` range, so a second tick has nothing to do.
    const again = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 5 * HOUR,
    });
    expect(again).toMatchObject({ prompted: 0 });
  });

  test('a skate converted or dismissed before the flush is dropped at flush, not delivered', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    await seedBody(t);
    const activityId = await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 4 * HOUR,
    });
    await me.as.mutation(api.gpsActivities.setPromptState, {
      activityId,
      promptState: 'dismissed',
    });
    expect(await flushAllDue(t)).toHaveLength(0);
  });

  test('respects the activityDetected toggle', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    await seedBody(t);
    await me.as.mutation(api.profiles.setNotificationPrefs, { prefs: { activityDetected: false } });
    await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const res = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 4 * HOUR,
    });
    // Still flipped to `prompted` (it has been considered), but nothing queued.
    expect(res).toMatchObject({ prompted: 1 });
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(0);
  });

  test('mineByIds: when their own skates were and where, one set aside too, and nobody else’s', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const other = await seedUser(t, 'other');
    const bodyId = await seedBody(t);
    const mine = await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const theirs = await other.as.mutation(
      api.gpsActivities.ingestTrack,
      ingestArgs({ idempotencyKey: 'theirs' }),
    );
    await t.run((ctx) => ctx.db.patch(mine, { supersededByActivityId: theirs }));
    const ask = (who: typeof me.as) =>
      who.query(api.gpsActivities.mineByIds, { activityIds: [mine, theirs] });
    expect(await me.as.query(api.gpsActivities.listMine, {})).toEqual([]);
    const row = await t.run((ctx) => ctx.db.get(mine));
    expect(await ask(me.as)).toEqual([
      {
        activityId: mine,
        startTime: row?.startTime,
        endTime: row?.endTime,
        waterBodyId: bodyId,
        waterBodyIds: undefined,
      },
    ]);
    expect(await ask(t.withIdentity({ subject: 'nobody' }) as typeof me.as)).toEqual([]);
  });

  test('two sources of one skate: the copy on a report keeps it, and the better recording is set aside under it (D513)', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    // A watch copy of the same session, ingested an hour later with slightly trimmed times — the
    // shape a second provider will produce. Inserted directly: no adapter exists yet (that's the
    // point of settling the rule now).
    const phoneId = await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const watchId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'coros',
        providerActivityId: 'coros-1',
        sportType: 'IceSkate',
        startTime: T0 + 3 * 60_000,
        endTime: T0 + 44 * 60_000,
        path: trackPath(),
        waterBodyId: bodyId,
        promptState: 'pending',
        detectedAt: Date.now() + 1 * HOUR,
      }),
    );
    // The watch copy is the one its author reported from.
    const reportId = await me.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0 + 44 * 60_000,
      iceTypes: ['black_ice'],
      activityId: watchId,
    });

    const res = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 4 * HOUR,
    });
    expect(res).toMatchObject({ prompted: 0, superseded: 1 });
    const phone = await t.run((ctx) => ctx.db.get(phoneId));
    const watch = await t.run((ctx) => ctx.db.get(watchId));
    // The report's track is its author's choice: our own recording would have won the ladder.
    expect(watch?.supersededByActivityId).toBeUndefined();
    expect(watch?.linkedReportId).toBe(reportId);
    expect(watch?.promptState).toBe('converted');
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.activityId).toBe(watchId);
    expect(phone?.supersededByActivityId).toBe(watchId);
    expect(phone?.promptState).toBe('dismissed');
    expect(phone?.linkedReportId).toBeUndefined();
    const { tracks } = await me.as.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
    });
    expect(tracks.map((tr) => tr.activityId)).toEqual([watchId]);
    // No prompt: the skate is already reported. And the list shows one skate, not two.
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(0);
    expect(await me.as.query(api.gpsActivities.listMine, {})).toHaveLength(1);
    expect(
      (await me.as.query(api.gpsActivities.listMine, { limit: 1 })).map((a) => a.activityId),
    ).toEqual([watchId]);
  });

  test('a copy that was already asked about settles the skate — the late-arriving winner is not asked again', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    // The watch synced first and was prompted on an earlier tick; the phone's copy flushes from the
    // offline queue a day later. Same skate, and the person has already been asked once.
    await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'garmin',
        providerActivityId: 'garmin-2',
        sportType: 'IceSkate',
        startTime: T0 + 2 * 60_000,
        endTime: T0 + 40 * 60_000,
        waterBodyId: bodyId,
        promptState: 'prompted',
        detectedAt: Date.now() - 20 * HOUR,
      }),
    );
    const phoneId = await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const res = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 4 * HOUR,
    });
    expect(res).toMatchObject({ prompted: 0, superseded: 1 });
    // The winner inherits the answer and leaves the `pending` range; nothing is queued.
    expect((await t.run((ctx) => ctx.db.get(phoneId)))?.promptState).toBe('prompted');
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(0);
  });

  test('an already-prompted copy buried under later syncs is still found — the window is by start time, not insertion (PR #53 review)', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    // The watch copy was prompted on an earlier tick…
    await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'garmin',
        providerActivityId: 'garmin-old',
        sportType: 'IceSkate',
        startTime: T0 + 2 * 60_000,
        endTime: T0 + 40 * 60_000,
        waterBodyId: bodyId,
        promptState: 'prompted',
        detectedAt: Date.now() - 20 * HOUR,
      }),
    );
    // …then sixty *later* skates synced (a season's backlog), all settled, all inserted after it.
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert('gpsActivities', {
          userId: me.id,
          provider: 'gpx',
          providerActivityId: `garmin-later-${i}`,
          sportType: 'IceSkate',
          startTime: T0 + (i + 2) * 24 * HOUR,
          endTime: T0 + (i + 2) * 24 * HOUR + 30 * 60_000,
          waterBodyId: bodyId,
          promptState: 'dismissed',
          detectedAt: Date.now() - 10 * HOUR,
        });
      }
    });
    // Now the phone's copy of the *old* skate flushes from the offline queue.
    const phoneId = await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const res = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 4 * HOUR,
    });
    // The prompted copy is far outside "the fifty most recently inserted", but inside ±10 minutes
    // of the due row's start — which is the only set that can contain the same skate.
    expect(res).toMatchObject({ prompted: 0, superseded: 1 });
    expect((await t.run((ctx) => ctx.db.get(phoneId)))?.promptState).toBe('prompted');
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(0);
  });

  test('when two copies were both reported from, the loser keeps its report but the aggregate layer draws the skate once (PR #53 review)', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    const phoneId = await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const watchId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'coros',
        providerActivityId: 'coros-1',
        sportType: 'IceSkate',
        startTime: T0 + 3 * 60_000,
        endTime: T0 + 44 * 60_000,
        path: trackPath(),
        waterBodyId: bodyId,
        promptState: 'pending',
        detectedAt: Date.now(),
      }),
    );
    // A report from each copy — the one case the link cannot move. Both are `converted` now, so
    // neither is due; a third, unreported copy of the same session coming due is what brings the
    // pair into a dedup.
    const phoneReport = await me.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0 + 45 * 60_000,
      iceTypes: ['black_ice'],
      activityId: phoneId,
    });
    const watchReport = await me.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0 + 44 * 60_000,
      iceTypes: ['black_ice'],
      activityId: watchId,
    });
    const stravaId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'strava',
        providerActivityId: 'strava-1',
        sportType: 'IceSkate',
        startTime: T0 + 1 * 60_000,
        endTime: T0 + 43 * 60_000,
        waterBodyId: bodyId,
        promptState: 'pending',
        detectedAt: Date.now() - 5 * HOUR,
      }),
    );
    const res = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 1 * HOUR,
    });
    expect(res).toMatchObject({ prompted: 0, superseded: 2 });
    const watch = await t.run((ctx) => ctx.db.get(watchId));
    expect(watch?.supersededByActivityId).toBe(phoneId);
    expect((await t.run((ctx) => ctx.db.get(stravaId)))?.promptState).toBe('dismissed');
    // The loser is still a reported skate: link intact, `converted`, its report still shows its path.
    expect(watch?.linkedReportId).toBe(watchReport);
    expect(watch?.promptState).toBe('converted');
    expect((await t.run((ctx) => ctx.db.get(phoneId)))?.linkedReportId).toBe(phoneReport);
    expect(
      (await me.as.query(api.gpsActivities.getForReport, { reportId: watchReport }))?.activityId,
    ).toBe(watchId);
    // But the lake draws the skate once — the superseded copy is skipped, not merely de-prioritized.
    const { tracks } = await me.as.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
    });
    expect(tracks.map((tr) => tr.activityId)).toEqual([phoneId]);
  });

  test('an inherited answer reaches a winner that is not yet due — it is not lost with the loser', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    // Three copies of one skate. The watch copy was asked about on an earlier tick; a Strava copy
    // of the same session is `pending` and due; the phone copy has just flushed and is not due
    // for hours. The Strava copy coming due is what brings the trio into one dedup — and the phone
    // copy wins it while still not due. (A due row reads only its own start-time window, so an
    // *unrelated* due skate no longer pulls this pair in early; the pair waits for one of its own
    // copies to come due, which is the tick this test drives.)
    await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'garmin',
        providerActivityId: 'garmin-3',
        sportType: 'IceSkate',
        startTime: T0 + 2 * 60_000,
        endTime: T0 + 40 * 60_000,
        waterBodyId: bodyId,
        promptState: 'prompted',
        detectedAt: Date.now() - 20 * HOUR,
      }),
    );
    const stravaId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'strava',
        providerActivityId: 'strava-3',
        sportType: 'IceSkate',
        startTime: T0 + 1 * 60_000,
        endTime: T0 + 42 * 60_000,
        waterBodyId: bodyId,
        promptState: 'pending',
        detectedAt: Date.now() - 5 * HOUR,
      }),
    );
    const phoneId = await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());

    // Tick 1: only the Strava copy is due. The trio is deduped now; the phone copy wins, inherits
    // the watch copy's answer, and is not asked — even though it is not due yet.
    const first = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 1 * HOUR,
    });
    expect(first).toMatchObject({ prompted: 0, superseded: 2 });
    expect((await t.run((ctx) => ctx.db.get(stravaId)))?.supersededByActivityId).toBe(phoneId);
    // The winner carries the loser's answer from this tick, not from a later one — by then the
    // loser is superseded and out of the candidate set, so the answer would be gone.
    expect((await t.run((ctx) => ctx.db.get(phoneId)))?.promptState).toBe('prompted');

    // Tick 2: the phone copy would be due, but it already left the `pending` range. Nothing is asked.
    const second = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 4 * HOUR,
    });
    expect(second).toMatchObject({ scanned: 0, prompted: 0, superseded: 0 });
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(0);
  });

  test('a superseded row put back to pending leaves the range on the next tick rather than wedging it', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    const phoneId = await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const watchId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'coros',
        providerActivityId: 'coros-4',
        sportType: 'IceSkate',
        startTime: T0 + 3 * 60_000,
        endTime: T0 + 44 * 60_000,
        waterBodyId: bodyId,
        promptState: 'pending',
        detectedAt: Date.now(),
      }),
    );
    await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 4 * HOUR,
    });
    expect((await t.run((ctx) => ctx.db.get(watchId)))?.supersededByActivityId).toBe(phoneId);
    // `setPromptState` accepts any state; a client can hand a loser back to `pending`.
    await me.as.mutation(api.gpsActivities.setPromptState, {
      activityId: watchId,
      promptState: 'pending',
    });
    const res = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 8 * HOUR,
    });
    expect(res).toMatchObject({ scanned: 1, prompted: 0 });
    expect((await t.run((ctx) => ctx.db.get(watchId)))?.promptState).toBe('dismissed');
    // …and the tick after that has nothing left to read.
    const again = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 9 * HOUR,
    });
    expect(again).toMatchObject({ scanned: 0 });
  });

  test('a minor is never nudged to file a report they cannot post (D41)', async () => {
    const t = harness();
    const kid = await seedUser(t, 'kid', { dateOfBirth: MINOR_DOB });
    await seedBody(t);
    const activityId = await kid.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const res = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 4 * HOUR,
    });
    // Considered (so it isn't re-scanned every hour), but no "Add a report?" for an action
    // `reports.create` would refuse.
    expect(res).toMatchObject({ prompted: 1 });
    expect((await t.run((ctx) => ctx.db.get(activityId)))?.promptState).toBe('prompted');
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(0);
  });

  test('a report filed from a copy the sweep has since set aside keeps that copy, and the winner goes under it (D513)', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    const phoneId = await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const watchId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'coros',
        providerActivityId: 'coros-5',
        sportType: 'IceSkate',
        startTime: T0 + 3 * 60_000,
        endTime: T0 + 44 * 60_000,
        path: trackPath(),
        waterBodyId: bodyId,
        promptState: 'pending',
        detectedAt: Date.now(),
      }),
    );
    // The report form was opened from the watch copy, then the hourly sweep ran before it was sent.
    await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 4 * HOUR,
    });
    expect((await t.run((ctx) => ctx.db.get(watchId)))?.supersededByActivityId).toBe(phoneId);
    const reportId = await me.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0 + 44 * 60_000,
      iceTypes: ['black_ice'],
      activityId: watchId,
    });
    // The author's track is the report's, and it stands for the skate now.
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.activityId).toBe(watchId);
    const watch = await t.run((ctx) => ctx.db.get(watchId));
    expect(watch?.linkedReportId).toBe(reportId);
    expect(watch?.promptState).toBe('converted');
    expect(watch?.supersededByActivityId).toBeUndefined();
    const phone = await t.run((ctx) => ctx.db.get(phoneId));
    expect(phone?.linkedReportId).toBeUndefined();
    expect(phone?.supersededByActivityId).toBe(watchId);
    expect(phone?.promptState).toBe('dismissed');
    // The lake draws the skate from it, the list shows one skate, and no later tick asks about it.
    const { tracks } = await me.as.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
    });
    expect(tracks.map((tr) => tr.activityId)).toEqual([watchId]);
    expect((await me.as.query(api.gpsActivities.getForReport, { reportId }))?.activityId).toBe(
      watchId,
    );
    expect(
      (await me.as.query(api.gpsActivities.listMine, {})).map((row) => row.activityId),
    ).toEqual([watchId]);
    expect(
      await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
        now: Date.now() + 8 * HOUR,
      }),
    ).toMatchObject({ prompted: 0, superseded: 0 });
  });

  test('a copy set aside under one with its own report, or with no path, keeps its own report too', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    const phoneId = await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
    const watchId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'coros',
        providerActivityId: 'coros-6',
        sportType: 'IceSkate',
        startTime: T0 + 3 * 60_000,
        endTime: T0 + 44 * 60_000,
        path: trackPath(),
        waterBodyId: bodyId,
        promptState: 'pending',
        detectedAt: Date.now(),
      }),
    );
    await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 4 * HOUR,
    });
    // The winner gets its own report first…
    const phoneReport = await me.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0 + 45 * 60_000,
      iceTypes: ['black_ice'],
      activityId: phoneId,
    });
    // …then a report is filed from the (superseded) watch copy. Not refused: it links the watch copy
    // itself, the state the sweep leaves when both copies were reported from.
    const watchReport = await me.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0 + 44 * 60_000,
      iceTypes: ['black_ice'],
      activityId: watchId,
    });
    expect((await t.run((ctx) => ctx.db.get(watchReport)))?.activityId).toBe(watchId);
    expect((await t.run((ctx) => ctx.db.get(watchId)))?.linkedReportId).toBe(watchReport);
    expect((await t.run((ctx) => ctx.db.get(phoneId)))?.linkedReportId).toBe(phoneReport);
    // The lake still draws the skate once, and each report shows its own path.
    const { tracks } = await me.as.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
    });
    expect(tracks.map((tr) => tr.activityId)).toEqual([phoneId]);
    expect(
      (await me.as.query(api.gpsActivities.getForReport, { reportId: watchReport }))?.activityId,
    ).toBe(watchId);

    // Nor does a path-less winner take it: the report has a map to show.
    const other = await seedUser(t, 'other');
    const stubId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: other.id,
        provider: 'native',
        providerActivityId: 'stub',
        sportType: 'IceSkate',
        startTime: T0,
        endTime: T0 + 45 * 60_000,
        waterBodyId: bodyId,
        promptState: 'pending',
        detectedAt: Date.now(),
      }),
    );
    const trackId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: other.id,
        provider: 'coros',
        providerActivityId: 'coros-7',
        sportType: 'IceSkate',
        startTime: T0 + 60_000,
        endTime: T0 + 44 * 60_000,
        path: trackPath(),
        waterBodyId: bodyId,
        promptState: 'pending',
        detectedAt: Date.now(),
        supersededByActivityId: stubId,
      }),
    );
    const trackReport = await other.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0 + 44 * 60_000,
      iceTypes: ['black_ice'],
      activityId: trackId,
    });
    expect((await t.run((ctx) => ctx.db.get(trackReport)))?.activityId).toBe(trackId);
    expect((await t.run((ctx) => ctx.db.get(stubId)))?.linkedReportId).toBeUndefined();
    expect(
      (await other.as.query(api.gpsActivities.getForReport, { reportId: trackReport }))?.path,
    ).toBeDefined();
  });

  test('a copy with no path is set aside under the reported one, whose map stays', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const bodyId = await seedBody(t);
    // A watch stub that out-ranks the aggregator copy but carries no path; the aggregator copy has
    // the path and the report.
    const stubId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'coros',
        providerActivityId: 'coros-stub',
        sportType: 'IceSkate',
        startTime: T0 + 2 * 60_000,
        endTime: T0 + 44 * 60_000,
        waterBodyId: bodyId,
        promptState: 'pending',
        detectedAt: Date.now() - 5 * HOUR,
      }),
    );
    const healthId = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me.id,
        provider: 'apple_health',
        providerActivityId: 'health-1',
        sportType: 'IceSkate',
        startTime: T0,
        endTime: T0 + 45 * 60_000,
        path: trackPath(),
        waterBodyId: bodyId,
        promptState: 'pending',
        detectedAt: Date.now() - 5 * HOUR,
      }),
    );
    const reportId = await me.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0 + 45 * 60_000,
      iceTypes: ['black_ice'],
      activityId: healthId,
    });
    const res = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      now: Date.now() + 1 * HOUR,
    });
    expect(res).toMatchObject({ superseded: 1 });
    const health = await t.run((ctx) => ctx.db.get(healthId));
    expect(health?.supersededByActivityId).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(stubId)))?.supersededByActivityId).toBe(healthId);
    expect(health?.linkedReportId).toBe(reportId);
    expect(health?.promptState).toBe('converted');
    expect((await t.run((ctx) => ctx.db.get(stubId)))?.linkedReportId).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.activityId).toBe(healthId);
    expect(
      (await me.as.query(api.gpsActivities.getForReport, { reportId }))?.path.coordinates,
    ).toHaveLength(20);
    // And the lake draws the published skate from it.
    const { tracks } = await me.as.query(api.gpsActivities.listTracksForBody, {
      waterBodyId: bodyId,
    });
    expect(tracks.map((tr) => tr.activityId)).toEqual([healthId]);
  });

  describe('never onto a copy that goes with the account (D485)', () => {
    async function twoCopies() {
      const t = harness();
      const me = await seedUser(t, 'me');
      const bodyId = await seedBody(t);
      const copy = (provider: 'garmin' | 'apple_health', id: string, startTime: number) =>
        t.run((ctx) =>
          ctx.db.insert('gpsActivities', {
            userId: me.id,
            provider,
            providerActivityId: id,
            sportType: 'IceSkate',
            startTime,
            endTime: T0 + 44 * 60_000,
            path: trackPath(),
            waterBodyId: bodyId,
            promptState: 'pending',
            detectedAt: Date.now() - 5 * HOUR,
          }),
        );
      // Garmin out-ranks Apple Health, so the sweep supersedes the Apple Health copy.
      const garminId = await copy('garmin', 'garmin-9', T0 + 2 * 60_000);
      const healthId = await copy('apple_health', 'health-9', T0);
      return { t, me, bodyId, garminId, healthId };
    }

    test('the report stays on its copy, the skate is reported, so the Garmin copy goes (B09 §4.4)', async () => {
      const { t, me, bodyId, garminId, healthId } = await twoCopies();
      const reportId = await me.as.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: bodyId,
        skateEndTime: T0 + 44 * 60_000,
        iceTypes: ['black_ice'],
        activityId: healthId,
      });
      await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
        now: Date.now() + 1 * HOUR,
      });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const health = await t.run((ctx) => ctx.db.get(healthId));
      // A held watch copy of a skate already reported has nothing left to invite: it is deleted,
      // and the reported copy stands on its own.
      expect(health?.supersededByActivityId).toBeUndefined();
      expect(health?.linkedReportId).toBe(reportId);
      expect(health?.promptState).toBe('converted');
      expect(await t.run((ctx) => ctx.db.get(garminId))).toBeNull();
      expect((await t.run((ctx) => ctx.db.get(reportId)))?.activityId).toBe(healthId);
      // The published copy is the one the lake draws.
      const { tracks } = await me.as.query(api.gpsActivities.listTracksForBody, {
        waterBodyId: bodyId,
      });
      expect(tracks.map((tr) => tr.activityId)).toEqual([healthId]);
    });

    test('a report filed from the superseded copy links that copy, not the Garmin winner', async () => {
      const { t, me, bodyId, garminId, healthId } = await twoCopies();
      await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
        now: Date.now() + 1 * HOUR,
      });
      expect((await t.run((ctx) => ctx.db.get(healthId)))?.supersededByActivityId).toBe(garminId);
      const reportId = await me.as.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: bodyId,
        skateEndTime: T0 + 44 * 60_000,
        iceTypes: ['black_ice'],
        activityId: healthId,
      });
      expect((await t.run((ctx) => ctx.db.get(reportId)))?.activityId).toBe(healthId);
      expect((await t.run((ctx) => ctx.db.get(healthId)))?.linkedReportId).toBe(reportId);
      expect((await t.run((ctx) => ctx.db.get(garminId)))?.linkedReportId).toBeUndefined();
    });
  });

  test('a reported copy the resolver could not place takes the lake of the one set aside under it', async () => {
    // The sweep's order, then the link's: the copy set aside before its report was filed.
    for (const sweptFirst of [false, true]) {
      const t = harness();
      const me = await seedUser(t, 'me');
      const bodyId = await seedBody(t);
      // The phone copy resolved; the file's track is off the seeded lake entirely. Same clock, so the
      // match rule (one side unresolved) pairs them.
      const phoneId = await me.as.mutation(api.gpsActivities.ingestTrack, ingestArgs());
      const fileId = await t.run((ctx) =>
        ctx.db.insert('gpsActivities', {
          userId: me.id,
          provider: 'gpx',
          providerActivityId: 'gpx:off-1',
          sportType: 'IceSkate',
          startTime: T0 + 3 * 60_000,
          endTime: T0 + 44 * 60_000,
          path: trackPath(40),
          promptState: 'pending',
          detectedAt: Date.now(),
        }),
      );
      const sweep = () =>
        t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
          now: Date.now() + 4 * HOUR,
        });
      if (sweptFirst) await sweep();
      const reportId = await me.as.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: bodyId,
        skateEndTime: T0 + 44 * 60_000,
        iceTypes: ['black_ice'],
        activityId: fileId,
      });
      if (!sweptFirst) await sweep();
      const file = await t.run((ctx) => ctx.db.get(fileId));
      expect(file?.linkedReportId).toBe(reportId);
      expect(file?.waterBodyId).toBe(bodyId);
      expect((await t.run((ctx) => ctx.db.get(phoneId)))?.supersededByActivityId).toBe(fileId);
      const { tracks } = await me.as.query(api.gpsActivities.listTracksForBody, {
        waterBodyId: bodyId,
      });
      expect(tracks.map((tr) => tr.activityId)).toEqual([fileId]);
    }
  });

  describe('a report keeps the track its author put on it (D513)', () => {
    /** One of a person's copies of the same skate, `off` minutes into it. */
    async function copyOf(
      t: ReturnType<typeof harness>,
      userId: Id<'profiles'>,
      waterBodyId: Id<'waterBodies'>,
      provider: Doc<'gpsActivities'>['provider'],
      off: number,
      over: Partial<Doc<'gpsActivities'>> = {},
    ) {
      return t.run((ctx) =>
        ctx.db.insert('gpsActivities', {
          userId,
          provider,
          providerActivityId: `${provider}-${off}`,
          sportType: 'IceSkate',
          startTime: T0 + off * 60_000,
          endTime: T0 + 44 * 60_000,
          path: trackPath(),
          waterBodyId,
          promptState: 'pending',
          detectedAt: Date.now() - 5 * HOUR,
          ...over,
        }),
      );
    }
    async function world() {
      const t = harness();
      const me = await seedUser(t, 'me');
      const bodyId = await seedBody(t);
      return {
        t,
        me,
        bodyId,
        copy: (
          provider: Doc<'gpsActivities'>['provider'],
          off: number,
          over?: Partial<Doc<'gpsActivities'>>,
        ) => copyOf(t, me.id, bodyId, provider, off, over),
        post: (activityId: Id<'gpsActivities'>) =>
          me.as.mutation(api.reports.create, {
            ...OBSERVED,
            waterBodyId: bodyId,
            skateEndTime: T0 + 44 * 60_000,
            iceTypes: ['black_ice'],
            activityId,
          }),
        sweep: () =>
          t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
            now: Date.now() + 1 * HOUR,
          }),
        get: (id: Id<'gpsActivities'>) => t.run((ctx) => ctx.db.get(id)),
        drawn: async () =>
          (
            await me.as.query(api.gpsActivities.listTracksForBody, { waterBodyId: bodyId })
          ).tracks.map((tr) => tr.activityId),
      };
    }

    test('a trimmed file on a report keeps it over the whole file and the phone’s recording', async () => {
      const w = await world();
      const trimmed = await w.copy('gpx', 6);
      const reportId = await w.post(trimmed);
      const whole = await w.copy('gpx', 0);
      const phone = await w.copy('native', 1);
      expect(await w.sweep()).toMatchObject({ prompted: 0, superseded: 2 });
      expect((await w.t.run((ctx) => ctx.db.get(reportId)))?.activityId).toBe(trimmed);
      expect(await w.get(trimmed)).toMatchObject({ linkedReportId: reportId });
      for (const id of [whole, phone]) {
        expect(await w.get(id)).toMatchObject({
          supersededByActivityId: trimmed,
          promptState: 'dismissed',
        });
      }
      expect(
        (await w.me.as.query(api.gpsActivities.getForReport, { reportId }))?.path.coordinates,
      ).toHaveLength(20);
      expect(await w.drawn()).toEqual([trimmed]);
      expect(await w.t.run((ctx) => ctx.db.query('notificationQueue').collect())).toEqual([]);
    });

    test('a posted watch skate stays its report’s track when the phone’s recording arrives', async () => {
      const w = await world();
      const watch = await w.copy('garmin', 2);
      // Posting from a watch has a switch of its own, so the report is filed plain and linked here.
      const report = await w.me.as.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: w.bodyId,
        skateEndTime: T0 + 44 * 60_000,
        iceTypes: ['black_ice'],
      });
      await w.t.run(async (ctx) => {
        await ctx.db.patch(report, { activityId: watch });
        await ctx.db.patch(watch, { linkedReportId: report, promptState: 'converted' });
      });
      const phone = await w.copy('native', 0);
      expect(await w.sweep()).toMatchObject({ prompted: 0, superseded: 1 });
      expect((await w.t.run((ctx) => ctx.db.get(report)))?.activityId).toBe(watch);
      expect(await w.get(watch)).toMatchObject({ linkedReportId: report });
      expect(await w.get(phone)).toMatchObject({ supersededByActivityId: watch });
      expect(await w.drawn()).toEqual([watch]);
    });

    test('a report its author deleted holds nothing: the recording stays theirs to post, unasked', async () => {
      const w = await world();
      const trimmed = await w.copy('gpx', 6);
      const reportId = await w.post(trimmed);
      await w.me.as.mutation(api.reports.remove, { reportId });
      const phone = await w.copy('native', 0);
      const watch = await w.copy('garmin', 1);
      await w.sweep();
      // The recording beats the watch's copy, as ever, and the deleted report's file beats neither.
      const row = await w.get(phone);
      expect(row).toMatchObject({ promptState: 'prompted' });
      expect(row?.supersededByActivityId).toBeUndefined();
      expect(await w.get(watch)).toBeNull();
      expect(await w.get(trimmed)).toMatchObject({ linkedReportId: reportId });
      expect(await w.t.run((ctx) => ctx.db.query('notificationQueue').collect())).toEqual([]);
      const again = await w.post(phone);
      expect(await w.get(phone)).toMatchObject({ linkedReportId: again });
      expect(await w.drawn()).toEqual([phone]);
    });

    test('posting again from a copy set aside under a deleted report’s track has it stand', async () => {
      const w = await world();
      const trimmed = await w.copy('gpx', 6);
      const reportId = await w.post(trimmed);
      const phone = await w.copy('native', 0);
      await w.sweep();
      expect(await w.get(phone)).toMatchObject({ supersededByActivityId: trimmed });
      await w.me.as.mutation(api.reports.remove, { reportId });
      await w.post(phone);
      expect((await w.get(phone))?.supersededByActivityId).toBeUndefined();
      expect(await w.get(trimmed)).toMatchObject({
        supersededByActivityId: phone,
        promptState: 'converted',
      });
      expect(await w.drawn()).toEqual([phone]);
    });

    test('an unplaced track on a report takes the lake of another report’s copy it stands over', async () => {
      const w = await world();
      const phone = await w.copy('native', 0, { waterBodyId: undefined });
      await w.post(phone);
      const file = await w.copy('gpx', 1);
      await w.post(file);
      await w.copy('strava', 3);
      await w.sweep();
      expect(await w.get(file)).toMatchObject({ supersededByActivityId: phone });
      expect(await w.get(phone)).toMatchObject({ waterBodyId: w.bodyId });
      expect(await w.drawn()).toEqual([phone]);
    });

    test('two reports filed from copies one recording had beaten: the lake still draws the skate, once', async () => {
      const w = await world();
      const phone = await w.copy('native', 0);
      const later = await w.copy('gpx', 6);
      const earlier = await w.copy('gpx', 1);
      await w.sweep();
      expect(await w.get(later)).toMatchObject({ supersededByActivityId: phone });
      expect(await w.get(earlier)).toMatchObject({ supersededByActivityId: phone });
      await w.post(later);
      await w.post(earlier);
      // Under the other report's own copy, not the recording between them.
      expect(await w.get(earlier)).toMatchObject({ supersededByActivityId: later });
      expect(await w.drawn()).toEqual([later]);
      // Another copy brings the two together, and the ladder has the earlier one stand.
      await w.copy('strava', 3);
      await w.sweep();
      expect((await w.get(earlier))?.supersededByActivityId).toBeUndefined();
      expect(await w.get(later)).toMatchObject({ supersededByActivityId: earlier });
      expect(await w.drawn()).toEqual([earlier]);
    });

    test.each([
      ['whose report is gone', true],
      ['that is gone itself', false],
    ])('a reported copy never stays under one %s', async (_which, kept) => {
      const w = await world();
      const later = await w.copy('gpx', 6);
      const earlier = await w.copy('gpx', 1);
      const between = await w.copy('native', 0);
      await w.post(later);
      await w.post(earlier);
      await w.t.run(async (ctx) => {
        await ctx.db.patch(earlier, { supersededByActivityId: between });
        await ctx.db.patch(between, {
          supersededByActivityId: later,
          promptState: 'dismissed',
        });
        if (!kept) await ctx.db.delete(between);
      });
      await w.copy('strava', 3);
      await w.sweep();
      expect(await w.drawn()).toEqual([earlier]);
    });

    test('two reports each keep their own copy; the lake draws one, and a third goes under the one it matches', async () => {
      const w = await world();
      // Eight minutes apart, then sixteen: the third is the second's skate and not the first's.
      const first = await w.copy('native', 0);
      const second = await w.copy('gpx', 8);
      const third = await w.copy('gpx', 16);
      const reports = [await w.post(first), await w.post(second)];
      expect(await w.sweep()).toMatchObject({ prompted: 0 });
      expect(await w.get(first)).toMatchObject({ linkedReportId: reports[0] });
      expect(await w.get(second)).toMatchObject({
        linkedReportId: reports[1],
        promptState: 'converted',
      });
      expect(await w.get(third)).toMatchObject({
        supersededByActivityId: second,
        promptState: 'dismissed',
      });
      // Another copy of the first brings the pair together: settled once, then left as it is.
      await w.copy('strava', 1);
      expect(await w.sweep()).toMatchObject({ superseded: 2 });
      expect(await w.get(second)).toMatchObject({ supersededByActivityId: first });
      await w.copy('strava', 2);
      expect(await w.sweep()).toMatchObject({ superseded: 1 });
      expect(await w.drawn()).toEqual([first]);
    });

    test('a report’s copy set aside under one on no report, as before, comes back to stand for the skate', async () => {
      const w = await world();
      const stub = await w.copy('coros', 0, { path: undefined, promptState: 'prompted' });
      const filed = await w.copy('apple_health', 2);
      const reportId = await w.post(filed);
      await w.t.run((ctx) => ctx.db.patch(filed, { supersededByActivityId: stub }));
      await w.copy('strava', 1);
      expect(await w.sweep()).toMatchObject({ prompted: 0, superseded: 2 });
      expect((await w.get(filed))?.supersededByActivityId).toBeUndefined();
      expect(await w.get(filed)).toMatchObject({ linkedReportId: reportId });
      expect(await w.get(stub)).toMatchObject({
        supersededByActivityId: filed,
        promptState: 'dismissed',
      });
      expect(await w.drawn()).toEqual([filed]);
    });

    test('filed from the bottom of a chain, it stands and the top goes under it; a pointer to nothing is let go', async () => {
      const w = await world();
      const top = await w.copy('native', 0, { promptState: 'prompted' });
      const middle = await w.copy('coros', 1, {
        supersededByActivityId: top,
        promptState: 'dismissed',
      });
      const bottom = await w.copy('gpx', 2, {
        supersededByActivityId: middle,
        promptState: 'dismissed',
      });
      const reportId = await w.post(bottom);
      expect((await w.t.run((ctx) => ctx.db.get(reportId)))?.activityId).toBe(bottom);
      expect((await w.get(bottom))?.supersededByActivityId).toBeUndefined();
      expect(await w.get(top)).toMatchObject({
        supersededByActivityId: bottom,
        promptState: 'dismissed',
      });
      expect(await w.get(middle)).toMatchObject({ supersededByActivityId: top });
      expect(await w.drawn()).toEqual([bottom]);

      const orphan = await w.copy('gpx', 3, { providerActivityId: 'gpx:orphan' });
      const missing = await w.copy('coros', 4);
      await w.t.run(async (ctx) => {
        await ctx.db.patch(orphan, { supersededByActivityId: missing });
        await ctx.db.delete(missing);
      });
      const other = await w.post(orphan);
      expect((await w.get(orphan))?.supersededByActivityId).toBeUndefined();
      expect(await w.get(orphan)).toMatchObject({ linkedReportId: other });
    });

    test('a watch copy that had beaten it is kept, on its own, for its owner to have back', async () => {
      const w = await world();
      const watch = await w.copy('garmin', 0, { promptState: 'prompted' });
      const file = await w.copy('gpx', 2, {
        supersededByActivityId: watch,
        promptState: 'dismissed',
      });
      const reportId = await w.post(file);
      expect(await w.get(file)).toMatchObject({ linkedReportId: reportId });
      expect((await w.get(file))?.supersededByActivityId).toBeUndefined();
      const kept = await w.get(watch);
      expect(kept).toMatchObject({ promptState: 'prompted' });
      expect(kept?.supersededByActivityId).toBeUndefined();
      expect(kept?.linkedReportId).toBeUndefined();
    });
  });
});
