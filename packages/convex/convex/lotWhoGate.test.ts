import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';

/**
 * Who did what to a lot is History's to say (`audit.read`), as who pinned a body is: the card's
 * *edited by* and the person a "changed meanwhile" refusal names. Every role holding `body.read`
 * holds `audit.read` today, so the test raises `audit.read` past the moderator's to prove the server
 * asks for it.
 */

const hooks = vi.hoisted(() => ({ raised: new Set<string>() }));

vi.mock('@skating/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@skating/core')>();
  return {
    ...core,
    // `hasCapability` asks `can`, whose rule table is core's own: raised here alike.
    can: (...args: Parameters<typeof core.can>) =>
      hooks.raised.has(args[1]) ? args[0] === 'admin' : core.can(...args),
    CAPABILITIES: new Proxy(core.CAPABILITIES, {
      get(target, key, receiver) {
        const rule = Reflect.get(target, key, receiver);
        return typeof key === 'string' && hooks.raised.has(key) ? { ...rule, role: 'admin' } : rule;
      },
    }),
  };
});

afterEach(() => hooks.raised.clear());

const modules = import.meta.glob('./**/*.*s');
type T = ReturnType<typeof convexTest>;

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

async function person(t: T, subject: string, name: string) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: name,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'moderator' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seeded() {
  const t = convexTest(schema, modules);
  const mod = await person(t, 'mod', 'Mod');
  const matt = await person(t, 'matt', 'Matt Steinberg');
  const { lake, lotId } = await t.run(async (ctx) => {
    const lake = await ctx.db.insert('waterBodies', {
      name: 'Mascoma Lake',
      searchText: 'Mascoma Lake',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-72.01, 43.99],
            [-71.99, 43.99],
            [-71.99, 44.01],
            [-72.01, 44.01],
            [-72.01, 43.99],
          ],
        ],
      },
      bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
      centroid: { lat: 44, lng: -72 },
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    });
    const lotId = await ctx.db.insert('parkingAreas', {
      coord: { lat: 44.0105, lng: -72 },
      source: 'osm',
      status: 'visible',
      amenities: [],
      createdAt: Date.now(),
    });
    await ctx.db.insert('parkingAreaBodies', {
      parkingAreaId: lotId,
      waterBodyId: lake,
      inferred: false,
      createdAt: Date.now(),
    });
    return { lake, lotId };
  });
  return { t, mod, matt, lake, lotId };
}

describe('who changed a lot', () => {
  test('is named only to a viewer who reads History', async () => {
    const { mod, matt, lake, lotId } = await seeded();
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    if (card === null) throw new Error('missing');
    await matt.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: lotId,
      coord: card.coord,
      name: 'North lot',
      amenities: [],
      waterBodyIds: [lake],
      expected: card.expected,
    });
    const edit = (name: string) =>
      mod.as
        .mutation(api.accessPoints.setOfficialParking, {
          parkingAreaId: lotId,
          coord: card.coord,
          name,
          amenities: [],
          waterBodyIds: [lake],
          expected: card.expected,
        })
        .catch((err) => err);
    // With History: the card and the refusal name Matt.
    expect((await edit('South lot')).data).toMatchObject({
      code: 'changed_meanwhile',
      by: 'Matt Steinberg',
    });
    const named = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    expect(named?.edited?.by?.displayName).toBe('Matt Steinberg');
    // Without it: neither names anyone, and the refusal never calls a person the machine.
    hooks.raised.add('audit.read');
    const refused = (await edit('South lot')).data as Record<string, unknown>;
    expect(refused.code).toBe('changed_meanwhile');
    expect(refused.by).toBeUndefined();
    expect(refused.machine).toBeUndefined();
    const unnamed = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    expect(unnamed?.name).toBe('North lot');
    expect(unnamed?.edited).toBeNull();
  });
});
