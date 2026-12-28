/**
 * The Access tab's lot card (B01, boards *5.4.4 Access | Edit a Lot*, *| Remove a Lot*): its read,
 * an edit's compare-and-set and its exact *Serves*, a lot taken off the map — hidden, its links and
 * walks gone, its alerts off every body — an import that leaves it off, and the undo that puts every
 * link and walk back.
 */

import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { MAX_LOT_PUT_INS, sameLotState } from './accessPoints';
import { undoState } from './lib/undo';
import schema from './schema';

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

async function person(t: T, subject: string, role: 'member' | 'moderator' = 'moderator') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject === 'matt' ? 'Matt Steinberg' : subject,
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
  return { id, as: t.withIdentity({ subject }) };
}

function square(lat: number, lng: number, half = 0.01) {
  return {
    type: 'Polygon' as const,
    coordinates: [
      [
        [lng - half, lat - half],
        [lng + half, lat - half],
        [lng + half, lat + half],
        [lng - half, lat + half],
        [lng - half, lat - half],
      ],
    ],
  };
}

/** A square lake, inserted and then canonically imported so an import's body lookup finds it. */
async function body(t: T, name: string, lat: number) {
  const half = 0.01;
  const externalId = `way/${name.replace(/\s+/g, '-')}`;
  const row = {
    name,
    type: 'lakePond' as const,
    source: 'osm' as const,
    externalId,
    osmId: externalId,
    polygon: square(lat, -72, half),
    bbox: { minLat: lat - half, minLng: -72 - half, maxLat: lat + half, maxLng: -72 + half },
    centroid: { lat, lng: -72 },
    surfaceAreaSqM: 1e6,
    states: ['VT'],
  };
  const id = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      ...row,
      searchText: name,
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  );
  await t.mutation(internal.waterBodies.importCanonical, { bodies: [row] });
  return id;
}

/** Two lakes a lot serves (one asserted, one guessed), two put-ins walking from it, one alert. */
async function seeded() {
  const t = convexTest(schema, modules);
  const mod = await person(t, 'mod');
  const matt = await person(t, 'matt');
  const kate = await person(t, 'kate', 'member');
  const a = await body(t, 'Mascoma Lake', 44);
  const b = await body(t, 'Crystal Lake', 44.1);
  const lotId = await t.run(async (ctx) => {
    const lot = await ctx.db.insert('parkingAreas', {
      coord: { lat: 44.0105, lng: -72 },
      source: 'osm',
      status: 'visible',
      amenities: ['boat_ramp'],
      externalId: 'way/lot-1',
      createdAt: Date.now(),
    });
    await ctx.db.insert('parkingAreaBodies', {
      parkingAreaId: lot,
      waterBodyId: a,
      inferred: false,
      createdAt: Date.now(),
    });
    await ctx.db.insert('parkingAreaBodies', {
      parkingAreaId: lot,
      waterBodyId: b,
      inferred: true,
      createdAt: Date.now(),
    });
    return lot;
  });
  const putIns = await t.run(async (ctx) => {
    const one = await ctx.db.insert('putIns', {
      waterBodyId: a,
      coord: { lat: 44.0101, lng: -72 },
      name: 'Town Beach',
      source: 'osm',
      status: 'visible',
      parkingAreaId: lotId,
      approachMeters: 32,
      approachRouted: true,
      approachPath: [
        { lat: 44.0105, lng: -72 },
        { lat: 44.0101, lng: -72 },
      ],
      createdAt: Date.now(),
    });
    const two = await ctx.db.insert('putIns', {
      waterBodyId: b,
      coord: { lat: 44.0901, lng: -72 },
      source: 'osm',
      status: 'visible',
      parkingAreaId: lotId,
      approachMeters: 140,
      approachRouted: false,
      // Some 8.8 km from the lot in a straight line: a trailhead a moderator asserted (D144).
      approachKindOverride: 'hike_in',
      createdAt: Date.now(),
    });
    return [one, two] as const;
  });
  const alertId = await t.run((ctx) =>
    ctx.db.insert('accessAlerts', {
      targetType: 'parking_area' as const,
      parkingAreaId: lotId,
      waterBodyId: a,
      reason: 'not_plowed' as const,
      kind: 'blocker' as const,
      createdByUserId: kate.id,
      createdAt: Date.now(),
      expiresAt: Date.now() + 86_400_000,
      season: 2026,
      status: 'active' as const,
      confirmCount: 0,
      denyCount: 0,
    }),
  );
  return { t, mod, matt, kate, a, b, lotId, putIns, alertId };
}

/** The undo as `who` would be offered it on `row`, read where one row is in view. */
function offerOf(t: T, who: Id<'profiles'>, row: Doc<'moderationActions'>) {
  return t.run(async (ctx) => {
    const me = await ctx.db.get(who);
    const fresh = await ctx.db.get(row._id);
    if (!me || !fresh) throw new Error('missing');
    return undoState(ctx, me, fresh, 'one');
  });
}

async function newestOn(t: T, targetId: string): Promise<Doc<'moderationActions'>> {
  const rows = await t.run((ctx) => ctx.db.query('moderationActions').order('desc').collect());
  const row = rows.find((r) => r.targetId === targetId);
  if (!row) throw new Error(`no audit row on ${targetId}`);
  return row;
}

