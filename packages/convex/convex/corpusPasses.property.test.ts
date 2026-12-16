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
 * - **decisions in November** (B01-7d §4.14): a moderator's *Promote* or *Suppress* on a pattern task,
 *   *Promote* or *Leave hidden* on a pin's, *Reopen* on one left hidden, and History's undo of the
 *   last decision or of any earlier one — each through its own mutation, as the console presses it,
 *   now and then with the decision's members' job left waiting while the next lands (B01-7d review);
 *   once every job has run, every backlink stands as its feature does and every pass task as its
 *   subject says (`checkLinks`). Mutation-checked: the members' job not syncing the pins it moves.
 *
 * After every step: at most one pass per season; no pass for a season whose window saw no tick and
 * which no applied `startNow` named (no run starts outside the window but by `startNow`); **no task
 * twins** (one row a key); every pass's `total` and `decided` equal a recount of its tasks (owed:
 * open or decided; decided) — computing, open, done or ended; an open or done pass is `done` iff its
 * decisions reach its total (**a reopen flips a done pass back to open**); a pass that opened before
 * any decision of its season counts exactly the oracle's subjects — every two-or-more-winter pattern
 * still waiting and last winter's unpromoted pins once, each one-winter pattern tallied once — however
 * its run was killed, left, restarted or resumed (**nothing counted twice**); an ended pass (D328)
 * left exactly what it held, and once the drift repair has run, **none of its tasks is still open**
 * (its leaving job may have been killed with the rest). At each season's end: a pass whose window saw
 * a tick after its last trouble (or whose run never had any) is `open` or `done` — **each season's
 * pass opens exactly once** — and one whose run was killed with no tick left reads red
 * (`notComputed`) until November's `startNow` opens it.
 *
 * The oracle needs the corpus fixed (no hazard is added mid-history; a merge is its hook, not a move
 * of pins) and reads the decisions on record (a pattern suppressed or promoted, a pin promoted) from
 * the rows, never from the opening's code; kills are bounded at two a season so no body reaches
 * `MAX_BODY_ATTEMPTS` (a skipped body is `corpusPasses.test.ts`' case). `PASS_PROPERTY_RUNS` scales the
 * runs (the report ran it 20×).
 *
 * Mutation-checked: **P1** the gate reading `computedForSeason` (the old "already run" read restored)
 * — fails *each season's pass opens exactly once* on the pinned example (a merge on 2 July before
 * the first tick); **P2** the opening's place passed as an argument, not kept on the row — fails
 * *nothing counted twice*; **P3** `movePassCounts` never setting a done pass back to open — fails *a
 * reopen flips a done pass back to open* (the pinned decisions example); **P4** the repair not leaving
 * an ended pass's open tasks — fails *none of its tasks is still open*.
 *
 * The widened model's own first counterexample (seed -777943802) was the model's, not the pass's: it
 * stamped a decision with its own clock, which a drain's fake timers had already passed, so a pass
 * opened by November's `startNow` read as opened after the decisions that followed it and was held to
 * the oracle against a record those decisions had changed. Its second (seed 650680802, at 20×) was
 * the same mistake by another road: a decision stamped earlier than the opening it followed (a
 * function's clock runs a tick ahead of the test's, and `at` could set it back). The oracle now holds
 * only a pass first seen after the last decision, counted rather than timed, and `at` never moves
 * the clock back.
 */

import { CRON_KILLED_AFTER_MS, passVisibility, seasonStartMs } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { passRunLiveness } from './corpusPasses';
import { passTaskDrifts } from './lib/corpusPass';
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
  supportEmailReceived: false,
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
/** A November decision: on the `pick`-th open task (or left-hidden one), by its kind's `verb`. */
/**
 * `drain: false` leaves the decision's jobs (a feature's members, B01-7d) waiting, so the next decision
 * or undo lands before them; an undo's `pick` takes any earlier decision off History's stack, not only
 * the newest (the B01-7d review's widening: an undo must reverse only its own, or be refused).
 */
