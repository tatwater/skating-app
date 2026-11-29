/**
 * **The rollover, model-based** (B01-7d, GR33/GR34; the register's *yearly recurrence pass can skip
 * itself*). Random histories over three Julys of a small corpus, each season:
 *
 * - events before the window (June) and before each day's tick: a body merge's hook
 *   (`enqueueBody` on both lakes — the stamp the old gate read as "already run"), a *Recompute*
 *   press (`recomputeForBody`), `startNow` dry or applied;
 * - the daily cron at a random phase of the UTC day, firing up to five minutes late, and missing
 *   whole days (a deploy) — or the whole window;
 * - after each tick, the scheduler drained, or **killed** after a random number of batches (its
 *   pending batches cancelled: the state a batch that died leaves — mid-discovery, mid-drain or
 *   mid-opening, wherever the count lands), or **left** (the batches run late, beside whatever the
 *   next tick starts);
 * - after the window: ticks on 8–10 July, and `startNow` in November.
 *
 * After every step: at most one pass per season; no pass for a season whose window saw no tick and
 * which no applied `startNow` named (no run starts outside the window but by `startNow`); a pass that
 * opened counts exactly the oracle's subjects — every two-or-more-winter pattern and last winter's
 * pins once, each one-winter pattern tallied once — however its run was killed, left, restarted or
 * resumed (**nothing counted twice**), and is `done` iff it filed nothing; an ended pass (D328) left
 * exactly what it held. At each season's end: a pass whose window saw a tick after its last trouble
 * (or whose run never had any) is `open` or `done` — **each season's pass opens exactly once** — and
 * one whose run was killed with no tick left reads red (`notComputed`) until November's `startNow`
 * opens it.
 *
 * The oracle needs the corpus fixed (no hazard is added mid-history; a merge is its hook, not a move
 * of pins), and kills are bounded at two a season so no body reaches `MAX_BODY_ATTEMPTS` (a skipped
 * body is `corpusPasses.test.ts`' case). `PASS_PROPERTY_RUNS` scales the runs (the report ran it 20×).
 *
 * Mutation-checked: **P1** the gate reading `computedForSeason` (the old "already run" read restored)
 * — fails *each season's pass opens exactly once* on the pinned example (a merge on 2 July before
 * the first tick); **P2** the opening's place passed as an argument, not kept on the row — fails
 * *nothing counted twice*.
 */

import { CRON_KILLED_AFTER_MS, passVisibility, seasonStartMs } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { passRunLiveness } from './corpusPasses';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const RUNS = Math.max(1, Number(process.env.PASS_PROPERTY_RUNS ?? 1));
const DAY = 86_400_000;
const HOUR = 3_600_000;
const SEASONS = [2030, 2031, 2032] as const;
const HAZARD_SEASONS = [2026, 2027, 2028, 2029] as const;
const BODIES = 4;
const KILLS_PER_SEASON = 2;

afterEach(() => {
  vi.useRealTimers();
});

/** A kill "in" a phase cancels the run once a batch of it is next: discovery's, a body's, a page's. */
const PHASE_FUNCTION: Record<Phase, string> = {
  discovery: 'discoverBodies',
  drain: 'recomputeQueuedBody',
  opening: 'openPass',
};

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
};

type Event =
  | { kind: 'merge'; body: number; into: number }
  | { kind: 'recompute'; body: number }
  | { kind: 'startNow'; dryRun: boolean };
type Phase = 'discovery' | 'drain' | 'opening';
type After =
  | { kind: 'all' }
  | { kind: 'kill'; steps: number }
  | { kind: 'killIn'; phase: Phase }
  | { kind: 'leave' };
type Day = { fires: boolean; lateMs: number; before: Event[]; after: After };
type SeasonPlan = { pre: Event[]; days: Day[]; postTicks: number; november: Event[] };
type Plan = { world: number[][]; phase: number; seasons: SeasonPlan[] };

