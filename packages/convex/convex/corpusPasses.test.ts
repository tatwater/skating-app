/**
 * **The Pre-Season Pass's record and the rollover's gate** (B01-7d; GR32–GR34, GR38, GR39, D328).
 *
 * Every clock is a UTC instant (`Date.UTC`), the season's own zone. The run is a `runAfter(0)` chain,
 * so timers are faked before the first schedule (the trap `recurrence.test.ts` documents) and a kill
 * is simulated by stepping the scheduler a batch at a time and cancelling what is still pending —
 * the state a batch that died (a deploy, a throw) leaves: its continuation never scheduled.
 *
 * Mutation-checked (each run, seen to fail the tests named, then restored):
 *  - **G1** the gate reading `computedForSeason` again (the old "already run" read restored before
 *    the pass row): *the register's bug, pinned…* (both);
 *  - **G2** the opening's place kept in an argument rather than the row (a resumed page starts from
 *    `null`): *paged and resumable…* (counts 350, not 250);
 *  - **G3** a drained queue trusted without `discoveredAt`: *killed before discovery's first page
 *    commits…* (the pass opens with nothing computed);
 *  - **G4** a live run restarted (`busy` dropped): *a tick while the run is live does nothing*;
 *  - **G5** D328 not applied (`endPriorPasses` a no-op): *an unfinished pass ends…*;
 *  - **G6** the window's end read inclusively (`<=`): *the window: 1 July 00:00 UTC opens it…*.
 */

import {
  CRON_KILLED_AFTER_MS,
  chainLiveness,
  PASS_STATES,
  passVisibility,
  seasonStartMs,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  CANDIDATE_PAGE,
  PATTERN_PAGE,
  passRunLiveness,
  patternTally,
  ROLLOVER_JOB,
  SKIPPED_BODY,
} from './corpusPasses';
import * as cronJobsModule from './cronJobs';
import { passOfLanes } from './lib/corpusPass';
import { MAX_BODY_ATTEMPTS } from './recurrence';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
const HOUR = 3_600_000;
const SEASON = 2030;
/** 2 July 2030, 14:00 UTC: inside the season's window, past its first day. */
const JULY_2 = Date.UTC(SEASON, 6, 2, 14);

const backend = () => convexTest(schema, modules);
type T = ReturnType<typeof backend>;

function harness(now = JULY_2): T {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  return backend();
}

afterEach(() => {
  vi.useRealTimers();
});

const PREFS = {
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

async function seedUser(t: T, subject: string, role: 'member' | 'moderator' = 'member') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedBody(t: T, name = 'Test Pond') {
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
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  );
}

type HazardOpts = {
  season: number;
  day?: number;
  type?: 'pressure_ridge' | 'thin_ice';
  extra?: Partial<Doc<'hazards'>>;
};

/** A hazard at the body's center, first reported `day` days into `season`. */
async function seedHazard(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  authorId: Id<'profiles'>,
  { season, day = 190, type = 'pressure_ridge', extra = {} }: HazardOpts,
) {
  const at = seasonStartMs(season) + day * DAY;
  return t.run((ctx) =>
    ctx.db.insert('hazards', {
      waterBodyId,
      type,
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [0.5, 0.5] },
      radiusMeters: 30,
      bbox: { minLat: 0.4995, minLng: 0.4995, maxLat: 0.5005, maxLng: 0.5005 },
      createdByUserId: authorId,
      photoIds: [],
      status: 'active' as const,
      moderationStatus: 'visible' as const,
      firstReportedAt: at,
      lastConfirmedAt: at,
      confirmCount: 0,
      goneCount: 0,
      createdAt: at,
      ...extra,
    }),
  );
}

/**
 * A stored pattern row computed for `SEASON`, on a body with no hazard in the window — so the run
 * never recomputes it and the opening reads it as seeded.
 */
async function seedPatterns(
  t: T,
  authorId: Id<'profiles'>,
  n: number,
  facts: Partial<Doc<'hazardRecurrence'>> & { seasons: number[] },
) {
  const { seasons, ...rest } = facts;
  await t.run(async (ctx) => {
    const waterBodyId = await ctx.db.insert('waterBodies', {
      name: 'Seeded',
      searchText: 'Seeded',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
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
      },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    });
    // A member from long before the window: discovery never sees it.
    const old = Date.UTC(2015, 0, 10);
    const member = await ctx.db.insert('hazards', {
      waterBodyId,
      type: 'pressure_ridge',
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [0.5, 0.5] },
      radiusMeters: 30,
      bbox: { minLat: 0.4995, minLng: 0.4995, maxLat: 0.5005, maxLng: 0.5005 },
      createdByUserId: authorId,
      photoIds: [],
      status: 'active',
      moderationStatus: 'visible',
      firstReportedAt: old,
      lastConfirmedAt: old,
      confirmCount: 0,
      goneCount: 0,
      createdAt: old,
    });
    for (let i = 0; i < n; i++) {
      await ctx.db.insert('hazardRecurrence', {
        waterBodyId,
        family: 'ridge',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [0.5, 0.5] },
        radiusMeters: 30,
        bbox: { minLat: 0.4995, minLng: 0.4995, maxLat: 0.5005, maxLng: 0.5005 },
        memberHazardIds: [member],
        representativeHazardId: member,
        seasonsObserved: seasons,
        windowSeasons: 4,
        firstReportedDayOfSeasonP25: 180,
        firstReportedDayOfSeasonP75: 200,
        distinctAuthorCount: 1,
        priority: i,
        publiclyVisible: false,
        computedAt: Date.now(),
        computedForSeason: SEASON,
        ...rest,
      });
    }
  });
}