type Decision = (
  | { kind: 'decide'; pick: number; verb: 0 | 1 }
  | { kind: 'undo'; pick?: number }
  | { kind: 'reopen'; pick: number }
) & { drain?: boolean };
type SeasonPlan = {
  pre: Event[];
  days: Day[];
  postTicks: number;
  november: Event[];
  decisions: Decision[];
};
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
const decision: fc.Arbitrary<Decision> = fc
  .tuple(
    fc.oneof(
      {
        weight: 4,
        arbitrary: fc.record({
          kind: fc.constant('decide' as const),
          pick: fc.nat(20),
          verb: fc.constantFrom<0 | 1>(0, 1),
        }),
      },
      { weight: 1, arbitrary: fc.constant({ kind: 'undo' as const }) },
      { weight: 2, arbitrary: fc.record({ kind: fc.constant('undo' as const), pick: fc.nat(8) }) },
      {
        weight: 1,
        arbitrary: fc.record({ kind: fc.constant('reopen' as const), pick: fc.nat(20) }),
      },
    ),
    fc.integer({ min: 0, max: 2 }),
  )
  .map(([d, n]) => (n === 0 ? { ...d, drain: false } : d));
const seasonPlan: fc.Arbitrary<SeasonPlan> = fc.record({
  pre: fc.array(event, { maxLength: 2 }),
  // A window the cron missed whole, now and then.
  days: fc
    .tuple(fc.integer({ min: 0, max: 7 }), fc.array(day, { minLength: 7, maxLength: 7 }))
    .map(([missed, days]) => (missed === 0 ? days.map((d) => ({ ...d, fires: false })) : days)),
  postTicks: fc.integer({ min: 0, max: 3 }),
  november: fc.array(event, { maxLength: 1 }),
  decisions: fc.array(decision, { maxLength: 5 }),
});
const plan: fc.Arbitrary<Plan> = fc.record({
  world: fc.array(fc.subarray([...HAZARD_SEASONS]), { minLength: BODIES, maxLength: BODIES }),
  phase: fc.integer({ min: 0, max: DAY - 1 }),
  seasons: fc.array(seasonPlan, { minLength: SEASONS.length, maxLength: SEASONS.length }),
});

/**
 * What a season's pass must count: from the fixed corpus, less what is decided on record — a body's
 * pattern suppressed or promoted (then neither a task nor tallied), a pin promoted (then no candidate).
 */
function oracle(
  world: number[][],
  season: number,
  decided: { patterns: ReadonlySet<number>; pins: ReadonlySet<string> },
  pinIds: readonly (readonly string[])[],
) {
  let patterns = 0;
  let oneWinter = 0;
  let candidates = 0;
  for (const [i, seasons] of world.entries()) {
    const seen = new Set(seasons.filter((s) => s >= season - 3 && s <= season)).size;
    if (!decided.patterns.has(i)) {
      if (seen >= 2) patterns++;
      else if (seen === 1) oneWinter++;
    }
    candidates += seasons.filter(
      (s, k) => s === season - 1 && !decided.pins.has(pinIds[i]?.[k] ?? ''),
    ).length;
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
  const pinIds: string[][] = [];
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
      pinIds.push([]);
      for (const season of seasons) {
        const at = seasonStartMs(season) + 190 * DAY + i;
        const pin = await ctx.db.insert('hazards', {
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
        pinIds[i]?.push(pin);
      }
    }
  });
  return { t, bodies, pinIds, mod: t.withIdentity({ subject: 'mod' }) };
}

