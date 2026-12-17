/**
 * Machinery › Corpus's reads (D341, B01-8a). What matters:
 *
 *  - **One verdict.** The sidebar's tail, the run list, the campaign page and the Overview's card all
 *    read core's `runLiveness`, so the same rows at the same `now` say the same thing everywhere.
 *  - **Nothing false before the backfill.** An old pass has no `listedIn` and no campaign row until
 *    `importRunJobs`' backfill runs: it isn't listed, and `indexed` says the history is incomplete.
 *  - **A reconstructed campaign is history**: never running, late or stalled; its flags and plan
 *    *Not recorded*.
 *  - **Every read is admin's** and bounded (the harness counts ranges and documents read).
 */
import {
  AERIAL_REFUSED_NOTE,
  AERIAL_REPORT_NOTE_PREFIX,
  AERIAL_VERIFY_CHECKS,
  campaignLiveness,
  RUN_QUIET_MS,
  runHealth,
  runLiveness,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { DRY_RUN_NOTE } from './importRuns';
import { lastCampaignRun } from './lib/campaignRuns';
import {
  CAMPAIGN_PASS_LIMIT,
  INDEXED_PROBE,
  isAppliedHandPass,
  isReconstructed,
  LIST_PAGE_SIZE,
  type RunRowView,
  recordedFlagsOf,
} from './machineryRuns';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = Date.UTC(2026, 10, 27, 14, 0);
const E_LOAD = RUN_QUIET_MS.canonical_water as number;

function must<V>(value: V | undefined | null): V {
  if (value === undefined || value === null) throw new Error('expected a value');
  return value;
}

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
async function seedUser(t: T, role: 'member' | 'moderator' | 'admin', name: string = role) {
  const subject = `machinery-${role}-${seq++}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: name,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: NOW - 400 * DAY,
      profileImageUrl: `https://img/${subject}`,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedAction(
  t: T,
  by: Id<'profiles'>,
  action: 'wait_on_run' | 'mark_run_failed',
): Promise<Id<'moderationActions'>> {
  return await t.run((ctx) =>
    ctx.db.insert('moderationActions', {
      actorId: by,
      action,
      targetType: 'importRun',
      targetId: 'x',
      reason: 'seeded',
      createdAt: NOW,
    }),
  );
}

type RunFields = Partial<Omit<Doc<'importRuns'>, '_id' | '_creationTime'>>;

async function seedRun(t: T, over: RunFields = {}): Promise<Id<'importRuns'>> {
  return await t.run((ctx) =>
    ctx.db.insert('importRuns', {
      kind: 'canonical_water',
      label: 'run',
      deployment: 'dev',
      isProd: false,
      status: 'running',
      startedAt: NOW - 30 * MINUTE,
      progressAt: NOW,
      counts: [],
      stages: [],
      failures: [],
      failuresTotal: 0,
      listedIn: 'corpus',
      ...over,
    }),
  );
}

const PLAN = [
  { pass: 'build-region', by: 'script' as const },
  { pass: 'merge', by: 'script' as const },
  { pass: 'load', by: 'script' as const },
  { pass: 'load-sub-areas', by: 'script' as const, skipped: 'no actor given' },
  { pass: 'landmarks', by: 'script' as const },
  { pass: 'load-landmarks', by: 'script' as const },
  { pass: 'load-landmark-names', by: 'script' as const },
  { pass: 'prune-floor', by: 'hand' as const },
  { pass: 'seed-standing', by: 'hand' as const },
  { pass: 'retire-absorbed', by: 'hand' as const },
];

/** A campaign row opened by the script, with the two passes it has finished and the load running. */
async function seedCampaign(t: T, id = 'a07a-20261127', loadQuietMs = MINUTE) {
  const start = NOW - 74 * MINUTE;
  const campaign = await seedRun(t, {
    kind: 'corpus_campaign',
    label: `Corpus campaign ${id}`,
    campaignId: id,
    startedAt: start,
    progressAt: NOW - 46 * MINUTE,
    scope: { pass: 'full-canonical', states: ['VT', 'NH', 'ME', 'MA', 'NY'], complete: true },
    campaign: { flags: ['--states=all'], plan: PLAN },
  });
  const pass = (over: RunFields) =>
    seedRun(t, { campaignId: id, parentRunId: campaign, listedIn: undefined, ...over });
  const region = await pass({
    kind: 'region_masks',
    campaignPass: 'build-region',
    status: 'succeeded',
    startedAt: start,
    finishedAt: start + 4 * MINUTE,
    progressAt: start + 4 * MINUTE,
    counts: [{ name: 'maskFeatures', value: 12 }],
  });
  const merge = await pass({
    kind: 'corpus_merge',
    campaignPass: 'merge',
    status: 'succeeded',
    startedAt: start + 5 * MINUTE,
    finishedAt: start + 28 * MINUTE,
    progressAt: start + 28 * MINUTE,
    counts: [
      { name: 'emitted', value: 25_050 },
      { name: 'absorbedPairs', value: 96 },
    ],
    stages: [{ name: 'osm' }, { name: 'nhd' }],
  });
  const load = await pass({
    kind: 'canonical_water',
    campaignPass: 'load',
    startedAt: start + 28 * MINUTE,
    progressAt: NOW - loadQuietMs,
    counts: [
      { name: 'inserted', value: 0 },
      { name: 'updated', value: 9_412 },
      { name: 'batchesApplied', value: 66 },
      { name: 'batchesTotal', value: 170 },
    ],
    failures: [
      { stage: 'load', key: 'nhd/1', reason: 'self-intersects' },
      { stage: 'load', reason: 'no key' },
    ],
    failuresTotal: 3,
  });
  return { campaign, region, merge, load };
}

describe('every read is admin’s', () => {
  test('a moderator and a member are refused each read; an admin is served', async () => {
    const t = harness();
    const runId = await seedRun(t);
    const page = { numItems: 10, cursor: null };
    const reads = (as: Awaited<ReturnType<typeof seedUser>>['as']) => [
      as.query(api.machineryRuns.lanes, {}),
      as.query(api.machineryRuns.listPage, { lane: 'corpus', paginationOpts: page }),
      as.query(api.machineryRuns.campaign, { runId }),
      as.query(api.machineryRuns.run, { runId }),
      as.query(api.machineryRuns.events, { runId, paginationOpts: page }),
    ];
    for (const role of ['moderator', 'member'] as const) {
      const { as } = await seedUser(t, role);
      for (const read of reads(as)) await expect(read).rejects.toThrow();
    }
    for (const read of reads(t)) await expect(read).rejects.toThrow();
    const { as } = await seedUser(t, 'admin');
    for (const read of reads(as)) await expect(read).resolves.toBeDefined();
  });
});

describe('lanes', () => {
  test('never with nothing listed; an unlisted run is not the tail', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const lanes = await as.query(api.machineryRuns.lanes, {});
    expect({ corpus: lanes.corpus, imagery: lanes.imagery }).toEqual({
      corpus: { state: 'never', at: null },
      // No watch open: the Imagery lane reads not started (B01-8b-2).
      imagery: { state: 'notStarted', crons: null, ready: false, health: null },
    });
    // No season record and nothing ticked: the Weather lane reads the season shut (B01-8c-2).
    expect(lanes.weather).toMatchObject({ seasonOpen: false, health: { word: 'notRecorded' } });
    expect(lanes.weather.crons).toHaveLength(7);
    await seedRun(t, { listedIn: undefined, kind: 'lake_depth' });
    expect((await as.query(api.machineryRuns.lanes, {})).corpus.state).toBe('never');
  });

  test('a pass on its own goes late past 2× its gap and stalled past 10×, on the caller’s clock', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedRun(t, { progressAt: NOW - 2 * E_LOAD - 2 * MINUTE });
    const tail = (await as.query(api.machineryRuns.lanes, { now: NOW })).corpus;
    expect(tail).toMatchObject({ state: 'late', at: NOW - 2 * E_LOAD - 2 * MINUTE, kind: 'pass' });
    // A live tail carries its inputs, which core's rule re-reads to the server's own verdicts.
    const self = must(tail.livenessInputs).self;
    expect(runLiveness(self, NOW).state).toBe('late');
    expect(runLiveness(self, NOW + 10 * E_LOAD).state).toBe('stalled');
    vi.setSystemTime(NOW + 10 * E_LOAD);
    expect((await as.query(api.machineryRuns.lanes, { now: NOW + 10 * E_LOAD })).corpus.state).toBe(
      'stalled',
    );
    // A client can't claim a clock more than a minute from the server's.
    vi.setSystemTime(NOW);
    expect((await as.query(api.machineryRuns.lanes, { now: NOW + DAY })).corpus.state).toBe('late');
  });

  test('corpusLane is the lanes read’s corpus tail alone, at the same now (the Inbox’s line)', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    expect(await as.query(api.machineryRuns.corpusLane, {})).toEqual({ state: 'never', at: null });
    await seedRun(t, { progressAt: NOW - 2 * E_LOAD - 2 * MINUTE });
    for (const now of [NOW, NOW + 10 * E_LOAD]) {
      vi.setSystemTime(now);
      expect(await as.query(api.machineryRuns.corpusLane, { now })).toEqual(
        (await as.query(api.machineryRuns.lanes, { now })).corpus,
      );
    }
    vi.setSystemTime(NOW);
  });

  test('a stored wait holds a stall as waiting only until its time', async () => {
    const t = harness();
    const { id: by, as } = await seedUser(t, 'admin');
    const actionId = await seedAction(t, by, 'wait_on_run');
    await seedRun(t, {
      progressAt: NOW - 40 * MINUTE,
      stallWait: { until: NOW + 30 * MINUTE, byUserId: by, at: NOW, actionId },
    });
    expect((await as.query(api.machineryRuns.lanes, {})).corpus.state).toBe('waiting');
    vi.setSystemTime(NOW + 30 * MINUTE);
    expect((await as.query(api.machineryRuns.lanes, {})).corpus.state).toBe('stalled');
  });

  test('finished: failed (a mark included) or ok, at its close', async () => {
    const t = harness();
    const { id: by, as } = await seedUser(t, 'admin');
    const actionId = await seedAction(t, by, 'mark_run_failed');
    const runId = await seedRun(t, { status: 'succeeded', finishedAt: NOW - MINUTE });
    expect((await as.query(api.machineryRuns.lanes, {})).corpus).toEqual({
      state: 'ok',
      at: NOW - MINUTE,
    });
    // Marked failed while running: never running again, whatever its heartbeat says.
    await t.run((ctx) =>
      ctx.db.patch(runId, {
        status: 'running',
        finishedAt: undefined,
        progressAt: NOW,
        markedFailed: { byUserId: by, at: NOW, reason: 'laptop slept', actionId },
      }),
    );
    expect((await as.query(api.machineryRuns.lanes, {})).corpus.state).toBe('failed');
  });

  test('a campaign reads its running pass', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const { campaign, load } = await seedCampaign(t, 'c1', 41 * MINUTE);
    const lanes = await as.query(api.machineryRuns.lanes, { now: NOW });
    expect(lanes.corpus).toMatchObject({
      state: 'stalled',
      at: NOW - 46 * MINUTE,
      kind: 'campaign',
    });
    const inputs = must(lanes.corpus.livenessInputs);
    expect(campaignLiveness(inputs.self, inputs.passes, NOW).state).toBe('stalled');
    expect(campaign).toBeDefined();
    // The load beats: running.
    await t.run((ctx) => ctx.db.patch(load, { progressAt: NOW }));
    expect((await as.query(api.machineryRuns.lanes, { now: NOW })).corpus.state).toBe('running');
  });
});

