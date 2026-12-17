/**
 * **The geometry crons' reports** (B01-8i, Machinery › Geometry): what each of the four tells the
 * cron dispatcher, read back from the run rows, their log lines, the day counter and the walks' row —
 * driven through the dispatcher itself (`cronRuns.tickAction`, `cronRuns.tickMutation`), as the
 * registry runs them. A computation is made to throw through core's cell cover, as `bodyGeoJobs`
 * does; a drift check through the outline stamp.
 */

import { GEOMETRY_COUNTS, GEOMETRY_DRIFT_KEYS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { computedLine, computeReportOf, GONE_LINE } from './bodyGeo';
import { markGeoStale } from './lib/bodyGeo';
import { rebuildBodyLibrary } from './lib/bodyLibrary';
import { syncWaterBodyShape } from './lib/bodyShapes';
import schema from './schema';

const hooks = vi.hoisted(() => ({
  throwWestOf: null as number | null,
  stampThrowsFor: null as string | null,
  /** A body whose outline stamp reads as moved, by name. */
  stampMovedFor: null as string | null,
}));

vi.mock('./lib/bodyGeo', async (importOriginal) => {
  const geo = await importOriginal<typeof import('./lib/bodyGeo')>();
  return {
    ...geo,
    outlineStamp: (body: Parameters<typeof geo.outlineStamp>[0] & { name?: string }) => {
      if (hooks.stampThrowsFor !== null && body.name === hooks.stampThrowsFor) {
        throw new RangeError('stamp failed');
      }
      const stamp = geo.outlineStamp(body);
      return hooks.stampMovedFor !== null && body.name === hooks.stampMovedFor
        ? `${stamp}-moved`
        : stamp;
    },
  };
});

vi.mock('@skating/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@skating/core')>();
  return {
    ...core,
    cellRangeCovering: (box: { minLng: number }, level: number) => {
      if (hooks.throwWestOf !== null && box.minLng < hooks.throwWestOf) {
        throw new TypeError('cover failed');
      }
      return core.cellRangeCovering(box as never, level);
    },
  };
});

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);
const COMPUTE = 'compute body geometry facts';
const RETRY = 'retry parked body geometry';
const DRIFT = 'repair body geometry drift';
const MISSING = 'find bodies missing geometry';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  hooks.throwWestOf = null;
  hooks.stampThrowsFor = null;
  hooks.stampMovedFor = null;
});
afterEach(() => {
  vi.useRealTimers();
});

async function seedBody(t: T, name: string, lng: number): Promise<Id<'waterBodies'>> {
  return t.run(async (ctx) => {
    const r = 0.01;
    const id = await ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond',
      source: 'osm',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [lng - r, 44 - r],
            [lng + r, 44 - r],
            [lng + r, 44 + r],
            [lng - r, 44 + r],
            [lng - r, 44 - r],
          ],
        ],
      },
      bbox: { minLng: lng - r, maxLng: lng + r, minLat: 44 - r, maxLat: 44 + r },
      centroid: { lat: 44, lng },
      states: ['VT'],
      dedupStatus: 'clean',
      createdAt: NOW,
    });
    await rebuildBodyLibrary(ctx, id);
    return id;
  });
}

const tickAction = (t: T, job: string) => t.action(internal.cronRuns.tickAction, { job });
const tickMutation = (t: T, job: string) => t.mutation(internal.cronRuns.tickMutation, { job });

/** A job's run rows, newest first. */
const runsOf = (t: T, job: string) =>
  t.run((ctx) =>
    ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', job))
      .order('desc')
      .collect(),
  );

/** A run's log lines, in order. */
const linesOf = (t: T, runId: Id<'cronRuns'>) =>
  t.run(async (ctx) =>
    (
      await ctx.db
        .query('runEvents')
        .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', runId))
        .collect()
    ).map((e) => ({ kind: e.kind, text: e.text })),
  );

