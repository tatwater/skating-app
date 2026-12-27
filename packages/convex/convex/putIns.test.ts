import { seasonOf, seasonStartMs } from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

/**
 * D189's minimum set (A10-2: `posts.create` holds every new Report to it, and `reports.create` is
 * that path) in the two values nothing downstream reads — no corroboration, no filter, no card —
 * so a fixture stays about what its test is about.
 */
const OBSERVED = { suitability: 'experienced_only' as const, surfaceTags: ['glass' as const] };
/** A put-in pin the skater placed, at the test lake's default point (so the snapping reads the same). */
const PIN = { lat: 0.5, lng: 0.5 };

const modules = import.meta.glob('./**/*.*s');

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

async function seedUser(
  t: ReturnType<typeof convexTest>,
  subject: string,
  role: 'member' | 'moderator' | 'admin' = 'member',
) {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject });
}

const POLYGON = {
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
};

async function seedBody(t: ReturnType<typeof convexTest>, externalId = 'osm/1') {
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm',
        states: ['VT'],
        externalId,
        osmId: externalId,
        name: 'Lake Morey',
        type: 'lakePond',
        polygon: POLYGON,
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        centroid: { lat: 0.5, lng: 0.5 },
        surfaceAreaSqM: 1_000_000,
      },
    ],
  });
  const body = (await t.run((ctx) => ctx.db.query('waterBodies').collect())).find(
    (b) => b.externalId === externalId,
  );
  if (!body) throw new Error('seed failed');
  return body._id as Id<'waterBodies'>;
}

// Three hours ago, against the real clock: the freshness window (D199, A10-2) refuses an end time
// more than a week old at the write, so a fixed January date would stop posting a week later.
const SKATE_TIME = Date.now() - 3 * 3_600_000;

describe('putIns.listForBody', () => {
  test('returns [] for an unknown body', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    await t.run((ctx) => ctx.db.delete(id));
    expect(await t.query(api.putIns.listForBody, { waterBodyId: id })).toEqual([]);
  });

  test('derives a clustered marker snapped to shore from visible report points', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    // Two reports pinned at the same spot cluster into one marker.
    await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      point: PIN,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      point: PIN,
      waterBodyId: id,
      skateEndTime: SKATE_TIME + 1,
    });

    const markers = await t.query(api.putIns.listForBody, { waterBodyId: id });
    expect(markers).toHaveLength(1);
    expect(markers[0]?.source).toBe('derived');
    expect(markers[0]?.reportCount).toBe(2);
    // Snapped to the polygon boundary — one coordinate sits on an edge (0 or 1).
    const coord = markers[0]?.coord ?? { lat: 0.5, lng: 0.5 };
    const onEdge = [coord.lat, coord.lng].some((c) => Math.abs(c) < 1e-6 || Math.abs(c - 1) < 1e-6);
    expect(onEdge).toBe(true);
  });

  test('a report without a put-in pin derives no marker: its point is only the lake’s default', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    for (const at of [SKATE_TIME, SKATE_TIME + 1]) {
      await asUser.mutation(api.reports.create, { ...OBSERVED, waterBodyId: id, skateEndTime: at });
    }
    expect(await t.query(api.putIns.listForBody, { waterBodyId: id })).toEqual([]);
  });

  // The A05a trap, asserted rather than commented: put-ins derive from reports, and reports are the
  // most thoroughly season-scoped read in the app. A bound added here would narrow access points to
  // this winter's with no error and no empty state — losing exactly what the exemption protects.
  test('survives the seasonal reset — where you get on the ice is not a seasonal fact (D63)', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const reportId = await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      point: PIN,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    // Drag the report two seasons back. The lake's list and the feed stop showing it; the access
    // point it revealed does not stop being where you park.
    const twoSeasonsAgo = seasonStartMs(seasonOf(Date.now()) - 2) + 1;
    await t.run((ctx) => ctx.db.patch(reportId, { skateEndTime: twoSeasonsAgo }));

    const markers = await t.query(api.putIns.listForBody, { waterBodyId: id });
    expect(markers).toHaveLength(1);
    // …and it says how old it is instead of pretending to be last week (D62 second amendment).
    expect(markers[0]?.lastUsedAt).toBe(twoSeasonsAgo);
  });

  test('excludes reports that opted out of showPutIn (private property)', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      point: PIN,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
      showPutIn: false,
    });
    expect(await t.query(api.putIns.listForBody, { waterBodyId: id })).toEqual([]);
  });

  test('lists official markers first, then derived', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      point: PIN,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    // Official marker well away from the derived cluster's shore point.
    await asMod.mutation(api.putIns.setOfficial, {
      waterBodyId: id,
      coord: { lat: 0.9, lng: 0.1 },
    });

    const markers = await t.query(api.putIns.listForBody, { waterBodyId: id });
    expect(markers[0]?.source).toBe('official');
    expect(markers.some((m) => m.source === 'derived')).toBe(true);
  });

  test('a moderator hide suppresses a derived coord', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      point: PIN,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });

    const before = await t.query(api.putIns.listForBody, { waterBodyId: id });
    expect(before).toHaveLength(1);
    const target = before[0]?.coord ?? { lat: 0.5, lng: 0.5 };

    await asMod.mutation(api.putIns.hide, {
      waterBodyId: id,
      coord: target,
      reason: 'private access',
    });
    const after = await t.query(api.putIns.listForBody, { waterBodyId: id });
    expect(after).toEqual([]);
  });
});

