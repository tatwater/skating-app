/**
 * **Analytics' prunes and the coverage sweep, recorded** (B01-8h-1, D400–D402): each
 * prune pages under Convex's range limit (1,000 rows a page; the sign-in days and console presence
 * 500 of each), continues while a page comes back full — adding its counts to its tick's run — at
 * most `CHAIN_PASSES_MAX` passes a tick, and gives up on a page that threw or a full page that moved
 * nothing (the run failed with its reason); *prune client signal events*' three chains add to its
 * run, a quiet tick's counts carried until one changes something. The coverage sweep's run opens on
 * its last page only.
 *
 * Every backlog here is past 4,096 rows, so a page raised past Convex's 4,096 index ranges (each
 * delete counts its row read) is refused by the harness.
 */

import { ANALYTICS_COUNTS, metricDay } from '@skating/core';
import type { WithoutSystemFields } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id, TableNames } from './_generated/dataModel';
import {
  GATE_EVENT_RETENTION_DAYS,
  PRUNE_PAGE,
  pruneCappedDetail,
  prunePages,
  pruneStuckReason,
  pruneThrewReason,
  SIGN_IN_PRUNE_PAGE,
  SWEEP_BACKSTOP_LINE,
  SWEEP_MAX_PAGES,
  TEXT_LENGTH_EVENT_KEEP_DAYS,
} from './analyticsRollup';
import { recordTextLength } from './lib/textLengths';
import { CHAIN_PASSES_MAX, cutOffReason } from './retentionChain';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Wednesday 2 December 2026, 06:50 UTC: the gate-event prune's minute. */
const T0 = Date.UTC(2026, 11, 2, 6, 50);
const GATE = 'prune bounty gate events';
const SIGNALS = 'prune client signal events';
const SWEEP = 'sweep water-body coverage';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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

async function seedProfile(t: T, subject: string): Promise<Id<'profiles'>> {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: T0 - 400 * DAY,
    }),
  );
}

let bodySeq = 0;
function bodyDoc(extra: Partial<Doc<'waterBodies'>> = {}): WithoutSystemFields<Doc<'waterBodies'>> {
  const i = bodySeq++;
  return {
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
    createdAt: T0 - 400 * DAY,
    states: ['VT'],
    minVisibleZoom: 9,
    ...extra,
  };
}

/** `n` rows of `table` inserted in batches of 1,000, each batch its own transaction. */
async function seedMany<Table extends TableNames>(
  t: T,
  n: number,
  table: Table,
  doc: () => WithoutSystemFields<Doc<Table>>,
) {
  for (let from = 0; from < n; from += 1_000) {
    await t.run(async (ctx) => {
      for (let i = from; i < Math.min(n, from + 1_000); i++) await ctx.db.insert(table, doc());
    });
  }
}

async function seedGateEvents(t: T, n: number, createdAt: number) {
  const who = await seedProfile(t, `g${createdAt}`);
  const body = await t.run((ctx) => ctx.db.insert('waterBodies', bodyDoc()));
  await seedMany(t, n, 'bountyGateEvents', () => ({
    waterBodyId: body,
    requesterId: who,
    decision: 'allowed' as const,
    weatherReopened: false,
    createdAt,
  }));
}

const tick = (t: T, job: string) => t.mutation(internal.cronRuns.tickMutation, { job });
const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const runsOf = (t: T, job: string) =>
  t.run((ctx) =>
    ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', job))
      .collect(),
  );
async function onlyRun(t: T, job: string): Promise<Doc<'cronRuns'>> {
  const runs = await runsOf(t, job);
  expect(runs).toHaveLength(1);
  return runs[0] as Doc<'cronRuns'>;
}
const count = (t: T, table: 'bountyGateEvents' | 'signInDays' | 'consolePresence') =>
  t.run(async (ctx) => (await ctx.db.query(table).collect()).length);

const OLD = T0 - (GATE_EVENT_RETENTION_DAYS + 1) * DAY;