/** A day-counted job's counter row for today (`cronDayCounts`). */
const dayOf = (t: T, job: string) =>
  t.run((ctx) =>
    ctx.db
      .query('cronDayCounts')
      .withIndex('by_job_day', (q) => q.eq('job', job))
      .first(),
  );

const walkOf = (t: T, kind: 'drift' | 'missing') =>
  t.run((ctx) =>
    ctx.db
      .query('geometryWalks')
      .withIndex('by_kind', (q) => q.eq('kind', kind))
      .first(),
  );

describe('the compute cron', () => {
  test('a run that computed and failed reports both, a line a body, and its close', async () => {
    const t = harness();
    const bad = await seedBody(t, 'Bad Pond', -120);
    const good = await seedBody(t, 'Good Pond', -72);
    await t.run((ctx) => markGeoStale(ctx, [bad, good]));
    hooks.throwWestOf = -100;
    await tickAction(t, COMPUTE);
    const [run] = await runsOf(t, COMPUTE);
    expect(run).toMatchObject({ outcome: 'ok', counts: { computed: 1, failed: 1, parked: 0 } });
    const lines = await linesOf(t, run?._id as Id<'cronRuns'>);
    expect(lines).toContainEqual({
      kind: 'line',
      text: expect.stringMatching(/^Good Pond · 0 touching/),
    });
    expect(lines).toContainEqual({
      kind: 'fail',
      text: 'A body failed · TypeError · tries again next run',
    });
    expect(lines.at(-1)).toEqual({
      kind: 'stage',
      text: expect.stringMatching(/^1 computed · 1 failed · \d+ town names read$/),
    });
    // The day counter has it, so the page's 30 days are this run's.
    expect(await dayOf(t, COMPUTE)).toMatchObject({ runs: 1, counts: { computed: 1, failed: 1 } });
  });

  test('the run that parks a body counts it; a tick with nothing due writes no run', async () => {
    const t = harness();
    const bad = await seedBody(t, 'Bad Pond', -120);
    await t.run((ctx) => markGeoStale(ctx, [bad]));
    hooks.throwWestOf = -100;
    for (let i = 1; i <= 3; i++) {
      vi.setSystemTime(NOW + i * 300_000);
      await tickAction(t, COMPUTE);
    }
    const runs = await runsOf(t, COMPUTE);
    expect(runs.map((r) => r.counts)).toEqual([
      { computed: 0, failed: 1, parked: 1 },
      { computed: 0, failed: 1, parked: 0 },
      { computed: 0, failed: 1, parked: 0 },
    ]);
    expect(await linesOf(t, runs[0]?._id as Id<'cronRuns'>)).toContainEqual({
      kind: 'fail',
      text: 'A body failed · TypeError · parked, out of tries',
    });
    // Parked: the cron has nothing due, so its tick is quiet.
    vi.setSystemTime(NOW + 4 * 300_000);
    await tickAction(t, COMPUTE);
    expect(await runsOf(t, COMPUTE)).toHaveLength(3);
  });

  test('a run that stops with bodies still due is capped', async () => {
    const t = harness();
    const ids: Id<'waterBodies'>[] = [];
    for (let i = 0; i < 61; i++) ids.push(await seedBody(t, `Pond ${i}`, -72 + i * 0.05));
    await t.run((ctx) => markGeoStale(ctx, ids));
    await tickAction(t, COMPUTE);
    const [run] = await runsOf(t, COMPUTE);
    expect(run).toMatchObject({ outcome: 'capped', counts: { computed: 60, failed: 0 } });
  });
});