const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

/**
 * A lake of MAX_BODY_HAZARDS pins in the window, each at the vertex cap (500): its recompute reads
 * past a transaction's 16 MiB, every time (the harness's stand-in for the 1 s limit it can't enforce).
 */
async function poisonedLake(t: T, authorId: Id<'profiles'>): Promise<Id<'waterBodies'>> {
  const poisoned = await seedBody(t, 'Huge Lake');
  // A lake of MAX_BODY_HAZARDS pins in the window, each at the vertex cap (500): its recompute
  // reads past a transaction's 16 MiB, every time.
  const ring = Array.from({ length: 499 }, (_, i) => {
    const a = (2 * Math.PI * i) / 499;
    return [0.5 + 0.001 * Math.cos(a), 0.5 + 0.001 * Math.sin(a)];
  });
  ring.push(ring[0] as number[]);
  for (let batch = 0; batch < 2_000; batch += 200) {
    await t.run(async (ctx) => {
      for (let i = batch; i < batch + 200; i++) {
        const at = seasonStartMs(2028) + 190 * DAY + i * 60_000;
        await ctx.db.insert('hazards', {
          waterBodyId: poisoned,
          type: 'pressure_ridge',
          geometryKind: 'polygon',
          geometry: { type: 'Polygon', coordinates: [ring] },
          bbox: { minLat: 0.499, minLng: 0.499, maxLat: 0.501, maxLng: 0.501 },
          createdByUserId: authorId,
          photoIds: [],
          status: 'active',
          moderationStatus: 'visible',
          firstReportedAt: at,
          lastConfirmedAt: at,
          confirmCount: 0,
          goneCount: 0,
          createdAt: at,
        });
      }
    });
  }
  return poisoned;
}

const tick = (t: T) => t.mutation(internal.recurrence.maybeRunRollover, {});
const passes = (t: T) => t.run((ctx) => ctx.db.query('corpusPasses').collect());
const passOfSeason = async (t: T, season = SEASON) =>
  (await passes(t)).find((p) => p.season === season) ?? null;
const runs = (t: T) =>
  t.run((ctx) =>
    ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', ROLLOVER_JOB))
      .collect(),
  );

/** Run the next scheduled batch (one timer: the run is one chain), and wait for it. */
async function stepOne(t: T) {
  vi.advanceTimersToNextTimer();
  await t.finishInProgressScheduledFunctions();
}

/** Step batches until `until` holds (or the chain ends), then kill whatever is still pending. */
async function runUntilThenKill(t: T, until: () => Promise<boolean>, max = 500) {
  for (let i = 0; i < max && !(await until()); i++) await stepOne(t);
  await t.run(async (ctx) => {
    for (const f of await ctx.db.system.query('_scheduled_functions').collect()) {
      if (f.state.kind === 'pending') await ctx.scheduler.cancel(f._id);
    }
  });
}

/** A body whose hazards make one pattern seen in `seasons` (one pin per winter). */
async function bodyWithPattern(t: T, authorId: Id<'profiles'>, seasons: number[], name = 'Pond') {
  const body = await seedBody(t, name);
  for (const season of seasons) await seedHazard(t, body, authorId, { season });
  return body;
}

describe('the register’s bug, pinned', () => {
  test('a body merge on 2 July before the first tick, and the pass still computes that week', async () => {
    const t = harness(Date.UTC(SEASON, 6, 2, 3));
    const author = await seedUser(t, 'author');
    const body = await bodyWithPattern(t, author.id, [2027, 2028]);
    // The merge's hook recomputes the survivor for this season — the stamp the old gate read as
    // "the run already happened".
    await t.mutation(internal.recurrence.enqueueBody, { waterBodyId: body });
    const stamped = await t.run((ctx) =>
      ctx.db
        .query('hazardRecurrence')
        .withIndex('by_computed_season_and_priority', (q) => q.eq('computedForSeason', SEASON))
        .collect(),
    );
    expect(stamped).toHaveLength(1);

    // The day's tick, later on 2 July: the run starts, computes and opens the pass.
    vi.setSystemTime(Date.UTC(SEASON, 6, 2, 14));
    await tick(t);
    await drain(t);
    const pass = await passOfSeason(t);
    expect(pass).toMatchObject({ state: 'open', total: 1, decided: 0, oneWinter: 0 });
    expect((await runs(t)).map((r) => [r.outcome, r.chain?.open])).toEqual([['ok', 0]]);
  });

  test('a Recompute press on 1 July before the first tick doesn’t skip the year either', async () => {
    const t = harness(Date.UTC(SEASON, 6, 1, 0, 30));
    const author = await seedUser(t, 'author');
    const mod = await seedUser(t, 'mod', 'moderator');
    const body = await bodyWithPattern(t, author.id, [2028, 2029]);
    await mod.as.mutation(api.recurrence.recomputeForBody, { waterBodyId: body });
    vi.setSystemTime(Date.UTC(SEASON, 6, 1, 23));
    await tick(t);
    await drain(t);
    // The pattern, and the 2029 pin as last winter's promotion candidate.
    expect(await passOfSeason(t)).toMatchObject({ state: 'open', total: 2 });
  });
});

