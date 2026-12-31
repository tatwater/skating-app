/**
 * **The Pre-Season Pass end to end, through the real functions** (B01-7d, the integration's): a pass
 * opened by `startNow` over constructed patterns and pins, every decision of both lanes with its undo,
 * the pass going done and back, the next July ending it (D328), Known features' demote and reactivate,
 * and hazard *Unmerge* with its re-merge — each step read back through `corpusTasks.lanes` (the
 * sidebar's `pass`, `passVisibility`'s state families: hidden, dressed and open, collapsed and done)
 * and the lanes' tabs, as the console reads them. Scheduled work (the opening's pages, the member
 * links, the re-syncs) is drained after every write.
 */

import { NOTIFICATION_PREF_DEFAULTS, seasonStartMs } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { foldTogether } from './hazardFold.testing';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
const SEASON = 2030;
const NOV_1 = Date.UTC(SEASON, 10, 1, 14);

afterEach(() => {
  vi.useRealTimers();
});

function harness(now = NOV_1) {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  return convexTest(schema, modules);
}
type T = ReturnType<typeof harness>;

const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function person(t: T, subject: string, role: Doc<'profiles'>['role']) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function lake(t: T, name: string, at: number) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [at, 0],
            [at, 1],
            [at + 1, 1],
            [at + 1, 0],
            [at, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: at, maxLat: 1, maxLng: at + 1 },
      centroid: { lat: 0.5, lng: at + 0.5 },
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  );
}

async function pin(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  by: Id<'profiles'>,
  season: number,
  at: number,
) {
  const reported = seasonStartMs(season) + 190 * DAY;
  return t.run((ctx) =>
    ctx.db.insert('hazards', {
      waterBodyId,
      type: 'pressure_ridge',
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [at + 0.5, 0.5] },
      radiusMeters: 30,
      bbox: { minLat: 0.4995, minLng: at + 0.4995, maxLat: 0.5005, maxLng: at + 0.5005 },
      createdByUserId: by,
      photoIds: [],
      status: 'active' as const,
      moderationStatus: 'visible' as const,
      firstReportedAt: reported,
      lastConfirmedAt: reported,
      confirmCount: 0,
      goneCount: 0,
      createdAt: reported,
    }),
  );
}

/** Two lakes with a pattern each (three and two winters) and a pin of last winter in each; a third with a pin alone. */
async function world() {
  const t = harness();
  const author = await person(t, 'author', 'member');
  const mod = await person(t, 'mod', 'moderator');
  const ridge = await lake(t, 'Ridge Lake', 0);
  for (const season of [SEASON - 3, SEASON - 2]) await pin(t, ridge, author.id, season, 0);
  const ridgePin = await pin(t, ridge, author.id, SEASON - 1, 0);
  const fern = await lake(t, 'Fern Lake', 3);
  await pin(t, fern, author.id, SEASON - 2, 3);
  const fernPin = await pin(t, fern, author.id, SEASON - 1, 3);
  const gas = await lake(t, 'Gas Pond', 6);
  const gasPin = await pin(t, gas, author.id, SEASON - 1, 6);
  return { t, author, mod, ridge, ridgePin, fern, fernPin, gas, gasPin };
}

type World = Awaited<ReturnType<typeof world>>;

const lanes = (w: World) => w.mod.as.query(api.corpusTasks.lanes, { now: Date.now() });
const tasks = (w: World) => w.t.run((ctx) => ctx.db.query('corpusTasks').collect());
const taskOf = async (w: World, subjectId: string, season = SEASON) =>
  (await tasks(w)).find(
    (x) => x.subjectId === subjectId && x.season === season,
  ) as Doc<'corpusTasks'>;
const patternOn = (w: World, waterBodyId: Id<'waterBodies'>) =>
  w.t.run(
    async (ctx) =>
      (await ctx.db
        .query('hazardRecurrence')
        .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
        .first()) as Doc<'hazardRecurrence'>,
  );
const tab = async (w: World, lane: 'recurrence' | 'promotion', name: string) =>
  (await w.mod.as.query(api.corpusTasks.listPage, { lane, tab: name })).rows.map((r) =>
    'pattern' in r ? r.pattern : 'hazard' in r ? r.hazard : null,
  );

/** The pass opened by `startNow`, as the July run would open it. */
async function opened(w: World) {
  const dry = await w.t.mutation(internal.corpusPasses.startNow, { season: SEASON });
  expect(dry.wouldStart).toBe(true);
  await w.t.mutation(internal.corpusPasses.startNow, { season: SEASON, dryRun: false });
  await drain(w.t);
}