describe('listPage', () => {
  test('lists listed runs newest first, a campaign with its facts and a pass with its headline', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const vt = await seedRun(t, {
      label: 'VT canonical water',
      status: 'succeeded',
      startedAt: NOW - 30 * DAY,
      finishedAt: NOW - 30 * DAY,
      counts: [{ name: 'inserted', value: 8_214 }],
    });
    await seedRun(t, {
      kind: 'floor_prune',
      label: 'prune',
      status: 'succeeded',
      campaignId: 'c1',
      startedAt: NOW - 2 * DAY,
      finishedAt: NOW - 2 * DAY,
      notes: [DRY_RUN_NOTE],
      counts: [{ name: 'scanned', value: 40 }],
    });
    const { campaign } = await seedCampaign(t, 'c1');
    const res = await as.query(api.machineryRuns.listPage, {
      lane: 'corpus',
      paginationOpts: { numItems: 25, cursor: null },
      now: NOW,
    });
    expect(res.isDone).toBe(true);
    expect(res.indexed).toBe(true);
    expect(res.page.map((r) => r.title)).toEqual(['c1', 'prune-floor', 'VT canonical water']);
    const [c, prune, load] = res.page as [RunRowView, RunRowView, RunRowView];
    expect(c).toMatchObject({
      id: campaign,
      kind: 'campaign',
      campaignId: 'c1',
      status: 'running',
      liveness: { state: 'running', expectedMs: E_LOAD },
      dryRun: false,
      marked: false,
      scope: { pass: 'full-canonical', complete: true },
      finishedAt: null,
      line: {
        kind: 'campaign',
        passesDone: 2,
        passesPlanned: 10,
        current: 'load',
        stoppedAt: null,
        bodiesLoaded: 9_412,
        recorded: true,
      },
    });
    expect(prune).toMatchObject({
      kind: 'pass',
      dryRun: true,
      scope: null,
      liveness: { state: 'finished' },
      line: { kind: 'pass', headline: { name: 'scanned', value: 40 } },
    });
    expect(load).toMatchObject({
      id: vt,
      line: { kind: 'pass', headline: { name: 'inserted', value: 8_214 } },
    });
  });

  test('a failed campaign says where it stopped', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedRun(t, {
      kind: 'corpus_campaign',
      campaignId: 'c2',
      status: 'failed',
      finishedAt: NOW,
      campaign: { flags: [], plan: [], exitCode: 1, lastPass: 'load-sub-areas' },
    });
    const [row] = (
      await as.query(api.machineryRuns.listPage, {
        lane: 'corpus',
        paginationOpts: { numItems: 25, cursor: null },
      })
    ).page;
    expect(row?.line).toEqual({
      kind: 'campaign',
      passesDone: 0,
      passesPlanned: null,
      current: null,
      stoppedAt: 'load-sub-areas',
      bodiesLoaded: null,
      recorded: true,
    });
  });

  test('before the backfill an old pass is simply not listed, and the list says it is incomplete', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // An August campaign's merge and load, from before B01-8a: no listedIn, no parent, no campaign row.
    for (const kind of ['corpus_merge', 'canonical_water'] as const) {
      await seedRun(t, {
        kind,
        listedIn: undefined,
        campaignId: 'a07a-20260807',
        status: 'succeeded',
        startedAt: NOW - 100 * DAY,
        finishedAt: NOW - 100 * DAY,
        progressAt: undefined,
      });
    }
    // An enrichment run is never listed under Corpus, and doesn't hold `indexed` down.
    await seedRun(t, { kind: 'lake_depth', listedIn: undefined, status: 'succeeded' });
    const read = () =>
      as.query(api.machineryRuns.listPage, {
        lane: 'corpus',
        paginationOpts: { numItems: 25, cursor: null },
      });
    expect(await read()).toMatchObject({ page: [], isDone: true, indexed: false });
    // A run started after the deploy lists at once; the old ones still don't, and still say so.
    await seedRun(t, { kind: 'floor_prune', label: 'new prune', status: 'succeeded' });
    const after = await read();
    expect(after.page.map((r) => r.title)).toEqual(['prune-floor']);
    expect(after.indexed).toBe(false);
    // The backfill lists (or parents) them: the list is complete.
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query('importRuns').collect()) {
        if (r.kind !== 'lake_depth' && r.listedIn === undefined) {
          await ctx.db.patch(r._id, { listedIn: 'corpus' });
        }
      }
    });
    expect((await read()).indexed).toBe(true);
    // A campaign's own passes (with a parent) never hold it down, and are never listed singly.
    await seedCampaign(t, 'c3');
    const withCampaign = await read();
    expect(withCampaign.indexed).toBe(true);
    expect(withCampaign.page.filter((r) => r.kind === 'campaign').map((r) => r.title)).toEqual([
      'c3',
    ]);
  });

  test('history waiting for the backfill reads unindexed though newer unlisted runs are others', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedRun(t, {
      kind: 'corpus_merge',
      listedIn: undefined,
      campaignId: 'a07a-20260807',
      status: 'succeeded',
      startedAt: NOW - 100 * DAY,
      finishedAt: NOW - 100 * DAY,
    });
    // More of another pipeline's runs, never listed under Corpus, than the newest-first probe reads.
    for (let n = 0; n <= INDEXED_PROBE; n++) {
      await seedRun(t, {
        kind: 'lake_depth',
        listedIn: undefined,
        status: 'succeeded',
        startedAt: NOW - n * MINUTE,
      });
    }
    const read = () =>
      as.query(api.machineryRuns.listPage, {
        lane: 'corpus',
        paginationOpts: { numItems: 25, cursor: null },
      });
    expect((await read()).indexed).toBe(false);
  });

  test('pages 25 at a time over many campaigns, inside the backend’s limits', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    for (let i = 0; i < 30; i++) {
      const c = await seedRun(t, {
        kind: 'corpus_campaign',
        campaignId: `c-${i}`,
        status: 'succeeded',
        startedAt: NOW - (i + 1) * DAY,
        finishedAt: NOW - (i + 1) * DAY,
        campaign: { flags: [], plan: PLAN },
      });
      for (let p = 0; p < CAMPAIGN_PASS_LIMIT + 2; p++) {
        await seedRun(t, {
          kind: 'landmark_seed',
          parentRunId: c,
          listedIn: undefined,
          status: 'succeeded',
          startedAt: NOW - (i + 1) * DAY + p,
        });
      }
    }
    const first = await as.query(api.machineryRuns.listPage, {
      lane: 'corpus',
      paginationOpts: { numItems: 500, cursor: null },
    });
    expect(first.page).toHaveLength(LIST_PAGE_SIZE);
    expect(first.page[0]?.title).toBe('c-0');
    expect(first.page[0]?.line).toMatchObject({ passesDone: CAMPAIGN_PASS_LIMIT });
    const second = await as.query(api.machineryRuns.listPage, {
      lane: 'corpus',
      paginationOpts: { numItems: 25, cursor: first.continueCursor },
    });
    expect(second.page.map((r) => r.title)).toEqual(['c-25', 'c-26', 'c-27', 'c-28', 'c-29']);
    expect(second.isDone).toBe(true);
  });
});

