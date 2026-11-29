/**
 * **A known feature's demote and reactivate, against this season's Pre-Season Pass** (B01-7d, GR35,
 * GR46, GR49): the pass follows its subjects, so a demote sends the feature's pattern (and its pins'
 * Promotion candidates tasks) back open — the pass with them — and a reactivate decides them again
 * with its own row; History's undo of each moves them back. Known features never writes a task
 * itself: S8's `syncPassTask` does, in the decision for the pattern and in its members' job
 * (`featureMembers.ts`) for their pins. The item says, before the demote, that
 * the pattern goes back to Recurrence (GR49), and the Hazards tab counts it in the pass.
 */

import { NOTIFICATION_PREF_DEFAULTS, seasonStartMs } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
const SEASON = 2030;
/** Pinned: 2 July 2030, mid-afternoon UTC — inside the rollover's window (UTC, GR33). */
const JULY_2 = Date.UTC(SEASON, 6, 2, 14);

const backend = () => convexTest(schema, modules);
type T = ReturnType<typeof backend>;

afterEach(() => {
  vi.useRealTimers();
});

async function person(t: T, name: string, role: 'member' | 'moderator' = 'moderator') {
  const subject = `clerk_kfp_${name}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: name,
      username: `kfp${name.toLowerCase()}`,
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

async function pin(t: T, waterBodyId: Id<'waterBodies'>, by: Id<'profiles'>, season: number) {
  const reported = seasonStartMs(season) + 190 * DAY;
  return t.run((ctx) =>
    ctx.db.insert('hazards', {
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

/** A lake with a three-winter pattern, its last winter's pin a candidate, the season's pass open. */
async function world() {
  vi.useFakeTimers();
  vi.setSystemTime(JULY_2);
  const t = backend();
  const author = await person(t, 'Kim', 'member');
  const mod = await person(t, 'Avery');
  const ridge = await lake(t, 'Ridge Lake');
  for (const season of [2027, 2028]) await pin(t, ridge, author.id, season);
  const lastWinter = await pin(t, ridge, author.id, 2029);
  await t.mutation(internal.recurrence.maybeRunRollover, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const pattern = (await t.run((ctx) =>
    ctx.db
      .query('hazardRecurrence')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', ridge))
      .first(),
  )) as Doc<'hazardRecurrence'>;
  return { t, mod, ridge, lastWinter, pattern };
}

/** The members' job (B01-7d): every page the decisions scheduled, run. */
const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

const taskOf = async (t: T, subjectId: string) =>
  (await t.run((ctx) => ctx.db.query('corpusTasks').collect())).find(
    (x) => x.subjectId === subjectId,
  ) as Doc<'corpusTasks'>;
const passOf = (t: T) =>
  t.run((ctx) =>
    ctx.db
      .query('corpusPasses')
      .withIndex('by_season', (q) => q.eq('season', SEASON))
      .first(),
  );

describe('a known feature’s demote and reactivate in this season’s pass (GR35, GR46, GR49)', () => {
  test('the demote reopens its pattern and pin; the reactivate decides them again with its row', async () => {
    const { t, mod, ridge, lastWinter, pattern } = await world();
    expect(await passOf(t)).toMatchObject({ state: 'open', total: 2, decided: 0 });
    const featureId = await mod.as.mutation(api.recurrence.promoteFromRecurrence, {
      recurrenceId: pattern._id,
      type: 'recurring_pressure_ridge',
      reason: 'every winter',
    });
    await drain(t);
    expect(await passOf(t)).toMatchObject({ state: 'done', decided: 2 });
    // Before the demote the item says where it sends its pattern: back to Recurrence (GR49).
    expect(
      (await mod.as.query(api.corpusTasks.item, { ref: `feature:${featureId}` })).item,
    ).toMatchObject({ patternInPass: true });

    await mod.as.mutation(api.bodyFeatures.demote, {
      bodyFeatureId: featureId,
      reason: 'a one-off',
    });
    await drain(t);
    for (const id of [pattern._id, lastWinter]) {
      expect(await taskOf(t, id)).toMatchObject({ status: 'open' });
    }
    // The pass reopens, dressed at the top again (fork 13).
    expect(await passOf(t)).toMatchObject({ state: 'open', decided: 0 });
    expect(await mod.as.query(api.recurrence.waitingCountForBody, { waterBodyId: ridge })).toEqual({
      inPass: 1,
      waiting: 0,
      capped: false,
    });

    const back = await mod.as.mutation(api.bodyFeatures.reactivate, { bodyFeatureId: featureId });
    await drain(t);
    for (const id of [pattern._id, lastWinter]) {
      expect(await taskOf(t, id)).toMatchObject({
        status: 'decided',
        decision: 'promoted',
        decisionActionId: back.actionId,
        decidedByUserId: mod.id,
      });
    }
    expect(await passOf(t)).toMatchObject({ state: 'done', decided: 2 });

    // History: the reactivation undone is a demote — both reopen; that demote undone, decided again.
    await mod.as.mutation(api.undo.run, { actionId: back.actionId, reason: 'not yet' });
    await drain(t);
    for (const id of [pattern._id, lastWinter]) {
      expect((await taskOf(t, id)).status).toBe('open');
    }
    expect(await passOf(t)).toMatchObject({ state: 'open' });
    const redemote = (
      await t.run((ctx) => ctx.db.query('moderationActions').order('desc').collect())
    ).find((r) => r.action === 'demote_body_feature' && r.undoesActionId === back.actionId);
    expect(redemote).toBeDefined();
    await mod.as.mutation(api.undo.run, { actionId: redemote?._id as Id<'moderationActions'> });
    await drain(t);
    expect((await taskOf(t, pattern._id)).status).toBe('decided');
    expect(await passOf(t)).toMatchObject({ state: 'done' });
  });

  test('a feature from last winter’s pin: its demote reopens the pin’s task alone', async () => {
    const { t, mod, lastWinter, pattern } = await world();
    const featureId = await mod.as.mutation(api.bodyFeatures.promote, {
      hazardId: lastWinter,
      type: 'gas_hole',
      reason: 'the same hole',
    });
    expect((await taskOf(t, lastWinter)).status).toBe('decided');
    expect((await taskOf(t, pattern._id)).status).toBe('open');
    expect(
      (await mod.as.query(api.corpusTasks.item, { ref: `feature:${featureId}` })).item,
    ).toMatchObject({ patternInPass: false, source: { kind: 'pin' } });
    await mod.as.mutation(api.bodyFeatures.demote, { bodyFeatureId: featureId, reason: 'no' });
    expect((await taskOf(t, lastWinter)).status).toBe('open');
    expect(await passOf(t)).toMatchObject({ state: 'open', decided: 0, total: 2 });
  });
});
