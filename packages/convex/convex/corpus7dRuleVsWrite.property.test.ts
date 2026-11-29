/**
 * **One rule, two answers, for the Pre-Season Pass's lanes — proved by property** (B01-7d, as 7b's and
 * 7c's): for random worlds, what the reads offer is what the writes do.
 *
 * A world is the July run's real opening over a lake with a pattern seen in three winters and a pin of
 * last winter (and a second lake with a known feature), then the subject moved as the spec says —
 * decided in the lane, or changed elsewhere (suppressed, promoted, made stale, hidden, merged away),
 * or its pass ended by the next season's opening (D328) — for a moderator or an admin.
 *
 * - **Recurrence** (*Promote*, *Suppress*, *Recompute this lake*; the Suppressed tab's *Unsuppress*),
 * - **Promotion candidates** (*Promote*, *Leave hidden*, *Reopen*),
 * - **Known features** (*Demote*, *Reactivate*):
 *
 * for one verb a run, the item's `can` (`corpusTasks.item`) equals the row's wherever the subject has
 * a row on a tab (the list's light path off the lake's library row, B01-7d), and the write agrees: a
 * verb allowed is accepted; a verb refused is refused in the same sentence; a verb not drawn is
 * refused. *Recompute this lake* is a lake's action, not the task's: its write asks only the
 * capability, so it holds one way (allowed ⇒ accepted).
 *
 * `CORPUS_PROPERTY_RUNS` scales the runs.
 */