describe('campaign', () => {
  test('merges the plan with its passes, the by-hand ones after', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const { campaign, region, merge, load } = await seedCampaign(t, 'c1', 41 * MINUTE);
    const prune = await seedRun(t, {
      kind: 'floor_prune',
      campaignId: 'c1',
      status: 'succeeded',
      startedAt: NOW - MINUTE,
      finishedAt: NOW,
      notes: [DRY_RUN_NOTE],
    });
    await t.run((ctx) =>
      ctx.db.insert('runEvents', {
        runId: load,
        seq: 0,
        at: NOW - 41 * MINUTE,
        loggedAt: NOW - 37 * MINUTE,
        kind: 'flush',
        text: 'batchesApplied=66',
      }),
    );
    const view = await as.query(api.machineryRuns.campaign, { runId: campaign, now: NOW });
    expect(view).not.toBeNull();
    if (view === null) return;
    expect(await as.query(api.machineryRuns.campaign, { campaignId: 'c1', now: NOW })).toEqual(
      view,
    );
    expect(view.recorded).toBe(true);
    expect(view.flags).toEqual(['--states=all']);
    expect(view.liveness).toMatchObject({ state: 'stalled', quietMs: 41 * MINUTE });
    expect(view.row.liveness).toEqual(view.liveness);
    expect(view.passes.map((p) => [p.pass, p.by, p.state, p.skipped])).toEqual([
      ['build-region', 'script', 'done', null],
      ['merge', 'script', 'done', null],
      ['load', 'script', 'stalled', null],
      ['load-sub-areas', 'script', 'skipped', 'no actor given'],
      ['landmarks', 'script', 'waiting', null],
      ['load-landmarks', 'script', 'waiting', null],
      ['load-landmark-names', 'script', 'waiting', null],
      ['prune-floor', 'hand', 'dryRun', null],
      ['seed-standing', 'hand', 'notRun', null],
      // The merge absorbed pairs, and no applied retire has run.
      ['retire-absorbed', 'hand', 'required', null],
    ]);
    expect(view.passes[0]).toMatchObject({
      does: 'Region masks',
      run: { id: region, inUp: null, failed: 0 },
    });
    expect(view.passes[2]?.run).toMatchObject({ id: load, inUp: { in: 0, up: 9_412 }, failed: 3 });
    expect(view.passes[7]?.run?.id).toBe(prune);
    expect(view.current).toEqual({
      runId: load,
      pass: 'load',
      counts: expect.any(Array),
      progressAt: NOW - 41 * MINUTE,
      batches: { applied: 66, total: 170 },
      failures: { stored: 2, total: 3, keys: ['nhd/1'] },
    });
    expect(view.path.map((s) => s.name)).toEqual(['osm', 'nhd']);
    expect(view.marked).toBeNull();
    expect(view.waiting).toBeNull();
    expect(view.clockSkewMs).toBe(4 * MINUTE);
    void merge;
  });

  test('a retire applied clears required; a finished campaign’s unstarted passes are not run', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const { campaign, load } = await seedCampaign(t, 'c1');
    await t.run(async (ctx) => {
      await ctx.db.patch(load, { status: 'failed', finishedAt: NOW });
      await ctx.db.patch(campaign, {
        status: 'failed',
        finishedAt: NOW,
        campaign: { flags: [], plan: PLAN, exitCode: 1, lastPass: 'load' },
      });
    });
    await seedRun(t, {
      kind: 'absorbed_retire',
      campaignId: 'c1',
      status: 'succeeded',
      finishedAt: NOW,
    });
    const view = await as.query(api.machineryRuns.campaign, { runId: campaign });
    expect(view?.liveness).toEqual({ state: 'finished' });
    expect(view?.passes.map((p) => p.state)).toEqual([
      'done',
      'done',
      'failed',
      'skipped',
      'notRun',
      'notRun',
      'notRun',
      'notRun',
      'notRun',
      'done',
    ]);
    // Nothing running: the page shows the last pass that ran.
    expect(view?.current?.runId).toBe(load);
    expect(view?.clockSkewMs).toBeNull();
    expect(view?.row.line).toMatchObject({ stoppedAt: 'load' });
  });

  test('a wait on the running pass and a mark on the campaign, with the people', async () => {
    const t = harness();
    const { id: by, as } = await seedUser(t, 'admin', 'Avery');
    const actionId = await seedAction(t, by, 'wait_on_run');
    const { campaign, load } = await seedCampaign(t, 'c1', 41 * MINUTE);
    await t.run((ctx) =>
      ctx.db.patch(load, {
        stallWait: { until: NOW + 30 * MINUTE, byUserId: by, at: NOW, actionId },
      }),
    );
    const waited = await as.query(api.machineryRuns.campaign, { runId: campaign, now: NOW });
    expect(waited?.liveness.state).toBe('waiting');
    expect(waited?.passes[2]?.state).toBe('stalled');
    expect(waited?.waiting).toEqual({
      by: { id: by, name: 'Avery', avatarUrl: expect.stringMatching(/^https:\/\/img\//) },
      at: NOW,
      until: NOW + 30 * MINUTE,
    });
    await t.run((ctx) =>
      ctx.db.patch(campaign, {
        markedFailed: { byUserId: by, at: NOW, reason: 'laptop slept', actionId },
        loaderFinish: { status: 'succeeded', at: NOW + MINUTE },
      }),
    );
    const marked = await as.query(api.machineryRuns.campaign, { runId: campaign, now: NOW });
    expect(marked?.liveness).toEqual({ state: 'finished' });
    expect(marked?.row.marked).toBe(true);
    expect(marked?.marked).toMatchObject({
      by: { id: by, name: 'Avery' },
      reason: 'laptop slept',
      loaderFinish: { status: 'succeeded', at: NOW + MINUTE },
    });
    // The wait, expired, is no longer shown.
    vi.setSystemTime(NOW + 31 * MINUTE);
    expect(
      (await as.query(api.machineryRuns.campaign, { runId: campaign, now: NOW + 31 * MINUTE }))
        ?.waiting,
    ).toBeNull();
  });

  test('the edges: no campaign id, a pass with no heartbeat, a mark by a deleted account', async () => {
    const t = harness();
    const { id: by } = await seedUser(t, 'admin');
    const { as } = await seedUser(t, 'admin');
    const actionId = await seedAction(t, by, 'mark_run_failed');
    const row = await seedRun(t, { kind: 'corpus_campaign', campaign: { flags: [], plan: [] } });
    const bare = await as.query(api.machineryRuns.campaign, { runId: row, now: NOW });
    expect(bare).toMatchObject({
      row: { title: 'run', campaignId: null, liveness: { state: 'running' } },
      flags: [],
      current: null,
      path: [],
      clockSkewMs: null,
    });
    // The script's passes from the stored plan (none): only the by-hand ones, not run.
    expect(bare?.passes.map((p) => [p.pass, p.state])).toEqual([
      ['prune-floor', 'notRun'],
      ['seed-standing', 'notRun'],
      ['retire-absorbed', 'notRun'],
    ]);
    await seedRun(t, {
      kind: 'corpus_merge',
      parentRunId: row,
      listedIn: undefined,
      progressAt: undefined,
    });
    const unbeaten = await as.query(api.machineryRuns.campaign, { runId: row, now: NOW });
    expect(unbeaten?.liveness).toEqual({ state: 'notRecorded' });
    expect(unbeaten?.passes[0]).toMatchObject({ pass: 'merge', state: 'late' });
    expect(unbeaten?.current).toMatchObject({ pass: 'merge', progressAt: null, batches: null });
    await t.run(async (ctx) => {
      await ctx.db.patch(by, { status: 'deleted' });
      await ctx.db.patch(row, { markedFailed: { byUserId: by, at: NOW, reason: 'r', actionId } });
    });
    expect((await as.query(api.machineryRuns.campaign, { runId: row }))?.marked).toEqual({
      by: { id: by, name: 'admin', avatarUrl: null },
      at: NOW,
      reason: 'r',
      loaderFinish: null,
    });
  });

  test('null for a pass, a missing run, or a campaign id with no campaign row', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const { load } = await seedCampaign(t, 'c1');
    expect(await as.query(api.machineryRuns.campaign, { runId: load })).toBeNull();
    expect(await as.query(api.machineryRuns.campaign, { campaignId: 'nope' })).toBeNull();
    expect(await as.query(api.machineryRuns.campaign, {})).toBeNull();
    // An old campaign with no row isn't assembled from its runs.
    await seedRun(t, { kind: 'corpus_merge', campaignId: 'old', listedIn: undefined });
    expect(await as.query(api.machineryRuns.campaign, { campaignId: 'old' })).toBeNull();
    const gone = await seedRun(t);
    await t.run((ctx) => ctx.db.delete(gone));
    expect(await as.query(api.machineryRuns.campaign, { runId: gone })).toBeNull();
  });

  test('a campaign id run again and again opens its newest campaign', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // Eight runs of one id, eight rows each: the newest is past the oldest 50 rows the id holds.
    let newest: Id<'importRuns'> | null = null;
    for (let n = 0; n < 8; n++) {
      const startedAt = NOW - (8 - n) * DAY;
      newest = await seedRun(t, {
        kind: 'corpus_campaign',
        campaignId: 'again',
        status: 'succeeded',
        startedAt,
        finishedAt: startedAt + MINUTE,
        campaign: { flags: [], plan: PLAN },
      });
      for (let p = 0; p < 7; p++) {
        await seedRun(t, {
          kind: 'corpus_merge',
          campaignId: 'again',
          parentRunId: newest,
          listedIn: undefined,
          status: 'succeeded',
          startedAt: startedAt + p + 1,
          finishedAt: startedAt + MINUTE,
        });
      }
    }
    const view = await as.query(api.machineryRuns.campaign, { campaignId: 'again', now: NOW });
    expect(view?.row.id).toBe(newest);
  });

  test('a campaign id run again keeps each campaign’s by-hand passes its own', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // An earlier campaign under the same id, which ran an applied retire after its merge.
    const earlier = await seedRun(t, {
      kind: 'corpus_campaign',
      campaignId: 'c1',
      status: 'succeeded',
      startedAt: NOW - 20 * DAY,
      finishedAt: NOW - 20 * DAY + 60 * MINUTE,
      campaign: { flags: [], plan: PLAN },
    });
    const oldRetire = await seedRun(t, {
      kind: 'absorbed_retire',
      campaignId: 'c1',
      status: 'succeeded',
      startedAt: NOW - 19 * DAY,
      finishedAt: NOW - 19 * DAY + MINUTE,
    });
    const { campaign } = await seedCampaign(t, 'c1');
    const prune = await seedRun(t, {
      kind: 'floor_prune',
      campaignId: 'c1',
      status: 'succeeded',
      startedAt: NOW - MINUTE,
      finishedAt: NOW,
    });
    const passOf = (
      view: { passes: { pass: string; state: string; run: { id: unknown } | null }[] } | null,
      pass: string,
    ) => view?.passes.find((p) => p.pass === pass);
    const now = await as.query(api.machineryRuns.campaign, { runId: campaign, now: NOW });
    // The earlier campaign's retire is not this one's: its merge's absorbed pairs still want one.
    expect(passOf(now, 'retire-absorbed')).toMatchObject({ state: 'required', run: null });
    expect(passOf(now, 'prune-floor')?.run?.id).toBe(prune);
    const then = await as.query(api.machineryRuns.campaign, { runId: earlier, now: NOW });
    expect(passOf(then, 'retire-absorbed')?.run?.id).toBe(oldRetire);
    // The later campaign's prune is not the earlier one's.
    expect(passOf(then, 'prune-floor')).toMatchObject({ state: 'notRun', run: null });
  });

  test('a recorded campaign is judged by the passes under it, as its list row is', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const { campaign, load } = await seedCampaign(t, 'c1');
    // A row left running under the same id with no parent: no heartbeat, from an earlier campaign.
    await seedRun(t, {
      kind: 'canonical_water',
      campaignId: 'c1',
      listedIn: 'corpus',
      startedAt: NOW - 20 * DAY,
      progressAt: undefined,
    });
    const view = await as.query(api.machineryRuns.campaign, { runId: campaign, now: NOW });
    const listed = await as.query(api.machineryRuns.listPage, {
      lane: 'corpus',
      paginationOpts: { numItems: 25, cursor: null },
      now: NOW,
    });
    const row = listed.page.find((r) => r.id === campaign);
    expect(view?.liveness).toEqual(row?.liveness);
    expect(view?.liveness.state).toBe('running');
    expect(view?.row.line).toEqual(row?.line);
    expect(view?.current?.runId).toBe(load);
  });

  test('a reconstructed campaign is finished history; its flags and plan not recorded', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // Left `running` by a killed loader in August, with no heartbeat — and its pass too.
    const row = await seedRun(t, {
      kind: 'corpus_campaign',
      campaignId: 'a07a-20260809',
      startedAt: NOW - 100 * DAY,
      progressAt: NOW - 100 * DAY,
      campaign: { flags: [], plan: [], reconstructed: true } as never,
    });
    await seedRun(t, {
      kind: 'corpus_merge',
      campaignId: 'a07a-20260809',
      listedIn: undefined,
      status: 'succeeded',
      startedAt: NOW - 100 * DAY,
      progressAt: undefined,
    });
    await seedRun(t, {
      kind: 'canonical_water',
      campaignId: 'a07a-20260809',
      listedIn: undefined,
      startedAt: NOW - 100 * DAY + 1,
      progressAt: NOW - 100 * DAY,
    });
    const view = await as.query(api.machineryRuns.campaign, { runId: row });
    expect(view?.recorded).toBe(false);
    expect(view?.flags).toBeNull();
    expect(view?.liveness).toEqual({ state: 'finished' });
    expect(view?.row.liveness).toEqual({ state: 'finished' });
    expect(view?.row.line).toMatchObject({ recorded: false, passesPlanned: null, current: null });
    expect(view?.passes.slice(0, 2).map((p) => [p.pass, p.state])).toEqual([
      ['merge', 'done'],
      ['load', 'stalled'],
    ]);
    const listed = await as.query(api.machineryRuns.listPage, {
      lane: 'corpus',
      paginationOpts: { numItems: 25, cursor: null },
    });
    expect(listed.page[0]?.liveness).toEqual({ state: 'finished' });
    expect((await as.query(api.machineryRuns.lanes, {})).corpus.state).not.toMatch(
      /running|late|stalled/,
    );
  });
});