const event: fc.Arbitrary<Event> = fc.oneof(
  fc.record({
    kind: fc.constant('merge' as const),
    body: fc.nat(BODIES - 1),
    into: fc.nat(BODIES - 1),
  }),
  fc.record({ kind: fc.constant('recompute' as const), body: fc.nat(BODIES - 1) }),
  fc.record({ kind: fc.constant('startNow' as const), dryRun: fc.boolean() }),
);
const after: fc.Arbitrary<After> = fc.oneof(
  { weight: 5, arbitrary: fc.constant({ kind: 'all' as const }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('kill' as const), steps: fc.nat(16) }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('killIn' as const),
      phase: fc.constantFrom<Phase>('discovery', 'drain', 'opening'),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ kind: 'leave' as const }) },
);
const day: fc.Arbitrary<Day> = fc.record({
  fires: fc.integer({ min: 0, max: 9 }).map((n) => n > 0),
  lateMs: fc.integer({ min: 0, max: 5 * 60_000 }),
  before: fc.array(event, { maxLength: 2 }),
  after,
});
const seasonPlan: fc.Arbitrary<SeasonPlan> = fc.record({
  pre: fc.array(event, { maxLength: 2 }),
  // A window the cron missed whole, now and then.
  days: fc
    .tuple(fc.integer({ min: 0, max: 7 }), fc.array(day, { minLength: 7, maxLength: 7 }))
    .map(([missed, days]) => (missed === 0 ? days.map((d) => ({ ...d, fires: false })) : days)),
  postTicks: fc.integer({ min: 0, max: 3 }),
  november: fc.array(event, { maxLength: 1 }),
});
const plan: fc.Arbitrary<Plan> = fc.record({
  world: fc.array(fc.subarray([...HAZARD_SEASONS]), { minLength: BODIES, maxLength: BODIES }),
  phase: fc.integer({ min: 0, max: DAY - 1 }),
  seasons: fc.array(seasonPlan, { minLength: SEASONS.length, maxLength: SEASONS.length }),
});

/** What a season's pass must count, from the fixed corpus alone. */
function oracle(world: number[][], season: number) {
  let patterns = 0;
  let oneWinter = 0;
  let candidates = 0;
  for (const seasons of world) {
    const seen = new Set(seasons.filter((s) => s >= season - 3 && s <= season)).size;
    if (seen >= 2) patterns++;
    else if (seen === 1) oneWinter++;
    candidates += seasons.filter((s) => s === season - 1).length;
  }
  return { total: patterns + candidates, oneWinter };
}