import {
  featureRef,
  hazardRef,
  NOTIFICATION_PREF_DEFAULTS,
  patternRef,
  seasonStartMs,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import type { CorpusCan } from './lib/corpusRules';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
const SEASON = 2030;
const JULY_2 = Date.UTC(SEASON, 6, 2, 14);
const RUNS = Math.max(1, Number(process.env.CORPUS_PROPERTY_RUNS ?? 1));

afterEach(() => {
  vi.useRealTimers();
});

const backend = () => convexTest(schema, modules);
type T = ReturnType<typeof backend>;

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
  return t.run(async (ctx) => {
    const id = await ctx.db.insert('waterBodies', {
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
    });
    // Its library row, so a row reads the light path (B01-7d).
    await ctx.db.insert('bodyLibraryRows', {
      waterBodyId: id,
      scope: '*',
      lane: 'active',
      standing: 'active',
      name,
      nameKey: name.toLocaleLowerCase('en-US'),
      aliases: [],
      searchText: name,
      bodyClass: 'lakePond',
      classKey: 'lake or pond',
      states: ['NH'],
      statesKey: 'NH',
      areaAsc: 1,
      areaDesc: 1,
      outline: 'catalog',
      hasPutIns: false,
      completeHave: 0,
      completeOf: 8,
      missing: [],
      complete: 'under-8',
      asks: 0,
      asksCapped: false,
      asksWaiting: false,
      reports: 0,
      reportsCapped: false,
      reportsSeason: SEASON,
      everReported: false,
      curated: false,
      intake: false,
      awaitingEnrichment: false,
      changedAsc: 1,
      changedDesc: -1,
      refreshedAt: Date.now(),
    });
    return id;
  });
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

const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

type PatternState = 'open' | 'suppressed' | 'suppressedSince' | 'promotedSince' | 'stale' | 'ended';
type PinState = 'open' | 'leftHidden' | 'promotedSince' | 'hiddenSince' | 'mergedSince' | 'ended';
type FeatureState = 'active' | 'demoted' | 'demotedUnrecorded';
type Spec =
  | {
      lane: 'recurrence';
      state: PatternState;
      verb: 'promotePattern' | 'suppressPattern' | 'recompute' | 'unsuppressPattern';
      role: 'moderator' | 'admin';
    }
  | {
      lane: 'promotion';
      state: PinState;
      verb: 'promoteCandidate' | 'leaveHidden' | 'reopenCandidate';
      role: 'moderator' | 'admin';
    }
  | {
      lane: 'knownFeatures';
      state: FeatureState;
      verb: 'demoteFeature' | 'reactivateFeature';
      role: 'moderator' | 'admin';
    };

const role = fc.constantFrom('moderator' as const, 'admin' as const);
const SPEC: fc.Arbitrary<Spec> = fc.oneof(
  fc.record({
    lane: fc.constant('recurrence' as const),
    state: fc.constantFrom<PatternState>(
      'open',
      'suppressed',
      'suppressedSince',
      'promotedSince',
      'stale',
      'ended',
    ),
    verb: fc.constantFrom(
      'promotePattern' as const,
      'suppressPattern' as const,
      'recompute' as const,
      'unsuppressPattern' as const,
    ),
    role,
  }),
  fc.record({
    lane: fc.constant('promotion' as const),
    state: fc.constantFrom<PinState>(
      'open',
      'leftHidden',
      'promotedSince',
      'hiddenSince',
      'mergedSince',
      'ended',
    ),
    verb: fc.constantFrom(
      'promoteCandidate' as const,
      'leaveHidden' as const,
      'reopenCandidate' as const,
    ),
    role,
  }),
  fc.record({
    lane: fc.constant('knownFeatures' as const),
    state: fc.constantFrom<FeatureState>('active', 'demoted', 'demotedUnrecorded'),
    verb: fc.constantFrom('demoteFeature' as const, 'reactivateFeature' as const),
    role,
  }),
);

/** The world a spec names, opened by the real July run, its subject moved as the spec says. */
async function worldOf(spec: Spec) {
  vi.useFakeTimers();
  vi.setSystemTime(JULY_2);
  const t = backend();
  const author = await person(t, 'author', 'member');
  const viewer = await person(t, 'viewer', spec.role);
  const ridge = await lake(t, 'Ridge Lake', 0);
  for (const season of [SEASON - 3, SEASON - 2]) await pin(t, ridge, author.id, season, 0);
  const ridgePin = await pin(t, ridge, author.id, SEASON - 1, 0);
  const gas = await lake(t, 'Gas Pond', 5);
  const gasPin = await pin(t, gas, author.id, SEASON - 1, 5);
  await t.mutation(internal.recurrence.maybeRunRollover, {});
  await drain(t);
  const pattern = (await t.run((ctx) =>
    ctx.db
      .query('hazardRecurrence')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', ridge))
      .first(),
  )) as Doc<'hazardRecurrence'>;
  const taskOf = (subjectId: string) =>
    t.run(async (ctx) =>
      (await ctx.db.query('corpusTasks').collect()).find((x) => x.subjectId === subjectId),
    );
  const feature = await t.run((ctx) =>
    ctx.db.insert('bodyFeatures', {
      waterBodyId: gas,
      type: 'recurring_pressure_ridge',
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [5.5, 0.5] },
      radiusMeters: 30,
      bbox: { minLat: 0.4995, minLng: 5.4995, maxLat: 0.5005, maxLng: 5.5005 },
      active: true,
      addedByUserId: viewer.id,
      createdAt: Date.now(),
    }),
  );
  const ended = async () =>
    t.run((ctx) =>
      ctx.db.insert('corpusPasses', {
        season: SEASON + 1,
        state: 'open',
        startedAt: Date.now(),
        total: 0,
        decided: 0,
        oneWinter: 0,
        skippedBodies: 0,
      }),
    );
  if (spec.lane === 'recurrence') {
    const task = await taskOf(pattern._id);
    switch (spec.state) {
      case 'suppressed':
        await viewer.as.mutation(api.corpusPass.decidePattern, {
          taskId: (task as Doc<'corpusTasks'>)._id,
          verb: 'suppress',
          reason: 'a shadow',
        });
        break;
      case 'suppressedSince':
        await t.run((ctx) => ctx.db.patch(pattern._id, { suppressedAt: Date.now() }));
        break;
      case 'promotedSince':
        await t.run((ctx) => ctx.db.patch(pattern._id, { promotedToFeatureId: feature }));
        break;
      case 'stale':
        await t.run((ctx) => ctx.db.patch(pattern._id, { staleSince: Date.now() }));
        break;
      case 'ended':
        await ended();
        break;
    }
  } else if (spec.lane === 'promotion') {
    const task = (await taskOf(gasPin)) as Doc<'corpusTasks'>;
    switch (spec.state) {
      case 'leftHidden':
        await viewer.as.mutation(api.corpusPass.decideCandidate, {
          taskId: task._id,
          verb: 'leaveHidden',
        });
        break;
      case 'promotedSince':
        await t.run((ctx) => ctx.db.patch(gasPin, { promotedToFeatureId: feature }));
        break;
      case 'hiddenSince':
        await t.run((ctx) => ctx.db.patch(gasPin, { moderationStatus: 'hidden' }));
        break;
      case 'mergedSince':
        await t.run((ctx) => ctx.db.patch(gasPin, { mergedIntoHazardId: ridgePin }));
        break;
      case 'ended':
        await ended();
        break;
    }
  } else if (spec.state === 'demoted') {
    await viewer.as.mutation(api.bodyFeatures.demote, {
      bodyFeatureId: feature,
      reason: 'gone from the map',
    });
    await drain(t);
  } else if (spec.state === 'demotedUnrecorded') {
    await t.run((ctx) => ctx.db.patch(feature, { active: false }));
  }
  return { t, viewer, ridge, gas, pattern, gasPin, feature, taskOf };
}

