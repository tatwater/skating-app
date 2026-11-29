/**
 * **A known feature's member pins, linked and cleared in steps** (B01-7d, `featureMembers.ts`). A
 * pattern's promotion, a demote and a reactivate write their own state and hand the members to a
 * paged job; these hold it to the governor's ruling:
 *
 * - **Undo stays exact.** Decide, undo at once, run both jobs in either order — or one page of the
 *   decision's job first — and every member's backlink, every pass task's status and decision, and
 *   the pass's counts are as they were before the decision: promote → undo, demote → reactivate,
 *   reactivate → undo.
 * - **The list is the promotion's.** A pin that joined the pattern after its promotion is never linked
 *   by a reactivate; a feature from before the job walks its patterns' members as they stand.
 * - **The one edge** where restoring by state differs from the old snapshot of what a demote cleared:
 *   a member another feature held at the demote, freed since, is linked by the reactivate (it is a
 *   free member of the feature's pattern, as the promotion links one); the old snapshot left it free.
 * - **A page stops** before a member its transaction can't afford, and the next page goes on there.
 * - **A page that throws** is recorded, tried again shortly, parked at the third; the daily retry walks
 *   it from the start; a later decision supersedes it.
 * - **Until a page runs**, nothing reads a pin's backlink as provenance without asking the feature.
 */

import { NOTIFICATION_PREF_DEFAULTS, seasonStartMs } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { MEMBER_PAGE, MEMBER_RETRY_MS, retryParkedFeatureMembers } from './featureMembers';
import { HAZARD_WITHDRAW_REFUSALS } from './hazardWithdrawal';
import { writeAudit } from './lib/audit';
import * as recurringWork from './lib/recurringWork';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
const SEASON = 2030;
/** Pinned: 2 July 2030, mid-afternoon UTC — inside the rollover's window (UTC, GR33). */
const JULY_2 = Date.UTC(SEASON, 6, 2, 14);