describe('the lot card', () => {
  test('reads the lot, the bodies it serves, its put-ins and its live alerts with their authors', async () => {
    const { t, mod, a, b, lotId, putIns } = await seeded();
    await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: a });
    await t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId: b });
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    expect(card?.source).toBe('osm');
    expect(card?.name).toBeNull();
    expect(card?.bodies.map((x) => [x.name, x.inferred])).toEqual([
      ['Mascoma Lake', false],
      ['Crystal Lake', true],
    ]);
    expect(card?.putIns.map((p) => [p.id, p.walkMeters, p.atLeast])).toEqual([
      [putIns[0], 32, false],
      [putIns[1], 140, true],
    ]);
    expect(card?.putIns[1]?.bodyName).toBe('Crystal Lake');
    expect(card?.alerts).toHaveLength(1);
    expect(card?.alerts[0]?.author?.displayName).toBe('kate');
    expect(card?.edited).toBeNull();
    expect(card?.expected.waterBodyIds).toEqual([a, b].sort());
    // A lot that is gone reads `null`; a skater can't read the card.
    const gone = await t.run(async (ctx) => {
      const id = await ctx.db.insert('parkingAreas', {
        coord: { lat: 0, lng: 0 },
        source: 'osm',
        status: 'visible',
        amenities: [],
        createdAt: 0,
      });
      await ctx.db.delete(id);
      return id;
    });
    expect(await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: gone })).toBeNull();
    const skater = t.withIdentity({ subject: 'kate' });
    await expect(
      skater.query(api.accessPoints.lotCard, { parkingAreaId: lotId }),
    ).rejects.toThrow();
  });

  test('an edit names who changed the lot when it moved, and makes it official', async () => {
    const { t, mod, matt, a, b, lotId } = await seeded();
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    if (card === null) throw new Error('missing');
    // Matt edits first; the moderator's edit, built on the old lot, is refused naming him.
    await matt.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: lotId,
      coord: card.coord,
      name: 'North lot',
      amenities: ['boat_ramp'],
      waterBodyIds: [a],
      expected: card.expected,
    });
    const refused = await mod.as
      .mutation(api.accessPoints.setOfficialParking, {
        parkingAreaId: lotId,
        coord: card.coord,
        name: 'South lot',
        amenities: [],
        waterBodyIds: [a],
        expected: card.expected,
      })
      .catch((err) => err);
    expect(refused.data).toMatchObject({ code: 'changed_meanwhile', by: 'Matt Steinberg' });
    const after = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    expect(after?.name).toBe('North lot');
    expect(after?.source).toBe('official');
    expect(after?.edited?.by?.displayName).toBe('Matt Steinberg');
    // Without `exact`, the guessed link to the lake not named stays.
    expect(after?.bodies.map((x) => x.id).sort()).toEqual([a, b].sort());
    // With `exact`, taking a lake out stops the lot serving it, guess or not.
    await mod.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: lotId,
      coord: card.coord,
      name: 'North lot',
      amenities: ['boat_ramp'],
      waterBodyIds: [a],
      exact: true,
      expected: after?.expected,
    });
    const narrowed = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    expect(narrowed?.bodies.map((x) => x.id)).toEqual([a]);
    // Its undo puts the guessed link back, a guess again.
    const edit = await newestOn(t, lotId);
    await mod.as.mutation(api.undo.run, { actionId: edit._id });
    const back = await t.run((ctx) =>
      ctx.db
        .query('parkingAreaBodies')
        .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', lotId))
        .collect(),
    );
    expect(back.map((l) => [l.waterBodyId, l.inferred]).sort()).toEqual(
      [
        [a, false],
        [b, true],
      ].sort(),
    );
  });

  test('an import’s change mid-edit names no one, and the edit’s undo is not offered over it', async () => {
    const { t, mod, matt, a, lotId } = await seeded();
    // Matt edits the lot weeks before; the moderator opens the card after.
    await matt.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: lotId,
      coord: { lat: 44.0105, lng: -72 },
      name: 'North lot',
      amenities: ['boat_ramp'],
      waterBodyIds: [a],
    });
    const edit = await newestOn(t, lotId);
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    if (card === null) throw new Error('missing');
    expect(card.expected.asOf).toBe(edit.createdAt);
    // An import finds a pond beside the lot and guesses the lot serves it: no audit row.
    const c = await body(t, 'Little Pond', 44.02);
    await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [
        { externalId: 'way/lot-1', point: { lat: 44.0105, lng: -72 }, amenities: [], paired: true },
      ],
    });
    const refused = await mod.as
      .mutation(api.accessPoints.setOfficialParking, {
        parkingAreaId: lotId,
        coord: card.coord,
        name: 'South lot',
        amenities: [],
        waterBodyIds: [a],
        exact: true,
        expected: card.expected,
      })
      .catch((err) => err);
    // The machine's change: Matt, who edited weeks ago, is not named.
    expect(refused.data).toMatchObject({ code: 'changed_meanwhile', machine: true });
    expect(refused.data.by).toBeUndefined();
    // Matt's edit's undo would compare against the lot it left, which the import changed: not offered.
    const why = 'This lot changed since that edit, so undo can’t put it back. Edit it by hand.';
    expect(await offerOf(t, mod.id, edit)).toEqual({ state: 'unavailable', why });
    await expect(mod.as.mutation(api.undo.run, { actionId: edit._id })).rejects.toThrow();
    const links = await t.run((ctx) =>
      ctx.db
        .query('parkingAreaBodies')
        .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', lotId))
        .collect(),
    );
    expect(links.map((l) => l.waterBodyId)).toContain(c);
  });

  test('the card reads a lot’s links as its edit compares them, past fifty', async () => {
    const { t, mod, lotId } = await seeded();
    await t.run(async (ctx) => {
      const any = await ctx.db.query('waterBodies').first();
      if (any === null) throw new Error('missing');
      for (let i = 0; i < 53; i++) {
        const { _id, _creationTime, ...row } = any;
        const id = await ctx.db.insert('waterBodies', { ...row, name: `Pond ${i}` });
        await ctx.db.insert('parkingAreaBodies', {
          parkingAreaId: lotId,
          waterBodyId: id,
          inferred: true,
          createdAt: Date.now(),
        });
      }
    });
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    expect(card?.expected.waterBodyIds).toHaveLength(55);
    expect(card?.bodiesCapped).toBe(false);
    // Built on what the card read, the compare matches: taking five bodies out saves.
    const saved = await mod.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: lotId,
      coord: { lat: 44.0105, lng: -72 },
      amenities: [],
      waterBodyIds: (card?.expected.waterBodyIds ?? []).slice(0, 50),
      exact: true,
      expected: card?.expected,
    });
    expect(saved).toBe(lotId);
    const after = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    expect(after?.expected.waterBodyIds).toHaveLength(50);
    // The edit's undo checks its links one past the bound: past it, refused, never compared short.
    const edit = await newestOn(t, lotId);
    expect(await offerOf(t, mod.id, edit)).toMatchObject({ state: 'available' });
    await t.run(async (ctx) => {
      const any = await ctx.db.query('waterBodies').first();
      if (any === null) throw new Error('missing');
      for (let i = 0; i < 15; i++) {
        const { _id, _creationTime, ...row } = any;
        const id = await ctx.db.insert('waterBodies', { ...row, name: `Bay ${i}` });
        await ctx.db.insert('parkingAreaBodies', {
          parkingAreaId: lotId,
          waterBodyId: id,
          inferred: true,
          createdAt: Date.now(),
        });
      }
    });
    expect(await offerOf(t, mod.id, edit)).toEqual({
      state: 'unavailable',
      why: 'This lot serves more bodies than undo can check. Edit it by hand.',
    });
    // Past what the card reads, it says the lot serves more than it lists.
    const past = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    expect(past?.bodies).toHaveLength(64);
    expect(past?.bodiesCapped).toBe(true);
  });

  test('says when a lot has more live alerts than the card lists', async () => {
    const { t, mod, lotId, alertId } = await seeded();
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    expect(card?.alertsCapped).toBe(false);
    await t.run(async (ctx) => {
      const one = await ctx.db.get(alertId);
      if (one === null) throw new Error('missing');
      const { _id, _creationTime, ...row } = one;
      for (let i = 0; i < 50; i++) await ctx.db.insert('accessAlerts', row);
    });
    const more = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    expect(more?.alerts).toHaveLength(50);
    expect(more?.alertsCapped).toBe(true);
  });

  test('reads within the transaction’s bytes however much its put-ins and people weigh', async () => {
    const { t, mod, a, lotId } = await seeded();
    const HEAVY = 'x'.repeat(900_000);
    // Put-ins whose OSM names weigh near a document each, and alerts by people who do too: read
    // whole, they'd pass the 16 MiB a query may read.
    for (let i = 0; i < 6; i++) {
      await t.run((ctx) =>
        ctx.db.insert('putIns', {
          waterBodyId: a,
          coord: { lat: 44.0102, lng: -72 },
          name: HEAVY,
          source: 'osm',
          status: 'visible',
          parkingAreaId: lotId,
          createdAt: Date.now(),
        }),
      );
    }
    for (let i = 0; i < 16; i++) {
      const author = await t.run((ctx) =>
        ctx.db.insert('profiles', {
          clerkUserId: `heavy-${i}`,
          displayName: HEAVY,
          username: `heavy-${i}`,
          driveTimePrefMinutes: 60,
          profileVisibility: 'public' as const,
          notificationPrefs: NOTIF_PREFS,
          dateOfBirth: Date.UTC(1990, 0, 1),
          reputationPoints: 0,
          role: 'member' as const,
          status: 'active' as const,
          createdAt: Date.now(),
        }),
      );
      await t.run((ctx) =>
        ctx.db.insert('accessAlerts', {
          targetType: 'parking_area' as const,
          parkingAreaId: lotId,
          waterBodyId: a,
          reason: 'not_plowed' as const,
          kind: 'blocker' as const,
          createdByUserId: author,
          createdAt: Date.now(),
          expiresAt: Date.now() + 86_400_000,
          season: 2026,
          status: 'active' as const,
          confirmCount: 0,
          denyCount: 0,
        }),
      );
    }
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    // The put-ins stop at their bytes and say so; the light ones first in the index came in whole.
    expect(card?.putInsCapped).toBe(true);
    expect(card?.putIns.length).toBeLessThan(8);
    expect(card?.putIns[0]?.name).toBe('Town Beach');
    // Every alert is listed; the authors past the read limit read as not on record.
    expect(card?.alerts).toHaveLength(17);
    const named = card?.alerts.filter((x) => x.author !== null).length ?? 0;
    expect(named).toBeGreaterThan(0);
    expect(named).toBeLessThan(17);
  });

  test('two lot states compare by value, amenities and bodies in any order', () => {
    const base = {
      name: null,
      amenities: ['trail', 'toilets'],
      capacity: null,
      fee: null,
      waterBodyIds: ['b', 'a'] as unknown as Id<'waterBodies'>[],
    };
    expect(
      sameLotState(base, {
        ...base,
        amenities: ['toilets', 'trail'],
        waterBodyIds: ['a', 'b'] as unknown as Id<'waterBodies'>[],
      }),
    ).toBe(true);
    expect(sameLotState(base, { ...base, capacity: 3 })).toBe(false);
    expect(sameLotState(base, { ...base, name: 'x' })).toBe(false);
  });

  test('records a lot plowed in winter, and its undo takes the amenity back off', async () => {
    const { t, mod, a, b, lotId } = await seeded();
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    if (card === null) throw new Error('missing');
    await mod.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: lotId,
      coord: card.coord,
      amenities: ['boat_ramp', 'plowed_in_winter'],
      waterBodyIds: [a, b],
      exact: true,
      expected: card.expected,
    });
    const after = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    expect(after?.amenities).toEqual(['boat_ramp', 'plowed_in_winter']);
    expect(after?.expected.amenities).toEqual(['boat_ramp', 'plowed_in_winter']);
    await mod.as.mutation(api.undo.run, { actionId: (await newestOn(t, lotId))._id });
    const back = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    expect(back?.amenities).toEqual(['boat_ramp']);
    // Any other word is still refused by the validator.
    await expect(
      mod.as.mutation(api.accessPoints.setOfficialParking, {
        parkingAreaId: lotId,
        coord: card.coord,
        amenities: ['plowed_ice' as 'plowed_in_winter'],
        waterBodyIds: [a],
      }),
    ).rejects.toThrow();
  });
});

