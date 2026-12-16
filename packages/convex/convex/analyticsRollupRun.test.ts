/**
 * **A rollup recorded in full** (B01-8h-1, A2 (a), D399): the six-hourly rollup's tick is
 * one run that owes its links; each link is its own transaction, keeps one row and adds its metrics,
 * scans, caps hit and one line to that run; a link that throws is recorded with its class and the
 * others still write; a link that never reports is settled `unreported` by the next tick, the
 * outcome untouched; a late report is not counted twice; a press is one run; and nothing on a line
 * or a row names a person, a day in a scan's name, or an error's message.
 */

import {
  ANALYTICS_ROLLUP_JOB,
  metricDay,
  ROLLUP_DATED_LINKS,
  ROLLUP_LINK_DOCUMENTS_BOUND,
  ROLLUP_LINK_KINDS,
  ROLLUP_SCANS,
  type RollupLinkKind,
  rollupLinkMetrics,
  rollupUnreportedLine,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { foldNow } from '../test/folds';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  LinkTally,
  linkWork,
  MUTATION_LINKS,
  POINT_LINKS,
  ROLLUP_CAPS,
  rollupDay,
  rollupStartLine,
  WORK_LINKS,
} from './analyticsRollup';
import { R2_METER_ENV } from './lib/r2Meter';
import { LATE_LINK_LINE, rollupLinkLine } from './lib/rollupLinks';
import { recordTextLength } from './lib/textLengths';
import schema from './schema';
import { BODY_CAP, emptyTally, TOTAL_ID_CAP, walkTally } from './seasonReach';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Wednesday 2 December 2026, 12:00 UTC: in season, so the season walk walks. */
const T0 = Date.UTC(2026, 11, 2, 12, 0);
const TODAY = metricDay(T0);
const YESTERDAY = metricDay(T0 - DAY);
const JOB = ANALYTICS_ROLLUP_JOB;
/** The links a tick starts without the R2 token: two days of nine, then eight (D405). */
const LINKS = 2 * ROLLUP_DATED_LINKS.length + POINT_LINKS.length;