describe('the window and the gate', () => {
  test('the window: 1 July 00:00 UTC opens it, 8 July 00:00 UTC closes it', async () => {
    // (Each clock its own backend: convex-test never lets a function's clock run backwards.)
    const closed = harness(Date.UTC(SEASON, 6, 8));
    await tick(closed);
    expect(await passes(closed)).toHaveLength(0); // 8 July 00:00: the window has closed

    const t = harness(Date.UTC(SEASON, 6, 1) - 1);
    await tick(t);
    expect(await passes(t)).toHaveLength(0); // 30 June 23:59:59.999: last season's, no window
    // The cron firing late on 7 July, a second before midnight (the millisecond edge is core's
    // `rolloverWindow` test; the fake clock creeps a few ms per call here).
    vi.setSystemTime(Date.UTC(SEASON, 6, 8) - 1_000);
    await tick(t);
    await drain(t);
    expect(await passOfSeason(t)).toMatchObject({ state: 'done', total: 0 });
  });

  test('every tick of the window after the opening does nothing: one row, one run', async () => {
    const t = harness(Date.UTC(SEASON, 6, 1, 5));
    const author = await seedUser(t, 'author');
    await bodyWithPattern(t, author.id, [2027, 2029]);
    for (let day = 1; day <= 7; day++) {
      vi.setSystemTime(Date.UTC(SEASON, 6, day, 5));
      await tick(t);
      await drain(t);
    }
    expect(await passes(t)).toHaveLength(1);
    expect(await runs(t)).toHaveLength(1);
  });

  test('a tick while the run is live does nothing', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      const runId = await ctx.db.insert('cronRuns', {
        job: ROLLOVER_JOB,
        startedAt: Date.now() - HOUR,
        finishedAt: Date.now() - HOUR,
        outcome: 'ok',
        trigger: 'cron',
        chain: { open: 1, steps: 3, progressAt: Date.now() - 20 * 60_000, lines: 0 },
        keepUntil: Date.now() + 30 * DAY,
      });
      await ctx.db.insert('corpusPasses', {
        season: SEASON,
        state: 'computing',
        startedAt: Date.now() - HOUR,
        runId,
        total: 0,
        decided: 0,
        oneWinter: 0,
        skippedBodies: 0,
      });
    });
    await tick(t);
    await drain(t);
    expect(await passOfSeason(t)).toMatchObject({ state: 'computing' });
    expect(await runs(t)).toHaveLength(1);
  });

  test('every body computed but the opening never begun: the next tick begins it', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    await seedPatterns(t, author.id, 2, { seasons: [2027, 2030] });
    await t.run((ctx) =>
      ctx.db.insert('corpusPasses', {
        season: SEASON,
        state: 'computing',
        startedAt: Date.now() - DAY,
        discoveredAt: Date.now() - DAY,
        total: 0,
        decided: 0,
        oneWinter: 0,
        skippedBodies: 0,
      }),
    );
    const dry = await t.mutation(internal.corpusPasses.startNow, { season: SEASON });
    expect(dry).toEqual({ wouldStart: true, action: 'beginOpening', state: 'computing' });
    await tick(t);
    await drain(t);
    expect(await passOfSeason(t)).toMatchObject({ state: 'open', total: 2 });
  });

  test('a run whose record can’t open goes on, and the tick reports its start as its own run', async () => {
    const t = harness();
    // Another run of the job still live: `openRun` answers busy, and the pass's run goes unrecorded.
    await t.run((ctx) =>
      ctx.db.insert('cronRuns', {
        job: ROLLOVER_JOB,
        startedAt: Date.now() - 60_000,
        finishedAt: Date.now() - 60_000,
        outcome: 'ok',
        trigger: 'manual',
        chain: { open: 1, steps: 0, progressAt: Date.now() - 60_000, lines: 0 },
        keepUntil: Date.now() + 30 * DAY,
      }),
    );
    const report = await tick(t);
    expect(report).toMatchObject({ cronReport: { worked: true } });
    await drain(t);
    const pass = await passOfSeason(t);
    expect(pass?.runId).toBeUndefined();
    expect(pass?.state).toBe('done');
  });
});

