/**
 * **B01-7c's seams, behavior-neutral for 7a's and 7b's kinds** (the T0 commit): what the seams land
 * that S6, S7 and W4 build on, held to what it does before they do.
 *
 * - **GR18**: a re-fit task is its bay's alone — a lake's sync never files, refreshes or leaves one,
 *   and its removal or merge (`leaveBodyTasks`) leaves its own tasks and not its bays'.
 * - **GR19**: a lake's sync reads its own kinds by `by_body_kind_status`, so twenty open re-fits filed
 *   before its intake question can't push that question past the sync's read (it would be filed again
 *   as a twin, and the re-fits left, on `by_body_status`).
 * - **GR23**: no task row is ever in the Place names lane — the schema refuses one, the writer files
 *   in neither new lane yet — and `listPage` / `item` route the lane to its own reads.
 * - The new lanes' counts read zero, `subArea:<id>` finds the bay's re-fit task, and the stub writes
 *   are gated as their rules gate them, then refused.
 */

import { CORPUS_TASK_FACETS, NOTIFICATION_PREF_DEFAULTS, placeNameRef } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { NO_SUCH_ORDER, NO_SUCH_TAB } from './corpusTasks';
import { corpusCan, verbCapabilities } from './lib/corpusRules';
import { placeNameCan } from './lib/corpusRules/placeNames';
import { leftPairTasksOf, PAST_PAIR_SCAN } from './lib/corpusTaskKinds/pairs';
import { CORPUS_TASK_LANES_6A } from './lib/corpusTaskRepair';
import {
  BODY_OPEN_SCAN,
  BODY_TASK_KINDS,
  countKeysOf,
  FILED_TASK_LANES,
  leaveBodyTasks,
  notFiledInLane,
  planBodyTasks,
  refitTaskKeyOf,
  syncBodyTasks,
  syncSubAreaTask,
} from './lib/corpusTasks';
import { taskOfRef, taskRowOf } from './lib/corpusTaskViews';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2026, 10, 28, 12);

const square = (r: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [-72 - r, 44 - r],
      [-72 - r, 44 + r],
      [-72 + r, 44 + r],
      [-72 + r, 44 - r],
      [-72 - r, 44 - r],
    ],
  ],
});

