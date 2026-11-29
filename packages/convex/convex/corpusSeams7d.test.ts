/**
 * **B01-7d's seams, behavior-neutral for 7a's, 7b's and 7c's kinds** (the T0 commit): what the seams
 * land that S8, S9 and W5 build on, held to what it does before they do.
 *
 * - **GR35 (GR18's rule)**: a pass task is its pass's alone — a lake's sync never reads, files,
 *   refreshes or leaves one, so a lake holding 1,000 open pass tasks filed before its intake question
 *   still files one task per question, and its removal or merge (`leaveBodyTasks`) leaves its own
 *   tasks and not its pass tasks.
 * - **The writer pinned**: no task is filed in Recurrence or Promotion candidates until S8 widens
 *   `FILED_TASK_LANES`, and the schema refuses a task row in Known features (GR44, GR23's rule).
 * - **The reads route the pass's lanes**: `lanes` answers all three and the pass (`null` until S8);
 *   Known features' page and item go to its own reads, Recurrence's read-only tabs and Promotion
 *   candidates' decided tabs to theirs, `feature:` / `pattern:` / `hazard:` refs to theirs — each a
 *   stub saying whose it is.
 * - The new verbs' rules and the stub writes are gated as their rules gate them, then refused; the
 *   undo's pass branch is S8's.
 */

import {
  CORPUS_PASS_LANE_TABS,
  CORPUS_TASK_FACETS,
  featureRef,
  hazardRef,
  NOTIFICATION_PREF_DEFAULTS,
  type PassTaskKind,
  passTaskKey,
  patternRef,
} from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { NO_BODY_FILTER, NO_SUCH_TAB } from './corpusTasks';
import { corpusCan } from './lib/corpusRules';
import { FEATURE_DEMOTE_UNRECORDED } from './lib/corpusRules/knownFeatures';
import {
  BODY_TASK_KINDS,
  FILED_TASK_LANES,
  leaveBodyTasks,
  notFiledInLane,
  planBodyTasks,
  reopenTask,
  syncBodyTasks,
  TASK_LEFT,
} from './lib/corpusTasks';
import { taskOfRef } from './lib/corpusTaskViews';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2026, 10, 28, 12);
const SEASON = 2026;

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

