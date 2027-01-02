/**
 * **Hiding a launch and putting it back** (D761): the hide is a row of its own, so taking it away again
 * brings back what was there. `launchNames.test.ts` holds everybody's answers to that; this holds staff's.
 */

import { destinationPoint, type LatLng } from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { writeAudit } from './lib/audit';
import { SUPPRESSION_ROWS_READ, SUPPRESSION_UNCHECKED } from './putIns';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
type T = ReturnType<typeof convexTest>;

const T0 = Date.UTC(2027, 0, 1, 12);
const MIDDLE = { lat: 44, lng: -72 };
const HALF = 0.05;
/** Along the lake's south shore, in meters east of its middle. */
const shore = (east: number): LatLng =>
  destinationPoint({ lat: MIDDLE.lat - HALF, lng: MIDDLE.lng }, 90, east);

const NOTIFICATIONS = {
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

async function person(t: T, subject: string, role: 'member' | 'moderator' = 'member') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: NOTIFICATIONS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active',
      createdAt: T0,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function world() {
  const t = convexTest(schema, modules);
  const [w, s, e, n] = [MIDDLE.lng - HALF, MIDDLE.lat - HALF, MIDDLE.lng + HALF, MIDDLE.lat + HALF];
  const lake = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [w, s],
            [e, s],
            [e, n],
            [w, n],
            [w, s],
          ],
        ],
      },
      bbox: { minLat: s, minLng: w, maxLat: n, maxLng: e },
      centroid: MIDDLE,
      interiorPoint: MIDDLE,
      name: 'Big Lake',
      type: 'lakePond',
      source: 'osm',
      externalId: 'way/big',
      surfaceAreaSqM: 8e7,
      states: ['NH'],
      searchText: 'Big Lake',
      dedupStatus: 'clean',
      createdAt: T0,
    }),
  );
  const mod = (await person(t, 'mod', 'moderator')).as;
  const author = (await person(t, 'author')).id;
  return {
    t,
    lake,
    mod,
    launch: (at: LatLng, over: Partial<Doc<'putIns'>> = {}) =>
      t.run((ctx) =>
        ctx.db.insert('putIns', {
          waterBodyId: lake,
          coord: at,
          source: 'osm',
          status: 'visible',
          createdAt: T0,
          ...over,
        }),
      ),
    report: (at: LatLng, skateEndTime = T0) =>
      t.run((ctx) =>
        ctx.db.insert('reports', {
          authorId: author,
          waterBodyId: lake,
          point: at,
          pointPlaced: true,
          skateEndTime,
          reportTime: skateEndTime,
          source: 'native',
          iceTypes: [],
          surfaceTags: [],
          photoIds: [],
          hazardIdsCreated: [],
          moderationStatus: 'visible',
          createdAt: skateEndTime,
          updatedAt: skateEndTime,
        }),
      ),
    staff: () => mod.query(api.putIns.forStaff, { waterBodyId: lake }),
    marks: () => t.query(api.putIns.listForBody, { waterBodyId: lake }),
    hide: (coord: LatLng, reason = 'Private land') =>
      mod.mutation(api.putIns.hide, { waterBodyId: lake, coord, reason }),
    log: async () =>
      (await mod.query(api.bodyConsole.history, { waterBodyId: lake })).entries.map((e) => ({
        said: `${e.action} ${e.targetType}`,
        reason: e.reason,
        undo: e.undo.state,
      })),
  };
}

