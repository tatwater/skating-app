/**
 * **Machinery › Analytics' reads** (B01-8h-1, D398): `catalog`, `trend` and `links` —
 * gated to admins, bounded, and answering counts and kinds only (never a `meta` key, a body's id or
 * name, a person, or an error's message).
 */

import {
  ANALYTICS_ROLLUP_JOB,
  METRIC_KEYS,
  METRIC_TREND_DAYS,
  type MetricKey,
  metricDay,
  ROLLUP_DATED_LINKS,
  type RollupLinkKind,
  rollupLinkMetrics,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { POINT_LINKS } from './analyticsRollup';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { LINKS_READ } from './machineryAnalytics';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Thursday 3 December 2026, mid-afternoon UTC. */
const T0 = Date.UTC(2026, 11, 3, 14, 20);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

async function seedPerson(t: T, subject: string, role: 'member' | 'moderator' | 'admin') {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject });
}

type Snapshot = Omit<Doc<'metricSnapshots'>, '_id' | '_creationTime' | 'metric' | 'date'>;

async function seedMetric(t: T, metric: MetricKey, date: string, row: Partial<Snapshot> = {}) {
  await t.run((ctx) =>
    ctx.db.insert('metricSnapshots', { metric, date, updatedAt: T0 - HOUR, ...row }),
  );
}

async function seedRun(t: T, startedAt: number) {
  await t.run((ctx) =>
    ctx.db.insert('cronRuns', {
      job: ANALYTICS_ROLLUP_JOB,
      startedAt,
      finishedAt: startedAt + 1_000,
      outcome: 'ok',
      trigger: 'cron',
      keepUntil: startedAt + 30 * DAY,
    }),
  );
}

async function seedLink(
  t: T,
  tickAt: number,
  link: RollupLinkKind,
  extra: Partial<Omit<Doc<'metricRollupLinks'>, '_id' | '_creationTime'>> = {},
) {
  await t.run((ctx) =>
    ctx.db.insert('metricRollupLinks', {
      tickAt,
      link,
      outcome: 'ok',
      metrics: 1,
      scans: 1,
      capsHit: 0,
      partial: [],
      startedAt: tickAt + 10,
      finishedAt: tickAt + 20,
      keepUntil: tickAt + 30 * DAY,
      ...extra,
    }),
  );
}

const TODAY = metricDay(T0);
const YESTERDAY = metricDay(T0 - DAY);

describe('the gate', () => {
  test('every read is admin-only: a moderator, a member and a signed-out caller are refused', async () => {
    const t = harness();
    const calls = (who: { query: T['query'] }) => [
      who.query(api.machineryAnalytics.catalog, {}),
      who.query(api.machineryAnalytics.trend, { metric: 'signups', day: T0 }),
      who.query(api.machineryAnalytics.links, { startedAt: T0 }),
    ];
    for (const role of ['moderator', 'member'] as const) {
      const who = await seedPerson(t, role, role);
      for (const call of calls(who)) await expect(call).rejects.toThrow();
    }
    for (const call of calls(t)) await expect(call).rejects.toThrow();
    const admin = await seedPerson(t, 'admin', 'admin');
    for (const call of calls(admin)) await expect(call).resolves.toBeDefined();
  });
});