async function person(t: T, role: 'member' | 'moderator' = 'moderator') {
  const subject = `clerk_seams7d_${role}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `Seams ${role}`,
      username: `seams7d${role}`,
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

/**
 * `count` open pass tasks stood in by hand on `waterBodyId` (the writer files none until S8), filed
 * **before** the lake's intake question, in pages under the harness's write limits.
 */
async function passTasks(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  kind: PassTaskKind,
  count: number,
): Promise<Id<'corpusTasks'>[]> {
  const ids: Id<'corpusTasks'>[] = [];
  for (let from = 0; from < count; from += 250) {
    const page = await t.run(async (ctx) => {
      const out: Id<'corpusTasks'>[] = [];
      for (let i = from; i < Math.min(count, from + 250); i += 1) {
        const subjectId = `subject-${kind}-${i}`;
        out.push(
          await ctx.db.insert('corpusTasks', {
            key: passTaskKey(kind, SEASON, subjectId),
            kind,
            lane: kind === 'pattern' ? 'recurrence' : 'promotion',
            facet: kind === 'pattern' ? 'twoOrMore' : '',
            status: 'open',
            rankKey: -i,
            filedAt: NOW - 1_000_000 + i,
            waterBodyId,
            subjectId,
            season: SEASON,
            refreshedAt: NOW - 1_000_000 + i,
          }),
        );
      }
      return out;
    });
    ids.push(...page);
  }
  return ids;
}

async function openTasksOf(t: T, waterBodyId: Id<'waterBodies'>) {
  return t.run((ctx) =>
    ctx.db
      .query('corpusTasks')
      .withIndex('by_body_status', (q) => q.eq('waterBodyId', waterBodyId).eq('status', 'open'))
      .collect(),
  );
}

describe('a lake’s sync and its pass tasks (GR35, GR18’s rule)', () => {
  test('a lake with 1,000 open pass tasks filed first still files one task per intake question', async () => {
    const t = harness();
    const id = await lake(t);
    await passTasks(t, id, 'pattern', 800);
    await passTasks(t, id, 'candidate', 200);
    await t.run((ctx) => syncBodyTasks(ctx, id, { now: NOW }));
    const open = await openTasksOf(t, id);
    expect(open.filter((x) => x.kind === 'reason').map((x) => x.lane)).toEqual(['nameConflicts']);
    expect(open.filter((x) => x.kind === 'pattern')).toHaveLength(800);
    expect(open.filter((x) => x.kind === 'candidate')).toHaveLength(200);
    // A second sync files no twin, and leaves no pass task.
    const plan = await t.run((ctx) => planBodyTasks(ctx, id));
    expect(plan).toEqual({ leave: [], refresh: [], file: [], filePairs: [] });
  });

  test('a lake’s sync reads only the kinds it owns: never a pass task’s', () => {
    expect([...BODY_TASK_KINDS]).toEqual(['reason', 'pair']);
  });

  test('a lake that goes away leaves its own tasks, never its pass tasks', async () => {
    const t = harness();
    const id = await lake(t);
    await t.run((ctx) => syncBodyTasks(ctx, id, { now: NOW }));
    const [pattern] = await passTasks(t, id, 'pattern', 1);
    const [candidate] = await passTasks(t, id, 'candidate', 1);
    await t.run((ctx) => leaveBodyTasks(ctx, id, 'merged', { now: NOW }));
    const rows = await t.run((ctx) =>
      ctx.db
        .query('corpusTasks')
        .withIndex('by_body_status', (q) => q.eq('waterBodyId', id))
        .collect(),
    );
    expect(rows.find((x) => x.kind === 'reason')).toMatchObject({
      status: 'left',
      leftBecause: 'merged',
    });
    for (const passId of [pattern, candidate]) {
      expect(rows.find((x) => x._id === passId)?.status).toBe('open');
    }
  });
});

describe('the writer files no pass task yet, and no task row is ever in Known features (GR44)', () => {
  test('the schema refuses a task row in the Known features lane', async () => {
    const t = harness();
    const id = await lake(t);
    await expect(
      t.run((ctx) =>
        ctx.db.insert('corpusTasks', {
          key: 'feature:x',
          kind: 'reason',
          // @ts-expect-error — no task row is in Known features: the schema refuses the lane.
          lane: 'knownFeatures',
          facet: '',
          status: 'open',
          rankKey: 0,
          filedAt: NOW,
          waterBodyId: id,
          subjectId: 'x',
          refreshedAt: NOW,
        }),
      ),
    ).rejects.toThrow();
  });

  test('the writer files the pass’s two task lanes (S8), and says why never in Known features', () => {
    for (const lane of ['recurrence', 'promotion'] as const) {
      expect(FILED_TASK_LANES as readonly string[]).toContain(lane);
    }
    expect(FILED_TASK_LANES as readonly string[]).not.toContain('knownFeatures');
    expect(notFiledInLane('knownFeatures')).toMatch(/own row, never a task \(GR44\)/);
  });

  test('a pass task that leaves says why, in words a toast can carry', () => {
    expect(TASK_LEFT.gone).toMatch(/nothing to decide/);
    expect(TASK_LEFT.ended).toMatch(/next season’s pass/);
  });
});

describe('the reads route the pass’s lanes', () => {
  test('lanes answers all three, zero before anything is filed, and the season’s pass (S8)', async () => {
    const t = harness();
    const mod = await person(t);
    const read = await mod.as.query(api.corpusTasks.lanes, { now: NOW });
    expect(read.lanes.recurrence).toEqual({ open: 0, facets: { twoOrMore: 0 } });
    expect(read.lanes.promotion).toEqual({ open: 0, facets: {} });
    expect(read.lanes.knownFeatures).toEqual({ open: 0, facets: {}, bodies: 0 });
    // No pass row ever, outside a window: the group isn't drawn (GR38).
    expect(read.pass).toMatchObject({ show: 'hidden', season: 2026, computedAt: null });
    expect(CORPUS_TASK_FACETS.recurrence).toEqual(['twoOrMore']);
  });

  test('Recurrence and Promotion candidates page their open tasks as any task lane does', async () => {
    const t = harness();
    const mod = await person(t);
    for (const lane of ['recurrence', 'promotion'] as const) {
      const page = await mod.as.query(api.corpusTasks.listPage, { lane, now: NOW });
      expect(page.rows).toEqual([]);
    }
    // A stood-in task naming no pattern row reaches S8's builder, which reads it as gone (drift no
    // write makes: every deleter of a pattern syncs its task in the same transaction).
    const id = await lake(t);
    await passTasks(t, id, 'pattern', 1);
    await expect(
      mod.as.query(api.corpusTasks.listPage, { lane: 'recurrence', now: NOW }),
    ).rejects.toThrow(TASK_LEFT.gone);
  });

  test('the pass lanes’ other tabs route to their own reads; no decided tail; *By body* is Known features’ alone', async () => {
    const t = harness();
    const mod = await person(t);
    const page = (lane: 'recurrence' | 'promotion' | 'knownFeatures', tab?: string) =>
      mod.as.query(api.corpusTasks.listPage, { lane, now: NOW, ...(tab ? { tab } : {}) });
    // S8's: each tab its own read, empty with nothing filed.
    for (const tab of CORPUS_PASS_LANE_TABS.recurrence) {
      expect((await page('recurrence', tab)).rows).toEqual([]);
    }
    for (const tab of CORPUS_PASS_LANE_TABS.promotion) {
      expect((await page('promotion', tab)).rows).toEqual([]);
    }
    // Known features' tabs are S9's, written: each reads its own table (empty here).
    for (const tab of [undefined, 'onMap', ...CORPUS_PASS_LANE_TABS.knownFeatures]) {
      expect((await page('knownFeatures', tab)).rows).toEqual([]);
    }
    await expect(page('recurrence', 'decided')).rejects.toThrow(NO_SUCH_TAB);
    await expect(page('promotion', 'decided')).rejects.toThrow(NO_SUCH_TAB);
    await expect(page('knownFeatures', 'stale')).rejects.toThrow(NO_SUCH_TAB);
    const id = await lake(t);
    await expect(
      mod.as.query(api.corpusTasks.listPage, { lane: 'nameConflicts', body: id, now: NOW }),
    ).rejects.toThrow(NO_BODY_FILTER);
  });

  test('feature:, pattern: and hazard: refs go to their own reads', async () => {
    const t = harness();
    const mod = await person(t);
    const id = await lake(t);
    const { featureId, hazardId, patternId } = await t.run(async (ctx) => {
      const hazard = await ctx.db.insert('hazards', {
        waterBodyId: id,
        type: 'pressure_ridge',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72, 44] },
        radiusMeters: 30,
        bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
        createdByUserId: mod.id,
        photoIds: [],
        status: 'active',
        moderationStatus: 'visible',
        firstReportedAt: NOW,
        lastConfirmedAt: NOW,
        confirmCount: 0,
        goneCount: 0,
        createdAt: NOW,
      });
      const pattern = await ctx.db.insert('hazardRecurrence', {
        waterBodyId: id,
        family: 'ridge',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72, 44] },
        radiusMeters: 30,
        bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
        memberHazardIds: [hazard],
        representativeHazardId: hazard,
        seasonsObserved: [2024, 2025],
        windowSeasons: 4,
        firstReportedDayOfSeasonP25: 180,
        firstReportedDayOfSeasonP75: 200,
        distinctAuthorCount: 1,
        priority: 0.5,
        publiclyVisible: false,
        computedAt: NOW,
        computedForSeason: SEASON,
      });
      const feature = await ctx.db.insert('bodyFeatures', {
        waterBodyId: id,
        type: 'spring_current',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72, 44] },
        radiusMeters: 20,
        bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
        addedByUserId: mod.id,
        active: true,
        createdAt: NOW,
      });
      return { featureId: feature, hazardId: hazard, patternId: pattern };
    });
    const item = (ref: string, lane?: 'knownFeatures' | 'recurrence' | 'promotion') =>
      mod.as.query(api.corpusTasks.item, { ref, now: NOW, ...(lane ? { lane } : {}) });
    // A known feature is S9's, written: its own item, by its ref or by the lane.
    expect((await item(featureRef(featureId))).item).toMatchObject({ feature: featureId });
    expect((await item(featureId, 'knownFeatures')).item).toMatchObject({ feature: featureId });
    // A pattern in no pass (`passTaskOfRef` finds none): the pattern itself, on the tab it reads as.
    expect((await item(patternRef(patternId))).item).toMatchObject({
      lane: 'recurrence',
      pattern: patternId,
      tab: 'oneWinter',
      decided: null,
    });
    // In another lane, or junk: no such task.
    expect((await item(patternRef(patternId), 'promotion')).item).toBeNull();
    expect((await item(patternRef('junk'))).item).toBeNull();
    // A pin's candidate task: none, since no pass's opening filed one.
    expect((await item(hazardRef(hazardId))).item).toBeNull();
    expect(await t.run((ctx) => taskOfRef(ctx, hazardRef(hazardId), 'recurrence'))).toBeNull();
  });
});

describe('the new verbs’ rules and writes, gated then refused until their builders', () => {
  test('a pass task draws its lane’s verbs, the capability first; with no current pass, ended (S8)', async () => {
    const t = harness();
    const id = await lake(t);
    const [patternTask] = await passTasks(t, id, 'pattern', 1);
    const [candidateTask] = await passTasks(t, id, 'candidate', 1);
    const mod = await person(t);
    const member = await person(t, 'member');
    const can = await t.run(async (ctx) => {
      const task = await ctx.db.get(patternTask as Id<'corpusTasks'>);
      const pin = await ctx.db.get(candidateTask as Id<'corpusTasks'>);
      const body = await ctx.db.get(id);
      const viewer = await ctx.db.get(mod.id);
      const nobody = await ctx.db.get(member.id);
      if (!task || !pin || !viewer || !nobody) throw new Error('fixture');
      return {
        pattern: await corpusCan(ctx, viewer, task, body),
        candidate: await corpusCan(ctx, viewer, pin, body),
        member: await corpusCan(ctx, nobody, task, body),
      };
    });
    // *Unsuppress* is the Suppressed tab's pattern rows' alone: never on a task. These tasks stand in
    // no pass row, so none is current: each verb is refused as its pass's ending words (D328).
    expect(can.pattern).toEqual({
      promotePattern: TASK_LEFT.ended,
      suppressPattern: TASK_LEFT.ended,
      recompute: TASK_LEFT.ended,
    });
    expect(can.candidate).toEqual({
      promoteCandidate: TASK_LEFT.ended,
      leaveHidden: TASK_LEFT.ended,
    });
    for (const refusal of Object.values(can.member)) expect(refusal).toMatch(/Requires moderator/);
  });

  test('the writes are gated as their rules gate them; S9’s two stubs refused until written', async () => {
    const t = harness();
    const id = await lake(t);
    const [taskId] = await passTasks(t, id, 'candidate', 1);
    const mod = await person(t);
    const member = await person(t, 'member');
    const { featureId, hazardId } = await t.run(async (ctx) => {
      const feature = await ctx.db.insert('bodyFeatures', {
        waterBodyId: id,
        type: 'spring_current',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72, 44] },
        radiusMeters: 20,
        bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
        addedByUserId: mod.id,
        active: false,
        createdAt: NOW,
      });
      const hazard = await ctx.db.insert('hazards', {
        waterBodyId: id,
        type: 'pressure_ridge',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [-72, 44] },
        radiusMeters: 30,
        bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
        createdByUserId: mod.id,
        photoIds: [],
        status: 'active',
        moderationStatus: 'visible',
        firstReportedAt: NOW,
        lastConfirmedAt: NOW,
        confirmCount: 0,
        goneCount: 0,
        createdAt: NOW,
      });
      return { featureId: feature, hazardId: hazard };
    });
    const task = taskId as Id<'corpusTasks'>;
    const writes = (as: typeof mod.as) => [
      () =>
        as.mutation(api.corpusPass.decidePattern, { taskId: task, verb: 'promote', reason: 'r' }),
      () => as.mutation(api.corpusPass.decideCandidate, { taskId: task, verb: 'leaveHidden' }),
      () => as.mutation(api.corpusPass.reopenCorpusTask, { taskId: task }),
    ];
    for (const write of writes(member.as)) {
      await expect(write()).rejects.toThrow(/Requires moderator role/);
    }
    const [pattern, candidate, reopen] = writes(mod.as);
    // S8's (B01-7d): each refused in its rule's words — a pin's task isn't a pattern's; no current
    // pass holds this one; nothing left it hidden.
    await expect(pattern?.()).rejects.toThrow(/isn’t a recurrence pattern/);
    await expect(candidate?.()).rejects.toThrow(TASK_LEFT.ended);
    await expect(reopen?.()).rejects.toThrow(/Only a pin left hidden/);
    // S9's two, written: gated the same, then answered by their own rules (a feature off the map
    // with no demote on record can't be put back as it was; a pin with nothing folded in).
    for (const read of [
      () => member.as.mutation(api.bodyFeatures.reactivate, { bodyFeatureId: featureId }),
      () => member.as.query(api.hazards.foldedInto, { hazardId }),
    ]) {
      await expect(read()).rejects.toThrow(/Requires moderator role/);
    }
    await expect(
      mod.as.mutation(api.bodyFeatures.reactivate, { bodyFeatureId: featureId }),
    ).rejects.toThrow(FEATURE_DEMOTE_UNRECORDED);
    expect(await mod.as.query(api.hazards.foldedInto, { hazardId })).toEqual({
      pins: [],
      capped: false,
    });
  });

  test('the undo’s pass branch (S8): a task of no current pass is overtaken, nothing written', async () => {
    const t = harness();
    const id = await lake(t);
    const mod = await person(t);
    const [taskId] = await passTasks(t, id, 'pattern', 1);
    const actionId = await t.run(async (ctx) => {
      const action = await ctx.db.insert('moderationActions', {
        actorId: mod.id,
        action: 'suppress_recurrence',
        targetType: 'hazardRecurrence',
        targetId: 'pattern',
        reason: 'r',
        createdAt: NOW,
      });
      await ctx.db.patch(taskId as Id<'corpusTasks'>, {
        status: 'decided',
        decision: 'suppressed',
        decidedAt: NOW,
        decidedByUserId: mod.id,
        decisionActionId: action,
      });
      return action;
    });
    expect(await t.run((ctx) => reopenTask(ctx, actionId, { now: NOW }))).toBe('overtaken');
  });
});
