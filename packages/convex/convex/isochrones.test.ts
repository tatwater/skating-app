import { driveTimeZones, ISOCHRONE_METERS, ISOCHRONES, type IsochroneAsker } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { aMinuteLater, inMidwinter } from './clock.testing';
import { apiCallDayMs, ORS_PROVIDER } from './lib/apiMeter';
import { failingWorkOf } from './lib/cronJobState';
import { isochronesSpent } from './lib/limits';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

// Seeded from the clock, then counted by the day.
beforeEach(inMidwinter);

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

/** Seed a profile with an optional private home coord; returns its id. */
async function seedProfile(
  t: ReturnType<typeof convexTest>,
  home?: { lat: number; lng: number },
  over: Partial<Doc<'profiles'>> = {},
): Promise<Id<'profiles'>> {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'clerk_a',
      displayName: 'a',
      username: 'a',
      ...(home ? { homeCoord: home } : {}),
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
      ...over,
    }),
  );
}

function square(half: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [-half, -half],
        [half, -half],
        [half, half],
        [-half, half],
        [-half, -half],
      ],
    ],
  };
}

/** A fake ORS isochrone FeatureCollection with 30/60-min band polygons. */
function orsResponse() {
  return {
    features: [
      { properties: { value: 1800 }, geometry: square(0.5) },
      { properties: { value: 3600 }, geometry: square(1) },
    ],
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The ORS meter's rows. */
const orsMeter = async (t: ReturnType<typeof convexTest>) =>
  (await t.run((ctx) => ctx.db.query('externalApiCalls').collect())).filter(
    (r) => r.provider === ORS_PROVIDER,
  );

type T = ReturnType<typeof convexTest>;
const HOME = { lat: 44, lng: -72 };
const AWAY = { lat: 45, lng: -73 };
const profileOf = (t: T, id: Id<'profiles'>) => t.run((ctx) => ctx.db.get(id));
const failures = (t: T) => t.run((ctx) => ctx.db.query('jobFailures').collect());
const recompute = (t: T, userId: Id<'profiles'>) =>
  t.action(internal.isochrones.recompute, { userId });

/** ORS answering `status`, with both bands when it is 200 and no `body` is given. */
function stubOrs(status = 200, body: unknown = orsResponse()) {
  vi.stubEnv('ORS_API_KEY', 'test-key');
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Today's meter, set to what has been asked for already. */
const spend = (t: T, provider: string, calls: number, now = Date.now()) =>
  t.run(async (ctx) => {
    const dayMs = apiCallDayMs(now);
    const rows = await ctx.db.query('externalApiCalls').collect();
    const row = rows.find((r) => r.provider === provider && r.dayMs === dayMs);
    if (row) await ctx.db.patch(row._id, { calls, updatedAt: now });
    else {
      const counted = { provider, dayMs, calls, weightedCalls: calls, updatedAt: now };
      await ctx.db.insert('externalApiCalls', counted);
    }
  });
/** What a retry may bring the day to, with nothing yet asked for by the daily one. */
const RETRY_LINE = ISOCHRONES.perDay - ISOCHRONES.keptForDailyRetry - ISOCHRONES.keptForPeople;

/** The recomputes waiting to run, soonest first. */
const waiting = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query('_scheduled_functions').collect())
      .filter((r) => r.name.includes('recompute') && r.state.kind === 'pending')
      .sort((a, b) => a.scheduledTime - b.scheduledTime),
  );

/** Run the one recompute waiting, as the scheduler would call it. */
async function runWaiting(t: T) {
  const [job, ...more] = await waiting(t);
  expect(more).toEqual([]);
  if (job === undefined) throw new Error('nothing waiting');
  await t.run((ctx) => ctx.scheduler.cancel(job._id));
  await t.action(internal.isochrones.recompute, job.args[0]);
}

describe('isochrones.recompute', () => {
  test('stores ORS 30/60 bands + the crow-flies outer radius when a home is set', async () => {
    const t = convexTestWithGeo();
    const userId = (await seedProfile(t, { lat: 44, lng: -72 })) as Id<'profiles'>;
    vi.stubEnv('ORS_API_KEY', 'test-key');
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify(orsResponse()), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await t.action(internal.isochrones.recompute, { userId });

    const p = await t.run((ctx) => ctx.db.get(userId));
    expect(p?.cachedIsochrones?.band30).toEqual(square(0.5));
    expect(p?.cachedIsochrones?.band60).toEqual(square(1));
    expect(p?.outerRadiusMeters).toBeGreaterThan(100_000); // 45 mph × 90 min ≈ 108 km
    expect(p?.cachedIsochronesAt).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledOnce();
    // Metered once for the one request (B01-8e, ruling 7): today's `ors` row, one call of weight 1.
    expect(await orsMeter(t)).toMatchObject([{ provider: 'ors', calls: 1, weightedCalls: 1 }]);
    // A second recompute adds to the same day's row.
    await t.action(internal.isochrones.recompute, { userId });
    expect(await orsMeter(t)).toMatchObject([{ calls: 2, weightedCalls: 2 }]);
  });

  test('still stores the outer radius when ORS fails (90-band survives)', async () => {
    const t = convexTestWithGeo();
    const userId = (await seedProfile(t, { lat: 44, lng: -72 })) as Id<'profiles'>;
    vi.stubEnv('ORS_API_KEY', 'test-key');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 503 })),
    );

    await t.action(internal.isochrones.recompute, { userId });

    const p = await t.run((ctx) => ctx.db.get(userId));
    expect(p?.cachedIsochrones).toBeUndefined(); // no polygons
    expect(p?.outerRadiusMeters).toBeGreaterThan(100_000); // but the outer radius still lands
    // A request that failed was still asked: it counts against the day.
    expect(await orsMeter(t)).toMatchObject([{ calls: 1 }]);
  });

  test('skips the ORS call entirely when ORS_API_KEY is unset', async () => {
    const t = convexTestWithGeo();
    const userId = (await seedProfile(t, { lat: 44, lng: -72 })) as Id<'profiles'>;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await t.action(internal.isochrones.recompute, { userId });

    expect(fetchMock).not.toHaveBeenCalled();
    const p = await t.run((ctx) => ctx.db.get(userId));
    expect(p?.outerRadiusMeters).toBeGreaterThan(100_000);
    // No request sent, none metered.
    expect(await orsMeter(t)).toEqual([]);
  });

  test('clears the cached bands when no home is set', async () => {
    const t = convexTestWithGeo();
    const userId = (await seedProfile(t)) as Id<'profiles'>;
    // Pre-seed some stale cache to prove it gets cleared.
    await t.run((ctx) =>
      ctx.db.patch(userId, { outerRadiusMeters: 999, cachedIsochrones: { band30: square(1) } }),
    );

    await t.action(internal.isochrones.recompute, { userId });

    const p = await t.run((ctx) => ctx.db.get(userId));
    expect(p?.cachedIsochrones).toBeUndefined();
    expect(p?.outerRadiusMeters).toBeUndefined();
  });
});