describe('isReconstructed', () => {
  test('reads the flag narrowly: only a stored true', () => {
    expect(isReconstructed({ campaign: undefined })).toBe(false);
    expect(isReconstructed({ campaign: { flags: [], plan: [] } })).toBe(false);
    expect(
      isReconstructed({ campaign: { flags: [], plan: [], reconstructed: true } as never }),
    ).toBe(true);
    expect(
      isReconstructed({ campaign: { flags: [], plan: [], reconstructed: 'yes' } as never }),
    ).toBe(false);
  });
});

describe('run', () => {
  test('one run whole, with its liveness, parent and people; a campaign row reads its passes', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const { campaign, load } = await seedCampaign(t, 'c1', 7 * MINUTE);
    const pass = await as.query(api.machineryRuns.run, { runId: load, now: NOW });
    expect(pass).toMatchObject({
      doc: { _id: load, campaignPass: 'load' },
      liveness: { state: 'late' },
      parent: { id: campaign, title: 'c1', flags: ['--states=all'] },
      marked: null,
      waiting: null,
    });
    const own = await as.query(api.machineryRuns.run, { runId: campaign, now: NOW });
    expect(own?.liveness.state).toBe('late');
    expect(own?.parent).toBeNull();
    const gone = await seedRun(t);
    await t.run((ctx) => ctx.db.delete(gone));
    expect(await as.query(api.machineryRuns.run, { runId: gone })).toBeNull();
  });
});