const caps = { ...ROLLUP_CAPS };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv(R2_METER_ENV.accountId, undefined as unknown as string);
  vi.stubEnv(R2_METER_ENV.token, undefined as unknown as string);
});
afterEach(() => {
  Object.assign(ROLLUP_CAPS, caps);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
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

async function seedProfile(t: T, subject: string, createdAt = T0 - 400 * DAY) {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Person`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt,
    }),
  );
}

async function seedBody(t: T): Promise<Id<'waterBodies'>> {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Kezar Lake',
      searchText: 'Kezar Lake',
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
    }),
  );
}

/** What every link needs to write all its metrics: a sign-in record and a text length today. */
async function seedRecords(t: T): Promise<Id<'profiles'>> {
  const who = await seedProfile(t, 'ada');
  await t.run(async (ctx) => {
    await ctx.db.insert('signInDays', { userId: who, day: YESTERDAY, firstAt: T0 - DAY });
    await recordTextLength(ctx, 'flag_note', 'x'.repeat(5), T0 - DAY);
    await recordTextLength(ctx, 'flag_note', 'x'.repeat(5), T0);
  });
  return who;
}

const tick = (t: T, trigger?: 'manual') =>
  t.mutation(internal.cronRuns.tickMutation, { job: JOB, ...(trigger ? { trigger } : {}) });
const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const runsOf = (t: T) =>
  t.run((ctx) =>
    ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', JOB))
      .collect(),
  );
const linkRows = (t: T, tickAt?: number) =>
  t.run((ctx) =>
    tickAt === undefined
      ? ctx.db.query('metricRollupLinks').collect()
      : ctx.db
          .query('metricRollupLinks')
          .withIndex('by_tick', (q) => q.eq('tickAt', tickAt))
          .collect(),
  );
const linesOf = (t: T, id: Id<'cronRuns'>) =>
  t.run((ctx) =>
    ctx.db
      .query('runEvents')
      .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', id))
      .collect(),
  );
const sum = (rows: Doc<'metricRollupLinks'>[], key: 'metrics' | 'scans' | 'capsHit') =>
  rows.reduce((n, r) => n + r[key], 0);

async function onlyRun(t: T): Promise<Doc<'cronRuns'>> {
  const runs = await runsOf(t);
  expect(runs).toHaveLength(1);
  return runs[0] as Doc<'cronRuns'>;
}

describe('a tick is one run that owes its links', () => {
  test('the tick reports its links, owes each until the season walk’s clock, and says what it started', async () => {
    const t = harness();
    await tick(t);
    const run = await onlyRun(t);
    expect(run.startedAt).toBe(T0);
    expect(run.counts).toEqual({ links: LINKS });
    expect(run.owed).toBe(LINKS);
    // The season walk's three hours cover every mutation link's hour.
    expect(run.owedUntil).toBe(T0 + 3 * HOUR);
    expect(run.detail).toBe(`Started ${LINKS} links; each reports back as it finishes`);
    expect((await linesOf(t, run._id)).map((l) => l.text)).toEqual([rollupStartLine(LINKS, false)]);
    const pending = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const links = pending.filter((f) => f.name.includes('rollupLink'));
    expect(links).toHaveLength(LINKS);
    for (const f of links) expect((f.args[0] as { tickAt: number }).tickAt).toBe(T0);
  });

  test('every link keeps a row and reports back: the run’s sums are its rows’', async () => {
    const t = harness();
    await seedRecords(t);
    await tick(t);
    await drain(t);
    const run = await onlyRun(t);
    const rows = await linkRows(t, run.startedAt);
    expect(rows).toHaveLength(LINKS);
    expect(rows.every((r) => r.outcome === 'ok')).toBe(true);
    const dated = rows.filter((r) => r.covers !== undefined).map((r) => `${r.link} ${r.covers}`);
    expect(dated.sort()).toEqual(
      ROLLUP_DATED_LINKS.flatMap((l) => [`${l} ${YESTERDAY}`, `${l} ${TODAY}`]).sort(),
    );
    expect(
      rows
        .filter((r) => r.covers === undefined)
        .map((r) => r.link)
        .sort(),
    ).toEqual([...POINT_LINKS].sort());
    expect(run.outcome).toBe('ok');
    expect(run.owed).toBeUndefined();
    expect(run.owedUntil).toBeUndefined();
    expect(run.counts).toEqual({
      links: LINKS,
      linksDone: LINKS,
      metrics: sum(rows, 'metrics'),
      scans: sum(rows, 'scans'),
      capsHit: 0,
    });
    // A day's 13 metrics across its five links, as before the split (D405).
    const dayLinks = ['dayActivity', 'dayGate', 'dayHazards', 'dayFlags', 'daySupport'];
    const day = rows.filter((r) => dayLinks.includes(r.link) && r.covers === TODAY);
    expect(sum(day, 'metrics')).toBe(13);
    expect(day[0]?.keepUntil).toBe(run.startedAt + 30 * DAY);
    // One line from the tick and one from each link, every link's line its own.
    const lines = await linesOf(t, run._id);
    expect(lines).toHaveLength(1 + LINKS);
    const now = Date.now();
    for (const row of rows) {
      const line = rollupLinkLine(
        {
          tickAt: row.tickAt,
          link: row.link,
          ...(row.covers !== undefined ? { covers: row.covers } : {}),
          startedAt: row.startedAt,
          outcome: {
            ok: true,
            tally: {
              metrics: row.metrics,
              scans: row.scans,
              capsHit: row.capsHit,
              fullest: (row.fullest as never) ?? null,
              partial: row.partial as never,
            },
          },
          ...(row.link === 'ledgerMonths' ? { months: 0 } : {}),
        },
        now,
      );
      expect(lines.map((l) => l.text)).toContain(line.text);
    }
  });

  test('a backfill is never recorded as a run', async () => {
    const t = harness();
    await t.mutation(internal.analyticsRollup.backfill, { days: 2 });
    await drain(t);
    expect(await runsOf(t)).toEqual([]);
    expect(await linkRows(t)).toEqual([]);
  });

  test('a rollup called with no tick fans out the unrecorded jobs', async () => {
    const t = harness();
    expect(await t.mutation(internal.analyticsRollup.runRollup, {})).toBeNull();
    await drain(t);
    expect(await runsOf(t)).toEqual([]);
    expect(await linkRows(t)).toEqual([]);
  });
});

describe('each link writes exactly its metrics (core’s METRIC_HOME)', () => {
  const links = MUTATION_LINKS.filter((l) => l !== 'ledgerMonths');
  test.each(links)('%s', async (link) => {
    const t = harness();
    await seedRecords(t);
    const dated = (ROLLUP_DATED_LINKS as readonly string[]).includes(link);
    await t.mutation(internal.analyticsRollup.rollupLink, {
      link,
      ...(dated ? { date: TODAY } : {}),
      tickAt: T0,
    });
    await drain(t);
    const written = await t.run((ctx) => ctx.db.query('metricSnapshots').collect());
    expect([...new Set(written.map((r) => r.metric))].sort()).toEqual(
      [...rollupLinkMetrics(link)].sort(),
    );
    const [row] = await linkRows(t);
    expect(row?.outcome).toBe('ok');
    expect(row?.metrics).toBe(written.length);
  });

  test('the ledger’s months and the R2 read write none, and every kind is a link', async () => {
    expect(rollupLinkMetrics('ledgerMonths')).toEqual([]);
    expect(rollupLinkMetrics('r2Storage')).toEqual([]);
    expect([...MUTATION_LINKS, 'r2Storage'].sort()).toEqual([...ROLLUP_LINK_KINDS].sort());
    expect(Object.keys(linkWork).sort()).toEqual([...WORK_LINKS].sort());
    const t = harness();
    await t.mutation(internal.analyticsRollup.rollupLink, { link: 'ledgerMonths', tickAt: T0 });
    await drain(t);
    expect(await t.run((ctx) => ctx.db.query('metricSnapshots').collect())).toEqual([]);
    const [row] = await linkRows(t);
    expect(row).toMatchObject({ link: 'ledgerMonths', outcome: 'ok', metrics: 0 });
  });

  test('a season walk outside the season’s window records at once, with nothing written', async () => {
    vi.setSystemTime(Date.UTC(2026, 7, 10));
    const t = harness();
    await t.mutation(internal.analyticsRollup.rollupLink, {
      link: 'seasonReach',
      tickAt: Date.now(),
    });
    await drain(t);
    const [row] = await linkRows(t);
    expect(row).toMatchObject({ link: 'seasonReach', outcome: 'ok', metrics: 0, scans: 0 });
  });
});

describe('a link that fails', () => {
  test('is recorded with its class; the run fails (retrying), and the other links still write', async () => {
    const t = harness();
    await seedRecords(t);
    vi.spyOn(linkWork, 'bountyFunnel').mockRejectedValue(new Error('secret words about someone'));
    await tick(t);
    await drain(t);
    const run = await onlyRun(t);
    expect(run.outcome).toBe('failed');
    expect(run.error).toBe('bountyFunnel failed: Error');
    expect(run.counts).toMatchObject({ links: LINKS, linksDone: LINKS - 1, linksFailed: 1 });
    expect(run.owed).toBeUndefined();
    const rows = await linkRows(t, run.startedAt);
    const failed = rows.filter((r) => r.outcome === 'failed');
    expect(failed.map((r) => [r.link, r.errorClass, r.metrics])).toEqual([
      ['bountyFunnel', 'Error', 0],
    ]);
    // Its writes rolled back alone: no activity metric, every other link's written.
    const written = new Set(
      (await t.run((ctx) => ctx.db.query('metricSnapshots').collect())).map((r) => r.metric),
    );
    for (const m of rollupLinkMetrics('bountyFunnel')) expect(written.has(m), m).toBe(false);
    for (const link of [
      'dayActivity',
      'dayGate',
      'distributions',
      'activeContributors',
      'operational',
      'photoOrphans',
      'seasonReach',
    ] as const) {
      for (const m of rollupLinkMetrics(link)) expect(written.has(m), m).toBe(true);
    }
    const texts = (await linesOf(t, run._id)).map((l) => l.text);
    expect(texts).toContain('bountyFunnel failed: Error');
    expect(JSON.stringify([texts, run, rows])).not.toContain('secret words');
  });
});

describe('a link that never reports', () => {
  /** Tick, and cancel `link`'s transaction before it runs: it never reports. */
  async function tickLosing(t: T, link: RollupLinkKind): Promise<Doc<'cronRuns'>> {
    await tick(t);
    await t.run(async (ctx) => {
      const pending = await ctx.db.system.query('_scheduled_functions').collect();
      const lost = pending.find(
        (f) => f.name.includes('rollupLink') && (f.args[0] as { link: string }).link === link,
      );
      if (lost === undefined) throw new Error(`no ${link} link`);
      await ctx.scheduler.cancel(lost._id);
    });
    await drain(t);
    return await onlyRun(t);
  }

  test('the next tick stops waiting: unreported 1, its line, the outcome untouched', async () => {
    const t = harness();
    const first = await tickLosing(t, 'distributions');
    expect(first.owed).toBe(1);
    expect(first.counts?.linksDone).toBe(LINKS - 1);

    // Before its clock, the next tick leaves it waiting.
    vi.setSystemTime(T0 + 3 * HOUR - MINUTE);
    await tick(t);
    expect((await t.run((ctx) => ctx.db.get(first._id)))?.owed).toBe(1);

    vi.setSystemTime(T0 + 3 * HOUR + MINUTE);
    await tick(t);
    const settled = await t.run((ctx) => ctx.db.get(first._id));
    expect(settled?.outcome).toBe('ok');
    expect(settled?.owed).toBeUndefined();
    expect(settled?.counts).toMatchObject({ links: LINKS, linksDone: LINKS - 1, unreported: 1 });
    expect((await linesOf(t, first._id)).map((l) => l.text)).toContain(rollupUnreportedLine(1));
  });

  test('a late report is not counted twice: it takes its unreported back', async () => {
    const t = harness();
    const first = await tickLosing(t, 'operational');
    vi.setSystemTime(T0 + 3 * HOUR + MINUTE);
    await tick(t);
    await t.mutation(internal.analyticsRollup.recordLink, {
      tickAt: first.startedAt,
      link: 'operational',
      startedAt: T0 + 3 * HOUR,
      outcome: {
        ok: true,
        tally: { metrics: 6, scans: 8, capsHit: 0, fullest: null, partial: [] },
      },
    });
    expect(await foldNow(t)).toEqual([{ folded: 1, runs: 1, dropped: 0, late: 1 }]);
    const run = await t.run((ctx) => ctx.db.get(first._id));
    expect(run?.owed).toBeUndefined();
    expect(run?.counts).toMatchObject({ links: LINKS, linksDone: LINKS, unreported: 0 });
    expect((await linesOf(t, first._id)).map((l) => l.text)).toContain(LATE_LINK_LINE);
  });

  test('a record whose tick wrote no run keeps its row and opens none', async () => {
    const t = harness();
    expect(
      await t.mutation(internal.analyticsRollup.recordLink, {
        tickAt: T0,
        link: 'activeContributors',
        startedAt: T0,
        outcome: { ok: false, errorClass: 'Error' },
      }),
    ).toBe(true);
    // The fold finds no run at the tick's start: the report is dropped, and no run is opened.
    expect(await foldNow(t)).toEqual([{ folded: 0, runs: 0, dropped: 1, late: 0 }]);
    expect(await t.run((ctx) => ctx.db.query('cronRunReports').collect())).toEqual([]);
    expect(await runsOf(t)).toEqual([]);
    expect(await linkRows(t)).toHaveLength(1);
  });
});

describe('a capped scan', () => {
  test('is counted on the link’s row and the run: caps hit, its fullest scan, the metrics written short', async () => {
    const t = harness();
    ROLLUP_CAPS.profile = 2;
    for (const who of ['a', 'b', 'c']) await seedProfile(t, who);
    await tick(t);
    await drain(t);
    const run = await onlyRun(t);
    const [row] = (await linkRows(t, run.startedAt)).filter((r) => r.link === 'distributions');
    expect(row).toMatchObject({
      outcome: 'ok',
      // The trust group's four: the profiles' three and the points' composition (D405).
      metrics: 4,
      scans: 2,
      capsHit: 1,
      fullest: { scan: 'profiles', rows: 2, cap: 2 },
    });
    expect([...(row?.partial ?? [])].sort()).toEqual([
      'accounts_total',
      'contradiction_count_hist',
      'reputation_points_hist',
    ]);
    expect(run.counts?.capsHit).toBe(1);
    expect(run.outcome).toBe('ok');
    const line = (await linesOf(t, run._id)).find((l) => l.text.startsWith('distributions'));
    expect(line).toMatchObject({
      kind: 'warn',
      text: 'distributions · 4 metrics · 1 of 2 scans at its cap · fullest profiles 2 of 2 · 3 metrics from a partial scan',
    });
  });

  test('a day count at its cap saves no number and is not partial', async () => {
    const t = harness();
    for (const who of ['a', 'b', 'c']) await seedProfile(t, who, T0 - HOUR);
    const r = await t.run(async (ctx) => {
      const tally = new LinkTally();
      await rollupDay(ctx, TODAY, 2, tally);
      return tally.result();
    });
    expect(r.capsHit).toBe(1);
    expect(r.fullest).toEqual({ scan: 'signups', rows: 2, cap: 2 });
    expect(r.partial).toEqual([]);
    expect(r.metrics).toBe(13);
  });
});

describe('a press', () => {
  test('is one run of its own, recorded the same', async () => {
    const t = harness();
    await tick(t, 'manual');
    await drain(t);
    const run = await onlyRun(t);
    expect(run.trigger).toBe('manual');
    expect(run.counts).toMatchObject({ links: LINKS, linksDone: LINKS });
  });
});

describe('the R2 read is a link while its token is set', () => {
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  test('a reading recorded', async () => {
    vi.stubEnv(R2_METER_ENV.accountId, 'acct');
    vi.stubEnv(R2_METER_ENV.token, 'tok');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        reply({
          data: {
            viewer: {
              accounts: [
                {
                  r2StorageAdaptiveGroups: [
                    {
                      max: { payloadSize: 10, metadataSize: 1 },
                      dimensions: { bucketName: 'b', datetime: '2026-12-02T11:00:00Z' },
                    },
                  ],
                },
              ],
            },
          },
          errors: null,
        }),
      ),
    );
    const t = harness();
    await tick(t);
    await drain(t);
    const run = await onlyRun(t);
    expect(run.counts).toMatchObject({ links: LINKS + 1, linksDone: LINKS + 1 });
    expect((await linesOf(t, run._id)).map((l) => l.text)).toEqual(
      expect.arrayContaining([rollupStartLine(LINKS + 1, true), 'r2Storage · reading recorded']),
    );
  });

  test('a reading refused: the link failed with its plain cause, the run stays OK with an amber line, never the token or the account', async () => {
    vi.stubEnv(R2_METER_ENV.accountId, 'acct-secret');
    vi.stubEnv(R2_METER_ENV.token, 'tok-secret');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply({ errors: [{ message: 'bad token tok-secret' }] }, 403)),
    );
    const t = harness();
    await tick(t);
    await drain(t);
    const run = await onlyRun(t);
    // An outside service's refusal never fails the rollup (the governor's ruling, 2026-12-03).
    expect(run.outcome).toBe('ok');
    expect(run.error).toBeUndefined();
    expect(run.counts).toMatchObject({ links: LINKS + 1, linksDone: LINKS, linksFailed: 1 });
    const [row] = (await linkRows(t, run.startedAt)).filter((r) => r.link === 'r2Storage');
    expect(row).toMatchObject({ outcome: 'failed', errorClass: 'refused (HTTP 403)' });
    const lines = await linesOf(t, run._id);
    expect(
      lines.filter((l) => l.text.startsWith('r2Storage')).map((l) => [l.kind, l.text]),
    ).toEqual([['warn', 'r2Storage · reading not recorded: refused (HTTP 403)']]);
    const texts = lines.map((l) => l.text);
    expect(JSON.stringify([texts, run, row])).not.toMatch(/secret|graphql|https?:/i);
  });
});

describe('counts and kinds only', () => {
  test('no line or row carries a requester, a day in a scan’s name, or an error’s message', async () => {
    const t = harness();
    const who = await seedRecords(t);
    const body = await seedBody(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 3; i++) {
        await ctx.db.insert('bountyGateEvents', {
          waterBodyId: body,
          requesterId: who,
          decision: 'allowed' as const,
          weatherReopened: false,
          createdAt: T0 - HOUR,
        });
      }
    });
    vi.spyOn(linkWork, 'operational').mockRejectedValue(new Error(`no luck for ${who}`));
    await tick(t);
    await drain(t);
    const run = await onlyRun(t);
    const texts = (await linesOf(t, run._id)).map((l) => l.text);
    const rows = await linkRows(t, run.startedAt);
    const all = JSON.stringify([texts, run.detail, run.error, rows]);
    expect(all).not.toContain(who);
    expect(all).not.toContain('no luck');
    for (const r of rows) {
      if (r.fullest !== undefined) expect(ROLLUP_SCANS).toContain(r.fullest.scan);
    }
    for (const text of texts) expect(text).not.toMatch(/fullest \S*\d{4}-\d{2}-\d{2}/);
    // The gate events' scan is named by its kind on its link's line.
    expect(texts.some((x) => x.startsWith(`dayGate ${TODAY} · 5 metrics`))).toBe(true);
  });
});

describe('the record’s sums hold whatever the links do (property)', () => {
  type Fate =
    | { kind: 'ok'; metrics: number }
    | { kind: 'fail' }
    | { kind: 'silent'; late: boolean };
  const fate: fc.Arbitrary<Fate> = fc.oneof(
    fc.record({ kind: fc.constant('ok' as const), metrics: fc.integer({ min: 0, max: 20 }) }),
    fc.record({ kind: fc.constant('fail' as const) }),
    fc.record({ kind: fc.constant('silent' as const), late: fc.boolean() }),
  );
  const kinds: RollupLinkKind[] = [...ROLLUP_DATED_LINKS.flatMap((l) => [l, l]), ...POINT_LINKS];

  test('metrics are the rows’ sum; done + failed + unreported is the links; owed clears exactly when every link is in', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fate, { minLength: LINKS, maxLength: LINKS }), async (fates) => {
        vi.setSystemTime(T0);
        const t = harness();
        await tick(t);
        const [run] = await runsOf(t);
        if (run === undefined) throw new Error('no run');
        const record = (i: number, f: Fate) =>
          t.mutation(internal.analyticsRollup.recordLink, {
            tickAt: run.startedAt,
            link: kinds[i] as RollupLinkKind,
            startedAt: T0,
            outcome:
              f.kind === 'ok'
                ? {
                    ok: true,
                    tally: { metrics: f.metrics, scans: 1, capsHit: 0, fullest: null, partial: [] },
                  }
                : { ok: false, errorClass: 'Error' },
          });
        for (const [i, f] of fates.entries()) if (f.kind !== 'silent') await record(i, f);
        await foldNow(t);
        const silent = fates.filter((f) => f.kind === 'silent').length;
        const before = await t.run((ctx) => ctx.db.get(run._id));
        // Owed is the links still out: cleared exactly when none is.
        expect(before?.owed).toBe(silent === 0 ? undefined : silent);

        vi.setSystemTime(T0 + 3 * HOUR + MINUTE);
        await tick(t);
        for (const [i, f] of fates.entries()) {
          if (f.kind === 'silent' && f.late) await record(i, { kind: 'ok', metrics: 1 });
        }
        await foldNow(t);
        const after = await t.run((ctx) => ctx.db.get(run._id));
        const rows = await linkRows(t, run.startedAt);
        const c = after?.counts ?? {};
        expect(after?.owed).toBeUndefined();
        expect(c.metrics ?? 0).toBe(sum(rows, 'metrics'));
        expect((c.linksDone ?? 0) + (c.linksFailed ?? 0) + (c.unreported ?? 0)).toBe(c.links);
        expect(c.unreported ?? 0).toBe(fates.filter((f) => f.kind === 'silent' && !f.late).length);
        expect(after?.outcome).toBe(fates.some((f) => f.kind === 'fail') ? 'failed' : 'ok');
      }),
      { numRuns: 12 },
    );
  });
});

describe('the season walk as a link’s tally', () => {
  test('at its cap only when a cap filled; a ranking that filled is written short', () => {
    const quiet = emptyTally();
    quiet.capped = ['signedIn', 'firstTimers'];
    expect(walkTally(quiet)).toEqual({
      metrics: 2,
      scans: 1,
      capsHit: 0,
      fullest: null,
      partial: [],
    });
    const full = emptyTally();
    full.sets.contributors = Array.from({ length: 30 }, (_, i) => `p${i}`);
    full.bodies = Object.fromEntries(
      Array.from({ length: BODY_CAP }, (_, i) => [
        `b${i}`,
        { reports: 1, photos: 0, people: [], last: 0 },
      ]),
    );
    full.capped = ['mostReported'];
    expect(walkTally(full)).toEqual({
      metrics: 2,
      scans: 1,
      capsHit: 1,
      fullest: { scan: 'seasonWalk', rows: BODY_CAP, cap: BODY_CAP },
      partial: ['most_reported'],
    });
    const ids = emptyTally();
    ids.sets.posts = Array.from({ length: 30 }, (_, i) => `p${i}`);
    expect(walkTally(ids).fullest).toEqual({ scan: 'seasonWalk', rows: 30, cap: TOTAL_ID_CAP });
  });
});

describe('each link at all its caps stays under half a transaction (D405)', () => {
  /**
   * The most documents each link's capped scans read with every one at its cap (`LinkTally.reads`):
   * before the split the day read some 60,000 (and 5,000 index ranges joining its confirmations'
   * hazards), the operational chunk some 65,000, the activity chunk some 30,000 and the pulse some
   * 25,000 — past Convex's 32,000 or near it.
   */
  const AT_CAPS: Readonly<Record<(typeof WORK_LINKS)[number], number>> = {
    dayActivity: 10_002,
    dayGate: 12_000,
    dayHazards: 15_001,
    dayFlags: 10_000,
    daySupport: 10_000,
    pulse: 15_003,
    pulsePeople: 10_007,
    textLengths: 15_003,
    bounties: 10_002,
    distributions: 15_001,
    activeContributors: 8_006,
    bountyFunnel: 10_000,
    operational: 5_001,
    stripCoverage: 8_000,
    supportQueue: 10_000,
    photoOrphans: 12_000,
  };

  test.each(WORK_LINKS)('%s', async (link) => {
    const t = harness();
    const who = await seedRecords(t);
    // A photo in the orphan count's window, so its reference scans run too; an Inbox that has filed
    // everything, so the support links scan (until then they save no number and read two rows).
    await t.run(async (ctx) => {
      await ctx.db.insert('photos', {
        storageId: 's',
        thumbStorageId: 't',
        uploaderId: who,
        placeOnMap: false,
        moderationStatus: 'visible' as const,
        createdAt: T0 - 2 * DAY,
      });
      await ctx.db.insert('inboxJobRuns', {
        job: 'backfill',
        phase: 'done',
        cursor: null,
        done: true,
        startedAt: T0 - 400 * DAY,
        updatedAt: T0 - 400 * DAY,
      });
    });
    const reads = await t.run(async (ctx) => {
      const tally = new LinkTally();
      await linkWork[link](ctx, TODAY, T0, tally);
      return tally.reads;
    });
    expect(reads).toBe(AT_CAPS[link]);
    expect(reads).toBeLessThanOrEqual(ROLLUP_LINK_DOCUMENTS_BOUND);
  });

  test('a day’s confirmations read at most 2,000 hazards, an index range each', async () => {
    const t = harness();
    const who = await seedProfile(t, 'ada');
    const body = await seedBody(t);
    ROLLUP_CAPS.joins = 2;
    await t.run(async (ctx) => {
      for (let i = 0; i < 3; i++) {
        const hazard = await ctx.db.insert('hazards', {
          waterBodyId: body,
          type: 'pressure_ridge',
          geometryKind: 'point_radius',
          geometry: { type: 'Point', coordinates: [0.5, 0.5] },
          bbox: { minLat: 0.4, minLng: 0.4, maxLat: 0.6, maxLng: 0.6 },
          createdByUserId: who,
          photoIds: [],
          status: 'active',
          moderationStatus: 'visible',
          firstReportedAt: T0 - DAY,
          lastConfirmedAt: T0 - DAY,
          confirmCount: 0,
          goneCount: 0,
          createdAt: T0 - DAY,
        } as never);
        // Two confirmations of each: the second reads no hazard again.
        for (let j = 0; j < 2; j++) {
          await ctx.db.insert('hazardConfirmations', {
            hazardId: hazard,
            userId: who,
            verdict: 'still_there',
            via: 'report_flow',
            createdAt: T0 - HOUR,
          } as never);
        }
      }
    });
    const r = await t.run(async (ctx) => {
      const tally = new LinkTally();
      await linkWork.dayGate(ctx, TODAY, T0, tally);
      return tally.result();
    });
    expect(r.capsHit).toBe(1);
    expect([...r.partial].sort()).toEqual(['hazard_age_at_confirm_h', 'hazard_confirm_outcomes']);
    const outcomes = await t.run((ctx) =>
      ctx.db
        .query('metricSnapshots')
        .withIndex('by_metric_date', (q) =>
          q.eq('metric', 'hazard_confirm_outcomes').eq('date', TODAY),
        )
        .first(),
    );
    // Two hazards joined, both confirmations of each counted; the third hazard's left out.
    expect(outcomes?.meta).toEqual({ 'pressure_ridge:still_there': 4 });
  });
});