describe('catalog', () => {
  test('before anything is written: every metric in core order, all nulls, no rollup, no coverage', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const out = await admin.query(api.machineryAnalytics.catalog, {});
    expect(out.metrics.map((m) => m.metric)).toEqual(METRIC_KEYS);
    for (const m of out.metrics) {
      expect(m).toEqual({ metric: m.metric, date: null, updatedAt: null, digest: null });
    }
    expect(out.lastRollup).toBeNull();
    expect(out.coverage).toEqual({ date: null, bodies: null, states: null });
  });

  test('a metric reads its newest UTC day; a never-written one stays null', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedMetric(t, 'signups', YESTERDAY, { scalar: 3, updatedAt: T0 - DAY });
    await seedMetric(t, 'signups', TODAY, { scalar: 7, updatedAt: T0 - HOUR });
    await seedMetric(t, 'signups', metricDay(T0 - 5 * DAY), {
      scalar: 99,
      updatedAt: T0 - 5 * DAY,
    });
    const out = await admin.query(api.machineryAnalytics.catalog, {});
    const of = (k: MetricKey) => out.metrics.find((m) => m.metric === k);
    expect(of('signups')).toEqual({
      metric: 'signups',
      date: TODAY,
      updatedAt: T0 - HOUR,
      digest: { scalar: 7, total: null, parts: 0, capped: false, notRecorded: false },
    });
    expect(of('reports_created')).toEqual({
      metric: 'reports_created',
      date: null,
      updatedAt: null,
      digest: null,
    });
  });

  test('a pulse count saved with no number is notRecorded; accounts_total at its floor is capped', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedMetric(t, 'comments_created', TODAY, { meta: { capped: true } });
    await seedMetric(t, 'accounts_total', TODAY, { scalar: 5_000, meta: { capped: true } });
    const out = await admin.query(api.machineryAnalytics.catalog, {});
    const of = (k: MetricKey) => out.metrics.find((m) => m.metric === k)?.digest;
    expect(of('comments_created')).toEqual({
      scalar: null,
      total: null,
      parts: 0,
      capped: true,
      notRecorded: true,
    });
    expect(of('accounts_total')).toEqual({
      scalar: 5_000,
      total: null,
      parts: 0,
      capped: true,
      notRecorded: false,
    });
  });

  test('counts only: a body’s id and name, a state, a meta key never reach the answer', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const bodyId = 'jd7secretbodyid0000000000000000';
    await seedMetric(t, 'most_reported', TODAY, {
      meta: {
        season: 2026,
        through: TODAY,
        rows: [
          { bodyId, name: 'Lake Mascoma', reports: 9, photos: 2, people: 4, lastReportAt: T0 },
        ],
        capped: false,
      },
    });
    await seedMetric(t, 'flag_dispositions', TODAY, {
      meta: { 'Lake Mascoma': 3, dismissed: 2 },
    });
    await seedMetric(t, 'state_coverage', TODAY, {
      meta: { 'NH:bodies': 10, 'VT:bodies': 5, 'unknown:bodies': 1, 'NH:reports': 4 },
    });
    const out = await admin.query(api.machineryAnalytics.catalog, {});
    const json = JSON.stringify(out);
    for (const secret of [bodyId, 'Lake Mascoma', 'dismissed', 'NH', 'VT', 'bodies:', 'through']) {
      expect(json).not.toContain(secret);
    }
    expect(out.metrics.find((m) => m.metric === 'flag_dispositions')?.digest).toMatchObject({
      total: 5,
      parts: 2,
    });
    // Bodies and reports are never added into one number: the coverage record has no total.
    expect(out.metrics.find((m) => m.metric === 'state_coverage')?.digest).toMatchObject({
      total: null,
      parts: 4,
    });
  });

  test('coverage: the bands’ total, and the listed states counted (not named, unknown left out)', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const sweptOn = metricDay(T0 - 3 * DAY);
    await seedMetric(t, 'zoom_band_distribution', sweptOn, {
      scalar: 24_953,
      meta: { z6: 120, z8: 24_833 },
    });
    await seedMetric(t, 'state_coverage', sweptOn, {
      meta: { 'NH:bodies': 10, 'VT:bodies': 5, 'unknown:bodies': 1, 'NH:reports': 4 },
    });
    const out = await admin.query(api.machineryAnalytics.catalog, {});
    expect(out.coverage).toEqual({ date: sweptOn, bodies: 24_953, states: 2 });
  });

  test('the newest run’s links only, an unknown key in a link’s partial dropped', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const older = T0 - 6 * HOUR;
    const newest = T0 - HOUR;
    await seedRun(t, older);
    await seedRun(t, newest);
    await seedLink(t, older, 'activeContributors');
    await seedLink(t, newest, 'pulse', {
      covers: TODAY,
      partial: ['comments_created', 'retired_metric'],
      capsHit: 1,
      fullest: { scan: 'comments', rows: 5_000, cap: 5_000 },
    });
    await seedLink(t, newest, 'dayActivity', {
      covers: TODAY,
      outcome: 'failed',
      errorClass: 'readLimit',
      metrics: 0,
    });
    await seedLink(t, newest, 'dayActivity', { covers: YESTERDAY });
    const out = await admin.query(api.machineryAnalytics.catalog, {});
    expect(out.lastRollup?.startedAt).toBe(newest);
    expect(out.lastRollup?.more).toBe(false);
    expect(out.lastRollup?.links.map((l) => [l.link, l.covers])).toEqual([
      ['dayActivity', YESTERDAY],
      ['dayActivity', TODAY],
      ['pulse', TODAY],
    ]);
    expect(out.lastRollup?.links[1]).toMatchObject({ outcome: 'failed', errorClass: 'readLimit' });
    expect(out.lastRollup?.links[2]).toEqual({
      link: 'pulse',
      covers: TODAY,
      outcome: 'ok',
      errorClass: null,
      metrics: 1,
      scans: 1,
      capsHit: 1,
      fullest: { scan: 'comments', rows: 5_000, cap: 5_000 },
      partial: ['comments_created'],
      startedAt: newest + 10,
      finishedAt: newest + 20,
    });
  });

  test('a run with more rows than LINKS_READ says so', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedRun(t, T0 - HOUR);
    for (let i = 0; i <= LINKS_READ; i++) await seedLink(t, T0 - HOUR, 'dayActivity');
    const out = await admin.query(api.machineryAnalytics.catalog, {});
    expect(out.lastRollup?.links).toHaveLength(LINKS_READ);
    expect(out.lastRollup?.more).toBe(true);
  });
});