/**
 * **A stored launch carries its row's id; a live cluster says it is one** (B01-3o, Greptile's P2 on
 * #144). The marker builder dropped the id from a stored `derived` row, so the old editor couldn't
 * offer *Make official* on it though `putIns.promote` accepts it; and a cluster was told from a row
 * only by a missing field.
 */
describe('which launches are stored rows', () => {
  test('a stored derived launch carries its id, and is made official in place', async () => {
    const t = convexTestWithGeo();
    const body = await seedBody(t);
    const row = await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: { lat: 0.5, lng: 0 },
        source: 'derived' as const,
        status: 'visible' as const,
        createdAt: Date.now(),
      }),
    );
    const [marker] = await t.query(api.putIns.listForBody, { waterBodyId: body });
    expect(marker).toMatchObject({ source: 'derived', id: row });
    expect(marker).not.toHaveProperty('cluster');
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await asMod.mutation(api.putIns.promote, { putInId: row });
    const rows = await t.run((ctx) => ctx.db.query('putIns').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ _id: row, source: 'official', coord: { lat: 0.5, lng: 0 } });
  });

  test('a live cluster has no row: it says so, and carries no id', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asUser = await seedUser(t, 'clerk_a');
    await asUser.mutation(api.reports.create, {
      ...OBSERVED,
      point: PIN,
      waterBodyId: id,
      skateEndTime: SKATE_TIME,
    });
    const [marker] = await t.query(api.putIns.listForBody, { waterBodyId: id });
    expect(marker).toMatchObject({ source: 'derived', cluster: true });
    expect(marker).not.toHaveProperty('id');
  });
});