describe('a lot taken off the map', () => {
  test('is hidden with its links and walks gone, its alert off every body, its row in both bodies’ History', async () => {
    const { t, mod, a, b, lotId, putIns, alertId } = await seeded();
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    await expect(
      mod.as.mutation(api.accessPoints.removeLot, { parkingAreaId: lotId, reason: '  ' }),
    ).rejects.toThrow(/Say why/);
    const answer = await mod.as.mutation(api.accessPoints.removeLot, {
      parkingAreaId: lotId,
      reason: 'The lot was sold',
      expected: card?.expected,
    });
    expect(answer.putIns).toBe(2);
    const lot = await t.run((ctx) => ctx.db.get(lotId));
    expect(lot?.status).toBe('hidden');
    const links = await t.run((ctx) =>
      ctx.db
        .query('parkingAreaBodies')
        .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', lotId))
        .collect(),
    );
    expect(links).toEqual([]);
    for (const id of putIns) {
      const p = await t.run((ctx) => ctx.db.get(id));
      expect(p?.parkingAreaId).toBeUndefined();
      expect(p?.approachMeters).toBeUndefined();
      expect(p?.approachPath).toBeUndefined();
    }
    // Off the skater's map: no lot, and its alert annotates neither lake; the alert itself stays.
    for (const waterBodyId of [a, b]) {
      const access = await t.query(api.accessPoints.accessForBody, { waterBodyId });
      expect(access.parking).toEqual([]);
      expect(access.alerts.map((x) => x.id)).not.toContain(alertId);
      const history = await mod.as.query(api.bodyConsole.history, { waterBodyId });
      expect(history.entries.some((e) => e.action === 'remove' && e.targetId === lotId)).toBe(true);
    }
    expect((await t.run((ctx) => ctx.db.get(alertId)))?.status).toBe('active');
    // Already off: refused; a skater can't remove one.
    await expect(
      mod.as.mutation(api.accessPoints.removeLot, { parkingAreaId: lotId, reason: 'again' }),
    ).rejects.toThrow(/already off the map/);
    // An edit of a removed lot is refused.
    await expect(
      mod.as.mutation(api.accessPoints.setOfficialParking, {
        parkingAreaId: lotId,
        coord: { lat: 44.0105, lng: -72 },
        amenities: [],
        waterBodyIds: [a],
      }),
    ).rejects.toThrow(/removed from the map/);
  });

  test('an import holds back a new id at its spot, and only within the hide radius', async () => {
    const { t, mod, lotId } = await seeded();
    await mod.as.mutation(api.accessPoints.removeLot, { parkingAreaId: lotId, reason: 'sold' });
    const result = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [
        // The same lot, the catalog's id changed: some 60 m from where it was.
        {
          externalId: 'way/lot-renumbered',
          point: { lat: 44.011, lng: -72 },
          amenities: [],
          paired: true,
        },
        // Another lot across the water, 400 m off: a lot of its own.
        {
          externalId: 'way/lot-across',
          point: { lat: 44.0141, lng: -72 },
          amenities: [],
          paired: true,
        },
      ],
    });
    expect(result.removedHeld).toBe(1);
    expect(result.created).toBe(1);
    expect(result.notes.map((n) => n.key)).toContain('way/lot-renumbered');
    const lots = await t.run((ctx) => ctx.db.query('parkingAreas').collect());
    expect(lots.map((l) => l.externalId).sort()).toEqual(['way/lot-1', 'way/lot-across']);
  });

  test('an import finds it again and leaves it off, its paired launch with no walk', async () => {
    const { t, mod, lotId } = await seeded();
    await mod.as.mutation(api.accessPoints.removeLot, { parkingAreaId: lotId, reason: 'sold' });
    const result = await t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [
        {
          externalId: 'way/lot-1',
          point: { lat: 44.0105, lng: -72 },
          name: 'Back again',
          amenities: [],
          paired: true,
        },
      ],
    });
    expect(result.removedHeld).toBe(1);
    const lot = await t.run((ctx) => ctx.db.get(lotId));
    expect(lot?.status).toBe('hidden');
    expect(lot?.name).toBeUndefined();
    const putIn = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [
        {
          externalId: 'node/new-launch',
          name: 'New launch',
          point: { lat: 44.0101, lng: -72.001 },
          parkingExternalId: 'way/lot-1',
          approachMeters: 50,
          approachRouted: true,
        },
      ],
    });
    expect(putIn.notes.some((n) => /removed from the map/.test(n.reason))).toBe(true);
    const launched = await t.run((ctx) =>
      ctx.db
        .query('putIns')
        .withIndex('by_external_id', (q) => q.eq('externalId', 'node/new-launch'))
        .unique(),
    );
    expect(launched?.parkingAreaId).toBeUndefined();
    expect(launched?.approachMeters).toBeUndefined();
  });

  test('its undo puts every link and walk back, and undoing that takes it off again', async () => {
    const { t, mod, a, b, lotId, putIns, alertId } = await seeded();
    await mod.as.mutation(api.accessPoints.removeLot, { parkingAreaId: lotId, reason: 'sold' });
    const removal = await newestOn(t, lotId);
    const offer = (row: Doc<'moderationActions'>) =>
      t.run(async (ctx) => {
        const me = await ctx.db.get(mod.id);
        const fresh = await ctx.db.get(row._id);
        if (!me || !fresh) throw new Error('missing');
        return undoState(ctx, me, fresh, 'one');
      });
    expect(await offer(removal)).toEqual({ state: 'available', needsReason: false });
    await mod.as.mutation(api.undo.run, { actionId: removal._id });
    expect((await t.run((ctx) => ctx.db.get(lotId)))?.status).toBe('visible');
    const links = await t.run((ctx) =>
      ctx.db
        .query('parkingAreaBodies')
        .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', lotId))
        .collect(),
    );
    expect(links.map((l) => [l.waterBodyId, l.inferred]).sort()).toEqual(
      [
        [a, false],
        [b, true],
      ].sort(),
    );
    const one = await t.run((ctx) => ctx.db.get(putIns[0]));
    expect(one?.parkingAreaId).toBe(lotId);
    expect(one?.approachMeters).toBe(32);
    expect(one?.approachRouted).toBe(true);
    expect(one?.approachPath).toHaveLength(2);
    const two = await t.run((ctx) => ctx.db.get(putIns[1]));
    expect(two?.approachMeters).toBe(140);
    expect(two?.approachRouted).toBe(false);
    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId: a });
    expect(access.alerts.map((x) => x.id)).toContain(alertId);
    // The restore's undo takes it off again, and asks why.
    const restore = await newestOn(t, lotId);
    expect(restore.action).toBe('restore');
    expect(await offer(restore)).toEqual({ state: 'available', needsReason: true });
    await mod.as.mutation(api.undo.run, { actionId: restore._id, reason: 'it was right' });
    expect((await t.run((ctx) => ctx.db.get(lotId)))?.status).toBe('hidden');
  });

  test('its row and its undo’s show on a body it doesn’t serve whose put-in it walked from', async () => {
    const { t, mod, lotId, putIns } = await seeded();
    // A launch on a third body, linked to this lot by hand: the lot doesn't serve that body.
    const c = await body(t, 'Goose Pond', 44.2);
    await t.run((ctx) => ctx.db.patch(putIns[1], { waterBodyId: c }));
    const shows = async (actionId: Id<'moderationActions'>) =>
      (await mod.as.query(api.bodyConsole.history, { waterBodyId: c })).entries.some(
        (e) => e.id === actionId,
      );
    await mod.as.mutation(api.accessPoints.removeLot, { parkingAreaId: lotId, reason: 'sold' });
    const removal = await newestOn(t, lotId);
    expect(await shows(removal._id)).toBe(true);
    await mod.as.mutation(api.undo.run, { actionId: removal._id });
    const restore = await newestOn(t, lotId);
    expect(restore.action).toBe('restore');
    expect((await t.run((ctx) => ctx.db.get(putIns[1])))?.parkingAreaId).toBe(lotId);
    expect(await shows(restore._id)).toBe(true);
  });

  test('a put-in linked elsewhere meanwhile keeps its new lot when the old one comes back', async () => {
    const { t, mod, a, lotId, putIns } = await seeded();
    await mod.as.mutation(api.accessPoints.removeLot, { parkingAreaId: lotId, reason: 'sold' });
    const removal = await newestOn(t, lotId);
    const other = await mod.as.mutation(api.accessPoints.setOfficialParking, {
      coord: { lat: 44.0102, lng: -72.002 },
      amenities: [],
      waterBodyIds: [a],
    });
    await mod.as.mutation(api.accessPoints.setPutInAccess, {
      putInId: putIns[0],
      parkingAreaId: other,
    });
    await mod.as.mutation(api.undo.run, { actionId: removal._id });
    expect((await t.run((ctx) => ctx.db.get(putIns[0])))?.parkingAreaId).toBe(other);
    expect((await t.run((ctx) => ctx.db.get(putIns[1])))?.parkingAreaId).toBe(lotId);
  });

  test('its undo is refused whole while a put-in’s walk would come back past the hike-in line unasserted', async () => {
    const { t, mod, lotId, putIns } = await seeded();
    await mod.as.mutation(api.accessPoints.removeLot, { parkingAreaId: lotId, reason: 'sold' });
    const removal = await newestOn(t, lotId);
    // The far put-in's hike-in taken off while it had no lot: allowed, there's no walk to gate.
    await mod.as.mutation(api.accessPoints.setPutInAccess, {
      putInId: putIns[1],
      clearApproachOverride: true,
    });
    // The offer and the write give one answer.
    expect(await offerOf(t, mod.id, removal)).toEqual({
      state: 'unavailable',
      why: 'One put-in this lot served is now over 1,600 m from it in a straight line, so its walk can’t come back unless marked a hike-in. Mark it a hike-in first, then undo again.',
    });
    await expect(mod.as.mutation(api.undo.run, { actionId: removal._id })).rejects.toThrow(
      'One put-in this lot served is now over 1,600 m from it in a straight line, so its walk can’t come back unless marked a hike-in. Mark it a hike-in first, then undo again.',
    );
    // Nothing written: the lot still off, no links, the near put-in still with no lot.
    expect((await t.run((ctx) => ctx.db.get(lotId)))?.status).toBe('hidden');
    const links = await t.run((ctx) =>
      ctx.db
        .query('parkingAreaBodies')
        .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', lotId))
        .collect(),
    );
    expect(links).toEqual([]);
    expect((await t.run((ctx) => ctx.db.get(putIns[0])))?.parkingAreaId).toBeUndefined();
    // Asserted again, the undo is offered and goes through, and both walks come back.
    await mod.as.mutation(api.accessPoints.setPutInAccess, {
      putInId: putIns[1],
      approachKindOverride: 'hike_in',
    });
    expect(await offerOf(t, mod.id, removal)).toEqual({ state: 'available', needsReason: false });
    await mod.as.mutation(api.undo.run, { actionId: removal._id });
    expect((await t.run((ctx) => ctx.db.get(lotId)))?.status).toBe('visible');
    expect((await t.run((ctx) => ctx.db.get(putIns[0])))?.approachMeters).toBe(32);
    expect((await t.run((ctx) => ctx.db.get(putIns[1])))?.approachMeters).toBe(140);
  });

  test('a put-in moved past the line since the removal counts too, and the refusal counts them all', async () => {
    const { t, mod, lotId, putIns } = await seeded();
    await mod.as.mutation(api.accessPoints.removeLot, { parkingAreaId: lotId, reason: 'sold' });
    const removal = await newestOn(t, lotId);
    // The near put-in moved some 2.2 km off; the far one's hike-in taken off.
    await t.run((ctx) => ctx.db.patch(putIns[0], { coord: { lat: 44.0305, lng: -72 } }));
    await mod.as.mutation(api.accessPoints.setPutInAccess, {
      putInId: putIns[1],
      clearApproachOverride: true,
    });
    expect(await offerOf(t, mod.id, removal)).toEqual({
      state: 'unavailable',
      why: '2 put-ins this lot served are now over 1,600 m from it in a straight line, so their walks can’t come back unless marked a hike-in. Mark them hike-ins first, then undo again.',
    });
    await expect(mod.as.mutation(api.undo.run, { actionId: removal._id })).rejects.toThrow(
      '2 put-ins this lot served are now over 1,600 m from it in a straight line, so their walks can’t come back unless marked a hike-in. Mark them hike-ins first, then undo again.',
    );
    expect((await t.run((ctx) => ctx.db.get(lotId)))?.status).toBe('hidden');
  });

  test('a put-in moved inside the line since the removal gets a fresh walk, never the kept path', async () => {
    const { t, mod, lotId, putIns } = await seeded();
    await mod.as.mutation(api.accessPoints.removeLot, { parkingAreaId: lotId, reason: 'sold' });
    const removal = await newestOn(t, lotId);
    // Town Beach moved some 330 m along the shore; still well inside the hike-in line.
    await t.run((ctx) => ctx.db.patch(putIns[0], { coord: { lat: 44.0135, lng: -72 } }));
    await mod.as.mutation(api.undo.run, { actionId: removal._id });
    const moved = await t.run((ctx) => ctx.db.get(putIns[0]));
    expect(moved?.parkingAreaId).toBe(lotId);
    expect(moved?.approachRouted).toBe(false);
    expect(moved?.approachPath).toBeUndefined();
    expect(moved?.approachMeters).toBeGreaterThan(0);
    expect(moved?.approachMeters).not.toBe(32);
    expect(moved?.approachLinkId).toEqual(expect.any(String));
    // Routed again in the background, from the lot to where the put-in is now.
    const routed = await t.run((ctx) =>
      ctx.db.system
        .query('_scheduled_functions')
        .collect()
        .then((rows) => rows.filter((r) => r.name.includes('routeLinkedApproach'))),
    );
    expect(routed.map((r) => (r.args[0] as { putInId: string }).putInId)).toEqual([putIns[0]]);
    // The one that stayed has its walk back exactly.
    const stayed = await t.run((ctx) => ctx.db.get(putIns[1]));
    expect(stayed?.approachMeters).toBe(140);
  });

  test('a removed lot links no put-in, by hand or by an undo of an unlink', async () => {
    const { t, mod, a, lotId } = await seeded();
    // A launch that walked from the lot, unlinked by hand before the lot came off.
    const launch = await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: a,
        coord: { lat: 44.0103, lng: -72.001 },
        source: 'osm',
        status: 'visible',
        createdAt: Date.now(),
      }),
    );
    await mod.as.mutation(api.accessPoints.setPutInAccess, {
      putInId: launch,
      parkingAreaId: lotId,
    });
    await mod.as.mutation(api.accessPoints.setPutInAccess, { putInId: launch, clearParking: true });
    const unlink = await newestOn(t, launch);
    await mod.as.mutation(api.accessPoints.removeLot, { parkingAreaId: lotId, reason: 'sold' });
    const why = 'The lot it was linked to was removed from the map, so undo can’t link it again.';
    expect(await offerOf(t, mod.id, unlink)).toEqual({ state: 'unavailable', why });
    await expect(mod.as.mutation(api.undo.run, { actionId: unlink._id })).rejects.toThrow(why);
    await expect(
      mod.as.mutation(api.accessPoints.setPutInAccess, { putInId: launch, parkingAreaId: lotId }),
    ).rejects.toThrow('That lot was removed from the map.');
    expect((await t.run((ctx) => ctx.db.get(launch)))?.parkingAreaId).toBeUndefined();
  });

  test('a removal built on a lot that moved is refused, naming who moved it', async () => {
    const { mod, matt, a, lotId } = await seeded();
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    await matt.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: lotId,
      coord: { lat: 44.0105, lng: -72 },
      name: 'Renamed',
      amenities: ['boat_ramp'],
      waterBodyIds: [a],
    });
    const refused = await mod.as
      .mutation(api.accessPoints.removeLot, {
        parkingAreaId: lotId,
        reason: 'sold',
        expected: card?.expected,
      })
      .catch((err) => err);
    expect(refused.data).toMatchObject({ code: 'changed_meanwhile', by: 'Matt Steinberg' });
  });
});

