/**
 * Machinery › Health's reads and its one write (B01-8e-1, D356–D358): the gates; `summary` over every
 * cron by core's one state rule (its work under the cron that owns it, capped; a last run only where
 * it moves the rule; the weather chains' open runs; the running list) within the harness's limits;
 * `week` from the rollup and today's runs; `meters` (ORS and Fly); *Run now* for the six, with every
 * refusal.
 */

import { corpusPassesOwed, ISOCHRONES } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { CRON_JOBS, HEALTH_RUNNABLE, type HealthRunnableJob } from './cronJobs';
import { ORS_PROVIDER, recordApiCall } from './lib/apiMeter';
import { CLERK_UNFINISHED_KEY, HEALTH_WORK_OF, RETRIED_BY_ITS_WALK } from './lib/cronJobState';
import { FAILING_JOBS, type FailingJob } from './lib/enums';
import {
  HEALTH_RUN_PARKED,
  HEALTH_WORK_CAP,
  NOTHING_PARKED,
  owedViewOf,
  RAN_RECENTLY,
  RUN_NOW_BUSY,
  RUN_NOW_DUE_SOON,
  RUN_NOW_PENDING,
  RUN_NOW_PENDING_MS,
} from './machineryHealth';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 86_400_000;
/** Tuesday 1 December 2026, 13:00 UTC: far from every fixed time. */
const T0 = Date.UTC(2026, 11, 1, 13, 0);
const TODAY = Math.floor(T0 / DAY) * DAY;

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

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function seedPerson(t: T, subject: string, role: 'member' | 'moderator' | 'admin') {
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
      createdAt: Date.now(),
    }),
  );
  return Object.assign(t.withIdentity({ subject }), { id });
}

async function seedFailure(t: T, job: FailingJob, key: string, parked: boolean) {
  await t.run((ctx) =>
    ctx.db.insert('jobFailures', {
      job,
      key,
      attempts: parked ? 3 : 1,
      errorClass: 'Error',
      firstFailedAt: T0 - HOUR,
      lastFailedAt: T0 - HOUR,
      ...(parked ? { parkedAt: T0 - HOUR } : {}),
    }),
  );
}

async function seedHeartbeat(
  t: T,
  job: string,
  fields: Partial<{
    lastTickAt: number;
    lastOutcome: 'ok' | 'worked' | 'failed' | 'killed';
    lastOkAt: number;
    lastFailedAt: number;
    failStreak: number;
    runningSince: number;
    lastRunId: Id<'cronRuns'>;
  }>,
) {
  await t.run((ctx) => ctx.db.insert('cronHeartbeats', { job, ...fields }));
}

type Summary = { crons: { job: string }[] };
const cronOf = <S extends Summary>(summary: S, job: string) => {
  const found = summary.crons.find((c) => c.job === job);
  if (found === undefined) throw new Error(`no cron ${job}`);
  return found as S['crons'][number];
};

// ── The gates ─────────────────────────────────────────────────────────────────────────────────

describe('Health’s gates', () => {
  test('the reads are admin-only (machinery.read)', async () => {
    const t = harness();
    const mod = await seedPerson(t, 'mod', 'moderator');
    await expect(mod.query(api.machineryHealth.summary, {})).rejects.toThrow('Requires admin role');
    await expect(mod.query(api.machineryHealth.week, { day: TODAY })).rejects.toThrow(
      'Requires admin role',
    );
    await expect(mod.query(api.machineryHealth.meters, { day: TODAY })).rejects.toThrow(
      'Requires admin role',
    );
    await expect(t.query(api.machineryHealth.summary, {})).rejects.toThrow('Not authenticated');
  });

  test('Run now is admin-only (machinery.crons) and takes only the six', async () => {
    const t = harness();
    const mod = await seedPerson(t, 'mod', 'moderator');
    const admin = await seedPerson(t, 'admin', 'admin');
    await expect(
      mod.mutation(api.machineryHealth.runNow, { job: 'retry parked recurring work' }),
    ).rejects.toThrow('Requires admin role');
    for (const job of [
      'prune cron records',
      'refresh hazard weather',
      'reconcile clerk ban locks',
    ]) {
      await expect(
        admin.mutation(api.machineryHealth.runNow, { job: job as HealthRunnableJob }),
      ).rejects.toThrow();
    }
    expect(HEALTH_RUNNABLE).toHaveLength(6);
    expect(await t.run((ctx) => ctx.db.query('moderationActions').collect())).toEqual([]);
  });
});

// ── summary ───────────────────────────────────────────────────────────────────────────────────

