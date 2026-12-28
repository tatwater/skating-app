/**
 * **A watch maker's deliveries** (B09 §4): every way a delivery arrives, is kept or dropped, is held,
 * and goes. Deliveries come in through `deliverFromGpx`, the dev-only door that takes exactly the
 * path a real delivery does (`receiveDelivery`), so these tests stub the tier to dev; the one test
 * that doesn't is the refusal on production.
 */

import { DELIVERY_KEEP, STALE_REPORT_MESSAGE, WATCH_WORDS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { HELD_DELETE_BATCH } from './deliveries';
import { deleteDeliveredSkate } from './lib/deliveredSkates';
import { DEV_DEPLOYMENT } from './lib/deployment';
import { lastActivityOf } from './lib/standing';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Mid-January: inside the season row below (`winter-2025-26`). */
const T0 = Date.UTC(2026, 0, 15, 14, 0, 0);

const OBSERVED = { suitability: 'experienced_only' as const, surfaceTags: ['glass' as const] };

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

type T = ReturnType<typeof convexTest>;

function harness(): T {
  return convexTest({ schema, modules, transactionLimits: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0 + 2 * HOUR);
  vi.stubEnv('CONVEX_CLOUD_URL', `https://${DEV_DEPLOYMENT}.convex.cloud`);
  vi.stubEnv('DEPLOYMENT_TIER', 'dev');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function seedUser(
  t: T,
  subject: string,
  over: Partial<Pick<Doc<'profiles'>, 'dateOfBirth' | 'canPostReports'>> = {},
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: over.dateOfBirth ?? Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
      ...(over.canPostReports !== undefined ? { canPostReports: over.canPostReports } : {}),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

/** A square lake over lat/lng 0..1, through the real import, so the resolver's index holds it. */
async function seedBody(t: T): Promise<Id<'waterBodies'>> {
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId: 'osm/seed-0',
        osmId: 'osm/seed-0',
        name: 'Shelburne Pond',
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
      },
    ],
  });
  const body = (await t.run((ctx) => ctx.db.query('waterBodies').collect()))[0];
  if (!body) throw new Error('seedBody: no body');
  return body._id;
}

/** This winter's season row, opened by the watch on December 1 (and closed when `closesOn` says). */
async function seedSeason(t: T, over: { closesOn?: string; imageryNudgeOn?: string } = {}) {
  await t.run((ctx) =>
    ctx.db.insert('imageryIngestSeasons', {
      season: 'winter-2025-26',
      opensOn: '2025-11-20',
      openedBy: ['sentinel'],
      winterFrom: null,
      sitesSampled: 3,
      detectedAt: Date.UTC(2025, 10, 20),
      imageryNudgeOn: over.imageryNudgeOn ?? '2025-12-01',
      ...(over.closesOn !== undefined ? { closesOn: over.closesOn } : {}),
    }),
  );
}

/** Points at `lat`, from `lng0` to `lng1`, a minute apart from `start`. */
function line(n: number, { lat = 0.5, lng0 = 0.2, lng1 = 0.8, start = T0, stepMs = 60_000 } = {}) {
  return Array.from({ length: n }, (_, i) => ({
    lat,
    lng: lng0 + ((lng1 - lng0) * i) / Math.max(1, n - 1),
    t: start + i * stepMs,
  }));
}

function gpx(points: readonly { lat: number; lng: number; t: number }[]): string {
  const pts = points
    .map(
      (p) =>
        `<trkpt lat="${p.lat}" lon="${p.lng}"><ele>100</ele><time>${new Date(p.t).toISOString()}</time></trkpt>`,
    )
    .join('');
  return `<?xml version="1.0"?><gpx version="1.1" creator="test"><trk><trkseg>${pts}</trkseg></trk></gpx>`;
}

/** The world most tests start from: a lake, the season open, a connected skater. */
async function world() {
  const t = harness();
  const bodyId = await seedBody(t);
  await seedSeason(t);
  const user = await seedUser(t, 'skater');
  const { externalUserId } = await t.mutation(internal.deliveries.connectForTest, {
    userId: user.id,
    provider: 'garmin',
  });
  return { t, bodyId, user, externalUserId };
}

function deliver(
  t: T,
  userId: Id<'profiles'>,
  points: readonly { lat: number; lng: number; t: number }[],
  extra: { deviceModel?: string; ignoreSeason?: boolean } = {},
) {
  return t.action(internal.deliveries.deliverFromGpx, {
    userId,
    provider: 'garmin',
    gpx: gpx(points),
    ...extra,
  });
}