/** The harness as `seeded` types it, with the schema's indexes. */
type Seeded = Awaited<ReturnType<typeof seeded>>['t'];

describe('a link a staffer took off a lot', () => {
  const lotImport = (t: Seeded) =>
    t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [{ externalId: 'way/lot-1', point: { lat: 44.0105, lng: -72 }, amenities: [] }],
    });
  const holds = (t: Seeded) => t.run((ctx) => ctx.db.query('lotLinkHolds').collect());
  const linkTo = (t: Seeded, lotId: Id<'parkingAreas'>, body: Id<'waterBodies'>) =>
    t.run((ctx) =>
      ctx.db
        .query('parkingAreaBodies')
        .withIndex('by_parking_area_water_body', (q) =>
          q.eq('parkingAreaId', lotId).eq('waterBodyId', body),
        )
        .unique(),
    );

  test('to a body stays off through every import, until its undo puts it back', async () => {
    const { t, mod, a, b, lotId, putIns } = await seeded();
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    // Mascoma (within the import's reach) taken off on Serves; Crystal kept.
    await mod.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: lotId,
      coord: { lat: 44.0105, lng: -72 },
      amenities: ['boat_ramp'],
      waterBodyIds: [b],
      exact: true,
      expected: card?.expected,
    });
    // The body held off the lot, and the put-in on it that walked from the lot (Town Beach).
    expect((await holds(t)).map((h) => [h.parkingAreaId, h.waterBodyId ?? h.putInId])).toEqual([
      [lotId, a],
      [lotId, putIns[0]],
    ]);
    const held = await lotImport(t);
    expect(held.linksHeld).toBe(1);
    expect(held.linksCreated).toBe(0);
    expect(await linkTo(t, lotId, a)).toBeNull();
    // The edit's undo links it again and clears the hold; the next import keeps it.
    await mod.as.mutation(api.undo.run, { actionId: (await newestOn(t, lotId))._id });
    expect(await linkTo(t, lotId, a)).not.toBeNull();
    expect(await holds(t)).toEqual([]);
    const kept = await lotImport(t);
    expect(kept.linksHeld).toBe(0);
    expect(await linkTo(t, lotId, a)).not.toBeNull();
  });

  test('a staffer linking it again by hand clears the hold too', async () => {
    const { t, mod, a, b, lotId, putIns } = await seeded();
    const save = async (waterBodyIds: Id<'waterBodies'>[]) => {
      const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
      await mod.as.mutation(api.accessPoints.setOfficialParking, {
        parkingAreaId: lotId,
        coord: { lat: 44.0105, lng: -72 },
        amenities: ['boat_ramp'],
        waterBodyIds,
        exact: true,
        expected: card?.expected,
      });
    };
    await save([b]);
    expect(await holds(t)).toHaveLength(2);
    // The body linked again by hand releases its hold; the put-in it unlinked stays off until a
    // staffer links that too (or undoes the edit).
    await save([a, b]);
    expect((await holds(t)).map((h) => h.putInId)).toEqual([putIns[0]]);
  });

  test('to a put-in stays off through the put-in import, until its undo puts it back', async () => {
    const { t, mod, a, lotId } = await seeded();
    const launch = await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: a,
        coord: { lat: 44.0101, lng: -72.001 },
        name: 'Boat launch',
        source: 'osm',
        status: 'visible',
        externalId: 'node/launch-1',
        parkingAreaId: lotId,
        approachMeters: 60,
        approachRouted: true,
        createdAt: Date.now(),
      }),
    );
    await mod.as.mutation(api.accessPoints.setPutInAccess, { putInId: launch, clearParking: true });
    expect((await holds(t)).map((h) => [h.parkingAreaId, h.putInId])).toEqual([[lotId, launch]]);
    const putInImport = () =>
      t.mutation(internal.accessPoints.matchAndImportPutIns, {
        putIns: [
          {
            externalId: 'node/launch-1',
            name: 'Boat launch',
            point: { lat: 44.0101, lng: -72.001 },
            parkingExternalId: 'way/lot-1',
            approachMeters: 60,
            approachRouted: true,
          },
        ],
      });
    const held = await putInImport();
    expect(held.parkingHeld).toBe(1);
    const after = await t.run((ctx) => ctx.db.get(launch));
    expect(after?.parkingAreaId).toBeUndefined();
    expect(after?.approachMeters).toBeUndefined();
    // Undo the unlink: linked again, the hold gone, and the import pairs them as before.
    await mod.as.mutation(api.undo.run, { actionId: (await newestOn(t, launch))._id });
    expect((await t.run((ctx) => ctx.db.get(launch)))?.parkingAreaId).toBe(lotId);
    expect(await holds(t)).toEqual([]);
    const paired = await putInImport();
    expect(paired.parkingHeld).toBe(0);
    expect(paired.parkingLinked).toBe(1);
    expect((await t.run((ctx) => ctx.db.get(launch)))?.approachMeters).toBe(60);
  });
});