describe('the opening', () => {
  test('files two-winter waiting patterns and last winter’s candidates; tallies one-winter ones', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    await seedPatterns(t, author.id, 3, { seasons: [2027, 2029] }); // filed
    await seedPatterns(t, author.id, 2, { seasons: [2029] }); // one winter: tallied
    await seedPatterns(t, author.id, 1, { seasons: [2028, 2029], suppressedAt: 1 });
    await seedPatterns(t, author.id, 1, { seasons: [2028, 2029], staleSince: 1 });
    // A candidate body: last winter's visible ridge, and every pin that isn't one.
    const body = await seedBody(t, 'Candidates');
    const survivor = await seedHazard(t, body, author.id, { season: 2029, day: 200 });
    const feature = await t.run((ctx) =>
      ctx.db.insert('bodyFeatures', {
        waterBodyId: body,
        type: 'recurring_pressure_ridge',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [0.5, 0.5] },
        radiusMeters: 30,
        bbox: { minLat: 0.4995, minLng: 0.4995, maxLat: 0.5005, maxLng: 0.5005 },
        addedByUserId: author.id,
        active: true,
        createdAt: Date.now(),
      }),
    );
    await seedHazard(t, body, author.id, { season: 2029, extra: { moderationStatus: 'hidden' } });
    await seedHazard(t, body, author.id, { season: 2029, extra: { mergedIntoHazardId: survivor } });
    await seedHazard(t, body, author.id, { season: 2029, extra: { promotedToFeatureId: feature } });
    await seedHazard(t, body, author.id, { season: 2029, type: 'thin_ice' }); // nowhere to promote
    await seedHazard(t, body, author.id, { season: 2030, day: 1 }); // this winter, not last

    await tick(t);
    await drain(t);
    const [run] = await runs(t);
    expect(run?.counts).toMatchObject({ candidatesFiled: 1 });
    const pass = await passOfSeason(t);
    // 3 seeded + the candidate body's own recomputed pattern (2029 and 2030 ridges: two winters).
    expect(run?.counts?.patternsFiled).toBe(4);
    expect(pass).toMatchObject({ state: 'open', total: 5, oneWinter: 2 + 1 });
    expect(pass?.opening).toBeUndefined();
    expect(pass?.computedAt).toBeLessThanOrEqual(pass?.openedAt ?? 0);
  });

  test('nothing to decide: the pass opens done, no one named as its finisher (GR43)', async () => {
    const t = harness();
    await tick(t);
    await drain(t);
    const pass = await passOfSeason(t);
    expect(pass).toMatchObject({ state: 'done', total: 0, decided: 0 });
    const doneAt = pass?.doneAt as number;
    expect(doneAt - JULY_2).toBeGreaterThanOrEqual(0);
    expect(doneAt - JULY_2).toBeLessThan(1_000);
    expect(pass?.doneByUserId).toBeUndefined();
    expect(passVisibility(pass, Date.UTC(SEASON, 8, 1), null, false)).toEqual({
      show: 'collapsed',
      state: 'nothingToDecide',
      at: doneAt,
      open: 0,
    });
    const [run] = await runs(t);
    const lines = await t.run((ctx) =>
      ctx.db
        .query('runEvents')
        .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', run?._id as Id<'cronRuns'>))
        .collect(),
    );
    expect(lines.map((l) => l.text)).toContain('The pass opened with nothing to decide');
  });

  test('paged and resumable: killed between pages, the next tick resumes it, nothing counted twice', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    await seedPatterns(t, author.id, 250, { seasons: [2027, 2028] });
    await tick(t);
    // Kill once the opening has written its first page's place.
    await runUntilThenKill(t, async () => {
      const p = await passOfSeason(t);
      return p?.opening?.cursor !== undefined && p.opening.cursor !== null;
    });
    const mid = await passOfSeason(t);
    expect(mid).toMatchObject({ state: 'computing', total: PATTERN_PAGE });

    // An hour on, the run reads quiet; past the action limit and a minute, stopped — and red.
    // (Twice the limit: the fake clock creeps a few milliseconds per scheduled batch.)
    vi.setSystemTime(Date.now() + 2 * CRON_KILLED_AFTER_MS);
    const chain = await t.run((ctx) =>
      passRunLiveness(ctx, mid as Doc<'corpusPasses'>, Date.now()),
    );
    expect(chain).toBe('stopped');
    expect(passVisibility(mid, Date.now(), chain, false)).toMatchObject({
      state: 'notComputed',
      alarm: true,
    });

    // The next day's tick resumes the opening from its place under a new run.
    vi.setSystemTime(Date.UTC(SEASON, 6, 3, 14));
    await tick(t);
    await drain(t);
    const pass = await passOfSeason(t);
    expect(pass).toMatchObject({ state: 'open', total: 250 });
    const all = await runs(t);
    expect(all.map((r) => r.outcome).sort()).toEqual(['killed', 'ok']);
    expect(pass?.runId).toBe(all.find((r) => r.outcome === 'ok')?._id);
  }, 30_000);

  test('the candidates page too: last winter’s pins past one page, each counted once', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const body = await seedBody(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < CANDIDATE_PAGE + 20; i++) {
        const at = seasonStartMs(2029) + (100 + (i % 100)) * DAY + i;
        await ctx.db.insert('hazards', {
          waterBodyId: body,
          type: 'pressure_ridge',
          geometryKind: 'point_radius',
          geometry: { type: 'Point', coordinates: [0.5, 0.5] },
          radiusMeters: 30,
          bbox: { minLat: 0.4995, minLng: 0.4995, maxLat: 0.5005, maxLng: 0.5005 },
          createdByUserId: author.id,
          photoIds: [],
          status: 'active',
          moderationStatus: 'visible',
          firstReportedAt: at,
          lastConfirmedAt: at,
          confirmCount: 0,
          goneCount: 0,
          createdAt: at,
        });
      }
    });
    await tick(t);
    await runUntilThenKill(t, async () => {
      const p = await passOfSeason(t);
      return p?.opening?.phase === 'candidates' && p.opening.cursor !== null;
    });
    vi.setSystemTime(Date.UTC(SEASON, 6, 3, 14));
    await tick(t);
    await drain(t);
    // 220 candidates; their one body's pattern is one winter (2029 only), tallied.
    expect(await passOfSeason(t)).toMatchObject({
      state: 'open',
      total: CANDIDATE_PAGE + 20,
      oneWinter: 1,
    });
  }, 30_000);

  test('a page that arrives after its pass opened (a second chain) changes nothing', async () => {
    const t = harness();
    await tick(t);
    await drain(t);
    const pass = (await passOfSeason(t)) as Doc<'corpusPasses'>;
    await t.mutation(internal.corpusPasses.openPass, { passId: pass._id });
    expect(await passOfSeason(t)).toEqual(pass);
  });

  test('the opening files one task a subject, by its key: a doubled page files nothing twice', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    await seedPatterns(t, author.id, 2, { seasons: [2027, 2028] });
    await tick(t);
    await drain(t);
    const pass = (await passOfSeason(t)) as Doc<'corpusPasses'>;
    expect(pass).toMatchObject({ state: 'open', total: 2 });
    const tasks = await t.run((ctx) => ctx.db.query('corpusTasks').collect());
    expect(tasks).toHaveLength(2);
    for (const task of tasks) {
      expect(task).toMatchObject({
        kind: 'pattern',
        lane: 'recurrence',
        facet: 'twoOrMore',
        status: 'open',
        season: SEASON,
        key: `pattern:${SEASON}:${task.subjectId}`,
      });
    }
    // The opening run again over the same pass, as a second chain would: by key, nothing twice.
    await t.run((ctx) =>
      ctx.db.patch(pass._id, {
        state: 'computing',
        opening: { phase: 'candidates', cursor: null },
      }),
    );
    await t.mutation(internal.corpusPasses.openPass, { passId: pass._id });
    await drain(t);
    expect(await t.run((ctx) => ctx.db.query('corpusTasks').collect())).toHaveLength(2);
    expect(await passOfSeason(t)).toMatchObject({ state: 'open', total: 2 });
  });

  test('patternTally: waiting and two winters is a task; one winter is tallied; a decision or a stale mark is neither', () => {
    const row = { seasonsObserved: [2028, 2029] };
    expect(patternTally(row)).toBe('task');
    expect(patternTally({ seasonsObserved: [2029] })).toBe('oneWinter');
    expect(patternTally({ seasonsObserved: [] })).toBe('none');
    expect(patternTally({ ...row, suppressedAt: 1 })).toBe('none');
    expect(patternTally({ ...row, promotedToFeatureId: 'f' as Id<'bodyFeatures'> })).toBe('none');
    expect(patternTally({ seasonsObserved: [2029], staleSince: 1 })).toBe('none');
  });
});

