/**
 * **Every run lists on exactly one page, and its writes are gated by that page** (B01-8d-2, D351):
 * Enrichment's list, lane and run page; `laneOf`; the listing written by `start`; the write gate by
 * listing, both ways and through the undo; the *Steps* table; the Overview's *Awaiting enrichment*
 * and the feed's links.
 */

import { CAPABILITIES, RUN_LISTING, RUN_QUIET_MS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { IMPORT_RUN_KINDS } from './lib/enums';
import { STEP_SCAN, stepRowsOf } from './machineryEnrichment';
import { INDEXED_PROBE, LIST_PAGE_SIZE } from './machineryRuns';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 2, 15, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const NOTIF_PREFS = {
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

let seq = 0;
async function seedUser(t: T, role: 'moderator' | 'admin') {
  const subject = `enr-${role}-${seq++}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: NOW - 400 * DAY,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

type RunFields = Partial<Omit<Doc<'importRuns'>, '_id' | '_creationTime'>>;

async function seedRun(t: T, over: RunFields = {}): Promise<Id<'importRuns'>> {
  return await t.run((ctx) =>
    ctx.db.insert('importRuns', {
      kind: 'lake_depth',
      label: 'lake depth join (lagos)',
      deployment: 'dev',
      isProd: false,
      status: 'succeeded',
      startedAt: NOW - 60 * MINUTE,
      finishedAt: NOW - 50 * MINUTE,
      progressAt: NOW - 50 * MINUTE,
      counts: [],
      stages: [],
      failures: [],
      failuresTotal: 0,
      listedIn: 'enrichment',
      ...over,
    }),
  );
}

const page = { numItems: 25, cursor: null };

describe('start lists each kind on its page', () => {
  test('every kind on the table’s page; a campaign’s pass on none', async () => {
    const t = harness();
    for (const kind of IMPORT_RUN_KINDS) {
      const id = await t.mutation(internal.importRuns.start, {
        kind,
        label: `${kind} run`,
        deployment: 'dev',
        isProd: false,
      });
      const row = (await t.run((ctx) => ctx.db.get(id))) as Doc<'importRuns'>;
      expect(row.listedIn).toBe(RUN_LISTING[kind]);
    }
    const campaign = await t.mutation(internal.importRuns.start, {
      kind: 'corpus_campaign',
      label: 'Corpus campaign c',
      campaignId: 'c',
      deployment: 'dev',
      isProd: false,
    });
    const pass = await t.mutation(internal.importRuns.start, {
      kind: 'canonical_water',
      label: 'load',
      campaignId: 'c',
      deployment: 'dev',
      isProd: false,
      parentRunId: campaign,
    });
    expect(
      ((await t.run((ctx) => ctx.db.get(pass))) as Doc<'importRuns'>).listedIn,
    ).toBeUndefined();
  });
});

describe('Enrichment’s list', () => {
  test('lists only Enrichment’s runs, newest first, each with its step, pipeline and chip', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const load = await seedRun(t, {
      counts: [
        { name: 'updated', value: 64 },
        { name: 'sourceLakes', value: 67 },
      ],
    });
    const archive = await seedRun(t, {
      kind: 'raw_archive',
      label: 'NHD archive',
      startedAt: NOW - 30 * MINUTE,
    });
    await seedRun(t, { kind: 'canonical_water', label: 'VT', listedIn: 'corpus' });
    await seedRun(t, { kind: 'standing_rollover', label: 'rollover', listedIn: 'corpus' });
    const list = await as.query(api.machineryRuns.listPage, {
      lane: 'enrichment',
      paginationOpts: page,
      now: NOW,
    });
    expect(list.page.map((r) => r.id)).toEqual([archive, load]);
    expect(list.indexed).toBe(true);
    expect(list.page[1]).toMatchObject({
      kind: 'pass',
      title: 'lake depth join (lagos)',
      step: 'Depth load',
      pipeline: 'depth',
      chip: null,
      line: { kind: 'pass', headline: { name: 'updated', value: 64 } },
    });
    expect(list.page[0]).toMatchObject({
      step: 'Archive fetch',
      pipeline: 'archive',
      chip: 'archive',
    });
    // Corpus never lists them; it lists the rollover beside the load.
    const corpus = await as.query(api.machineryRuns.listPage, {
      lane: 'corpus',
      paginationOpts: page,
      now: NOW,
    });
    expect(corpus.page.map((r) => r.title).sort()).toEqual(['VT', 'rollover']);
    expect(corpus.page.every((r) => r.step === null)).toBe(true);
  });

  test('is unindexed while old enrichment history waits for the backfill, and only that page', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // An elevation load from before 8d-2: no listing. Newer unlisted rows are all campaign passes.
    await seedRun(t, {
      kind: 'elevation',
      label: '3DEP elevation',
      listedIn: undefined,
      startedAt: NOW - 90 * DAY,
    });
    const campaign = await seedRun(t, {
      kind: 'corpus_campaign',
      listedIn: 'corpus',
      campaignId: 'c',
    });
    for (let i = 0; i < INDEXED_PROBE + 2; i++) {
      await seedRun(t, {
        kind: 'landmark_seed',
        listedIn: undefined,
        parentRunId: campaign,
        startedAt: NOW - i,
      });
    }
    const read = (lane: 'corpus' | 'enrichment') =>
      as.query(api.machineryRuns.listPage, { lane, paginationOpts: page, now: NOW });
    expect((await read('enrichment')).indexed).toBe(false);
    expect((await read('corpus')).indexed).toBe(true);
    await t.mutation(internal.importRunJobs.backfillListed, { chain: false });
    const after = await read('enrichment');
    expect(after.indexed).toBe(true);
    expect(after.page).toHaveLength(1);
  });

  test('its worst page stays inside the backend’s limits', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // Fifty runs of every enrichment kind, each with a full failure list, and old unlisted rows of
    // every kind for the probe.
    const kinds = Object.keys(RUN_LISTING).filter((k) => RUN_LISTING[k] === 'enrichment');
    const failures = Array.from({ length: 200 }, (_, i) => ({
      stage: 'load',
      key: `src/${i}`,
      reason: 'area mismatch with "Some Long Lake Name": 12345 m² vs 67890 m² (ratio 5.5×)',
    }));
    let n = 0;
    for (const kind of kinds) {
      await seedRun(t, {
        kind: kind as Doc<'importRuns'>['kind'],
        listedIn: undefined,
        startedAt: NOW - 200 * DAY - n++,
      });
    }
    for (let i = 0; i < 50; i++) {
      await seedRun(t, {
        kind: kinds[i % kinds.length] as Doc<'importRuns'>['kind'],
        startedAt: NOW - i * MINUTE,
        failures,
        failuresTotal: 900,
        counts: Array.from({ length: 30 }, (_, j) => ({ name: `c${j}`, value: j })),
      });
    }
    const first = await as.query(api.machineryRuns.listPage, {
      lane: 'enrichment',
      paginationOpts: { numItems: 500, cursor: null },
      now: NOW,
    });
    expect(first.page).toHaveLength(LIST_PAGE_SIZE);
    expect(first.indexed).toBe(false);
  });
});

describe('the lanes and laneOf', () => {
  test('Enrichment’s tail is its newest listed run; laneOf names each run’s page', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    expect((await as.query(api.machineryRuns.lanes, { now: NOW })).enrichment).toEqual({
      state: 'never',
      at: null,
    });
    const stalled = await seedRun(t, {
      kind: 'osm_depths',
      label: 'osm depths',
      status: 'running',
      finishedAt: undefined,
      progressAt: NOW - 11 * (RUN_QUIET_MS.osm_depths as number),
    });
    const lanes = await as.query(api.machineryRuns.lanes, { now: NOW });
    expect(lanes.enrichment).toMatchObject({ state: 'stalled', kind: 'pass' });
    const corpusRun = await seedRun(t, { kind: 'canonical_water', listedIn: 'corpus' });
    const campaign = await seedRun(t, { kind: 'corpus_campaign', listedIn: 'corpus' });
    const pass = await seedRun(t, {
      kind: 'canonical_water',
      listedIn: undefined,
      parentRunId: campaign,
    });
    const old = await seedRun(t, { kind: 'wind_climate', listedIn: undefined });
    const laneOf = (runId: Id<'importRuns'>) => as.query(api.machineryRuns.laneOf, { runId });
    expect(await laneOf(stalled)).toBe('enrichment');
    expect(await laneOf(corpusRun)).toBe('corpus');
    expect(await laneOf(pass)).toBe('corpus');
    expect(await laneOf(old)).toBe('enrichment');
    await t.run((ctx) => ctx.db.delete(old));
    expect(await laneOf(old)).toBeNull();
    const view = await as.query(api.machineryRuns.run, { runId: stalled, now: NOW });
    expect(view).toMatchObject({
      listedIn: 'enrichment',
      step: 'OSM depth tags',
      pipeline: 'depth',
    });
    const corpusView = await as.query(api.machineryRuns.run, { runId: pass, now: NOW });
    expect(corpusView).toMatchObject({ listedIn: 'corpus', step: null, pipeline: null });
  });

  test('a moderator is refused laneOf: Machinery is admin-only', async () => {
    const t = harness();
    const mod = await seedUser(t, 'moderator');
    const id = await seedRun(t);
    await expect(mod.as.query(api.machineryRuns.laneOf, { runId: id })).rejects.toThrow();
  });
});

// ── The write gate by listing ────────────────────────────────────────────────────────────────

/** Run `body` with one capability's role moved to `role`, restoring it after. */
async function withRole<R>(
  capability: 'machinery.corpus' | 'machinery.enrichment',
  role: 'moderator' | 'admin',
  body: () => Promise<R>,
): Promise<R> {
  const table = CAPABILITIES as unknown as Record<string, { role: string }>;
  const was = table[capability] as { role: string };
  table[capability] = { ...was, role };
  try {
    return await body();
  } finally {
    table[capability] = was;
  }
}

describe('the write gate by listing', () => {
  const stalledRun = (t: T, over: RunFields) =>
    seedRun(t, {
      status: 'running',
      finishedAt: undefined,
      progressAt: NOW - 40 * MINUTE,
      kind: 'lake_depth',
      ...over,
    });

  test('an Enrichment run’s writes take machinery.enrichment, a Corpus run’s machinery.corpus', async () => {
    const t = harness();
    const mod = await seedUser(t, 'moderator');
    const enr = await stalledRun(t, { listedIn: 'enrichment' });
    const cor = await stalledRun(t, { kind: 'canonical_water', listedIn: 'corpus' });
    const campaign = await seedRun(t, {
      kind: 'corpus_campaign',
      listedIn: 'corpus',
      status: 'running',
    });
    const pass = await stalledRun(t, {
      kind: 'canonical_water',
      listedIn: undefined,
      parentRunId: campaign,
    });
    const oldEnr = await stalledRun(t, { kind: 'osm_depths', listedIn: undefined });
    // Enrichment's capability opened to moderators: they may write Enrichment's runs, not Corpus's.
    await withRole('machinery.enrichment', 'moderator', async () => {
      await mod.as.mutation(api.machineryWrites.waitOnRun, { runId: enr, now: NOW });
      await mod.as.mutation(api.machineryWrites.markRunFailed, { runId: oldEnr, reason: 'gone' });
      await expect(
        mod.as.mutation(api.machineryWrites.waitOnRun, { runId: cor, now: NOW }),
      ).rejects.toThrow('Requires admin role');
      await expect(
        mod.as.mutation(api.machineryWrites.markRunFailed, { runId: pass, reason: 'x' }),
      ).rejects.toThrow('Requires admin role');
    });
    // And the other way.
    await withRole('machinery.corpus', 'moderator', async () => {
      await mod.as.mutation(api.machineryWrites.waitOnRun, { runId: cor, now: NOW });
      await mod.as.mutation(api.machineryWrites.markRunFailed, { runId: pass, reason: 'gone' });
      await expect(
        mod.as.mutation(api.machineryWrites.reopenRun, { runId: oldEnr }),
      ).rejects.toThrow('Requires admin role');
      await expect(
        mod.as.mutation(api.machineryWrites.stopWaitingOnRun, { runId: enr }),
      ).rejects.toThrow('Requires admin role');
      await expect(
        mod.as.mutation(api.machineryWrites.requestRunStop, { runId: enr }),
      ).rejects.toThrow('Requires admin role');
    });
  });

  test('the undo of a press on an Enrichment run asks the run’s page too', async () => {
    const t = harness();
    const admin = await seedUser(t, 'admin');
    const mod = await seedUser(t, 'moderator');
    const enr = await stalledRun(t, { listedIn: 'enrichment' });
    const { actionId } = await admin.as.mutation(api.machineryWrites.waitOnRun, {
      runId: enr,
      now: NOW,
    });
    // The policy's capability (machinery.corpus) open to moderators, Enrichment's not: refused.
    await withRole('machinery.corpus', 'moderator', async () => {
      await expect(mod.as.mutation(api.undo.run, { actionId })).rejects.toThrow();
    });
    expect(((await t.run((ctx) => ctx.db.get(enr))) as Doc<'importRuns'>).stallWait).toBeDefined();
    // An admin's undo goes through.
    await admin.as.mutation(api.undo.run, { actionId });
    expect(
      ((await t.run((ctx) => ctx.db.get(enr))) as Doc<'importRuns'>).stallWait,
    ).toBeUndefined();
  });

  test('a run that is gone is refused as gone to a reader, and as unauthorized to anyone else', async () => {
    const t = harness();
    const admin = await seedUser(t, 'admin');
    const mod = await seedUser(t, 'moderator');
    const id = await seedRun(t);
    await t.run((ctx) => ctx.db.delete(id));
    await expect(
      admin.as.mutation(api.machineryWrites.markRunFailed, { runId: id, reason: 'x' }),
    ).rejects.toThrow('That run no longer exists.');
    await expect(
      mod.as.mutation(api.machineryWrites.markRunFailed, { runId: id, reason: 'x' }),
    ).rejects.toThrow('Requires admin role');
  });
});

// ── Steps ────────────────────────────────────────────────────────────────────────────────────

describe('steps', () => {
  test('each step of the run’s pipeline with its newest run at or before it', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const snap = await seedRun(t, {
      label: 'ALSC 1984–87 morphometry (archive)',
      startedAt: NOW - 5 * DAY,
    });
    await seedRun(t, { label: 'ALSC 1984–87 morphometry (archive)', startedAt: NOW - 9 * DAY });
    const exportRun = await seedRun(t, {
      label: 'state-agency max depth (VT, NH)',
      startedAt: NOW - 2 * DAY,
      counts: [
        { name: 'withMaxDepth', value: 1234 },
        { name: 'archivedLakes', value: 2000 },
      ],
    });
    const load = await seedRun(t, {
      label: 'lake depth join (state agency)',
      status: 'failed',
      startedAt: NOW - DAY,
      counts: [
        { name: 'updated', value: 64 },
        { name: 'sourceLakes', value: 67 },
      ],
      failuresTotal: 3,
    });
    // A later run of a step isn't this run's: the table looks back from it.
    await seedRun(t, { label: 'ALSC 1984–87 morphometry (archive)', startedAt: NOW - MINUTE });
    const view = await as.query(api.machineryEnrichment.steps, { runId: load });
    expect(view.pipeline).toBe('depth');
    expect(view.rows.map((r) => r.step)).toEqual([
      'ALSC snapshot',
      'CSLAP snapshot',
      'NH bands snapshot',
      'Transform',
      'State-agency depths',
      'Bay depths',
      'Depth load',
      'OSM depth tags',
    ]);
    const by = Object.fromEntries(view.rows.map((r) => [r.step, r]));
    expect(by['ALSC snapshot']).toMatchObject({ runId: snap, recorded: true, inOut: null });
    expect(by['CSLAP snapshot']).toMatchObject({ runId: null, recorded: true });
    expect(by.Transform).toMatchObject({ runId: null, recorded: false });
    expect(by['State-agency depths']).toMatchObject({ runId: exportRun, inOut: '1,234 / 2,000' });
    expect(by['Depth load']).toMatchObject({
      runId: load,
      status: 'failed',
      inOut: '64 / 67',
      failed: 3,
    });
  });

  test('a run with a campaign id reads that campaign’s runs only; a run no step records reads none', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedRun(t, {
      kind: 'bathymetry_join',
      label: 'join',
      startedAt: NOW - 3 * DAY,
      campaignId: 'other',
    });
    const join = await seedRun(t, {
      kind: 'bathymetry_join',
      label: 'join',
      startedAt: NOW - 2 * DAY,
      campaignId: 'k',
    });
    const cov = await seedRun(t, {
      kind: 'bathymetry_coverage',
      label: 'coverage',
      campaignId: 'k',
      counts: [{ name: 'contouredBodies', value: 812 }],
    });
    const view = await as.query(api.machineryEnrichment.steps, { runId: cov });
    expect(view.pipeline).toBe('contours');
    const by = Object.fromEntries(view.rows.map((r) => [r.step, r]));
    expect(by.Join?.runId).toBe(join);
    expect(by.Coverage).toMatchObject({ runId: cov, inOut: '812' });
    expect(by['Contour sources']).toMatchObject({ runId: null, recorded: true });
    expect(by.Tile).toMatchObject({ recorded: false });
    const corpusRun = await seedRun(t, { kind: 'canonical_water', listedIn: 'corpus' });
    expect(await as.query(api.machineryEnrichment.steps, { runId: corpusRun })).toEqual({
      pipeline: null,
      rows: [],
    });
    await t.run((ctx) => ctx.db.delete(corpusRun));
    expect(await as.query(api.machineryEnrichment.steps, { runId: corpusRun })).toEqual({
      pipeline: null,
      rows: [],
    });
  });

  test('stays bounded however much history a kind has', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    for (let i = 0; i < 120; i++) {
      await seedRun(t, { label: 'lake depth join (x)', startedAt: NOW - (i + 2) * DAY });
    }
    const load = await seedRun(t, { label: 'lake depth join (x)' });
    const view = await as.query(api.machineryEnrichment.steps, { runId: load });
    expect(view.rows.find((r) => r.step === 'Depth load')?.runId).toBe(load);
  });

  test('finds a step behind newer runs of its kind, and says when its search stopped short', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const elevation = { kind: 'elevation' as const, label: '3DEP elevation' };
    const snap = await seedRun(t, {
      kind: 'elevation',
      label: '3DEP snapshot (archive)',
      startedAt: NOW - 40 * DAY,
    });
    for (let i = 0; i < 10; i++)
      await seedRun(t, { ...elevation, startedAt: NOW - (20 + i) * DAY });
    const load = await seedRun(t, elevation);
    const near = await as.query(api.machineryEnrichment.steps, { runId: load });
    const snapRow = near.rows.find((r) => r.step === 'Elevation snapshot');
    expect(snapRow).toMatchObject({ runId: snap, searchedAll: true });
    // Past the bound: the snapshot exists but sits behind more loads than one search reads.
    for (let i = 0; i < STEP_SCAN; i++) {
      await seedRun(t, { ...elevation, startedAt: NOW - (2 + i * 0.1) * DAY });
    }
    const far = await as.query(api.machineryEnrichment.steps, { runId: load });
    expect(far.rows.find((r) => r.step === 'Elevation snapshot')).toMatchObject({
      runId: null,
      searchedAll: false,
    });
    expect(far.rows.find((r) => r.step === 'Elevation load')).toMatchObject({ runId: load });
  });

  test('stepRowsOf: the newest of a step at or before, ties by start', () => {
    const run = {
      _id: 'r' as Id<'importRuns'>,
      kind: 'elevation',
      label: '3DEP elevation',
      startedAt: 10,
      counts: [],
      failuresTotal: 0,
      status: 'succeeded',
    } as unknown as Doc<'importRuns'>;
    const snap = (id: string, startedAt: number) =>
      ({
        ...run,
        _id: id,
        label: '3DEP snapshot (archive)',
        startedAt,
      }) as unknown as Doc<'importRuns'>;
    const view = stepRowsOf(run, [snap('a', 3), snap('b', 9), snap('c', 11)]);
    expect(view.rows.map((r) => [r.step, r.runId])).toEqual([
      ['Elevation snapshot', 'b'],
      ['Elevation load', null],
    ]);
  });

  test('stepRowsOf: each step’s run carries its verdict, the inputs to re-read it, and its mark', () => {
    const base = {
      counts: [],
      failuresTotal: 0,
      kind: 'lake_depth',
    };
    const load = {
      ...base,
      _id: 'load',
      label: 'lake depth join (x)',
      startedAt: NOW - MINUTE,
      status: 'running',
      progressAt: NOW - 40 * MINUTE,
    } as unknown as Doc<'importRuns'>;
    const marked = {
      ...base,
      _id: 'snap',
      label: 'CSLAP lake mean depth (archive)',
      startedAt: NOW - DAY,
      status: 'failed',
      markedFailed: { byUserId: 'p', at: NOW - DAY, reason: 'x', actionId: 'a' },
    } as unknown as Doc<'importRuns'>;
    const view = stepRowsOf(load, [load, marked], NOW);
    const by = Object.fromEntries(view.rows.map((r) => [r.step, r]));
    expect(by['Depth load']).toMatchObject({
      liveness: { state: 'stalled' },
      livenessInputs: {
        self: { kind: 'lake_depth', status: 'running', progressAt: NOW - 40 * MINUTE },
      },
      marked: false,
    });
    expect(by['CSLAP snapshot']).toMatchObject({
      liveness: { state: 'finished' },
      livenessInputs: null,
      marked: true,
    });
    expect(by['ALSC snapshot']).toMatchObject({
      liveness: null,
      livenessInputs: null,
      marked: false,
    });
  });
});

// ── The Overview ─────────────────────────────────────────────────────────────────────────────

describe('the Overview', () => {
  test('Awaiting enrichment is the library’s stored count of active bodies awaiting it', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    expect((await as.query(api.console.corpusCounts, {})).enrichment).toEqual({
      count: 0,
      capped: false,
    });
    await t.run((ctx) =>
      ctx.db.insert('bodyLibraryCounts', {
        lane: 'active',
        scope: '*',
        key: 'curation:enrichment',
        count: 58,
      }),
    );
    expect((await as.query(api.console.corpusCounts, {})).enrichment).toEqual({
      count: 58,
      capped: false,
    });
  });

  test('the feed’s import rows carry the page each opens on', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const elevation = await seedRun(t, {
      kind: 'elevation',
      label: '3DEP elevation',
      listedIn: undefined,
    });
    const corpusRun = await seedRun(t, {
      kind: 'canonical_water',
      label: 'VT',
      listedIn: 'corpus',
    });
    const campaign = await seedRun(t, { kind: 'corpus_campaign', listedIn: 'corpus' });
    const pass = await seedRun(t, {
      kind: 'corpus_merge',
      listedIn: undefined,
      parentRunId: campaign,
    });
    const feed = await as.query(api.console.systemFeed, {});
    const target = (id: Id<'importRuns'>) => feed.find((r) => r.target.id === id)?.target;
    expect(target(elevation)?.listedIn).toBe('enrichment');
    expect(target(corpusRun)?.listedIn).toBe('corpus');
    expect(target(pass)?.listedIn).toBe('corpus');
  });
});