describe('summary', () => {
  test('every cron once, in the registry’s order, with its family and title; nothing recorded yet', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const s = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(s.answeredAt).toBe(T0);
    expect(s.crons.map((c) => c.job)).toEqual(CRON_JOBS.map((e) => e.name));
    expect(s.crons).toHaveLength(59);
    for (const c of s.crons) {
      expect(c.title.length).toBeGreaterThan(0);
      expect(c.verdict).toEqual({ word: 'notRecorded', tone: 'quiet' });
      expect(c.lastRun).toBeNull();
    }
    expect(s.counts).toEqual({ needsHand: 0, retrying: 0 });
    expect(s.running).toEqual([]);
  });

  test('a cron never ticked reads late only past its first due time since recording began (Ma157)', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const sweep = 'sweep water-body coverage';
    // Stamped by the records' daily tick after the deploy; its first due time is Sat 5 Dec 05:00.
    const watchedSince = Date.UTC(2026, 10, 30, 10, 50);
    await t.run((ctx) => ctx.db.insert('cronHeartbeats', { job: sweep, watchedSince }));
    const due = Date.UTC(2026, 11, 5, 5, 0);
    vi.setSystemTime(due + 60 * 60_000);
    const before = await admin.query(api.machineryHealth.summary, { now: due + 60 * 60_000 });
    expect(cronOf(before, sweep).verdict).toEqual({ word: 'notRecorded', tone: 'quiet' });
    expect(before.counts).toEqual({ needsHand: 0, retrying: 0 });
    vi.setSystemTime(due + 61 * 60_000);
    const after = await admin.query(api.machineryHealth.summary, { now: due + 61 * 60_000 });
    expect(cronOf(after, sweep).verdict).toEqual({ word: 'late', tone: 'amber' });
    expect(after.counts).toEqual({ needsHand: 0, retrying: 1 });
  });

  test('a streak of three is red, one is amber; the callouts count the tones', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedHeartbeat(t, 'expire bounties', {
      lastTickAt: T0 - MINUTE,
      lastOutcome: 'failed',
      lastFailedAt: T0 - MINUTE,
      failStreak: 3,
    });
    await seedHeartbeat(t, 'expire access alerts', {
      lastTickAt: T0 - MINUTE,
      lastOutcome: 'failed',
      lastFailedAt: T0 - MINUTE,
      failStreak: 1,
    });
    // A row from before the widen: its last failure reads a streak of one.
    await seedHeartbeat(t, 'prune oauth states', {
      lastTickAt: T0 - MINUTE,
      lastOutcome: 'failed',
      lastFailedAt: T0 - MINUTE,
    });
    const s = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(cronOf(s, 'expire bounties').verdict).toEqual({ word: 'failed', tone: 'red' });
    expect(cronOf(s, 'expire access alerts').verdict).toEqual({ word: 'retrying', tone: 'amber' });
    expect(cronOf(s, 'prune oauth states').facts.failStreak).toBe(1);
    expect(s.counts).toEqual({ needsHand: 1, retrying: 2 });
  });

  test('work counts under the cron that owns it, capped at twenty; photo rotation under the photo sweep', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    for (let i = 0; i < HEALTH_WORK_CAP + 3; i++) {
      await seedFailure(t, 'notifications', `n${i}`, true);
    }
    await seedFailure(t, 'photoRotation', 'p1', true);
    await seedFailure(t, 'hazardWeather', 'h1', false);
    await seedFailure(t, 'inboxBackfill', 'i1', true);
    await seedFailure(t, 'inboxRepair', 'i2', false);
    const s = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(cronOf(s, 'flush notification queue')).toMatchObject({
      facts: { parked: HEALTH_WORK_CAP, failing: 0 },
      capped: true,
    });
    expect(cronOf(s, 'sweep photo files').facts.parked).toBe(1);
    expect(cronOf(s, 'refresh hazard weather').facts).toMatchObject({ failing: 1, parked: 0 });
    // Two failing jobs, one cron: added.
    expect(cronOf(s, 'repair inbox items drift').facts).toMatchObject({ parked: 1, failing: 1 });
    expect(cronOf(s, 'retry parked notifications').facts.parked).toBe(0);
  });

  test('a repaired Clerk lock is done work: only an unfinished reconcile run counts, and it reads retrying', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedHeartbeat(t, 'reconcile clerk ban locks', {
      lastTickAt: T0 - HOUR,
      lastOutcome: 'worked',
      lastOkAt: T0 - HOUR,
    });
    // A clean run that repaired three locks: kept a week for the record, never failing work.
    for (const key of ['1.0', '1.1', '1.2']) await seedFailure(t, 'clerkMirror', key, false);
    const clean = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(cronOf(clean, 'reconcile clerk ban locks')).toMatchObject({
      facts: { failing: 0, parked: 0 },
      capped: false,
      verdict: { word: 'ok', tone: 'ok' },
    });
    // A run that couldn't finish is the one row of unfinished work.
    await seedFailure(t, 'clerkMirror', CLERK_UNFINISHED_KEY, false);
    const unfinished = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(cronOf(unfinished, 'reconcile clerk ban locks')).toMatchObject({
      facts: { failing: 1, parked: 0 },
      verdict: { word: 'retrying', tone: 'amber' },
    });
  });

  test('the Inbox drift repair’s parked rows are still retrying (its own walk retries them), never parked', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedHeartbeat(t, 'repair inbox items drift', {
      lastTickAt: T0 - MINUTE,
      lastOutcome: 'worked',
      lastOkAt: T0 - MINUTE,
    });
    await seedFailure(t, 'inboxRepair', 'a', true);
    await seedFailure(t, 'inboxRepair', 'b', false);
    const s = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(cronOf(s, 'repair inbox items drift')).toMatchObject({
      facts: { failing: 2, parked: 0 },
      verdict: { word: 'retrying', tone: 'amber' },
    });
    expect(RETRIED_BY_ITS_WALK).toEqual(new Set(['inboxRepair', 'photoPurge', 'orphanPhotos']));
    // Capped as any count is, parked and failing together.
    for (let i = 0; i < HEALTH_WORK_CAP; i++) await seedFailure(t, 'inboxRepair', `p${i}`, true);
    const capped = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(cronOf(capped, 'repair inbox items drift')).toMatchObject({
      facts: { failing: HEALTH_WORK_CAP, parked: 0 },
      capped: true,
    });
  });

  test('the erasure’s and the library’s parked work, from their own small reads', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await t.run(async (ctx) => {
      await ctx.db.insert('photoSettlementQueue', {
        uploaderId: admin.id,
        queuedAt: T0,
        phase: 'take',
        parkedAt: T0,
      });
      await ctx.db.insert('photoSettlementQueue', {
        uploaderId: admin.id,
        queuedAt: T0,
        phase: 'take',
      });
      await ctx.db.insert('contentFlags', {
        flaggerId: admin.id,
        targetType: 'report',
        targetId: 'x',
        reason: 'spam',
        status: 'open',
        createdAt: T0,
        eraseParkedAt: T0,
      });
    });
    const s = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(cronOf(s, 'settle photos erasure let go of').facts.parked).toBe(1);
    expect(cronOf(s, 'erase withdrawn content').facts.parked).toBe(1);
    expect(cronOf(s, 'drain the bodies library queue').facts.parked).toBe(0);
  });

  test('a last run unless the last tick failed: a refused one reads retried', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const job = 'refresh nws alerts';
    const run = await t.run((ctx) =>
      ctx.db.insert('cronRuns', {
        job,
        startedAt: T0 - MINUTE,
        finishedAt: T0 - MINUTE,
        outcome: 'refused',
        trigger: 'cron',
        keepUntil: T0 + DAY,
      }),
    );
    await seedHeartbeat(t, job, {
      lastTickAt: T0 - MINUTE,
      lastOutcome: 'worked',
      lastOkAt: T0 - MINUTE,
      lastRunId: run,
      failStreak: 0,
    });
    // A failure's run is never read: the streak says it.
    const bad = await t.run((ctx) =>
      ctx.db.insert('cronRuns', {
        job: 'expire bounties',
        startedAt: T0 - MINUTE,
        finishedAt: T0 - MINUTE,
        outcome: 'failed',
        trigger: 'cron',
        keepUntil: T0 + DAY,
      }),
    );
    await seedHeartbeat(t, 'expire bounties', {
      lastTickAt: T0 - MINUTE,
      lastOutcome: 'failed',
      lastRunId: bad,
      failStreak: 1,
    });
    const s = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(cronOf(s, job)).toMatchObject({
      lastRun: { startedAt: T0 - MINUTE, outcome: 'refused' },
      verdict: { word: 'retried', tone: 'amber' },
    });
    expect(cronOf(s, 'expire bounties').lastRun).toBeNull();
  });

  test('the last run as the cron cards read it, past the quiet ticks after it', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const runOf = (job: string, outcome: Doc<'cronRuns'>['outcome'], startedAt: number) =>
      t.run((ctx) =>
        ctx.db.insert('cronRuns', {
          job,
          startedAt,
          finishedAt: startedAt,
          outcome,
          trigger: 'cron',
          keepUntil: T0 + DAY,
        }),
      );
    // A refused pump run, then the quiet ticks of its backoff: still retried, as the card reads it.
    const refused = await runOf('pump live satellite imagery', 'refused', T0 - 20 * MINUTE);
    await seedHeartbeat(t, 'pump live satellite imagery', {
      lastTickAt: T0 - MINUTE,
      lastOutcome: 'ok',
      lastRunId: refused,
      failStreak: 0,
    });
    // Three failures in a row, the last a kill the next tick's begin recorded: cut off, as the card.
    const killed = await runOf('poll for new satellite imagery', 'killed', T0 - HOUR);
    await seedHeartbeat(t, 'poll for new satellite imagery', {
      lastTickAt: T0 - HOUR,
      lastOutcome: 'killed',
      lastFailedAt: T0 - HOUR,
      lastRunId: killed,
      failStreak: 3,
    });
    // A chained append whose head worked and whose chain closed failed: retrying, never ok.
    const chain = await runOf('append daily weather archive', 'failed', T0 - 2 * HOUR);
    await seedHeartbeat(t, 'append daily weather archive', {
      lastTickAt: T0 - 2 * HOUR,
      lastOutcome: 'worked',
      lastOkAt: T0 - 2 * HOUR,
      lastRunId: chain,
      failStreak: 0,
    });
    const s = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(cronOf(s, 'pump live satellite imagery').verdict.word).toBe('retried');
    expect(cronOf(s, 'poll for new satellite imagery').verdict.word).toBe('cutOff');
    expect(cronOf(s, 'append daily weather archive').verdict).toEqual({
      word: 'retrying',
      tone: 'amber',
    });
  });

  test('the running list: an announcing action inside the limit, and an open weather chain', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedHeartbeat(t, 'pump live satellite imagery', {
      lastTickAt: T0 - 3 * MINUTE,
      lastOutcome: 'ok',
      runningSince: T0 - 10_000,
    });
    // The registry walk an import scheduled: no tick, an open chain stepping now (Ma53).
    await t.run((ctx) =>
      ctx.db.insert('cronRuns', {
        job: 'reconcile weather cell registry',
        startedAt: T0 - 5 * MINUTE,
        finishedAt: T0 - 5 * MINUTE,
        outcome: 'ok',
        trigger: 'manual',
        chain: { open: 2, steps: 3, progressAt: T0 - MINUTE, lines: 0 },
        keepUntil: T0 + DAY,
      }),
    );
    const s = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(s.running).toEqual(
      expect.arrayContaining([
        { job: 'reconcile weather cell registry', since: T0 - 5 * MINUTE },
        { job: 'pump live satellite imagery', since: T0 - 10_000 },
      ]),
    );
    expect(s.running).toHaveLength(2);
    expect(cronOf(s, 'reconcile weather cell registry')).toMatchObject({
      openRun: { startedAt: T0 - 5 * MINUTE, chain: { open: 2, steps: 3 } },
      verdict: { word: 'running' },
    });
    // Closed, newer than any heartbeat: the walk's run is its last run.
    await t.run(async (ctx) => {
      const run = await ctx.db.query('cronRuns').first();
      if (run?.chain) {
        await ctx.db.patch(run._id, { outcome: 'failed', chain: { ...run.chain, open: 0 } });
      }
    });
    const after = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(cronOf(after, 'reconcile weather cell registry')).toMatchObject({
      openRun: null,
      lastRun: { startedAt: T0 - 5 * MINUTE, outcome: 'failed' },
      // A failure no heartbeat saw: retrying, never not recorded or ok.
      verdict: { word: 'retrying', tone: 'amber' },
    });
  });

  test('within the read limits at its worst: 59 heartbeats with last runs, every failing job at its cap', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    for (const entry of CRON_JOBS) {
      const run = await t.run((ctx) =>
        ctx.db.insert('cronRuns', {
          job: entry.name,
          startedAt: T0 - MINUTE,
          finishedAt: T0 - MINUTE,
          outcome: 'ok',
          trigger: 'cron',
          detail: 'x'.repeat(1_000),
          keepUntil: T0 + DAY,
        }),
      );
      await seedHeartbeat(t, entry.name, {
        lastTickAt: T0 - MINUTE,
        lastOutcome: 'worked',
        lastOkAt: T0 - MINUTE,
        lastRunId: run,
        failStreak: 0,
      });
    }
    for (const job of FAILING_JOBS) {
      for (let i = 0; i < HEALTH_WORK_CAP + 1; i++) {
        await seedFailure(t, job, `p${i}`, true);
        await seedFailure(t, job, `f${i}`, false);
      }
    }
    // The harness counts ranges, documents and bytes as the backend does: this read must fit.
    const s = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(s.crons).toHaveLength(59);
    expect(s.crons.filter((c) => c.capped).length).toBeGreaterThan(10);
  });
});