describe('a run that stops is resumed by the next tick', () => {
  test('killed mid-drain: the next day restarts it and the pass opens over every body', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    for (const name of ['A', 'B', 'C']) await bodyWithPattern(t, author.id, [2027, 2028], name);
    await tick(t);
    await runUntilThenKill(t, async () => {
      const done = await t.run((ctx) =>
        ctx.db
          .query('hazardRecurrence')
          .withIndex('by_computed_season_and_priority', (q) => q.eq('computedForSeason', SEASON))
          .collect(),
      );
      return done.length === 1;
    });
    expect(await passOfSeason(t)).toMatchObject({ state: 'computing' });
    vi.setSystemTime(Date.UTC(SEASON, 6, 3, 14));
    await tick(t);
    await drain(t);
    expect(await passOfSeason(t)).toMatchObject({ state: 'open', total: 3 });
  }, 30_000);

  test('killed before discovery’s first page commits: restarted, never opened over an empty queue', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    await bodyWithPattern(t, author.id, [2027, 2028]);
    await tick(t);
    // The first batch (the stale-queue sweep) runs and schedules discovery; discovery never runs.
    await runUntilThenKill(t, async () => {
      const fns = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
      return fns.some((f) => f.name.includes('discoverBodies'));
    });
    const mid = await passOfSeason(t);
    expect(mid?.discoveredAt).toBeUndefined();
    expect(await t.run((ctx) => ctx.db.query('recurrenceQueue').collect())).toHaveLength(0);
    vi.setSystemTime(Date.UTC(SEASON, 6, 3, 14));
    await tick(t);
    await drain(t);
    expect(await passOfSeason(t)).toMatchObject({ state: 'open', total: 1 });
  }, 30_000);

  test('a body stepped over is counted on the pass and named in the run’s log (GR39)', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const poisoned = await bodyWithPattern(t, author.id, [2027, 2028], 'Poisoned');
    await t.run((ctx) =>
      ctx.db.insert('recurrenceQueue', {
        waterBodyId: poisoned,
        runForSeason: SEASON,
        createdAt: Date.now(),
        attempts: MAX_BODY_ATTEMPTS,
      }),
    );
    await tick(t);
    await drain(t);
    const pass = await passOfSeason(t);
    expect(pass).toMatchObject({ state: 'done', skippedBodies: 1, total: 0 });
    const [run] = await runs(t);
    expect(run?.counts).toMatchObject({ bodiesSkipped: 1 });
    const lines = await t.run((ctx) =>
      ctx.db
        .query('runEvents')
        .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', run?._id as Id<'cronRuns'>))
        .collect(),
    );
    expect(lines.find((l) => l.kind === 'fail')?.text).toBe(
      `Stepped over body ${poisoned} after ${MAX_BODY_ATTEMPTS} failed recomputes`,
    );
    // Parked for the daily retry, keyed by the body and scoped by the season (GR39).
    const parked = await t.run((ctx) =>
      ctx.db
        .query('jobFailures')
        .withIndex('by_job_key', (q) => q.eq('job', 'recurrencePass').eq('key', poisoned))
        .first(),
    );
    expect(parked).toMatchObject({
      attempts: MAX_BODY_ATTEMPTS,
      errorClass: SKIPPED_BODY,
      scope: String(SEASON),
    });
    expect(parked?.parkedAt).toBeGreaterThan(0);
  });

  /**
   * **A body whose recompute throws every time** (S8's measured edge: a lake of 2,000 hazards and
   * 1,205 patterns times out with or without a pass; here, its read passes the transaction's limit —
   * the harness's stand-in for the 1 s it can't enforce). Each failure drops the chain (its next step
   * was the failed transaction's), so the day's window tick restarts it; after `MAX_BODY_ATTEMPTS`
   * the body is stepped over and parked (GR39), and the pass opens over the rest without it.
   */
  test('a body whose recompute always throws is parked, and the pass still opens that week', async () => {
    const t = harness(Date.UTC(SEASON, 6, 1, 14));
    const author = await seedUser(t, 'author');
    await bodyWithPattern(t, author.id, [2027, 2028], 'Fine Pond');
    const poisoned = await poisonedLake(t, author.id);
    // One window tick a day; each failed recompute stops the chain until the next.
    for (let day = 1; day <= 7; day++) {
      vi.setSystemTime(Date.UTC(SEASON, 6, day, 14));
      await tick(t);
      await drain(t);
      if ((await passOfSeason(t))?.state !== 'computing') break;
    }
    const pass = await passOfSeason(t);
    expect(pass).toMatchObject({ state: 'open', skippedBodies: 1, total: 1 });
    // Opened by the fourth day: three failed recomputes, then the step over.
    expect(pass?.openedAt).toBeLessThan(Date.UTC(SEASON, 6, 5));
    const parked = await t.run((ctx) =>
      ctx.db
        .query('jobFailures')
        .withIndex('by_job_key', (q) => q.eq('job', 'recurrencePass').eq('key', poisoned))
        .first(),
    );
    expect(parked).toMatchObject({ errorClass: SKIPPED_BODY, scope: String(SEASON) });
  }, 120_000);

  /**
   * **Co33's edge, held** (the independent pre-PR review): a body that first fails on 5 July has only
   * the 5th, 6th and 7th's ticks — its third failure on the 7th, its step over owed to a tick the
   * window doesn't have. The season is never silently passless: the sidebar's read is red (*Not
   * computed*) from the moment the run stops until an operator's `startNow`, which steps the body over
   * and opens the pass once its lease has run out.
   */
  test('a first failure on 5 July reads red after the window, until startNow opens the pass', async () => {
    const t = harness(Date.UTC(SEASON, 6, 5, 14));
    const author = await seedUser(t, 'author');
    await bodyWithPattern(t, author.id, [2027, 2028], 'Fine Pond');
    const poisoned = await poisonedLake(t, author.id);
    for (let day = 5; day <= 7; day++) {
      vi.setSystemTime(Date.UTC(SEASON, 6, day, 14));
      await tick(t);
      await drain(t);
    }
    // 8 and 10 July: ticks outside the window do nothing; the pass is still computing.
    for (const day of [8, 10]) {
      vi.setSystemTime(Date.UTC(SEASON, 6, day, 14));
      await tick(t);
      await drain(t);
    }
    const stuck = await passOfSeason(t);
    expect(stuck).toMatchObject({ state: 'computing', skippedBodies: 0 });
    const queued = await t.run((ctx) =>
      ctx.db
        .query('recurrenceQueue')
        .withIndex('by_season_and_body', (q) =>
          q.eq('runForSeason', SEASON).eq('waterBodyId', poisoned),
        )
        .first(),
    );
    expect(queued?.attempts).toBe(MAX_BODY_ATTEMPTS);
    // Red, as the sidebar and the Overview read it: never hidden, never a quiet "being computed".
    const seen = await t.run((ctx) => passOfLanes(ctx, Date.now()));
    expect(seen).toMatchObject({ show: 'dressed', state: 'notComputed', alarm: true });
    // The operator's step: the run again, the body stepped over on its fourth hand-out, the pass open.
    expect(
      await t.mutation(internal.corpusPasses.startNow, { season: SEASON, dryRun: false }),
    ).toMatchObject({ wouldStart: true, action: 'restart' });
    await drain(t);
    expect(await passOfSeason(t)).toMatchObject({ state: 'open', skippedBodies: 1, total: 1 });
    expect(await t.run((ctx) => passOfLanes(ctx, Date.now()))).toMatchObject({
      show: 'dressed',
      state: 'open',
      alarm: false,
    });
  }, 120_000);

  test('the daily retry recomputes a parked body while its season lasts, and clears it (GR39)', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const poisoned = await bodyWithPattern(t, author.id, [2027, 2028], 'Poisoned');
    await t.run((ctx) =>
      ctx.db.insert('recurrenceQueue', {
        waterBodyId: poisoned,
        runForSeason: SEASON,
        createdAt: Date.now(),
        attempts: MAX_BODY_ATTEMPTS,
      }),
    );
    await tick(t);
    await drain(t);
    const rows = () => t.run((ctx) => ctx.db.query('hazardRecurrence').collect());
    expect(await rows()).toHaveLength(0);
    vi.setSystemTime(JULY_2 + DAY);
    await t.mutation(internal.recurringJobs.retryParkedDaily, {});
    await drain(t);
    // Recomputed (its pattern waits on its Hazards tab), in no pass (fork 8), and unparked.
    expect(await rows()).toHaveLength(1);
    expect(await passOfSeason(t)).toMatchObject({ total: 0 });
    const parked = await t.run((ctx) =>
      ctx.db
        .query('jobFailures')
        .withIndex('by_job_key', (q) => q.eq('job', 'recurrencePass').eq('key', poisoned))
        .first(),
    );
    expect(parked).toBeNull();
  });

  test('a parked body of a season past is cleared without a recompute', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    const body = await bodyWithPattern(t, author.id, [2027, 2028], 'Old');
    await t.run((ctx) =>
      ctx.db.insert('jobFailures', {
        job: 'recurrencePass',
        key: body,
        scope: String(SEASON - 1),
        attempts: 3,
        errorClass: SKIPPED_BODY,
        firstFailedAt: 1,
        lastFailedAt: 1,
        parkedAt: 1,
      }),
    );
    await t.mutation(internal.recurringJobs.retryParkedDaily, {});
    expect(await t.run((ctx) => ctx.db.query('jobFailures').collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query('hazardRecurrence').collect())).toHaveLength(0);
  });
});