async function setup(world: number[][]) {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(SEASONS[0], 5, 1));
  const t = convexTest(schema, modules);
  const authorId = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'mod',
      displayName: 'mod',
      username: 'mod',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'moderator' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  const bodies: Id<'waterBodies'>[] = [];
  await t.run(async (ctx) => {
    for (const [i, seasons] of world.entries()) {
      const body = await ctx.db.insert('waterBodies', {
        name: `Pond ${i}`,
        searchText: `Pond ${i}`,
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
      bodies.push(body);
      for (const season of seasons) {
        const at = seasonStartMs(season) + 190 * DAY + i;
        await ctx.db.insert('hazards', {
          waterBodyId: body,
          type: 'pressure_ridge',
          geometryKind: 'point_radius',
          geometry: { type: 'Point', coordinates: [0.5, 0.5] },
          radiusMeters: 30,
          bbox: { minLat: 0.4995, minLng: 0.4995, maxLat: 0.5005, maxLng: 0.5005 },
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
    }
  });
  return { t, bodies, mod: t.withIdentity({ subject: 'mod' }) };
}

async function run(p: Plan): Promise<void> {
  const { t, bodies, mod } = await setup(p.world);
  // convex-test never runs a function's clock backwards, so neither does the model.
  let clock = Date.now();
  const at = (ms: number) => {
    clock = Math.max(clock + 1, ms);
    vi.setSystemTime(clock);
  };
  const passes = () => t.run((ctx) => ctx.db.query('corpusPasses').collect());
  const drain = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  const cancelPending = () =>
    t.run(async (ctx) => {
      for (const f of await ctx.db.system.query('_scheduled_functions').collect()) {
        if (f.state.kind === 'pending') await ctx.scheduler.cancel(f._id);
      }
    });
  const pendingNames = () =>
    t.run(async (ctx) =>
      (await ctx.db.system.query('_scheduled_functions').collect())
        .filter((f) => f.state.kind === 'pending')
        .map((f) => f.name),
    );
  /** Seasons a window tick or an applied `startNow` was allowed to start. */
  const started = new Set<number>();

  async function check() {
    const rows = await passes();
    const seasons = rows.map((r) => r.season);
    expect(new Set(seasons).size, 'at most one pass per season').toBe(seasons.length);
    for (const row of rows) {
      expect(started.has(row.season), `no pass for ${row.season} without a tick or startNow`).toBe(
        true,
      );
      expect(row.skippedBodies).toBe(0);
      expect(row.decided).toBe(0);
      const want = oracle(p.world, row.season);
      if (row.state === 'open' || row.state === 'done') {
        expect(row.total, `nothing counted twice (${row.season})`).toBe(want.total);
        expect(row.oneWinter).toBe(want.oneWinter);
      }
      if (row.state === 'open') expect(row.total).toBeGreaterThan(0);
      if (row.state === 'done') expect(row.total).toBe(0);
      if (row.state === 'ended') {
        // D328: ended when a newer pass began (perhaps mid-run: a June `startNow` overtaken by
        // July's), with what it held then.
        expect(seasons.some((s) => s > row.season)).toBe(true);
        expect(row.endedOpen).toBe(row.total - row.decided);
      }
    }
  }

  async function apply(e: Event) {
    if (e.kind === 'merge') {
      await t.mutation(internal.recurrence.enqueueBody, { waterBodyId: bodies[e.into] as never });
      await t.mutation(internal.recurrence.enqueueBody, { waterBodyId: bodies[e.body] as never });
    } else if (e.kind === 'recompute') {
      await mod.mutation(api.recurrence.recomputeForBody, { waterBodyId: bodies[e.body] as never });
    } else {
      const now = new Date(clock);
      const current = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
      const before = JSON.stringify(await passes());
      await t.mutation(internal.corpusPasses.startNow, { season: current, dryRun: e.dryRun });
      if (e.dryRun)
        expect(JSON.stringify(await passes()), 'a dry startNow writes nothing').toBe(before);
      else started.add(current);
    }
    await check();
  }

  for (const [i, season] of SEASONS.entries()) {
    const sp = p.seasons[i] as SeasonPlan;
    let kills = 0;
    let trouble = false;
    let ticked = false;
    at(Date.UTC(season, 5, 20, 12));
    for (const e of sp.pre) await apply(e);

    for (const [d, dp] of sp.days.entries()) {
      const dayStart = Date.UTC(season, 6, d + 1);
      at(dayStart + Math.floor(p.phase / 2));
      for (const e of dp.before) await apply(e);
      if (!dp.fires) continue;
      // The tick, at the deploy's phase and up to five minutes late — never past the window's end.
      at(Math.min(dayStart + p.phase + dp.lateMs, Date.UTC(season, 6, 8) - 5_000));
      await t.mutation(internal.recurrence.maybeRunRollover, {});
      started.add(season);
      ticked = true;
      trouble = false;
      let mode = dp.after;
      if (mode.kind !== 'all' && (kills >= KILLS_PER_SEASON || d === 6)) mode = { kind: 'all' };
      if (mode.kind === 'all') await drain();
      else if (mode.kind === 'kill' || mode.kind === 'killIn') {
        const target = mode.kind === 'killIn' ? PHASE_FUNCTION[mode.phase] : null;
        for (let s = 0; s < (mode.kind === 'kill' ? mode.steps : 60); s++) {
          if (target !== null && (await pendingNames()).some((n) => n.includes(target))) break;
          if (!vi.getTimerCount()) break;
          vi.advanceTimersToNextTimer();
          await t.finishInProgressScheduledFunctions();
        }
        await cancelPending();
        kills++;
        trouble = true;
      } else {
        kills++;
        trouble = true;
      }
      await check();
    }
    // The window ends; whatever was left runs late.
    at(Date.UTC(season, 6, 8, 1));
    await drain();
    await check();

    const row = (await passes()).find((r) => r.season === season) ?? null;
    if (ticked && !trouble) {
      expect(row?.state, `each season's pass opens exactly once (${season})`).toMatch(
        /^(open|done)$/,
      );
    }
    if (row?.state === 'computing') {
      // A killed run with no tick left: red, never silent.
      const later = clock + 2 * CRON_KILLED_AFTER_MS;
      const chain = await t.run((ctx) => passRunLiveness(ctx, row, later));
      expect(passVisibility(row, later, chain, false)).toMatchObject({ alarm: true });
    }

    for (let k = 0; k < sp.postTicks; k++) {
      const before = JSON.stringify(await passes());
      at(Date.UTC(season, 6, 8 + k, 6));
      await t.mutation(internal.recurrence.maybeRunRollover, {});
      await drain();
      expect(JSON.stringify(await passes()), 'a tick out of the window does nothing').toBe(before);
    }

    at(Date.UTC(season, 10, 28, 12));
    for (const e of sp.november) await apply(e);
    await drain();
    await check();
    const settled = (await passes()).find((r) => r.season === season) ?? null;
    if (started.has(season) && sp.november.some((e) => e.kind === 'startNow' && !e.dryRun)) {
      expect(settled?.state).toMatch(/^(open|done)$/);
    }
  }
  vi.useRealTimers();
}

/** The register's bug as a history: no tick on 1 July, a merge on 2 July before that day's tick. */
const PINNED: Plan = {
  world: [[2027, 2028], [2029], [], [2026, 2027, 2028, 2029]],
  phase: 14 * HOUR,
  seasons: SEASONS.map((_, i) => ({
    pre: [],
    days: Array.from({ length: 7 }, (_, d) => ({
      fires: !(i === 0 && d === 0),
      lateMs: 0,
      before: i === 0 && d === 1 ? [{ kind: 'merge' as const, body: 0, into: 3 }] : [],
      after: { kind: 'all' as const },
    })),
    postTicks: 1,
    november: [],
  })),
};

/**
 * The property's first counterexample, pinned: a `startNow` applied on 20 June starts last season's
 * pass; July's tick begins this season's over it (D328 ends the old one), and the old run's late
 * batches restamped a body's pattern for the old season after the new run computed it, so the new
 * pass counted 0 of 1. Fixed: a batch of a run whose pass opened or ended stops (`runMayRecompute`).
 */
const OVERTAKEN: Plan = {
  world: [[2026], [2026, 2027, 2028], [2026, 2028], [2026]],
  phase: 10,
  seasons: SEASONS.map((_, i) => ({
    pre: i === 0 ? [{ kind: 'startNow' as const, dryRun: false }] : [],
    days: Array.from({ length: 7 }, () => ({
      fires: true,
      lateMs: 0,
      before: [],
      after: { kind: 'all' as const },
    })),
    postTicks: 0,
    november: [],
  })),
};

describe('the rollover, model-based', () => {
  test('each season’s pass opens exactly once, whatever the interleaving', async () => {
    await fc.assert(fc.asyncProperty(plan, run), {
      numRuns: 25 * RUNS,
      examples: [[PINNED], [OVERTAKEN]],
      endOnFailure: true,
    });
  }, 600_000);
});