describe('summary’s corpus row (the Overview’s laptop campaign)', () => {
  type RunFields = Partial<Omit<Doc<'importRuns'>, '_id' | '_creationTime'>>;
  const seedRun = (t: T, over: RunFields = {}) =>
    t.run((ctx) =>
      ctx.db.insert('importRuns', {
        kind: 'canonical_water',
        label: 'run',
        deployment: 'dev',
        isProd: false,
        status: 'running',
        startedAt: T0 - 30 * MINUTE,
        progressAt: T0 - MINUTE,
        counts: [],
        stages: [],
        failures: [],
        failuresTotal: 0,
        listedIn: 'corpus',
        ...over,
      }),
    );

  test('only when asked, and null with nothing listed', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    expect((await admin.query(api.machineryHealth.summary, { now: T0, corpus: true })).corpus).toBe(
      null,
    );
    await seedRun(t);
    // The Machinery frame reads it from `lanes`: not asked, not read.
    expect((await admin.query(api.machineryHealth.summary, { now: T0 })).corpus).toBeNull();
  });

  test('a running campaign is a row, read by the sidebar’s verdict; not in the crons’ counts', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const campaign = await seedRun(t, {
      kind: 'corpus_campaign',
      label: 'Corpus campaign a07a-20261201',
      campaignId: 'a07a-20261201',
      startedAt: T0 - HOUR,
      progressAt: T0 - 40 * MINUTE,
      campaign: { flags: [], plan: [{ pass: 'load', by: 'script' as const }] },
    });
    await seedRun(t, {
      campaignId: 'a07a-20261201',
      parentRunId: campaign,
      listedIn: undefined,
      campaignPass: 'load',
      progressAt: T0 - MINUTE,
    });
    const s = await admin.query(api.machineryHealth.summary, { now: T0, corpus: true });
    expect(s.corpus).toEqual({
      runId: campaign,
      label: 'Corpus campaign a07a-20261201',
      verdict: { word: 'running', tone: 'live' },
      at: T0 - 40 * MINUTE,
    });
    expect(s.counts).toEqual({ needsHand: 0, retrying: 0 });
  });

  test('a laptop never retries itself: stalled, failed or marked failed is red; finished is ok', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const corpusAt = async (now: number) =>
      (await admin.query(api.machineryHealth.summary, { now, corpus: true })).corpus;
    const id = await seedRun(t, { progressAt: T0 - 2 * HOUR });
    expect((await corpusAt(T0))?.verdict).toEqual({ word: 'stalled', tone: 'red' });
    await t.run((ctx) =>
      ctx.db.patch(id, { status: 'failed', finishedAt: T0 - HOUR, progressAt: T0 - HOUR }),
    );
    expect(await corpusAt(T0)).toMatchObject({
      verdict: { word: 'failed', tone: 'red' },
      at: T0 - HOUR,
    });
    await t.run((ctx) => ctx.db.patch(id, { status: 'succeeded' }));
    expect((await corpusAt(T0))?.verdict.word).toBe('ok');
    await t.run(async (ctx) => {
      const actionId = await ctx.db.insert('moderationActions', {
        actorId: admin.id,
        action: 'mark_run_failed',
        targetType: 'importRun',
        targetId: id,
        reason: 'seeded',
        createdAt: T0,
      });
      await ctx.db.patch(id, {
        markedFailed: { at: T0, byUserId: admin.id, reason: 'seeded', actionId },
      });
    });
    expect((await corpusAt(T0))?.verdict.word).toBe('failed');
  });

  test('the newest enrichment run rides the same ask, read the same way; never a corpus run', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const summaryAt = (now: number, corpus?: boolean) =>
      admin.query(api.machineryHealth.summary, { now, ...(corpus && { corpus }) });
    expect((await summaryAt(T0, true)).enrichment).toBeNull();
    // A corpus run is not the enrichment lane's.
    await seedRun(t, { label: 'corpus pass' });
    expect((await summaryAt(T0, true)).enrichment).toBeNull();
    const id = await seedRun(t, {
      kind: 'lake_depth',
      label: 'Depth load',
      listedIn: 'enrichment',
      startedAt: T0 - 3 * HOUR,
      progressAt: T0 - 2 * HOUR,
    });
    // Not asked (no `corpus: true`): not read.
    expect((await summaryAt(T0)).enrichment).toBeNull();
    expect((await summaryAt(T0, true)).enrichment).toEqual({
      runId: id,
      label: 'Depth load',
      verdict: { word: 'stalled', tone: 'red' },
      at: T0 - 2 * HOUR,
    });
    await t.run((ctx) =>
      ctx.db.patch(id, { status: 'failed', finishedAt: T0 - HOUR, progressAt: T0 - HOUR }),
    );
    const s = await summaryAt(T0, true);
    expect(s.enrichment).toMatchObject({ verdict: { word: 'failed', tone: 'red' }, at: T0 - HOUR });
    expect(s.corpus?.label).toBe('corpus pass');
    // Not in the crons' counts: the web's one count adds the laptop's tones.
    expect(s.counts).toEqual({ needsHand: 0, retrying: 0 });
  });
});