describe('what staff are told of the launches reports tell of', () => {
  test('each has a row: its mark on the map, its name there, how many reports and the last', async () => {
    const w = await world();
    await w.launch(shore(-3_000), { name: 'Town Docks' });
    await w.report(shore(0));
    await w.report(shore(20), T0 + 1_000);
    const { reported, hidden } = await w.staff();
    const marks = await w.marks();
    expect(reported).toMatchObject([
      { mark: 1, name: 'South side launch', reportCount: 2, lastUsedAt: T0 + 1_000, covers: [] },
    ]);
    expect(reported[0]?.name).toBe(marks[1]?.called);
    expect(reported[0]?.coord).toEqual(marks[1]?.coord);
    expect(hidden).toEqual([]);
  });

  test('a lake that’s gone has none, and nobody but staff may ask', async () => {
    const w = await world();
    const skater = (await person(w.t, 'skater')).as;
    const ask = { waterBodyId: w.lake };
    await expect(skater.query(api.putIns.forStaff, ask)).rejects.toThrow();
    await expect(w.t.query(api.putIns.forStaff, ask)).rejects.toThrow();
    await w.t.run((ctx) => ctx.db.delete(w.lake));
    expect(await w.staff()).toEqual({ reported: [], covering: [], hidden: [] });
  });

  test('a hide’s reach is said before it’s made: each launch within 150 m, and none past it', async () => {
    const w = await world();
    const docks = await w.launch(shore(0), { name: 'Town Docks' });
    const ramp = await w.launch(shore(100), { name: 'State Ramp' });
    await w.launch(shore(400), { name: 'Far Beach' });
    expect((await w.staff()).covering).toEqual([
      { id: docks, covers: ['State Ramp'] },
      { id: ramp, covers: ['Town Docks'] },
    ]);
    await w.hide(shore(0));
    expect((await w.marks()).map((m) => m.name)).toEqual(['Far Beach']);
    expect(await w.staff()).toMatchObject({
      covering: [],
      hidden: [{ name: 'Town Docks', covers: ['State Ramp'], reportCount: 0, hiddenTwice: false }],
    });
  });
});