describe('a recompute that fails (D514)', () => {
  test('is asked of the host HeiGIT moved to', async () => {
    const t = convexTestWithGeo();
    const fetchMock = stubOrs();
    await recompute(t, await seedProfile(t, HOME));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.heigit.org/openrouteservice/v2/isochrones/driving-car');
    expect(init.headers).toMatchObject({ Authorization: 'test-key' });
    expect(JSON.parse(String(init.body))).toEqual({
      locations: [[HOME.lng, HOME.lat]],
      range: [1800, 3600],
      range_type: 'time',
    });
  });

  test('is recorded by class, tried twice more, then parked where Health counts it', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    stubOrs(410);
    const before = Date.now();
    await recompute(t, userId);
    const [first] = await failures(t);
    expect(first).toMatchObject({
      job: 'driveTimeZones',
      key: userId,
      attempts: 1,
      errorClass: 'Http410',
    });
    // Ids, times and a class: nothing of where they live.
    expect(Object.keys(first ?? {}).sort()).toEqual([
      '_creationTime',
      '_id',
      'attempts',
      'errorClass',
      'firstFailedAt',
      'job',
      'key',
      'lastFailedAt',
    ]);
    const [soon] = await waiting(t);
    expect((soon?.scheduledTime ?? 0) - before).toBeGreaterThanOrEqual(ISOCHRONES.retryWaitsMs[0]);
    expect(soon?.args[0]).toEqual({
      userId,
      retryOf: { id: first?._id, failedAt: first?.lastFailedAt },
    });

    const second = Date.now();
    await runWaiting(t);
    expect((await failures(t))[0]).toMatchObject({ _id: first?._id, attempts: 2 });
    expect(((await waiting(t))[0]?.scheduledTime ?? 0) - second).toBeGreaterThanOrEqual(
      ISOCHRONES.retryWaitsMs[1],
    );
    expect(await t.run((ctx) => failingWorkOf(ctx, 'driveTimeZones'))).toMatchObject({
      failing: 1,
      parked: 0,
    });

    await runWaiting(t);
    expect((await failures(t))[0]).toMatchObject({ attempts: 3, parkedAt: expect.any(Number) });
    expect(await waiting(t)).toEqual([]);
    expect(await t.run((ctx) => failingWorkOf(ctx, 'driveTimeZones'))).toMatchObject({
      failing: 0,
      parked: 1,
    });
  });

  test('a retry that gets through clears the record', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    stubOrs(503);
    await recompute(t, userId);
    stubOrs();
    await runWaiting(t);
    expect(await failures(t)).toEqual([]);
    expect(await waiting(t)).toEqual([]);
    expect((await profileOf(t, userId))?.cachedIsochrones?.band60).toEqual(square(1));
  });

  test.each([
    ['a spent quota', () => stubOrs(403), 'Http403'],
    [
      'one polygon',
      () => stubOrs(200, { features: orsResponse().features.slice(0, 1) }),
      'BandsMissing',
    ],
    ['no key', () => undefined, 'NoKey'],
    [
      'a dropped connection',
      () => {
        stubOrs();
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
      },
      'Unreachable',
    ],
    [
      'an answer that isn’t one',
      () => {
        stubOrs();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>')));
      },
      'SyntaxError',
    ],
    [
      'no answer in time',
      () => {
        stubOrs();
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('late', 'TimeoutError')));
      },
      'TimedOut',
    ],
  ])('%s is a failure, by its class', async (_name, stub, errorClass) => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    stub();
    await recompute(t, userId);
    expect(await failures(t)).toMatchObject([{ errorClass }]);
    // The origin and the 90 band's radius are stored, so Settings reads "couldn't", not "not yet".
    expect(await profileOf(t, userId)).toMatchObject({ cachedIsochronesOrigin: HOME });
    expect((await profileOf(t, userId))?.outerRadiusMeters).toBeGreaterThan(100_000);
  });

  test('the polygon that did come is kept', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    stubOrs(200, { features: orsResponse().features.slice(1) });
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await recompute(t, userId);
    expect((await profileOf(t, userId))?.cachedIsochrones).toEqual({ band60: square(1) });
    // The drawer sends an admin to the logs for this class: they say which one, and no place.
    expect(warned.mock.calls).toEqual([
      ['ORS isochrone answer without a usable band30: BandsMissing'],
    ]);
  });

  /** A road-shaped outline: `n` points in and out around a circle, closed. */
  const jagged = (n: number, radius: number): Polygon => {
    const ring = Array.from({ length: n - 1 }, (_, i) => {
      const angle = (i / (n - 1)) * 2 * Math.PI;
      const r = radius + (i % 2) * 0.0002;
      return [r * Math.cos(angle), r * Math.sin(angle)];
    });
    return { type: 'Polygon', coordinates: [[...ring, ring[0] as number[]]] };
  };
  const bands = (band30: Polygon, band60: Polygon) => ({
    features: [
      { properties: { value: 1800 }, geometry: band30 },
      { properties: { value: 3600 }, geometry: band60 },
    ],
  });

  test('an outline with more points than Convex holds is simplified to fit, and the other left alone', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    // What production's first one had.
    stubOrs(200, bands(square(0.5), jagged(8_207, 1)));
    await recompute(t, userId);
    expect(await failures(t)).toEqual([]);
    const profile = await profileOf(t, userId);
    expect(driveTimeZones(profile as Doc<'profiles'>, Date.now())).toBe('ready');
    expect(profile?.cachedIsochrones?.band30).toEqual(square(0.5));
    const band60 = profile?.cachedIsochrones?.band60 as Polygon | undefined;
    const ring = band60?.coordinates[0] ?? [];
    expect(ring.length).toBeLessThanOrEqual(8_192);
    expect(ring.length).toBeGreaterThan(100);
    // Still the same place: every kept point is one of the outline's own.
    for (const [x = 0, y = 0] of ring) expect(Math.hypot(x, y)).toBeCloseTo(1, 3);
  });

  test('an outline that fits is stored as it came', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    const full = jagged(8_192, 1);
    stubOrs(200, bands(square(0.5), full));
    await recompute(t, userId);
    expect((await profileOf(t, userId))?.cachedIsochrones?.band60).toEqual(full);
  });

  test('one no simplifying can fit is a failure that says so, and the other band is kept', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    const holes: Polygon = {
      type: 'Polygon',
      coordinates: Array.from({ length: 8_193 }, () => square(1).coordinates[0] as number[][]),
    };
    stubOrs(200, bands(square(0.5), holes));
    await recompute(t, userId);
    expect(await failures(t)).toMatchObject([
      { key: userId, attempts: 1, errorClass: 'ArrayTooLong' },
    ]);
    expect((await profileOf(t, userId))?.cachedIsochrones).toEqual({ band30: square(0.5) });
  });

  test('keeps the zones already drawn from the same place', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    stubOrs();
    await recompute(t, userId);
    stubOrs(503);
    await recompute(t, userId);
    expect(await profileOf(t, userId)).toMatchObject({
      cachedIsochrones: { band30: square(0.5), band60: square(1) },
      cachedIsochronesOrigin: HOME,
    });
    expect(await failures(t)).toHaveLength(1);
  });

  test('never keeps zones for a place since left, stamped or from before the stamp', async () => {
    for (const stamp of [{ cachedIsochronesOrigin: HOME }, {}]) {
      const t = convexTestWithGeo();
      const userId = await seedProfile(t, HOME, {
        cachedIsochrones: { band30: square(0.5), band60: square(1) },
        outerRadiusMeters: 9,
        ...stamp,
      });
      stubOrs(503);
      await t
        .withIdentity({ subject: 'clerk_a' })
        .mutation(api.profiles.setHome, { homeCoord: AWAY });
      // From the change on, the old polygons say whose they are, before any answer.
      expect(await profileOf(t, userId)).toMatchObject({ cachedIsochronesOrigin: HOME });
      await runWaiting(t);
      const p = await profileOf(t, userId);
      expect(p?.cachedIsochrones).toBeUndefined();
      expect(p?.cachedIsochronesOrigin).toEqual(AWAY);
    }
  });

  test('saving the same home again leaves unstamped zones its own', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME, {
      cachedIsochrones: { band30: square(0.5), band60: square(1) },
    });
    stubOrs(503);
    await t
      .withIdentity({ subject: 'clerk_a' })
      .mutation(api.profiles.setHome, { homeCoord: HOME });
    await runWaiting(t);
    expect((await profileOf(t, userId))?.cachedIsochrones?.band30).toEqual(square(0.5));
  });

  test('a new home counts from one again, and the old home’s retry finds nothing to do', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    stubOrs(503);
    await recompute(t, userId);
    await runWaiting(t);
    const [old] = await failures(t);
    expect(old?.attempts).toBe(2);
    await t.run((ctx) => ctx.db.patch(userId, { homeCoord: AWAY }));
    await recompute(t, userId);
    expect(await failures(t)).toMatchObject([{ attempts: 1 }]);
    const asked = stubOrs();
    await t.action(internal.isochrones.recompute, {
      userId,
      retryOf: { id: old?._id as Id<'jobFailures'>, failedAt: old?.lastFailedAt ?? 0 },
    });
    expect(asked).not.toHaveBeenCalled();
    // One already past that check when the record went: its failure is dropped as well.
    expect(
      await t.mutation(internal.isochrones.storeBands, {
        userId,
        origin: AWAY,
        computedAt: Date.now(),
        failure: 'Http503',
        retryOf: old?._id,
      }),
    ).toBe('moved');
    expect(await failures(t)).toMatchObject([{ attempts: 1 }]);
  });

  test('a retry with the home gone, or the person, clears the record', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    stubOrs(503);
    await recompute(t, userId);
    await t.run((ctx) => ctx.db.patch(userId, { homeCoord: undefined }));
    await runWaiting(t);
    expect(await failures(t)).toEqual([]);

    const gone = await seedProfile(t, HOME);
    await recompute(t, gone);
    await t.run((ctx) => ctx.db.delete(gone));
    await runWaiting(t);
    expect(await failures(t)).toEqual([]);
  });

  test('a retry the day has no room for asks nothing, and leaves the record as it was', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    stubOrs(503);
    await recompute(t, userId);
    const before = await failures(t);
    await spend(t, ORS_PROVIDER, RETRY_LINE);
    const asked = stubOrs();
    await runWaiting(t);
    expect(asked).not.toHaveBeenCalled();
    // Not a try: no count, and its place in the daily retry's queue is kept.
    expect(await failures(t)).toEqual(before);
    expect(await waiting(t)).toEqual([]);
    expect(await orsMeter(t)).toMatchObject([{ calls: RETRY_LINE }]);
  });

  test('a person’s change has what the retries leave, and past that waits its turn on record', async () => {
    const t = convexTestWithGeo();
    const asked = stubOrs();
    await spend(t, ORS_PROVIDER, RETRY_LINE);
    await recompute(t, await seedProfile(t, HOME));
    expect(asked).toHaveBeenCalledTimes(1);
    await spend(t, ORS_PROVIDER, ISOCHRONES.perDay - ISOCHRONES.keptForDailyRetry);
    const late = await seedProfile(t, HOME);
    await recompute(t, late);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(await failures(t)).toMatchObject([{ key: late, attempts: 1, errorClass: 'DayLine' }]);
    expect(await waiting(t)).toEqual([]);
    // The 90 minute reach needs no one.
    expect((await profileOf(t, late))?.outerRadiusMeters).toBeGreaterThan(100_000);
  });

  test('the service’s own refusal holds every retry for a while, and not a person', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2027, 0, 1, 12));
    const t = convexTestWithGeo();
    const first = await seedProfile(t, HOME);
    const second = await seedProfile(t, HOME);
    stubOrs(503);
    await recompute(t, first);
    const asked = stubOrs(403);
    await recompute(t, second);
    expect(asked).toHaveBeenCalledTimes(1);
    await runWaiting(t);
    expect(asked).toHaveBeenCalledTimes(1);
    expect((await failures(t)).map((r) => r.errorClass)).toEqual(['Http503', 'Http403']);
    await recompute(t, second);
    expect(asked).toHaveBeenCalledTimes(2);
    // Its day turns over when it does: asked again once the hold is over.
    await spend(t, ISOCHRONE_METERS.refused, 2, Date.now() - ISOCHRONES.refusedForMs);
    const [row] = await failures(t);
    await t.action(internal.isochrones.recompute, {
      userId: first,
      retryOf: { id: row?._id as Id<'jobFailures'>, failedAt: row?.lastFailedAt ?? 0 },
    });
    expect(asked).toHaveBeenCalledTimes(3);
  });

  test('the hold outlasts our midnight, though the day’s count starts again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2027, 0, 1, 23, 50));
    const t = convexTestWithGeo();
    stubOrs(503);
    await recompute(t, await seedProfile(t, HOME));
    vi.setSystemTime(Date.UTC(2027, 0, 1, 23, 55));
    const asked = stubOrs(403);
    await recompute(t, await seedProfile(t, HOME));
    await spend(t, ORS_PROVIDER, ISOCHRONES.perDay);
    const [job] = await waiting(t);
    const retry = () => t.action(internal.isochrones.recompute, job?.args[0] as never);
    vi.setSystemTime(Date.UTC(2027, 0, 2, 0, 5));
    await retry();
    expect(asked).toHaveBeenCalledTimes(1);
    // Over the hold: yesterday's full day is no part of today's.
    vi.setSystemTime(Date.UTC(2027, 0, 2, 2, 56));
    await retry();
    expect(asked).toHaveBeenCalledTimes(2);
  });

  test('the hold is as long at any time of day, and always ends', async () => {
    const midnight = Date.UTC(2027, 0, 2);
    for (const refusedAt of [-ISOCHRONES.refusedForMs, -1, 0, 1, 12 * 3_600_000]) {
      const t = convexTestWithGeo();
      // An older refusal says nothing of the newer one's hold.
      await spend(t, ISOCHRONE_METERS.refused, 1, midnight - 3 * 86_400_000);
      await spend(t, ISOCHRONE_METERS.refused, 1, midnight + refusedAt);
      const heldAfter = (ms: number) =>
        t.run(async (ctx) => (await isochronesSpent(ctx, midnight + refusedAt + ms)).refused);
      expect(await heldAfter(0)).toBe(true);
      expect(await heldAfter(ISOCHRONES.refusedForMs - 1)).toBe(true);
      expect(await heldAfter(ISOCHRONES.refusedForMs)).toBe(false);
      expect(await heldAfter(30 * 86_400_000)).toBe(false);
    }
  });

  test('one failure is never asked for twice, however many retries name it', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    const asked = stubOrs(503);
    await recompute(t, userId);
    const [job] = await waiting(t);
    aMinuteLater();
    await runWaiting(t);
    await t.action(internal.isochrones.recompute, job?.args[0] as never);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  test('a new home ends the old one’s record and retries at once', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    const asked = stubOrs(503);
    await recompute(t, userId);
    const [old] = await waiting(t);
    await t
      .withIdentity({ subject: 'clerk_a' })
      .mutation(api.profiles.setHome, { homeCoord: AWAY });
    expect(await failures(t)).toEqual([]);
    await t.action(internal.isochrones.recompute, old?.args[0] as never);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  test('a request whose answer never came goes to the back, not off the queue', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    stubOrs(503);
    await recompute(t, userId);
    const [row] = await failures(t);
    const retryOf = { id: row?._id as Id<'jobFailures'>, failedAt: row?.lastFailedAt ?? 0 };
    const begin = { userId, asker: 'retry' as const, send: true, retryOf };
    expect(await t.mutation(internal.isochrones.beginRecompute, begin)).toEqual({
      stands: true,
      origin: HOME,
      refusal: null,
    });
    const [after] = await failures(t);
    expect(after?.lastFailedAt).toBeGreaterThan(retryOf.failedAt);
    expect(after?.attempts).toBe(1);
    expect((await t.mutation(internal.isochrones.beginRecompute, begin)).stands).toBe(false);
  });

  test('a recompute that never finished is found, and one that did is left alone', async () => {
    const t = convexTestWithGeo();
    const since = Date.now();
    const check = (userId: Id<'profiles'>) =>
      t.mutation(internal.isochrones.checkZones, { userId, since });
    const lost = await seedProfile(t);
    await t
      .withIdentity({ subject: 'clerk_a' })
      .mutation(api.profiles.setHome, { homeCoord: HOME });
    const due = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(due.filter((r) => r.name.includes('checkZones'))).toMatchObject([
      { args: [{ userId: lost }] },
    ]);
    for (const job of await waiting(t)) await t.run((ctx) => ctx.scheduler.cancel(job._id));
    await check(lost);
    expect(await failures(t)).toMatchObject([{ key: lost, attempts: 1, errorClass: 'Lost' }]);
    // An old place's failure, from before the change, is no sign of this one's.
    await t.run(async (ctx) => {
      const row = await ctx.db.query('jobFailures').first();
      if (row) await ctx.db.patch(row._id, { errorClass: 'Http410', lastFailedAt: since - 1 });
    });
    for (const job of await waiting(t)) await t.run((ctx) => ctx.scheduler.cancel(job._id));
    await check(lost);
    expect(await failures(t)).toMatchObject([{ key: lost, attempts: 1, errorClass: 'Lost' }]);
    // On record since: not counted twice.
    await check(lost);
    expect(await failures(t)).toMatchObject([{ attempts: 1 }]);
    stubOrs();
    await runWaiting(t);
    await check(lost);
    expect(await failures(t)).toEqual([]);
    await t.run((ctx) => ctx.db.delete(lost));
    await check(lost);
    expect(await failures(t)).toEqual([]);
  });

  test('a lost recompute from the same home is found too, though its zones read as missing', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    stubOrs(503);
    await recompute(t, userId);
    const since = Date.now();
    await t
      .withIdentity({ subject: 'clerk_a' })
      .mutation(api.profiles.setHome, { homeCoord: HOME });
    expect(await failures(t)).toEqual([]);
    await t.mutation(internal.isochrones.checkZones, { userId, since });
    expect(await failures(t)).toMatchObject([{ errorClass: 'Lost' }]);
    for (const job of await waiting(t)) await t.run((ctx) => ctx.scheduler.cancel(job._id));
  });

  test('zones that failed before the stamp read as not yet once the home moves', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME, { outerRadiusMeters: 9 });
    await t
      .withIdentity({ subject: 'clerk_a' })
      .mutation(api.profiles.setHome, { homeCoord: AWAY });
    const p = (await profileOf(t, userId)) as Doc<'profiles'>;
    expect(driveTimeZones(p, Date.now())).toBe('working');
    for (const job of await waiting(t)) await t.run((ctx) => ctx.scheduler.cancel(job._id));
  });

  test('asking to be deleted takes the record with the home', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    stubOrs(503);
    await recompute(t, userId);
    await t.withIdentity({ subject: 'clerk_a' }).mutation(api.accountDeletion.requestDeletion, {});
    expect(await failures(t)).toEqual([]);
  });
});