describe('every chained job is read as a chain (D373)', () => {
  test('the rollover’s dead run reads retrying on Health, not ok', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const job = 'recompute hazard recurrence at the rollover';
    const startedAt = T0 - 3 * DAY;
    await t.run((ctx) =>
      ctx.db.insert('cronRuns', {
        job,
        startedAt,
        finishedAt: startedAt,
        outcome: 'ok',
        trigger: 'cron',
        chain: { open: 1, steps: 2, progressAt: startedAt + MINUTE, lines: 0 },
        keepUntil: T0 + 30 * DAY,
      }),
    );
    const summary = await admin.query(api.machineryHealth.summary, { now: T0 });
    const row = summary.crons.find((c) => c.job === job);
    expect(row?.openRun).not.toBeNull();
    expect(row?.verdict).toEqual({ word: 'retrying', tone: 'amber' });
  });

  test('a good tick since settles it, even with no run on the heartbeat (the rollover’s quiet ticks)', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const job = 'recompute hazard recurrence at the rollover';
    for (const daysAgo of [5, 4, 3]) {
      const startedAt = T0 - daysAgo * DAY;
      await t.run((ctx) =>
        ctx.db.insert('cronRuns', {
          job,
          startedAt,
          finishedAt: startedAt + MINUTE,
          outcome: 'killed',
          trigger: 'cron',
          chain: { open: 0, steps: 2, progressAt: startedAt + MINUTE, lines: 1 },
          keepUntil: T0 + 30 * DAY,
        }),
      );
    }
    const read = async () =>
      (await admin.query(api.machineryHealth.summary, { now: T0 })).crons.find((c) => c.job === job)
        ?.verdict.word;
    // Three dead in a row, nothing since: red.
    expect(await read()).toBe('cutOff');
    // A quiet tick since, which names no run: the job tried again and found nothing to do. Today's
    // 03:00 UTC check (a fixed time since B01-8h-2, D412), so the job isn't late on its schedule.
    const quietAt = Date.UTC(2026, 11, 1, 3, 0);
    await t.run((ctx) =>
      ctx.db.insert('cronHeartbeats', {
        job,
        lastTickAt: quietAt,
        lastOutcome: 'ok',
        lastOkAt: quietAt,
        failStreak: 0,
      }),
    );
    expect(await read()).toBe('ok');
  });
});