describe('prune bounty gate events', () => {
  test('a backlog past 4,096 rows drains a page of 1,000 at a time, each pass added to the run', async () => {
    const t = harness();
    await seedGateEvents(t, 4_500, OLD);
    await seedGateEvents(t, 3, T0 - DAY);
    await tick(t, GATE);
    expect((await onlyRun(t, GATE)).counts).toEqual({ deleted: PRUNE_PAGE });
    await drain(t);
    const run = await onlyRun(t, GATE);
    expect(run.outcome).toBe('ok');
    // The tick's page, then four passes (the last half full).
    expect(run.counts).toEqual({ deleted: 4_500, passes: 4 });
    expect(await count(t, 'bountyGateEvents')).toBe(3);
  });

  test('a quiet tick is no run; a tick with nothing past its keep, either', async () => {
    const t = harness();
    await seedGateEvents(t, 2, T0 - DAY);
    await tick(t, GATE);
    await drain(t);
    expect(await runsOf(t, GATE)).toEqual([]);
  });

  test(`at most ${CHAIN_PASSES_MAX} passes a tick: the run says the rest wait`, async () => {
    const t = harness();
    vi.spyOn(prunePages, 'gateEvents').mockResolvedValue({
      changed: 1,
      full: true,
      counts: { deleted: 1 },
    });
    await tick(t, GATE);
    await drain(t);
    const run = await onlyRun(t, GATE);
    expect(run.counts).toEqual({ deleted: 1 + CHAIN_PASSES_MAX, passes: CHAIN_PASSES_MAX });
    expect(run.detail).toBe(pruneCappedDetail('gateEvents'));
    expect(run.outcome).toBe('ok');
  });

  test('a full page that deleted nothing gives up: the run failed with its reason', async () => {
    const t = harness();
    const page = vi.spyOn(prunePages, 'gateEvents');
    page.mockResolvedValueOnce({
      changed: PRUNE_PAGE,
      full: true,
      counts: { deleted: PRUNE_PAGE },
    });
    page.mockResolvedValueOnce({
      changed: PRUNE_PAGE,
      full: true,
      counts: { deleted: PRUNE_PAGE },
    });
    page.mockResolvedValue({ changed: 0, full: true, counts: { deleted: 0 } });
    await tick(t, GATE);
    await drain(t);
    const run = await onlyRun(t, GATE);
    expect(run.outcome).toBe('failed');
    expect(run.error).toBe(pruneStuckReason('gateEvents', 2));
    expect(run.counts).toEqual({ deleted: 2 * PRUNE_PAGE, passes: 2 });
    expect(page).toHaveBeenCalledTimes(3);
  });

  test('a stuck first page fails the tick and continues nowhere', async () => {
    const t = harness();
    vi.spyOn(prunePages, 'gateEvents').mockResolvedValue({
      changed: 0,
      full: true,
      counts: { deleted: 0 },
    });
    await tick(t, GATE);
    await drain(t);
    const run = await onlyRun(t, GATE);
    expect(run.outcome).toBe('failed');
    expect(run.detail).toBe(pruneStuckReason('gateEvents', 0));
    expect(run.counts).toEqual({ deleted: 0 });
  });

  test('a page that threw gives up with its class, never its message', async () => {
    const t = harness();
    const page = vi.spyOn(prunePages, 'gateEvents');
    page.mockResolvedValueOnce({
      changed: PRUNE_PAGE,
      full: true,
      counts: { deleted: PRUNE_PAGE },
    });
    page.mockRejectedValue(new Error('words about a requester'));
    await tick(t, GATE);
    await drain(t);
    const run = await onlyRun(t, GATE);
    expect(run.outcome).toBe('failed');
    expect(run.error).toBe(pruneThrewReason('gateEvents', 1, 'Error'));
    expect(run.error).not.toContain('requester');
    expect(run.counts).toEqual({ deleted: PRUNE_PAGE, passes: 1 });
  });

  test('called with no tick, it deletes one page and records nothing past it', async () => {
    const t = harness();
    await seedGateEvents(t, PRUNE_PAGE + 5, OLD);
    const result = await t.mutation(internal.analyticsRollup.pruneGateEvents, {});
    expect(result).toEqual({
      deleted: PRUNE_PAGE,
      cronReport: { worked: true, counts: { deleted: PRUNE_PAGE } },
    });
    await drain(t);
    expect(await count(t, 'bountyGateEvents')).toBe(5);
  });
});