describe('a hide, and its undo', () => {
  test('from its receipt: the map is as it was, and the log has both', async () => {
    const w = await world();
    await w.report(shore(0));
    const before = await w.marks();
    const at = before[0]?.coord as LatLng;
    const { actionId, undoNeedsReason } = await w.hide(at);
    expect(undoNeedsReason).toBe(false);
    expect(await w.marks()).toEqual([]);
    expect(await w.staff()).toMatchObject({
      reported: [],
      hidden: [{ name: 'South side launch', reportCount: 1, lastUsedAt: T0 }],
    });
    // A later change to the lake doesn't take the undo away.
    await w.mod.mutation(api.waterBodies.setPublicAccess, { waterBodyId: w.lake, verdict: 'open' });
    await w.mod.mutation(api.undo.run, { actionId });
    expect(await w.marks()).toEqual(before);
    expect((await w.staff()).hidden).toEqual([]);
    expect(await w.log()).toEqual([
      { said: 'restore putIn', reason: 'Undid hide: Private land', undo: 'available' },
      expect.objectContaining({ said: 'set_public_access waterbody' }),
      { said: 'hide putIn', reason: 'Private land', undo: 'undone' },
    ]);
  });

  test('from its row, and hidden again by undoing that', async () => {
    const w = await world();
    const docks = await w.launch(shore(0), { name: 'Town Docks' });
    await w.hide(shore(0));
    const row = (await w.staff()).hidden[0]?.id as Id<'putIns'>;
    const back = await w.mod.mutation(api.putIns.unhide, { putInId: row });
    expect(back.undoNeedsReason).toBe(true);
    expect((await w.marks()).map((m) => m.id)).toEqual([docks]);
    expect((await w.log())[1]).toMatchObject({ said: 'hide putIn', undo: 'undone' });
    await expect(w.mod.mutation(api.putIns.unhide, { putInId: row })).rejects.toThrow(
      'That put-in isn’t hidden any more.',
    );
    const again = { actionId: back.actionId };
    await expect(w.mod.mutation(api.undo.run, again)).rejects.toThrow(/reason/);
    await w.mod.mutation(api.undo.run, { ...again, reason: 'It is private after all' });
    expect(await w.marks()).toEqual([]);
    expect((await w.staff()).hidden).toMatchObject([{ name: 'Town Docks' }]);
  });

  test('a spot is hidden once, so one undo brings it back', async () => {
    const w = await world();
    await w.launch(shore(0), { name: 'Town Docks' });
    await w.hide(shore(0));
    await expect(w.hide(shore(100))).rejects.toThrow('That put-in is hidden already.');
    // Two that reach each other from before that was so: each says the other holds it.
    await w.launch(shore(100), { status: 'hidden', source: 'derived' });
    const { hidden } = await w.staff();
    expect(hidden.map((h) => h.hiddenTwice)).toEqual([true, true]);
  });

  test('with more hidden than one check reads, it’s refused and not guessed', async () => {
    const w = await world();
    for (let i = 0; i < SUPPRESSION_ROWS_READ; i++)
      await w.launch(shore(50_000), { status: 'hidden', source: 'derived' });
    const { putInId } = await w.hide(shore(0));
    const { actionId } = await w.mod.mutation(api.putIns.unhide, { putInId });
    await w.launch(shore(50_000), { status: 'hidden', source: 'derived' });
    await expect(w.hide(shore(0))).rejects.toThrow(SUPPRESSION_UNCHECKED);
    await expect(
      w.mod.mutation(api.undo.run, { actionId, reason: 'It is private after all' }),
    ).rejects.toThrow(SUPPRESSION_UNCHECKED);
  });

  test('not on a lake merged into another, by a press or by an undo', async () => {
    const w = await world();
    await w.launch(shore(0), { name: 'Town Docks' });
    const { putInId } = await w.hide(shore(0));
    const { actionId } = await w.mod.mutation(api.putIns.unhide, { putInId });
    await w.t.run((ctx) => ctx.db.patch(w.lake, { dedupStatus: 'merged' }));
    await expect(w.hide(shore(0))).rejects.toThrow(/merged into another/);
    const redo = { actionId, reason: 'Private land' };
    await expect(w.mod.mutation(api.undo.run, redo)).rejects.toThrow(/merged into another/);
  });

  test('one from before its row named the launch is put back from its own row, not from History', async () => {
    const w = await world();
    const docks = await w.launch(shore(0), { name: 'Town Docks' });
    const putInId = await w.launch(shore(0), { status: 'hidden', source: 'derived' });
    await w.t.run((ctx) =>
      writeAudit(ctx, {
        action: 'hide',
        targetType: 'waterbody',
        targetId: w.lake,
        reason: 'Private land',
        metadata: { coord: shore(0), putInId },
        createdAt: T0,
      }),
    );
    const { entries } = await w.mod.query(api.bodyConsole.history, { waterBodyId: w.lake });
    expect(entries[0]).toMatchObject({
      undo: { state: 'unavailable', why: expect.stringContaining('Access tab') },
    });
    await w.mod.mutation(api.putIns.unhide, { putInId });
    expect((await w.marks()).map((m) => m.id)).toEqual([docks]);
    expect((await w.log())[0]).toMatchObject({
      said: 'restore putIn',
      reason: 'Put a hidden put-in back',
    });
  });

  test('a skater can do neither', async () => {
    const w = await world();
    const skater = (await person(w.t, 'skater')).as;
    const { putInId, actionId } = await w.hide(shore(0));
    await expect(skater.mutation(api.putIns.unhide, { putInId })).rejects.toThrow();
    await expect(skater.mutation(api.undo.run, { actionId })).rejects.toThrow();
  });
});

describe('reports from a hidden spot', () => {
  test('new ones don’t bring it back, and staff see that they came', async () => {
    const w = await world();
    await w.report(shore(0));
    await w.hide(shore(0));
    await w.report(shore(60), T0 + 5_000);
    expect(await w.marks()).toEqual([]);
    expect((await w.staff()).hidden).toMatchObject([{ reportCount: 2, lastUsedAt: T0 + 5_000 }]);
  });

  test('they belong to that hide alone', async () => {
    const w = await world();
    await w.hide(shore(0));
    await w.report(shore(220));
    const alone = await w.marks();
    expect(alone).toMatchObject([{ reportCount: 1, lastUsedAt: T0 }]);
    await w.report(shore(120), T0 + 5_000);
    expect(await w.marks()).toEqual(alone);
  });

  test('with its reports taken down, the spot is called by where it is', async () => {
    const w = await world();
    await w.hide(shore(0));
    const [spot] = (await w.staff()).hidden;
    expect(spot).toMatchObject({ name: 'South side launch', reportCount: 0, covers: [] });
    expect(spot).not.toHaveProperty('lastUsedAt');
  });
});