async function person(t: T, role: 'member' | 'moderator' | 'admin' = 'moderator', tag = '') {
  const subject = `clerk_seams_${role}${tag}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `Seams ${role}`,
      username: `seams${role}`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active',
      createdAt: NOW,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

/** A lake with a name conflict, its tasks not yet filed. */
async function lake(t: T): Promise<Id<'waterBodies'>> {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'The Basin',
      searchText: 'The Basin Lake Auburn',
      type: 'lakePond',
      source: 'osm',
      polygon: square(0.05),
      bbox: { minLat: 43.95, minLng: -72.05, maxLat: 44.05, maxLng: -71.95 },
      centroid: { lat: 44, lng: -72 },
      surfaceAreaSqM: 9_000_000,
      dedupStatus: 'clean',
      createdAt: NOW,
      displayScore: 0.6,
      states: ['ME'],
      nameClaims: [
        { source: 'nhd', value: 'The Basin' },
        { source: 'osm', value: 'Lake Auburn' },
      ],
      reviewReasons: ['name-conflict'],
      reviewReason: 'name-conflict',
    }),
  );
}

/** A bay on `waterBodyId`, drawn by `by`. */
async function bay(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  by: Id<'profiles'>,
  n: number,
): Promise<Id<'waterBodySubAreas'>> {
  return t.run((ctx) =>
    ctx.db.insert('waterBodySubAreas', {
      waterBodyId,
      name: `Cove ${n}`,
      searchText: `Cove ${n}`,
      polygon: square(0.001),
      bbox: { minLat: 43.999, minLng: -72.001, maxLat: 44.001, maxLng: -71.999 },
      centroid: { lat: 44, lng: -72 },
      surfaceAreaSqM: 40_000,
      displayScore: 0.1,
      minVisibleZoom: 13,
      createdByUserId: by,
      createdAt: NOW,
      updatedAt: NOW,
      mouthReview: { outcome: 'kept', note: 'held back' },
    }),
  );
}

/**
 * A re-fit task stood in by hand (the writer files none until S6), filed **before** the lake's
 * intake question so the old `by_body_status` read would reach it first.
 */
async function refitTask(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  subAreaId: Id<'waterBodySubAreas'>,
): Promise<Id<'corpusTasks'>> {
  return t.run((ctx) =>
    ctx.db.insert('corpusTasks', {
      key: refitTaskKeyOf(subAreaId),
      kind: 'refit',
      lane: 'chordRefits',
      facet: 'heldBack',
      status: 'open',
      rankKey: 0,
      filedAt: NOW - 60_000,
      waterBodyId,
      subjectId: subAreaId,
      refreshedAt: NOW - 60_000,
    }),
  );
}

const openOf = (t: T, waterBodyId: Id<'waterBodies'>) =>
  t.run((ctx) =>
    ctx.db
      .query('corpusTasks')
      .withIndex('by_body_status', (q) => q.eq('waterBodyId', waterBodyId).eq('status', 'open'))
      .collect(),
  );

/** A lake carrying more open re-fits than a sync's read, filed before its intake question. */
async function crowdedLake(t: T, refits = BODY_OPEN_SCAN + 4) {
  const mod = await person(t, 'moderator', '_drew');
  const id = await lake(t);
  const bays: Id<'waterBodySubAreas'>[] = [];
  const tasks: Id<'corpusTasks'>[] = [];
  for (let n = 0; n < refits; n++) {
    const b = await bay(t, id, mod.id, n);
    bays.push(b);
    tasks.push(await refitTask(t, id, b));
  }
  return { mod, id, bays, tasks };
}

describe('a lake’s sync and its bays’ re-fits (GR18, GR19)', () => {
  test('twenty open re-fits filed first leave the lake with one task per intake question', async () => {
    const t = harness();
    const { id, tasks } = await crowdedLake(t);
    expect(tasks.length).toBeGreaterThan(BODY_OPEN_SCAN);
    for (let pass = 0; pass < 3; pass++) {
      await t.run((ctx) => syncBodyTasks(ctx, id, { now: NOW + pass }));
      const open = await openOf(t, id);
      expect(open.filter((x) => x.kind === 'reason').map((x) => x.key)).toEqual([
        `reason:name-conflict:${id}`,
      ]);
      // Every re-fit still open: the lake's sync never leaves one.
      expect(open.filter((x) => x.kind === 'refit')).toHaveLength(tasks.length);
    }
    // Nothing left to do, and nothing about the re-fits in the plan.
    const plan = await t.run((ctx) => planBodyTasks(ctx, id));
    expect(plan).toEqual({ leave: [], refresh: [], file: [], filePairs: [] });
  });

  test('a lake’s sync reads only the kinds it owns', () => {
    expect([...BODY_TASK_KINDS]).toEqual(['reason', 'pair']);
  });

  test('a lake that goes away leaves its own tasks, never its bays’ re-fits', async () => {
    const t = harness();
    const { id, tasks } = await crowdedLake(t, 3);
    await t.run((ctx) => syncBodyTasks(ctx, id, { now: NOW }));
    await t.run((ctx) => leaveBodyTasks(ctx, id, 'merged', { now: NOW + 1 }));
    const open = await openOf(t, id);
    expect(open.map((x) => x.kind)).toEqual(['refit', 'refit', 'refit']);
    expect(open.map((x) => x._id).sort()).toEqual([...tasks].sort());
    const left = await t.run((ctx) =>
      ctx.db
        .query('corpusTasks')
        .withIndex('by_body_status', (q) => q.eq('waterBodyId', id).eq('status', 'left'))
        .collect(),
    );
    expect(left.map((x) => [x.kind, x.leftBecause])).toEqual([['reason', 'merged']]);
  });

  test('a lake’s sync of a body deleted outright leaves its own tasks, not its bays’', async () => {
    const t = harness();
    const { id } = await crowdedLake(t, 2);
    await t.run((ctx) => syncBodyTasks(ctx, id, { now: NOW }));
    await t.run((ctx) => syncBodyTasks(ctx, id, { now: NOW + 1, body: null }));
    expect((await openOf(t, id)).map((x) => x.kind)).toEqual(['refit', 'refit']);
  });

  test('the bay’s own sync keeps its task (S6): refreshed once, then idempotent', async () => {
    const t = harness();
    const { bays, tasks } = await crowdedLake(t, 1);
    const b = bays[0] as Id<'waterBodySubAreas'>;
    // The stood-in task carries no search text: the bay's sync gives it the bay's, and keeps its rank.
    expect(await t.run((ctx) => syncSubAreaTask(ctx, b, { now: NOW }))).toEqual({
      filed: 0,
      refreshed: 1,
      left: 0,
    });
    const task = await t.run((ctx) => ctx.db.get(tasks[0] as Id<'corpusTasks'>));
    expect(task).toMatchObject({ status: 'open', searchText: 'Cove 0', rankKey: 0 });
    expect(await t.run((ctx) => syncSubAreaTask(ctx, b, { now: NOW + 1 }))).toEqual({
      filed: 0,
      refreshed: 0,
      left: 0,
    });
  });
});

describe('a lake’s other reads by its id, beside many re-fits (GR19)', () => {
  test('body:<id> and a search by id still find the lake’s name conflict', async () => {
    const t = harness();
    const { id } = await crowdedLake(t);
    await t.run((ctx) => syncBodyTasks(ctx, id, { now: NOW }));
    const nameTask = (await openOf(t, id)).find((x) => x.kind === 'reason')?._id;
    expect(nameTask).toBeDefined();
    for (const lane of ['nameConflicts', undefined] as const) {
      expect(await t.run(async (ctx) => (await taskOfRef(ctx, `body:${id}`, lane))?._id)).toBe(
        nameTask,
      );
    }
    const mod = await person(t);
    const found = await mod.as.query(api.corpusTasks.listPage, { lane: 'nameConflicts', q: id });
    expect(found.rows.map(taskRowOf).map((r) => r.taskId)).toEqual([nameTask]);
  });

  test('a lake coming back still finds the pair it left, past its left re-fits', async () => {
    const t = harness();
    const { id, tasks } = await crowdedLake(t, PAST_PAIR_SCAN + 1);
    const other = await lake(t);
    const [lo, hi] = id < other ? [id, other] : [other, id];
    const pair = await t.run((ctx) =>
      ctx.db.insert('corpusTasks', {
        key: `dup:${lo}:${hi}`,
        kind: 'pair',
        lane: 'duplicates',
        facet: 'suspected',
        status: 'left',
        leftBecause: 'removed',
        rankKey: 0,
        filedAt: NOW - 120_000,
        waterBodyId: id,
        pairedWaterBodyId: other,
        subjectId: `dup:${lo}:${hi}`,
        refreshedAt: NOW - 120_000,
      }),
    );
    // The re-fits left after the pair, so they are the lake's newest left tasks.
    for (const task of tasks) {
      await t.run((ctx) => ctx.db.patch(task, { status: 'left', leftBecause: 'removed' }));
    }
    const left = await t.run((ctx) => leftPairTasksOf(ctx, id));
    expect(left.map((x) => x._id)).toEqual([pair]);
  });
});

describe('no task row in the Place names lane, and none filed in either new lane yet (GR23)', () => {
  test('the schema refuses a task row in the Place names lane', async () => {
    const t = harness();
    const id = await lake(t);
    await expect(
      t.run((ctx) =>
        ctx.db.insert('corpusTasks', {
          key: `placeName:${id}`,
          kind: 'reason',
          lane: 'placeNames' as never,
          facet: '',
          status: 'open',
          rankKey: 0,
          filedAt: NOW,
          waterBodyId: id,
          subjectId: id,
          refreshedAt: NOW,
        }),
      ),
    ).rejects.toThrow();
  });

  test('the writer files in every task lane, Chord re-fits too (S6); Place names never', () => {
    expect([...FILED_TASK_LANES].sort()).toEqual([
      'chordRefits',
      'classConflicts',
      'duplicates',
      'nameConflicts',
      'orphanBays',
      // The pass's two (B01-7d): filed by its opening alone.
      'promotion',
      'recurrence',
    ]);
    expect(notFiledInLane('placeNames')).toContain('never a task');
    // The repair counts the lanes the writer files: its reasons', and Chord re-fits'.
    expect([...CORPUS_TASK_LANES_6A].sort()).toEqual([
      'chordRefits',
      'classConflicts',
      'duplicates',
      'nameConflicts',
      'orphanBays',
      'promotion',
      'recurrence',
    ]);
  });

  test('Place names’ count row is its lane’s alone; a re-fit stands in its lane and its tab', () => {
    expect(countKeysOf({ status: 'open', lane: 'placeNames', facet: '' })).toEqual([
      'open:placeNames',
    ]);
    expect(countKeysOf({ status: 'decided', lane: 'placeNames', facet: '' })).toEqual([]);
    expect(countKeysOf({ status: 'open', lane: 'chordRefits', facet: 'heldBack' })).toEqual([
      'open:chordRefits',
      'open:chordRefits:heldBack',
    ]);
  });
});

describe('the reads route the new lanes (GR23)', () => {
  test('lanes answers both new lanes, zero before anything is filed', async () => {
    const t = harness();
    const mod = await person(t);
    const { lanes } = await mod.as.query(api.corpusTasks.lanes, {});
    expect(lanes.chordRefits).toEqual({ open: 0, facets: { heldBack: 0, appliedUnseen: 0 } });
    expect(lanes.placeNames).toEqual({ open: 0, facets: {} });
    expect(CORPUS_TASK_FACETS.placeNames).toEqual([]);
  });

  test('a Place names page and item go to its own reads, never to the tasks', async () => {
    const t = harness();
    const mod = await person(t);
    const row = await t.run((ctx) =>
      ctx.db.insert('corpusPlaceNames', {
        name: 'the Narrows',
        askKey: 'the narrows|',
        aliases: [],
        messages: 3,
        skatedMessages: 1,
        states: ['NH'],
        status: 'open',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    // The lane's own reads (S7): its rows and item in the frame's shapes, no task read.
    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'placeNames' });
    expect(page.rows.map((r) => (r.lane === 'placeNames' ? r.id : null))).toEqual([row]);
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: placeNameRef(row) });
    expect(item).toMatchObject({ lane: 'placeNames', id: row, name: 'the Narrows' });
    // A ref that names no place name is *No such task*, and the lane's tabs are its statuses.
    expect(
      (await mod.as.query(api.corpusTasks.item, { ref: placeNameRef('nonsense') })).item,
    ).toBeNull();
    await expect(
      mod.as.query(api.corpusTasks.listPage, { lane: 'placeNames', tab: 'decided' }),
    ).rejects.toThrow(NO_SUCH_TAB);
    // Only Place names sorts both ways.
    await expect(
      mod.as.query(api.corpusTasks.listPage, { lane: 'nameConflicts', order: 'asc' }),
    ).rejects.toThrow(NO_SUCH_ORDER);
    expect(
      (await mod.as.query(api.corpusTasks.listPage, { lane: 'nameConflicts', order: 'desc' })).rows,
    ).toEqual([]);
  });

  test('subArea:<id> finds the bay’s re-fit task, open, else its latest decision', async () => {
    const t = harness();
    const { id, bays, tasks } = await crowdedLake(t, 1);
    const b = bays[0] as Id<'waterBodySubAreas'>;
    const task = tasks[0] as Id<'corpusTasks'>;
    const find = (lane?: 'chordRefits' | 'nameConflicts') =>
      t.run(async (ctx) => (await taskOfRef(ctx, `subArea:${b}`, lane))?._id ?? null);
    expect(await find()).toBe(task);
    expect(await find('chordRefits')).toBe(task);
    expect(await find('nameConflicts')).toBeNull();
    await t.run((ctx) =>
      ctx.db.patch(task, { status: 'decided', decidedAt: NOW + 5, decision: 'kept_as_drawn' }),
    );
    expect(await find()).toBe(task);
    await t.run((ctx) => ctx.db.patch(task, { status: 'left', leftBecause: 'notAsserted' }));
    expect(await find()).toBeNull();
    expect(await t.run((ctx) => taskOfRef(ctx, 'subArea:nonsense', undefined))).toBeNull();
    void id;
  });
});

describe('the new verbs’ rules and writes, gated then refused until their builders', () => {
  test('a re-fit task with no side row offers only *Keep as it is* (S6, GR22)', async () => {
    const t = harness();
    const { mod, id, tasks } = await crowdedLake(t, 1);
    const can = await t.run(async (ctx) => {
      const viewer = (await ctx.db.get(mod.id)) as Doc<'profiles'>;
      const task = (await ctx.db.get(tasks[0] as Id<'corpusTasks'>)) as Doc<'corpusTasks'>;
      return corpusCan(ctx, viewer, task, await ctx.db.get(id));
    });
    expect(can).toEqual({ keepAsIs: null });
    expect(verbCapabilities('takeRefit')).toEqual(['body.shape']);
    expect(verbCapabilities('setLake')).toEqual(['corpus.placeNames']);
  });

  test('a place name’s rule asks the capability first, then the name’s own state (S7)', async () => {
    const t = harness();
    const mod = await person(t);
    const member = await person(t, 'member');
    const row = await t.run((ctx) =>
      ctx.db.insert('corpusPlaceNames', {
        name: 'the Narrows',
        askKey: 'the narrows|',
        aliases: [],
        messages: 3,
        skatedMessages: 1,
        states: ['NH'],
        status: 'open',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    const canOf = (who: Id<'profiles'>) =>
      t.run(async (ctx) =>
        placeNameCan(
          ctx,
          (await ctx.db.get(who)) as Doc<'profiles'>,
          (await ctx.db.get(row)) as Doc<'corpusPlaceNames'>,
        ),
      );
    const moderator = await canOf(mod.id);
    // Every Place names verb (a value back from a transaction has its keys sorted).
    expect(Object.keys(moderator).sort()).toEqual(
      ['setLake', 'dismissPlaceName', 'reopenPlaceName', 'setSpellings'].sort(),
    );
    // An open name: everything but *Reopen*, which only a dismissed name takes.
    expect(moderator).toEqual({
      setLake: null,
      dismissPlaceName: null,
      reopenPlaceName: 'This name is still open.',
      setSpellings: null,
    });
    for (const refusal of Object.values(await canOf(member.id))) {
      expect(refusal).toMatch(/moderator/i);
    }
  });

  test('the stub writes are gated as their rules gate them, then refused (S7’s are built)', async () => {
    const t = harness();
    const mod = await person(t);
    const member = await person(t, 'member');
    const { tasks } = await crowdedLake(t, 1);
    const taskId = tasks[0] as Id<'corpusTasks'>;
    // S6's write is built: a take the bay's review doesn't offer is refused in the rung's words.
    await expect(
      mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take: 'refit' }),
    ).rejects.toThrow('Only a re-fit that was held back can be taken.');
    await expect(
      member.as.mutation(api.corpusRefits.settleRefit, { taskId, take: 'drawn' }),
    ).rejects.toThrow(/requires moderator/i);
    const row = await t.run((ctx) =>
      ctx.db.insert('corpusPlaceNames', {
        name: 'the Narrows',
        askKey: 'the narrows|',
        aliases: [],
        messages: 3,
        skatedMessages: 1,
        states: ['NH'],
        status: 'open',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    // S7's writes are built: a member is refused, a moderator's write lands; the load is dry.
    await expect(
      member.as.mutation(api.corpusPlaceNames.setSpellings, {
        id: row,
        name: 'The Narrows',
        aliases: [],
      }),
    ).rejects.toThrow(/moderator/i);
    expect(
      await mod.as.mutation(api.corpusPlaceNames.setSpellings, {
        id: row,
        name: 'The Narrows',
        aliases: [],
      }),
    ).toMatchObject({ placeNameId: row });
    expect(
      await t.mutation(internal.mentionCounts.importBatch, { loadId: 'load-1', rows: [] }),
    ).toEqual({ written: 0, unchanged: 0 });
    expect(await t.mutation(internal.mentionCounts.pruneLoad, { loadId: 'load-1' })).toMatchObject({
      deleted: 0,
    });
  });
});