/** The write for a verb, as the handler sends it. */
async function write(w: Awaited<ReturnType<typeof worldOf>>, spec: Spec): Promise<string | null> {
  const as = w.viewer.as;
  try {
    if (spec.lane === 'recurrence') {
      const task = (await w.taskOf(w.pattern._id)) as Doc<'corpusTasks'>;
      if (spec.verb === 'promotePattern') {
        await as.mutation(api.corpusPass.decidePattern, {
          taskId: task._id,
          verb: 'promote',
          type: 'recurring_pressure_ridge',
          reason: 'every winter',
        });
      } else if (spec.verb === 'suppressPattern') {
        await as.mutation(api.corpusPass.decidePattern, {
          taskId: task._id,
          verb: 'suppress',
          reason: 'a shadow',
        });
      } else if (spec.verb === 'unsuppressPattern') {
        await as.mutation(api.recurrence.unsuppress, {
          recurrenceId: w.pattern._id,
          reason: 'real',
        });
      } else {
        await as.mutation(api.recurrence.recomputeForBody, { waterBodyId: w.ridge });
      }
    } else if (spec.lane === 'promotion') {
      const task = (await w.taskOf(w.gasPin)) as Doc<'corpusTasks'>;
      if (spec.verb === 'promoteCandidate') {
        await as.mutation(api.corpusPass.decideCandidate, {
          taskId: task._id,
          verb: 'promote',
          reason: 'open every January',
        });
      } else if (spec.verb === 'leaveHidden') {
        await as.mutation(api.corpusPass.decideCandidate, {
          taskId: task._id,
          verb: 'leaveHidden',
        });
      } else {
        await as.mutation(api.corpusPass.reopenCorpusTask, { taskId: task._id });
      }
    } else if (spec.verb === 'demoteFeature') {
      await as.mutation(api.bodyFeatures.demote, { bodyFeatureId: w.feature, reason: 'not there' });
    } else {
      await as.mutation(api.bodyFeatures.reactivate, { bodyFeatureId: w.feature });
    }
    return null;
  } catch (e) {
    const data = (e as { data?: unknown }).data;
    return typeof data === 'string' ? data : (e as Error).message;
  }
}

