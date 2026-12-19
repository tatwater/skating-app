/**
 * Machinery › Summer aerial's reads (B05-3, D365). What matters:
 *
 *  - **A build is its stage rows, grouped by campaign id**: verify told from assemble by its label,
 *    the newest row per stage is the stage and the rest its attempts; another campaign's rows, and a
 *    row of another kind under the same id, are not this build's.
 *  - **One verdict**: a running stage reads late and stalled by core's rule at the caller's clock; a
 *    mark closes it, and the loader's own close beside the mark changes nothing.
 *  - **Bounded**: one `by_campaign` range of at most 50 rows (the 51st is never read), and the list
 *    one `by_listed_started` range and a range per build. Admin's only.
 */
import { AERIAL_REFUSED_NOTE } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { BUILDS_LIMIT, BUILDS_SCAN_LIMIT, CAMPAIGN_RUNS_LIMIT } from './machineryAerial';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 1, 16, 10);
const C = 'naip-20261201';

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
async function seedUser(t: T, role: 'member' | 'moderator' | 'admin') {
  const subject = `aerial-${role}-${seq++}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: role,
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

const LABEL = {
  select: 'Summer aerial: the frame rule over the NAIP catalog',
  tiles: `tiles ${C}`,
  assemble: `assemble ${C}`,
  verify: `verify ${C}`,
} as const;
const KIND = {
  select: 'aerial_select',
  tiles: 'aerial_tiles',
  assemble: 'aerial_assemble',
  verify: 'aerial_assemble',
} as const;

/** A finished stage row started `start` minutes before NOW. */
async function stage(
  t: T,
  which: keyof typeof LABEL,
  start: number,
  over: RunFields = {},
): Promise<Id<'importRuns'>> {
  return await t.run((ctx) =>
    ctx.db.insert('importRuns', {
      kind: KIND[which],
      label: LABEL[which],
      campaignId: C,
      deployment: 'dev:quick-fox-123',
      isProd: false,
      status: 'succeeded',
      startedAt: NOW - start * MINUTE,
      finishedAt: NOW - (start - 1) * MINUTE,
      progressAt: NOW - (start - 1) * MINUTE,
      counts: [],
      stages: [],
      failures: [],
      failuresTotal: 0,
      listedIn: 'aerial',
      scope: { pass: 'archive', states: ['CT', 'MA'], complete: true },
      ...over,
    }),
  );
}

const running = (quiet: number): RunFields => ({
  status: 'running',
  finishedAt: undefined,
  progressAt: NOW - quiet * MINUTE,
});

describe('machineryAerial.build', () => {
  test('groups a build by its id, tells verify from assemble, and keeps re-runs as attempts', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await stage(t, 'select', 600);
    const firstTiles = await stage(t, 'tiles', 590, {
      status: 'failed',
      error: 'x',
      // Seven work tiles never landed, one recorded without a key: the page names five.
      failures: [
        { stage: 'tiles', reason: 'never landed' },
        ...[1, 2, 3, 4, 5, 6].map((n) => ({ stage: 'tiles', key: `11/60${n}/745`, reason: 'r' })),
      ],
      failuresTotal: 7,
    });
    const tiles = await stage(t, 'tiles', 400, {
      counts: [
        { name: 'workTiles', value: 1764 },
        { name: 'landed', value: 1764 },
      ],
    });
    const assemble = await stage(t, 'assemble', 100, {
      notes: ['archive dev/naip/naip-summer-20261201.pmtiles', 'index x'],
    });
    const verify = await stage(t, 'verify', 20, {
      notes: ['report r', 'flown 2018-06-02 to 2025-08-14'],
    });
    // Another campaign's rows, and a row of another kind under this id: neither is this build's.
    await stage(t, 'verify', 10, { campaignId: 'naip-20261202', label: 'verify naip-20261202' });
    await stage(t, 'tiles', 5, {
      kind: 'lake_depth',
      label: 'lake depth join',
      listedIn: 'enrichment',
    });

    const view = must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW }));
    expect(view.phase).toBe('built');
    expect(view.phaseStage).toBe('verify');
    expect(view.current).toBeNull();
    expect(view.liveness).toEqual({ state: 'finished' });
    expect(view.stages.map((s) => [s.stage, s.state, s.runs, s.run?.id])).toEqual([
      ['select', 'done', 1, expect.anything()],
      ['tiles', 'done', 2, tiles],
      ['assemble', 'done', 1, assemble],
      ['verify', 'done', 1, verify],
    ]);
    expect(view.stages[1]?.attempts.map((a) => a.id)).toEqual([firstTiles]);
    expect(view.stages[1]?.attempts[0]?.error).toBe('x');
    expect(view.stages[1]?.attempts[0]?.failures).toEqual({
      stored: 7,
      total: 7,
      keys: ['11/601/745', '11/602/745', '11/603/745', '11/604/745', '11/605/745'],
    });
    expect(view.shownRunId).toBe(verify);
    expect(view).toMatchObject({
      campaignId: C,
      pilot: false,
      pilotName: null,
      deployment: 'dev:quick-fox-123',
      isProd: false,
      scope: { pass: 'archive', states: ['CT', 'MA'], complete: true },
      campaignToo: null,
      marked: null,
      waiting: null,
      clockSkewMs: null,
      capped: false,
    });
    expect(view.stages[3]?.run?.notes).toContain('flown 2018-06-02 to 2025-08-14');
    // By one of its rows, the same build.
    const byRow = must(await as.query(api.machineryAerial.build, { runId: tiles, now: NOW }));
    expect(byRow.stages).toEqual(view.stages);
  });

  test('reads a running stage late, then stalled, by the caller’s clock; a wait holds the stall', async () => {
    const t = harness();
    const { as, id } = await seedUser(t, 'admin');
    await stage(t, 'select', 200);
    const tiles = await stage(t, 'tiles', 190, {
      ...running(0),
      counts: [
        { name: 'workTiles', value: 1764 },
        { name: 'landed', value: 1204 },
        { name: 'machinesUp', value: 23 },
      ],
    });
    const at = async (minutes: number) => {
      // The server clamps a caller's clock to its own: move both.
      vi.setSystemTime(NOW + minutes * MINUTE);
      return must(
        await as.query(api.machineryAerial.build, { campaignId: C, now: NOW + minutes * MINUTE }),
      );
    };
    const onTime = await at(4);
    expect(onTime.phase).toBe('running');
    expect(onTime.current).toBe('tiles');
    expect(onTime.currentRunId).toBe(tiles);
    expect(onTime.liveness.state).toBe('running');
    expect(onTime.stages[1]?.run?.livenessInputs?.self.kind).toBe('aerial_tiles');
    expect((await at(21)).liveness.state).toBe('late');
    expect((await at(21)).stages[1]?.state).toBe('late');
    expect((await at(101)).liveness.state).toBe('stalled');
    // A wait on the stalled row: the build reads waiting, and the view carries who held it.
    const actionId = await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        actorId: id,
        action: 'wait_on_run',
        targetType: 'importRun',
        targetId: tiles,
        reason: 'seeded',
        createdAt: NOW,
      }),
    );
    await t.run((ctx) =>
      ctx.db.patch(tiles, {
        stallWait: { until: NOW + 200 * MINUTE, byUserId: id, at: NOW + 101 * MINUTE, actionId },
      }),
    );
    const held = await at(110);
    expect(held.liveness.state).toBe('waiting');
    expect(held.waiting?.until).toBe(NOW + 200 * MINUTE);
    expect(held.stages[1]?.run?.stallWaitUntil).toBe(NOW + 200 * MINUTE);
  });

  test('reads a mark as failed, and the loader’s own close beside it changes nothing', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await stage(t, 'select', 200);
    const tiles = await stage(t, 'tiles', 190, running(30));
    await as.mutation(api.machineryWrites.markRunFailed, { runId: tiles, reason: 'laptop gone' });
    const marked = must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW }));
    expect(marked.phase).toBe('failed');
    expect(marked.phaseStage).toBe('tiles');
    expect(marked.marked?.reason).toBe('laptop gone');
    expect(marked.marked?.loaderFinish).toBeNull();
    expect(marked.stages[1]?.state).toBe('failed');
    // The laptop's own close lands beside the mark.
    await t.mutation(internal.importRuns.finish, { runId: tiles, status: 'succeeded' });
    const closed = must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW }));
    expect(closed.phase).toBe('failed');
    expect(closed.marked?.loaderFinish?.status).toBe('succeeded');
  });

  test('says refused, checks failed, between stages, and an earlier stage', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const read = async () =>
      must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW }));
    await stage(t, 'select', 600);
    await stage(t, 'tiles', 590);
    expect(await read()).toMatchObject({ phase: 'between', phaseStage: 'tiles', next: 'assemble' });
    const asm = await stage(t, 'assemble', 300, {
      status: 'failed',
      error: 'The assembler refused',
      notes: [AERIAL_REFUSED_NOTE],
    });
    expect(await read()).toMatchObject({
      phase: 'refused',
      phaseStage: 'assemble',
      shownRunId: asm,
    });
    await stage(t, 'assemble', 200);
    // A verify that threw after a check counted problems wrote no report: failed, not a verdict.
    const crashed = await stage(t, 'verify', 110, {
      status: 'failed',
      error: 'fetch failed',
      counts: [{ name: 'countsProblems', value: 2 }],
    });
    expect(await read()).toMatchObject({
      phase: 'failed',
      phaseStage: 'verify',
      shownRunId: crashed,
    });
    // Its checks' verdict closes with the report.
    await stage(t, 'verify', 100, {
      status: 'failed',
      counts: [
        { name: 'archiveProblems', value: 0 },
        { name: 'datesProblems', value: 3 },
      ],
      notes: ['report scripts/aerial/.scratch/naip-20261201/report'],
    });
    expect(await read()).toMatchObject({ phase: 'checksFailed', phaseStage: 'verify' });
    // A select run again after it all: everything after reads earlier, and the build is between.
    await stage(t, 'select', 50);
    const again = await read();
    expect(again).toMatchObject({ phase: 'between', phaseStage: 'select', next: 'tiles' });
    expect(again.stages.map((s) => s.state)).toEqual(['done', 'earlier', 'earlier', 'earlier']);
    expect(again.stages[0]?.attempts).toHaveLength(1);
  });

  test('takes the build’s scope from select, never from assemble’s whole-region one', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const narrow = {
      pass: 'archive' as const,
      states: ['NH' as const, 'VT' as const],
      complete: false,
    };
    await stage(t, 'select', 300, { scope: narrow });
    await stage(t, 'tiles', 290, { scope: narrow });
    await stage(t, 'assemble', 10, {
      status: 'running',
      finishedAt: undefined,
      progressAt: NOW - MINUTE,
      scope: {
        pass: 'archive',
        states: ['NY', 'VT', 'NH', 'ME', 'MA', 'CT', 'RI'],
        complete: true,
      },
    });
    const view = must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW }));
    expect(view.scope).toEqual({ pass: 'archive', states: ['NH', 'VT'], complete: false });
    const list = await as.query(api.machineryAerial.builds, { now: NOW });
    expect(list.builds[0]?.scope).toEqual(view.scope);
  });

  test('names this deployment’s Fly app for the page’s Fly lines, never production’s on a dev past the handover', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await stage(t, 'select', 100);
    const read = async () =>
      must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW })).flyApp;
    try {
      vi.stubEnv('DEPLOYMENT_TIER', 'dev');
      vi.stubEnv('CONVEX_CLOUD_URL', 'https://agile-bee-397.convex.cloud');
      // Dev after the handover: its own app, and none when it names production's or nothing.
      vi.stubEnv('DEV_WRITES_SHARED_DATA', '');
      vi.stubEnv('FLY_APP', 'skating-imagery-dev');
      expect(await read()).toBe('skating-imagery-dev');
      vi.stubEnv('FLY_APP', '');
      expect(await read()).toBeNull();
      vi.stubEnv('FLY_APP', 'skating-imagery');
      expect(await read()).toBeNull();
      vi.stubEnv('FLY_APP', 'Not An App');
      expect(await read()).toBeNull();
      // Dev until the handover still runs on production's app.
      vi.stubEnv('DEV_WRITES_SHARED_DATA', 'until-cutover');
      vi.stubEnv('FLY_APP', '');
      expect(await read()).toBe('skating-imagery');
      // Production, on its own host.
      vi.stubEnv('DEV_WRITES_SHARED_DATA', '');
      vi.stubEnv('DEPLOYMENT_TIER', 'production');
      vi.stubEnv('CONVEX_CLOUD_URL', 'https://diligent-guanaco-965.convex.cloud');
      expect(await read()).toBe('skating-imagery');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test('names the bucket this deployment’s imagery is in for the page’s rclone lines, never production’s on a dev past the handover', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    await stage(t, 'select', 100);
    const read = async () =>
      must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW })).imageryBucket;
    try {
      vi.stubEnv('DEPLOYMENT_TIER', 'dev');
      vi.stubEnv('CONVEX_CLOUD_URL', 'https://agile-bee-397.convex.cloud');
      // Dev after the handover: its own bucket, and none when it names production's or nothing.
      vi.stubEnv('DEV_WRITES_SHARED_DATA', '');
      vi.stubEnv('R2_BUCKET', 'gli-imagery-dev');
      expect(await read()).toBe('gli-imagery-dev');
      vi.stubEnv('R2_BUCKET', '');
      expect(await read()).toBeNull();
      vi.stubEnv('R2_BUCKET', 'skating-imagery');
      expect(await read()).toBeNull();
      vi.stubEnv('R2_BUCKET', 'skating-imagery/dev');
      expect(await read()).toBeNull();
      // Dev until the handover still writes the shared bucket.
      vi.stubEnv('DEV_WRITES_SHARED_DATA', 'until-cutover');
      vi.stubEnv('R2_BUCKET', '');
      expect(await read()).toBe('skating-imagery');
      // Production, on its own host.
      vi.stubEnv('DEV_WRITES_SHARED_DATA', '');
      vi.stubEnv('DEPLOYMENT_TIER', 'production');
      vi.stubEnv('CONVEX_CLOUD_URL', 'https://diligent-guanaco-965.convex.cloud');
      expect(await read()).toBe('skating-imagery');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test('reads a pilot’s name from its labels', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const P = 'naip-pilot-20261127';
    await stage(t, 'select', 100, { campaignId: P });
    await stage(t, 'tiles', 90, { campaignId: P, label: `tiles ${P} (pilot champlain)` });
    const view = must(await as.query(api.machineryAerial.build, { campaignId: P, now: NOW }));
    expect(view).toMatchObject({ pilot: true, pilotName: 'champlain' });
  });

  test('is null for an unknown id, a non-campaign id, a row that isn’t a stage, and no row', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const load = await stage(t, 'tiles', 5, {
      kind: 'lake_depth',
      label: 'lake depth join',
      listedIn: 'enrichment',
    });
    const gone = await stage(t, 'select', 10);
    await t.run((ctx) => ctx.db.delete(gone));
    expect(
      await as.query(api.machineryAerial.build, { campaignId: 'naip-20000101', now: NOW }),
    ).toBeNull();
    expect(
      await as.query(api.machineryAerial.build, { campaignId: 'a07a-20261012', now: NOW }),
    ).toBeNull();
    expect(await as.query(api.machineryAerial.build, { runId: load, now: NOW })).toBeNull();
    expect(await as.query(api.machineryAerial.build, { runId: gone, now: NOW })).toBeNull();
    expect(await as.query(api.machineryAerial.build, { now: NOW })).toBeNull();
    // Only a non-stage row under the id: no build.
    await stage(t, 'assemble', 5, { label: 'something else' });
    expect(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW })).toBeNull();
  });

  test('reads at most 50 rows: the oldest (the 51st) is never read, and it says so', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    // The oldest row is the only select: unread, so no stage counts it.
    await stage(t, 'select', 1000);
    for (let i = 0; i < CAMPAIGN_RUNS_LIMIT; i++) await stage(t, 'tiles', 900 - i);
    const view = must(await as.query(api.machineryAerial.build, { campaignId: C, now: NOW }));
    expect(view.capped).toBe(true);
    expect(view.stages[0]?.runs).toBe(0);
    expect(view.stages[1]?.runs).toBe(CAMPAIGN_RUNS_LIMIT);
  });

  test('is admin’s: a moderator’s read is refused', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'moderator');
    await expect(
      as.query(api.machineryAerial.build, { campaignId: C, now: NOW }),
    ).rejects.toThrow();
    await expect(as.query(api.machineryAerial.builds, { now: NOW })).rejects.toThrow();
  });
});

describe('machineryAerial.builds', () => {
  test('lists each build once, newest first, with its state, reach and heartbeat', async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    const empty = await as.query(api.machineryAerial.builds, { now: NOW });
    expect(empty).toEqual({ builds: [], more: false });

    const OLD = 'naip-20260601';
    await stage(t, 'select', 3000, { campaignId: OLD });
    await stage(t, 'tiles', 2990, { campaignId: OLD });
    await stage(t, 'assemble', 2900, { campaignId: OLD, label: `assemble ${OLD}` });
    await stage(t, 'verify', 2800, { campaignId: OLD, label: `verify ${OLD}` });
    await stage(t, 'select', 200);
    const tiles = await stage(t, 'tiles', 190, running(25));
    // Not a build: a stage row whose id isn't a campaign's.
    await stage(t, 'tiles', 5, { campaignId: 'scratch' });

    const { builds, more } = await as.query(api.machineryAerial.builds, { now: NOW });
    expect(more).toBe(false);
    expect(builds.map((b) => [b.campaignId, b.phase, b.stageReached, b.runs])).toEqual([
      [C, 'running', 'tiles', 2],
      [OLD, 'built', 'verify', 4],
    ]);
    const [live, done] = builds;
    expect(live?.liveness.state).toBe('late');
    expect(live?.current).toMatchObject({ id: tiles, stage: 'tiles' });
    expect(live?.current?.livenessInputs?.self.kind).toBe('aerial_tiles');
    expect(live?.startedAt).toBe(NOW - 200 * MINUTE);
    expect(live?.lastHeartbeatAt).toBe(NOW - 25 * MINUTE);
    expect(done?.current).toBeNull();
    expect(done?.liveness).toEqual({ state: 'finished' });
  });

  test(`lists at most ${BUILDS_LIMIT} builds, and says when there are more`, async () => {
    const t = harness();
    const { as } = await seedUser(t, 'admin');
    for (let i = 0; i < BUILDS_LIMIT + 1; i++) {
      await stage(t, 'select', 1000 - i, {
        campaignId: `naip-202601${String(i + 10).padStart(2, '0')}`,
      });
    }
    const { builds, more } = await as.query(api.machineryAerial.builds, { now: NOW });
    expect(builds).toHaveLength(BUILDS_LIMIT);
    expect(builds[0]?.campaignId).toBe(`naip-202601${BUILDS_LIMIT + 10}`);
    expect(more).toBe(true);
    expect(BUILDS_SCAN_LIMIT).toBe(100);
  });
});
