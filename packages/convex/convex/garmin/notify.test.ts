/**
 * **A watch maker's calls, end to end** (B09 §10): the route, the real Garmin adapter behind it, and
 * what is held after. The bodies are made up in the shape the adapter reads; `fetch` is a stand-in.
 */

import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from '../_generated/api';
import { watchNotifyPrefix } from '../lib/watchNotifyRoute';
import schema from '../schema';

const modules = import.meta.glob('../**/*.*s');
type T = ReturnType<typeof convexTest>;

const HOUR = 60 * 60 * 1000;
/** Mid-January, inside the season row below. */
const T0 = Date.UTC(2026, 0, 15, 14, 0, 0);
const SECRET = 'b'.repeat(64);
const HOOK = `${watchNotifyPrefix('garmin')}?key=${SECRET}`;

let permissions: () => Response;
let requests: string[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.setSystemTime(T0 + 2 * HOUR);
  vi.stubEnv('GARMIN_CLIENT_ID', 'app-1');
  vi.stubEnv('GARMIN_CLIENT_SECRET', 'test-secret-value');
  vi.stubEnv('GARMIN_WEBHOOK_SECRET', SECRET);
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  requests = [];
  permissions = () => Response.json({ permissions: ['ACTIVITY_EXPORT'] });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    requests.push(`${init?.method ?? 'GET'} ${url.split('/').pop()}`);
    if (url.endsWith('/token')) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    return url.endsWith('/permissions') ? permissions() : new Response(null, { status: 204 });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A square lake over lat/lng 0..1, the season open, and one skater connected to Garmin. */
async function world(connection: { tokenExpiresAt?: number } = {}) {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const ring = [
    [0, 0],
    [0, 1],
    [1, 1],
    [1, 0],
    [0, 0],
  ];
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId: 'osm/seed-0',
        osmId: 'osm/seed-0',
        name: 'Shelburne Pond',
        type: 'lakePond' as const,
        polygon: { type: 'Polygon' as const, coordinates: [ring] },
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        centroid: { lat: 0.5, lng: 0.5 },
      },
    ],
  });
  const userId = await t.run(async (ctx) => {
    await ctx.db.insert('imageryIngestSeasons', {
      season: 'winter-2025-26',
      opensOn: '2025-11-20',
      openedBy: ['sentinel'],
      winterFrom: null,
      sitesSampled: 3,
      detectedAt: Date.UTC(2025, 10, 20),
      imageryNudgeOn: '2025-12-01',
    });
    const userId = await ctx.db.insert('profiles', {
      clerkUserId: 'skater',
      displayName: 'skater',
      username: 'skater',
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
    });
    await ctx.db.insert('activityConnections', {
      userId,
      provider: 'garmin',
      externalUserId: 'person-1',
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      tokenExpiresAt: connection.tokenExpiresAt ?? T0,
      scopes: ['ACTIVITY_EXPORT'],
      connectedAt: T0,
    });
    return userId;
  });
  return { t, userId };
}

/** A made-up skate of 20 samples, a minute apart, across the lake at `lat`. */
const skate = (activityId: number, over: Record<string, unknown> = {}, lat = 0.5) => ({
  userId: 'person-1',
  summaryId: `${activityId}-detail`,
  activityId,
  summary: {
    activityType: 'SKATING_WS',
    startTimeInSeconds: T0 / 1000,
    durationInSeconds: 19 * 60,
    deviceName: 'Garmin fenix 8',
  },
  samples: Array.from({ length: 20 }, (_, i) => ({
    startTimeInSeconds: T0 / 1000 + i * 60,
    latitudeInDegree: lat,
    longitudeInDegree: 0.2 + i * 0.03,
    elevationInMeters: 100,
  })),
  ...over,
});

const send = (t: T, body: unknown, path = HOOK, headers: Record<string, string> = {}) =>
  t.fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const held = (t: T) => t.run((ctx) => ctx.db.query('gpsActivities').collect());
const connections = (t: T) => t.run((ctx) => ctx.db.query('activityConnections').collect());
const logged = () =>
  [console.log, console.warn, console.error].flatMap((f) =>
    vi.mocked(f).mock.calls.map((c) => c.join(' ')),
  );

describe('the address', () => {
  test('without the webhook’s secret, or the app’s id, it is a path nothing routes', async () => {
    const { t } = await world();
    for (const name of ['GARMIN_WEBHOOK_SECRET', 'GARMIN_CLIENT_ID']) {
      const set = process.env[name] as string;
      vi.stubEnv(name, '');
      expect((await send(t, { activityDetails: [skate(1)] })).status, name).toBe(404);
      vi.stubEnv(name, set);
    }
    expect(await held(t)).toEqual([]);
  });

  test('a call naming another app is refused, and one that can’t be parsed says so', async () => {
    const { t } = await world();
    const body = { activityDetails: [skate(1)] };
    expect((await send(t, body, HOOK, { 'garmin-client-id': 'app-2' })).status).toBe(404);
    expect((await send(t, '{"activityDetails": [')).status).toBe(400);
    expect(await held(t)).toEqual([]);
    expect((await send(t, body, HOOK, { 'garmin-client-id': 'app-1' })).status).toBe(200);
    expect(await held(t)).toHaveLength(1);
  });
});

