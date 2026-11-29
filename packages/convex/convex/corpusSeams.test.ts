/**
 * **B01-7b's seams, behavior-neutral** (the T0 commit): what the seams land that S4, S5 and W3 build
 * on, held to what it does before they do.
 *
 * - `mergeBodyInto`'s two options: `metadata` joins the merge row's own (a fold's record, which the
 *   unmerge reads), never in place of the merge's keys; `decides` takes the person deciding.
 * - The unmerge of a merge that records a fold runs as before while `undoFold` is a stub.
 * - A pair's key names both bodies in one order, so either body finds the same task.
 * - The writer files no task in B01-7b's lanes until their builders land them.
 */

import { NOTIFICATION_PREF_DEFAULTS } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { describe, expect, test } from 'vitest';
import type { Doc, Id } from './_generated/dataModel';
import { pairKeyOf } from './lib/corpusTaskKinds/pairs';
import { CORPUS_TASK_LANES_6A } from './lib/corpusTaskRepair';
import { CORPUS_TASK_REASONS, isTaskReason, reasonOfLane } from './lib/corpusTasks';
import schema from './schema';
import { mergeBodyInto } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.now();
const LNG = -72;
const LAT = 44;

const square = (r: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [LNG - r, LAT - r],
      [LNG - r, LAT + r],
      [LNG + r, LAT + r],
      [LNG + r, LAT - r],
      [LNG - r, LAT - r],
    ],
  ],
});

async function moderator(t: T): Promise<Id<'profiles'>> {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'mod',
      displayName: 'Mod Test-Person',
      username: 'mod',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'moderator',
      status: 'active',
      createdAt: NOW,
    }),
  );
}

async function body(t: T, name: string, r: number): Promise<Id<'waterBodies'>> {
  return t.run(
    async (ctx) =>
      (await ctx.db.insert('waterBodies', {
        name,
        searchText: name,
        type: 'lakePond',
        source: 'osm',
        dedupStatus: 'clean',
        polygon: square(r),
        bbox: { minLat: LAT - r, minLng: LNG - r, maxLat: LAT + r, maxLng: LNG + r },
        centroid: { lat: LAT, lng: LNG },
        surfaceAreaSqM: 1_000_000,
        createdAt: NOW,
      } as never)) as Id<'waterBodies'>,
  );
}

/** Merge `loser` into `survivor` with the given options, returning the merge row. */
async function merge(
  t: T,
  survivorId: Id<'waterBodies'>,
  loserId: Id<'waterBodies'>,
  options: Partial<Parameters<typeof mergeBodyInto>[1]> = {},
): Promise<Doc<'moderationActions'>> {
  return t.run(async (ctx) => {
    const [survivor, loser] = [await ctx.db.get(survivorId), await ctx.db.get(loserId)];
    const { actionId } = await mergeBodyInto(ctx, {
      survivor: survivor as Doc<'waterBodies'>,
      loser: loser as Doc<'waterBodies'>,
      reason: 'test',
      ...options,
    });
    return (await ctx.db.get(actionId)) as Doc<'moderationActions'>;
  });
}

describe('mergeBodyInto’s options (B01-7b)', () => {
  test('a fold’s record joins the merge row’s metadata beside the merge’s own keys', async () => {
    const t = harness();
    const actorId = await moderator(t);
    const parent = await body(t, 'Big Lake', 0.02);
    const orphan = await body(t, 'Little Bay', 0.005);
    const childId = 'child-1';
    // The record names a task; this one stands on a third body, since the writer can't yet read a
    // task in a lane it files nothing in (its builder's to land).
    const elsewhere = await body(t, 'Elsewhere', 0.001);
    const taskId = await t.run((ctx) =>
      ctx.db.insert('corpusTasks', {
        key: `reason:bay-without-parent:${elsewhere}`,
        kind: 'reason',
        lane: 'orphanBays',
        facet: 'notRecorded',
        status: 'open',
        rankKey: 0,
        filedAt: NOW,
        waterBodyId: elsewhere,
        subjectId: elsewhere,
        refreshedAt: NOW,
      }),
    );
    const row = await merge(t, parent, orphan, {
      actorId,
      metadata: { fold: { as: 'bay', childId, taskId } },
    });
    expect(row.action).toBe('merge_waterbody');
    expect(row.metadata).toMatchObject({
      survivorId: parent,
      changeSet: true,
      fold: { as: 'bay', childId, taskId },
    });
  });

  test('a merge with neither option records what it always did', async () => {
    const t = harness();
    const parent = await body(t, 'Big Lake', 0.02);
    const twin = await body(t, 'Big Lake', 0.0199);
    const row = await merge(t, parent, twin);
    expect(Object.keys(row.metadata as object).sort()).toEqual([
      'changeSet',
      'repointed',
      'survivorId',
    ]);
  });

  test('a merge that decides a task takes the person deciding it, refused before any write', async () => {
    const t = harness();
    const parent = await body(t, 'Big Lake', 0.02);
    const twin = await body(t, 'Big Lake', 0.0199);
    const taskId = await t.run((ctx) =>
      ctx.db.insert('corpusTasks', {
        key: `dup:${parent}:${twin}`,
        kind: 'pair',
        lane: 'duplicates',
        facet: 'suspected',
        status: 'open',
        rankKey: 0,
        filedAt: NOW,
        waterBodyId: parent,
        pairedWaterBodyId: twin,
        subjectId: `${parent}:${twin}`,
        refreshedAt: NOW,
      }),
    );
    await expect(
      merge(t, parent, twin, { decides: { taskId, decision: 'merged' } }),
    ).rejects.toThrow('takes the person deciding it');
    expect((await t.run((ctx) => ctx.db.get(twin)))?.dedupStatus).toBe('clean');
  });
});

describe('the pair kind’s key and the writer’s lanes (B01-7b seams)', () => {
  test('a pair’s key names both bodies, lesser first, from either side', () => {
    const a = 'k1aaaa' as Id<'waterBodies'>;
    const b = 'k9zzzz' as Id<'waterBodies'>;
    expect(pairKeyOf(a, b)).toBe(`dup:${a}:${b}`);
    expect(pairKeyOf(b, a)).toBe(pairKeyOf(a, b));
  });

  test('the writer files 7a’s two reasons, the Duplicates lane’s two and the orphan bay’s', () => {
    expect([...CORPUS_TASK_REASONS].sort()).toEqual([
      'bay-without-parent',
      'class-conflict',
      'duplicate-candidate',
      'name-conflict',
      'same-source-duplicate',
    ]);
    expect(isTaskReason('duplicate-candidate')).toBe(true);
    expect(isTaskReason('bay-without-parent')).toBe(true);
    expect(isTaskReason('class-dissent')).toBe(false);
    expect(reasonOfLane('nameConflicts')).toBe('name-conflict');
    expect(reasonOfLane('orphanBays')).toBe('bay-without-parent');
    // Duplicates holds two reasons: a task's own is read from the task.
    expect(() => reasonOfLane('duplicates')).toThrow('duplicates has no one reason');
    // The repair counts each filed lane once — Chord re-fits' too, from B01-7c; the pass's two, B01-7d.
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
});