describe('the daily retry of drive-time zones', () => {
  const daily = (t: T) => t.mutation(internal.recurringJobs.retryParkedDaily, {});
  const park = (t: T, key: Id<'profiles'>, over: Partial<Doc<'jobFailures'>> = {}) =>
    t.run((ctx) =>
      ctx.db.insert('jobFailures', {
        job: 'driveTimeZones',
        key,
        attempts: 3,
        errorClass: 'Http410',
        firstFailedAt: Date.now() - 1_000,
        lastFailedAt: Date.now() - 1_000,
        parkedAt: Date.now() - 1_000,
        ...over,
      }),
    );

  test('asks again for a parked one: through, it is cleared', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    await park(t, userId);
    stubOrs();
    expect(await daily(t)).toEqual({
      freed: 0,
      failed: 0,
      more: false,
      // Its run says it asked, so it never reads as a check that found nothing.
      cronReport: { worked: true, counts: { tried: 0, freed: 0, failed: 0, askedAgain: 1 } },
    });
    await runWaiting(t);
    expect(await failures(t)).toEqual([]);
    expect((await profileOf(t, userId))?.cachedIsochrones?.band30).toEqual(square(0.5));
  });

  test('failing again, it stays parked for tomorrow, with no try of its own', async () => {
    const t = convexTestWithGeo();
    await park(t, await seedProfile(t, HOME));
    stubOrs(410);
    await daily(t);
    await runWaiting(t);
    expect(await failures(t)).toMatchObject([
      { attempts: 4, parkedAt: expect.any(Number), retriedAt: expect.any(Number) },
    ]);
    expect(await waiting(t)).toEqual([]);
  });

  test('takes one a spent quota stopped, which no try of its own follows', async () => {
    const t = convexTestWithGeo();
    const userId = await seedProfile(t, HOME);
    stubOrs(403);
    await recompute(t, userId);
    expect(await waiting(t)).toEqual([]);
    await t.run(async (ctx) => {
      const row = await ctx.db.query('jobFailures').first();
      if (row)
        await ctx.db.patch(row._id, { lastFailedAt: Date.now() - ISOCHRONES.lostAfterMs - 1_000 });
      // As by the next day: the hold is over.
      for (const r of await ctx.db.query('externalApiCalls').collect()) await ctx.db.delete(r._id);
    });
    stubOrs();
    await daily(t);
    await runWaiting(t);
    expect(await failures(t)).toEqual([]);
  });

  const dailyKeys = async (t: T) =>
    (await waiting(t)).map((r) => (r.args[0] as { userId: string }).userId);

  test('takes the longest waiting first, parked or not, at its own pace, up to its cap', async () => {
    const t = convexTestWithGeo();
    const order: string[] = [];
    const base = Date.now() - 10 * 86_400_000;
    for (let i = 0; i < ISOCHRONES.dailyRetries + 5; i++) {
      const key = await seedProfile(t, HOME);
      order.push(key);
      await park(t, key, {
        lastFailedAt: base + i,
        ...(i % 3 === 0 ? { parkedAt: undefined, attempts: 1, errorClass: 'Http403' } : {}),
      });
    }
    await daily(t);
    expect(await dailyKeys(t)).toEqual(order.slice(0, ISOCHRONES.dailyRetries));
    const [a, b] = await waiting(t);
    expect((b?.scheduledTime ?? 0) - (a?.scheduledTime ?? 0)).toBeGreaterThanOrEqual(
      ISOCHRONES.dailyRetryGapMs - 1_000,
    );
    for (const job of await waiting(t)) await t.run((ctx) => ctx.scheduler.cancel(job._id));
  });

  test('run twice, it asks once', async () => {
    const t = convexTestWithGeo();
    await park(t, await seedProfile(t, HOME));
    const asked = stubOrs(410);
    await daily(t);
    await daily(t);
    const jobs = await waiting(t);
    expect(jobs).toHaveLength(2);
    for (const job of jobs) {
      await t.run((ctx) => ctx.scheduler.cancel(job._id));
      await t.action(internal.isochrones.recompute, job.args[0]);
    }
    expect(asked).toHaveBeenCalledTimes(1);
  });

  test('everyone still failing is asked for again within a bounded number of days (property)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const kept = ISOCHRONES.keptForDailyRetry;
    await fc.assert(
      fc.asyncProperty(
        // How many past one day's kept share, which of them a road reaches, and which are parked.
        fc.integer({ min: 1, max: 2 * kept }),
        fc.integer({ min: 2, max: 5 }),
        fc.integer({ min: 1, max: 4 }),
        async (extra, healthyEvery, parkedEvery) => {
          vi.useFakeTimers({ toFake: ['Date'] });
          let now = Date.UTC(2027, 0, 1, 9, 50);
          vi.setSystemTime(now);
          const t = convexTestWithGeo();
          const lng = new Map<number, string>();
          const n = kept + extra;
          for (let i = 0; i < n; i++) {
            const home = { lat: 44, lng: -72 - i / 1_000 };
            const id = await seedProfile(t, home);
            lng.set(home.lng, id);
            await park(t, id, {
              lastFailedAt: now - 86_400_000 + i,
              ...(i % parkedEvery === 0 ? {} : { parkedAt: undefined, attempts: 1 }),
            });
          }
          const tried = new Set<string>();
          vi.stubEnv('ORS_API_KEY', 'test-key');
          vi.stubGlobal(
            'fetch',
            vi.fn(async (_url: string, init: RequestInit) => {
              const [[x]] = JSON.parse(String(init.body)).locations as [[number, number]];
              const id = lng.get(x) as string;
              tried.add(id);
              const healthy = [...lng.values()].indexOf(id) % healthyEvery === 0;
              return new Response(JSON.stringify(orsResponse()), { status: healthy ? 200 : 404 });
            }),
          );
          // Everyone else has the day down to what is kept, every day, before the retry runs.
          const days = Math.ceil(n / kept);
          for (let d = 0; d < days; d++, now += 86_400_000) {
            vi.setSystemTime(now);
            await spend(t, ORS_PROVIDER, ISOCHRONES.perDay - kept, now);
            await daily(t);
            for (const job of await waiting(t)) {
              await t.run((ctx) => ctx.scheduler.cancel(job._id));
              if (!(job.args[0] as { byDailyRetry?: boolean }).byDailyRetry) continue;
              vi.setSystemTime(Math.max(Date.now(), job.scheduledTime));
              await t.action(internal.isochrones.recompute, job.args[0]);
            }
            const [meter] = (await orsMeter(t)).filter((r) => r.dayMs === apiCallDayMs(now));
            expect(meter?.calls).toBeLessThanOrEqual(ISOCHRONES.perDay);
          }
          expect(tried.size).toBe(n);
        },
      ),
      { numRuns: 6 },
    );
  }, 60_000);

  test('takes over one whose own next try was lost, and leaves one still waiting', async () => {
    const t = convexTestWithGeo();
    const lost = await seedProfile(t, HOME);
    const fresh = await seedProfile(t, HOME);
    await park(t, lost, {
      attempts: 1,
      parkedAt: undefined,
      lastFailedAt: Date.now() - ISOCHRONES.lostAfterMs - 1_000,
    });
    await park(t, fresh, { attempts: 1, parkedAt: undefined });
    await daily(t);
    expect((await waiting(t)).map((r) => (r.args[0] as { userId: string }).userId)).toEqual([lost]);
  });
});