const activities = (t: T) => t.run((ctx) => ctx.db.query('gpsActivities').collect());
const timesRows = (t: T) => t.run((ctx) => ctx.db.query('heldTrackTimes').collect());
const flush = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe('arrival', () => {
  test('a skate on the ice is kept with its track, a time per point and its device', async () => {
    const { t, bodyId, user } = await world();
    const log = vi.spyOn(console, 'log');
    const out = await deliver(t, user.id, line(20), { deviceModel: '  fēnix\u0007 8  ' });
    expect(out).toBe('kept');
    const [row] = await activities(t);
    expect(row).toMatchObject({
      provider: 'garmin',
      waterBodyId: bodyId,
      promptState: 'pending',
      deviceModel: 'fēnix 8',
      startTime: T0,
      endTime: T0 + 19 * 60_000,
    });
    expect(row?.path?.coordinates).toHaveLength(20);
    const [times] = await timesRows(t);
    expect(times?.activityId).toBe(row?._id);
    expect(times?.times).toEqual(line(20).map((p) => p.t));
    // What it logs is the maker and the outcome's word, nothing else.
    expect(log.mock.calls.map((c) => c.join(' '))).toEqual(['deliveries: garmin kept']);
  });

  test('a skate that only passed near a lake keeps no points: the lake, the times, the device', async () => {
    const { t, bodyId, user } = await world();
    // Just east of the shore (lng 1): inside the 120 m buffer, never inside the outline.
    const out = await deliver(t, user.id, line(20, { lng0: 1.0004, lng1: 1.0008 }));
    expect(out).toBe('keptNearOnly');
    const [row] = await activities(t);
    expect(row).toMatchObject({ waterBodyId: bodyId, startTime: T0, promptState: 'pending' });
    expect(row?.path).toBeUndefined();
    expect(await timesRows(t)).toEqual([]);
  });

  test('a track with too few samples on the ice is kept as near only', async () => {
    const { t, user } = await world();
    // 24 points: three inside the outline, the rest along the shore road outside it.
    const points = [
      ...line(3, { lng0: 0.998, lng1: 0.999 }),
      ...line(21, { lng0: 1.0004, lng1: 1.0008, start: T0 + 3 * 60_000 }),
    ];
    expect(await deliver(t, user.id, points)).toBe('keptNearOnly');
    const [row] = await activities(t);
    expect(row?.path).toBeUndefined();
  });

  test('four samples on the ice keep the track whole, the stretch on land included', async () => {
    const { t, user } = await world();
    const points = [
      ...line(20, { lng0: 1.0004, lng1: 1.0008 }),
      ...line(4, { lng0: 0.998, lng1: 0.999, start: T0 + 20 * 60_000 }),
    ];
    expect(await deliver(t, user.id, points)).toBe('kept');
    const [row] = await activities(t);
    expect(row?.path?.coordinates).toHaveLength(24);
  });

  test('anything nowhere near a listed lake is dropped, and nothing is stored', async () => {
    const { t, user } = await world();
    expect(await deliver(t, user.id, line(20, { lat: 5, lng0: 5, lng1: 5.5 }))).toBe('offWater');
    expect(await activities(t)).toEqual([]);
    expect(await timesRows(t)).toEqual([]);
  });

  test('outside the season window is dropped: before it opened, after it closed, no row', async () => {
    const t = harness();
    await seedBody(t);
    const user = await seedUser(t, 'skater');
    await t.mutation(internal.deliveries.connectForTest, { userId: user.id, provider: 'garmin' });
    // No season row at all.
    expect(await deliver(t, user.id, line(20))).toBe('outOfSeason');
    // A row whose opening came later than the skate.
    await seedSeason(t, { imageryNudgeOn: '2026-01-20' });
    expect(await deliver(t, user.id, line(20))).toBe('outOfSeason');
    expect(await activities(t)).toEqual([]);
    // Dev's door may skip the window, for the months it is shut.
    expect(await deliver(t, user.id, line(20), { ignoreSeason: true })).toBe('kept');
  });

  test('a season that closed before the skate is shut; the closing day itself is open', async () => {
    const t = harness();
    await seedBody(t);
    await seedSeason(t, { closesOn: '2026-01-15' });
    const user = await seedUser(t, 'skater');
    await t.mutation(internal.deliveries.connectForTest, { userId: user.id, provider: 'garmin' });
    expect(await deliver(t, user.id, line(20))).toBe('kept');
    vi.setSystemTime(T0 + DAY + 2 * HOUR);
    expect(await deliver(t, user.id, line(20, { start: T0 + DAY }))).toBe('outOfSeason');
  });

  test('a person who can’t post now has their deliveries dropped, the connection kept', async () => {
    const { t, user } = await world();
    await t.run((ctx) => ctx.db.patch(user.id, { canPostReports: false }));
    expect(await deliver(t, user.id, line(20))).toBe('cannotPost');
    await t.run((ctx) => ctx.db.patch(user.id, { canPostReports: undefined }));
    await t.run((ctx) => ctx.db.patch(user.id, { dateOfBirth: Date.UTC(2015, 0, 1) }));
    expect(await deliver(t, user.id, line(20))).toBe('cannotPost');
    await t.run((ctx) =>
      ctx.db.patch(user.id, { dateOfBirth: Date.UTC(1990, 0, 1), deletionRequestedAt: T0 }),
    );
    expect(await deliver(t, user.id, line(20))).toBe('cannotPost');
    expect(await activities(t)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('activityConnections').collect())).toHaveLength(1);
  });

  test('the same activity twice is stored once', async () => {
    const { t, user } = await world();
    expect(await deliver(t, user.id, line(20))).toBe('kept');
    expect(await deliver(t, user.id, line(20))).toBe('duplicate');
    expect(await activities(t)).toHaveLength(1);
  });

  test('a delivery for nobody we know is dropped', async () => {
    const { t } = await world();
    const check = await t.query(internal.deliveries.arrivalCheck, {
      provider: 'garmin',
      externalUserId: 'someone-else',
      providerActivityId: 'x',
      startTime: T0,
      samples: [{ lat: 0.5, lng: 0.5 }],
    });
    expect(check).toEqual({ outcome: 'unknownPerson' });
    const stored = await t.mutation(internal.deliveries.storeDelivery, {
      provider: 'garmin',
      externalUserId: 'someone-else',
      providerActivityId: 'x',
      startTime: T0,
      endTime: T0 + HOUR,
      waterBodyIds: [],
    });
    expect(stored).toBe('unknownPerson');
  });

  test('the store asks again: a track whose times don’t match its points is refused', async () => {
    const { t, bodyId, externalUserId } = await world();
    const path = {
      type: 'LineString' as const,
      coordinates: [
        [0.2, 0.5],
        [0.3, 0.5],
      ],
    };
    const base = {
      provider: 'garmin' as const,
      externalUserId,
      providerActivityId: 'y',
      startTime: T0,
      endTime: T0 + HOUR,
      waterBodyIds: [bodyId],
    };
    expect(
      await t.mutation(internal.deliveries.storeDelivery, {
        ...base,
        track: { path, times: [T0] },
      }),
    ).toBe('invalid');
    // A lake no longer listed holds nothing.
    await t.run((ctx) => ctx.db.patch(bodyId, { reviewStatus: 'rejected' }));
    expect(await t.mutation(internal.deliveries.storeDelivery, base)).toBe('offWater');
    expect(await activities(t)).toEqual([]);
  });

  test('a track longer than a row can hold is thinned to fit, its times with it', async () => {
    const { t, user } = await world();
    vi.setSystemTime(T0 + 4 * HOUR);
    const n = 9000;
    const out = await deliver(t, user.id, line(n, { stepMs: 1000 }));
    expect(out).toBe('kept');
    const [row] = await activities(t);
    const [times] = await timesRows(t);
    expect(row?.path?.coordinates.length).toBeLessThanOrEqual(8192);
    expect(times?.times.length).toBe(row?.path?.coordinates.length);
    expect(times?.times[0]).toBe(T0);
    expect(times?.times.at(-1)).toBe(T0 + (n - 1) * 1000);
  });

  test('a malformed delivery is invalid and stores nothing', async () => {
    const { t, user } = await world();
    // A track that ends hours after now: a clock that is off. (The rest of the shape rules are
    // core's `deliveryShapeRefusal`, tested there.)
    vi.setSystemTime(T0 - 3 * HOUR);
    expect(await deliver(t, user.id, line(5))).toBe('invalid');
    expect(await activities(t)).toEqual([]);
  });
});