describe('trend', () => {
  test('exactly the 14 UTC days ending with the asked day, oldest first', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    // Fifteen days before through the day after: the two ends are out.
    for (let i = -1; i <= METRIC_TREND_DAYS; i++) {
      await seedMetric(t, 'hazards_created', metricDay(T0 - i * DAY), { scalar: i });
    }
    await seedMetric(t, 'signups', TODAY, { scalar: 1 });
    const out = await admin.query(api.machineryAnalytics.trend, {
      metric: 'hazards_created',
      day: T0,
    });
    expect(out.metric).toBe('hazards_created');
    expect(out.days.map((d) => d.date)).toEqual(
      Array.from({ length: METRIC_TREND_DAYS }, (_, i) =>
        metricDay(T0 - (METRIC_TREND_DAYS - 1 - i) * DAY),
      ),
    );
    expect(out.days[0]?.digest.scalar).toBe(METRIC_TREND_DAYS - 1);
    expect(out.days.at(-1)?.digest.scalar).toBe(0);
  });

  test('the window is the UTC day: late on a day still reads that day, never the next', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const lateToday = Date.UTC(2026, 11, 3, 23, 59);
    await seedMetric(t, 'signups', '2026-12-04', { scalar: 1 });
    await seedMetric(t, 'signups', '2026-12-03', { scalar: 2 });
    await seedMetric(t, 'signups', '2026-11-20', { scalar: 3 });
    await seedMetric(t, 'signups', '2026-11-19', { scalar: 4 });
    const out = await admin.query(api.machineryAnalytics.trend, {
      metric: 'signups',
      day: lateToday,
    });
    expect(out.days.map((d) => d.date)).toEqual(['2026-11-20', '2026-12-03']);
  });

  test('a day no date can hold is refused', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await expect(
      admin.query(api.machineryAnalytics.trend, { metric: 'signups', day: 1e20 }),
    ).rejects.toThrow(/not a date/);
  });
});

describe('links', () => {
  test('one run’s rows, never a neighbor’s, in core’s link order', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const run = T0 - HOUR;
    await seedLink(t, run, 'r2Storage', { metrics: 0 });
    await seedLink(t, run, 'textLengths', { covers: TODAY });
    await seedLink(t, run, 'dayActivity', { covers: TODAY });
    await seedLink(t, run - 1, 'activeContributors');
    await seedLink(t, run + 1, 'operational');
    const out = await admin.query(api.machineryAnalytics.links, { startedAt: run });
    expect(out.startedAt).toBe(run);
    expect(out.more).toBe(false);
    expect(out.links.map((l) => l.link)).toEqual(['dayActivity', 'textLengths', 'r2Storage']);
  });

  test('an unknown run is empty', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    expect(await admin.query(api.machineryAnalytics.links, { startedAt: 42 })).toEqual({
      startedAt: 42,
      links: [],
      more: false,
    });
  });
});

describe('a real rollup, read back', () => {
  test('a tick’s links as the record wrote them reach catalog and links, every one in order', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await t.mutation(internal.cronRuns.tickMutation, { job: ANALYTICS_ROLLUP_JOB });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const run = await t.run((ctx) =>
      ctx.db
        .query('cronRuns')
        .withIndex('by_job_started', (q) => q.eq('job', ANALYTICS_ROLLUP_JOB))
        .first(),
    );
    if (run === null) throw new Error('no run');
    const out = await admin.query(api.machineryAnalytics.catalog, {});
    const read = await admin.query(api.machineryAnalytics.links, { startedAt: run.startedAt });
    expect(out.lastRollup).toEqual(read);
    expect(read.more).toBe(false);
    // Every link the tick started (no R2 token here), each read back once, in core's order.
    const links = read.links.map((l) => `${l.link}${l.covers === null ? '' : ` ${l.covers}`}`);
    expect(links).toEqual([
      ...ROLLUP_DATED_LINKS.flatMap((l) => [`${l} ${YESTERDAY}`, `${l} ${TODAY}`]),
      ...POINT_LINKS,
    ]);
    expect(read.links.length).toBe(run.counts?.links);
    expect(read.links.reduce((n, l) => n + l.metrics, 0)).toBe(run.counts?.metrics);
    expect(read.links.every((l) => l.outcome === 'ok' && l.errorClass === null)).toBe(true);
    // The metrics the links wrote are the catalog's newest rows.
    const written = new Set(out.metrics.filter((m) => m.date !== null).map((m) => m.metric));
    for (const l of ROLLUP_DATED_LINKS.filter((k) => k !== 'textLengths')) {
      for (const m of rollupLinkMetrics(l)) {
        if (m === 'signed_in') continue; // no sign-in record yet: never written
        expect(written.has(m), m).toBe(true);
      }
    }
  });
});