describe("run: the parent campaign's flags (Run it again, B01-8d-1)", () => {
  test("a pass reads its campaign's recorded flags; a reconstructed or non-campaign parent reads null", async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const { campaign, load } = await seedCampaign(t, 'c2');
    await t.run((ctx) =>
      ctx.db.patch(campaign, {
        campaign: { flags: ['--refresh', '--actor=user_1'], plan: PLAN },
      }),
    );
    expect((await as.query(api.machineryRuns.run, { runId: load, now: NOW }))?.parent).toEqual({
      id: campaign,
      title: 'c2',
      flags: ['--refresh', '--actor=user_1'],
    });
    await t.run((ctx) =>
      ctx.db.patch(campaign, {
        campaign: { flags: ['--refresh'], plan: PLAN, reconstructed: true } as never,
      }),
    );
    expect(
      (await as.query(api.machineryRuns.run, { runId: load, now: NOW }))?.parent?.flags,
    ).toBeNull();
    const other = await seedRun(t, { kind: 'canonical_water', label: 'not a campaign' });
    const child = await seedRun(t, { kind: 'canonical_water', parentRunId: other });
    expect(
      (await as.query(api.machineryRuns.run, { runId: child, now: NOW }))?.parent?.flags,
    ).toBeNull();
  });

  test("recordedFlagsOf: only a recorded campaign row's flags", () => {
    expect(recordedFlagsOf({ kind: 'corpus_campaign', campaign: undefined })).toBeNull();
    expect(
      recordedFlagsOf({ kind: 'corpus_campaign', campaign: { flags: ['--refresh'], plan: [] } }),
    ).toEqual(['--refresh']);
    expect(
      recordedFlagsOf({ kind: 'canonical_water', campaign: { flags: ['--refresh'], plan: [] } }),
    ).toBeNull();
  });
});

describe('events', () => {
  test('newest first, at most 200 a page, paging back', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const runId = await seedRun(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 230; i++) {
        await ctx.db.insert('runEvents', {
          runId,
          seq: i,
          at: NOW + i,
          loggedAt: NOW + i,
          kind: i === 229 ? 'cap' : 'flush',
          text: `line ${i}`,
          ...(i === 229 ? { dropped: 12 } : {}),
        });
      }
    });
    const first = await as.query(api.machineryRuns.events, {
      runId,
      paginationOpts: { numItems: 1_000, cursor: null },
    });
    expect(first.page).toHaveLength(200);
    expect(first.page[0]).toEqual({
      seq: 229,
      loggedAt: NOW + 229,
      kind: 'cap',
      text: 'line 229',
      dropped: 12,
    });
    expect(first.page[1]?.dropped).toBeNull();
    const rest = await as.query(api.machineryRuns.events, {
      runId,
      paginationOpts: { numItems: 200, cursor: first.continueCursor },
    });
    expect(rest.page.map((e) => e.seq)).toEqual(Array.from({ length: 30 }, (_, i) => 29 - i));
    expect(rest.isDone).toBe(true);
  });
});

describe('lastCampaignRun', () => {
  test('names the newest succeeded merge or load: never a running, failed or marked one', async () => {
    const t = harness();
    const { id: by } = await seedUser(t, 'admin');
    const actionId = await seedAction(t, by, 'mark_run_failed');
    const last = () => t.run(async (ctx) => (await lastCampaignRun(ctx))?._id ?? null);
    expect(await last()).toBeNull();
    const ok = await seedRun(t, {
      kind: 'corpus_merge',
      status: 'succeeded',
      startedAt: NOW - 10 * DAY,
    });
    expect(await last()).toBe(ok);
    await seedRun(t, { kind: 'corpus_merge', startedAt: NOW - DAY });
    await seedRun(t, { kind: 'canonical_water', status: 'failed', startedAt: NOW - DAY });
    await seedRun(t, {
      kind: 'canonical_water',
      status: 'succeeded',
      startedAt: NOW - 2 * DAY,
      markedFailed: { byUserId: by, at: NOW, reason: 'x', actionId },
    });
    expect(await last()).toBe(ok);
    const newer = await seedRun(t, {
      kind: 'canonical_water',
      status: 'succeeded',
      startedAt: NOW - 3 * DAY,
    });
    expect(await last()).toBe(newer);
  });
});

