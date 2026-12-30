/**
 * Pinning a town from the Names tab (B01, boards *5.4.2 Names | Pin a Town*, *| Pins | States*): the
 * pins read with who pinned each and when, the near-the-water offer (bounded, nearest first, the
 * body's own towns left out), the state search, and the write's refusal naming who moved the list.
 */

import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { ringDistanceMeters, townPrefixes } from './bodyPins';
import { syncAdminAreaCells } from './lib/cellIndex';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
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

function rect(x0: number, y0: number, x1: number, y1: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ],
    ],
  };
}

/** A loaded town, its cells indexed, and (unless `outline: false`) its light outline stored. */
async function town(
  t: T,
  name: string,
  state: string,
  externalId: string,
  polygon: Polygon,
  { outline = true, fullName }: { outline?: boolean; fullName?: string } = {},
): Promise<Id<'adminAreas'>> {
  return t.run(async (ctx) => {
    const ring = polygon.coordinates[0] ?? [];
    const xs = ring.map((p) => p[0] as number);
    const ys = ring.map((p) => p[1] as number);
    const bbox = {
      minLng: Math.min(...xs),
      maxLng: Math.max(...xs),
      minLat: Math.min(...ys),
      maxLat: Math.max(...ys),
    };
    const id = await ctx.db.insert('adminAreas', {
      name,
      level: 'town',
      state,
      externalId,
      polygon,
      bbox,
      centroid: { lat: bbox.minLat, lng: bbox.minLng },
      ...(fullName !== undefined ? { fullName } : {}),
      createdAt: NOW,
    });
    await syncAdminAreaCells(ctx, id, { bbox, level: 'town' });
    if (outline) await ctx.db.insert('adminAreaOutlines', { adminAreaId: id, ring });
    return id;
  });
}

