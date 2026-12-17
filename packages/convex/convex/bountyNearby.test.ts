import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { BOUNTY_NEARBY_PAGE_SIZE } from './bounties';
import schema from './schema';

/**
 * **A bounty reaches skaters nearby** (D445, B08 §7): after the recent reporters, everyone whose own
 * digest drive time reaches the lake — measured from a travel base while one is in force, else home —
 * with their bounty switch on, each told once and told why; paged, with no cap.
 */

const modules = import.meta.glob('./**/*.*s');
const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  // The create action asks the weather about recent reports; neutral weather, never the network.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ hourly: { time: [] } }), { status: 200 })),
  );
});
afterEach(() => vi.unstubAllGlobals());

const PREFS = {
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

/** The lake: a square a degree wide whose drive-time coordinate is its middle. */
const LAKE = { lat: 0.5, lng: 0.5 };
/** A 30-minute band drawn around the lake. */
const BAND30 = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [0.4, 0.4],
      [0.4, 0.6],
      [0.6, 0.6],
      [0.6, 0.4],
      [0.4, 0.4],
    ],
  ],
};
const FAR = { lat: 10, lng: 10 };

type Where = {
  home?: { lat: number; lng: number };
  band30?: boolean;
  outer?: number;
  radius?: number;
  travel?: { coord: { lat: number; lng: number }; until: number };
  bountySwitch?: boolean;
  subject?: string;
  bornAt?: number;
  canPostReports?: boolean;
};

function world() {
  const t = convexTest(schema, modules);
  const person = async (name: string, where: Where = {}) => {
    const subject = where.subject ?? name;
    const id = await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: subject,
        displayName: name,
        username: name,
        driveTimePrefMinutes: 60,
        profileVisibility: 'public' as const,
        notificationPrefs: { ...PREFS, bountyRequest: where.bountySwitch ?? true },
        dateOfBirth: where.bornAt ?? Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role: 'member' as const,
        status: 'active' as const,
        createdAt: Date.now(),
        ...(where.canPostReports !== undefined ? { canPostReports: where.canPostReports } : {}),
        ...(where.home !== undefined ? { homeCoord: where.home } : {}),
        ...(where.band30 ? { cachedIsochrones: { band30: BAND30 } } : {}),
        ...(where.outer !== undefined ? { outerRadiusMeters: where.outer } : {}),
        ...(where.radius !== undefined ? { allRadiusMinutes: where.radius } : {}),
        ...(where.travel !== undefined ? { travelBase: where.travel } : {}),
      }),
    );
    return { id, as: t.withIdentity({ subject }) };
  };
  const lake = () =>
    t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name: 'Lake Fairlee',
        searchText: 'Lake Fairlee',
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
        centroid: LAKE,
        dedupStatus: 'clean' as const,
        createdAt: Date.now(),
      }),
    );
  /** Run the fan-out the create scheduled, page by page, as the scheduler would. */
  const runNearby = async () => {
    for (let i = 0; i < 10; i++) {
      const pending = await t.run(async (ctx) =>
        (await ctx.db.system.query('_scheduled_functions').collect()).filter(
          (f) => f.name.includes('fanOutNearbyBounty') && f.state.kind === 'pending',
        ),
      );
      const next = pending[0];
      if (!next) return;
      await t.run((ctx) => ctx.scheduler.cancel(next._id));
      await t.mutation(
        internal.bounties.fanOutNearbyBounty,
        next.args[0] as {
          bountyId: Id<'bounties'>;
          skip: Id<'profiles'>[];
          cursor?: string;
        },
      );
    }
    throw new Error('the fan-out never finished');
  };
  const flush = async () => {
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('notificationQueue').collect()) {
        await ctx.db.patch(row._id, { flushAfter: Date.now() - 1 });
      }
    });
    await t.mutation(internal.notifications.flushNotificationQueue, {});
    return (await t.run((ctx) => ctx.db.query('notifications').collect())).filter(
      (n) => n.type === 'bounty_request',
    );
  };
  return { t, person, lake, runNearby, flush };
}

const NEAR_HOME = { home: LAKE, band30: true, outer: 150_000, radius: 30 as const };