describe('putIns.setOfficial / hide (auth + audit)', () => {
  test('setOfficial requires a moderator and writes an audit row', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asMember = await seedUser(t, 'clerk_member');
    await expect(
      asMember.mutation(api.putIns.setOfficial, { waterBodyId: id, coord: { lat: 0.5, lng: 0 } }),
    ).rejects.toThrow(/moderator/i);

    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await asMod.mutation(api.putIns.setOfficial, { waterBodyId: id, coord: { lat: 0.5, lng: 0 } });
    const actions = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(actions).toHaveLength(1);
    expect(actions[0]?.targetType).toBe('waterbody');
    expect(actions[0]?.action).toBe('set_put_in'); // a dedicated verb, not the misleading 'restore'
  });

  /**
   * The operator UI (A06f) can name a hand-placed launch. `osm` arrives with OSM's name and `derived`
   * is labeled by compass bearing, so `official` was the one rung that could never be named —
   * despite being the rung where somebody actually knows what the place is called.
   */
  test('setOfficial stores an operator-supplied name, and says it in the audit line', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await asMod.mutation(api.putIns.setOfficial, {
      waterBodyId: id,
      coord: { lat: 0.5, lng: 0 },
      name: '  Town Beach  ',
    });

    const rows = await t.run((ctx) => ctx.db.query('putIns').collect());
    expect(rows[0]?.name).toBe('Town Beach'); // trimmed
    const actions = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(actions[0]?.reason).toBe('Set official put-in: Town Beach');
  });

  test('a blank name stores as absent, so the compass fallback still applies', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await asMod.mutation(api.putIns.setOfficial, {
      waterBodyId: id,
      coord: { lat: 0.5, lng: 0 },
      name: '   ',
    });
    const rows = await t.run((ctx) => ctx.db.query('putIns').collect());
    expect(rows[0]?.name).toBeUndefined();
  });

  test('refuses a name long enough to be a description', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await expect(
      asMod.mutation(api.putIns.setOfficial, {
        waterBodyId: id,
        coord: { lat: 0.5, lng: 0 },
        name: 'x'.repeat(80),
      }),
    ).rejects.toThrow(/Keep the name under/);
  });

  /**
   * `official` was the only rung stored raw (A06f): `derived` clusters are snapped in `listForBody`
   * because a report's point is where somebody *skated*, and the import puts
   * `osm` launches on the shore, or a pier or beach that reaches it (D509). A put-in coord is the directions destination (D#7), and the stated reason put-ins
   * exist at all is that routing to a point on the water sends you into the middle of the lake — so a
   * hand-placed floating pin reintroduces exactly that, one lake at a time.
   */
  test('snaps a mid-water click to the shoreline before storing it', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t); // the unit square [0,1]²
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');

    // Dead center of the body — as far from any shore as this lake gets.
    await asMod.mutation(api.putIns.setOfficial, {
      waterBodyId: id,
      coord: { lat: 0.5, lng: 0.5 },
    });

    const row = (await t.run((ctx) => ctx.db.query('putIns').collect()))[0];
    // It landed on an edge of the square, not where the click was.
    const onEdge =
      Math.min(
        Math.abs((row?.coord.lat ?? 0) - 0),
        Math.abs((row?.coord.lat ?? 0) - 1),
        Math.abs((row?.coord.lng ?? 0) - 0),
        Math.abs((row?.coord.lng ?? 0) - 1),
      ) < 1e-6;
    expect(onEdge).toBe(true);
    expect(row?.coord).not.toEqual({ lat: 0.5, lng: 0.5 });
  });

  test('a click just outside the shore snaps in rather than being refused', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    // ~1 m outside the western edge — an ordinary slightly-off tap.
    await asMod.mutation(api.putIns.setOfficial, {
      waterBodyId: id,
      coord: { lat: 0.5, lng: -0.00001 },
    });
    expect(await t.run((ctx) => ctx.db.query('putIns').collect())).toHaveLength(1);
  });

  /**
   * The bound is only ever reached from *outside*: `distanceToPolygonMeters` reads 0 anywhere on the
   * water, so a mid-lake click can never trip it however big the lake. A click well inland is not a
   * missed shoreline — it is somebody marking a trailhead — and silently dragging it half a kilometer
   * onto the water would turn a mistake into a plausible wrong answer that directions would honor.
   */
  test('refuses a click far inland instead of silently relocating it', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await expect(
      asMod.mutation(api.putIns.setOfficial, {
        waterBodyId: id,
        coord: { lat: 0.5, lng: -0.05 }, // ~5.5 km west of the shore
      }),
    ).rejects.toThrow(/too far to snap/i);
    expect(await t.run((ctx) => ctx.db.query('putIns').collect())).toHaveLength(0);
  });

  test('the audit row records the snapped coord, not the raw click', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await asMod.mutation(api.putIns.setOfficial, {
      waterBodyId: id,
      coord: { lat: 0.5, lng: 0.5 },
    });
    const audit = (await t.run((ctx) => ctx.db.query('moderationActions').collect()))[0];
    const stored = (await t.run((ctx) => ctx.db.query('putIns').collect()))[0];
    const metadata = audit?.metadata as { coord?: unknown } | undefined;
    expect(metadata?.coord).toEqual(stored?.coord);
  });

  test('hide requires a non-empty reason', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await expect(
      asMod.mutation(api.putIns.hide, {
        waterBodyId: id,
        coord: { lat: 0.5, lng: 0 },
        reason: '  ',
      }),
    ).rejects.toThrow(/reason is required/i);
  });

  test('setOfficial rejects an unknown body', async () => {
    const t = convexTestWithGeo();
    const id = await seedBody(t);
    const asMod = await seedUser(t, 'clerk_mod', 'moderator');
    await t.run((ctx) => ctx.db.delete(id));
    await expect(
      asMod.mutation(api.putIns.setOfficial, { waterBodyId: id, coord: { lat: 0.5, lng: 0 } }),
    ).rejects.toThrow(/not found/i);
  });
});