describe('summary’s owed passes (the by-hand passes a campaign still owes, Ma103)', () => {
  // Dev's own console: the campaigns below ran there (no `--prod`), so their commands are offered.
  beforeEach(() => {
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  type RunFields = Partial<Omit<Doc<'importRuns'>, '_id' | '_creationTime'>>;
  const seedRun = (t: T, over: RunFields = {}) =>
    t.run((ctx) =>
      ctx.db.insert('importRuns', {
        kind: 'canonical_water',
        label: 'run',
        deployment: 'dev',
        isProd: false,
        status: 'succeeded',
        startedAt: T0 - 5 * HOUR,
        finishedAt: T0 - 4 * HOUR,
        progressAt: T0 - 4 * HOUR,
        counts: [],
        stages: [],
        failures: [],
        failuresTotal: 0,
        ...over,
      }),
    );
  const PLAN = [
    { pass: 'merge', by: 'script' as const },
    { pass: 'load', by: 'script' as const },
  ];
  /** A campaign whose two script passes ran under it; `absorbed` pairs left by its merge. */
  async function seedCampaign(
    t: T,
    id: string,
    over: { startedAt?: number; running?: boolean; absorbed?: number } = {},
  ) {
    const startedAt = over.startedAt ?? T0 - 6 * HOUR;
    const running = over.running === true;
    const campaign = await seedRun(t, {
      kind: 'corpus_campaign',
      label: `Corpus campaign ${id}`,
      campaignId: id,
      listedIn: 'corpus',
      startedAt,
      status: running ? 'running' : 'succeeded',
      ...(running ? { finishedAt: undefined, progressAt: T0 - MINUTE } : {}),
      finishedAt: running ? undefined : startedAt + 3 * HOUR,
      campaign: { flags: [], plan: PLAN },
    });
    await seedRun(t, {
      kind: 'corpus_merge',
      campaignId: id,
      parentRunId: campaign,
      campaignPass: 'merge',
      startedAt: startedAt + MINUTE,
      finishedAt: startedAt + HOUR,
      counts: over.absorbed === undefined ? [] : [{ name: 'absorbedPairs', value: over.absorbed }],
    });
    await seedRun(t, {
      campaignId: id,
      parentRunId: campaign,
      campaignPass: 'load',
      startedAt: startedAt + HOUR,
      ...(running
        ? { status: 'running', finishedAt: undefined, progressAt: T0 - MINUTE }
        : { finishedAt: startedAt + 2 * HOUR }),
    });
    return campaign;
  }
  /** A by-hand pass run under the campaign's id, listed on its own as the tools write it. */
  const seedHand = (
    t: T,
    id: string,
    kind: 'floor_prune' | 'standing_seed' | 'absorbed_retire',
    over: RunFields = {},
  ) => seedRun(t, { kind, campaignId: id, listedIn: 'corpus', label: kind, ...over });
  const owedAt = async (t: T, now = T0) => {
    const admin = await seedPerson(t, `admin-${Math.random()}`, 'admin');
    return (await admin.query(api.machineryHealth.summary, { now, corpus: true })).owed;
  };

  test('only when asked; null with no campaign, or one still running', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    expect(
      (await admin.query(api.machineryHealth.summary, { now: T0, corpus: true })).owed,
    ).toBeNull();
    await seedCampaign(t, 'c-run', { running: true });
    expect(
      (await admin.query(api.machineryHealth.summary, { now: T0, corpus: true })).owed,
    ).toBeNull();
    // A stalled one has stopped: what it owes by hand is owed.
    vi.setSystemTime(T0 + 3 * HOUR);
    const later = T0 + 3 * HOUR;
    expect(
      (await admin.query(api.machineryHealth.summary, { now: later, corpus: true })).owed?.passes,
    ).toHaveLength(3);
    // Not asked: not read.
    expect((await admin.query(api.machineryHealth.summary, { now: later })).owed).toBeNull();
  });

  test('a finished campaign owes every by-hand pass not done, retire-absorbed first while required', async () => {
    const t = harness();
    const campaign = await seedCampaign(t, 'c-1', { absorbed: 4 });
    expect(await owedAt(t)).toEqual({
      runId: campaign,
      passes: [
        { pass: 'retire-absorbed', required: true, at: null },
        { pass: 'prune-floor', required: false, at: null },
        { pass: 'seed-standing', required: false, at: null },
      ],
    });
    // A standing seed done leaves it; a failed prune is still owed, dated by its run.
    await seedHand(t, 'c-1', 'standing_seed', { startedAt: T0 - 2 * HOUR, finishedAt: T0 - HOUR });
    await seedHand(t, 'c-1', 'floor_prune', {
      status: 'failed',
      startedAt: T0 - 90 * MINUTE,
      finishedAt: T0 - 80 * MINUTE,
    });
    expect((await owedAt(t))?.passes).toEqual([
      { pass: 'retire-absorbed', required: true, at: null },
      { pass: 'prune-floor', required: false, at: T0 - 80 * MINUTE },
    ]);
    // Every by-hand pass done: nothing owed.
    await seedHand(t, 'c-1', 'floor_prune', { startedAt: T0 - 30 * MINUTE });
    await seedHand(t, 'c-1', 'absorbed_retire', { startedAt: T0 - 20 * MINUTE });
    expect(await owedAt(t)).toBeNull();
  });

  test('owes nothing its page can’t print: no campaign id, or an id unsafe to paste', async () => {
    const t = harness();
    const campaign = await seedCampaign(t, 'c-ok', { absorbed: 1 });
    expect((await owedAt(t))?.passes).toHaveLength(3);
    // Rebuilt from runs that kept no id: its page says there is nothing to resume by.
    await t.run((ctx) => ctx.db.patch(campaign, { campaignId: undefined }));
    expect(await owedAt(t)).toBeNull();
    // An id a terminal would read as code: core refuses to print it, so Health names nothing.
    await t.run((ctx) => ctx.db.patch(campaign, { campaignId: 'c-1; rm -rf ~' }));
    expect(await owedAt(t)).toBeNull();
  });

  test('owes nothing for a campaign that ran on another deployment: its page offers no command (D474)', async () => {
    const t = harness();
    const campaign = await seedCampaign(t, 'c-prod', { absorbed: 1 });
    expect((await owedAt(t))?.passes).toHaveLength(3);
    // Copied to dev by a refresh from production: resumed from production's console, not here.
    await t.run((ctx) => ctx.db.patch(campaign, { campaign: { flags: ['--prod'], plan: PLAN } }));
    expect(await owedAt(t)).toBeNull();
    vi.stubEnv('DEPLOYMENT_TIER', 'production');
    expect((await owedAt(t))?.passes).toHaveLength(3);
    // A deployment that can't say what it is offers nothing to copy, so owes nothing it can name.
    vi.stubEnv('DEPLOYMENT_TIER', '');
    expect(await owedAt(t)).toBeNull();
  });

  test('a campaign between passes, on time, owes nothing yet: the script may still run them', async () => {
    const t = harness();
    const campaign = await seedCampaign(t, 'c-between');
    // The script is still going (its row heard from a minute ago), no pass running this moment.
    await t.run((ctx) =>
      ctx.db.patch(campaign, { status: 'running', finishedAt: undefined, progressAt: T0 - MINUTE }),
    );
    expect(await owedAt(t)).toBeNull();
  });

  test('the newest campaign is the one read: an older campaign’s debts are its own', async () => {
    const t = harness();
    await seedCampaign(t, 'c-old', { startedAt: T0 - 3 * DAY });
    expect((await owedAt(t))?.passes).toHaveLength(3);
    await seedCampaign(t, 'c-new', { startedAt: T0 - HOUR, running: true });
    expect(await owedAt(t)).toBeNull();
  });

  test('bounded: one campaign row, at most 20 passes under it and 50 rows by its id, three ranges', async () => {
    const t = harness();
    const campaign = await seedCampaign(t, 'c-big');
    await t.run(async (ctx) => {
      for (let i = 0; i < 30; i++) {
        await ctx.db.insert('importRuns', {
          kind: 'canonical_water',
          label: 'again',
          deployment: 'dev',
          isProd: false,
          status: 'succeeded',
          startedAt: T0 - 5 * HOUR + i,
          finishedAt: T0 - 4 * HOUR,
          counts: [],
          stages: [],
          failures: [],
          failuresTotal: 0,
          campaignId: 'c-big',
          parentRunId: campaign,
          campaignPass: 'load',
        });
      }
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert('importRuns', {
          kind: 'dedup_resolve',
          label: 'resolve',
          deployment: 'dev',
          isProd: false,
          status: 'succeeded',
          startedAt: T0 - 2 * HOUR + i,
          finishedAt: T0 - HOUR,
          counts: [],
          stages: [],
          failures: [],
          failuresTotal: 0,
          campaignId: 'c-big',
          listedIn: 'corpus',
        });
      }
    });
    const read = await t.run(async (ctx) => {
      const before = await ctx.meta.getTransactionMetrics();
      const owed = await owedViewOf(ctx, T0);
      const after = await ctx.meta.getTransactionMetrics();
      return {
        owed,
        documents: before.documentsRead.remaining - after.documentsRead.remaining,
        queries: before.databaseQueries.remaining - after.databaseQueries.remaining,
      };
    });
    expect(read.owed?.passes).toHaveLength(3);
    expect(read.documents).toBeLessThanOrEqual(1 + 20 + 50);
    expect(read.queries).toBe(3);
  });

  test('one rule with the campaign page: Health names what the page’s passes owe by core’s rule', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const campaign = await seedCampaign(t, 'c-2', { absorbed: 1 });
    await seedHand(t, 'c-2', 'standing_seed', { status: 'failed' });
    const page = await admin.query(api.machineryRuns.campaign, { runId: campaign, now: T0 });
    if (page === null) throw new Error('no campaign page');
    const byPage = corpusPassesOwed(
      { status: page.row.status, marked: page.marked !== null, liveness: page.liveness.state },
      page.passes,
    );
    const s = await admin.query(api.machineryHealth.summary, { now: T0, corpus: true });
    expect(s.owed?.passes.map((p) => p.pass)).toEqual(byPage);
    expect(byPage).toEqual(['retire-absorbed', 'prune-floor', 'seed-standing']);
    // Not in the crons' counts: owed by hand is waiting on you, never red or amber.
    expect(s.counts).toEqual({ needsHand: 0, retrying: 0 });
  });
});