describe('a body taken out of a lot’s Serves', () => {
  /** The moderator's exact edit keeping only `a`: `b` comes out of the lot's *Serves*. */
  async function takeOutB(s: Awaited<ReturnType<typeof seeded>>) {
    const card = await s.mod.as.query(api.accessPoints.lotCard, { parkingAreaId: s.lotId });
    if (card === null) throw new Error('missing');
    await s.mod.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: s.lotId,
      coord: card.coord,
      amenities: ['boat_ramp'],
      waterBodyIds: [s.a],
      exact: true,
      expected: card.expected,
    });
    return newestOn(s.t, s.lotId);
  }
  const holdsOn = (s: Awaited<ReturnType<typeof seeded>>) =>
    s.t.run((ctx) => ctx.db.query('lotLinkHolds').collect());

  test('unlinks that body’s put-ins from the lot, their walks with them, and the import leaves them off', async () => {
    const s = await seeded();
    const { t, a, b, lotId, putIns } = s;
    await t.run((ctx) => ctx.db.patch(putIns[1], { externalId: 'node/far-launch' }));
    const edit = await takeOutB(s);
    expect((edit.metadata as { putInIds?: unknown }).putInIds).toEqual([putIns[1]]);
    // The put-in on the body taken out has no lot and no walk; the one on the body kept keeps both.
    const far = await t.run((ctx) => ctx.db.get(putIns[1]));
    expect(far?.parkingAreaId).toBeUndefined();
    expect(far?.approachMeters).toBeUndefined();
    expect(far?.approachKindOverride).toBe('hike_in');
    const near = await t.run((ctx) => ctx.db.get(putIns[0]));
    expect(near?.parkingAreaId).toBe(lotId);
    expect(near?.approachMeters).toBe(32);
    // The skater's access for the body taken out offers no lot and no walk from it.
    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId: b });
    expect(access.parking).toEqual([]);
    const kept = await t.query(api.accessPoints.accessForBody, { waterBodyId: a });
    expect(kept.parking.map((p) => p.id)).toContain(lotId);
    // Held for the imports: the body off the lot, and the put-in off it.
    expect(
      (await holdsOn(s)).map((h) => [h.waterBodyId ?? null, h.putInId ?? null]).sort(),
    ).toEqual(
      [
        [b, null],
        [null, putIns[1]],
      ].sort(),
    );
    const again = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [
        {
          externalId: 'node/far-launch',
          point: { lat: 44.0901, lng: -72 },
          parkingExternalId: 'way/lot-1',
          approachMeters: 140,
          approachRouted: false,
        },
      ],
    });
    expect(again.parkingHeld).toBe(1);
    expect((await t.run((ctx) => ctx.db.get(putIns[1])))?.parkingAreaId).toBeUndefined();
  });

  test('shows in the History of the body taken out as well as the one kept, and so does its undo', async () => {
    const s = await seeded();
    const { t, mod, a, b } = s;
    const edit = await takeOutB(s);
    const shows = async (waterBodyId: Id<'waterBodies'>, actionId: Id<'moderationActions'>) =>
      (await mod.as.query(api.bodyConsole.history, { waterBodyId })).entries.some(
        (e) => e.id === actionId,
      );
    expect(await shows(a, edit._id)).toBe(true);
    expect(await shows(b, edit._id)).toBe(true);
    // Who on the body taken out names the moderator who took it out.
    const links = await t.run((ctx) =>
      ctx.db
        .query('auditBodyLinks')
        .withIndex('by_action', (q) => q.eq('actionId', edit._id))
        .collect(),
    );
    expect(links.map((l) => [l.waterBodyId, l.actor]).sort()).toEqual(
      [
        [a, mod.id],
        [b, mod.id],
      ].sort(),
    );
    await mod.as.mutation(api.undo.run, { actionId: edit._id });
    const undo = await newestOn(t, s.lotId);
    expect(await shows(a, undo._id)).toBe(true);
    expect(await shows(b, undo._id)).toBe(true);
  });

  test('a new put-in on that body imported later is left off the lot too, with no walk from it', async () => {
    const s = await seeded();
    const { t, b, lotId } = s;
    await takeOutB(s);
    const imported = await t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [
        {
          externalId: 'node/new-launch',
          name: 'New launch',
          point: { lat: 44.0902, lng: -72 },
          parkingExternalId: 'way/lot-1',
          approachMeters: 150,
          approachRouted: true,
        },
      ],
    });
    expect(imported.parkingHeld).toBe(1);
    expect(imported.parkingLinked).toBe(0);
    const launch = await t.run((ctx) =>
      ctx.db
        .query('putIns')
        .withIndex('by_external_id', (q) => q.eq('externalId', 'node/new-launch'))
        .unique(),
    );
    expect(launch?.waterBodyId).toBe(b);
    expect(launch?.parkingAreaId).toBeUndefined();
    expect(launch?.approachMeters).toBeUndefined();
    // The skater's access for that body still offers no lot.
    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId: b });
    expect(access.parking.map((p) => p.id)).not.toContain(lotId);
  });

  test('its undo gives each walk back exactly, links the body again and releases the holds', async () => {
    const s = await seeded();
    const { t, mod, b, lotId, putIns } = s;
    const edit = await takeOutB(s);
    expect(await offerOf(t, mod.id, edit)).toEqual({ state: 'available', needsReason: false });
    await mod.as.mutation(api.undo.run, { actionId: edit._id });
    const far = await t.run((ctx) => ctx.db.get(putIns[1]));
    expect(far?.parkingAreaId).toBe(lotId);
    expect(far?.approachMeters).toBe(140);
    expect(far?.approachRouted).toBe(false);
    const access = await t.query(api.accessPoints.accessForBody, { waterBodyId: b });
    expect(access.parking.map((p) => p.id)).toContain(lotId);
    expect(await holdsOn(s)).toEqual([]);
  });

  test('its undo is refused whole while a put-in’s walk would come back past the hike-in line unasserted', async () => {
    const s = await seeded();
    const { t, mod, b, lotId, putIns } = s;
    const edit = await takeOutB(s);
    // The far put-in's hike-in taken off while it has no lot: its walk would come back 8.8 km long.
    await mod.as.mutation(api.accessPoints.setPutInAccess, {
      putInId: putIns[1],
      clearApproachOverride: true,
    });
    const why =
      'One put-in this lot served is now over 1,600 m from it in a straight line, so its walk can’t come back unless marked a hike-in. Mark it a hike-in first, then undo again.';
    expect(await offerOf(t, mod.id, edit)).toEqual({ state: 'unavailable', why });
    await expect(mod.as.mutation(api.undo.run, { actionId: edit._id })).rejects.toThrow(why);
    // Nothing written: the body still off the lot, the put-in still with no lot.
    const links = await t.run((ctx) =>
      ctx.db
        .query('parkingAreaBodies')
        .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', lotId))
        .collect(),
    );
    expect(links.map((l) => l.waterBodyId)).not.toContain(b);
    expect((await t.run((ctx) => ctx.db.get(putIns[1])))?.parkingAreaId).toBeUndefined();
  });

  test('an edit that added a body offers no undo its write would refuse past the put-in bound', async () => {
    const s = await seeded();
    const { t, mod, a, b, lotId } = s;
    const c = await body(t, 'Pond C', 44.2);
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    await mod.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: lotId,
      coord: { lat: 44.0105, lng: -72 },
      amenities: ['boat_ramp'],
      waterBodyIds: [a, b, c],
      exact: true,
      expected: card?.expected,
    });
    const edit = await newestOn(t, lotId);
    const addPutIns = (n: number) =>
      t.run(async (ctx) => {
        for (let i = 0; i < n; i++) {
          await ctx.db.insert('putIns', {
            waterBodyId: a,
            coord: { lat: 44.0101, lng: -72 },
            source: 'osm',
            status: 'visible',
            parkingAreaId: lotId,
            createdAt: Date.now(),
          });
        }
      });
    // Two put-ins walk from the lot already; at the bound the undo is offered.
    await addPutIns(MAX_LOT_PUT_INS - 2);
    expect(await offerOf(t, mod.id, edit)).toEqual({ state: 'available', needsReason: false });
    // One past it: the offer says what the write would, and the write agrees.
    await addPutIns(1);
    const why = `More than ${MAX_LOT_PUT_INS} put-ins use that lot, too many to unlink here.`;
    expect(await offerOf(t, mod.id, edit)).toEqual({ state: 'unavailable', why });
    await expect(mod.as.mutation(api.undo.run, { actionId: edit._id })).rejects.toThrow(why);
  });

  test('is refused whole past the put-ins a lot unlinks at once, as a removal is', async () => {
    const s = await seeded();
    const { t, mod, a, b, lotId } = s;
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_LOT_PUT_INS; i++) {
        await ctx.db.insert('putIns', {
          waterBodyId: a,
          coord: { lat: 44.0101, lng: -72 },
          source: 'osm',
          status: 'visible',
          parkingAreaId: lotId,
          createdAt: Date.now(),
        });
      }
    });
    await expect(takeOutB(s)).rejects.toThrow(
      `More than ${MAX_LOT_PUT_INS} put-ins use that lot, too many to unlink here.`,
    );
    const links = await t.run((ctx) =>
      ctx.db
        .query('parkingAreaBodies')
        .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', lotId))
        .collect(),
    );
    expect(links.map((l) => l.waterBodyId).sort()).toEqual([a, b].sort());
    // An edit that takes no body out reads no put-in, and goes through.
    const card = await mod.as.query(api.accessPoints.lotCard, { parkingAreaId: lotId });
    await mod.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: lotId,
      coord: { lat: 44.0105, lng: -72 },
      name: 'North lot',
      amenities: ['boat_ramp'],
      waterBodyIds: [a, b],
      exact: true,
      expected: card?.expected,
    });
    expect((await t.run((ctx) => ctx.db.get(lotId)))?.name).toBe('North lot');
  });
});