describe('activities', () => {
  test('a skate on the ice is held for its owner, with its device', async () => {
    const { t, userId } = await world();
    expect((await send(t, { activityDetails: [skate(1)] })).status).toBe(200);
    const [row] = await held(t);
    expect(row).toMatchObject({
      userId,
      provider: 'garmin',
      providerActivityId: '1',
      startTime: T0,
      endTime: T0 + 19 * 60_000,
      deviceModel: 'Garmin fenix 8',
      promptState: 'pending',
    });
    expect(row?.path?.coordinates).toHaveLength(20);
    expect(logged()).toEqual([
      'deliveries: garmin kept',
      'watch notify: garmin read 1, took 1, 0 let go',
    ]);
  });

  test('one far from any lake, one of nobody’s and a repeat are answered 200 and not stored', async () => {
    const { t } = await world();
    const body = {
      activityDetails: [skate(1), skate(2, {}, 7), skate(3, { userId: 'stranger' }), skate(1)],
    };
    expect((await send(t, body)).status).toBe(200);
    expect(await held(t)).toHaveLength(1);
    expect(logged()).toEqual([
      'deliveries: garmin kept',
      'deliveries: garmin offWater',
      'deliveries: garmin unknownPerson',
      'deliveries: garmin duplicate',
      'watch notify: garmin read 4, took 4, 0 let go',
    ]);
  });

  test('a call of a kind Gli doesn’t take, or that it can’t map, still shows in the log', async () => {
    const { t } = await world();
    expect((await send(t, { activities: [{ userId: 'person-1' }] })).status).toBe(200);
    expect((await send(t, { activityDetails: [skate(1, { samples: [] })] })).status).toBe(200);
    expect(logged()).toEqual([
      'watch notify: garmin read 1, took 0, 0 let go',
      'watch notify: garmin read 1, took 0, 0 let go',
    ]);
  });

  test('whatever the watch called it, on the ice it is held just as a skate is', async () => {
    const { t } = await world();
    const types = [
      'SKATING_WS',
      'RUNNING',
      'CROSS_COUNTRY_SKIING_WS',
      'OPEN_WATER_SWIMMING',
      undefined,
    ];
    const typed = (activityType: string | undefined, i: number) => {
      const made = skate(i + 1);
      // Hours apart, so each stands by itself.
      const start = T0 / 1000 - (i + 1) * 3 * 3600;
      return {
        ...made,
        summary: { ...made.summary, activityType, startTimeInSeconds: start },
        samples: made.samples.map((s, k) => ({ ...s, startTimeInSeconds: start + k * 60 })),
      };
    };
    expect((await send(t, { activityDetails: types.map(typed) })).status).toBe(200);
    const rows = await held(t);
    expect(rows).toHaveLength(types.length);
    // Alike but for the id and the times: nothing kept says what it was called.
    const alike = rows.map(
      ({ _id, _creationTime, providerActivityId, startTime, endTime, detectedAt, ...rest }) => rest,
    );
    for (const row of alike) expect(row).toEqual(alike[0]);
    expect(alike[0]).toMatchObject({ promptState: 'pending' });
    // And called skating, nowhere near a lake, it is dropped all the same.
    expect((await send(t, { activityDetails: [skate(90, {}, 7)] })).status).toBe(200);
    expect(await held(t)).toHaveLength(types.length);
  });

  test('one from before they connected is held if it can still be posted, and dropped if not', async () => {
    const { t } = await world();
    const DAY = 24 * HOUR;
    const ago = (id: number, ms: number) => {
      const made = skate(id);
      const start = (T0 - ms) / 1000;
      return {
        ...made,
        summary: { ...made.summary, startTimeInSeconds: start },
        samples: made.samples.map((s, k) => ({ ...s, startTimeInSeconds: start + k * 60 })),
      };
    };
    // The connection was made at T0.
    expect((await send(t, { activityDetails: [ago(1, 2 * DAY), ago(2, 8 * DAY)] })).status).toBe(
      200,
    );
    expect((await held(t)).map((r) => r.providerActivityId)).toEqual(['1']);
    expect(logged()).toContain('deliveries: garmin tooOld');
  });
});

describe('letting go', () => {
  const gone = { deregistrations: [{ userId: 'person-1' }] };
  const LIVE = { tokenExpiresAt: T0 + 20 * HOUR };
  const withSkate = async (connection: Parameters<typeof world>[0] = LIVE) => {
    const w = await world(connection);
    await send(w.t, { activityDetails: [skate(1)] });
    vi.setSystemTime(Date.now() + 60_000);
    return w;
  };
  const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

  test('is asked about a minute later, not while the call waits', async () => {
    const { t } = await withSkate();
    permissions = () => new Response(null, { status: 403 });
    expect((await send(t, gone)).status).toBe(200);
    expect(requests).toEqual([]);
    expect(await connections(t)).toHaveLength(1);
    await settle(t);
    expect(requests).toEqual(['GET permissions', 'POST token']);
    expect(await connections(t)).toEqual([]);
    expect(await held(t)).toEqual([]);
    // Said twice, or of someone we don't know: nothing to do.
    expect((await send(t, gone)).status).toBe(200);
    expect(logged().at(-1)).toBe('watch notify: garmin read 1, took 0, 1 let go');
  });

  test('one that lands after they connected again leaves them connected', async () => {
    const { t } = await withSkate();
    await send(t, gone);
    await settle(t);
    expect(requests).toEqual(['GET permissions']);
    expect(await connections(t)).toHaveLength(1);
    expect(await held(t)).toHaveLength(1);
  });

  test('activities switched off ends it on both sides; still on changes nothing', async () => {
    const { t } = await withSkate();
    const change = (list: string[]) => ({
      userPermissionsChange: [{ userId: 'person-1', permissions: list }],
    });
    await send(t, change(['ACTIVITY_EXPORT']));
    await settle(t);
    expect(requests).toEqual([]);
    permissions = () => Response.json({ permissions: ['HEALTH_EXPORT'] });
    await send(t, change(['HEALTH_EXPORT']));
    await settle(t);
    expect(await connections(t)).toEqual([]);
    expect(requests).toEqual(['GET permissions', 'DELETE registration']);
    expect(await held(t)).toEqual([]);
  });
});