test('whose work is whose: Health’s map is `recurringJobs`’, but for photo rotation', async () => {
  const t = harness();
  const admin = await seedPerson(t, 'admin', 'admin');
  for (const job of FAILING_JOBS) await seedFailure(t, job, 'k', false);
  const health = await admin.query(api.recurringJobs.health, {});
  for (const [i, job] of FAILING_JOBS.entries()) {
    const named = health.jobs[i]?.job;
    if (job === 'photoRotation') expect(HEALTH_WORK_OF[job]).toBe('sweep photo files');
    else expect([job, HEALTH_WORK_OF[job]]).toEqual([job, named]);
  }
  // Every owner is a registry cron.
  const names = new Set(CRON_JOBS.map((e) => e.name));
  for (const cron of Object.values(HEALTH_WORK_OF)) expect(names.has(cron)).toBe(true);
});

// ── week ──────────────────────────────────────────────────────────────────────────────────────

describe('week', () => {
  test('the seven rolled-up days before the day, toned; today live from its failed and killed runs', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const job = (name: string, over: Record<string, number>) => ({
      job: name,
      failed: 0,
      killed: 0,
      recovered: 0,
      lateSpells: 0,
      lateMs: 0,
      stalledSpells: 0,
      stalledMs: 0,
      ...over,
    });
    await t.run(async (ctx) => {
      for (let back = 1; back <= 9; back++) {
        await ctx.db.insert('cronDays', {
          day: TODAY - back * DAY,
          jobs:
            back === 2
              ? [
                  job('expire bounties', { failed: 1, recovered: 1 }),
                  job('prune oauth states', { killed: 1 }),
                  job('expire access alerts', { lateSpells: 1, lateMs: HOUR }),
                ]
              : [],
          local: { failed: back === 3 ? 1 : 0, stalled: 0 },
          computedAt: T0,
          keepUntil: T0 + DAY,
        });
      }
      for (const outcome of ['failed', 'killed', 'ok', 'ok', 'capped'] as const) {
        await ctx.db.insert('cronRuns', {
          job: 'expire bounties',
          startedAt: TODAY + HOUR,
          finishedAt: TODAY + HOUR,
          outcome,
          trigger: 'cron',
          keepUntil: T0 + DAY,
        });
      }
      // Yesterday's failure is not today's.
      await ctx.db.insert('cronRuns', {
        job: 'prune oauth states',
        startedAt: TODAY - HOUR,
        finishedAt: TODAY - HOUR,
        outcome: 'failed',
        trigger: 'cron',
        keepUntil: T0 + DAY,
      });
    });
    const w = await admin.query(api.machineryHealth.week, { day: T0 });
    expect(w.days.map((d) => (TODAY - d.day) / DAY)).toEqual([7, 6, 5, 4, 3, 2, 1]);
    const two = w.days.find((d) => d.day === TODAY - 2 * DAY);
    expect(two).toMatchObject({ red: 1, amber: 2 });
    expect(two?.jobs.map((j) => [j.job, j.tone])).toEqual([
      ['expire bounties', 'amber'],
      ['prune oauth states', 'red'],
      ['expire access alerts', 'amber'],
    ]);
    expect(w.days.find((d) => d.day === TODAY - 3 * DAY)).toMatchObject({ red: 1, amber: 0 });
    expect(w.today).toEqual({
      day: TODAY,
      red: 1,
      amber: 0,
      jobs: [
        {
          job: 'expire bounties',
          tone: 'red',
          failed: 1,
          killed: 1,
          recovered: 0,
          lateSpells: 0,
          stalledSpells: 0,
        },
      ],
      local: { failed: 0, stalled: 0 },
    });
    expect(w.rolledUpThrough).toBe(TODAY - DAY);
  });

  test('today’s laptop failures by the rollup’s rule: every run started today that failed or was marked, not only the newest', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const run = (
      startedAt: number,
      over: Partial<Omit<Doc<'importRuns'>, '_id' | '_creationTime'>>,
    ) =>
      t.run((ctx) =>
        ctx.db.insert('importRuns', {
          kind: 'canonical_water',
          label: 'run',
          deployment: 'dev',
          isProd: false,
          status: 'succeeded',
          startedAt,
          counts: [],
          stages: [],
          failures: [],
          failuresTotal: 0,
          listedIn: 'corpus',
          ...over,
        }),
      );
    // A load that failed this morning, then a retry that succeeded: the failure still counts.
    await run(TODAY + HOUR, { status: 'failed', finishedAt: TODAY + 2 * HOUR });
    await run(TODAY + 3 * HOUR, { finishedAt: TODAY + 4 * HOUR });
    // A run still going is no failure; yesterday's failure is not today's.
    await run(TODAY + 5 * HOUR, { status: 'running', progressAt: TODAY + 5 * HOUR });
    await run(TODAY - HOUR, { status: 'failed', finishedAt: TODAY - HOUR / 2 });
    const marked = await run(TODAY + 6 * HOUR, { status: 'running' });
    await t.run(async (ctx) => {
      const actionId = await ctx.db.insert('moderationActions', {
        actorId: admin.id,
        action: 'mark_run_failed',
        targetType: 'importRun',
        targetId: marked,
        reason: 'seeded',
        createdAt: T0,
      });
      await ctx.db.patch(marked, {
        markedFailed: { at: T0, byUserId: admin.id, reason: 'seeded', actionId },
      });
    });
    const w = await admin.query(api.machineryHealth.week, { day: T0 });
    expect(w.today).toMatchObject({ red: 2, local: { failed: 2, stalled: 0 } });
  });

  test('before the first rollup: no days, nothing rolled up', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    expect(await admin.query(api.machineryHealth.week, { day: TODAY })).toEqual({
      days: [],
      today: { day: TODAY, red: 0, amber: 0, jobs: [], local: { failed: 0, stalled: 0 } },
      rolledUpThrough: null,
    });
  });
});