describe('dev only', () => {
  test('deliverFromGpx, connectForTest and testConnectionOf refuse on production', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    vi.unstubAllEnvs();
    await expect(
      t.mutation(internal.deliveries.connectForTest, { userId: user.id, provider: 'garmin' }),
    ).rejects.toThrow(/Only on dev/);
    await expect(
      t.query(internal.deliveries.testConnectionOf, { userId: user.id, provider: 'garmin' }),
    ).rejects.toThrow(/Only on dev/);
    await expect(deliver(t, user.id, line(20))).rejects.toThrow(/Only on dev/);
  });

  test('deliverFromGpx needs a connection first, and a GPX with times', async () => {
    const t = harness();
    const user = await seedUser(t, 'skater');
    await expect(deliver(t, user.id, line(20))).rejects.toThrow(/connectForTest/);
    await t.mutation(internal.deliveries.connectForTest, { userId: user.id, provider: 'garmin' });
    // Twice is the same connection.
    const again = await t.mutation(internal.deliveries.connectForTest, {
      userId: user.id,
      provider: 'garmin',
    });
    expect(again.externalUserId).toBe(`test-${user.id}`);
    await expect(
      t.action(internal.deliveries.deliverFromGpx, {
        userId: user.id,
        provider: 'garmin',
        gpx: '<gpx></gpx>',
      }),
    ).rejects.toThrow(/GPX track/);
  });

  test('startAt moves the whole track in time', async () => {
    const { t, user } = await world();
    const startAt = T0 - 6 * HOUR;
    await t.action(internal.deliveries.deliverFromGpx, {
      userId: user.id,
      provider: 'garmin',
      gpx: gpx(line(5)),
      startAt,
    });
    const [row] = await activities(t);
    expect(row?.startTime).toBe(startAt);
    expect(row?.endTime).toBe(startAt + 4 * 60_000);
  });
});

/** A bell row about a skate, as the producer writes it. */
function bell(t: T, userId: Id<'profiles'>, activityId: Id<'gpsActivities'>) {
  return t.run((ctx) =>
    ctx.db.insert('notifications', {
      userId,
      type: 'activity_detected',
      payload: { activityId, startTime: T0 },
      createdAt: Date.now(),
    }),
  );
}

describe('holding, and every way a held skate goes', () => {
  test('the 14 days: unposted skates go with their times and bell rows; posted and younger stay', async () => {
    const { t, user } = await world();
    await deliver(t, user.id, line(20));
    await deliver(t, user.id, line(20, { start: T0 + HOUR, lng0: 0.3 }));
    const [old, posted] = await activities(t);
    if (!old || !posted) throw new Error('two skates');
    await t.run((ctx) =>
      ctx.db.patch(posted._id, { promptState: 'dismissed', linkedReportId: undefined }),
    );
    const bellRow = await bell(t, user.id, old._id);
    // Thirteen days on, nothing goes.
    vi.setSystemTime(T0 + 2 * HOUR + 13 * DAY);
    expect(await t.mutation(internal.deliveries.expireHeld, {})).toEqual({
      expired: 0,
      healed: 0,
      more: false,
    });
    // Fourteen, both unposted ones go, dismissed or not.
    vi.setSystemTime(T0 + 3 * HOUR + DELIVERY_KEEP.keepMs);
    expect(await t.mutation(internal.deliveries.expireHeld, {})).toEqual({
      expired: 2,
      healed: 0,
      more: false,
    });
    await flush(t);
    expect(await activities(t)).toEqual([]);
    expect(await timesRows(t)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get(bellRow))).toBeNull();
  });

  test('the expiry continues itself past a full pass', async () => {
    const { t, user, bodyId } = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i < 15; i++) {
        await ctx.db.insert('gpsActivities', {
          userId: user.id,
          provider: 'garmin',
          providerActivityId: `g-${i}`,
          sportType: 'IceSkate',
          startTime: T0 - i * HOUR,
          waterBodyId: bodyId,
          promptState: 'pending',
          detectedAt: T0,
        });
      }
    });
    vi.setSystemTime(T0 + DELIVERY_KEEP.keepMs);
    expect(await t.mutation(internal.deliveries.expireHeld, {})).toEqual({
      expired: HELD_DELETE_BATCH,
      healed: 0,
      more: true,
    });
    await flush(t);
    expect(await activities(t)).toEqual([]);
  });

  test('the invitation sweep hands the expiry out; the hourly prompt sweep no longer does', async () => {
    const { t, user } = await world();
    await deliver(t, user.id, line(20));
    vi.setSystemTime(T0 + 3 * HOUR + DELIVERY_KEEP.keepMs);
    await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {});
    await flush(t);
    expect(await activities(t)).toHaveLength(1);
    await t.mutation(internal.skateInvitations.sweepSkateInvitations, {});
    await flush(t);
    expect(await activities(t)).toEqual([]);
  });

  test('a posted skate is never expired', async () => {
    const { t, user, bodyId } = await world();
    await t.run((ctx) =>
      ctx.db.insert('featureFlags', { key: 'garmin-posts', enabled: true, updatedAt: T0 }),
    );
    await deliver(t, user.id, line(20));
    const [row] = await activities(t);
    if (!row) throw new Error('a skate');
    await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId: row._id,
      skateEndTime: Date.now() - 60_000,
    });
    vi.setSystemTime(T0 + 30 * DAY);
    expect((await t.mutation(internal.deliveries.expireHeld, {})).expired).toBe(0);
    expect(await activities(t)).toHaveLength(1);
  });

  test('disconnecting deletes every unposted skate from that maker at once; posted ones stay', async () => {
    const { t, user, bodyId } = await world();
    await t.run((ctx) =>
      ctx.db.insert('featureFlags', { key: 'garmin-posts', enabled: true, updatedAt: T0 }),
    );
    await deliver(t, user.id, line(20));
    await deliver(t, user.id, line(20, { start: T0 + 30 * 60_000, lng0: 0.3 }));
    const [first, second] = await activities(t);
    if (!first || !second) throw new Error('two skates');
    await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId: first._id,
      skateEndTime: Date.now() - 60_000,
    });
    // One of our own recordings is never touched.
    const native = await user.as.mutation(api.gpsActivities.ingestTrack, {
      idempotencyKey: 's-1',
      path: { type: 'LineString', coordinates: line(20, { lat: 0.4 }).map((p) => [p.lng, p.lat]) },
      startTime: T0 - 5 * HOUR,
      endTime: T0 - 4 * HOUR,
    });
    // A skate stored in the drop's own millisecond stays for the expiry; these came before it.
    vi.advanceTimersByTime(1000);
    expect(await user.as.mutation(api.connections.disconnect, { provider: 'garmin' })).toEqual({
      disconnected: true,
    });
    await flush(t);
    const left = (await activities(t)).map((r) => r._id).sort();
    expect(left).toEqual([first._id, native].sort());
    expect(await t.run((ctx) => ctx.db.query('activityConnections').collect())).toEqual([]);
  });

  test('the maker letting go forgets the connection and the unposted skates', async () => {
    const { t, user, externalUserId } = await world();
    await deliver(t, user.id, line(20));
    vi.advanceTimersByTime(1000);
    expect(
      await t.mutation(internal.deliveries.forgetConnection, {
        provider: 'garmin',
        externalUserId,
      }),
    ).toEqual({ forgotten: true });
    await flush(t);
    expect(await activities(t)).toEqual([]);
    expect(await timesRows(t)).toEqual([]);
    expect(
      await t.mutation(internal.deliveries.forgetConnection, {
        provider: 'garmin',
        externalUserId,
      }),
    ).toEqual({ forgotten: false });
  });

  test('dropping a skate on its own keeps one a report has taken since', async () => {
    const { t, user, bodyId } = await world();
    await t.run((ctx) =>
      ctx.db.insert('featureFlags', { key: 'garmin-posts', enabled: true, updatedAt: T0 }),
    );
    await deliver(t, user.id, line(20));
    await deliver(t, user.id, line(20, { start: T0 + 30 * 60_000, lng0: 0.3 }));
    const [taken, loose] = await activities(t);
    if (!taken || !loose) throw new Error('two skates');
    await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId: taken._id,
      skateEndTime: Date.now() - 60_000,
    });
    const drop = (activityId: Id<'gpsActivities'>) =>
      t.mutation(internal.deliveries.dropDeliveredSkate, { activityId });
    expect(await drop(taken._id)).toBe(false);
    expect(await drop(loose._id)).toBe(true);
    expect(await drop(loose._id)).toBe(false);
    expect((await activities(t)).map((r) => r._id)).toEqual([taken._id]);
  });

  test('a bell row is handed to the copy that stayed; other rows and older ones are left', async () => {
    const { t, user } = await world();
    await deliver(t, user.id, line(20));
    await deliver(t, user.id, line(20, { start: T0 + 30 * 60_000, lng0: 0.3 }));
    const [a, b] = await activities(t);
    if (!a || !b) throw new Error('two skates');
    const other = await bell(t, user.id, b._id);
    const mine = await bell(t, user.id, a._id);
    await t.mutation(internal.deliveries.dropBellRows, {
      userId: user.id,
      activityId: a._id,
      since: a._creationTime,
      handTo: b._id,
    });
    expect((await t.run((ctx) => ctx.db.get(mine)))?.payload).toEqual({
      activityId: b._id,
      startTime: T0,
    });
    expect((await t.run((ctx) => ctx.db.get(other)))?.payload).toEqual({
      activityId: b._id,
      startTime: T0,
    });
    // One older than the skate is never read.
    const older = await t.run((ctx) =>
      ctx.db.insert('notifications', {
        userId: user.id,
        type: 'activity_detected',
        payload: { activityId: b._id },
        createdAt: T0,
      }),
    );
    vi.setSystemTime(T0 + 3 * HOUR);
    await deliver(t, user.id, line(20, { start: T0 + 2 * HOUR + 30 * 60_000, lng0: 0.4 }));
    const c = (await activities(t)).find((r) => r.startTime === T0 + 2 * HOUR + 30 * 60_000);
    if (!c) throw new Error('a third');
    expect(
      await t.mutation(internal.deliveries.dropBellRows, {
        userId: user.id,
        activityId: b._id,
        since: c._creationTime,
      }),
    ).toEqual({ changed: 0 });
    expect(await t.run((ctx) => ctx.db.get(older))).not.toBeNull();
  });

  test('a watch copy that loses the dedup to our own recording is deleted, its bell row handed on', async () => {
    const { t, user } = await world();
    const native = await user.as.mutation(api.gpsActivities.ingestTrack, {
      idempotencyKey: 's-1',
      path: { type: 'LineString', coordinates: line(20).map((p) => [p.lng, p.lat]) },
      startTime: T0,
      endTime: T0 + 19 * 60_000,
    });
    await deliver(t, user.id, line(20));
    const watch = (await activities(t)).find((r) => r.provider === 'garmin');
    if (!watch) throw new Error('the watch copy');
    const bellRow = await bell(t, user.id, watch._id);
    await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, { now: T0 + 6 * HOUR });
    await flush(t);
    const left = await activities(t);
    expect(left.map((r) => r._id)).toEqual([native]);
    expect(await timesRows(t)).toEqual([]);
    expect((await t.run((ctx) => ctx.db.get(bellRow)))?.payload).toMatchObject({
      activityId: native,
    });
  });
});