async function run(p: Plan): Promise<void> {
  const { t, bodies, pinIds, mod } = await setup(p.world);
  // convex-test never runs a function's clock backwards, so neither does the model.
  let clock = Date.now();
  const at = (ms: number) => {
    // Never behind the backend's clock either: a drain's fake timers move it past `clock`.
    clock = Math.max(clock + 1, ms, Date.now());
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

  /**
   * How many decisions, undos and reopens have landed, and how many had when each pass was first seen:
   * a pass begun after the last of them is the oracle's (counted, never timed — a function's clock and
   * the test's drift apart by a transaction's tick, so a decision can stamp before an opening it
   * followed).
   */
  let changes = 0;
  const firstSeen = new Map<number, number>();
  const changed = () => {
    changes++;
  };
  async function onRecord() {
    const read = await t.run(async (ctx) => {
      const patterns: number[] = [];
      for (const [i, body] of bodies.entries()) {
        const rows = await ctx.db
          .query('hazardRecurrence')
          .withIndex('by_water_body', (q) => q.eq('waterBodyId', body))
          .collect();
        if (rows.some((r) => r.suppressedAt !== undefined || r.promotedToFeatureId !== undefined)) {
          patterns.push(i);
        }
      }
      const pins = (await ctx.db.query('hazards').collect())
        .filter((h) => h.promotedToFeatureId !== undefined)
        .map((h) => h._id as string);
      return { patterns, pins };
    });
    return { patterns: new Set(read.patterns), pins: new Set(read.pins) };
  }
  const tasksOf = () => t.run((ctx) => ctx.db.query('corpusTasks').collect());

  /**
   * Once every job has run (B01-7d review): no pin's backlink names a feature off the map, and every
   * member a promoted pattern's feature handed its job points at a feature on the map (its own, or one
   * that held it first; one promoted alone and demoted since is the named edge) — whatever undos landed between a decision and its job. And every pass task
   * stands as its subject (and its own record) says: the engine would change nothing of its standing
   * (its search words follow its lake's library row, which a recompute's audit row can create or
   * change with no sync; the repair's lap brings those back, `corpusPassReads.test.ts`).
   */
  async function checkLinks() {
    const bad = await t.run(async (ctx) => {
      const features = new Map(
        (await ctx.db.query('bodyFeatures').collect()).map((f) => [f._id as string, f]),
      );
      const pins = await ctx.db.query('hazards').collect();
      const offMap = pins
        .filter((h) => h.promotedToFeatureId !== undefined)
        .filter((h) => features.get(h.promotedToFeatureId as string)?.active !== true)
        .map((h) => h._id);
      const unlinked: string[] = [];
      for (const row of await ctx.db.query('hazardRecurrence').collect()) {
        const f = row.promotedToFeatureId ? features.get(row.promotedToFeatureId) : undefined;
        if (f?.active !== true || f.linkActionId === undefined) continue;
        const snap = await ctx.db
          .query('auditSnapshots')
          .withIndex('by_action', (q) => q.eq('actionId', f.linkActionId as never))
          .first();
        for (const id of (snap?.payload as { members?: string[] } | undefined)?.members ?? []) {
          const pin = pins.find((h) => h._id === id);
          // The named edge (the B01-7d review's report): a member another feature held when the
          // pattern's job walked it, freed since by that feature's demote, stays free — nothing
          // relinks it to the pattern's feature, as before the job.
          const heldAlone = [...features.values()].some(
            (g) => g._id !== f._id && g.promotedFromHazardId === id,
          );
          if (pin && pin.promotedToFeatureId === undefined && !heldAlone) unlinked.push(id);
        }
      }
      return { offMap, unlinked };
    });
    expect(bad, 'backlinks stand as the features do, once every job has run').toEqual({
      offMap: [],
      unlinked: [],
    });
    const ended = new Set((await passes()).filter((r) => r.state === 'ended').map((r) => r.season));
    for (const task of await tasksOf()) {
      // An ended pass's task still open is its leaving job's, which a kill may have taken: the
      // repair's (asserted after it runs).
      if (task.status === 'open' && ended.has(task.season as number)) continue;
      expect(
        await t.run((ctx) => passTaskDrifts(ctx, task, { words: false })),
        `task ${task.key} stands as its subject says`,
      ).toBe(false);
    }
  }

  async function check(opts: { repaired?: boolean } = {}) {
    const rows = await passes();
    const seasons = rows.map((r) => r.season);
    expect(new Set(seasons).size, 'at most one pass per season').toBe(seasons.length);
    const tasks = await tasksOf();
    const keys = tasks.map((x) => x.key);
    expect(new Set(keys).size, 'no task twins').toBe(keys.length);
    const record = await onRecord();
    for (const row of rows) {
      if (!firstSeen.has(row.season)) firstSeen.set(row.season, changes);
      expect(started.has(row.season), `no pass for ${row.season} without a tick or startNow`).toBe(
        true,
      );
      expect(row.skippedBodies).toBe(0);
      const mine = tasks.filter((x) => x.season === row.season);
      const decided = mine.filter((x) => x.status === 'decided').length;
      expect(row.decided, `decided is a recount (${row.season})`).toBe(decided);
      if (row.state === 'ended') {
        // D328: ended when a newer pass began, with what it held then; its counts frozen.
        expect(seasons.some((s) => s > row.season)).toBe(true);
        expect(row.endedOpen).toBe(row.total - row.decided);
        if (opts.repaired) {
          expect(
            mine.filter((x) => x.status === 'open'),
            `an ended pass’s tasks have all left (${row.season})`,
          ).toEqual([]);
        }
        continue;
      }
      const owed = mine.filter((x) => x.status !== 'left').length;
      expect(row.total, `total is a recount (${row.season})`).toBe(owed);
      if (row.state === 'open' || row.state === 'done') {
        expect(row.state === 'done', `done iff decided reaches total (${row.season})`).toBe(
          row.decided >= row.total,
        );
        if (firstSeen.get(row.season) === changes) {
          const want = oracle(p.world, row.season, record, pinIds);
          // Every task the opening filed, whatever has happened to it since: a later season's recompute
          // may drop a pattern of a pass still current (it leaves `gone`, the total falling, GR35).
          expect(mine.length, `nothing counted twice (${row.season})`).toBe(want.total);
          expect(row.oneWinter).toBe(want.oneWinter);
        }
      }
    }
    // Promotion candidates' decided tabs count their own decision's tasks, recounted (the review's
    // index carrying the decision): whatever was decided, undone or left since.
    for (const [tab, decision] of [
      ['promoted', 'promoted'],
      ['leftHidden', 'left_hidden'],
    ] as const) {
      const read = await mod.query(api.corpusPass.tabCount, { lane: 'promotion', tab });
      const n = tasks.filter(
        (x) =>
          x.season === read.season &&
          x.lane === 'promotion' &&
          x.status === 'decided' &&
          x.decision === decision,
      ).length;
      expect(read, `${tab}'s count is a recount`).toMatchObject({
        count: Math.min(n, 100),
        capped: n > 100,
      });
    }
  }

  /** History's undo stack: each decision's row, newest last. */
  const decisionRows: Id<'moderationActions'>[] = [];
  const REASON = 'decided in the model';
  async function applyDecision(season: number, d: Decision) {
    const all = (await tasksOf())
      .filter((x) => x.season === season)
      .sort((a, b) => a.key.localeCompare(b.key));
    if (d.kind === 'undo') {
      // Any earlier decision (a `pick`), or the newest; it leaves the stack only once undone.
      const at =
        d.pick === undefined ? decisionRows.length - 1 : d.pick % Math.max(1, decisionRows.length);
      const actionId = decisionRows[at];
      if (actionId === undefined) return;
      const before = (await passes()).find((x) => x.season === season);
      try {
        await mod.mutation(api.undo.run, { actionId, reason: REASON });
      } catch {
        // Overtaken since (a later decision on the same subject): the undo's own refusal, in words.
        return;
      }
      decisionRows.splice(at, 1);
      changed();
      const after = (await passes()).find((x) => x.season === season);
      const reopened = (await tasksOf()).some(
        (x) =>
          x.season === season &&
          x.status === 'open' &&
          all.some((y) => y._id === x._id && y.status === 'decided'),
      );
      if (before?.state === 'done' && reopened) {
        expect(after?.state, 'a reopen flips a done pass back to open').toBe('open');
      }
      return;
    }
    if (d.kind === 'reopen') {
      const hidden = all.filter((x) => x.status === 'decided' && x.decision === 'left_hidden');
      const task = hidden[d.pick % Math.max(1, hidden.length)];
      if (task === undefined) return;
      const result = await mod.mutation(api.corpusPass.reopenCorpusTask, { taskId: task._id });
      decisionRows.push(result.actionId);
      changed();
      expect((await passes()).find((x) => x.season === season)?.state).toBe('open');
      return;
    }
    const open = all.filter((x) => x.status === 'open');
    const task = open[d.pick % Math.max(1, open.length)];
    if (task === undefined) return;
    const result =
      task.kind === 'pattern'
        ? await mod.mutation(api.corpusPass.decidePattern, {
            taskId: task._id,
            verb: d.verb === 0 ? 'promote' : 'suppress',
            type: 'recurring_pressure_ridge',
            reason: REASON,
          })
        : await mod.mutation(api.corpusPass.decideCandidate, {
            taskId: task._id,
            verb: d.verb === 0 ? 'promote' : 'leaveHidden',
            reason: REASON,
          });
    decisionRows.push(result.actionId);
    changed();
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
    for (const d of sp.decisions) {
      await applyDecision(season, d);
      if (d.drain !== false) await drain();
      await check();
    }
    await drain();
    await check();
    await checkLinks();
    // The drift repair's pass lap, run until it finds nothing: an ended pass's leaving job that a
    // kill took with it is finished here (D328), and nothing else is out of step.
    for (let k = 0; k < 20; k++) {
      const dry = await t.mutation(internal.corpusTaskJobs.repair, { dryRun: true, pageCap: 40 });
      if ((dry.drift.pass_drift ?? 0) === 0) break;
      await t.mutation(internal.corpusTaskJobs.repair, { pageCap: 40 });
    }
    await check({ repaired: true });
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
    decisions: [],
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
    decisions: [],
  })),
};