describe('the run’s record (D349)', () => {
  test('one cronRuns row under the cron’s name, stepped by every batch, closed ok with its counts', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    await bodyWithPattern(t, author.id, [2027, 2028], 'A');
    await bodyWithPattern(t, author.id, [2029], 'B');
    await tick(t);
    const open = await runs(t);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ trigger: 'cron', season: "'30/'31", chain: { open: 1 } });
    expect(chainLiveness(open[0]?.chain as NonNullable<Doc<'cronRuns'>['chain']>, Date.now())).toBe(
      'running',
    );
    await drain(t);
    const [run] = await runs(t);
    expect(run).toMatchObject({
      outcome: 'ok',
      counts: {
        bodiesQueued: 2,
        bodiesRecomputed: 2,
        patternsFiled: 1,
        oneWinterPatterns: 1,
        candidatesFiled: 1,
      },
    });
    expect(run?.chain?.open).toBe(0);
    // start, discovery, two claims, two recomputes, the empty claim, two opening pages.
    expect(run?.chain?.steps).toBe(9);
    // The tick itself recorded quiet: no second row for the same run.
    expect(await passOfSeason(t)).toMatchObject({ runId: run?._id });
  });

  test('startNow: dry by default, the same path applied, this season only, once', async () => {
    const t = harness(Date.UTC(SEASON, 10, 28, 12)); // 28 November, long after the window
    const author = await seedUser(t, 'author');
    await bodyWithPattern(t, author.id, [2027, 2028]);
    // The tick does nothing out of the window.
    await tick(t);
    expect(await passes(t)).toHaveLength(0);

    expect(await t.mutation(internal.corpusPasses.startNow, { season: SEASON })).toEqual({
      wouldStart: true,
      action: 'begin',
      state: null,
    });
    expect(await passes(t)).toHaveLength(0);
    await expect(
      t.mutation(internal.corpusPasses.startNow, { season: SEASON + 1, dryRun: false }),
    ).rejects.toThrow(/only this season's pass/);

    expect(
      await t.mutation(internal.corpusPasses.startNow, { season: SEASON, dryRun: false }),
    ).toEqual({ wouldStart: true, action: 'begin', state: 'computing' });
    await drain(t);
    expect(await passOfSeason(t)).toMatchObject({ state: 'open', total: 1 });
    expect((await runs(t))[0]?.trigger).toBe('manual');
    expect(
      await t.mutation(internal.corpusPasses.startNow, { season: SEASON, dryRun: false }),
    ).toEqual({ wouldStart: false, action: 'none', state: 'open' });
  });
});