describe('a lot moved', () => {
  type S = Awaited<ReturnType<typeof seeded>>;
  /** Where the lot really is: some 55 m east of where the import put it. */
  const NEW_SPOT = { lat: 44.0105, lng: -71.9993 };

  /** The lot card's *Move*: every field as it stands, and the new spot. */
  async function move(s: S, coord: { lat: number; lng: number }, who = s.mod) {
    const card = await who.as.query(api.accessPoints.lotCard, { parkingAreaId: s.lotId });
    if (card === null) throw new Error('missing');
    await who.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: s.lotId,
      coord,
      amenities: ['boat_ramp'],
      waterBodyIds: [s.a, s.b],
      exact: true,
      expected: card.expected,
    });
    return newestOn(s.t, s.lotId);
  }
  const putInOf = (s: S, id: Id<'putIns'>) => s.t.run((ctx) => ctx.db.get(id));
  const routes = (s: S) =>
    s.t.run(async (ctx) =>
      (await ctx.db.system.query('_scheduled_functions').collect()).filter((r) =>
        r.name.includes('routeLinkedApproach'),
      ),
    );

  test('measures every walk from it again, and its undo gives each back exactly', async () => {
    const s = await seeded();
    const before = await Promise.all(s.putIns.map((id) => putInOf(s, id)));
    const row = await move(s, NEW_SPOT);
    const lot = await s.t.run((ctx) => ctx.db.get(s.lotId));
    expect(lot?.coord).toEqual(NEW_SPOT);
    expect(lot?.source).toBe('official');
    expect(lot?.movedAt).toEqual(expect.any(Number));
    const [one, two] = await Promise.all(s.putIns.map((id) => putInOf(s, id)));
    // A straight line from the new spot, flagged, never the line drawn from the old one.
    expect(one?.approachMeters).toBeGreaterThan(60);
    expect(one?.approachMeters).toBeLessThan(80);
    expect(one?.approachRouted).toBe(false);
    expect(one?.approachPath).toBeUndefined();
    expect(two?.approachMeters).toBeGreaterThan(8_000);
    // Each is routed in the background, one after the other.
    const asked = await routes(s);
    expect(asked.map((r) => (r.args[0] as { putInId: string }).putInId)).toEqual([...s.putIns]);
    expect((asked[1]?.scheduledTime ?? 0) - (asked[0]?.scheduledTime ?? 0)).toBeGreaterThanOrEqual(
      1_900,
    );

    expect(await offerOf(s.t, s.mod.id, row)).toEqual({ state: 'available', needsReason: false });
    await s.mod.as.mutation(api.undo.run, { actionId: row._id });
    const back = await s.t.run((ctx) => ctx.db.get(s.lotId));
    expect(back?.coord).toEqual({ lat: 44.0105, lng: -72 });
    expect(back?.source).toBe('osm');
    expect(back?.movedAt).toBeUndefined();
    expect(await Promise.all(s.putIns.map((id) => putInOf(s, id)))).toEqual(before);
    // The walk the move asked for finds its link gone, so its answer never lands.
    expect(
      await s.t.query(internal.accessPoints.linkedPair, {
        putInId: s.putIns[0],
        parkingAreaId: s.lotId,
        linkId: one?.approachLinkId ?? 'none',
      }),
    ).toBeNull();
    // Undoing that undo moves it out again, each walk as the move had left it.
    await s.mod.as.mutation(api.undo.run, { actionId: (await newestOn(s.t, s.lotId))._id });
    expect((await s.t.run((ctx) => ctx.db.get(s.lotId)))?.coord).toEqual(NEW_SPOT);
    expect(await putInOf(s, s.putIns[0])).toEqual(one);
  });

  test('an undo measures afresh for a put-in that moved or joined the lot since', async () => {
    const s = await seeded();
    const row = await move(s, NEW_SPOT);
    await s.t.run((ctx) => ctx.db.patch(s.putIns[0], { coord: { lat: 44.0101, lng: -72.002 } }));
    const joined = await s.mod.as.mutation(api.putIns.setOfficial, {
      waterBodyId: s.a,
      coord: { lat: 44.01, lng: -72.001 },
    });
    await s.mod.as.mutation(api.accessPoints.setPutInAccess, {
      putInId: joined,
      parkingAreaId: s.lotId,
    });
    await s.mod.as.mutation(api.undo.run, { actionId: row._id });
    const moved = await putInOf(s, s.putIns[0]);
    expect(moved?.approachRouted).toBe(false);
    expect(moved?.approachMeters).toBeGreaterThan(150);
    expect(moved?.approachPath).toBeUndefined();
    expect((await putInOf(s, joined))?.approachMeters).toBeLessThan(110);
    expect((await putInOf(s, s.putIns[1]))?.approachMeters).toBe(140);
  });

  test('an edit that leaves it where it is leaves the walks alone', async () => {
    const s = await seeded();
    await move(s, { lat: 44.0105, lng: -72 });
    expect((await putInOf(s, s.putIns[0]))?.approachPath).toHaveLength(2);
    expect((await s.t.run((ctx) => ctx.db.get(s.lotId)))?.movedAt).toBeUndefined();
    expect(await routes(s)).toEqual([]);
  });

  test('an edit built on where it used to be is refused, and so is the first move’s undo after a second', async () => {
    const s = await seeded();
    const stale = await s.mod.as.query(api.accessPoints.lotCard, { parkingAreaId: s.lotId });
    if (stale === null) throw new Error('missing');
    const first = await move(s, NEW_SPOT, s.matt);
    // Saving a name on the old card would have put the lot back where it was.
    const refused = await s.mod.as
      .mutation(api.accessPoints.setOfficialParking, {
        parkingAreaId: s.lotId,
        coord: stale.coord,
        name: 'Ramp lot',
        amenities: ['boat_ramp'],
        waterBodyIds: [s.a, s.b],
        exact: true,
        expected: stale.expected,
      })
      .catch((err) => err);
    expect(refused.data).toMatchObject({ code: 'changed_meanwhile', by: 'Matt Steinberg' });
    expect((await s.t.run((ctx) => ctx.db.get(s.lotId)))?.coord).toEqual(NEW_SPOT);
    await move(s, { lat: 44.0106, lng: -71.9994 });
    expect((await offerOf(s.t, s.mod.id, first)).state).not.toBe('available');
  });

  test('is refused past the hike-in line until the put-in is marked one', async () => {
    const s = await seeded();
    const far = { lat: 44.0101, lng: -71.97 };
    await expect(move(s, far)).rejects.toThrow(/m from Town Beach in a straight line/);
    expect((await s.t.run((ctx) => ctx.db.get(s.lotId)))?.coord.lng).toBe(-72);
    expect((await putInOf(s, s.putIns[0]))?.approachMeters).toBe(32);
    // Marked, it moves; the lake's own chip is worked out again from the longer walk.
    await s.mod.as.mutation(api.accessPoints.setPutInAccess, {
      putInId: s.putIns[0],
      approachKindOverride: 'hike_in',
    });
    const row = await move(s, far);
    expect((await putInOf(s, s.putIns[0]))?.approachMeters).toBeGreaterThan(2_000);
    // A put-in linked out there since stands in the way of moving it back, and the offer says so.
    const c = await body(s.t, 'Far Pond', 44.0101 + 0.02);
    const linkOutThere = () =>
      s.t.run((ctx) =>
        ctx.db.insert('putIns', {
          waterBodyId: c,
          coord: { lat: 44.0201, lng: -71.97 },
          source: 'official',
          status: 'visible',
          parkingAreaId: s.lotId,
          approachMeters: 1_100,
          createdAt: Date.now(),
        }),
      );
    await linkOutThere();
    expect(await offerOf(s.t, s.mod.id, row)).toMatchObject({
      state: 'unavailable',
      why: expect.stringMatching(/from a put-in it serves in a straight line/),
    });
    await linkOutThere();
    expect(await offerOf(s.t, s.mod.id, row)).toMatchObject({
      why: expect.stringMatching(/2 put-ins it serves .* Mark them hike-ins/),
    });
  });

  test('the next import leaves its spot and its walks, and measures a new launch from where it stands', async () => {
    const s = await seeded();
    await s.t.run((ctx) => ctx.db.patch(s.putIns[0], { externalId: 'node/town-beach' }));
    await move(s, NEW_SPOT);
    const walked = await putInOf(s, s.putIns[0]);
    await s.t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [
        {
          externalId: 'way/lot-1',
          point: { lat: 44.0105, lng: -72 },
          amenities: [],
          paired: true,
        },
      ],
    });
    expect((await s.t.run((ctx) => ctx.db.get(s.lotId)))?.coord).toEqual(NEW_SPOT);
    const launch = (externalId: string, lng: number) => ({
      externalId,
      point: { lat: 44.0101, lng },
      parkingExternalId: 'way/lot-1',
      // Measured from OpenStreetMap's spot, as the loader measures every walk.
      approachMeters: 33,
      approachRouted: true,
    });
    await s.t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [launch('node/town-beach', -72), launch('node/new-launch', -72.001)],
    });
    const kept = await putInOf(s, s.putIns[0]);
    expect(kept?.approachMeters).not.toBe(33);
    // The import set the launch itself on the shore, so its walk is measured to there.
    expect(kept?.parkingAreaId).toBe(s.lotId);
    expect(kept?.approachRouted).toBe(false);
    expect(walked?.approachMeters).toBeGreaterThan(33);
    const again = await putInOf(s, s.putIns[0]);
    await s.t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [launch('node/town-beach', -72)],
    });
    // Nothing moved since: the same walk, under the same link, so one still being routed lands.
    expect(await putInOf(s, s.putIns[0])).toMatchObject({
      approachMeters: again?.approachMeters,
      approachLinkId: again?.approachLinkId,
    });
    const fresh = await s.t.run((ctx) =>
      ctx.db
        .query('putIns')
        .withIndex('by_external_id', (q) => q.eq('externalId', 'node/new-launch'))
        .unique(),
    );
    expect(fresh?.parkingAreaId).toBe(s.lotId);
    expect(fresh?.approachMeters).toBeGreaterThan(100);
    expect(fresh?.approachRouted).toBe(false);
    expect((await routes(s)).map((r) => (r.args[0] as { putInId: string }).putInId)).toContain(
      fresh?._id,
    );
  });

  test('an undo routes a walk it gives back still unrouted, each in its turn', async () => {
    const s = await seeded();
    await move(s, NEW_SPOT);
    const waiting = await Promise.all(s.putIns.map((id) => putInOf(s, id)));
    // Moved again before the first routes were asked: those find their links gone and stop.
    const second = await move(s, { lat: 44.0106, lng: -71.9994 });
    const asked = (await routes(s)).length;
    await s.mod.as.mutation(api.undo.run, { actionId: second._id });
    const again = (await routes(s)).slice(asked);
    expect(again.map((r) => (r.args[0] as { linkId: string }).linkId)).toEqual(
      waiting.map((p) => p?.approachLinkId),
    );
    expect((again[1]?.scheduledTime ?? 0) - (again[0]?.scheduledTime ?? 0)).toBeGreaterThanOrEqual(
      1_900,
    );
  });

  test('a put-in a moderator hid is measured again, and never stands in the way', async () => {
    const s = await seeded();
    const far = { lat: 44.0101, lng: -71.97 };
    await s.t.run(async (ctx) => {
      const p = await ctx.db.get(s.putIns[0]);
      if (p === null) throw new Error('missing');
      await ctx.db.insert('putIns', {
        waterBodyId: p.waterBodyId,
        coord: p.coord,
        source: 'official',
        status: 'hidden',
        createdAt: Date.now(),
      });
    });
    await move(s, far);
    expect((await putInOf(s, s.putIns[0]))?.approachMeters).toBeGreaterThan(2_000);
  });

  test('an import looks for its lakes where it stands, and never pairs a launch a hike away unasked', async () => {
    const s = await seeded();
    // Its real place is beside a pond over a mile off; the pond by the old spot joins later.
    const far = { lat: 44.0505, lng: -72 };
    await s.t.run(async (ctx) => {
      for (const id of s.putIns) await ctx.db.patch(id, { approachKindOverride: 'hike_in' });
    });
    await move(s, far);
    const beside = await body(s.t, 'Where It Is', 44.05);
    const oldSpot = await body(s.t, 'Where It Was', 44.0205);
    await s.t.mutation(internal.accessPoints.matchAndImportParking, {
      lots: [
        {
          externalId: 'way/lot-1',
          point: { lat: 44.0105, lng: -72 },
          amenities: [],
          paired: true,
        },
      ],
    });
    const linked = await s.t.run((ctx) =>
      ctx.db
        .query('parkingAreaBodies')
        .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', s.lotId))
        .collect(),
    );
    expect(linked.map((l) => l.waterBodyId)).toContain(beside);
    expect(linked.map((l) => l.waterBodyId)).not.toContain(oldSpot);

    const { notes } = await s.t.mutation(internal.accessPoints.matchAndImportPutIns, {
      putIns: [
        {
          externalId: 'node/new-launch',
          point: { lat: 44.0101, lng: -72.001 },
          parkingExternalId: 'way/lot-1',
          approachMeters: 33,
          approachRouted: true,
        },
      ],
    });
    expect(notes).toContainEqual({
      key: 'node/new-launch',
      reason: expect.stringMatching(/was moved over [\d,]+ m from this launch — not linked/),
    });
    const launch = await s.t.run((ctx) =>
      ctx.db
        .query('putIns')
        .withIndex('by_external_id', (q) => q.eq('externalId', 'node/new-launch'))
        .unique(),
    );
    expect(launch).not.toBeNull();
    expect(launch?.parkingAreaId).toBeUndefined();
    expect(launch?.approachMeters).toBeUndefined();
  });

  test('an import that would pair its launch with another lot, or none, leaves it on the moved one', async () => {
    const s = await seeded();
    await s.t.run((ctx) =>
      ctx.db.patch(s.putIns[0], {
        externalId: 'node/town-beach',
        source: 'official',
      }),
    );
    await s.t.run((ctx) =>
      ctx.db.insert('parkingAreas', {
        coord: { lat: 44.0104, lng: -72 },
        source: 'osm',
        status: 'visible',
        amenities: [],
        externalId: 'way/lot-2',
        createdAt: Date.now(),
      }),
    );
    await move(s, NEW_SPOT);
    const walked = await putInOf(s, s.putIns[0]);
    const load = async (parkingExternalId?: string) => {
      const { notes } = await s.t.mutation(internal.accessPoints.matchAndImportPutIns, {
        putIns: [
          {
            externalId: 'node/town-beach',
            point: { lat: 44.0101, lng: -72 },
            ...(parkingExternalId !== undefined
              ? { parkingExternalId, approachMeters: 33, approachRouted: true }
              : {}),
          },
        ],
      });
      return notes.map((n) => n.reason);
    };
    expect(await load('way/lot-2')).toContainEqual(
      expect.stringMatching(/moved the lot it walks from — kept, not linked to way\/lot-2/),
    );
    expect(await putInOf(s, s.putIns[0])).toEqual(walked);
    expect(await load()).toContainEqual(expect.stringMatching(/kept, not unlinked/));
    expect(await putInOf(s, s.putIns[0])).toEqual(walked);
    // The launch found on another lake than it was stored on: the kept lot serves the new one too.
    const c = await body(s.t, 'Third Pond', 44.2);
    await s.t.run((ctx) => ctx.db.patch(s.putIns[0], { source: 'osm', waterBodyId: c }));
    await s.t.run(async (ctx) => {
      const links = await ctx.db
        .query('parkingAreaBodies')
        .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', s.lotId))
        .collect();
      for (const l of links) if (l.waterBodyId === s.a) await ctx.db.delete(l._id);
    });
    await load();
    expect((await putInOf(s, s.putIns[0]))?.waterBodyId).toBe(s.a);
    expect(
      await s.t.run((ctx) =>
        ctx.db
          .query('parkingAreaBodies')
          .withIndex('by_parking_area', (q) => q.eq('parkingAreaId', s.lotId))
          .collect(),
      ),
    ).toContainEqual(expect.objectContaining({ waterBodyId: s.a, inferred: true }));
  });

  test('takes a body out in the same edit: its put-ins come off, the rest are measured again', async () => {
    const s = await seeded();
    const card = await s.mod.as.query(api.accessPoints.lotCard, { parkingAreaId: s.lotId });
    if (card === null) throw new Error('missing');
    const before = await Promise.all(s.putIns.map((id) => putInOf(s, id)));
    await s.mod.as.mutation(api.accessPoints.setOfficialParking, {
      parkingAreaId: s.lotId,
      coord: NEW_SPOT,
      amenities: ['boat_ramp'],
      waterBodyIds: [s.a],
      exact: true,
      expected: card.expected,
    });
    expect((await putInOf(s, s.putIns[1]))?.parkingAreaId).toBeUndefined();
    expect((await putInOf(s, s.putIns[0]))?.approachRouted).toBe(false);
    await s.mod.as.mutation(api.undo.run, { actionId: (await newestOn(s.t, s.lotId))._id });
    expect(await Promise.all(s.putIns.map((id) => putInOf(s, id)))).toEqual(before);
  });

  test('shows in the History of a body it doesn’t serve whose put-in walks from it', async () => {
    const s = await seeded();
    const c = await body(s.t, 'Third Pond', 44.02);
    await s.t.run((ctx) => ctx.db.patch(s.putIns[1], { waterBodyId: c }));
    const row = await move(s, NEW_SPOT);
    const { entries } = await s.mod.as.query(api.bodyConsole.history, { waterBodyId: c });
    expect(entries.map((e) => e.id)).toContain(row._id);
  });

  test('is refused whole past the put-ins one move measures again', async () => {
    const s = await seeded();
    await s.t.run(async (ctx) => {
      for (let i = 0; i < MAX_LOT_PUT_INS; i++) {
        await ctx.db.insert('putIns', {
          waterBodyId: s.a,
          coord: { lat: 44.0101, lng: -72 },
          source: 'osm',
          status: 'visible',
          parkingAreaId: s.lotId,
          createdAt: Date.now(),
        });
      }
    });
    await expect(move(s, NEW_SPOT)).rejects.toThrow(/too many to measure/);
    expect((await s.t.run((ctx) => ctx.db.get(s.lotId)))?.coord.lng).toBe(-72);
  });
});