describe('prune client signal events', () => {
  async function seedSignIns(t: T, days: number, presence: number) {
    const who = await seedProfile(t, 'ada');
    await seedMany(t, days, 'signInDays', () => ({ userId: who, day: '2024-01-01', firstAt: 0 }));
    await seedMany(t, presence, 'consolePresence', () => ({ userId: who, seenAt: 1 }));
    return who;
  }

  test('a quiet tick’s chains open its run with everything they deleted, 500 of each a page', async () => {
    const t = harness();
    await seedSignIns(t, 2_100, 2_050);
    await tick(t, SIGNALS);
    // The tick deleted no signal: no run yet.
    expect(await runsOf(t, SIGNALS)).toEqual([]);
    await drain(t);
    const run = await onlyRun(t, SIGNALS);
    expect(run.startedAt).toBeGreaterThanOrEqual(T0);
    // Five pages of sign-in days (the last 100), then the text-length prune's one quiet page — one
    // chain, one after the other, so its quiet page adds to the run the sign-in days opened.
    expect(run.counts).toEqual({
      deleted: 0,
      signInDays: 2_100,
      presence: 2_050,
      textLengths: 0,
      passes: 6,
    });
    expect(run.pendingPass).toBeUndefined();
    expect(await count(t, 'signInDays')).toBe(0);
    expect(await count(t, 'consolePresence')).toBe(0);
    expect(run.outcome).toBe('ok');
  });

  test('a tick that deleted signals writes its run; the chains add to it', async () => {
    const t = harness();
    const who = await seedSignIns(t, SIGN_IN_PRUNE_PAGE + 1, 0);
    await t.run(async (ctx) => {
      for (let i = 0; i < 3; i++) {
        await ctx.db.insert('clientSignalEvents', { userId: who, signal: 'x', createdAt: 0 });
      }
      await recordTextLength(ctx, 'flag_note', 'xxx', T0 - (TEXT_LENGTH_EVENT_KEEP_DAYS + 1) * DAY);
    });
    await tick(t, SIGNALS);
    expect((await onlyRun(t, SIGNALS)).counts).toEqual({ deleted: 3 });
    await drain(t);
    const run = await onlyRun(t, SIGNALS);
    expect(run.counts).toEqual({
      deleted: 3,
      signInDays: SIGN_IN_PRUNE_PAGE + 1,
      presence: 0,
      textLengths: 1,
      passes: 3,
    });
  });

  test('called with no tick, its two prunes run unrecorded, as before', async () => {
    const t = harness();
    await seedSignIns(t, 3, 0);
    await t.mutation(internal.analyticsRollup.pruneClientSignals, {});
    await drain(t);
    expect(await runsOf(t, SIGNALS)).toEqual([]);
    expect(await count(t, 'signInDays')).toBe(0);
  });

  test('the counts are its spec’s', () => {
    expect(ANALYTICS_COUNTS[SIGNALS].keys).toEqual([
      'deleted',
      'signInDays',
      'presence',
      'textLengths',
      'passes',
    ]);
  });
});

describe('sweep water-body coverage', () => {
  test('the head and the middle pages are quiet; the last page opens the tick’s run', async () => {
    const t = harness();
    await seedMany(t, 450, 'waterBodies', () => bodyDoc());
    await t.run((ctx) => ctx.db.insert('waterBodies', bodyDoc({ reviewStatus: 'rejected' })));
    await tick(t, SWEEP);
    expect(await runsOf(t, SWEEP)).toEqual([]);
    const head = await t.run((ctx) =>
      ctx.db
        .query('cronHeartbeats')
        .withIndex('by_job', (q) => q.eq('job', SWEEP))
        .first(),
    );
    await drain(t);
    const run = await onlyRun(t, SWEEP);
    expect(run.startedAt).toBe(head?.lastTickAt);
    expect(run.counts).toEqual({ pages: 2, bodies: 450, metrics: 2 });
    expect(run.outcome).toBe('ok');
  });

  test('a sweep that is one page is its tick’s own run', async () => {
    const t = harness();
    await t.run((ctx) => ctx.db.insert('waterBodies', bodyDoc()));
    await tick(t, SWEEP);
    await drain(t);
    expect((await onlyRun(t, SWEEP)).counts).toEqual({ pages: 1, bodies: 1, metrics: 2 });
  });

  test('the backstop’s partial sweep says so', async () => {
    const t = harness();
    await seedMany(t, 401, 'waterBodies', () => bodyDoc());
    const tickAt = T0 - MINUTE;
    await t.mutation(internal.analyticsRollup.sweepCorpus, {
      page: SWEEP_MAX_PAGES - 1,
      tickAt,
      bodies: 10,
    });
    const run = await onlyRun(t, SWEEP);
    expect(run.startedAt).toBe(tickAt);
    expect(run.counts).toEqual({ pages: SWEEP_MAX_PAGES, bodies: 410, metrics: 2 });
    const lines = await t.run((ctx) =>
      ctx.db
        .query('runEvents')
        .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', run._id))
        .collect(),
    );
    expect(lines.map((l) => [l.kind, l.text])).toEqual([['warn', SWEEP_BACKSTOP_LINE]]);
  });

  test('a continuation scheduled before the record carries no tick and records nothing', async () => {
    const t = harness();
    await seedMany(t, 401, 'waterBodies', () => bodyDoc());
    await t.mutation(internal.analyticsRollup.sweepCorpus, {});
    await drain(t);
    expect(await runsOf(t, SWEEP)).toEqual([]);
    const snap = await t.run((ctx) =>
      ctx.db
        .query('metricSnapshots')
        .withIndex('by_metric_date', (q) =>
          q.eq('metric', 'zoom_band_distribution').eq('date', metricDay(T0)),
        )
        .unique(),
    );
    expect(snap?.scalar).toBe(401);
  });
});

