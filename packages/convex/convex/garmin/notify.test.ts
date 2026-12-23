/**
 * **A watch maker's calls, end to end** (B09 §10): the route, the real Garmin adapter behind it, and
 * what is held after. The bodies are made up in the shape the adapter reads; `fetch` is a stand-in.
 */

import { type DeliveredActivity, WATCH_MAKERS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from '../_generated/api';
import { WATCH_ADAPTERS } from '../lib/watchAdapters';
import { WORK_MS, watchNotifyPrefix } from '../lib/watchNotifyRoute';
import schema from '../schema';

const modules = import.meta.glob('../**/*.*s');
type T = ReturnType<typeof convexTest>;

const HOUR = 60 * 60 * 1000;
/** Mid-January, inside the season row below. */
const T0 = Date.UTC(2026, 0, 15, 14, 0, 0);
const SECRET = 'b'.repeat(64);
const HOOK = `${watchNotifyPrefix('garmin')}?key=${SECRET}`;
/** The secret in the path, for a form that takes no query. */
const PATH_HOOK = `${watchNotifyPrefix('garmin')}${SECRET}`;

let permissions: () => Response;
let requests: string[];
const garmin = WATCH_ADAPTERS.garmin;

beforeEach(() => {
  vi.useFakeTimers();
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
    return url.endsWith('/permissions') ? permissions() : new Response(null, { status: 204 });
  });
});
afterEach(() => {
  if (garmin !== undefined) WATCH_ADAPTERS.garmin = garmin;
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
  test('a wrong secret, none set, no credentials or no adapter: as a path nothing routes', async () => {
    const { t } = await world();
    const unrouted = await send(t, {}, '/no/such/route');
    const words = await unrouted.text();
    const same = async (address: string) => {
      const res = await send(t, { activityDetails: [skate(1)] }, address);
      expect(res.status, address).toBe(unrouted.status);
      const path = address.split('?')[0] as string;
      expect(await res.text()).toBe(words.replace('/no/such/route', path));
    };
    const at = watchNotifyPrefix('garmin');
    await same(`${at}?key=${'c'.repeat(64)}`);
    await same(`${at}${'c'.repeat(64)}`);
    await same(`${at}?key=`);
    await same(at);
    await same(`${PATH_HOOK}/more`);
    await same(`${at}elsewhere?key=${SECRET}`);
    vi.stubEnv('GARMIN_WEBHOOK_SECRET', '');
    await same(HOOK);
    vi.stubEnv('GARMIN_WEBHOOK_SECRET', SECRET);
    vi.stubEnv('GARMIN_CLIENT_ID', '');
    await same(HOOK);
    vi.stubEnv('GARMIN_CLIENT_ID', 'app-1');
    delete WATCH_ADAPTERS.garmin;
    await same(HOOK);
    expect(await held(t)).toEqual([]);
  });

  test('the secret in the path works too, for a form that takes no query', async () => {
    const { t } = await world();
    expect((await send(t, { activityDetails: [skate(1)] }, PATH_HOOK)).status).toBe(200);
    expect(await held(t)).toHaveLength(1);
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

  test('one that fails here asks for the call again, and doesn’t stop the rest', async () => {
    const { t } = await world();
    if (garmin?.notices === undefined) throw new Error('no adapter');
    const read = garmin.notices.read;
    WATCH_ADAPTERS.garmin = {
      ...garmin,
      notices: {
        ...garmin.notices,
        read: (headers, body) => {
          const notice = read(headers, body);
          if (notice === null) return null;
          const [first, ...rest] = [...notice.activities];
          const broken = Object.defineProperty({ ...first }, 'externalUserId', {
            get: () => {
              throw new Error('person-1 at 0.5');
            },
          }) as DeliveredActivity;
          return { ...notice, activities: [broken, ...rest] };
        },
      },
    };
    expect((await send(t, { activityDetails: [skate(1), skate(2)] })).status).toBe(500);
    expect((await held(t)).map((r) => r.providerActivityId)).toEqual(['2']);
    expect(logged()).toContain('watch notify: garmin read 2, took 2, 0 let go, 1 failed');
    expect(logged().join()).not.toContain('person-1');
  });

  test('a call too long to finish is answered in time, and the next takes the rest', async () => {
    const { t } = await world();
    const body = { activityDetails: [skate(1), skate(2, {}, 0.3), skate(3, {}, 0.7)] };
    vi.mocked(console.log).mockImplementationOnce(() => {
      vi.setSystemTime(Date.now() + WORK_MS + 1);
    });
    expect((await send(t, body)).status).toBe(503);
    expect(await held(t)).toHaveLength(1);
    expect((await send(t, body)).status).toBe(200);
    expect((await held(t)).map((r) => r.providerActivityId)).toEqual(['1', '2', '3']);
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
    expect(requests).toEqual(['GET permissions']);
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

test('every maker has its own address', () => {
  const makers = Object.keys(WATCH_MAKERS) as (keyof typeof WATCH_MAKERS)[];
  expect(makers.map(watchNotifyPrefix)).toEqual(makers.map((m) => `/${m}/notify/`));
});