const backend = () => convexTest(schema, modules);
type T = ReturnType<typeof backend>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(JULY_2);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function person(t: T, name: string, role: 'member' | 'moderator' | 'admin' = 'moderator') {
  const subject = `clerk_fm_${name}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: name,
      username: `fm${name.toLowerCase()}`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active',
      createdAt: JULY_2,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function lake(t: T, name: string) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond',
      source: 'osm',
      polygon: {
        type: 'Polygon',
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
      centroid: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean',
      createdAt: JULY_2,
    }),
  );
}

/** `n` ridges at one spot in `season`'s winter, a minute apart. */
async function pins(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  by: Id<'profiles'>,
  season: number,
  n: number,
): Promise<Id<'hazards'>[]> {
  return t.run(async (ctx) => {
    const ids: Id<'hazards'>[] = [];
    for (let i = 0; i < n; i++) {
      const reported = seasonStartMs(season) + 190 * DAY + i * 60_000;
      ids.push(
        await ctx.db.insert('hazards', {
          waterBodyId,
          type: 'pressure_ridge',
          geometryKind: 'point_radius',
          geometry: { type: 'Point', coordinates: [0.5, 0.5] },
          radiusMeters: 30,
          bbox: { minLat: 0.4995, minLng: 0.4995, maxLat: 0.5005, maxLng: 0.5005 },
          createdByUserId: by,
          photoIds: [],
          status: 'active',
          moderationStatus: 'visible',
          firstReportedAt: reported,
          lastConfirmedAt: reported,
          confirmCount: 0,
          goneCount: 0,
          createdAt: reported,
        }),
      );
    }
    return ids;
  });
}

const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

/**
 * A lake with one pattern over three winters — `lastWinter` of its pins last winter's, each a
 * Promotion candidate in this season's pass — and one of them promoted on its own first (`held`), so
 * the pattern's promotion finds a member another feature holds.
 */
async function world(lastWinter = 6) {
  const t = backend();
  const author = await person(t, 'Kim', 'member');
  const mod = await person(t, 'Avery');
  const ridge = await lake(t, 'Ridge Lake');
  for (const season of [2027, 2028]) await pins(t, ridge, author.id, season, 2);
  const recent = await pins(t, ridge, author.id, 2029, lastWinter);
  await t.mutation(internal.recurrence.maybeRunRollover, {});
  await drain(t);
  const pattern = (await t.run((ctx) =>
    ctx.db
      .query('hazardRecurrence')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', ridge))
      .first(),
  )) as Doc<'hazardRecurrence'>;
  expect(pattern.memberHazardIds).toHaveLength(4 + lastWinter);
  // A member promoted on its own: another feature holds it before the pattern is promoted.
  const held = recent.find((id) => id !== pattern.representativeHazardId) as Id<'hazards'>;
  const heldBy = await mod.as.mutation(api.bodyFeatures.promote, {
    hazardId: held,
    type: 'gas_hole',
    reason: 'its own thing',
  });
  return { t, author, mod, ridge, pattern, recent, held, heldBy };
}

/** Every member's backlink, every pass task's state, and the pass's counts. */
async function census(t: T, pattern: Doc<'hazardRecurrence'>) {
  return t.run(async (ctx) => {
    const row = await ctx.db.get(pattern._id);
    const members = [];
    for (const id of row?.memberHazardIds ?? []) {
      members.push([id, (await ctx.db.get(id))?.promotedToFeatureId ?? null]);
    }
    const tasks = (await ctx.db.query('corpusTasks').collect())
      .map((x) => [x.subjectId, x.status, x.decision ?? null])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const pass = await ctx.db
      .query('corpusPasses')
      .withIndex('by_season', (q) => q.eq('season', SEASON))
      .first();
    return {
      pattern: row?.promotedToFeatureId ?? null,
      members,
      tasks,
      pass: { total: pass?.total, decided: pass?.decided, state: pass?.state },
    };
  });
}

/** The members' jobs still waiting, oldest first: each its args. */
async function pendingJobs(t: T) {
  const rows = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
  return rows
    .filter((r) => r.name.startsWith('featureMembers') && r.state.kind === 'pending')
    .map(
      (r) =>
        r.args[0] as {
          featureId: Id<'bodyFeatures'>;
          actionId: Id<'moderationActions'>;
          start: number;
        },
    );
}

/** The first page of each waiting job, run by hand in `order` (0 = oldest first); then every page left. */
async function runJobs(t: T, order: 'oldestFirst' | 'newestFirst') {
  const jobs = await pendingJobs(t);
  if (order === 'newestFirst') jobs.reverse();
  for (const args of jobs) await t.mutation(internal.featureMembers.run, args);
  await drain(t);
}

const promote = (who: { as: ReturnType<T['withIdentity']> }, pattern: Doc<'hazardRecurrence'>) =>
  who.as.mutation(api.recurrence.promoteFromRecurrence, {
    recurrenceId: pattern._id,
    type: 'recurring_pressure_ridge',
    reason: 'every winter',
  });

const newestActionOn = async (t: T, featureId: Id<'bodyFeatures'>) =>
  (
    await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) => q.eq('targetType', 'bodyFeature').eq('targetId', featureId))
        .order('desc')
        .first(),
    )
  )?._id as Id<'moderationActions'>;

describe('the decision writes its own state; its job links the members (B01-7d)', () => {
  test('a promotion stamps the feature, records the list and leaves the pins to the job', async () => {
    const { t, mod, pattern, held, heldBy } = await world();
    const featureId = await promote(mod, pattern);
    const feature = (await t.run((ctx) => ctx.db.get(featureId))) as Doc<'bodyFeatures'>;
    const actionId = await newestActionOn(t, featureId);
    expect(feature.linkActionId).toBe(actionId);
    const snapshot = await t.run((ctx) =>
      ctx.db
        .query('auditSnapshots')
        .withIndex('by_action', (q) => q.eq('actionId', actionId))
        .collect(),
    );
    expect(snapshot.map((s) => s.payload)).toEqual([{ members: pattern.memberHazardIds }]);
    // No pin is linked yet; the pattern's own task is decided, its pins' wait.
    const before = await census(t, pattern);
    expect(before.members.filter(([, f]) => f === featureId)).toHaveLength(0);
    expect(await pendingJobs(t)).toEqual([{ featureId, actionId, start: 0 }]);
    await drain(t);
    const after = await census(t, pattern);
    for (const [id, f] of after.members) expect(f).toBe(id === held ? heldBy : featureId);
    const decided = await t.run((ctx) =>
      ctx.db
        .query('corpusTasks')
        .withIndex('by_decision_action', (q) => q.eq('decisionActionId', actionId))
        .collect(),
    );
    // The pattern's task and every last-winter pin's but the held one, decided with the row.
    expect(decided).toHaveLength(1 + 5);
    expect(decided.every((x) => x.decidedByUserId === mod.id)).toBe(true);
    expect(after.pass).toMatchObject({ state: 'done' });
  });

  for (const order of ['oldestFirst', 'newestFirst'] as const) {
    test(`promote, undone at once: as before, whichever job runs first (${order})`, async () => {
      const { t, mod, pattern } = await world();
      const before = await census(t, pattern);
      const featureId = await promote(mod, pattern);
      await mod.as.mutation(api.undo.run, {
        actionId: await newestActionOn(t, featureId),
        reason: 'not yet',
      });
      await runJobs(t, order);
      expect(await census(t, pattern)).toEqual(before);
    });

    test(`demote, reactivated at once: as before, whichever job runs first (${order})`, async () => {
      const { t, mod, pattern } = await world();
      const featureId = await promote(mod, pattern);
      await drain(t);
      const before = await census(t, pattern);
      const demoted = await mod.as.mutation(api.bodyFeatures.demote, {
        bodyFeatureId: featureId,
        reason: 'a one-off',
      });
      await mod.as.mutation(api.undo.run, { actionId: demoted.actionId });
      await runJobs(t, order);
      expect(await census(t, pattern)).toEqual(before);
    });

    test(`reactivate, undone at once: as before, whichever job runs first (${order})`, async () => {
      const { t, mod, pattern } = await world();
      const featureId = await promote(mod, pattern);
      await drain(t);
      await mod.as.mutation(api.bodyFeatures.demote, { bodyFeatureId: featureId, reason: 'r' });
      await drain(t);
      const before = await census(t, pattern);
      const back = await mod.as.mutation(api.bodyFeatures.reactivate, { bodyFeatureId: featureId });
      await mod.as.mutation(api.undo.run, { actionId: back.actionId, reason: 'not yet' });
      await runJobs(t, order);
      expect(await census(t, pattern)).toEqual(before);
    });
  }

  test('one page of the promotion’s job, then the undo, then the rest: as before', async () => {
    const { t, mod, pattern } = await world(MEMBER_PAGE + 20);
    const before = await census(t, pattern);
    const featureId = await promote(mod, pattern);
    const [first] = await pendingJobs(t);
    await t.mutation(internal.featureMembers.run, first as NonNullable<typeof first>);
    const half = await census(t, pattern);
    expect(half.members.filter(([, f]) => f === featureId)).toHaveLength(MEMBER_PAGE - 1);
    await mod.as.mutation(api.undo.run, {
      actionId: await newestActionOn(t, featureId),
      reason: 'not yet',
    });
    // The promotion's next page is waiting beside the demote's job: it finds the feature owned by the
    // demote now, and stops.
    const waiting = await pendingJobs(t);
    expect(waiting.map((j) => j.start)).toEqual([0, MEMBER_PAGE, 0]);
    await t.mutation(internal.featureMembers.run, waiting[1] as NonNullable<(typeof waiting)[1]>);
    await drain(t);
    expect(await census(t, pattern)).toEqual(before);
  });

  test('a pin that joined the pattern after its promotion is never linked by a reactivate', async () => {
    const { t, mod, ridge, author, pattern } = await world();
    const featureId = await promote(mod, pattern);
    await drain(t);
    // A recompute adds a member to a promoted pattern, and links none.
    const [joined] = await pins(t, ridge, author.id, 2029, 1);
    await t.run(async (ctx) => {
      const row = (await ctx.db.get(pattern._id)) as Doc<'hazardRecurrence'>;
      await ctx.db.patch(pattern._id, {
        memberHazardIds: [...row.memberHazardIds, joined as Id<'hazards'>],
      });
    });
    const before = await census(t, pattern);
    const demoted = await mod.as.mutation(api.bodyFeatures.demote, {
      bodyFeatureId: featureId,
      reason: 'r',
    });
    await drain(t);
    await mod.as.mutation(api.undo.run, { actionId: demoted.actionId });
    await drain(t);
    expect(await census(t, pattern)).toEqual(before);
    expect((await t.run((ctx) => ctx.db.get(joined as Id<'hazards'>)))?.promotedToFeatureId).toBe(
      undefined,
    );
  });

  test('the edge: a member another feature held at the demote, freed since, is linked by the reactivate', async () => {
    const { t, mod, pattern, held, heldBy } = await world();
    const featureId = await promote(mod, pattern);
    await drain(t);
    await mod.as.mutation(api.bodyFeatures.demote, { bodyFeatureId: featureId, reason: 'r' });
    await drain(t);
    // The other feature goes, and its pin with it is free.
    await mod.as.mutation(api.bodyFeatures.demote, { bodyFeatureId: heldBy, reason: 'r' });
    await drain(t);
    expect((await t.run((ctx) => ctx.db.get(held)))?.promotedToFeatureId).toBeUndefined();
    await mod.as.mutation(api.bodyFeatures.reactivate, { bodyFeatureId: featureId });
    await drain(t);
    // Linked, as the promotion links a free member of its pattern — and its task decided with it.
    expect((await t.run((ctx) => ctx.db.get(held)))?.promotedToFeatureId).toBe(featureId);
    const task = (await t.run((ctx) => ctx.db.query('corpusTasks').collect())).find(
      (x) => x.subjectId === held,
    );
    expect(task).toMatchObject({ status: 'decided', decision: 'promoted' });
  });

  test('a feature from before the job: a demote walks its patterns’ members as they stand', async () => {
    const { t, mod, pattern } = await world();
    const featureId = await promote(mod, pattern);
    await drain(t);
    // As a promotion before the job left it: no decision named on the feature.
    await t.run((ctx) => ctx.db.patch(featureId, { linkActionId: undefined }));
    const demoted = await mod.as.mutation(api.bodyFeatures.demote, {
      bodyFeatureId: featureId,
      reason: 'r',
    });
    const snapshot = await t.run((ctx) =>
      ctx.db
        .query('auditSnapshots')
        .withIndex('by_action', (q) => q.eq('actionId', demoted.actionId))
        .collect(),
    );
    // Every member but the pin it came from, which the demote cleared itself.
    expect(snapshot.map((s) => s.payload)).toEqual([
      { members: pattern.memberHazardIds.filter((id) => id !== pattern.representativeHazardId) },
    ]);
    await drain(t);
    const after = await census(t, pattern);
    expect(after.members.filter(([, f]) => f === featureId)).toEqual([]);
  });

  test('a feature from a pin hands no list: its decisions stamp the row and schedule nothing', async () => {
    const { t, mod, heldBy } = await world();
    await drain(t);
    const demoted = await mod.as.mutation(api.bodyFeatures.demote, {
      bodyFeatureId: heldBy,
      reason: 'r',
    });
    expect((await t.run((ctx) => ctx.db.get(heldBy)))?.linkActionId).toBe(demoted.actionId);
    expect(await pendingJobs(t)).toEqual([]);
    const back = await mod.as.mutation(api.bodyFeatures.reactivate, { bodyFeatureId: heldBy });
    expect((await t.run((ctx) => ctx.db.get(heldBy)))?.linkActionId).toBe(back.actionId);
    expect(await pendingJobs(t)).toEqual([]);
  });

  test('a page stops before a member it can’t afford; the next page goes on from there', async () => {
    const { t, mod, pattern } = await world();
    const featureId = await promote(mod, pattern);
    const [first] = await pendingJobs(t);
    let asked = 0;
    const real = recurringWork.affords;
    vi.spyOn(recurringWork, 'affords').mockImplementation(async (ctx, budget) => {
      asked++;
      return asked >= 3 ? false : real(ctx, budget);
    });
    await t.mutation(internal.featureMembers.run, first as NonNullable<typeof first>);
    // Three members walked (the first is never asked about), the next page from the fourth.
    expect((await pendingJobs(t)).at(-1)).toEqual({ ...first, start: 3 });
    vi.mocked(recurringWork.affords).mockRestore();
    await drain(t);
    const after = await census(t, pattern);
    expect(after.members.filter(([, f]) => f === featureId)).toHaveLength(
      pattern.memberHazardIds.length - 1,
    );
  });

  test('a page of heavy pins stops at its write cap; the next waits a moment, and goes on', async () => {
    const { t, mod, pattern } = await world(150);
    // Each pin a 1,000-vertex line: a patch rewrites the whole pin (~25 KB), so the cap comes first.
    const line = {
      type: 'LineString' as const,
      coordinates: Array.from({ length: 1_000 }, (_, k) => [
        0.3 + k * 0.0004,
        0.5 + (k % 7) * 1e-5,
      ]),
    };
    await t.run(async (ctx) => {
      for (const id of pattern.memberHazardIds) {
        await ctx.db.patch(id, {
          geometryKind: 'line',
          geometry: line,
          radiusMeters: undefined,
          bufferMeters: 5,
        });
      }
    });
    const featureId = await promote(mod, pattern);
    const [first] = await pendingJobs(t);
    await t.mutation(internal.featureMembers.run, first as NonNullable<typeof first>);
    const rows = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const next = rows
      .filter((r) => r.name.startsWith('featureMembers') && r.state.kind === 'pending')
      .at(-1);
    if (next === undefined) throw new Error('no next page');
    const start = (next.args[0] as { start: number }).start;
    expect(start).toBeGreaterThan(1);
    expect(start).toBeLessThan(pattern.memberHazardIds.length);
    expect(next.scheduledTime - Date.now()).toBeGreaterThan(500);
    await drain(t);
    const after = await census(t, pattern);
    expect(after.members.filter(([, f]) => f === featureId)).toHaveLength(
      pattern.memberHazardIds.length - 1,
    );
  });

  test('a job whose feature is gone stops, and writes nothing', async () => {
    const { t, mod, pattern } = await world();
    const featureId = await promote(mod, pattern);
    await t.run((ctx) => ctx.db.delete(featureId));
    await drain(t);
    const after = await census(t, pattern);
    expect(after.members.filter(([, f]) => f === featureId)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('jobFailures').collect())).toEqual([]);
  });
});

describe('a page that throws (B01-7d)', () => {
  test('recorded, tried again shortly, parked at the third; the daily retry walks it from the start', async () => {
    const { t, mod, pattern } = await world();
    const featureId = await promote(mod, pattern);
    const actionId = await newestActionOn(t, featureId);
    const real = recurringWork.asItem;
    const spy = vi.spyOn(recurringWork, 'asItem').mockImplementation(async (key, work) => {
      if (key === featureId) throw new Error('too heavy');
      return real(key, work);
    });
    // The promotion's own scheduled run, once.
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    const failed = await t.run((ctx) => ctx.db.query('jobFailures').collect());
    expect(failed).toMatchObject([
      { job: 'featureMembers', key: featureId, scope: actionId, attempts: 1 },
    ]);
    expect(failed[0]?.parkedAt).toBeUndefined();
    // Tried again after a while, from where it stood; parked at the third.
    const retry = (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).at(
      -1,
    );
    expect(Math.abs((retry?.scheduledTime ?? 0) - (Date.now() + MEMBER_RETRY_MS))).toBeLessThan(
      1_000,
    );
    await drain(t);
    const parked = await t.run((ctx) => ctx.db.query('jobFailures').collect());
    expect(parked).toMatchObject([{ attempts: 3, parkedAt: expect.any(Number) }]);
    expect(await pendingJobs(t)).toEqual([]);
    // Machinery lists it under the cron that retries it daily (a registry cron, as Health's map needs).
    const admin = await person(t, 'Robin', 'admin');
    const health = await admin.as.query(api.recurringJobs.health, {});
    expect(health.jobs.find((j) => j.job === 'retry parked recurring work')).toMatchObject({
      parked: 1,
    });
    // Still failing, the daily retry keeps it parked and re-stamped as tried.
    await t.mutation(internal.recurringJobs.retryParkedDaily, { cutoff: Date.now() + 1 });
    expect(await t.run((ctx) => ctx.db.query('jobFailures').collect())).toMatchObject([
      { attempts: 4, retriedAt: expect.any(Number) },
    ]);
    // Fixed: the retry walks it from the start and frees it.
    spy.mockRestore();
    vi.advanceTimersByTime(DAY);
    const out = await t.mutation(internal.recurringJobs.retryParkedDaily, {});
    expect(out).toMatchObject({ freed: 1, failed: 0 });
    await drain(t);
    expect(await t.run((ctx) => ctx.db.query('jobFailures').collect())).toEqual([]);
    const after = await census(t, pattern);
    expect(after.members.filter(([, f]) => f === featureId)).toHaveLength(
      pattern.memberHazardIds.length - 1,
    );
  });

  test('a later decision supersedes a failing job: its own progress clears the row', async () => {
    const { t, mod, pattern } = await world();
    const before = await census(t, pattern);
    const featureId = await promote(mod, pattern);
    const real = recurringWork.asItem;
    const spy = vi.spyOn(recurringWork, 'asItem').mockImplementation(async (key, work) => {
      if (key === featureId) throw new Error('too heavy');
      return real(key, work);
    });
    const [first] = await pendingJobs(t);
    await t.mutation(internal.featureMembers.run, first as NonNullable<typeof first>);
    expect(await t.run((ctx) => ctx.db.query('jobFailures').collect())).toHaveLength(1);
    spy.mockRestore();
    await mod.as.mutation(api.undo.run, {
      actionId: await newestActionOn(t, featureId),
      reason: 'not yet',
    });
    await drain(t);
    expect(await t.run((ctx) => ctx.db.query('jobFailures').collect())).toEqual([]);
    expect(await census(t, pattern)).toEqual(before);
  });

  test('a later decision’s failure counts anew; a superseded job’s progress leaves it alone', async () => {
    const { t, mod, pattern } = await world();
    const featureId = await promote(mod, pattern);
    const promoted = await newestActionOn(t, featureId);
    const real = recurringWork.asItem;
    vi.spyOn(recurringWork, 'asItem').mockImplementation(async (key, work) => {
      if (key === featureId) throw new Error('too heavy');
      return real(key, work);
    });
    const [first] = await pendingJobs(t);
    await t.mutation(internal.featureMembers.run, first as NonNullable<typeof first>);
    await t.mutation(internal.featureMembers.run, first as NonNullable<typeof first>);
    const demoted = await mod.as.mutation(api.bodyFeatures.demote, {
      bodyFeatureId: featureId,
      reason: 'r',
    });
    const demoteJob = (await pendingJobs(t)).find((j) => j.actionId === demoted.actionId);
    await t.mutation(internal.featureMembers.run, demoteJob as NonNullable<typeof demoteJob>);
    expect(await t.run((ctx) => ctx.db.query('jobFailures').collect())).toMatchObject([
      { scope: demoted.actionId, attempts: 1 },
    ]);
    vi.mocked(recurringWork.asItem).mockRestore();
    // The promotion's job, superseded, stops — and leaves the demote's failure as it is.
    await t.mutation(internal.featureMembers.run, { featureId, actionId: promoted, start: 0 });
    expect(await t.run((ctx) => ctx.db.query('jobFailures').collect())).toMatchObject([
      { scope: demoted.actionId },
    ]);
  });

  test('the daily retry clears a parked job a later decision owns, or whose feature is gone', async () => {
    const { t, mod, pattern, author } = await world();
    const featureId = await promote(mod, pattern);
    await drain(t);
    const stale = await t.run((ctx) =>
      writeAudit(ctx, {
        actorId: author.id,
        action: 'promote_recurrence',
        targetType: 'bodyFeature',
        targetId: featureId,
        reason: 'r',
        metadata: {},
      }),
    );
    const parked = {
      attempts: 3,
      errorClass: 'Error',
      firstFailedAt: 1,
      lastFailedAt: 1,
      parkedAt: 1,
    };
    await t.run(async (ctx) => {
      await ctx.db.insert('jobFailures', {
        job: 'featureMembers',
        key: featureId,
        scope: stale,
        ...parked,
      });
      await ctx.db.insert('jobFailures', {
        job: 'featureMembers',
        key: 'not-a-feature',
        ...parked,
      });
    });
    const out = await t.mutation(internal.recurringJobs.retryParkedDaily, {});
    expect(out).toMatchObject({ freed: 2, failed: 0 });
    expect(await t.run((ctx) => ctx.db.query('jobFailures').collect())).toEqual([]);
  });

  test('the daily retry defers a page its transaction can’t afford', async () => {
    const { t, mod, pattern } = await world();
    const featureId = await promote(mod, pattern);
    const actionId = await newestActionOn(t, featureId);
    await t.run((ctx) =>
      ctx.db.insert('jobFailures', {
        job: 'featureMembers',
        key: featureId,
        scope: actionId,
        attempts: 3,
        errorClass: 'Error',
        firstFailedAt: 1,
        lastFailedAt: 1,
        parkedAt: 1,
      }),
    );
    vi.spyOn(recurringWork, 'affords').mockResolvedValue(false);
    expect(await t.run((ctx) => retryParkedFeatureMembers(ctx, Date.now()))).toBe('defer');
  });
});

describe('until a page runs, no backlink reads as provenance on its own (B01-7d)', () => {
  test('a demoted feature’s pins: no drawer line, and a withdrawal says why in the pattern’s words', async () => {
    const { t, mod, author, pattern, recent, held } = await world();
    const featureId = await promote(mod, pattern);
    await drain(t);
    const pin = recent.find(
      (id) => id !== held && id !== pattern.representativeHazardId,
    ) as Id<'hazards'>;
    expect((await author.as.query(api.hazards.get, { hazardId: pin }))?.promotedFeatureType).toBe(
      'recurring_pressure_ridge',
    );
    await expect(
      author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: pin }),
    ).rejects.toThrow(HAZARD_WITHDRAW_REFUSALS.feature);
    await mod.as.mutation(api.bodyFeatures.demote, { bodyFeatureId: featureId, reason: 'r' });
    // The job hasn't run: the pin still points at the feature, off the map.
    expect((await t.run((ctx) => ctx.db.get(pin)))?.promotedToFeatureId).toBe(featureId);
    expect((await author.as.query(api.hazards.get, { hazardId: pin }))?.promotedFeatureType).toBe(
      undefined,
    );
    await expect(
      author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: pin }),
    ).rejects.toThrow(HAZARD_WITHDRAW_REFUSALS.joined);
  });
});

describe('interleaved decisions: each undo reverses only its own (B01-7d review)', () => {
  /** A last-winter member of the pattern neither held by another feature nor its medoid. */
  const memberOf = (w: Awaited<ReturnType<typeof world>>) =>
    w.recent.find(
      (id) => id !== w.held && id !== w.pattern.representativeHazardId,
    ) as Id<'hazards'>;
  const taskOn = async (t: T, subjectId: string) =>
    (await t.run((ctx) => ctx.db.query('corpusTasks').collect())).find(
      (x) => x.subjectId === subjectId,
    ) as Doc<'corpusTasks'>;

  test('Co34 as built: a member promoted on its own before the job reaches it keeps its own feature; each undo takes back only its own', async () => {
    const w = await world();
    const { t, mod, pattern } = w;
    await drain(t);
    const pin = memberOf(w);
    const before = await census(t, pattern);
    const featureId = await promote(mod, pattern);
    // Before the promotion's job runs, the member's task still reads open, and is promotable alone.
    const own = await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: (await taskOn(t, pin))._id,
      verb: 'promote',
      reason: 'its own',
    });
    await drain(t);
    const ownFeature = (await t.run((ctx) => ctx.db.get(pin)))?.promotedToFeatureId;
    expect(ownFeature).not.toBe(featureId);
    // Two features on the map over the one spot: the pattern's and the pin's.
    const active = await t.run((ctx) =>
      ctx.db
        .query('bodyFeatures')
        .collect()
        .then((rows) => rows.filter((f) => f.active).map((f) => f._id)),
    );
    expect(active).toEqual(expect.arrayContaining([featureId, ownFeature]));
    expect(await taskOn(t, pin)).toMatchObject({ decisionActionId: own.actionId });
    // The pattern's undo leaves the pin's own promotion; the pin's undo then frees it.
    await mod.as.mutation(api.undo.run, {
      actionId: await newestActionOn(t, featureId),
      reason: 'not yet',
    });
    await drain(t);
    expect((await t.run((ctx) => ctx.db.get(pin)))?.promotedToFeatureId).toBe(ownFeature);
    await mod.as.mutation(api.undo.run, { actionId: own.actionId, reason: 'not yet' });
    await drain(t);
    expect(await census(t, pattern)).toEqual(before);
  });

  for (const when of ['beforeThePromotion', 'beforeItsJobRuns'] as const) {
    test(`a member left hidden ${when}: the promotion's undo leaves it hidden again`, async () => {
      const w = await world();
      const { t, mod, pattern } = w;
      await drain(t);
      const pin = memberOf(w);
      const leave = async () => {
        await mod.as.mutation(api.corpusPass.decideCandidate, {
          taskId: (await taskOn(t, pin))._id,
          verb: 'leaveHidden',
        });
      };
      if (when === 'beforeThePromotion') await leave();
      const before = await census(t, pattern);
      const featureId = await promote(mod, pattern);
      if (when === 'beforeItsJobRuns') await leave();
      // Left hidden after the promotion's own write: as before it, the pin left hidden.
      const expected =
        when === 'beforeThePromotion'
          ? before
          : {
              ...before,
              tasks: before.tasks.map((x) => (x[0] === pin ? [pin, 'decided', 'left_hidden'] : x)),
              pass: { ...before.pass, decided: (before.pass.decided ?? 0) + 1 },
            };
      await drain(t);
      // The promotion's job linked the pin and decided its task with the promotion's row.
      expect(await taskOn(t, pin)).toMatchObject({ status: 'decided', decision: 'promoted' });
      await mod.as.mutation(api.undo.run, {
        actionId: await newestActionOn(t, featureId),
        reason: 'not yet',
      });
      await drain(t);
      // The promotion's own delta is gone; the earlier Leave hidden stands.
      expect(await census(t, pattern)).toEqual(expected);
      expect(await taskOn(t, pin)).toMatchObject({ status: 'decided', decision: 'left_hidden' });
    });
  }
});
