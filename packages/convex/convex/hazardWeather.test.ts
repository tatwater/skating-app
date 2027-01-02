import { cronLiveness, cronOpenRunAt, HAZARD_WEATHER_JOB, healthState } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { inMidwinter } from './clock.testing';
import {
  dueForWeatherRefresh,
  WEATHER_REFRESH_MIN_INTERVAL_HOURS,
  WEATHER_REFRESH_TOLERANCE_MS,
} from './hazardWeather';
import * as recurringWork from './lib/recurringWork';
import { nearestSamplePoint } from './lib/sampling';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

// Seeded from the clock, then counted by the day and the hour.
beforeEach(inMidwinter);

const HOUR_MS = 3_600_000;

function convexTestWithGeo() {
  const t = convexTest(schema, modules);
  return t;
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

async function seedBody(
  t: ReturnType<typeof convexTest>,
  extra: Record<string, unknown> = {},
  centroid = { lat: 44.0, lng: -72.0 },
) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Test Lake',
      searchText: 'Test Lake',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: square(0.05),
      bbox: { minLat: 43.95, minLng: -72.05, maxLat: 44.05, maxLng: -71.95 },
      centroid,
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
      ...extra,
    }),
  ) as Promise<Id<'waterBodies'>>;
}

async function seedProfile(t: ReturnType<typeof convexTest>) {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'c',
      displayName: 'a',
      username: 'a',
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
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  ) as Promise<Id<'profiles'>>;
}

async function seedHazard(
  t: ReturnType<typeof convexTest>,
  waterBodyId: Id<'waterBodies'>,
  authorId: Id<'profiles'>,
  extra: Record<string, unknown> = {},
) {
  const now = Date.now();
  return t.run((ctx) =>
    ctx.db.insert('hazards', {
      waterBodyId,
      type: 'open_water' as const,
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point', coordinates: [-72.0, 44.0] },
      radiusMeters: 30,
      bbox: { minLat: 43.999, minLng: -72.001, maxLat: 44.001, maxLng: -71.999 },
      createdByUserId: authorId,
      photoIds: [],
      status: 'active' as const,
      moderationStatus: 'visible' as const,
      firstReportedAt: now - 6 * HOUR_MS,
      lastConfirmedAt: now - 6 * HOUR_MS,
      confirmCount: 0,
      goneCount: 0,
      createdAt: now - 6 * HOUR_MS,
      ...extra,
    }),
  ) as Promise<Id<'hazards'>>;
}