describe('where a run was written, and whether it wrote', () => {
  const doc = (over: Partial<Doc<'importRuns'>>) =>
    ({
      kind: 'floor_prune',
      label: 'prune',
      status: 'succeeded',
      notes: [],
      ...over,
    }) as Doc<'importRuns'>;

  test('applied: a by-hand pass that ran to its end, wrote, and was not marked', () => {
    expect(isAppliedHandPass(doc({}))).toBe(true);
    expect(isAppliedHandPass(doc({ notes: [DRY_RUN_NOTE] }))).toBe(false);
    expect(isAppliedHandPass(doc({ status: 'failed' }))).toBe(false);
    expect(isAppliedHandPass(doc({ status: 'running' }))).toBe(false);
    expect(isAppliedHandPass(doc({ markedFailed: {} as Doc<'importRuns'>['markedFailed'] }))).toBe(
      false,
    );
    // A script pass that wrote is *succeeded*, never *applied*; a campaign row neither.
    expect(isAppliedHandPass(doc({ kind: 'canonical_water' }))).toBe(false);
    expect(isAppliedHandPass(doc({ kind: 'corpus_campaign', campaignId: 'c1' }))).toBe(false);
  });

  test('the list row says applied; the run page says dry run; the campaign page its deployment', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const wrote = await seedRun(t, {
      kind: 'floor_prune',
      label: 'prune',
      status: 'succeeded',
      finishedAt: NOW - MINUTE,
    });
    const dry = await seedRun(t, {
      kind: 'floor_prune',
      label: 'prune',
      status: 'succeeded',
      startedAt: NOW - 40 * MINUTE,
      finishedAt: NOW - 2 * MINUTE,
      notes: [DRY_RUN_NOTE],
    });
    const list = await as.query(api.machineryRuns.listPage, {
      lane: 'corpus',
      paginationOpts: { numItems: 25, cursor: null },
      now: NOW,
    });
    expect(list.page.map((r) => [r.id, r.applied, r.dryRun])).toEqual([
      [wrote, true, false],
      [dry, false, true],
    ]);
    expect((await as.query(api.machineryRuns.run, { runId: dry, now: NOW }))?.dryRun).toBe(true);
    expect((await as.query(api.machineryRuns.run, { runId: wrote, now: NOW }))?.dryRun).toBe(false);

    const { campaign } = await seedCampaign(t, 'c2');
    await t.run((ctx) =>
      ctx.db.patch(campaign, { deployment: 'dev:agile-bee-397', isProd: false }),
    );
    const page = await as.query(api.machineryRuns.campaign, { campaignId: 'c2', now: NOW });
    expect(page).toMatchObject({ deployment: 'dev:agile-bee-397', isProd: false });
  });
});

describe('the inputs a page re-reads a row by', () => {
  const reread = (row: Pick<RunRowView, 'kind' | 'liveness' | 'livenessInputs'>, now: number) => {
    const inputs = row.livenessInputs;
    if (inputs == null) return row.liveness;
    return row.kind === 'campaign'
      ? campaignLiveness(inputs.self, inputs.passes, now)
      : runLiveness(inputs.self, now);
  };

  test('re-read at the same clock, every row says what the server said; later, it moves on', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedCampaign(t, 'c1', 41 * MINUTE);
    const lone = await seedRun(t, { startedAt: NOW - 5 * MINUTE, progressAt: NOW - MINUTE });
    await seedRun(t, { status: 'succeeded', startedAt: NOW - 90 * MINUTE, finishedAt: NOW - DAY });
    const list = await as.query(api.machineryRuns.listPage, {
      lane: 'corpus',
      paginationOpts: { numItems: 25, cursor: null },
      now: NOW,
    });
    expect(list.page.length).toBeGreaterThanOrEqual(3);
    for (const row of list.page) expect(reread(row, NOW)).toEqual(row.liveness);
    const campaignRow = list.page.find((r) => r.kind === 'campaign') as RunRowView;
    expect(campaignRow.livenessInputs?.passes.length).toBeGreaterThan(0);
    expect(list.page.find((r) => r.status === 'succeeded')?.livenessInputs).toBeNull();

    const later = NOW + 60 * MINUTE;
    vi.setSystemTime(later);
    const laterList = await as.query(api.machineryRuns.listPage, {
      lane: 'corpus',
      paginationOpts: { numItems: 25, cursor: null },
      now: later,
    });
    for (const row of laterList.page) {
      const before = list.page.find((r) => r.id === row.id) as RunRowView;
      expect(reread(before, later)).toEqual(row.liveness);
    }

    vi.setSystemTime(NOW);
    const page = await as.query(api.machineryRuns.campaign, { campaignId: 'c1', now: NOW });
    expect(reread(page?.row as RunRowView, NOW)).toEqual(page?.liveness);
    const run = await as.query(api.machineryRuns.run, { runId: lone, now: NOW });
    expect(
      reread(
        {
          kind: 'pass',
          liveness: run?.liveness as RunRowView['liveness'],
          livenessInputs: run?.livenessInputs ?? null,
        },
        NOW,
      ),
    ).toEqual(run?.liveness);
  });

  test('a mark is sent as its presence, never its record', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const { load } = await seedCampaign(t, 'c1', 41 * MINUTE);
    await as.mutation(api.machineryWrites.markRunFailed, { runId: load, reason: 'secret words' });
    const page = await as.query(api.machineryRuns.campaign, { campaignId: 'c1', now: NOW });
    expect(JSON.stringify(page?.row.livenessInputs)).not.toContain('secret words');
    expect(page?.row.livenessInputs?.passes.some((p) => p.markedFailed === true)).toBe(true);
  });
});