describe('the daily retry', () => {
  test('tried, freed and failed again, counted under the retry', async () => {
    const t = harness();
    const bad = await seedBody(t, 'Bad Pond', -120);
    const fine = await seedBody(t, 'Fine Pond', -72);
    await t.run(async (ctx) => {
      await markGeoStale(ctx, [bad, fine]);
      for (const id of [bad, fine]) {
        const row = await ctx.db
          .query('bodyGeoFacts')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .first();
        if (row)
          await ctx.db.patch(row._id, { attempts: 3, errorClass: 'RangeError', parkedAt: NOW });
      }
    });
    hooks.throwWestOf = -100;
    vi.setSystemTime(NOW + 86_400_000);
    await tickAction(t, RETRY);
    const [run] = await runsOf(t, RETRY);
    expect(run?.counts).toEqual({ tried: 2, freed: 1, failed: 1 });
    const lines = await linesOf(t, run?._id as Id<'cronRuns'>);
    expect(lines).toContainEqual({
      kind: 'fail',
      text: 'A parked body failed again · TypeError · still parked',
    });
    expect(lines.at(-1)).toEqual({ kind: 'stage', text: '2 tried · 1 freed · 1 still parked' });
    // The compute cron's run is untouched: the retry is its own cron.
    expect(await runsOf(t, COMPUTE)).toEqual([]);
  });
});

describe('the drift check', () => {
  /** Two bodies computed, their shape rows as the import leaves them, the walk drained. */
  async function computedPair(t: T) {
    const moved = await seedBody(t, 'Moved Pond', -72);
    const still = await seedBody(t, 'Still Pond', -60);
    await t.run(async (ctx) => {
      for (const id of [moved, still]) await syncWaterBodyShape(ctx, id, await ctx.db.get(id));
    });
    await t.finishAllScheduledFunctions(() => {});
    await t.run((ctx) => markGeoStale(ctx, [moved, still]));
    await t.action(internal.bodyGeo.computeDue, {});
    return { moved, still };
  }

  test('a row behind is counted by its reason; the reasons sum to behind', async () => {
    const t = harness();
    await computedPair(t);
    vi.setSystemTime(NOW + 1_000);
    hooks.stampMovedFor = 'Moved Pond';
    await tickMutation(t, DRIFT);
    const [run] = await runsOf(t, DRIFT);
    expect(run?.counts).toEqual({
      checked: 2,
      behind: 1,
      failed: 0,
      outline: 1,
      neighbor: 0,
      places: 0,
      rule: 0,
      gone: 0,
    });
    const reasons = GEOMETRY_DRIFT_KEYS.reduce((n, k) => n + (run?.counts?.[k] ?? 0), 0);
    expect(reasons).toBe(run?.counts?.behind);
    expect(await linesOf(t, run?._id as Id<'cronRuns'>)).toEqual([
      { kind: 'line', text: 'Moved Pond · behind · its outline changed' },
      { kind: 'stage', text: '2 checked · 1 marked for a recompute' },
    ]);
  });

  test('a check that throws counts as failed, never as a reason; a quiet tick writes no run', async () => {
    const t = harness();
    await computedPair(t);
    vi.setSystemTime(NOW + 1_000);
    await tickMutation(t, DRIFT);
    expect(await runsOf(t, DRIFT)).toEqual([]);
    vi.setSystemTime(NOW + 2_000);
    hooks.stampThrowsFor = 'Still Pond';
    await tickMutation(t, DRIFT);
    const [run] = await runsOf(t, DRIFT);
    expect(run?.counts).toMatchObject({ checked: 2, behind: 0, failed: 1, outline: 0 });
    expect(await linesOf(t, run?._id as Id<'cronRuns'>)).toContainEqual({
      kind: 'fail',
      text: 'A check failed · RangeError · marked for a recompute anyway',
    });
  });

  test('a body gone is behind as gone', async () => {
    const t = harness();
    const { moved } = await computedPair(t);
    await t.run((ctx) => ctx.db.patch(moved, { dedupStatus: 'merged' }));
    vi.setSystemTime(NOW + 1_000);
    await tickMutation(t, DRIFT);
    const [run] = await runsOf(t, DRIFT);
    expect(run?.counts).toMatchObject({ behind: 1, gone: 1 });
  });

  test('its lap: begun on the first tick, closed when the walk comes round', async () => {
    const t = harness();
    await computedPair(t);
    vi.setSystemTime(NOW + 1_000);
    await tickMutation(t, DRIFT);
    expect(await walkOf(t, 'drift')).toMatchObject({ lapStartedAt: NOW + 1_000, lapChecked: 2 });
    // Two rows, both checked: the next tick reads a row checked since the lap began.
    vi.setSystemTime(NOW + 1_801_000);
    await tickMutation(t, DRIFT);
    expect(await walkOf(t, 'drift')).toMatchObject({
      lapStartedAt: NOW + 1_801_000,
      lapChecked: 2,
      lastLapRows: 2,
      lastLapMs: 1_800_000,
    });
  });
});