/**
 * Decisions pinned: every task of 2030's pass decided (it goes done), the last decision undone (it
 * reopens), a pin left hidden and reopened; then 2031's pass opens over 2030's (which ends, D328, with
 * what it left) and counts only what still waits.
 */
const DECIDED: Plan = {
  world: [[2027, 2028, 2029], [2029], [2028, 2029], [2026, 2029]],
  phase: 3 * HOUR,
  seasons: SEASONS.map((_, i) => ({
    pre: [],
    days: Array.from({ length: 7 }, () => ({
      fires: true,
      lateMs: 0,
      before: [],
      after: { kind: 'all' as const },
    })),
    postTicks: 0,
    november: [],
    decisions:
      i === 0
        ? [
            { kind: 'decide' as const, pick: 0, verb: 1 as const },
            { kind: 'decide' as const, pick: 0, verb: 1 as const },
            { kind: 'decide' as const, pick: 0, verb: 0 as const },
            { kind: 'decide' as const, pick: 0, verb: 1 as const },
            { kind: 'decide' as const, pick: 0, verb: 1 as const },
            { kind: 'decide' as const, pick: 0, verb: 1 as const },
            { kind: 'undo' as const },
            { kind: 'reopen' as const, pick: 0 },
          ]
        : [],
  })),
};