describe('the summer aerial’s runs (B05-3)', () => {
  // `aerial_select`, `aerial_tiles` and `aerial_assemble` are a build's stages. From B05-3 they list
  // on their own Machinery entry (the founder, 2026-11-29), each with a gap in `RUN_QUIET_MS`, so a
  // quiet one reads late, then stalled, everywhere the stall rule is read. (Before B05-3 they listed
  // on Enrichment with no pace.)
  test('list on neither Corpus nor Enrichment, and are paced', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const tiles = await seedRun(t, {
      listedIn: 'aerial',
      kind: 'aerial_tiles',
      label: 'tiles naip-20261212',
      campaignId: 'naip-20261212',
      startedAt: NOW - 6 * 60 * MINUTE,
      progressAt: NOW - 5 * 60 * MINUTE,
    });
    for (const lane of ['corpus', 'enrichment'] as const) {
      const listed = await as.query(api.machineryRuns.listPage, {
        lane,
        paginationOpts: { numItems: 25, cursor: null },
        now: NOW,
      });
      expect(listed.page).toEqual([]);
    }
    const view = must(await as.query(api.machineryRuns.run, { runId: tiles, now: NOW }));
    expect(view.liveness).toEqual({
      state: 'stalled',
      quietMs: 5 * 60 * MINUTE,
      expectedMs: 10 * MINUTE,
      waitUntil: null,
    });
    expect(view.listedIn).toBe('aerial');
    expect(view.build).toBe('naip-20261212');
    expect(view.step).toBeNull();
  });

  test('raise the sidebar’s aerial tail and Health’s verdict by the same rule', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const lanesBefore = await as.query(api.machineryRuns.lanes, { now: NOW });
    expect(lanesBefore.aerial).toEqual({ state: 'never', at: null });
    await seedRun(t, {
      listedIn: 'aerial',
      kind: 'aerial_assemble',
      label: 'assemble naip-20261212',
      campaignId: 'naip-20261212',
      startedAt: NOW - 60 * MINUTE,
      progressAt: NOW - 25 * MINUTE,
    });
    const lanes = await as.query(api.machineryRuns.lanes, { now: NOW });
    expect(lanes.aerial.state).toBe('late');
    expect(lanes.aerial.livenessInputs?.self.kind).toBe('aerial_assemble');
    expect(lanes.enrichment).toEqual({ state: 'never', at: null });
    const summary = await as.query(api.machineryHealth.summary, { now: NOW, corpus: true });
    expect(summary.aerial?.verdict).toEqual(
      runHealth({ failed: false }, { state: 'late', quietMs: 0, expectedMs: 1, waitUntil: null }),
    );
    expect(summary.enrichment).toBeNull();
    const unasked = await as.query(api.machineryHealth.summary, { now: NOW });
    expect(unasked.aerial).toBeNull();
  });

  test('judge the newest build whole, as its page does: an attempt left open outweighs a re-run going well, until the re-run succeeds', async () => {
    // A laptop killed mid-tiles leaves its row open; the re-run's row is newer and on time. Until
    // the re-run succeeds, the build page reads the build stalled (the worst open row: *Mark failed*
    // acts on it), so the sidebar, Health and the rail must too. Once it has succeeded, the old row
    // is abandoned (D370): it holds nothing anywhere, and is still listed under its stage.
    const t = harness();
    const { id: by, as } = await seedUser(t, 'admin');
    const actionId = await seedAction(t, by, 'mark_run_failed');
    const C = 'naip-20261212';
    const base = { listedIn: 'aerial' as const, campaignId: C };
    await seedRun(t, {
      ...base,
      kind: 'aerial_select',
      label: 'Summer aerial: the frame rule over the NAIP catalog',
      status: 'succeeded',
      startedAt: NOW - 9 * 60 * MINUTE,
      finishedAt: NOW - 9 * 60 * MINUTE + 7 * MINUTE,
    });
    const dead = await seedRun(t, {
      ...base,
      kind: 'aerial_tiles',
      label: `tiles ${C}`,
      startedAt: NOW - 8 * 60 * MINUTE,
      progressAt: NOW - 7 * 60 * MINUTE,
    });
    const rerun = await seedRun(t, {
      ...base,
      kind: 'aerial_tiles',
      label: `tiles ${C}`,
      startedAt: NOW - 3 * 60 * MINUTE,
      progressAt: NOW - 2 * MINUTE,
    });
    const page = must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW }));
    expect(page.phase).toBe('running');
    expect(page.currentRunId).toBe(dead);
    expect(page.liveness.state).toBe('stalled');
    const lanes = await as.query(api.machineryRuns.lanes, { now: NOW });
    expect(lanes.aerial.state).toBe('stalled');
    const summary = await as.query(api.machineryHealth.summary, { now: NOW, corpus: true });
    expect(summary.aerial?.runId).toBe(dead);
    expect(summary.aerial?.verdict.word).toBe('stalled');

    // The re-run succeeds and assemble runs on: the old attempt, last heard before the re-run
    // started, is abandoned — the build reads the assemble at work, everywhere.
    await t.run((ctx) =>
      ctx.db.patch(rerun, {
        status: 'succeeded',
        finishedAt: NOW - MINUTE,
        progressAt: NOW - MINUTE,
      }),
    );
    await seedRun(t, {
      ...base,
      kind: 'aerial_assemble',
      label: `assemble ${C}`,
      startedAt: NOW - MINUTE / 2,
      progressAt: NOW - MINUTE / 2,
    });
    const letGo = must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW }));
    expect(letGo.current).toBe('assemble');
    expect(letGo.stages[1]?.attemptStates).toEqual(['abandoned']);
    expect(letGo.stages[1]?.attempts.map((a) => a.id)).toEqual([dead]);
    expect((await as.query(api.machineryRuns.lanes, { now: NOW })).aerial.state).toBe('running');
    const calm = await as.query(api.machineryHealth.summary, { now: NOW, corpus: true });
    expect(calm.aerial?.verdict.word).toBe('running');
    expect(calm.counts.needsHand).toBe(0);

    // Marked failed (tidied), the attempt is closed: nothing changes but its word.
    await t.run((ctx) =>
      ctx.db.patch(dead, {
        markedFailed: { byUserId: by, at: NOW, reason: 'laptop died', actionId },
      }),
    );
    const after = must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW }));
    expect(after.current).toBe('assemble');
    expect(after.stages[1]?.attemptStates).toEqual(['failed']);
    expect((await as.query(api.machineryRuns.lanes, { now: NOW })).aerial.state).toBe('running');
    const healed = await as.query(api.machineryHealth.summary, { now: NOW, corpus: true });
    expect(healed.aerial?.verdict.word).toBe('running');
  });

  test('read last night’s build built and checked at any later clock: the select a Ctrl-C left open is abandoned, in the page, the lane and Health', async () => {
    // 2026-11-30: the first launch stopped a second into select (its row never closed); the re-run
    // built and verified the whole archive. Every row exactly as it was written.
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const C = 'naip-20261130';
    const at = (h: number, m: number, s: number, ms = 0) => Date.UTC(2026, 10, 30, h, m, s, ms);
    const row = (kind: Doc<'importRuns'>['kind'], label: string, from: number, to: number | null) =>
      seedRun(t, {
        listedIn: 'aerial',
        campaignId: C,
        kind,
        label,
        status: to === null ? 'running' : 'succeeded',
        startedAt: from,
        progressAt: to ?? from,
        ...(to !== null && { finishedAt: to }),
      });
    const selectLabel = 'Summer aerial: the frame rule over the NAIP catalog';
    const killed = await row('aerial_select', selectLabel, at(5, 41, 41), null);
    await row('aerial_select', selectLabel, at(5, 41, 56, 800), at(5, 41, 59, 900));
    await row('aerial_tiles', `tiles ${C}`, at(5, 42, 11, 500), at(11, 9, 43, 900));
    await row('aerial_assemble', `assemble ${C}`, at(11, 10, 16, 700), at(12, 47, 5, 600));
    const verify = await row('aerial_assemble', `verify ${C}`, at(12, 47, 8), at(13, 6, 12, 400));
    // The read clock is clamped to the server's: read with the server's clock at each instant.
    for (const now of [at(13, 7, 0), at(18, 0, 0), at(13, 7, 0) + 30 * 24 * 60 * MINUTE]) {
      vi.setSystemTime(now);
      const page = must(await as.query(api.machineryAerial.build, { campaignId: C, now }));
      expect(page.phase).toBe('built');
      expect(page.currentRunId).toBeNull();
      expect(page.stages[0]?.attempts.map((a) => a.id)).toEqual([killed]);
      expect(page.stages[0]?.attemptStates).toEqual(['abandoned']);
      const lanes = await as.query(api.machineryRuns.lanes, { now });
      expect(lanes.aerial).toEqual({ state: 'ok', at: at(13, 6, 12, 400) });
      const summary = await as.query(api.machineryHealth.summary, { now, corpus: true });
      expect(summary.aerial).toMatchObject({ runId: verify, verdict: { word: 'ok', tone: 'ok' } });
      const list = await as.query(api.machineryAerial.builds, { now });
      expect(list.builds[0]).toMatchObject({ campaignId: C, phase: 'built', current: null });
    }
    vi.setSystemTime(NOW);
  });

  test('say refused for a refused build in the lane and Health, as the page does; marked, failed', async () => {
    const t = harness();
    const { id: by, as } = await seedUser(t, 'admin');
    const actionId = await seedAction(t, by, 'mark_run_failed');
    const C = 'naip-20261212';
    const base = { listedIn: 'aerial' as const, campaignId: C, status: 'succeeded' as const };
    await seedRun(t, {
      ...base,
      kind: 'aerial_select',
      label: 'Summer aerial: the frame rule over the NAIP catalog',
      startedAt: NOW - 9 * 60 * MINUTE,
      finishedAt: NOW - 9 * 60 * MINUTE + 7 * MINUTE,
    });
    await seedRun(t, {
      ...base,
      kind: 'aerial_tiles',
      label: `tiles ${C}`,
      startedAt: NOW - 8 * 60 * MINUTE,
      finishedAt: NOW - 3 * 60 * MINUTE,
    });
    const asm = await seedRun(t, {
      ...base,
      status: 'failed',
      kind: 'aerial_assemble',
      label: `assemble ${C}`,
      startedAt: NOW - 20 * MINUTE,
      finishedAt: NOW - 18 * MINUTE,
      error: 'the assembler refused',
      notes: [AERIAL_REFUSED_NOTE],
    });
    const page = must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW }));
    expect(page.phase).toBe('refused');
    const lanes = await as.query(api.machineryRuns.lanes, { now: NOW });
    expect(lanes.aerial).toEqual({ state: 'refused', at: NOW - 18 * MINUTE });
    const summary = await as.query(api.machineryHealth.summary, { now: NOW, corpus: true });
    expect(summary.aerial).toMatchObject({ runId: asm, verdict: { word: 'refused', tone: 'red' } });

    // A person marks it failed: a mark is a failure, everywhere, never a refusal.
    await t.run((ctx) =>
      ctx.db.patch(asm, { markedFailed: { byUserId: by, at: NOW, reason: 'tidy', actionId } }),
    );
    expect(must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW })).phase).toBe(
      'failed',
    );
    expect((await as.query(api.machineryRuns.lanes, { now: NOW })).aerial.state).toBe('failed');
    expect(
      (await as.query(api.machineryHealth.summary, { now: NOW, corpus: true })).aerial?.verdict
        .word,
    ).toBe('failed');
  });

  test('say checks failed in the lane and Health where the page does; a crashed verify and a mark, failed', async () => {
    const t = harness();
    const { id: by, as } = await seedUser(t, 'admin');
    const actionId = await seedAction(t, by, 'mark_run_failed');
    const C = 'naip-20261212';
    const base = { listedIn: 'aerial' as const, campaignId: C, status: 'succeeded' as const };
    await seedRun(t, {
      ...base,
      kind: 'aerial_select',
      label: 'Summer aerial: the frame rule over the NAIP catalog',
      startedAt: NOW - 9 * 60 * MINUTE,
      finishedAt: NOW - 9 * 60 * MINUTE + 7 * MINUTE,
    });
    await seedRun(t, {
      ...base,
      kind: 'aerial_tiles',
      label: `tiles ${C}`,
      startedAt: NOW - 8 * 60 * MINUTE,
      finishedAt: NOW - 3 * 60 * MINUTE,
    });
    await seedRun(t, {
      ...base,
      kind: 'aerial_assemble',
      label: `assemble ${C}`,
      startedAt: NOW - 3 * 60 * MINUTE + MINUTE,
      finishedAt: NOW - 40 * MINUTE,
    });
    // Every check ran and the report was written; the dates check counted problems.
    const dates = AERIAL_VERIFY_CHECKS.find((c) => c.check === 'dates')?.count as string;
    const verify = await seedRun(t, {
      ...base,
      status: 'failed',
      // Verify writes its row under assemble's kind, told apart by its label (core's stage list).
      kind: 'aerial_assemble',
      label: `verify ${C}`,
      startedAt: NOW - 30 * MINUTE,
      finishedAt: NOW - 12 * MINUTE,
      error: '3 tiles draw where no cell they touch is dated',
      counts: [{ name: dates, value: 1 }],
      notes: [`${AERIAL_REPORT_NOTE_PREFIX}scripts/aerial/.scratch/${C}/report`],
    });
    const read = async () => ({
      page: must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW })),
      lane: (await as.query(api.machineryRuns.lanes, { now: NOW })).aerial,
      health: (await as.query(api.machineryHealth.summary, { now: NOW, corpus: true })).aerial,
    });
    const verdict = await read();
    expect(verdict.page.phase).toBe('checksFailed');
    expect(verdict.page.stages[3]?.state).toBe('checksFailed');
    expect(verdict.lane).toEqual({ state: 'checksFailed', at: NOW - 12 * MINUTE });
    expect(verdict.health).toMatchObject({
      runId: verify,
      verdict: { word: 'checksFailed', tone: 'red' },
    });

    // A verify that threw after a check found problems wrote no report: a crash, failed everywhere.
    await t.run((ctx) => ctx.db.patch(verify, { notes: [] }));
    const crashed = await read();
    expect(crashed.page.phase).toBe('failed');
    expect(crashed.page.stages[3]?.state).toBe('failed');
    expect(crashed.lane.state).toBe('failed');
    expect(crashed.health?.verdict.word).toBe('failed');

    // A person marks the verdict failed: a mark is a failure, everywhere.
    await t.run((ctx) =>
      ctx.db.patch(verify, {
        notes: [`${AERIAL_REPORT_NOTE_PREFIX}scripts/aerial/.scratch/${C}/report`],
        markedFailed: { byUserId: by, at: NOW, reason: 'tidy', actionId },
      }),
    );
    const marked = await read();
    expect(marked.page.phase).toBe('failed');
    expect(marked.lane.state).toBe('failed');
    expect(marked.health?.verdict.word).toBe('failed');
  });

  test('read a build that failed as failed, though a later stage ran after it by hand', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const C = 'naip-20261212';
    const base = { listedIn: 'aerial' as const, campaignId: C, status: 'succeeded' as const };
    await seedRun(t, {
      ...base,
      kind: 'aerial_select',
      label: 'Summer aerial: the frame rule over the NAIP catalog',
      startedAt: NOW - 9 * 60 * MINUTE,
      finishedAt: NOW - 9 * 60 * MINUTE + 7 * MINUTE,
    });
    const tiles = await seedRun(t, {
      ...base,
      kind: 'aerial_tiles',
      label: `tiles ${C}`,
      status: 'failed',
      startedAt: NOW - 8 * 60 * MINUTE,
      finishedAt: NOW - 3 * 60 * MINUTE,
    });
    // An assemble run by hand after it, which finished.
    await seedRun(t, {
      ...base,
      kind: 'aerial_assemble',
      label: `assemble ${C}`,
      startedAt: NOW - 2 * 60 * MINUTE,
      finishedAt: NOW - 60 * MINUTE,
    });
    const page = must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW }));
    expect(page.phase).toBe('failed');
    expect(page.shownRunId).toBe(tiles);
    expect((await as.query(api.machineryRuns.lanes, { now: NOW })).aerial.state).toBe('failed');
    const summary = await as.query(api.machineryHealth.summary, { now: NOW, corpus: true });
    expect(summary.aerial?.runId).toBe(tiles);
    expect(summary.aerial?.verdict.word).toBe('failed');
  });

  test('name a stage on Health by its stage and build — select’s own label names neither', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await seedRun(t, {
      listedIn: 'aerial',
      kind: 'aerial_select',
      label: 'Summer aerial: the frame rule over the NAIP catalog (pilot champlain)',
      campaignId: 'naip-pilot-20261212',
      startedAt: NOW - 2 * MINUTE,
      progressAt: NOW - MINUTE,
    });
    const summary = await as.query(api.machineryHealth.summary, { now: NOW, corpus: true });
    expect(summary.aerial?.label).toBe('select naip-pilot-20261212');
  });

  test('carry their build on a list row and a run page, and only theirs', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const verify = await seedRun(t, {
      listedIn: 'aerial',
      kind: 'aerial_assemble',
      label: 'verify naip-pilot-20261127 (pilot champlain)',
      campaignId: 'naip-pilot-20261127',
      status: 'succeeded',
      finishedAt: NOW,
    });
    const odd = await seedRun(t, {
      listedIn: 'aerial',
      kind: 'aerial_assemble',
      label: 'something else',
      campaignId: 'naip-20261127',
    });
    const badId = await seedRun(t, {
      listedIn: 'aerial',
      kind: 'aerial_tiles',
      label: 'tiles x',
      campaignId: 'not-a-campaign',
    });
    const load = await seedRun(t, { campaignId: 'naip-20261127' });
    const page = async (runId: Id<'importRuns'>) =>
      must(await as.query(api.machineryRuns.run, { runId, now: NOW })).build;
    expect(await page(verify)).toBe('naip-pilot-20261127');
    expect(await page(odd)).toBeNull();
    expect(await page(badId)).toBeNull();
    expect(await page(load)).toBeNull();
    const corpus = await as.query(api.machineryRuns.listPage, {
      lane: 'corpus',
      paginationOpts: { numItems: 25, cursor: null },
      now: NOW,
    });
    expect(corpus.page.map((r) => r.build)).toEqual([null]);
  });
});
