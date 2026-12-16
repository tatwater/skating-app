// @vitest-environment node
/**
 * **A summer aerial build, read back** (B05-3's integration, the second of three hops): the calls
 * the real stages made through the real run logger (`@skating/aerial`'s
 * `test/aerialBuildE2E/calls.json`, recorded by `scripts/aerial/src/aerialBuildE2E.test.ts`) are
 * replayed here, in order and each at its own instant, into the real `importRuns` and `runEvents`
 * mutations; the build is then read back through `machineryAerial.build` and `builds`,
 * `machineryRuns.lanes` and `machineryHealth.summary` at chosen instants, and written through the real
 * `machineryWrites` (*Wait*, *Mark failed*) and `undo.run`. The run logger's caller is synchronous
 * and convex-test's isn't, which is why the calls are recorded first and replayed here.
 *
 * Every read is kept in a file snapshot this package owns (`test/aerialBuildE2E/`, exported as
 * `@skating/convex/test/aerialBuildE2E/*`), which the web's test (`apps/web/.../aerial/
 * aerialBuildE2E.test.ts`, the third hop) feeds to the page's model.
 *
 * What it proves here: every count and note name the stages write is one core's readers find (no
 * silent *not reported yet* from a spelling); each phase reads as the page's states say; the stall
 * rule at exactly 2× and 10× the gap answers the same through the build, the lane and Health.
 */

import calls from '@skating/aerial/test/aerialBuildE2E/calls.json';
import {
  AERIAL_COUNTS,
  AERIAL_TILES_BEAT_MS,
  aerialArchiveOf,
  aerialFlownOf,
  aerialHeadline,
  aerialOffSeasonOf,
  aerialReportOf,
  RUN_LATE_FACTOR,
  RUN_STALLED_FACTOR,
} from '@skating/core';
import type { FunctionReference } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 12, 12, 0);

/** One call that reached Convex, on the recording's clock. */
type Reach = { fn: string; at: number; args: Record<string, unknown> };
/** One stage run's recorded calls, and when it began and ended. */
type Recorded = { name: string; reaches: Reach[]; from: number; to: number };
const RECORD = calls as unknown as {
  campaign: string;
  pilotCampaign: string;
  workTiles: number;
  build: Recorded[];
  pilot: Recorded[];
};
const CAMPAIGN = RECORD.campaign;
const PILOT_CAMPAIGN = RECORD.pilotCampaign;
const ARCHIVE_KEY = `dev/naip/naip-summer-${CAMPAIGN.slice('naip-'.length)}.pmtiles`;

afterEach(() => {
  vi.useRealTimers();
});

function must<V>(value: V | undefined | null, what = 'a value'): V {
  if (value === undefined || value === null) throw new Error(`expected ${what}`);
  return value;
}

// ── 2. The replay ────────────────────────────────────────────────────────────────────────────────

/** A recorded call's function: each takes its recorded arguments (the run's id put back). */
type Replayed = FunctionReference<'mutation', 'internal', Record<string, unknown>, unknown>;
const MUTATION: Readonly<Record<string, Replayed>> = {
  'importRuns:start': internal.importRuns.start as unknown as Replayed,
  'importRuns:progress': internal.importRuns.progress as unknown as Replayed,
  'importRuns:finish': internal.importRuns.finish as unknown as Replayed,
  'runEvents:append': internal.runEvents.append as unknown as Replayed,
};

/** Replays recorded calls into `t` up to (and including) `until`, each at its own instant. */
class Replay {
  private readonly ids = new Map<string, Id<'importRuns'>>();
  private next = 0;
  private readonly calls: { reach: Reach; run: string }[];
  constructor(
    private readonly t: T,
    runs: readonly Recorded[],
  ) {
    // Each run's fake ids are its own (`run-<n>`): keyed by run, then merged by time.
    this.calls = runs
      .flatMap((r, i) => r.reaches.map((reach) => ({ reach, run: `${i}` })))
      .sort((a, b) => a.reach.at - b.reach.at);
  }

  async until(instant: number): Promise<void> {
    while (this.next < this.calls.length) {
      const { reach, run } = this.calls[this.next] as { reach: Reach; run: string };
      if (reach.at > instant) break;
      this.next++;
      vi.setSystemTime(reach.at);
      const fn = MUTATION[reach.fn];
      if (fn === undefined) throw new Error(`an unknown call: ${reach.fn}`);
      const args = { ...reach.args } as Record<string, unknown>;
      if (reach.fn === 'importRuns:start') {
        const id = (await this.t.mutation(fn, args)) as Id<'importRuns'>;
        this.ids.set(`${run}:start@${this.next}`, id);
        this.ids.set(`${run}:current`, id);
        continue;
      }
      args.runId = must(this.ids.get(`${run}:current`), `the row ${reach.fn} writes`);
      await this.t.mutation(fn, args);
    }
    vi.setSystemTime(instant);
  }
}