// ── meters ────────────────────────────────────────────────────────────────────────────────────

describe('meters', () => {
  test('ORS today and the fourteen days before; the season’s machine-minutes', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    expect(await admin.query(api.machineryHealth.meters, { day: TODAY })).toEqual({
      ors: { today: 0, history: [] },
      fly: { season: null, machineMinutes: null },
    });
    const { archiveSeasonAt } = await import('@skating/core');
    const season = archiveSeasonAt(TODAY);
    await t.run(async (ctx) => {
      for (const back of [0, 1, 14, 15]) {
        await ctx.db.insert('externalApiCalls', {
          provider: ORS_PROVIDER,
          dayMs: TODAY - back * DAY,
          calls: 10 + back,
          weightedCalls: 10 + back,
          updatedAt: T0,
        });
      }
      // Open-Meteo is the Weather page's meter, never read here.
      await ctx.db.insert('externalApiCalls', {
        provider: 'open-meteo',
        dayMs: TODAY,
        calls: 999,
        weightedCalls: 999,
        updatedAt: T0,
      });
      await ctx.db.insert('imageryCounts', {
        season,
        queued: 0,
        spawned: 0,
        landed: 0,
        empty: 0,
        failed: 0,
        machineMs: 38 * MINUTE + 20_000,
      });
    });
    const m = await admin.query(api.machineryHealth.meters, { day: T0 });
    expect(m.ors).toEqual({
      today: 10,
      history: [
        { day: TODAY - 14 * DAY, calls: 24 },
        { day: TODAY - DAY, calls: 11 },
      ],
    });
    expect(m.fly).toEqual({ season, machineMinutes: 38 });
  });

  test('the ORS meter counts one call a request', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await t.run(async (ctx) => {
      await recordApiCall(ctx, ORS_PROVIDER, 1, T0);
      await recordApiCall(ctx, ORS_PROVIDER, 1, T0);
    });
    expect((await admin.query(api.machineryHealth.meters, { day: T0 })).ors.today).toBe(2);
  });
});

// ── Run now ───────────────────────────────────────────────────────────────────────────────────