/** The item's `can`, and the row's where the subject has one on a tab. */
async function cansOf(w: Awaited<ReturnType<typeof worldOf>>, spec: Spec) {
  const as = w.viewer.as;
  const ref =
    spec.lane === 'recurrence'
      ? patternRef(w.pattern._id)
      : spec.lane === 'promotion'
        ? hazardRef(w.gasPin)
        : featureRef(w.feature);
  const read = await as.query(api.corpusTasks.item, { ref, lane: spec.lane });
  const itemCan = read.item !== null && 'can' in read.item ? (read.item.can as CorpusCan) : null;
  const tabs: (string | undefined)[] =
    spec.lane === 'recurrence'
      ? [undefined, 'suppressed', 'promoted', 'stale']
      : spec.lane === 'promotion'
        ? [undefined, 'promoted', 'leftHidden']
        : [undefined, 'demoted'];
  const rowCans: CorpusCan[] = [];
  let ownCan: CorpusCan | null = null;
  const subject =
    spec.lane === 'recurrence' ? w.pattern._id : spec.lane === 'promotion' ? w.gasPin : w.feature;
  for (const tab of tabs) {
    const page = await as.query(api.corpusTasks.listPage, {
      lane: spec.lane,
      ...(tab !== undefined && { tab }),
    });
    for (const row of page.rows) {
      const id =
        'pattern' in row
          ? row.pattern
          : 'hazard' in row
            ? row.hazard
            : 'feature' in row
              ? row.feature
              : null;
      if (id !== subject || !('can' in row)) continue;
      // A task's row, or a subject's own (a read-only tab's pattern; a known feature, no task).
      const isTask = 'taskId' in row && row.taskId !== undefined;
      if (spec.lane === 'knownFeatures') {
        // A known feature's row offers no verb (the item alone does, read whole), so no lighter
        // answer on the row can offer *Reactivate* where the item refuses it.
        expect(row.can, `a Known features row's can (${JSON.stringify(spec)})`).toEqual({});
      } else if (isTask) rowCans.push(row.can as CorpusCan);
      else ownCan = row.can as CorpusCan;
    }
  }
  return { itemCan, rowCans, ownCan };
}

/** One spec's world: its reads, then its write, held to each other. */
async function check(spec: Spec) {
  const w = await worldOf(spec);
  const { itemCan, rowCans, ownCan } = await cansOf(w, spec);
  // *Unsuppress* is a Suppressed tab's own pattern row's (no task): its can is that row's.
  const can: CorpusCan =
    spec.lane === 'recurrence' && spec.verb === 'unsuppressPattern'
      ? (ownCan ?? {})
      : (itemCan ?? {});
  // The row's can (the light path) equals the item's wherever the subject's row is listed.
  if (itemCan !== null) {
    for (const rc of rowCans) expect(rc, JSON.stringify(spec)).toEqual(itemCan);
  }
  const drawn = spec.verb in can;
  const rule = can[spec.verb];
  const refused = await write(w, spec);
  const what = `${JSON.stringify(spec)} can=${JSON.stringify(can)} write=${refused}`;
  if (drawn && rule === null) expect(refused, what).toBeNull();
  else if (spec.verb === 'recompute') {
    vi.useRealTimers();
    return;
  } else if (drawn) expect(refused, what).toBe(rule);
  else expect(refused, what).not.toBeNull();
  vi.useRealTimers();
}

describe('the pass lanes: what the reads offer is what the writes do (B01-7d)', () => {
  test('for every lane, state, verb and role', { timeout: 600_000 }, async () => {
    // Every spec there is (the domain is finite: each lane × state × verb × role), all of them
    // CORPUS_PROPERTY_RUNS times — never a sample that can miss a corner.
    const all = fc.sample(SPEC, { numRuns: 2_000, seed: 1 });
    const specs = [...new Map(all.map((x) => [JSON.stringify(x), x])).values()];
    expect(specs.length).toBe(96);
    for (let run = 0; run < RUNS; run++) for (const spec of specs) await check(spec);
  });
});