describe('isochrones.recomputeMissing', () => {
  const READY = {
    cachedIsochrones: { band30: square(0.5), band60: square(1) },
    cachedIsochronesOrigin: HOME,
    outerRadiusMeters: 9,
  };
  /** As the failures from before they were recorded left a profile. */
  const SILENT = { cachedIsochronesOrigin: HOME, outerRadiusMeters: 9, cachedIsochronesAt: 1 };

  /** Drive the by-hand run and the pages it schedules, past its pauses, short of any retry. */
  async function runAll(t: T, args: { pageSize?: number } = {}) {
    // From the held clock on, not the real one: what the test seeded is dated by it.
    vi.useFakeTimers({ now: Date.now() });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    let first: unknown;
    const started = t.action(internal.isochrones.recomputeMissing, args).then((r) => {
      first = r;
    });
    const last = () => log.mock.calls.at(-1)?.[0] as string | undefined;
    // Not `finishInProgressScheduledFunctions` until it's over: a page's own pause is one of these timers.
    for (let i = 0; i < 100 && last() === undefined; i++) {
      await vi.advanceTimersByTimeAsync(ISOCHRONES.recoveryGapMs / 4);
    }
    await started;
    await t.finishInProgressScheduledFunctions();
    const line = last();
    log.mockRestore();
    return { first, line };
  }

  test('asks for everyone with an origin and no zones, page by page, and no one else', async () => {
    const t = convexTestWithGeo();
    const silent = await seedProfile(t, HOME, SILENT);
    const ready = await seedProfile(t, HOME, READY);
    const homeless = await seedProfile(t);
    // A travel base in force, its zones still home's.
    const away = await seedProfile(t, HOME, {
      ...READY,
      travelBase: { coord: AWAY, until: Date.now() + 86_400_000 },
    });
    const never = await seedProfile(t, HOME);
    const asked = stubOrs();
    expect(await t.action(internal.isochrones.countMissing, { pageSize: 2 })).toEqual({
      scanned: 5,
      missing: 3,
    });
    expect(asked).not.toHaveBeenCalled();

    const { first, line } = await runAll(t, { pageSize: 2 });
    expect(first).toMatchObject({ scanned: 2, asked: 1, isDone: false });
    expect(line).toContain('done — 5 profiles read, 3 asked for, 3 worked out, 0 failed');
    expect(asked).toHaveBeenCalledTimes(3);
    for (const id of [silent, away, never]) {
      expect((await profileOf(t, id))?.cachedIsochrones?.band60).toEqual(square(1));
    }
    expect((await profileOf(t, away))?.cachedIsochronesOrigin).toEqual(AWAY);
    expect((await profileOf(t, ready))?.cachedIsochronesAt).toBeUndefined();
    expect((await profileOf(t, homeless))?.cachedIsochronesAt).toBeUndefined();
    inMidwinter();
    // Again, it has no one to ask for.
    expect(await t.action(internal.isochrones.countMissing, {})).toEqual({
      scanned: 5,
      missing: 0,
    });
    await t.action(internal.isochrones.recomputeMissing, {});
    expect(asked).toHaveBeenCalledTimes(3);
  });

  test('waits between one person and the next', async () => {
    const t = convexTestWithGeo();
    for (let i = 0; i < 2; i++) await seedProfile(t, HOME, SILENT);
    const at: number[] = [];
    stubOrs();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        at.push(Date.now());
        return new Response(JSON.stringify(orsResponse()), { status: 200 });
      }),
    );
    await runAll(t);
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBeGreaterThanOrEqual(ISOCHRONES.recoveryGapMs);
  });

  test('stops at a spent quota, and after too many failures in a row, saying which', async () => {
    for (const [status, stopped, asks] of [
      [403, 'quotaSpent', 1],
      [410, 'failing', ISOCHRONES.recoveryStopsAfter],
    ] as const) {
      const t = convexTestWithGeo();
      for (let i = 0; i < ISOCHRONES.recoveryStopsAfter + 1; i++)
        await seedProfile(t, HOME, SILENT);
      const asked = stubOrs(status);
      const { first, line } = await runAll(t);
      expect(first).toMatchObject({ stopped, asked: asks, failed: asks, isDone: true });
      expect(line).toContain(`stopped (${stopped})`);
      expect(asked).toHaveBeenCalledTimes(asks);
      // Everyone is on record, those it didn't get to as well, so the daily retry comes to them.
      const people = ISOCHRONES.recoveryStopsAfter + 1;
      expect(line).toContain(`${people - asks} left to the daily retry`);
      const rows = await failures(t);
      expect(rows).toHaveLength(people);
      expect(rows.filter((r) => r.errorClass === 'DayLine')).toHaveLength(people - asks);
      vi.useRealTimers();
    }
  });

  test('once stopped, it reads the pages left without asking, and moves no one already waiting', async () => {
    const t = convexTestWithGeo();
    for (let i = 0; i < 5; i++) await seedProfile(t, HOME, SILENT);
    const waitingAlready = await seedProfile(t, HOME, SILENT);
    await t.run((ctx) =>
      ctx.db.insert('jobFailures', {
        job: 'driveTimeZones',
        key: waitingAlready,
        attempts: 3,
        errorClass: 'Http404',
        firstFailedAt: 1,
        lastFailedAt: 2,
        parkedAt: 2,
      }),
    );
    const asked = stubOrs(403);
    const { first, line } = await runAll(t, { pageSize: 2 });
    expect(first).toMatchObject({ stopped: 'quotaSpent', asked: 1, left: 1, isDone: false });
    expect(line).toContain('stopped (quotaSpent) — 6 profiles read, 1 asked for');
    expect(line).toContain('5 left to the daily retry');
    expect(asked).toHaveBeenCalledTimes(1);
    const rows = await failures(t);
    expect(rows).toHaveLength(6);
    expect(rows.find((r) => r.key === waitingAlready)).toMatchObject({
      attempts: 3,
      errorClass: 'Http404',
      lastFailedAt: 2,
    });
  });

  test('someone whose zones came while it ran isn’t put on record as failed', async () => {
    const t = convexTestWithGeo();
    const first = await seedProfile(t, HOME, SILENT);
    const meanwhile = await seedProfile(t, HOME, SILENT);
    const still = await seedProfile(t, HOME, SILENT);
    stubOrs();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await t.run((ctx) => ctx.db.patch(meanwhile, READY));
        return new Response('no', { status: 403 });
      }),
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await t.action(internal.isochrones.recomputeMissing, {})).toMatchObject({
      stopped: 'quotaSpent',
      left: 1,
    });
    log.mockRestore();
    expect((await failures(t)).map((r) => r.key)).toEqual([first, still]);
  });

  test('someone whose zones came while it ran isn’t asked for, nor failed over it', async () => {
    const t = convexTestWithGeo();
    const first = await seedProfile(t, HOME, SILENT);
    const meanwhile = await seedProfile(t, HOME, SILENT);
    const asked = vi.fn(async () => {
      await t.run((ctx) => ctx.db.patch(meanwhile, READY));
      return new Response('no', { status: 503 });
    });
    stubOrs();
    vi.stubGlobal('fetch', asked);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await t.action(internal.isochrones.recomputeMissing, {})).toMatchObject({
      asked: 1,
      failed: 1,
      failedInARow: 1,
      left: 0,
    });
    log.mockRestore();
    expect(asked).toHaveBeenCalledTimes(1);
    expect((await failures(t)).map((r) => r.key)).toEqual([first]);
  });

  test('a success between failures starts that count again', async () => {
    const t = convexTestWithGeo();
    for (let i = 0; i < 5; i++) await seedProfile(t, HOME, SILENT);
    stubOrs();
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        ++n === 3
          ? new Response(JSON.stringify(orsResponse()), { status: 200 })
          : new Response('no', { status: 503 }),
      ),
    );
    const { first } = await runAll(t);
    expect(first).toMatchObject({ asked: 5, ready: 1, failed: 4, failedInARow: 2, isDone: true });
  });

  test('stops at its line for the day, whoever did the asking', async () => {
    const t = convexTestWithGeo();
    await seedProfile(t, HOME, SILENT);
    await spend(t, ORS_PROVIDER, RETRY_LINE);
    const asked = stubOrs();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await t.action(internal.isochrones.recomputeMissing, {})).toMatchObject({
      stopped: 'dayLine',
      asked: 0,
    });
    expect(asked).not.toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('isochrones.beginRecompute', () => {
  test('gives the home, or null when unset, and counts nothing it isn’t to send', async () => {
    const t = convexTestWithGeo();
    const withHome = await seedProfile(t, HOME);
    const withoutHome = await seedProfile(t);
    const begin = (userId: Id<'profiles'>, send: boolean) =>
      t.mutation(internal.isochrones.beginRecompute, { userId, asker: 'person', send });
    const stands = { stands: true, refusal: null };
    expect(await begin(withHome, false)).toEqual({ ...stands, origin: HOME });
    expect(await begin(withoutHome, true)).toEqual({ ...stands, origin: null });
    expect(await orsMeter(t)).toEqual([]);
  });

  test('never lets the day past its ceiling, and tells staff once (property)', async () => {
    const asker = fc.constantFrom<IsochroneAsker>('person', 'retry', 'dailyRetry');
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: ISOCHRONES.keptForDailyRetry }),
        fc.integer({ min: 0, max: 20 }),
        fc.array(asker, { minLength: 30, maxLength: 80 }),
        async (byDaily, short, askers) => {
          const t = convexTestWithGeo();
          const userId = await seedProfile(t, HOME);
          const kept = ISOCHRONES.keptForDailyRetry - byDaily;
          const start = ISOCHRONES.perDay - kept - 1 - short;
          await spend(t, ORS_PROVIDER, start);
          if (byDaily > 0) await spend(t, ISOCHRONE_METERS.byDailyRetry, byDaily);
          let sent = 0;
          for (const who of askers) {
            const { refusal } = await t.mutation(internal.isochrones.beginRecompute, {
              userId,
              asker: who,
              send: true,
            });
            if (refusal === null) sent++;
          }
          const [meter] = await orsMeter(t);
          expect(meter?.calls).toBe(start + sent);
          expect(start + sent).toBeLessThanOrEqual(ISOCHRONES.perDay);
          const alerts = await t.run(async (ctx) =>
            (await ctx.db.system.query('_scheduled_functions').collect()).filter((r) =>
              r.name.includes('broadcastToStaff'),
            ),
          );
          // Told exactly when a person's change would be refused.
          const { refusal } = await t.mutation(internal.isochrones.beginRecompute, {
            userId,
            asker: 'person',
            send: true,
          });
          expect(alerts).toHaveLength(refusal === null ? 0 : 1);
        },
      ),
      { numRuns: 25 },
    );
  });
});