describe('Run now', () => {
  /** Something parked for each of the five retries. */
  async function parkForAll(t: T, uploaderId: Id<'profiles'>) {
    await seedFailure(t, 'prompts', 'a', true);
    await seedFailure(t, 'notifications', 'b', true);
    await seedFailure(t, 'lapses', 'c', true);
    await seedFailure(t, 'bodyGeo', 'd', true);
    await t.run((ctx) =>
      ctx.db.insert('photoSettlementQueue', {
        uploaderId,
        queuedAt: T0,
        phase: 'take',
        parkedAt: T0,
      }),
    );
  }

  test('each of the six presses once: one audit row and one recorded manual run', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await parkForAll(t, admin.id);
    for (const job of HEALTH_RUNNABLE) {
      const receipt = await admin.mutation(api.machineryHealth.runNow, { job });
      const row = await t.run((ctx) => ctx.db.get(receipt.actionId));
      expect(row).toMatchObject({
        action: 'run_cron',
        targetType: 'cronJob',
        targetId: job,
        actorId: admin.id,
        metadata: {
          job,
          trigger: 'manual',
          ...(HEALTH_RUN_PARKED[job] === null ? {} : { parked: expect.any(Number) }),
        },
      });
    }
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const ticks = scheduled.filter((s) => /cronRuns.*tick(Mutation|Action)/.test(s.name));
    expect(ticks.map((s) => (s.args[0] as { job: string }).job).sort()).toEqual(
      [...HEALTH_RUNNABLE].sort(),
    );
    for (const s of ticks) {
      expect(s.args[0]).toMatchObject({ trigger: 'manual', byUserId: admin.id });
    }
    // The geometry retry is an action: dispatched by the action dispatcher.
    expect(
      ticks.find((s) => (s.args[0] as { job: string }).job === 'retry parked body geometry')?.name,
    ).toMatch(/tickAction/);
  });

  test('a second press before the first one’s tick records is refused; once it ticks, allowed', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedFailure(t, 'bodyGeo', 'd', true);
    const job = 'retry parked body geometry';
    await admin.mutation(api.machineryHealth.runNow, { job });
    await expect(admin.mutation(api.machineryHealth.runNow, { job })).rejects.toThrow(
      RUN_NOW_PENDING,
    );
    // Only one tick was scheduled.
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(scheduled.filter((s) => (s.args[0] as { job?: string }).job === job)).toHaveLength(1);
    // Its tick recorded (the heartbeat moved past the press): the next press is judged afresh.
    vi.setSystemTime(T0 + MINUTE);
    await seedHeartbeat(t, job, { lastTickAt: T0 + MINUTE, lastOutcome: 'worked' });
    await admin.mutation(api.machineryHealth.runNow, { job });
    // A press whose tick never ran holds the job only for ten minutes.
    vi.setSystemTime(T0 + MINUTE + RUN_NOW_PENDING_MS + 1);
    await admin.mutation(api.machineryHealth.runNow, { job });
  });

  test('refused when nothing is parked, for each retry; the recurring retry counts what its walk retries', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    for (const job of HEALTH_RUNNABLE) {
      if (HEALTH_RUN_PARKED[job] === null) continue;
      await expect(admin.mutation(api.machineryHealth.runNow, { job })).rejects.toThrow(
        NOTHING_PARKED,
      );
    }
    // A failing rollover body is retried parked or not; a failing (unparked) prompt is not.
    await seedFailure(t, 'prompts', 'x', false);
    await expect(
      admin.mutation(api.machineryHealth.runNow, { job: 'retry parked recurring work' }),
    ).rejects.toThrow(NOTHING_PARKED);
    await seedFailure(t, 'standingRollover', 'y', false);
    await expect(
      admin.mutation(api.machineryHealth.runNow, { job: 'retry parked recurring work' }),
    ).resolves.toMatchObject({ actionId: expect.any(String) });
    expect(await t.run((ctx) => ctx.db.query('moderationActions').collect())).toHaveLength(1);
  });

  test('the recurring retry counts drive-time zones whose quick retry never came, not one still coming', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const job = 'retry parked recurring work' as const;
    // Failed an hour ago: its own quick retry may still come, and the daily run would pass it over.
    await seedFailure(t, 'driveTimeZones', 'a', false);
    await expect(admin.mutation(api.machineryHealth.runNow, { job })).rejects.toThrow(
      NOTHING_PARKED,
    );
    await t.run(async (ctx) => {
      const row = await ctx.db.query('jobFailures').first();
      if (row === null) throw new Error('no row');
      await ctx.db.patch(row._id, { lastFailedAt: T0 - ISOCHRONES.lostAfterMs - MINUTE });
    });
    const receipt = await admin.mutation(api.machineryHealth.runNow, { job });
    expect((await t.run((ctx) => ctx.db.get(receipt.actionId)))?.metadata).toMatchObject({
      parked: 1,
    });
  });

  test('the geometry retry is not refused when only a parked mark walk exists', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const job = 'retry parked body geometry' as const;
    // A walk still retrying is the walker's own, not the daily retry's.
    await seedFailure(t, 'geoMarks', 'walk-a', false);
    await expect(admin.mutation(api.machineryHealth.runNow, { job })).rejects.toThrow(
      NOTHING_PARKED,
    );
    await seedFailure(t, 'geoMarks', 'walk-b', true);
    const receipt = await admin.mutation(api.machineryHealth.runNow, { job });
    expect((await t.run((ctx) => ctx.db.get(receipt.actionId)))?.metadata).toMatchObject({
      parked: 1,
    });
  });

  test('the recurring retry is not refused when only Bodies-library bodies are parked', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const job = 'retry parked recurring work' as const;
    const body = await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name: 'Parked Pond',
        searchText: 'Parked Pond',
        type: 'lakePond' as const,
        source: 'osm' as const,
        polygon: { type: 'Point', coordinates: [-72, 44] } as never,
        bbox: { minLat: 44, minLng: -72, maxLat: 44, maxLng: -72 },
        centroid: { lat: 44, lng: -72 },
        states: ['VT'],
        dedupStatus: 'clean' as const,
        createdAt: T0,
      }),
    );
    // Queued but not parked: the drain's, not the retry's.
    const row = await t.run((ctx) =>
      ctx.db.insert('bodyLibraryQueue', { waterBodyId: body, queuedAt: T0, attempts: 1 }),
    );
    await expect(admin.mutation(api.machineryHealth.runNow, { job })).rejects.toThrow(
      NOTHING_PARKED,
    );
    await t.run((ctx) => ctx.db.patch(row, { attempts: 3, parkedAt: T0 - HOUR }));
    const receipt = await admin.mutation(api.machineryHealth.runNow, { job });
    expect((await t.run((ctx) => ctx.db.get(receipt.actionId)))?.metadata).toMatchObject({
      parked: 1,
    });
    // Health's red row for the drain offers this retry as its Run now.
    const s = await admin.query(api.machineryHealth.summary, { now: T0 });
    expect(cronOf(s, 'drain the bodies library queue').facts.parked).toBe(1);
  });

  test('refused within half an hour of a fixed time, on both sides of the edge', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await parkForAll(t, admin.id);
    // The next morning (the harness's clock never runs back), 09:20 UTC: half an hour before 09:50
    // (recurring, suspensions), 20 minutes before 09:40 (erasure).
    vi.setSystemTime(Date.UTC(2026, 11, 2, 9, 20));
    for (const job of [
      'retry parked recurring work',
      'retry parked suspension resets',
      'retry parked erasure work',
    ] as const) {
      await expect(admin.mutation(api.machineryHealth.runNow, { job })).rejects.toThrow(
        RUN_NOW_DUE_SOON,
      );
    }
    // The hourly and the interval ones have no fixed time.
    await expect(
      admin.mutation(api.machineryHealth.runNow, { job: 'retry parked notifications' }),
    ).resolves.toBeDefined();
    // A moment past half an hour before 09:50, the morning after — accepted.
    vi.setSystemTime(Date.UTC(2026, 11, 3, 9, 19, 59, 999));
    await expect(
      admin.mutation(api.machineryHealth.runNow, { job: 'retry parked recurring work' }),
    ).resolves.toBeDefined();
  });

  test('refused while the geometry retry runs; the rollup refused for ten minutes after it ran', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await parkForAll(t, admin.id);
    await seedHeartbeat(t, 'retry parked body geometry', {
      lastTickAt: T0 - DAY,
      lastOutcome: 'ok',
      runningSince: T0 - 5 * MINUTE,
    });
    await expect(
      admin.mutation(api.machineryHealth.runNow, { job: 'retry parked body geometry' }),
    ).rejects.toThrow(RUN_NOW_BUSY);
    await seedHeartbeat(t, 'roll up operator metrics', {
      lastTickAt: T0 - 4 * MINUTE - 30_000,
      lastOutcome: 'worked',
    });
    await expect(
      admin.mutation(api.machineryHealth.runNow, { job: 'roll up operator metrics' }),
    ).rejects.toThrow(RAN_RECENTLY(4));
    vi.setSystemTime(T0 + 5 * MINUTE + 30_000 - 1);
    await expect(
      admin.mutation(api.machineryHealth.runNow, { job: 'roll up operator metrics' }),
    ).rejects.toThrow(RAN_RECENTLY(9));
    vi.setSystemTime(T0 + 5 * MINUTE + 30_000);
    await expect(
      admin.mutation(api.machineryHealth.runNow, { job: 'roll up operator metrics' }),
    ).resolves.toBeDefined();
    expect(RAN_RECENTLY(0)).toBe('It ran less than a minute ago. Give it a few minutes.');
    expect(RAN_RECENTLY(1)).toBe('It ran 1 minute ago. Give it a few minutes.');
  });

  test('every refusal is a sentence for a toast: no decision number, section or phase token, no dollars', () => {
    for (const text of [NOTHING_PARKED, RUN_NOW_BUSY, RUN_NOW_DUE_SOON, RAN_RECENTLY(3)]) {
      expect(text).toMatch(/^[A-Z].*\.$/);
      expect(text).not.toMatch(/D\d|§|B0\d|\$/);
    }
  });
});