describe('the weekly walk', () => {
  /** A body with its facts row, and one with none. */
  async function onePresentOneMissing(t: T) {
    const present = await seedBody(t, 'A Pond', -72);
    const missing = await seedBody(t, 'B Pond', -60);
    await t.run((ctx) => markGeoStale(ctx, [present]));
    return { present, missing };
  }

  test('its tick reports the page and keeps the walk; a later page adds a pass to the run', async () => {
    const t = harness();
    const { missing } = await onePresentOneMissing(t);
    await tickMutation(t, MISSING);
    const [run] = await runsOf(t, MISSING);
    expect(run?.counts).toEqual({ checked: 2, missing: 1, failed: 0 });
    expect(await linesOf(t, run?._id as Id<'cronRuns'>)).toEqual([
      { kind: 'line', text: 'B Pond · no facts row · marked' },
    ]);
    // The tick's clock is the job's own, a moment after the dispatcher's.
    const walk = await walkOf(t, 'missing');
    const tickAt = walk?.walkStartedAt as number;
    expect(tickAt - (run?.startedAt as number)).toBeGreaterThanOrEqual(0);
    expect(walk).toMatchObject({
      pages: 1,
      checked: 2,
      missing: 1,
      done: true,
      lastFoundAt: tickAt,
      lastFound: 1,
    });
    // A later page of the same walk (its cursor past the first row), after the body lost its row.
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', missing))
        .first();
      if (row) await ctx.db.delete(row._id);
    });
    const cursor = await t.run(
      async (ctx) =>
        (
          await ctx.db
            .query('bodyLibraryRows')
            .withIndex('by_scope_name', (q) => q.eq('scope', '*'))
            .paginate({ cursor: null, numItems: 1 })
        ).continueCursor,
    );
    vi.setSystemTime(NOW + 1_000);
    await t.mutation(internal.bodyGeoMissing.repairMissing, { cursor, tickAt });
    const [after] = await runsOf(t, MISSING);
    expect(after?._id).toBe(run?._id);
    expect(after?.counts).toEqual({ checked: 3, missing: 2, failed: 0, passes: 1 });
    expect(await walkOf(t, 'missing')).toMatchObject({ pages: 2, checked: 3, missing: 2 });
  });

  test('a page of another walk, or with no tick, moves neither the run nor the walk', async () => {
    const t = harness();
    await onePresentOneMissing(t);
    const cursor = await t.run(
      async (ctx) =>
        (
          await ctx.db
            .query('bodyLibraryRows')
            .withIndex('by_scope_name', (q) => q.eq('scope', '*'))
            .paginate({ cursor: null, numItems: 1 })
        ).continueCursor,
    );
    await t.mutation(internal.bodyGeoMissing.repairMissing, { cursor });
    expect(await walkOf(t, 'missing')).toBeNull();
    await t.mutation(internal.bodyGeoMissing.repairMissing, {
      cursor,
      tickAt: NOW - 7 * 86_400_000,
    });
    expect(await walkOf(t, 'missing')).toBeNull();
    expect(await runsOf(t, MISSING)).toEqual([]);
  });

  test('the quiet pages before it ride on: the page that opens the run opens it with every check', async () => {
    const t = harness();
    await onePresentOneMissing(t);
    // The second page of a walk whose first page (500 bodies, none missing) wrote no run.
    const cursor = await t.run(
      async (ctx) =>
        (
          await ctx.db
            .query('bodyLibraryRows')
            .withIndex('by_scope_name', (q) => q.eq('scope', '*'))
            .paginate({ cursor: null, numItems: 1 })
        ).continueCursor,
    );
    await t.mutation(internal.bodyGeoMissing.repairMissing, {
      cursor,
      tickAt: NOW,
      carried: { checked: 500, missing: 0, failed: 0 },
    });
    const [run] = await runsOf(t, MISSING);
    expect(run?.counts).toEqual({ checked: 501, missing: 1, failed: 0, passes: 1 });
    expect(await linesOf(t, run?._id as Id<'cronRuns'>)).toEqual([
      { kind: 'line', text: 'B Pond · no facts row · marked' },
    ]);
    // The day holds the whole walk too, not the opening page alone.
    expect(await dayOf(t, MISSING)).toMatchObject({
      runs: 1,
      worked: 1,
      counts: { checked: 501, missing: 1, passes: 1 },
    });
  });

  test('a quiet later page with counts riding on writes no run', async () => {
    const t = harness();
    const { missing } = await onePresentOneMissing(t);
    await t.run((ctx) => markGeoStale(ctx, [missing]));
    const cursor = await t.run(
      async (ctx) =>
        (
          await ctx.db
            .query('bodyLibraryRows')
            .withIndex('by_scope_name', (q) => q.eq('scope', '*'))
            .paginate({ cursor: null, numItems: 1 })
        ).continueCursor,
    );
    await t.mutation(internal.bodyGeoMissing.repairMissing, {
      cursor,
      tickAt: NOW,
      carried: { checked: 500, missing: 0, failed: 0 },
    });
    expect(await runsOf(t, MISSING)).toEqual([]);
    expect(await dayOf(t, MISSING)).toBeNull();
  });

  test('a walk that finds nothing writes no run but is still kept', async () => {
    const t = harness();
    const a = await seedBody(t, 'A Pond', -72);
    await t.run((ctx) => markGeoStale(ctx, [a]));
    await tickMutation(t, MISSING);
    expect(await runsOf(t, MISSING)).toEqual([]);
    expect(await walkOf(t, 'missing')).toMatchObject({
      pages: 1,
      checked: 1,
      missing: 0,
      done: true,
    });
    expect((await walkOf(t, 'missing'))?.lastFoundAt).toBeUndefined();
  });
});