/**
 * The widened model's 20× counterexample (seed 650680802), pinned: Novembers' `startNow`s over runs
 * killed in June and left in July, a decision on 2031's pass landing beside its opening's last page,
 * and an undo of 2030's promotion a year on.
 */
const DECIDED_BESIDE_OPENING: Plan = {
  world: [[2027, 2028], [2026], [2026, 2028, 2029], []],
  phase: 39392127,
  seasons: [
    {
      pre: [{ kind: 'recompute', body: 3 }],
      days: [
        {
          fires: false,
          lateMs: 256431,
          before: [
            { kind: 'merge', body: 1, into: 3 },
            { kind: 'merge', body: 3, into: 2 },
          ],
          after: { kind: 'all' },
        },
        { fires: false, lateMs: 253726, before: [], after: { kind: 'killIn', phase: 'opening' } },
        {
          fires: false,
          lateMs: 20354,
          before: [
            { kind: 'recompute', body: 0 },
            { kind: 'recompute', body: 1 },
          ],
          after: { kind: 'all' },
        },
        { fires: false, lateMs: 28052, before: [], after: { kind: 'killIn', phase: 'discovery' } },
        {
          fires: false,
          lateMs: 4,
          before: [
            { kind: 'startNow', dryRun: false },
            { kind: 'recompute', body: 3 },
          ],
          after: { kind: 'leave' },
        },
        { fires: false, lateMs: 159163, before: [], after: { kind: 'all' } },
        { fires: false, lateMs: 230803, before: [], after: { kind: 'all' } },
      ],
      postTicks: 3,
      november: [],
      decisions: [{ kind: 'decide', pick: 17, verb: 0 }],
    },
    {
      pre: [{ kind: 'startNow', dryRun: false }],
      days: [
        {
          fires: false,
          lateMs: 208478,
          before: [
            { kind: 'startNow', dryRun: true },
            { kind: 'merge', body: 1, into: 0 },
          ],
          after: { kind: 'killIn', phase: 'drain' },
        },
        {
          fires: false,
          lateMs: 161104,
          before: [
            { kind: 'startNow', dryRun: true },
            { kind: 'merge', body: 3, into: 1 },
          ],
          after: { kind: 'killIn', phase: 'drain' },
        },
        {
          fires: false,
          lateMs: 110707,
          before: [{ kind: 'merge', body: 1, into: 2 }],
          after: { kind: 'killIn', phase: 'drain' },
        },
        {
          fires: false,
          lateMs: 299988,
          before: [{ kind: 'merge', body: 3, into: 3 }],
          after: { kind: 'all' },
        },
        {
          fires: false,
          lateMs: 232880,
          before: [
            { kind: 'recompute', body: 3 },
            { kind: 'recompute', body: 2 },
          ],
          after: { kind: 'all' },
        },
        { fires: false, lateMs: 60699, before: [], after: { kind: 'all' } },
        {
          fires: false,
          lateMs: 85976,
          before: [
            { kind: 'recompute', body: 2 },
            { kind: 'startNow', dryRun: true },
          ],
          after: { kind: 'all' },
        },
      ],
      postTicks: 3,
      november: [{ kind: 'startNow', dryRun: false }],
      decisions: [
        { kind: 'decide', pick: 9, verb: 0 },
        { kind: 'undo' },
        { kind: 'decide', pick: 5, verb: 1 },
        { kind: 'decide', pick: 18, verb: 0 },
      ],
    },
    {
      pre: [],
      days: [
        {
          fires: false,
          lateMs: 111817,
          before: [{ kind: 'startNow', dryRun: true }],
          after: { kind: 'killIn', phase: 'discovery' },
        },
        {
          fires: false,
          lateMs: 54352,
          before: [{ kind: 'startNow', dryRun: true }],
          after: { kind: 'kill', steps: 6 },
        },
        {
          fires: false,
          lateMs: 4226,
          before: [
            { kind: 'merge', body: 3, into: 3 },
            { kind: 'recompute', body: 3 },
          ],
          after: { kind: 'all' },
        },
        {
          fires: false,
          lateMs: 187937,
          before: [
            { kind: 'recompute', body: 2 },
            { kind: 'startNow', dryRun: true },
          ],
          after: { kind: 'all' },
        },
        {
          fires: false,
          lateMs: 14,
          before: [
            { kind: 'recompute', body: 2 },
            { kind: 'recompute', body: 0 },
          ],
          after: { kind: 'kill', steps: 4 },
        },
        {
          fires: false,
          lateMs: 94454,
          before: [{ kind: 'recompute', body: 3 }],
          after: { kind: 'kill', steps: 14 },
        },
        {
          fires: false,
          lateMs: 197135,
          before: [
            { kind: 'startNow', dryRun: false },
            { kind: 'merge', body: 3, into: 1 },
          ],
          after: { kind: 'all' },
        },
      ],
      postTicks: 1,
      november: [{ kind: 'merge', body: 3, into: 1 }],
      decisions: [
        { kind: 'decide', pick: 18, verb: 1 },
        { kind: 'decide', pick: 11, verb: 1 },
      ],
    },
  ],
};