describe('a recorder that throws', () => {
  test('the run goes on unrecorded when its open throws, and past a step that throws', async () => {
    const t = harness();
    const author = await seedUser(t, 'author');
    await bodyWithPattern(t, author.id, [2027, 2028]);
    const real = cronJobsModule.cronJob;
    const spy = vi.spyOn(cronJobsModule, 'cronJob').mockImplementation((name) => {
      if (name === ROLLOVER_JOB) throw new Error('registry unavailable');
      return real(name);
    });
    try {
      // The open throws: the pass starts with no run on record, and the tick says it started.
      expect(await tick(t)).toMatchObject({ cronReport: { worked: true } });
      await drain(t);
      expect(await passOfSeason(t)).toMatchObject({ state: 'open', total: 1 });
      expect((await passOfSeason(t))?.runId).toBeUndefined();
    } finally {
      spy.mockRestore();
    }

    // A recorded run whose line-carrying steps throw: the batches' work commits regardless.
    const t2 = harness();
    const a2 = await seedUser(t2, 'author');
    await bodyWithPattern(t2, a2.id, [2027, 2028]);
    await tick(t2);
    const again = vi.spyOn(cronJobsModule, 'cronJob').mockImplementation((name) => {
      if (name === ROLLOVER_JOB) throw new Error('registry unavailable');
      return real(name);
    });
    try {
      await drain(t2);
    } finally {
      again.mockRestore();
    }
    expect(await passOfSeason(t2)).toMatchObject({ state: 'open', total: 1 });
    const [run] = await runs(t2);
    // The steps without lines landed; the two with lines (the drain's stage, the opening's) didn't.
    expect(run?.chain?.open).toBe(1);
  });
});

