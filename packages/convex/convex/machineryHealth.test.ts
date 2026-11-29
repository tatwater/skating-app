/**
 * Machinery › Health (B01-8e, D356–D358): the gates and the contract shapes.
 *
 * PLACEHOLDER: the seams' stubs only. The server slice replaces the shape tests with the real reads'
 * (the rule agreeing with the cards at one `now`, the bounds under the harness, every refusal).
 */

import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import { HEALTH_RUNNABLE } from './cronJobs';
import { meterOrs, ORS_PROVIDER } from './lib/apiMeter';
import { RUN_NOW_NOT_BUILT } from './machineryHealth';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const DAY = 86_400_000;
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
};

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
    await expect(
      admin.mutation(api.machineryHealth.runNow, {
        job: 'prune cron records' as (typeof HEALTH_RUNNABLE)[number],
      }),
    ).rejects.toThrow();
    expect(HEALTH_RUNNABLE).toHaveLength(6);
  });
});

// PLACEHOLDER: the stubs' contract shapes; the server slice replaces these with the real reads' tests.
describe('the seams’ contract shapes', () => {
  test('answer empty: no crons, no days, nothing metered', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    expect(await admin.query(api.machineryHealth.summary, { now: T0 })).toEqual({
      answeredAt: T0,
      crons: [],
      running: [],
      counts: { needsHand: 0, retrying: 0 },
    });
    expect(await admin.query(api.machineryHealth.week, { day: TODAY })).toEqual({
      days: [],
      today: { day: TODAY, red: 0, amber: 0, jobs: [], local: { failed: 0, stalled: 0 } },
      rolledUpThrough: null,
    });
    expect(await admin.query(api.machineryHealth.meters, { day: TODAY })).toEqual({
      ors: { today: 0, history: [] },
      fly: { season: null, machineMinutes: null },
    });
  });

  test('Run now refuses until it is built, writing nothing', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    for (const job of HEALTH_RUNNABLE) {
      await expect(admin.mutation(api.machineryHealth.runNow, { job })).rejects.toThrow(
        RUN_NOW_NOT_BUILT,
      );
    }
    expect(await t.run((ctx) => ctx.db.query('moderationActions').collect())).toEqual([]);
  });
});

// PLACEHOLDER: the ORS meter's seam records nothing until the server slice builds it.
test('the ORS meter seam is named and records nothing yet', async () => {
  expect(ORS_PROVIDER).toBe('ors');
  await expect(meterOrs({} as never)).resolves.toBeUndefined();
});
