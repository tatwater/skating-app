/**
 * **Machinery › Weather's seams** (B01-8c-2, X4): the gates, the vocabulary's rows, and the
 * placeholder reads' shapes. PLACEHOLDER: S6 replaces the read and write tests with the real ones.
 */

import type { FunctionReference } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import { WEATHER_PAGE_JOBS, WEATHER_RUNNABLE } from './cronJobs';
import { MODERATION_ACTIONS, MODERATION_TARGET_TYPES } from './lib/enums';
import { UNDO_POLICY } from './lib/undoPolicy';
import { REPAIR_GAPS_JOB, WEATHER_SEASON_GATED } from './machineryWeather';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const NOW = Date.parse('2026-12-10T12:00:00Z');
const DAY = 86_400_000;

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
};

async function seedPerson(t: T, subject: string, role: 'member' | 'moderator' | 'admin') {
  await t.run((ctx) =>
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
  return t.withIdentity({ subject });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the gates', () => {
  test.each([
    ['runNow', { job: 'refresh nws alerts' }],
    ['repairGapsNow', {}],
  ] as const)('%s is admin-only (machinery.weather)', async (name, args) => {
    const t = harness();
    const mod = await seedPerson(t, 'mod', 'moderator');
    const fn = api.machineryWeather[name] as unknown as FunctionReference<'mutation'>;
    await expect(mod.mutation(fn, args as never)).rejects.toThrow('Requires admin role');
    await expect(t.mutation(fn, args as never)).rejects.toThrow('Not authenticated');
  });

  test.each([
    ['page', { now: NOW }],
    ['meterToday', { now: NOW }],
    ['meterHistory', { now: NOW }],
  ] as const)('%s needs machinery.read', async (name, args) => {
    const t = harness();
    const mod = await seedPerson(t, 'mod', 'moderator');
    const fn = api.machineryWeather[name] as unknown as FunctionReference<'query'>;
    await expect(mod.query(fn, args as never)).rejects.toThrow();
    await expect(t.query(fn, args as never)).rejects.toThrow('Not authenticated');
  });

  test('runNow takes only the runnable crons: the walk and the watch are refused by its validator', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    for (const job of WEATHER_PAGE_JOBS.filter(
      (j) => !(WEATHER_RUNNABLE as readonly string[]).includes(j),
    )) {
      await expect(admin.mutation(api.machineryWeather.runNow, { job } as never)).rejects.toThrow(
        /Validator|validator|union/,
      );
    }
  });
});

describe('the vocabulary', () => {
  test('run_cron on cronJob is a verb and a target, with no undo and its reason', () => {
    expect(MODERATION_ACTIONS).toContain('run_cron');
    expect(MODERATION_TARGET_TYPES).toContain('cronJob');
    const rule = UNDO_POLICY.run_cron;
    expect(rule.capability).toBe('machinery.weather');
    expect(rule.takesAway()).toBe(false);
    expect(rule.undo.kind).toBe('none');
    expect(rule.undo.kind === 'none' && rule.undo.why.length > 0).toBe(true);
  });

  test('the gated crons and the repair are runnable crons', () => {
    for (const job of WEATHER_SEASON_GATED) expect(WEATHER_RUNNABLE).toContain(job);
    expect(WEATHER_SEASON_GATED).toContain(REPAIR_GAPS_JOB);
  });
});

describe('PLACEHOLDER: the reads answer empty, the writes refuse', () => {
  test('page, meterToday and meterHistory answer their contract shapes, empty', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    expect(await admin.query(api.machineryWeather.page, { now: NOW })).toEqual({
      crons: [],
      gate: { open: false, season: '', opensOn: null, closesOn: null },
      registry: {
        filter: { cells: null, completedAt: null },
        browse: { cells: null, completedAt: null },
      },
      alerts: { active: 0, states: [], newestFetchedAt: null },
      failing: [],
      dueToday: null,
    });
    const today = await admin.query(api.machineryWeather.meterToday, { now: NOW });
    expect(today).toEqual({ utcDayMs: Math.floor(NOW / DAY) * DAY, calls: 0, weighted: 0 });
    expect(await admin.query(api.machineryWeather.meterHistory, {})).toEqual({
      yesterday: null,
      peak7: null,
      days: [],
    });
  });

  test('the writes pass their gate, then refuse in words', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await expect(
      admin.mutation(api.machineryWeather.runNow, { job: 'refresh nws alerts' }),
    ).rejects.toThrow('isn’t ready yet');
    await expect(admin.mutation(api.machineryWeather.repairGapsNow, {})).rejects.toThrow(
      'isn’t ready yet',
    );
  });
});