describe('D328: an unfinished pass when the next season’s opens', () => {
  test('an unfinished pass ends with what it left open; a done one stays done', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      const base = { decided: 0, oneWinter: 0, skippedBodies: 0 };
      await ctx.db.insert('corpusPasses', {
        ...base,
        season: 2027,
        state: 'done',
        startedAt: 1,
        total: 4,
        decided: 4,
        doneAt: 2,
      });
      await ctx.db.insert('corpusPasses', {
        ...base,
        season: 2028,
        state: 'computing',
        startedAt: 3,
        total: 0,
      });
      await ctx.db.insert('corpusPasses', {
        ...base,
        season: 2029,
        state: 'open',
        startedAt: 4,
        total: 5,
        decided: 2,
      });
    });
    await tick(t);
    await drain(t);
    const bySeason = new Map((await passes(t)).map((p) => [p.season, p]));
    expect(bySeason.get(2027)).toMatchObject({ state: 'done', doneAt: 2 });
    expect(bySeason.get(2027)?.endedAt).toBeUndefined();
    expect(bySeason.get(2028)).toMatchObject({ state: 'ended', endedOpen: 0, endedAt: JULY_2 });
    expect(bySeason.get(2029)).toMatchObject({ state: 'ended', endedOpen: 3, endedAt: JULY_2 });
    expect(bySeason.get(SEASON)?.state).toBe('done');
    // The ended pass reads as such, never as finished.
    expect(
      passVisibility(bySeason.get(2029) as Doc<'corpusPasses'>, Date.UTC(2030, 0, 1), null, false),
    ).toMatchObject({ show: 'collapsed', state: 'ended', open: 3 });
  });
});

test('the table’s states are core’s PASS_STATES', () => {
  const state = schema.tables.corpusPasses.validator.fields.state as unknown as {
    members: { value: string }[];
  };
  expect(state.members.map((m) => m.value)).toEqual([...PASS_STATES]);
});