describe('posting a watch skate', () => {
  async function postable() {
    const w = await world();
    await deliver(w.t, w.user.id, line(20));
    const [row] = await activities(w.t);
    if (!row) throw new Error('a skate');
    const post = () =>
      w.user.as.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: w.bodyId,
        activityId: row._id,
        skateEndTime: Date.now() - 60_000,
      });
    return { ...w, row, post };
  }

  test('is refused while posting is closed, the default', async () => {
    const { t, post } = await postable();
    await expect(post()).rejects.toThrow(WATCH_WORDS.postingClosed('Garmin'));
    expect(await t.run((ctx) => ctx.db.query('reports').collect())).toEqual([]);
  });

  test('open to invitees: an invitee may, anyone else may not', async () => {
    const { t, user, post } = await postable();
    await t.run((ctx) =>
      ctx.db.insert('featureFlags', { key: 'garmin-posts-invited', enabled: true, updatedAt: T0 }),
    );
    await expect(post()).rejects.toThrow(WATCH_WORDS.postingClosed('Garmin'));
    await t.run((ctx) =>
      ctx.db.insert('watchInvites', {
        userId: user.id,
        provider: 'garmin',
        invitedAt: T0,
        invitedBy: user.id,
      }),
    );
    await post();
  });

  test('open to everyone: the report takes the skate, and the times are dropped', async () => {
    const { t, row, post } = await postable();
    await t.run((ctx) =>
      ctx.db.insert('featureFlags', { key: 'garmin-posts', enabled: true, updatedAt: T0 }),
    );
    const reportId = await post();
    expect(await t.run((ctx) => ctx.db.get(row._id))).toMatchObject({
      linkedReportId: reportId,
      promptState: 'converted',
    });
    expect(await timesRows(t)).toEqual([]);
  });

  test('past its seven days it can’t be posted, though it is kept', async () => {
    const { t, post } = await postable();
    await t.run((ctx) =>
      ctx.db.insert('featureFlags', { key: 'garmin-posts', enabled: true, updatedAt: T0 }),
    );
    vi.setSystemTime(T0 + 8 * DAY);
    await expect(post()).rejects.toThrow(STALE_REPORT_MESSAGE);
    expect(await activities(t)).toHaveLength(1);
  });
});