/** Open-Meteo response: 6 recent hours of hard freeze with a little snow (cold ⇒ open_water fades faster). */
function coldSnowyResponse(nowMs: number) {
  const s = (hoursAgo: number) => Math.floor((nowMs - hoursAgo * HOUR_MS) / 1000);
  const n = 6;
  return {
    utc_offset_seconds: -18000,
    hourly: {
      time: Array.from({ length: n }, (_, i) => s(n - i)),
      temperature_2m: Array.from({ length: n }, () => -20),
      precipitation: Array.from({ length: n }, () => 0.5),
      rain: Array.from({ length: n }, () => 0),
      snowfall: Array.from({ length: n }, () => 0.5),
      snow_depth: Array.from({ length: n }, () => 0.2),
      wind_speed_10m: Array.from({ length: n }, () => 10),
      wind_gusts_10m: Array.from({ length: n }, () => 20),
      cloud_cover: Array.from({ length: n }, () => 80),
      sunshine_duration: Array.from({ length: n }, () => 0),
      shortwave_radiation: Array.from({ length: n }, () => 0),
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  // The console spies a test silences its warnings with never outlive it.
  vi.restoreAllMocks();
});

describe('nearestSamplePoint', () => {
  test('defaults to the centroid when no sample points are set', () => {
    const body = { centroid: { lat: 44, lng: -72 }, weatherSamplePoints: undefined } as never;
    expect(nearestSamplePoint(body, { lat: 10, lng: 10 })).toEqual({ lat: 44, lng: -72 });
  });

  test('picks the closest of several sample points to the target', () => {
    const body = {
      centroid: { lat: 44, lng: -72 },
      weatherSamplePoints: [
        { lat: 44.5, lng: -73 },
        { lat: 43.5, lng: -71 },
      ],
    } as never;
    expect(nearestSamplePoint(body, { lat: 43.6, lng: -71.1 })).toEqual({ lat: 43.5, lng: -71 });
  });
});

describe('hazardWeather.refreshHazardWeather', () => {
  /**
   * D258: a hazard whose refresh throws used to stay un-stamped at the front of the stalest-first
   * read, so a thousand of them froze every tick. Now it goes to the back with its last multiplier
   * kept, the failure is counted (never parked), the rest are refreshed, and a later success clears it.
   */
  test('a hazard whose refresh throws goes to the back, keeps what it had, and is counted; the rest refresh', async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    const bad = await seedHazard(t, waterBodyId, authorId, { decayMultiplier: 1.5 });
    const good = await seedHazard(t, waterBodyId, authorId);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify(coldSnowyResponse(Date.now())), { status: 200 }),
      ),
    );
    const real = recurringWork.asItem;
    const spy = vi.spyOn(recurringWork, 'asItem').mockImplementation(async (key, work) => {
      if (key === bad) throw new Error('poison');
      return real(key, work);
    });
    try {
      // Only the good one is stored; the one that threw is counted as failed, not refreshed.
      expect(await t.action(internal.hazardWeather.refreshHazardWeather, {})).toMatchObject({
        refreshed: 1,
        failed: 1,
      });
      const badRow = await t.run((ctx) => ctx.db.get(bad));
      expect(badRow?.decayMultiplier).toBe(1.5); // what it had, unchanged
      expect(badRow?.weatherAdjustedAt).toBeGreaterThan(0); // stamped: to the back
      expect((await t.run((ctx) => ctx.db.get(good)))?.decayMultiplier).toBeGreaterThan(1);
      const failures = await t.run((ctx) => ctx.db.query('jobFailures').collect());
      expect(failures).toMatchObject([
        { job: 'hazardWeather', key: bad, attempts: 1, errorClass: 'Error' },
      ]);
      expect(failures[0]?.parkedAt).toBeUndefined();
      // It heals: once the gate lets it through again, a refresh that lands clears the count.
      spy.mockRestore();
      await t.run((ctx) => ctx.db.patch(bad, { weatherAdjustedAt: Date.now() - 4 * HOUR_MS }));
      await t.action(internal.hazardWeather.refreshHazardWeather, {});
      expect(await t.run((ctx) => ctx.db.query('jobFailures').collect())).toEqual([]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  test("the tick's report (B01-8c): refreshed, skipped, failed by cause, and what the fetches cost", async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    await seedHazard(t, waterBodyId, authorId, { weatherAdjustedAt: Date.now() - HOUR_MS });
    const failing = await seedHazard(t, waterBodyId, authorId);
    await seedHazard(t, waterBodyId, authorId);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('down', { status: 503 })),
    );
    const down = await t.action(internal.hazardWeather.refreshHazardWeather, {});
    // Neither due hazard could be refreshed: each fetched (a failure caches nothing) and failed.
    expect(down.cronReport).toMatchObject({
      worked: true,
      // Nothing refreshed and a call failed: the run failed (B01-8d-1, core's `weatherRunFailed`).
      outcome: 'failed',
      detail: '0 hazards refreshed, 2 failed',
      counts: { refreshed: 0, skipped: 1, failed: 2, calls: 2, weighted: 24 },
    });
    expect(down.cronReport.causes).toEqual([
      expect.objectContaining({
        count: 2,
        sampleKey: failing,
        sampleText: 'Open-Meteo answered HTTP 503',
      }),
    ]);
    // The job's own `failed` keeps its meaning: hazards whose refresh threw.
    expect(down.failed).toBe(0);

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify(coldSnowyResponse(Date.now())), { status: 200 }),
      ),
    );
    const up = await t.action(internal.hazardWeather.refreshHazardWeather, {});
    // One fetch serves both (the shared cache), and nothing failed.
    expect(up.cronReport).toMatchObject({
      worked: true,
      detail: '2 hazards refreshed',
      counts: { refreshed: 2, failed: 0, calls: 1, weighted: 12 },
    });
    expect(up.cronReport.causes).toBeUndefined();
    expect(up.cronReport.outcome).toBeUndefined();
  });

  test('a tick told the hourly limit asks nothing more: each hazard after is a failure, never a request (D355)', async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    await seedHazard(t, waterBodyId, authorId);
    await seedHazard(t, waterBodyId, authorId);
    await seedHazard(t, waterBodyId, authorId);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetch = vi.fn(
      async () =>
        new Response(
          '{"error":true,"reason":"Hourly API request limit exceeded. Please try again in the next hour."}',
          { status: 429 },
        ),
    );
    vi.stubGlobal('fetch', fetch);
    const res = await t.action(internal.hazardWeather.refreshHazardWeather, {});
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(res.cronReport).toMatchObject({
      counts: { refreshed: 0, failed: 3, calls: 1, weighted: 12 },
    });
    expect(res.cronReport.causes).toEqual([
      expect.objectContaining({
        cause: 'rateLimit',
        count: 3,
        sampleText:
          'Open-Meteo answered HTTP 429: Hourly API request limit exceeded. Please try again in the next hour.',
      }),
    ]);
    expect(res.cronReport.lines?.map((l) => l.text)).toContain(
      'Stopped asking Open-Meteo (Open-Meteo answered HTTP 429: Hourly API request limit exceeded. Please try again in the next hour.). The next tick tries again.',
    );
    expect((await t.run((ctx) => ctx.db.query('externalApiCalls').collect()))[0]?.calls).toBe(1);
  });

  test('a tick in which nothing was refreshed and a call failed reads failed — the heartbeat, the run, the page, the lane, the Overview (B01-8d-1)', async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    await seedHazard(t, waterBodyId, authorId);
    await seedHazard(t, waterBodyId, authorId);
    await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: 'admin',
        displayName: 'admin',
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
    const as = t.withIdentity({ subject: 'admin' });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Every call is turned away (dev's 2026-11-28 tick: 5 of 5, HTTP 429).
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('slow down', { status: 429 })),
    );
    await t.action(internal.cronRuns.tickAction, { job: HAZARD_WEATHER_JOB, trigger: 'cron' });
    const read = async () => {
      const hb = await t.run((ctx) =>
        ctx.db
          .query('cronHeartbeats')
          .withIndex('by_job', (q) => q.eq('job', HAZARD_WEATHER_JOB))
          .first(),
      );
      const run =
        hb?.lastRunId === undefined
          ? null
          : await t.run((ctx) => ctx.db.get(hb.lastRunId as Id<'cronRuns'>));
      const now = Date.now();
      const page = await as.query(api.machineryWeather.page, { now });
      const row = page.crons.find((c) => c.job === HAZARD_WEATHER_JOB);
      if (row === undefined) throw new Error('no hazard row');
      // The card's reading: core's one state rule on the row's inputs and facts, as the web reads it.
      const state = healthState(
        {
          liveness: cronLiveness(row.inputs, row.schedule, now),
          lastRun: row.lastRun,
          open: cronOpenRunAt(row.openRun, now),
          facts: { ...row.facts, parked: 0, failing: 0 },
        },
        now,
      ).word;
      const lane = (await as.query(api.machineryRuns.lanes, { now })).weather.health?.word;
      // Health's reading of the cron (core's one state rule, D356): what the Overview's card draws.
      const summary = await as.query(api.machineryHealth.summary, { now });
      const listed = summary.crons.find((c) => c.job === HAZARD_WEATHER_JOB)?.verdict.word;
      return { hb, run, state, lane, listed };
    };
    const failed = await read();
    expect(failed.hb?.lastOutcome).toBe('failed');
    expect(failed.run).toMatchObject({
      outcome: 'failed',
      detail: '0 hazards refreshed, 2 failed',
      counts: { refreshed: 0, failed: 2 },
      causes: [expect.objectContaining({ cause: 'rateLimit', count: 2 })],
    });
    expect(failed.run?.error).toBeUndefined();
    // One rule everywhere (D356): a first failure retries on its own — the card, the lane and Health.
    expect([failed.state, failed.lane, failed.listed]).toEqual([
      'retrying',
      'retrying',
      'retrying',
    ]);

    // One answers, one is turned away: ok, with its failed count, as designed.
    let call = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        ++call === 1
          ? new Response('slow down', { status: 429 })
          : new Response(JSON.stringify(coldSnowyResponse(Date.now())), { status: 200 }),
      ),
    );
    await t.run(async (ctx) => {
      for (const h of await ctx.db.query('hazards').collect()) {
        await ctx.db.patch(h._id, { weatherAdjustedAt: Date.now() - 4 * HOUR_MS });
      }
    });
    await t.action(internal.cronRuns.tickAction, { job: HAZARD_WEATHER_JOB, trigger: 'cron' });
    const mixed = await read();
    expect(mixed.hb?.lastOutcome).toBe('worked');
    expect(mixed.run).toMatchObject({
      outcome: 'ok',
      counts: { refreshed: 1, failed: 1 },
      causes: [expect.objectContaining({ cause: 'rateLimit', count: 1 })],
    });
    // Recovered within the day: Health reads it retried (amber), never ok at once.
    expect([mixed.state, mixed.lane, mixed.listed]).toEqual(['retried', 'retried', 'retried']);
  });

  test('a fetch that throws, or answers with no hour, is a failure with its cause (B01-8c)', async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    await seedHazard(t, waterBodyId, authorId);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const answers = [
      () => {
        throw new TypeError('fetch failed');
      },
      () => new Response(JSON.stringify({ hourly: {} }), { status: 200 }),
      () =>
        new Response(
          JSON.stringify({
            hourly: { time: [Math.floor(Date.now() / 1000) - 3600], temperature_2m: [null] },
          }),
          { status: 200 },
        ),
      // Only forward hours: nothing past to summarize.
      () =>
        new Response(
          JSON.stringify({
            hourly: { time: [Math.floor(Date.now() / 1000) + 7200], temperature_2m: [-3] },
          }),
          { status: 200 },
        ),
    ];
    const texts: string[] = [];
    for (const answer of answers) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => answer()),
      );
      const res = await t.action(internal.hazardWeather.refreshHazardWeather, {});
      expect(res.cronReport.counts).toMatchObject({ refreshed: 0, failed: 1, calls: 1 });
      texts.push(res.cronReport.causes?.[0]?.sampleText ?? '');
    }
    expect(texts).toEqual([
      'fetch failed',
      'Open-Meteo answered with no hours',
      'Open-Meteo answered with no usable hour',
      'Open-Meteo answered with no past hour',
    ]);
  });

  test('stores a weather multiplier + snow-hidden flag for an active hazard', async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    const hazardId = await seedHazard(t, waterBodyId, authorId);
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify(coldSnowyResponse(Date.now())), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await t.action(internal.hazardWeather.refreshHazardWeather, {});

    const h = await t.run((ctx) => ctx.db.get(hazardId));
    expect(h?.decayMultiplier).toBeGreaterThan(1); // cold ⇒ open_water fades faster
    expect(h?.snowHidden).toBe(true); // snowfall in the window
    expect(h?.weatherAdjustedAt).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  test('skips a hazard refreshed within the min interval (no refetch)', async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    const hazardId = await seedHazard(t, waterBodyId, authorId, {
      decayMultiplier: 1.5,
      weatherAdjustedAt: Date.now() - HOUR_MS, // 1h ago < 3h gate
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await t.action(internal.hazardWeather.refreshHazardWeather, {});

    expect(fetchMock).not.toHaveBeenCalled();
    const h = await t.run((ctx) => ctx.db.get(hazardId));
    expect(h?.decayMultiplier).toBe(1.5); // untouched
  });

  test('the cadence gate has a tolerance: a tick a moment early still refreshes (found on dev, 2026-11-28)', () => {
    const gate = WEATHER_REFRESH_MIN_INTERVAL_HOURS * HOUR_MS;
    const now = Date.UTC(2026, 11, 3, 14, 0);
    expect(dueForWeatherRefresh(undefined, now)).toBe(true);
    // The hourly tick 60 ms early: due (it used to skip every hazard, making the cadence 4 h).
    expect(dueForWeatherRefresh(now - gate + 60, now)).toBe(true);
    // Both sides of the tolerance's edge.
    expect(dueForWeatherRefresh(now - (gate - WEATHER_REFRESH_TOLERANCE_MS), now)).toBe(true);
    expect(dueForWeatherRefresh(now - (gate - WEATHER_REFRESH_TOLERANCE_MS) + 1, now)).toBe(false);
    // An hour early is never let in: the tolerance is far under one tick.
    expect(WEATHER_REFRESH_TOLERANCE_MS).toBeLessThan(HOUR_MS / 4);
    expect(dueForWeatherRefresh(now - (gate - HOUR_MS), now)).toBe(false);
  });

  test('hourly ticks at :36:50, each a little early or late, refetch every third tick: a steady 3 hours', () => {
    // The cron's hourly tick lands near :36:50 with a start that jitters by milliseconds either way;
    // a refresh stamps the tick's own `now`. Before the tolerance a tick a hair early skipped, and the
    // cadence ran three or four hours by chance (dev: four).
    const first = Date.UTC(2026, 11, 3, 14, 36, 50);
    const jitter = [0, -40, 3, -60, 25, -1, 0, -900, 7, -15, 2, -3, 40];
    let adjustedAt: number | undefined;
    const fetched: number[] = [];
    jitter.forEach((ms, k) => {
      const now = first + k * HOUR_MS + ms;
      if (!dueForWeatherRefresh(adjustedAt, now)) return;
      adjustedAt = now;
      fetched.push(k);
    });
    // Skip, skip, fetch after every fetch.
    expect(fetched).toEqual([0, 3, 6, 9, 12]);
  });

  test('a hazard refreshed three hours less a minute ago is refetched (the tolerance, end to end)', async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    await seedHazard(t, waterBodyId, authorId, {
      weatherAdjustedAt: Date.now() - WEATHER_REFRESH_MIN_INTERVAL_HOURS * HOUR_MS + 60_000,
    });
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify(coldSnowyResponse(Date.now())), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const out = await t.action(internal.hazardWeather.refreshHazardWeather, {});
    expect(out.refreshed).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('one request has one weight: the run counts it ×10, the meter as the real weight (found on dev, 2026-11-28)', async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    // Four hazards on four bodies far apart: four requests (no shared cache entry).
    for (let i = 0; i < 4; i++) {
      const lat = 44 + i;
      const lng = -72 - i;
      const body =
        i === 0
          ? waterBodyId
          : await seedBody(
              t,
              {
                polygon: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [lng - 0.05, lat - 0.05],
                      [lng + 0.05, lat - 0.05],
                      [lng + 0.05, lat + 0.05],
                      [lng - 0.05, lat + 0.05],
                      [lng - 0.05, lat - 0.05],
                    ],
                  ],
                },
                bbox: {
                  minLat: lat - 0.05,
                  minLng: lng - 0.05,
                  maxLat: lat + 0.05,
                  maxLng: lng + 0.05,
                },
              },
              { lat, lng },
            );
      await seedHazard(t, body, authorId);
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify(coldSnowyResponse(Date.now())), { status: 200 }),
      ),
    );
    const out = await t.action(internal.hazardWeather.refreshHazardWeather, {});
    const calls = out.cronReport.counts?.calls ?? 0;
    const weightedX10 = out.cronReport.counts?.weighted ?? 0;
    const meter = (await t.run((ctx) => ctx.db.query('externalApiCalls').collect()))[0];
    expect(calls).toBe(4);
    expect(meter?.calls).toBe(calls);
    // Dev's 48 against 4.8: the same weight in two units — run counts are integers, so ×10.
    expect(weightedX10).toBe(48);
    expect(meter?.weightedCalls).toBeCloseTo(4.8, 10);
    expect(weightedX10 / 10).toBeCloseTo(meter?.weightedCalls ?? Number.NaN, 10);
  });

  test('scans stalest-first, so the per-tick cap rotates through the backlog (A01)', async () => {
    // Greptile PR #27: the sweep used to read `by_status`, whose order never changes — so once the
    // active set passed ACTIVE_HAZARD_SCAN_CAP, every hourly tick re-read the same prefix and the
    // hazards behind it kept absent decay and snow-hidden state forever. The cadence gate can't
    // rescue that: it filters rows that have *already* been read. Ordering by `weatherAdjustedAt`
    // makes a refresh push its hazard to the back of the queue, so the cap rotates.
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    const now = Date.now();
    // Inserted freshest-first, so creation order is the exact opposite of the order wanted.
    const justRefreshed = await seedHazard(t, waterBodyId, authorId, {
      weatherAdjustedAt: now - HOUR_MS,
    });
    const longStale = await seedHazard(t, waterBodyId, authorId, {
      weatherAdjustedAt: now - 50 * HOUR_MS,
    });
    const neverRefreshed = await seedHazard(t, waterBodyId, authorId); // no weatherAdjustedAt

    const { jobs } = await t.query(internal.hazardWeather.listActiveHazardsForWeather, {});
    expect(jobs.map((j) => j.hazardId)).toEqual([neverRefreshed, longStale, justRefreshed]);
  });

  test('a hazard the sweep skips is rotated out of the queue, not left at its head (A01)', async () => {
    // Greptile PR #27 round 5: stalest-first only rotates what actually gets stamped. A hazard the
    // sweep declines to refresh is never stamped, so on an `undefined`-first index it sorts to the
    // front FOREVER and holds a slot in the cap against everything behind it — the same starvation
    // one level in. Hidden pins are excluded by the index now; the two that can only be judged after
    // reading get stamped so they move to the back.
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const removedBodyId = await seedBody(t, { removedAt: Date.now() });
    const authorId = await seedProfile(t);
    const featureId = await t.run((ctx) =>
      ctx.db.insert('bodyFeatures', {
        waterBodyId,
        type: 'spring_current' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point', coordinates: [-72.0, 44.0] },
        radiusMeters: 20,
        bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
        addedByUserId: authorId,
        active: true,
        createdAt: Date.now(),
      }),
    );
    // Two ineligible-but-active hazards, both never refreshed, so both ahead of the real one.
    const hidden = await seedHazard(t, waterBodyId, authorId, { moderationStatus: 'hidden' });
    const onRemovedBody = await seedHazard(t, removedBodyId, authorId);
    // A promoted pin is **eligible** since the D53 amendment (A05c): supersession is provenance, not a
    // hiding mechanism, so the pin still renders and still needs its decay window kept current.
    // Deferring it would leave a visible hazard reading freshness off a stale window.
    const promoted = await seedHazard(t, waterBodyId, authorId, {
      promotedToFeatureId: featureId,
    });
    const real = await seedHazard(t, waterBodyId, authorId);

    const listed = await t.query(internal.hazardWeather.listActiveHazardsForWeather, {});
    // Hidden never even enters the scan — the index excludes it, so it can't hold a slot.
    expect(listed.jobs.map((j) => j.hazardId).sort()).toEqual([promoted, real].sort());
    expect(listed.deferred).toEqual([onRemovedBody]);

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify(coldSnowyResponse(Date.now())), { status: 200 }),
      ),
    );
    await t.action(internal.hazardWeather.refreshHazardWeather, {});

    // Every row the sweep touched now carries a stamp, so next tick's cap starts past all of them.
    const stamps = await t.run(async (ctx) => ({
      promoted: (await ctx.db.get(promoted))?.weatherAdjustedAt,
      onRemovedBody: (await ctx.db.get(onRemovedBody))?.weatherAdjustedAt,
      real: (await ctx.db.get(real))?.weatherAdjustedAt,
      hidden: (await ctx.db.get(hidden))?.weatherAdjustedAt,
    }));
    expect(stamps.promoted).toBeGreaterThan(0);
    expect(stamps.onRemovedBody).toBeGreaterThan(0);
    expect(stamps.real).toBeGreaterThan(0);
    expect(stamps.hidden).toBeUndefined(); // never read, so nothing to rotate
    // The promoted pin was refreshed for real, not merely rotated — it is a rendering hazard.
    const promotedDoc = await t.run((ctx) => ctx.db.get(promoted));
    expect(promotedDoc?.decayMultiplier).toBeGreaterThan(0);
  });

  test('skips moderator-hidden hazards', async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    await seedHazard(t, waterBodyId, authorId, { moderationStatus: 'hidden' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await t.action(internal.hazardWeather.refreshHazardWeather, {});

    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('a failed fetch leaves the prior multiplier untouched and does not stamp a refresh', async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    const staleAt = Date.now() - 6 * HOUR_MS; // older than the 3h gate ⇒ due for a refresh
    const hazardId = await seedHazard(t, waterBodyId, authorId, {
      decayMultiplier: 1.8, // a real signal from a prior successful tick
      weatherAdjustedAt: staleAt,
    });
    // Open-Meteo is down: the cron must NOT overwrite 1.8 with a fail-open 1, and must NOT re-stamp
    // `weatherAdjustedAt` (which would block retry for the whole cadence window). The next tick retries.
    const fetchMock = vi.fn(async () => new Response('down', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);

    await t.action(internal.hazardWeather.refreshHazardWeather, {});

    expect(fetchMock).toHaveBeenCalledOnce(); // it tried
    const h = await t.run((ctx) => ctx.db.get(hazardId));
    expect(h?.decayMultiplier).toBe(1.8); // prior signal preserved, not clobbered to 1
    expect(h?.weatherAdjustedAt).toBe(staleAt); // NOT re-stamped ⇒ still due next tick
  });

  test('drops a stale multiplier write when a confirmation advanced lastConfirmedAt mid-refresh (§6 CAS)', async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    const now = Date.now();
    // The hazard's clock has SINCE been advanced by a fresh confirmation (which also cleared the multiplier).
    const hazardId = await seedHazard(t, waterBodyId, authorId, { lastConfirmedAt: now });
    const staleEpoch = now - 6 * HOUR_MS; // the OLD window an in-flight refresh had snapshotted

    // The in-flight refresh finally commits its old-window multiplier — the CAS guard must reject it, or it
    // would resurrect stale weather against the new epoch that the confirmation just cleared.
    await t.mutation(internal.hazardWeather.storeHazardWeather, {
      hazardId,
      decayMultiplier: 1.9,
      snowHidden: true,
      weatherAdjustedAt: now,
      expectedLastConfirmedAt: staleEpoch,
    });

    const h = await t.run((ctx) => ctx.db.get(hazardId));
    expect(h?.decayMultiplier).toBeUndefined(); // dropped, not resurrected
    expect(h?.weatherAdjustedAt).toBeUndefined();
  });

  test('stores the multiplier when the confirmation epoch still matches (§6 CAS)', async () => {
    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    const now = Date.now();
    const epoch = now - 6 * HOUR_MS;
    const hazardId = await seedHazard(t, waterBodyId, authorId, { lastConfirmedAt: epoch });

    await t.mutation(internal.hazardWeather.storeHazardWeather, {
      hazardId,
      decayMultiplier: 1.9,
      snowHidden: true,
      weatherAdjustedAt: now,
      expectedLastConfirmedAt: epoch, // unchanged ⇒ the write applies
    });

    const h = await t.run((ctx) => ctx.db.get(hazardId));
    expect(h?.decayMultiplier).toBe(1.9);
    expect(h?.snowHidden).toBe(true);
    expect(h?.weatherAdjustedAt).toBe(now);
  });
});