let seq = 0;
async function person(t: T, role: 'moderator' | 'admin' | 'member' = 'admin', name?: string) {
  const n = seq++;
  const subject = `pins-${n}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: name ?? `Pins ${n}`,
      username: subject,
      dateOfBirth: Date.UTC(1990, 0, 1),
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: NOTIF_PREFS,
      reputationPoints: 0,
      role,
      status: 'active',
      createdAt: NOW,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

/** Keys of the sample towns: two near the pond, one far, one near with no outline stored. */
const NORTH_EAST = 'tiger/3602751550';
const AMENIA = 'tiger/3602701671';
const FAR = 'tiger/3602799001';
const UNMEASURED = 'tiger/3602799002';
const MILLERTON = 'tiger/3602748010';

/** A pond in Connecticut, beside the New York line — no loaded town holds its shore. */
async function seeded() {
  const t = harness();
  // ~1.4 km north-west of the pond.
  await town(t, 'North East', 'NY', NORTH_EAST, rect(-73.6, 42.01, -73.5, 42.1));
  // ~4 km west.
  await town(t, 'Amenia', 'NY', AMENIA, rect(-73.6, 41.9, -73.54, 41.98));
  // ~40 km east: past the margin.
  await town(t, 'Far Town', 'NY', FAR, rect(-73.0, 41.99, -72.95, 42.0));
  // Near, but no outline stored to measure: left out of the near list, still found by search.
  await town(t, 'Northfield', 'NY', UNMEASURED, rect(-73.48, 42.01, -73.46, 42.03), {
    outline: false,
  });
  await town(t, 'Millerton', 'NY', MILLERTON, rect(-73.53, 41.94, -73.5, 41.96), {
    fullName: 'Millerton village',
  });
  const externalId = 'way/pond-1';
  const record = {
    source: 'osm' as const,
    externalId,
    osmId: externalId,
    name: 'Rudd Pond',
    type: 'lakePond' as const,
    polygon: rect(-73.49, 41.99, -73.48, 42.0),
    bbox: { minLng: -73.49, maxLng: -73.48, minLat: 41.99, maxLat: 42.0 },
    centroid: { lat: 41.995, lng: -73.485 },
    surfaceAreaSqM: 500_000,
    states: ['NY'],
  };
  await t.mutation(internal.waterBodies.importCanonical, { bodies: [record] });
  const body = (await t.run((ctx) => ctx.db.query('waterBodies').collect())).find(
    (b) => b.externalId === externalId,
  );
  if (!body) throw new Error('not imported');
  return { t, id: body._id };
}

const newest = (t: T) =>
  t.run(async (ctx) => {
    const rows = await ctx.db.query('moderationActions').order('desc').collect();
    return rows.find((r) => r.action === 'set_moderator_towns') as Doc<'moderationActions'>;
  });

describe('a body’s pins', () => {
  test('each names its town and state, who pinned it and when; a skater can’t read them', async () => {
    const { t, id } = await seeded();
    const sarah = await person(t, 'admin', 'Sarah Lin');
    const empty = await sarah.as.query(api.bodyPins.pins, { waterBodyId: id });
    expect(empty.keys).toEqual([]);
    expect(empty.pins).toEqual([]);
    expect(empty.max).toBe(8);
    await sarah.as.mutation(api.waterBodies.setModeratorTowns, {
      waterBodyId: id,
      townKeys: [NORTH_EAST],
      expected: [],
    });
    const read = await sarah.as.query(api.bodyPins.pins, { waterBodyId: id });
    expect(read.keys).toEqual([NORTH_EAST]);
    expect(read.pins).toEqual([
      {
        key: NORTH_EAST,
        name: 'North East',
        state: 'NY',
        id: expect.any(String),
        openWater: false,
        pinnedAt: expect.any(Number),
        pinnedBy: { userId: sarah.id, username: expect.any(String), displayName: 'Sarah Lin' },
      },
    ]);
    // Who pinned it comes with their photo.
    await t.run((ctx) => ctx.db.patch(sarah.id, { profileImageUrl: 'https://img.test/sarah' }));
    expect(
      (await sarah.as.query(api.bodyPins.pins, { waterBodyId: id })).pins[0]?.pinnedBy,
    ).toMatchObject({ profileImageUrl: 'https://img.test/sarah' });
    expect(read.pins[0]?.pinnedAt).toBeGreaterThanOrEqual(NOW);
    expect(read.states).toContain('NY');
    // The history line's names: what went in, as the facts named it at the write.
    const row = await newest(t);
    expect(row.metadata).toMatchObject({
      added: [{ key: NORTH_EAST, name: 'North East' }],
      removed: [],
    });
    // A pin the next write keeps keeps its first adder.
    vi.setSystemTime(NOW + 60_000);
    await sarah.as.mutation(api.waterBodies.setModeratorTowns, {
      waterBodyId: id,
      townKeys: [NORTH_EAST, AMENIA],
      expected: [NORTH_EAST],
    });
    const two = await sarah.as.query(api.bodyPins.pins, { waterBodyId: id });
    expect(two.pins.map((p) => p.name)).toEqual(['North East', 'Amenia']);
    expect(two.pins[0]?.pinnedAt).toBe(read.pins[0]?.pinnedAt);
    expect(two.pins[1]?.pinnedAt).toBeGreaterThanOrEqual(NOW + 60_000);
    // Unpinning names what came out.
    await sarah.as.mutation(api.waterBodies.setModeratorTowns, {
      waterBodyId: id,
      townKeys: [AMENIA],
      expected: [NORTH_EAST, AMENIA],
      reason: 'The shoreline is in Connecticut',
    });
    expect((await newest(t)).metadata).toMatchObject({
      added: [],
      removed: [{ key: NORTH_EAST, name: 'North East' }],
    });
    const skater = await person(t, 'member');
    await expect(skater.as.query(api.bodyPins.pins, { waterBodyId: id })).rejects.toThrow();
  });

  test('a list that moved is refused naming who moved it, with the list as it stands', async () => {
    const { t, id } = await seeded();
    const sarah = await person(t, 'admin', 'Sarah Lin');
    const me = await person(t, 'admin');
    await sarah.as.mutation(api.waterBodies.setModeratorTowns, {
      waterBodyId: id,
      townKeys: [NORTH_EAST],
      expected: [],
    });
    const refused = await me.as
      .mutation(api.waterBodies.setModeratorTowns, {
        waterBodyId: id,
        townKeys: [AMENIA],
        expected: [],
      })
      .catch((err) => err);
    expect(refused.data).toMatchObject({
      code: 'list_changed',
      current: [NORTH_EAST],
      by: 'Sarah Lin',
    });
  });
});

describe('towns near the water', () => {
  test('the measured towns within the margin, nearest first, the pinned ones left out', async () => {
    const { t, id } = await seeded();
    const admin = await person(t);
    const near = await admin.as.query(api.bodyPins.townsNear, { waterBodyId: id });
    expect(near.capped).toBe(false);
    expect(near.towns.map((x) => x.name)).toEqual(['North East', 'Millerton (village)', 'Amenia']);
    const [first] = near.towns;
    expect(first?.state).toBe('NY');
    expect(first?.meters).toBeGreaterThan(1_000);
    expect(first?.meters).toBeLessThan(2_000);
    await admin.as.mutation(api.waterBodies.setModeratorTowns, {
      waterBodyId: id,
      townKeys: [NORTH_EAST],
      expected: [],
    });
    const after = await admin.as.query(api.bodyPins.townsNear, { waterBodyId: id });
    expect(after.towns.map((x) => x.key)).not.toContain(NORTH_EAST);
  });

  test('distance is zero where the outlines touch, and measured both ways', () => {
    const shore = rect(0, 0, 0.01, 0.01);
    expect(
      ringDistanceMeters(shore, [
        [0.005, 0.005],
        [0.02, 0.005],
        [0.02, 0.02],
        [0.005, 0.005],
      ]),
    ).toBe(0);
    // The town's vertex sits inside the shore's square: zero from the town's side.
    expect(
      ringDistanceMeters(rect(0, 0, 1, 1), [
        [0.5, 0.5],
        [3, 0.5],
        [3, 3],
        [0.5, 0.5],
      ]),
    ).toBe(0);
    const apart = ringDistanceMeters(shore, [
      [0.02, 0],
      [0.03, 0],
      [0.03, 0.01],
      [0.02, 0],
    ]);
    expect(apart).toBeGreaterThan(1_000);
    expect(apart).toBeLessThan(1_200);
  });
});

describe('finding a town', () => {
  test('by the start of its name in the states named, open water never offered', async () => {
    const { t } = await seeded();
    const admin = await person(t);
    const found = await admin.as.query(api.bodyPins.findTowns, { search: 'north', states: ['NY'] });
    expect(found.towns.map((x) => x.name)).toEqual(['North East', 'Northfield']);
    expect(found.towns[0]?.meters).toBeNull();
    // Every word's first letter, as the names are stored, whatever case it was typed in.
    for (const search of ['north east', 'NORTH EAST', 'North e']) {
      const words = await admin.as.query(api.bodyPins.findTowns, { search, states: ['NY'] });
      expect(words.towns.map((x) => x.name)).toEqual(['North East']);
    }
    expect(
      (await admin.as.query(api.bodyPins.findTowns, { search: '  ', states: ['NY'] })).towns,
    ).toEqual([]);
    expect(
      (await admin.as.query(api.bodyPins.findTowns, { search: 'north', states: ['VT', 'bad'] }))
        .towns,
    ).toEqual([]);
    await town(t, 'County subdivisions not defined', 'NY', 'tiger/3602700000', rect(0, 0, 1, 1));
    const water = await admin.as.query(api.bodyPins.findTowns, {
      search: 'County',
      states: ['NY'],
    });
    expect(water.towns).toEqual([]);
  });

  test('a typed name is read as typed and with every word capitalized', () => {
    expect(townPrefixes('north')).toEqual(['North']);
    expect(townPrefixes('north hero')).toEqual(['North hero', 'North Hero']);
    expect(townPrefixes('Isle la')).toEqual(['Isle la', 'Isle La']);
    expect(townPrefixes('NORTH')).toEqual(['NORTH', 'North']);
    expect(townPrefixes('sault-ste')).toEqual(['Sault-ste', 'Sault-Ste']);
  });

  test('past ten matches says so', async () => {
    const { t } = await seeded();
    const admin = await person(t);
    for (let i = 0; i < 11; i++) {
      await town(
        t,
        `Nassau ${i}`,
        'NY',
        `tiger/36027888${String(i).padStart(2, '0')}`,
        rect(0, 0, 1, 1),
        {
          outline: false,
        },
      );
    }
    const found = await admin.as.query(api.bodyPins.findTowns, {
      search: 'Nassau',
      states: ['NY'],
    });
    expect(found.towns).toHaveLength(10);
    expect(found.capped).toBe(true);
  });
});

describe('bounded in bytes', () => {
  const HEAVY = 'x'.repeat(900_000);

  test('who pinned reads its rows to a weight, and a pin past them reads as unknown', async () => {
    const { t, id } = await seeded();
    const sarah = await person(t, 'admin', 'Sarah Lin');
    await sarah.as.mutation(api.waterBodies.setModeratorTowns, {
      waterBodyId: id,
      townKeys: [NORTH_EAST],
      expected: [],
    });
    // Eighteen later pin writes that weigh near a document each (an old row's uncapped reason):
    // read whole, they'd pass the 16 MiB a query may read.
    for (let i = 1; i <= 18; i++) {
      await t.run((ctx) =>
        ctx.db.insert('moderationActions', {
          action: 'set_moderator_towns',
          targetType: 'waterbody',
          targetId: id,
          actorId: sarah.id,
          reason: HEAVY,
          metadata: {
            moderatorTownKeys: [NORTH_EAST],
            prev: { moderatorTownKeys: [NORTH_EAST] },
          },
          createdAt: NOW + i * 60_000,
        }),
      );
    }
    const read = await sarah.as.query(api.bodyPins.pins, { waterBodyId: id });
    expect(read.pins.map((p) => p.key)).toEqual([NORTH_EAST]);
    expect(read.pins[0]?.pinnedAt).toBeNull();
    expect(read.pins[0]?.pinnedBy).toBeNull();
  });

  test('a town search stops before a range its rows could carry past the read limit', async () => {
    const { t } = await seeded();
    const admin = await person(t);
    // Town rows carry their boundaries, uncapped: eleven near a document each in two states.
    for (const [state, prefix] of [
      ['NY', '36'],
      ['VT', '50'],
    ] as const) {
      for (let i = 0; i < 11; i++) {
        await town(
          t,
          `Heavy ${i}`,
          state,
          `tiger/${prefix}027777${String(i).padStart(2, '0')}`,
          rect(0, 0, 1, 1),
          { outline: false, fullName: HEAVY },
        );
      }
    }
    const found = await admin.as.query(api.bodyPins.findTowns, {
      search: 'Heavy',
      states: ['NY', 'VT'],
    });
    expect(found.capped).toBe(true);
    expect(found.towns).toHaveLength(10);
  });
});