describe('the Pre-Season Pass, end to end (B01-7d)', () => {
  test('opens, decides both lanes with their undos, goes done and back, and ends at the next July', {
    timeout: 120_000,
  }, async () => {
    const w = await world();
    // Before any pass of the deployment, outside the window: no group (hidden).
    expect((await lanes(w)).pass).toMatchObject({ show: 'hidden' });

    await opened(w);
    const ridgePattern = await patternOn(w, w.ridge);
    const fernPattern = await patternOn(w, w.fern);
    // Two patterns of two or more winters, three pins of last winter: the card's total.
    const open = await lanes(w);
    expect(open.pass).toMatchObject({ show: 'dressed', state: 'open', total: 5, decided: 0 });
    expect(open.lanes.recurrence.open).toBe(2);
    expect(open.lanes.promotion.open).toBe(3);

    // Promote a pattern: a reason is required; then its pin's task decides with it (GR37).
    const ridgeTask = await taskOf(w, ridgePattern._id);
    await expect(
      w.mod.as.mutation(api.corpusPass.decidePattern, {
        taskId: ridgeTask._id,
        verb: 'promote',
        type: 'recurring_pressure_ridge',
        reason: '  ',
      }),
    ).rejects.toThrow(/reason/i);
    const promoted = await w.mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: ridgeTask._id,
      verb: 'promote',
      type: 'recurring_pressure_ridge',
      reason: 'every winter off the point',
    });
    await drain(w.t);
    expect((await taskOf(w, ridgePattern._id)).decision).toBe('promoted');
    const ridgePinTask = await taskOf(w, w.ridgePin);
    expect(ridgePinTask).toMatchObject({ status: 'decided', decision: 'promoted' });
    expect(ridgePinTask.decisionActionId).toBe(promoted.actionId);
    expect((await lanes(w)).pass).toMatchObject({ decided: 2 });
    // Its undo reopens all of them.
    await w.mod.as.mutation(api.undo.run, { actionId: promoted.actionId, reason: 'too soon' });
    await drain(w.t);
    expect((await taskOf(w, ridgePattern._id)).status).toBe('open');
    expect((await taskOf(w, w.ridgePin)).status).toBe('open');
    expect((await lanes(w)).pass).toMatchObject({ show: 'dressed', state: 'open', decided: 0 });

    // Suppress: on the Suppressed tab; Unsuppress: back to deciding.
    const fernTask = await taskOf(w, fernPattern._id);
    await w.mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: fernTask._id,
      verb: 'suppress',
      reason: 'a shadow on the aerial',
    });
    expect(await tab(w, 'recurrence', 'suppressed')).toEqual([fernPattern._id]);
    await w.mod.as.mutation(api.recurrence.unsuppress, {
      recurrenceId: fernPattern._id,
      reason: 'real after all',
    });
    expect(await tab(w, 'recurrence', 'suppressed')).toEqual([]);
    expect((await taskOf(w, fernPattern._id)).status).toBe('open');

    // Leave a pin hidden: on the Left hidden tab; Reopen: asked again.
    const gasTask = await taskOf(w, w.gasPin);
    await w.mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: gasTask._id,
      verb: 'leaveHidden',
    });
    expect(await tab(w, 'promotion', 'leftHidden')).toEqual([w.gasPin]);
    await w.mod.as.mutation(api.corpusPass.reopenCorpusTask, { taskId: gasTask._id });
    expect(await tab(w, 'promotion', 'leftHidden')).toEqual([]);
    expect((await taskOf(w, w.gasPin)).status).toBe('open');

    // Decide every task: the pass is done, and the group collapses to the foot with the date.
    await w.mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: ridgeTask._id,
      verb: 'promote',
      type: 'recurring_pressure_ridge',
      reason: 'every winter off the point',
    });
    await w.mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: fernTask._id,
      verb: 'suppress',
      reason: 'a shadow on the aerial',
    });
    await w.mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: (await taskOf(w, w.fernPin))._id,
      verb: 'leaveHidden',
    });
    await drain(w.t);
    expect((await lanes(w)).pass).toMatchObject({ show: 'dressed', decided: 4 });
    const last = await w.mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: gasTask._id,
      verb: 'leaveHidden',
    });
    await drain(w.t);
    const done = (await lanes(w)).pass;
    expect(done).toMatchObject({ show: 'collapsed', state: 'done' });
    expect(done && 'at' in done && done.at).toBeGreaterThan(0);
    // Its undo puts it back at the top, dressed and open.
    await w.mod.as.mutation(api.undo.run, { actionId: last.actionId });
    await drain(w.t);
    expect((await lanes(w)).pass).toMatchObject({ show: 'dressed', state: 'open', decided: 4 });

    // Next July with a task still open: the old pass ends (D328), its open task leaves, a new one opens.
    vi.setSystemTime(Date.UTC(SEASON + 1, 6, 1, 14));
    await w.t.mutation(internal.recurrence.maybeRunRollover, {});
    await drain(w.t);
    const passes = await w.t.run((ctx) => ctx.db.query('corpusPasses').collect());
    const old = passes.find((p) => p.season === SEASON);
    expect(old).toMatchObject({ state: 'ended', endedOpen: 1 });
    expect((await taskOf(w, w.gasPin)).status).toBe('left');
    expect((await taskOf(w, w.gasPin)).leftBecause).toBe('ended');
    expect(passes.find((p) => p.season === SEASON + 1)?.state).toMatch(/^(open|done)$/);
    // The sidebar follows this season's pass alone: last season's Ended line is not drawn.
    expect((await lanes(w)).pass).not.toMatchObject({ state: 'ended' });
  });

  test('Known features: a demote undone, and a reactivate, each link back exactly', {
    timeout: 120_000,
  }, async () => {
    const w = await world();
    await opened(w);
    const ridgePattern = await patternOn(w, w.ridge);
    const promoted = await w.mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: (await taskOf(w, ridgePattern._id))._id,
      verb: 'promote',
      type: 'recurring_pressure_ridge',
      reason: 'every winter off the point',
    });
    await drain(w.t);
    const featureId = (await w.t.run((ctx) => ctx.db.get(ridgePattern._id)))
      ?.promotedToFeatureId as Id<'bodyFeatures'>;
    const census = () =>
      w.t.run(async (ctx) => ({
        feature: (await ctx.db.get(featureId))?.active,
        pattern: (await ctx.db.get(ridgePattern._id))?.promotedToFeatureId ?? null,
        members: await Promise.all(
          ridgePattern.memberHazardIds.map(
            async (id) => (await ctx.db.get(id))?.promotedToFeatureId ?? null,
          ),
        ),
        tasks: (await ctx.db.query('corpusTasks').collect())
          .map((x) => `${x.subjectId}:${x.status}:${x.decision ?? ''}`)
          .sort(),
      }));
    const before = await census();
    expect(before.members.every((m) => m === featureId)).toBe(true);
    expect(promoted.undoable).toBe(true);

    const demoted = await w.mod.as.mutation(api.bodyFeatures.demote, {
      bodyFeatureId: featureId,
      reason: 'not there any more',
    });
    await drain(w.t);
    const off = await census();
    expect(off.feature).toBe(false);
    expect(off.members.every((m) => m === null)).toBe(true);
    // The demote's undo is the reactivate: every link back, the tasks decided again.
    await w.mod.as.mutation(api.undo.run, { actionId: demoted.actionId, reason: 'a mistake' });
    await drain(w.t);
    expect(await census()).toEqual(before);

    // A demote, then Reactivate from the Demoted tab: the same.
    await w.mod.as.mutation(api.bodyFeatures.demote, { bodyFeatureId: featureId, reason: 'again' });
    await drain(w.t);
    await w.mod.as.mutation(api.bodyFeatures.reactivate, { bodyFeatureId: featureId });
    await drain(w.t);
    const back = await census();
    expect(back.feature).toBe(true);
    expect(back.members).toEqual(before.members);
    expect(back.pattern).toBe(featureId);
  });

  test('a hazard unmerged, and its undo re-merges it exactly', { timeout: 60_000 }, async () => {
    const t = harness(Date.UTC(SEASON, 11, 20, 14));
    const alex = await person(t, 'alex', 'member');
    const sam = await person(t, 'sam', 'member');
    const mod = await person(t, 'mod', 'moderator');
    const waterBodyId = await lake(t, 'Shelburne Pond', 0);
    const args = {
      waterBodyId,
      type: 'open_water' as const,
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [0.5, 0.5] },
      radiusMeters: 40,
    };
    const first = await alex.as.mutation(api.hazards.create, args);
    const second = await sam.as.mutation(api.hazards.create, {
      ...args,
      geometry: { type: 'Point' as const, coordinates: [0.5 + 5 / 111_320, 0.5] },
    });
    await foldTogether(t, first, second);
    const pins = () => t.run((ctx) => ctx.db.query('hazards').collect());
    const merged = (await pins()).find((h) => h.mergedIntoHazardId !== undefined) as Doc<'hazards'>;
    const survivor = merged.mergedIntoHazardId as Id<'hazards'>;
    const shape = (h: Doc<'hazards'>) => ({
      id: h._id,
      into: h.mergedIntoHazardId ?? null,
      noMergeWith: [...(h.noMergeWith ?? [])].sort(),
    });
    const before = (await pins()).map(shape);
    const folded = await mod.as.query(api.hazards.foldedInto, { hazardId: survivor });
    expect(folded.pins.map((p) => p.hazard)).toEqual([merged._id]);

    const unmerged = await mod.as.mutation(api.hazards.unmerge, {
      hazardId: merged._id,
      reason: 'two different holes',
    });
    await drain(t);
    expect((await t.run((ctx) => ctx.db.get(merged._id)))?.mergedIntoHazardId).toBeUndefined();
    await mod.as.mutation(api.undo.run, {
      actionId: unmerged.actionId,
      reason: 'one hole after all',
    });
    await drain(t);
    expect((await pins()).map(shape)).toEqual(before);
  });
});