/** Open-Meteo response: 6 recent hours well above freezing (thaw ⇒ open_water persists, m < 1). */
function warmResponse(nowMs: number) {
  const s = (hoursAgo: number) => Math.floor((nowMs - hoursAgo * HOUR_MS) / 1000);
  const n = 6;
  return {
    utc_offset_seconds: -18000,
    hourly: {
      time: Array.from({ length: n }, (_, i) => s(n - i)),
      temperature_2m: Array.from({ length: n }, () => 5),
      precipitation: Array.from({ length: n }, () => 0),
      rain: Array.from({ length: n }, () => 0),
      snowfall: Array.from({ length: n }, () => 0),
      snow_depth: Array.from({ length: n }, () => 0),
      wind_speed_10m: Array.from({ length: n }, () => 8),
      wind_gusts_10m: Array.from({ length: n }, () => 15),
      cloud_cover: Array.from({ length: n }, () => 20),
      sunshine_duration: Array.from({ length: n }, () => 1800),
      shortwave_radiation: Array.from({ length: n }, () => 200),
    },
  };
}

/** Run one sweep against a body seeded with `extra`, returning the stored multiplier. */
async function multiplierFor(bodyExtra: Record<string, unknown>, response: 'warm' | 'cold') {
  const t = convexTestWithGeo();
  const waterBodyId = await seedBody(t, bodyExtra);
  const authorId = await seedProfile(t);
  const hazardId = await seedHazard(t, waterBodyId, authorId);
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify(
            response === 'warm' ? warmResponse(Date.now()) : coldSnowyResponse(Date.now()),
          ),
          { status: 200 },
        ),
    ),
  );
  await t.action(internal.hazardWeather.refreshHazardWeather, {});
  const h = await t.run((ctx) => ctx.db.get(hazardId));
  return { t, waterBodyId, multiplier: h?.decayMultiplier };
}