describe('the owner’s reads', () => {
  test('myWatchSkates: postable newest first, dismissed at the bottom, then reported; too old unlisted', async () => {
    const { t, user, bodyId } = await world();
    await t.run((ctx) =>
      ctx.db.insert('featureFlags', { key: 'garmin-posts', enabled: true, updatedAt: T0 }),
    );
    await deliver(t, user.id, line(20, { start: T0 - 9 * DAY }), { ignoreSeason: true });
    await deliver(t, user.id, line(20, { start: T0 - HOUR }), { deviceModel: 'fēnix 8' });
    await deliver(t, user.id, line(20, { start: T0 - 2 * HOUR }));
    await deliver(t, user.id, line(20, { start: T0 - 3 * HOUR }));
    await deliver(t, user.id, line(20, { start: T0 - 30 * 60_000 }));
    const rows = await activities(t);
    const at = (start: number) => rows.find((r) => r.startTime === start)?._id;
    await t.run((ctx) =>
      ctx.db.patch(at(T0 - 30 * 60_000) as Id<'gpsActivities'>, { promptState: 'dismissed' }),
    );
    await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId: at(T0 - 3 * HOUR) as Id<'gpsActivities'>,
      skateEndTime: Date.now() - 60_000,
    });
    const list = await user.as.query(api.deliveries.myWatchSkates, {});
    expect(list.map((s) => [s.startTime, s.state, s.dismissed])).toEqual([
      [T0 - HOUR, 'postable', false],
      [T0 - 2 * HOUR, 'postable', false],
      [T0 - 30 * 60_000, 'postable', true],
      [T0 - 3 * HOUR, 'reported', false],
    ]);
    expect(list[0]).toMatchObject({ credit: 'Garmin fēnix 8', waterBodyName: 'Shelburne Pond' });
    expect(list[1]?.credit).toBe('Garmin');
    expect(
      await t.withIdentity({ subject: 'nobody' }).query(api.deliveries.myWatchSkates, {}),
    ).toEqual([]);
    expect(await t.query(api.deliveries.myWatchSkates, {})).toEqual([]);
  });

  /** The person's own file of a skate, and a report posted from it. */
  async function postFromFile(
    w: Awaited<ReturnType<typeof world>>,
    { start = T0, key = 'gpx:r1:1:2:20', bodyId = w.bodyId, posted = true } = {},
  ) {
    const file = await w.user.as.mutation(api.gpsActivities.ingestTrack, {
      idempotencyKey: key,
      provider: 'gpx',
      path: { type: 'LineString', coordinates: line(20).map((p) => [p.lng, p.lat]) },
      startTime: start,
      endTime: start + 19 * 60_000,
    });
    if (!posted) return { file, reportId: undefined };
    const reportId = await w.user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId: file,
      skateEndTime: start + 19 * 60_000,
    });
    return { file, reportId };
  }

  test('a watch skate whose file was posted isn’t offered: it’s on that report, whichever was asked about', async () => {
    const w = await world();
    const { t, user } = w;
    await deliver(t, user.id, line(20));
    await deliver(t, user.id, line(20, { start: T0 - 2 * HOUR }));
    const watch = (await activities(t)).find((r) => r.startTime === T0);
    if (!watch) throw new Error('a skate');
    const states = async () =>
      (await user.as.query(api.deliveries.myWatchSkates, {})).map((s) => [
        s.startTime,
        s.state,
        s.linkedReportId,
      ]);
    // They were invited before they posted, so the hourly dedup has nothing pending to settle.
    await t.run((ctx) => ctx.db.patch(watch._id, { promptState: 'prompted' }));
    expect(await states()).toEqual([
      [T0, 'postable', undefined],
      [T0 - 2 * HOUR, 'postable', undefined],
    ]);
    // The device trimmed it differently: two minutes in, not the same start.
    const { file, reportId } = await postFromFile(w, {
      start: T0 + 2 * 60_000,
      key: 'gpx:r2:1:2:20',
    });
    const after = [
      [T0 - 2 * HOUR, 'postable', undefined],
      [T0, 'reported', reportId],
    ];
    expect(await states()).toEqual(after);
    expect(await user.as.query(api.deliveries.skateForSheet, { activityId: watch._id })).toEqual({
      state: 'posted',
      reportId,
    });
    // The sweep leaves it: neither copy is waiting to be asked about, and the report keeps its file.
    await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, { now: T0 + 6 * HOUR });
    await flush(t);
    expect(await states()).toEqual(after);
    expect((await t.run((ctx) => ctx.db.get(reportId as Id<'reports'>)))?.activityId).toBe(file);
  });

  test('a report posted from their own file keeps it when the sweep finds the watch’s copy', async () => {
    const w = await world();
    const { t, user } = w;
    const { file, reportId } = await postFromFile(w);
    // It arrives after, still to be invited to.
    await deliver(t, user.id, line(20));
    expect(await activities(t)).toHaveLength(2);
    expect((await user.as.query(api.deliveries.myWatchSkates, {})).map((s) => s.state)).toEqual([
      'reported',
    ]);
    await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, { now: T0 + 6 * HOUR });
    await flush(t);
    expect((await activities(t)).map((r) => r._id)).toEqual([file]);
    expect((await t.run((ctx) => ctx.db.get(reportId as Id<'reports'>)))?.activityId).toBe(file);
    expect((await t.run((ctx) => ctx.db.get(file)))?.linkedReportId).toBe(reportId);
  });

  test('one report’s file answers for every watch’s copy, however many files are on none', async () => {
    const w = await world();
    const { t, user } = w;
    // Two devices saw it, and a file of each of twenty-five others' times is on no report.
    await deliver(t, user.id, line(20));
    await deliver(t, user.id, line(20, { start: T0 + 4 * 60_000 }));
    await deliver(t, user.id, line(20, { start: T0 - 3 * HOUR }));
    for (let k = 0; k < 25; k++) {
      await postFromFile(w, { start: T0 + k * 1000, key: `gpx:n${k}:1:2:20`, posted: false });
    }
    const { reportId } = await postFromFile(w, { start: T0 + 60_000 });
    expect(
      (await user.as.query(api.deliveries.myWatchSkates, {})).map((s) => [
        s.startTime,
        s.linkedReportId,
      ]),
    ).toEqual([
      [T0 - 3 * HOUR, undefined],
      [T0 + 4 * 60_000, reportId],
      [T0, reportId],
    ]);
  });

  test('twenty-five reports posted since, of other skates, don’t hide the one it’s on', async () => {
    const w = await world();
    const { t, user } = w;
    await deliver(t, user.id, line(20));
    const { file, reportId } = await postFromFile(w, { start: T0 + 60_000 });
    // Each from a track of its own, hours from this one: more than are read.
    await t.run(async (ctx) => {
      const track = await ctx.db.get(file as Id<'gpsActivities'>);
      const report = await ctx.db.get(reportId as Id<'reports'>);
      if (!track || !report) throw new Error('a report from a file');
      const { _id: _t, _creationTime: _tc, linkedReportId, ...copy } = track;
      const { _id: _r, _creationTime: _rc, ...another } = report;
      for (let k = 0; k < 25; k++) {
        const startTime = T0 - (k + 2) * HOUR;
        const activityId = await ctx.db.insert('gpsActivities', {
          ...copy,
          providerActivityId: `gpx:other-${k}`,
          startTime,
          endTime: startTime + 19 * 60_000,
        });
        const its = await ctx.db.insert('reports', {
          ...another,
          activityId,
          skateEndTime: startTime + 19 * 60_000,
        });
        await ctx.db.patch(activityId, { linkedReportId: its });
      }
    });
    const [listed] = await user.as.query(api.deliveries.myWatchSkates, {});
    expect(listed).toMatchObject({ state: 'reported', linkedReportId: reportId });
    expect(
      await user.as.query(api.deliveries.skateForSheet, {
        activityId: listed?.activityId as Id<'gpsActivities'>,
      }),
    ).toEqual({ state: 'posted', reportId });
  });

  test('two dozen skates each posted from a file are each on that report, and one that wasn’t is on none', async () => {
    const w = await world();
    const { t, user, bodyId } = w;
    // Twenty-four skates the watch and a file both have, each posted from its file.
    const starts = Array.from({ length: 24 }, (_, k) => T0 - k * 3 * HOUR);
    for (const start of starts) await deliver(t, user.id, line(20, { start }));
    // And one on no report, whose times the newest one's author has put on theirs.
    const unposted = T0 - 80 * HOUR;
    await deliver(t, user.id, line(20, { start: unposted }));
    const { file, reportId } = await postFromFile(w, { start: T0 - 100 * HOUR });
    await t.run(async (ctx) => {
      const track = await ctx.db.get(file as Id<'gpsActivities'>);
      const report = await ctx.db.get(reportId as Id<'reports'>);
      if (!track || !report) throw new Error('a report from a file');
      const { _id: _t, _creationTime: _tc, linkedReportId, ...copy } = track;
      const { _id: _r, _creationTime: _rc, ...another } = report;
      for (const start of starts) {
        const times = { startTime: start + 60_000, endTime: start + 19 * 60_000 };
        const stated = start === T0 ? unposted : start;
        const activityId = await ctx.db.insert('gpsActivities', {
          ...copy,
          ...times,
          providerActivityId: `gpx:of-${start}`,
        });
        const its = await ctx.db.insert('reports', {
          ...another,
          activityId,
          waterBodyId: bodyId,
          skateStartTime: stated + 60_000,
          skateEndTime: stated + 19 * 60_000,
        });
        await ctx.db.patch(activityId, { linkedReportId: its });
      }
    });
    const list = await user.as.query(api.deliveries.myWatchSkates, {});
    expect(list.map((s) => [s.startTime, s.state])).toEqual([
      [unposted, 'postable'],
      ...starts.map((start) => [start, 'reported']),
    ]);
    expect(new Set(list.slice(1).map((s) => s.linkedReportId)).size).toBe(24);
  });

  test('the track says whose copy a report is of, whatever times its author gave it', async () => {
    const w = await world();
    const { t, user } = w;
    await deliver(t, user.id, line(20));
    await deliver(t, user.id, line(20, { start: T0 - 5 * HOUR }));
    // The first skate's file, on a report that says the second's times.
    const { reportId } = await postFromFile(w, { start: T0 + 60_000 });
    await t.run((ctx) =>
      ctx.db.patch(reportId as Id<'reports'>, {
        skateStartTime: T0 - 5 * HOUR,
        skateEndTime: T0 - 5 * HOUR + 19 * 60_000,
      }),
    );
    expect(
      (await user.as.query(api.deliveries.myWatchSkates, {})).map((s) => [
        s.startTime,
        s.linkedReportId,
      ]),
    ).toEqual([
      [T0 - 5 * HOUR, undefined],
      [T0, reportId],
    ]);
  });

  test('is offered again once they delete the report posted from the file', async () => {
    const w = await world();
    const { t, user } = w;
    await deliver(t, user.id, line(20));
    const { reportId } = await postFromFile(w);
    const state = async () =>
      (await user.as.query(api.deliveries.myWatchSkates, {})).map((s) => s.state);
    expect(await state()).toEqual(['reported']);
    await user.as.mutation(api.reports.remove, { reportId: reportId as Id<'reports'> });
    expect(await state()).toEqual(['postable']);
    const watch = (await activities(t)).find((r) => r.provider === 'garmin');
    expect(
      await user.as.query(api.deliveries.skateForSheet, {
        activityId: watch?._id as Id<'gpsActivities'>,
      }),
    ).toMatchObject({ state: 'postable' });
  });

  test('someone else’s report, another skate’s, or a file on no report says nothing of this one', async () => {
    const w = await world();
    const { t, user } = w;
    await deliver(t, user.id, line(20));
    const other = await seedUser(t, 'other');
    await postFromFile({ ...w, user: other });
    await postFromFile(w, { posted: false, key: 'gpx:r2:1:2:20' });
    await postFromFile(w, { start: T0 + 11 * 60_000, key: 'gpx:r3:1:2:20' });
    expect((await user.as.query(api.deliveries.myWatchSkates, {})).map((s) => s.state)).toEqual([
      'postable',
    ]);
    const [watch] = (await activities(t)).filter((r) => r.provider === 'garmin');
    expect(
      await user.as.query(api.deliveries.skateForSheet, { activityId: watch?._id as never }),
    ).toMatchObject({ state: 'postable' });
  });

  test('skateForSheet: the owner’s postable skate with its times; posted, too old, gone', async () => {
    const { t, user, bodyId } = await world();
    const stranger = await seedUser(t, 'stranger');
    await deliver(t, user.id, line(20));
    const [row] = await activities(t);
    if (!row) throw new Error('a skate');
    const sheet = await user.as.query(api.deliveries.skateForSheet, { activityId: row._id });
    expect(sheet).toMatchObject({ state: 'postable', credit: 'Garmin', waterBodyId: bodyId });
    expect(sheet.state === 'postable' && sheet.track?.times).toEqual(line(20).map((p) => p.t));
    expect(await stranger.as.query(api.deliveries.skateForSheet, { activityId: row._id })).toEqual({
      state: 'gone',
    });
    expect(await t.query(api.deliveries.skateForSheet, { activityId: row._id })).toEqual({
      state: 'gone',
    });
    vi.setSystemTime(T0 + 8 * DAY);
    expect(await user.as.query(api.deliveries.skateForSheet, { activityId: row._id })).toEqual({
      state: 'tooOld',
    });
    vi.setSystemTime(T0 + 15 * DAY);
    expect(await user.as.query(api.deliveries.skateForSheet, { activityId: row._id })).toEqual({
      state: 'gone',
    });
    vi.setSystemTime(T0 + 2 * HOUR);
    await t.run((ctx) =>
      ctx.db.insert('featureFlags', { key: 'garmin-posts', enabled: true, updatedAt: T0 }),
    );
    const reportId = await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId: row._id,
      skateEndTime: Date.now() - 60_000,
    });
    expect(await user.as.query(api.deliveries.skateForSheet, { activityId: row._id })).toEqual({
      state: 'posted',
      reportId,
    });
  });

  test('a near-only skate opens the sheet with no track', async () => {
    const { t, user } = await world();
    await deliver(t, user.id, line(20, { lng0: 1.0004, lng1: 1.0008 }));
    const [row] = await activities(t);
    if (!row) throw new Error('a skate');
    expect(
      await user.as.query(api.deliveries.skateForSheet, { activityId: row._id }),
    ).toMatchObject({ state: 'postable', track: null });
  });

  test('a posted watch skate’s track carries its device credit to everyone who sees it', async () => {
    const { t, user, bodyId } = await world();
    await t.run((ctx) =>
      ctx.db.insert('featureFlags', { key: 'garmin-posts', enabled: true, updatedAt: T0 }),
    );
    await deliver(t, user.id, line(20), { deviceModel: 'Forerunner 965' });
    const [row] = await activities(t);
    if (!row) throw new Error('a skate');
    const reportId = await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId: row._id,
      skateEndTime: Date.now() - 60_000,
    });
    const view = await t
      .withIdentity({ subject: 'reader' })
      .query(api.gpsActivities.getForReport, { reportId });
    expect(view?.credit).toBe('Garmin Forerunner 965');
  });
});