// ── The reads, kept for the web's test ───────────────────────────────────────────────────────────

type Reads = {
  name: string;
  now: number;
  build: unknown;
  builds: unknown;
  lane: unknown;
  health: unknown;
};

async function seedAdmin(t: T) {
  const subject = 'aerial-e2e-admin';
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: 'teagan',
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: {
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
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'admin',
      status: 'active' as const,
      createdAt: T0 - 400 * 24 * 60 * MIN,
    }),
  );
  return t.withIdentity({ subject });
}

type As = Awaited<ReturnType<typeof seedAdmin>>;

async function read(as: As, name: string, now: number, campaignId = CAMPAIGN): Promise<Reads> {
  vi.setSystemTime(now);
  const build = await as.query(api.machineryAerial.build, { campaignId, now });
  const builds = await as.query(api.machineryAerial.builds, { now });
  const lanes = await as.query(api.machineryRuns.lanes, { now });
  const summary = await as.query(api.machineryHealth.summary, { now, corpus: true });
  return { name, now, build, builds, lane: lanes.aerial, health: summary.aerial ?? null };
}

const buildOf = (r: Reads) =>
  must(
    r.build as {
      phase: string;
      phaseStage: string | null;
      current: string | null;
      currentRunId: string | null;
      pilotName: string | null;
      liveness: { state: string };
      stages: {
        stage: 'select' | 'tiles' | 'assemble' | 'verify';
        runs: number;
        state: string;
        run: {
          id: string;
          label: string;
          status: string;
          progressAt: number | null;
          counts: { name: string; value: number }[];
          notes: string[];
          refused: boolean;
        } | null;
      }[];
    },
    `the build at ${r.name}`,
  );

const stageOf = (r: Reads, stage: 'select' | 'tiles' | 'assemble' | 'verify') =>
  must(buildOf(r).stages.find((s) => s.stage === stage));
const countsOf = (r: Reads, stage: 'select' | 'tiles' | 'assemble' | 'verify') =>
  new Map((stageOf(r, stage).run?.counts ?? []).map((c) => [c.name, c.value]));

/** One read a line: a change to what the page is handed reads as the reads it changes. */
const oneALine = (reads: readonly Reads[]) =>
  `[\n${reads.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`;

// ── The test ─────────────────────────────────────────────────────────────────────────────────────