/**
 * The 20× counterexample after it (seed -2040585256), pinned: 2030's pass left current through two
 * Julys no tick reached, and a recompute of 2032's window dropping one of its patterns — which leaves
 * `gone` (GR35), the total falling below what the opening filed.
 */
const DROPPED_LATER: Plan = {
  world: [
    [2026, 2027, 2028],
    [2026, 2027, 2029],
    [2026, 2028],
    [2026, 2027, 2028, 2029],
  ],
  phase: 26,
  seasons: [
    {
      pre: [{ kind: 'merge', body: 2, into: 2 }],
      days: [
        {
          fires: false,
          lateMs: 299923,
          before: [
            { kind: 'startNow', dryRun: true },
            { kind: 'startNow', dryRun: false },
          ],
          after: { kind: 'all' },
        },
        {
          fires: true,
          lateMs: 0,
          before: [
            { kind: 'merge', body: 1, into: 1 },
            { kind: 'merge', body: 0, into: 1 },
          ],
          after: { kind: 'all' },
        },
        {
          fires: true,
          lateMs: 234867,
          before: [{ kind: 'merge', body: 0, into: 2 }],
          after: { kind: 'all' },
        },
        {
          fires: true,
          lateMs: 118953,
          before: [
            { kind: 'merge', body: 2, into: 1 },
            { kind: 'merge', body: 3, into: 2 },
          ],
          after: { kind: 'all' },
        },
        { fires: true, lateMs: 10, before: [], after: { kind: 'leave' } },
        {
          fires: true,
          lateMs: 300000,
          before: [
            { kind: 'startNow', dryRun: true },
            { kind: 'merge', body: 3, into: 2 },
          ],
          after: { kind: 'leave' },
        },
        {
          fires: true,
          lateMs: 6640,
          before: [
            { kind: 'merge', body: 3, into: 0 },
            { kind: 'startNow', dryRun: false },
          ],
          after: { kind: 'all' },
        },
      ],
      postTicks: 2,
      november: [{ kind: 'startNow', dryRun: false }],
      decisions: [
        { kind: 'undo' },
        { kind: 'undo' },
        { kind: 'reopen', pick: 9 },
        { kind: 'undo' },
      ],
    },
    {
      pre: [],
      days: [
        {
          fires: false,
          lateMs: 2,
          before: [{ kind: 'merge', body: 3, into: 1 }],
          after: { kind: 'all' },
        },
        {
          fires: false,
          lateMs: 5268,
          before: [{ kind: 'merge', body: 1, into: 1 }],
          after: { kind: 'all' },
        },
        {
          fires: false,
          lateMs: 11,
          before: [
            { kind: 'merge', body: 2, into: 1 },
            { kind: 'recompute', body: 3 },
          ],
          after: { kind: 'leave' },
        },
        {
          fires: false,
          lateMs: 299986,
          before: [
            { kind: 'recompute', body: 1 },
            { kind: 'recompute', body: 0 },
          ],
          after: { kind: 'kill', steps: 12 },
        },
        { fires: false, lateMs: 100622, before: [], after: { kind: 'all' } },
        { fires: false, lateMs: 100903, before: [], after: { kind: 'all' } },
        {
          fires: false,
          lateMs: 118520,
          before: [
            { kind: 'merge', body: 1, into: 1 },
            { kind: 'merge', body: 1, into: 2 },
          ],
          after: { kind: 'killIn', phase: 'discovery' },
        },
      ],
      postTicks: 0,
      november: [],
      decisions: [],
    },
    {
      pre: [],
      days: [
        {
          fires: false,
          lateMs: 183320,
          before: [{ kind: 'recompute', body: 2 }],
          after: { kind: 'killIn', phase: 'opening' },
        },
        {
          fires: false,
          lateMs: 130987,
          before: [
            { kind: 'merge', body: 3, into: 0 },
            { kind: 'merge', body: 0, into: 3 },
          ],
          after: { kind: 'kill', steps: 16 },
        },
        {
          fires: false,
          lateMs: 192918,
          before: [{ kind: 'merge', body: 0, into: 2 }],
          after: { kind: 'killIn', phase: 'discovery' },
        },
        {
          fires: false,
          lateMs: 83291,
          before: [{ kind: 'merge', body: 0, into: 3 }],
          after: { kind: 'all' },
        },
        { fires: false, lateMs: 174755, before: [], after: { kind: 'kill', steps: 3 } },
        {
          fires: false,
          lateMs: 103839,
          before: [
            { kind: 'startNow', dryRun: false },
            { kind: 'recompute', body: 1 },
          ],
          after: { kind: 'all' },
        },
        {
          fires: false,
          lateMs: 8132,
          before: [
            { kind: 'recompute', body: 2 },
            { kind: 'recompute', body: 0 },
          ],
          after: { kind: 'kill', steps: 14 },
        },
      ],
      postTicks: 2,
      november: [],
      decisions: [
        { kind: 'reopen', pick: 4 },
        { kind: 'decide', pick: 0, verb: 1 },
        { kind: 'decide', pick: 7, verb: 1 },
        { kind: 'reopen', pick: 15 },
        { kind: 'undo' },
      ],
    },
  ],
};

describe('the rollover, model-based', () => {
  test('each season’s pass opens exactly once, whatever the interleaving', async () => {
    await fc.assert(fc.asyncProperty(plan, run), {
      numRuns: 25 * RUNS,
      examples: [[PINNED], [OVERTAKEN], [DECIDED], [DECIDED_BESIDE_OPENING], [DROPPED_LATER]],
      endOnFailure: true,
    });
  }, 600_000);
});