describe('a pass that dies outside its own catch never leaves its run reading OK (D402)', () => {
  const scheduled = (t: T) => t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
  const pendingPasses = async (t: T) =>
    (await scheduled(t)).filter((f) => f.name.includes('prunePass') && f.state.kind === 'pending');
  /** The pass the run owes, killed before it runs (as Convex's limits or a kill would). */
  async function killOwed(t: T, job: string): Promise<Doc<'cronRuns'>> {
    const run = await onlyRun(t, job);
    const owed = run.pendingPass;
    if (owed === undefined) throw new Error('the run owes no pass');
    await t.run((ctx) => ctx.scheduler.cancel(owed));
    return run;
  }

  test('the gate events: the next tick closes the run cut off', async () => {
    const t = harness();
    await seedGateEvents(t, PRUNE_PAGE + 10, OLD);
    await tick(t, GATE);
    const run = await killOwed(t, GATE);
    expect(run.outcome).toBe('ok');
    vi.setSystemTime(T0 + DAY);
    await tick(t, GATE);
    const closed = await t.run((ctx) => ctx.db.get(run._id));
    expect(closed?.outcome).toBe('killed');
    expect(closed?.error).toContain(cutOffReason(1));
    expect(closed?.pendingPass).toBeUndefined();
  });

  test('the client signals’ three prunes run one after another, the run owing one pass at a time', async () => {
    const t = harness();
    const who = await seedProfile(t, 'ada');
    await seedMany(t, SIGN_IN_PRUNE_PAGE + 1, 'signInDays', () => ({
      userId: who,
      day: '2024-01-01',
      firstAt: 0,
    }));
    await t.run(async (ctx) => {
      await ctx.db.insert('clientSignalEvents', { userId: who, signal: 'x', createdAt: 0 });
      await recordTextLength(ctx, 'flag_note', 'xxx', T0 - (TEXT_LENGTH_EVENT_KEEP_DAYS + 1) * DAY);
    });
    await tick(t, SIGNALS);
    // Step the chain one scheduled pass at a time: never two at once, and always the one owed.
    const order: string[] = [];
    for (;;) {
      const pending = await pendingPasses(t);
      expect(pending.length).toBeLessThanOrEqual(1);
      const run = await onlyRun(t, SIGNALS);
      if (pending.length === 0) {
        expect(run.pendingPass).toBeUndefined();
        break;
      }
      const owed = pending[0] as (typeof pending)[number];
      expect(run.pendingPass).toBe(owed._id);
      const args = owed.args[0] as { kind: string; pass: number };
      order.push(`${args.kind} ${args.pass}`);
      vi.runOnlyPendingTimers();
      await t.finishInProgressScheduledFunctions();
    }
    expect(order).toEqual(['signInDays 0', 'signInDays 1', 'textLengths 0']);
    expect((await onlyRun(t, SIGNALS)).counts).toEqual({
      deleted: 1,
      signInDays: SIGN_IN_PRUNE_PAGE + 1,
      presence: 0,
      textLengths: 1,
      passes: 3,
    });
  });

  test('the client signals: a sign-in pass killed, the next tick closes the run cut off', async () => {
    const t = harness();
    const who = await seedProfile(t, 'ada');
    await t.run(async (ctx) => {
      await ctx.db.insert('clientSignalEvents', { userId: who, signal: 'x', createdAt: 0 });
      await ctx.db.insert('signInDays', { userId: who, day: '2024-01-01', firstAt: 0 });
    });
    await tick(t, SIGNALS);
    const run = await killOwed(t, SIGNALS);
    expect(run.counts).toEqual({ deleted: 1 });
    vi.setSystemTime(T0 + DAY);
    await tick(t, SIGNALS);
    const closed = await t.run((ctx) => ctx.db.get(run._id));
    expect(closed?.outcome).toBe('killed');
    expect(closed?.error).toContain(cutOffReason(0));
    expect(cutOffReason(0)).toBe('No word from its first page; closed when the next run began');
  });

  test('a run whose chain finished owes nothing, and the next tick leaves it be', async () => {
    const t = harness();
    await seedGateEvents(t, PRUNE_PAGE + 10, OLD);
    await tick(t, GATE);
    await drain(t);
    const run = await onlyRun(t, GATE);
    expect(run.pendingPass).toBeUndefined();
    vi.setSystemTime(T0 + DAY);
    await tick(t, GATE);
    expect((await t.run((ctx) => ctx.db.get(run._id)))?.outcome).toBe('ok');
  });
});