describe('a summer aerial build, written by the stages and read by Machinery', () => {
  test('every phase, every name the page reads, and the stall rule at its boundaries', async () => {
    const build = { runs: RECORD.build };
    const [select, tiles, refused, assemble, verifyFailed, verify] = build.runs as [
      Recorded,
      Recorded,
      Recorded,
      Recorded,
      Recorded,
      Recorded,
    ];
    vi.useFakeTimers({ now: T0 });
    const t = harness();
    const as = await seedAdmin(t);
    const replay = new Replay(t, build.runs);
    const all: Reads[] = [];
    const keep = async (name: string, now: number, campaignId = CAMPAIGN) => {
      await replay.until(now);
      const r = await read(as, name, now, campaignId);
      all.push(r);
      return r;
    };

    // Nothing yet.
    const nothing = await keep('nothing reported', T0 - MIN);
    expect(nothing.build).toBeNull();

    // Select, scoring.
    const scoring = await keep('select running', select.to - 2 * MIN);
    expect(buildOf(scoring)).toMatchObject({ phase: 'running', current: 'select' });
    const sel = countsOf(scoring, 'select');
    expect(sel.get(AERIAL_COUNTS.thumbnailsScored)).toBeGreaterThan(0);
    expect(sel.get(AERIAL_COUNTS.thumbnailsToScore)).toBeGreaterThan(0);

    // Tiles, round 1, Machines up and counted.
    const round1 = await keep('tiles running', tiles.from + 45 * MIN);
    expect(buildOf(round1)).toMatchObject({ phase: 'running', current: 'tiles' });
    const tc = countsOf(round1, 'tiles');
    const h = aerialHeadline('tiles', stageOf(round1, 'tiles').run?.counts ?? []);
    expect(h).toMatchObject({ round: 1 });
    if (h.stage !== 'tiles') throw new Error('tiles');
    expect(h.landed).not.toBeNull();
    expect(h.workTiles).toBe(RECORD.workTiles);
    expect(h.machinesUp).not.toBeNull();
    // The count's own time: Fly's listing answered at or before the heartbeat, never after.
    expect(tc.get(AERIAL_COUNTS.machinesUpAt)).toBeLessThanOrEqual(
      must(stageOf(round1, 'tiles').run?.progressAt),
    );

    // The refused assemble, then its re-run (two runs on the stage).
    const refusedAt = await keep('assemble refused', refused.to + 5 * MIN);
    expect(buildOf(refusedAt)).toMatchObject({ phase: 'refused', phaseStage: 'assemble' });
    expect(stageOf(refusedAt, 'assemble').run?.refused).toBe(true);

    const starting = await keep('assemble starting', assemble.from + 3 * MIN);
    expect(buildOf(starting)).toMatchObject({ phase: 'running', current: 'assemble' });
    expect(stageOf(starting, 'assemble').runs).toBe(2);
    const writing = await keep('assemble writing', assemble.from + 60 * MIN);
    const ah = aerialHeadline('assemble', stageOf(writing, 'assemble').run?.counts ?? []);
    if (ah.stage !== 'assemble') throw new Error('assemble');
    expect(ah.writeMBps).toBeCloseTo(46, 0);
    expect(ah.archiveBytes).toBe(262e9);
    expect(ah.bytesWritten).toBeGreaterThan(0);
    expect(ah.zoom).toBe(17);
    expect(ah.secondsLeft).toBeGreaterThan(0);

    // Verify, part way through the counts check, then its checks failing.
    const counting = await keep('verify running', verifyFailed.from + 8 * MIN);
    const vh = aerialHeadline('verify', stageOf(counting, 'verify').run?.counts ?? []);
    if (vh.stage !== 'verify') throw new Error('verify');
    expect(vh.countsWorkTiles).toBe(1764);
    expect(vh.countsWorkTilesRead).toBeGreaterThan(0);
    expect(vh.checksRun).toBe(1);
    const checksFailed = await keep('checks failed', verifyFailed.to + 5 * MIN);
    expect(buildOf(checksFailed)).toMatchObject({ phase: 'checksFailed', phaseStage: 'verify' });
    // One word for it everywhere (D370): the stage's row, the lane's tail and Health's verdict.
    expect(stageOf(checksFailed, 'verify').state).toBe('checksFailed');
    expect(checksFailed.lane).toMatchObject({ state: 'checksFailed' });
    expect(checksFailed.health).toMatchObject({ verdict: { word: 'checksFailed', tone: 'red' } });

    // Built and checked: every fact the page's Afterwards draws is a real value.
    const built = await keep('built', verify.to + 10 * MIN);
    expect(buildOf(built)).toMatchObject({ phase: 'built' });
    expect(stageOf(built, 'verify').runs).toBe(2);
    expect(stageOf(built, 'assemble').runs).toBe(2);
    const asm = countsOf(built, 'assemble');
    for (const name of [
      AERIAL_COUNTS.archiveBytes,
      AERIAL_COUNTS.tilesAddressed,
      AERIAL_COUNTS.cellsDated,
      AERIAL_COUNTS.flights,
      AERIAL_COUNTS.peakRssMb,
    ]) {
      expect(asm.get(name), name).toBeGreaterThan(0);
    }
    const sc = countsOf(built, 'select');
    expect(sc.get(AERIAL_COUNTS.cells), 'cells').toBeGreaterThan(0);
    expect(sc.get(AERIAL_COUNTS.workTiles), 'workTiles').toBeGreaterThan(0);
    expect(
      sc.has(AERIAL_COUNTS.offSeasonNoLeafOn) || sc.has(AERIAL_COUNTS.offSeasonAllTurned),
    ).toBe(true);
    expect(aerialOffSeasonOf(stageOf(built, 'select').run?.notes).length).toBeGreaterThan(0);
    expect(aerialArchiveOf(stageOf(built, 'assemble').run?.notes)).toBe(ARCHIVE_KEY);
    expect(aerialFlownOf(stageOf(built, 'verify').run?.notes)).toEqual({
      first: '2018-06-02',
      last: '2025-08-14',
    });
    expect(aerialReportOf(stageOf(built, 'verify').run?.notes)).toBe(
      `scripts/aerial/.scratch/${CAMPAIGN}/report`,
    );
    const vc = countsOf(built, 'verify');
    for (const name of [
      'archiveProblems',
      'countsProblems',
      'copiesProblems',
      'spotreadsProblems',
      'datesProblems',
    ]) {
      expect(vc.get(name), name).toBe(0);
    }

    await expect(oneALine(all)).toMatchFileSnapshot('../test/aerialBuildE2E/reads.json');
  }, 120_000);

  test('a stage going quiet: late past 2×, stalled past 10×, Wait, Mark failed and its Undo — one answer from the build, the lane and Health', async () => {
    const build = { runs: RECORD.build };
    const tiles = build.runs[1] as Recorded;
    vi.useFakeTimers({ now: T0 });
    const t = harness();
    const as = await seedAdmin(t);
    const replay = new Replay(t, build.runs.slice(0, 2));
    // The laptop goes to sleep 40 minutes into tiles: nothing after that instant reaches Convex.
    const sleepsAt = tiles.from + 40 * MIN;
    await replay.until(sleepsAt);
    vi.setSystemTime(sleepsAt);
    const last = must(
      [...tiles.reaches].reverse().find((r) => r.at <= sleepsAt && r.fn !== 'runEvents:append'),
    ).at;
    const late = RUN_LATE_FACTOR * AERIAL_TILES_BEAT_MS;
    const stalled = RUN_STALLED_FACTOR * AERIAL_TILES_BEAT_MS;
    const all: Reads[] = [];
    const keep = async (name: string, now: number) => {
      const r = await read(as, name, now);
      all.push(r);
      return r;
    };
    const verdicts = (r: Reads) => ({
      build: buildOf(r).liveness.state,
      lane: (r.lane as { state: string }).state,
      health: (r.health as { verdict: { state: string } } | null)?.verdict.state ?? null,
    });
    // At exactly 2× the gap: still on time, everywhere; a millisecond on, late everywhere.
    const atLate = await keep('quiet exactly 2x', last + late);
    expect(verdicts(atLate)).toMatchObject({ build: 'running', lane: 'running' });
    const pastLate = await keep('quiet past 2x', last + late + 1);
    expect(verdicts(pastLate)).toMatchObject({ build: 'late', lane: 'late' });
    const atStalled = await keep('quiet exactly 10x', last + stalled);
    expect(verdicts(atStalled)).toMatchObject({ build: 'late', lane: 'late' });
    const pastStalled = await keep('quiet past 10x', last + stalled + 1);
    expect(verdicts(pastStalled)).toMatchObject({ build: 'stalled', lane: 'stalled' });

    // Wait 30 minutes, at the stall.
    const runId = must(buildOf(pastStalled).currentRunId) as Id<'importRuns'>;
    const waitAt = last + stalled + MIN;
    vi.setSystemTime(waitAt);
    await as.mutation(api.machineryWrites.waitOnRun, { runId, now: waitAt });
    const waiting = await keep('waiting', waitAt + MIN);
    expect(verdicts(waiting)).toMatchObject({ build: 'waiting', lane: 'waiting' });

    // Mark failed: the audit row; the build reads failed.
    const markAt = waitAt + 2 * MIN;
    vi.setSystemTime(markAt);
    const { actionId } = await as.mutation(api.machineryWrites.markRunFailed, {
      runId,
      reason: 'The laptop slept',
    });
    const marked = await keep('marked failed', markAt + MIN);
    expect(buildOf(marked)).toMatchObject({ phase: 'failed', phaseStage: 'tiles' });
    const audit = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) => q.eq('targetType', 'importRun').eq('targetId', runId))
        .collect(),
    );
    expect(audit.map((r) => r.action)).toEqual(['wait_on_run', 'mark_run_failed']);

    // Undo: the row reopens, and reads stalled again by the clock (the wait still holds).
    vi.setSystemTime(markAt + 2 * MIN);
    await as.mutation(api.undo.run, { actionId });
    const undone = await keep('mark undone', markAt + 3 * MIN);
    expect(buildOf(undone).phase).toBe('running');
    const after = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) => q.eq('targetType', 'importRun').eq('targetId', runId))
        .collect(),
    );
    expect(after.at(-1)).toMatchObject({ action: 'reopen_run', undoesActionId: actionId });

    await expect(oneALine(all)).toMatchFileSnapshot('../test/aerialBuildE2E/quiet.json');
  }, 120_000);

  test('an attempt left open: last night’s build, built and checked though a Ctrl-C left select open; and two processes at once, never let go', async () => {
    // 2026-11-30, every row exactly as it was written: the first launch stopped a second into select
    // (a killed process writes nothing more, so its row is inserted as it was left), the re-run built
    // and verified the whole archive. D370: the open select, last heard before the re-run started,
    // is abandoned once that re-run succeeded.
    const NIGHT = 'naip-20261130';
    const at = (h: number, m: number, s: number, ms = 0) => Date.UTC(2026, 10, 30, h, m, s, ms);
    const SELECT_LABEL = 'Summer aerial: the frame rule over the NAIP catalog';
    const rows = (killedHeardAt: number) =>
      [
        ['aerial_select', SELECT_LABEL, at(5, 41, 41), null, killedHeardAt],
        ['aerial_select', SELECT_LABEL, at(5, 41, 56, 800), at(5, 41, 59, 900), null],
        ['aerial_tiles', `tiles ${NIGHT}`, at(5, 42, 11, 500), at(11, 9, 43, 900), null],
        ['aerial_assemble', `assemble ${NIGHT}`, at(11, 10, 16, 700), at(12, 47, 5, 600), null],
        ['aerial_assemble', `verify ${NIGHT}`, at(12, 47, 8), at(13, 6, 12, 400), null],
      ] as const;
    /** The rows as the server holds them at `now`: a stage not yet started is absent, one under way open. */
    async function seed(t: T, now: number, killedHeardAt: number) {
      for (const [kind, label, from, to, heard] of rows(killedHeardAt)) {
        if (from > now) continue;
        const closed = to !== null && to <= now;
        await t.run((ctx) =>
          ctx.db.insert('importRuns', {
            kind,
            label,
            campaignId: NIGHT,
            deployment: 'dev:quick-fox-123',
            isProd: false,
            status: closed ? 'succeeded' : 'running',
            startedAt: from,
            progressAt: closed ? to : (heard ?? Math.min(now, to ?? now)),
            ...(closed && { finishedAt: to }),
            counts: [],
            stages: [],
            failures: [],
            failuresTotal: 0,
            listedIn: 'aerial',
          }),
        );
      }
    }
    const all: Reads[] = [];
    const keep = async (name: string, now: number, killedHeardAt: number) => {
      vi.useFakeTimers({ now });
      const t = harness();
      const as = await seedAdmin(t);
      await seed(t, now, killedHeardAt);
      const r = await read(as, name, now, NIGHT);
      all.push(r);
      return r;
    };
    const lane = (r: Reads) => (r.lane as { state: string }).state;
    const health = (r: Reads) => (r.health as { verdict: { word: string } } | null)?.verdict.word;

    // The night as it went: the killed select (last heard 05:41:41) never holds the build.
    const killedAt = at(5, 41, 41);
    const tiles = await keep('abandoned: tiles at work', at(6, 42, 0), killedAt);
    expect(buildOf(tiles)).toMatchObject({ phase: 'running', current: 'tiles' });
    expect(buildOf(tiles).liveness.state).toBe('running');
    expect([lane(tiles), health(tiles)]).toEqual(['running', 'running']);
    for (const [name, now] of [
      ['abandoned: built', at(13, 7, 0)],
      ['abandoned: built, a month on', at(13, 7, 0) + 30 * 24 * 60 * MIN],
    ] as const) {
      const r = await keep(name, now, killedAt);
      expect(buildOf(r).phase).toBe('built');
      expect(stageOf(r, 'select').runs).toBe(2);
      expect([lane(r), health(r)]).toEqual(['ok', 'ok']);
    }

    // Two processes at once: the old select beat at 05:42:30, after the re-run started. It holds,
    // late and then stalled by select's own gap, though everything after it succeeded.
    const twoLive = at(5, 42, 30);
    const late = await keep('two at once: late', twoLive + 11 * MIN, twoLive);
    expect(buildOf(late).liveness.state).toBe('late');
    expect([lane(late), health(late)]).toEqual(['late', 'late']);
    const stalled = await keep('two at once: stalled after the build', at(13, 7, 0), twoLive);
    expect(buildOf(stalled)).toMatchObject({ phase: 'running', current: 'select' });
    expect(buildOf(stalled).liveness.state).toBe('stalled');
    expect([lane(stalled), health(stalled)]).toEqual(['stalled', 'stalled']);

    await expect(oneALine(all)).toMatchFileSnapshot('../test/aerialBuildE2E/abandoned.json');
  }, 120_000);

  test('a pilot build: its name rides select’s label, so its page can print its commands', async () => {
    const select = must(RECORD.pilot[0], 'the pilot select');
    vi.useFakeTimers({ now: T0 });
    const t = harness();
    const as = await seedAdmin(t);
    const replay = new Replay(t, [select]);
    await replay.until(select.to + MIN);
    const r = await read(as, 'pilot', select.to + MIN, PILOT_CAMPAIGN);
    expect(buildOf(r)).toMatchObject({ phase: 'between', pilotName: 'north' });
    await expect(oneALine([r])).toMatchFileSnapshot('../test/aerialBuildE2E/pilot.json');
  }, 60_000);
});