describe('hazardWeather — shallow bodies (A06a / D69)', () => {
  test('a shallow lake persists an open-water warning longer than a deep one', async () => {
    const deep = await multiplierFor({ meanDepthM: 25, meanDepthSource: 'lagos_us' }, 'warm');
    const shallow = await multiplierFor({ meanDepthM: 2, meanDepthSource: 'lagos_us' }, 'warm');
    expect(deep.multiplier).toBeLessThan(1); // thaw ⇒ persist (D56)
    expect(shallow.multiplier).toBeLessThan(deep.multiplier as number); // …and more so when shallow
  });

  test('the max-depth fallback classifies a body with no mean depth', async () => {
    const deep = await multiplierFor({ maxDepthM: 40, maxDepthSource: 'globathy' }, 'warm');
    const shallow = await multiplierFor({ maxDepthM: 4, maxDepthSource: 'globathy' }, 'warm');
    expect(shallow.multiplier).toBeLessThan(deep.multiplier as number);
  });

  test('a `shallow_early_thaw` bodyFeature counts even with no depth at all', async () => {
    // The path for the 73% of the corpus below every global source's area floor — and the whole reason
    // shallowness is a boolean rather than a curve. Before A06a this feature was wired to nothing.
    const plain = await multiplierFor({}, 'warm');

    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    const hazardId = await seedHazard(t, waterBodyId, authorId);
    await t.run((ctx) =>
      ctx.db.insert('bodyFeatures', {
        waterBodyId,
        type: 'shallow_early_thaw' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point', coordinates: [-72.0, 44.0] },
        radiusMeters: 100,
        bbox: { minLat: 43.999, minLng: -72.001, maxLat: 44.001, maxLng: -71.999 },
        addedByUserId: authorId,
        active: true,
        createdAt: Date.now(),
      }),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(warmResponse(Date.now())), { status: 200 })),
    );
    await t.action(internal.hazardWeather.refreshHazardWeather, {});
    const h = await t.run((ctx) => ctx.db.get(hazardId));
    expect(h?.decayMultiplier).toBeLessThan(plain.multiplier as number);
  });

  test('an INACTIVE shallow feature does not count (demotion is reversible, D53)', async () => {
    const plain = await multiplierFor({}, 'warm');

    const t = convexTestWithGeo();
    const waterBodyId = await seedBody(t);
    const authorId = await seedProfile(t);
    const hazardId = await seedHazard(t, waterBodyId, authorId);
    await t.run((ctx) =>
      ctx.db.insert('bodyFeatures', {
        waterBodyId,
        type: 'shallow_early_thaw' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point', coordinates: [-72.0, 44.0] },
        radiusMeters: 100,
        bbox: { minLat: 43.999, minLng: -72.001, maxLat: 44.001, maxLng: -71.999 },
        addedByUserId: authorId,
        active: false,
        createdAt: Date.now(),
      }),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(warmResponse(Date.now())), { status: 200 })),
    );
    await t.action(internal.hazardWeather.refreshHazardWeather, {});
    const h = await t.run((ctx) => ctx.db.get(hazardId));
    expect(h?.decayMultiplier).toBe(plain.multiplier);
  });

  test('in COLD weather a shallow body is treated exactly like a deep one (D69 is one-sided)', async () => {
    // The invariant the decision turns on: shallowness must never speed cold-side healing.
    const deep = await multiplierFor({ meanDepthM: 25, meanDepthSource: 'lagos_us' }, 'cold');
    const shallow = await multiplierFor({ meanDepthM: 2, meanDepthSource: 'lagos_us' }, 'cold');
    expect(deep.multiplier).toBeGreaterThan(1);
    expect(shallow.multiplier).toBe(deep.multiplier);
  });
});