describe('a bounty reaches skaters nearby (D445)', () => {
  test('both reasons, each told once: reported beats nearby; the switch off, past their drive time, the requester — never', async () => {
    const w = world();
    const requester = await w.person('requester', NEAR_HOME);
    // Reported there lately and lives nearby: told once, because they reported.
    const reporter = await w.person('reporter', NEAR_HOME);
    const neighbor = await w.person('neighbor', NEAR_HOME);
    // In the 90-minute ring only, with a 30-minute radius: past their own drive time.
    const outer = await w.person('outer', {
      home: { lat: 0.5, lng: 1.2 },
      outer: 150_000,
      radius: 30,
    });
    const far = await w.person('far', { home: FAR, band30: false, outer: 150_000, radius: 90 });
    const switchOff = await w.person('switchOff', { ...NEAR_HOME, bountySwitch: false });
    const noHome = await w.person('noHome', { radius: 30 });
    // Can't post the report a bounty asks for: under 18 (an account from before D294), or barred.
    const minor = await w.person('minor', {
      ...NEAR_HOME,
      bornAt: Date.now() - 16 * 365 * 24 * HOUR,
    });
    const barred = await w.person('barred', { ...NEAR_HOME, canPostReports: false });
    const waterBodyId = await w.lake();
    await reporter.as.mutation(api.reports.create, {
      suitability: 'experienced_only',
      surfaceTags: ['glass'],
      waterBodyId,
      skateEndTime: Date.now() - 60 * HOUR,
      iceTypes: ['black_ice'],
    });
    const bountyId = await requester.as.action(api.bounties.create, { waterBodyId });
    await w.runNearby();
    const told = await w.flush();
    const byUser = new Map(told.map((n) => [n.userId, n]));
    expect([...byUser.keys()].sort()).toEqual([reporter.id, neighbor.id].sort());
    expect(told).toHaveLength(2);
    expect(byUser.get(reporter.id)?.payload).not.toHaveProperty('near');
    expect(byUser.get(neighbor.id)?.payload).toMatchObject({
      bountyId,
      near: { band: 30, from: 'home' },
    });
    for (const quiet of [requester, outer, far, switchOff, noHome, minor, barred]) {
      expect(byUser.has(quiet.id)).toBe(false);
    }
  });

  test('from a travel base while it is in force: measured from there, and said so', async () => {
    const w = world();
    const requester = await w.person('requester');
    // Home is far; the base is at the lake. Polygons drawn from home don't answer for the base, so
    // the 90-minute ring from the base does.
    const traveler = await w.person('traveler', {
      home: FAR,
      band30: true,
      outer: 150_000,
      radius: 90,
      travel: { coord: LAKE, until: Date.now() + 48 * HOUR },
    });
    // The same, with the trip over: measured from home again, and too far.
    const back = await w.person('back', {
      home: FAR,
      outer: 150_000,
      radius: 90,
      travel: { coord: LAKE, until: Date.now() - HOUR },
    });
    const waterBodyId = await w.lake();
    await requester.as.action(api.bounties.create, { waterBodyId });
    await w.runNearby();
    const told = await w.flush();
    expect(told.map((n) => n.userId)).toEqual([traveler.id]);
    expect(told[0]?.payload).toMatchObject({ near: { band: 90, from: 'travel' } });
    expect(told.some((n) => n.userId === back.id)).toBe(false);
  });

  test('pages through every profile with no cap, carrying who was already told', async () => {
    const w = world();
    const requester = await w.person('requester', NEAR_HOME);
    const waterBodyId = await w.lake();
    await w.t.run(async (ctx) => {
      for (let i = 0; i < BOUNTY_NEARBY_PAGE_SIZE + 5; i++) {
        await ctx.db.insert('profiles', {
          clerkUserId: `n${i}`,
          displayName: `n${i}`,
          username: `n${i}`,
          driveTimePrefMinutes: 60,
          profileVisibility: 'public' as const,
          notificationPrefs: PREFS,
          dateOfBirth: Date.UTC(1990, 0, 1),
          reputationPoints: 0,
          role: 'member' as const,
          status: 'active' as const,
          createdAt: Date.now(),
          homeCoord: LAKE,
          cachedIsochrones: { band30: BAND30 },
          allRadiusMinutes: 30,
        });
      }
    });
    await requester.as.action(api.bounties.create, { waterBodyId });
    await w.runNearby();
    const told = await w.flush();
    expect(told).toHaveLength(BOUNTY_NEARBY_PAGE_SIZE + 5);
    expect(told.some((n) => n.userId === requester.id)).toBe(false);
  });

  test('stops for a bounty no longer open, a lake no longer active, and a requester from the dev seed', async () => {
    const w = world();
    const requester = await w.person('requester');
    await w.person('neighbor', NEAR_HOME);
    const waterBodyId = await w.lake();
    const bountyId = await requester.as.action(api.bounties.create, { waterBodyId });
    const run = () =>
      w.t.mutation(internal.bounties.fanOutNearbyBounty, { bountyId, skip: [requester.id] });

    await w.t.run((ctx) =>
      ctx.db.patch(waterBodyId, { dormant: { since: Date.now(), reason: 'moderator' } }),
    );
    expect(await run()).toEqual({ stopped: 'body_not_active' });
    await w.t.run((ctx) => ctx.db.patch(waterBodyId, { dormant: undefined }));

    await w.t.run((ctx) => ctx.db.patch(bountyId, { status: 'canceled' }));
    expect(await run()).toEqual({ stopped: 'bounty_closed' });
    await w.t.run((ctx) => ctx.db.patch(bountyId, { status: 'open' }));

    await w.t.run((ctx) => ctx.db.patch(requester.id, { clerkUserId: 'seed_inbox_9' }));
    expect(await run()).toEqual({ stopped: 'seed_requester' });

    await w.t.run((ctx) => ctx.db.patch(requester.id, { clerkUserId: 'requester' }));
    expect(await run()).toMatchObject({ scanned: 2, enqueued: 1, isDone: true });
  });
});