describe('OSM-derived launches on the map (A06d)', () => {
  /**
   * ⚠ Caught in pre-PR review, and it would have shipped silently. `loadPutInRows` bucketed rows as
   * `official` or `derived`; an `osm` row is neither, so the **3,588 launches the access ETL imported
   * were invisible to the map's marker query** while the drawer — which reads `accessForBody`
   * directly — described them perfectly happily. The most visible artifact of the phase, missing.
   */
  test('an osm put-in renders, carrying its OSM name', async () => {
    const t = convexTest(schema, modules);
    const body = await seedBody(t);
    await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: { lat: 44.02, lng: -72 },
        name: 'Lake Fairlee Boat Ramp',
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: Date.now(),
      }),
    );

    const markers = await t.query(api.putIns.listForBody, { waterBodyId: body });
    expect(markers).toHaveLength(1);
    expect(markers[0]?.source).toBe('osm');
    expect(markers[0]?.name).toBe('Lake Fairlee Boat Ramp');
  });

  /** The ladder, on screen: an operator's pin outranks a mapped slipway. */
  test('an official marker sorts ahead of an osm one', async () => {
    const t = convexTest(schema, modules);
    const body = await seedBody(t);
    await t.run(async (ctx) => {
      await ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: { lat: 44.02, lng: -72 },
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: Date.now(),
      });
      await ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: { lat: 44.03, lng: -72 },
        name: 'The Real Landing',
        source: 'official' as const,
        status: 'visible' as const,
        createdAt: Date.now(),
      });
    });

    const markers = await t.query(api.putIns.listForBody, { waterBodyId: body });
    expect(markers.map((m) => m.source)).toEqual(['official', 'osm']);
    expect(markers[0]?.name).toBe('The Real Landing');
  });

  /** A moderator's `hide` must suppress an imported launch exactly as it suppresses any other. */
  test('a hidden coord suppresses an osm marker', async () => {
    const t = convexTest(schema, modules);
    const body = await seedBody(t);
    await t.run(async (ctx) => {
      await ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: { lat: 44.02, lng: -72 },
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: Date.now(),
      });
      await ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: { lat: 44.02, lng: -72 },
        source: 'derived' as const,
        status: 'hidden' as const,
        createdAt: Date.now(),
      });
    });

    expect(await t.query(api.putIns.listForBody, { waterBodyId: body })).toHaveLength(0);
  });
});

describe('the approach line on the map (A06e Workstream 0)', () => {
  const LINE = [
    { lat: 44.03, lng: -72.001 },
    { lat: 44.025, lng: -72.0005 },
    { lat: 44.02, lng: -72 },
  ];

  const seedLaunch = async (
    t: ReturnType<typeof convexTest>,
    body: Id<'waterBodies'>,
    over: Record<string, unknown> = {},
  ) =>
    t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: { lat: 44.02, lng: -72 },
        source: 'osm' as const,
        status: 'visible' as const,
        approachMeters: 1_240,
        approachAscentM: 96,
        approachRouted: true,
        approachPath: LINE,
        createdAt: Date.now(),
        ...over,
      }),
    );

  /** The map draws the walk from the marker it already holds — no second query for the line. */
  test('a marker carries its walk, so the map needs no extra read', async () => {
    const t = convexTest(schema, modules);
    const body = await seedBody(t);
    await seedLaunch(t, body);

    const markers = await t.query(api.putIns.listForBody, { waterBodyId: body });
    expect(markers[0]?.approachPath).toEqual(LINE);
    expect(markers[0]?.approachMeters).toBe(1_240);
    expect(markers[0]?.approachAscentM).toBe(96);
    expect(markers[0]?.id).toBeDefined();
  });

  /**
   * ⚠ The PR #43 defect, one field over. A moderator's `hide` is a **coordinate**, not a status, so
   * a suppressed launch is filtered out of the marker list — and its line has to go with it. Drawing
   * the approach from a separate query would have left a dashed trail walking to a launch the
   * moderator removed from the map.
   */
  test('a hidden launch takes its line with it', async () => {
    const t = convexTest(schema, modules);
    const body = await seedBody(t);
    await seedLaunch(t, body);
    await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: body,
        coord: { lat: 44.02, lng: -72 },
        source: 'derived' as const,
        status: 'hidden' as const,
        createdAt: Date.now(),
      }),
    );

    expect(await t.query(api.putIns.listForBody, { waterBodyId: body })).toHaveLength(0);
  });

  /** A short walk stores no line, and the marker must not invent one from the two coordinates. */
  test('a launch with no stored line reports none', async () => {
    const t = convexTest(schema, modules);
    const body = await seedBody(t);
    await seedLaunch(t, body, {
      approachMeters: 300,
      approachPath: undefined,
      approachAscentM: undefined,
    });

    const markers = await t.query(api.putIns.listForBody, { waterBodyId: body });
    expect(markers[0]?.approachMeters).toBe(300);
    expect(markers[0]?.approachPath).toBeUndefined();
  });
});