describe('the report helpers', () => {
  test('every count a report keeps is one of its spec’s keys', () => {
    const compute = computeReportOf(
      false,
      { computed: 2, failed: 1, done: true, namesRead: 4, parked: 1 },
      [],
    );
    expect(Object.keys(compute.counts ?? {})).toEqual(
      GEOMETRY_COUNTS['compute body geometry facts'].keys,
    );
    expect(compute.worked).toBe(true);
    const retry = computeReportOf(
      true,
      { computed: 0, failed: 0, done: true, namesRead: 0, parked: 0 },
      [],
    );
    expect(retry).toEqual({ worked: false, counts: { tried: 0, freed: 0, failed: 0 } });
  });

  test('a body’s log line: its name, what it touches, its places short', () => {
    expect(
      computedLine({
        name: 'Lake Fairlee',
        neighbors: [{}, {}] as never,
        towns: ['Fairlee', 'Thetford', 'West Fairlee', 'Bradford', 'Corinth'],
        counties: ['Orange County'],
        states: ['VT'],
      }),
    ).toBe(
      'Lake Fairlee · 2 touching · Fairlee, Thetford, West Fairlee, Bradford +1 more · Orange County · VT',
    );
    expect(
      computedLine({ name: 'Far Pond', neighbors: [], towns: [], counties: [], states: [] }),
    ).toBe('Far Pond · 0 touching · in no loaded town');
    expect(GONE_LINE).toMatch(/gone or merged/);
  });
});