describe('what the review found', () => {
  /**
   * One person's full tracks, every one at the 8,192 points a row can hold with an elevation and a
   * time per point, all starting within the dedup's ten minutes: each delete then reads the most
   * rows around it (B09 §20). A pass of ten read past the 16 MiB limit here.
   */
  async function fullTracksInOneWindow(
    t: T,
    userId: Id<'profiles'>,
    bodyId: Id<'waterBodies'>,
    count = 14,
  ) {
    const n = 8192;
    const coordinates = Array.from({ length: n }, (_, i) => [
      0.2 + (0.6 * i) / (n - 1) + Math.sin(i) * 1.234567e-5,
      0.5 + Math.cos(i) * 1.234567e-5,
      29.123456789012 + Math.sin(i / 7),
    ]);
    const times = Array.from({ length: n }, (_, i) => T0 + i * 250);
    for (let k = 0; k < count; k++) {
      await t.run(async (ctx) => {
        const activityId = await ctx.db.insert('gpsActivities', {
          userId,
          provider: 'garmin',
          providerActivityId: `full-${k}`,
          sportType: 'IceSkate',
          startTime: T0 + k * 20_000,
          endTime: T0 + k * 20_000 + n * 250,
          path: { type: 'LineString', coordinates },
          waterBodyId: bodyId,
          deviceModel: 'Forerunner 970',
          promptState: 'pending',
          detectedAt: T0,
        });
        await ctx.db.insert('heldTrackTimes', { activityId, userId, times });
      });
    }
  }

  test('the expiry deletes full tracks a few a pass, inside the read limit, and finishes', async () => {
    const { t, user, bodyId } = await world();
    await fullTracksInOneWindow(t, user.id, bodyId);
    vi.setSystemTime(T0 + DELIVERY_KEEP.keepMs);
    expect(await t.mutation(internal.deliveries.expireHeld, {})).toEqual({
      expired: HELD_DELETE_BATCH,
      healed: 0,
      more: true,
    });
    await flush(t);
    expect(await activities(t)).toEqual([]);
    expect(await timesRows(t)).toEqual([]);
  });

  test('a disconnect deletes full tracks a few a pass, inside the read limit, and finishes', async () => {
    const { t, user, bodyId } = await world();
    await fullTracksInOneWindow(t, user.id, bodyId);
    expect(
      await t.mutation(internal.deliveries.dropUnposted, {
        userId: user.id,
        provider: 'garmin',
        arrivedBefore: Date.now(),
      }),
    ).toEqual({ deleted: HELD_DELETE_BATCH });
    await flush(t);
    expect(await activities(t)).toEqual([]);
    expect(await timesRows(t)).toEqual([]);
  });

  test('the list stays inside the read limit with full tracks, and more full copies than it reads', async () => {
    const { t, user, bodyId } = await world();
    // As many as it lists.
    await fullTracksInOneWindow(t, user.id, bodyId, 30);
    const [full] = await activities(t);
    if (!full) throw new Error('a track');
    const { _id, _creationTime, deviceModel, ...copy } = full;
    const reportId = await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: Date.now() - 60_000,
    });
    // More copies of them all than it reads, the first of them on the report.
    for (let k = 0; k < 45; k++) {
      await t.run(async (ctx) => {
        await ctx.db.insert('gpsActivities', {
          ...copy,
          provider: 'gpx',
          providerActivityId: `gpx:full-${k}`,
          startTime: T0 + k,
          ...(k === 0 ? { linkedReportId: reportId } : {}),
        });
      });
    }
    const list = await user.as.query(api.deliveries.myWatchSkates, {});
    expect(list).toHaveLength(30);
    expect(new Set(list.map((s) => s.state))).toEqual(new Set(['reported']));
  });

  test('a skate that ended more than seven days ago is never kept', async () => {
    const { t, user } = await world();
    const out = await deliver(t, user.id, line(20, { start: T0 - 8 * DAY }));
    expect(out).toBe('tooOld');
    expect(await activities(t)).toEqual([]);
  });

  test('skipping the season window is refused off dev, whoever asks', async () => {
    const { t } = await world();
    vi.unstubAllEnvs();
    await expect(
      t.query(internal.deliveries.arrivalCheck, {
        provider: 'garmin',
        externalUserId: 'x',
        providerActivityId: 'x',
        startTime: T0,
        samples: [{ lat: 0.5, lng: 0.5 }],
        ignoreSeason: true,
      }),
    ).rejects.toThrow(/Only on dev/);
  });

  test('a near-only skate keeps one lake and no moving time', async () => {
    const { t, bodyId, externalUserId } = await world();
    await t.mutation(internal.deliveries.storeDelivery, {
      provider: 'garmin',
      externalUserId,
      providerActivityId: 'near',
      startTime: T0,
      endTime: T0 + HOUR,
      elapsedSeconds: 3000,
      waterBodyIds: [bodyId, bodyId],
    });
    const [row] = await activities(t);
    expect(row?.waterBodyId).toBe(bodyId);
    expect(row?.waterBodyIds).toBeUndefined();
    expect(row?.elapsedSeconds).toBeUndefined();
  });

  test('a posted skate stuck in an unposted state is put right, and the expiry gets past it', async () => {
    const { t, user, bodyId } = await world();
    // A real report to point at: one posted from a delivered skate.
    await t.run((ctx) =>
      ctx.db.insert('featureFlags', { key: 'garmin-posts', enabled: true, updatedAt: T0 }),
    );
    await deliver(t, user.id, line(20, { start: T0 + 30 * 60_000 }));
    const [posted] = await activities(t);
    if (!posted) throw new Error('a skate');
    const reportId = await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId: posted._id,
      skateEndTime: Date.now() - 60_000,
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < 12; i++) {
        await ctx.db.insert('gpsActivities', {
          userId: user.id,
          provider: 'garmin',
          providerActivityId: `posted-${i}`,
          sportType: 'IceSkate',
          startTime: T0 - i * HOUR,
          waterBodyId: bodyId,
          promptState: 'dismissed',
          linkedReportId: reportId,
          detectedAt: T0 - DAY,
        });
      }
      await ctx.db.insert('gpsActivities', {
        userId: user.id,
        provider: 'garmin',
        providerActivityId: 'unposted',
        sportType: 'IceSkate',
        startTime: T0 - 20 * HOUR,
        waterBodyId: bodyId,
        promptState: 'dismissed',
        detectedAt: T0 - DAY,
      });
    });
    vi.setSystemTime(T0 + DELIVERY_KEEP.keepMs);
    await t.mutation(internal.deliveries.expireHeld, {});
    await flush(t);
    const left = await activities(t);
    expect(left).toHaveLength(13);
    expect(left.every((r) => r.promptState === 'converted')).toBe(true);
  });

  test('the owner can’t mark a held skate posted, and a posted one’s state stays', async () => {
    const { t, user, bodyId } = await world();
    await deliver(t, user.id, line(20));
    const [row] = await activities(t);
    if (!row) throw new Error('a skate');
    await expect(
      user.as.mutation(api.gpsActivities.setPromptState, {
        activityId: row._id,
        promptState: 'converted',
      }),
    ).rejects.toThrow(/Post a report/);
    await user.as.mutation(api.gpsActivities.setPromptState, {
      activityId: row._id,
      promptState: 'dismissed',
    });
    expect((await t.run((ctx) => ctx.db.get(row._id)))?.promptState).toBe('dismissed');
    await t.run((ctx) =>
      ctx.db.insert('featureFlags', { key: 'garmin-posts', enabled: true, updatedAt: T0 }),
    );
    await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId: row._id,
      skateEndTime: Date.now() - 60_000,
    });
    await user.as.mutation(api.gpsActivities.setPromptState, {
      activityId: row._id,
      promptState: 'dismissed',
    });
    expect((await t.run((ctx) => ctx.db.get(row._id)))?.promptState).toBe('converted');
  });

  test('a held skate is no evidence of a lake’s use; a posted one is', async () => {
    const { t, user, bodyId } = await world();
    await deliver(t, user.id, line(20));
    expect(await t.run((ctx) => lastActivityOf(ctx, bodyId))).toBeNull();
    await t.run((ctx) =>
      ctx.db.insert('featureFlags', { key: 'garmin-posts', enabled: true, updatedAt: T0 }),
    );
    const [row] = await activities(t);
    if (!row) throw new Error('a skate');
    await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId: row._id,
      skateEndTime: T0 + 19 * 60_000,
    });
    expect((await t.run((ctx) => lastActivityOf(ctx, bodyId)))?.kind).toBeDefined();
  });

  test('held skates on a busy lake don’t hide the recording under them', async () => {
    const { t, user, bodyId } = await world();
    await t.run(async (ctx) => {
      await ctx.db.insert('gpsActivities', {
        userId: user.id,
        provider: 'native',
        providerActivityId: 'recorded',
        sportType: 'IceSkate',
        startTime: T0 - DAY,
        endTime: T0 - DAY + HOUR,
        waterBodyId: bodyId,
        promptState: 'converted',
        detectedAt: T0 - DAY,
      });
      // Ingested after it, so the newest-first read meets every one of them first.
      // As many as the read steps past: one fewer than the 26 that would end it.
      for (let i = 0; i < 25; i++) {
        await ctx.db.insert('gpsActivities', {
          userId: user.id,
          provider: 'garmin',
          providerActivityId: `held-${i}`,
          sportType: 'IceSkate',
          startTime: T0 + i * HOUR,
          endTime: T0 + i * HOUR + HOUR,
          waterBodyId: bodyId,
          promptState: 'pending',
          detectedAt: T0,
        });
      }
    });
    expect(await t.run((ctx) => lastActivityOf(ctx, bodyId))).toEqual({
      at: T0 - DAY + HOUR,
      kind: 'track',
    });
  });

  test('a drop takes only what arrived before it was asked for, across its passes', async () => {
    const { t, user } = await world();
    for (let i = 0; i < HELD_DELETE_BATCH + 1; i++) {
      await deliver(t, user.id, line(20, { start: T0 - (i + 1) * 2 * HOUR }));
    }
    vi.advanceTimersByTime(60_000);
    const asked = Date.now();
    vi.advanceTimersByTime(60_000);
    // The new account's skate lands while the drop runs, in the middle of its start order.
    await deliver(t, user.id, line(20, { start: T0 - 3 * HOUR }));
    await t.mutation(internal.deliveries.dropUnposted, {
      userId: user.id,
      provider: 'garmin',
      arrivedBefore: asked,
    });
    await flush(t);
    const left = await activities(t);
    expect(left.map((r) => r.startTime)).toEqual([T0 - 3 * HOUR]);
    expect(await timesRows(t)).toHaveLength(1);
  });

  test('a watch copy over a skate already reported from an import goes; the import stands', async () => {
    const { t, user, bodyId } = await world();
    const gpxId = await user.as.mutation(api.gpsActivities.ingestTrack, {
      idempotencyKey: 'file-1',
      provider: 'gpx',
      path: { type: 'LineString', coordinates: line(20).map((p) => [p.lng, p.lat]) },
      startTime: T0,
      endTime: T0 + 19 * 60_000,
    });
    await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      activityId: gpxId,
      skateEndTime: T0 + 19 * 60_000,
    });
    await deliver(t, user.id, line(20));
    await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, { now: T0 + 6 * HOUR });
    await flush(t);
    const left = await activities(t);
    expect(left.map((r) => r._id)).toEqual([gpxId]);
    expect(left[0]?.supersededByActivityId).toBeUndefined();
    expect(left[0]?.promptState).toBe('converted');
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toEqual([]);
  });

  test('a deleted dedup loser hands the copies it had beaten to the winner', async () => {
    const { t, user, bodyId } = await world();
    const ids = await t.run(async (ctx) => {
      const base = {
        userId: user.id,
        sportType: 'IceSkate',
        startTime: T0,
        waterBodyId: bodyId,
        detectedAt: T0,
      };
      const native = await ctx.db.insert('gpsActivities', {
        ...base,
        provider: 'native',
        providerActivityId: 'n',
        promptState: 'pending',
      });
      const watch = await ctx.db.insert('gpsActivities', {
        ...base,
        provider: 'garmin',
        providerActivityId: 'w',
        promptState: 'pending',
      });
      const file = await ctx.db.insert('gpsActivities', {
        ...base,
        provider: 'gpx',
        providerActivityId: 'f',
        promptState: 'dismissed',
        supersededByActivityId: watch,
      });
      return { native, watch, file };
    });
    await t.run(async (ctx) => {
      const w = await ctx.db.get(ids.watch);
      if (w) await deleteDeliveredSkate(ctx, w, { handTo: ids.native });
    });
    expect((await t.run((ctx) => ctx.db.get(ids.file)))?.supersededByActivityId).toBe(ids.native);
  });

  test('the list hands back a thinned drawing of a long track', async () => {
    const { t, user } = await world();
    await deliver(t, user.id, line(600, { stepMs: 1000 }));
    const [skate] = await user.as.query(api.deliveries.myWatchSkates, {});
    expect(skate?.path?.coordinates.length).toBe(256);
    expect(skate?.path?.coordinates[0]).toEqual([0.2, 0.5, 100]);
  });
});
