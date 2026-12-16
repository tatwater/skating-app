/**
 * **The day counter sums its runs** (B01-8g-2, D388, N3 (a)): over random sequences of
 * flush ticks, continuations, delivery batches (some never reporting, some reporting after their run
 * stopped waiting), receipt checks, deliveries whose run was never written, and clock moves across a
 * UTC midnight, each `notificationDays` row's counts equal the sums, under core's
 * `NOTIFICATION_DAY_KEYS`, of the counts of the runs whose tick fell on that day. The real functions
 * run; only Expo is stubbed. Kept small for the convex suite's harness.
 */

import { NOTIFICATION_DAY_KEYS, NOTIFICATIONS_FLUSH_JOB } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { dayTotalsOf } from './lib/notificationDays';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Twenty past eleven at night, UTC: a sequence's clock moves cross midnight. */
const T0 = Date.UTC(2026, 11, 2, 23, 20);
const FLUSH = NOTIFICATIONS_FLUSH_JOB;
const DAY_KEYS = new Set<string>(NOTIFICATION_DAY_KEYS);

const PREFS = {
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
  vi.useFakeTimers({ now: T0 });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Expo, answering every message: `ok` tickets, and `ok` receipts for every ticket asked about. */
function stubExpo() {
  let n = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      let data: unknown;
      if (/push\/send/.test(url)) {
        data = (body as unknown[]).map(() => ({ status: 'ok', id: `tk-${n++}` }));
      } else if (/getReceipts/.test(url)) {
        data = Object.fromEntries(
          (body as { ids: string[] }).ids.map((id) => [id, { status: 'ok' }]),
        );
      } else throw new Error(`unstubbed fetch: ${url}`);
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({ data }) } as Response;
    }),
  );
}

type Step =
  | { kind: 'tick'; rows: number }
  | { kind: 'pass'; rows: number; which: number }
  | { kind: 'deliver'; which: number; reports: boolean }
  | { kind: 'receipts'; which: number }
  | { kind: 'orphan' }
  | { kind: 'advance'; minutes: number };

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ kind: fc.constant('tick' as const), rows: fc.integer({ min: 0, max: 3 }) }),
  fc.record({
    kind: fc.constant('pass' as const),
    rows: fc.integer({ min: 0, max: 2 }),
    which: fc.nat(),
  }),
  fc.record({ kind: fc.constant('deliver' as const), which: fc.nat(), reports: fc.boolean() }),
  fc.record({ kind: fc.constant('receipts' as const), which: fc.nat() }),
  fc.record({ kind: fc.constant('orphan' as const) }),
  fc.record({ kind: fc.constant('advance' as const), minutes: fc.integer({ min: 1, max: 40 }) }),
);

interface Seeded {
  fan: Id<'profiles'>;
  lake: Id<'waterBodies'>;
  report: Id<'reports'>;
}

async function seedFan(t: T): Promise<Seeded> {
  return t.run(async (ctx) => {
    const fan = await ctx.db.insert('profiles', {
      clerkUserId: 'fan',
      displayName: 'fan',
      username: 'fan',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: T0 - DAY,
    });
    await ctx.db.insert('pushTokens', {
      userId: fan,
      token: 'ExponentPushToken[fan]',
      platform: 'android' as const,
      createdAt: T0 - DAY,
      lastSeenAt: T0 - DAY,
    });
    const lake = (await ctx.db.insert('waterBodies', {
      name: 'Pond',
      searchText: 'Pond',
      type: 'lakePond',
      source: 'osm',
      dedupStatus: 'clean',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [0, 0],
          ],
        ],
      },
      centroid: { lat: 0.5, lng: 0.5 },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      createdAt: T0 - DAY,
    } as never)) as Id<'waterBodies'>;
    const report = await ctx.db.insert('reports', {
      authorId: fan,
      waterBodyId: lake,
      point: { lat: 0.5, lng: 0.5 },
      skateEndTime: T0 - DAY,
      reportTime: T0 - DAY,
      source: 'native' as const,
      iceTypes: [],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible' as const,
      hazardIdsCreated: [],
      createdAt: T0 - DAY,
      updatedAt: T0 - DAY,
    });
    return { fan, lake, report };
  });
}

/** `rows` favorite rows due now, each under its own key. */
async function queueRows(t: T, { fan, lake, report }: Seeded, rows: number, seq: number) {
  await t.run(async (ctx) => {
    const now = Date.now();
    for (let i = 0; i < rows; i++) {
      await ctx.db.insert('notificationQueue', {
        userId: fan,
        waterBodyId: lake,
        kind: 'favorite',
        type: 'favorite_report',
        coalesceKey: `${fan}:${lake}:favorite:${seq}:${i}`,
        latestReportId: report,
        count: 1,
        flushAfter: now - 1,
        firstDueAt: now - 1,
        createdAt: now - 1,
      });
    }
  });
}

/** Pending scheduled calls to `name`, oldest first; each taken off the table (the model runs it). */
async function take(t: T, name: string, which: number): Promise<never | undefined> {
  return t.run(async (ctx) => {
    const calls = (await ctx.db.system.query('_scheduled_functions').collect()).filter(
      (f) => f.name === name && f.state.kind === 'pending',
    );
    if (calls.length === 0) return undefined;
    const call = calls[which % calls.length];
    if (call === undefined) return undefined;
    await ctx.scheduler.cancel(call._id);
    return call.args[0] as never;
  });
}

/** Cancel every pending flush continuation (the model drives passes itself). */
async function dropContinuations(t: T) {
  await t.run(async (ctx) => {
    for (const f of await ctx.db.system.query('_scheduled_functions').collect()) {
      if (f.name === 'notifications:flushNotificationQueue' && f.state.kind === 'pending') {
        await ctx.scheduler.cancel(f._id);
      }
    }
  });
}

/** Nonzero counts under the day keys. */
function underDayKeys(counts: Readonly<Record<string, number>>): Record<string, number> {
  return Object.fromEntries(Object.entries(counts).filter(([k, n]) => DAY_KEYS.has(k) && n !== 0));
}

/**
 * The property: each day's rows, summed across writers, equal the sums of its day's runs, and no day
 * of runs lacks them.
 */
async function expectDaysSumRuns(t: T) {
  const { runs, rows } = await t.run(async (ctx) => ({
    runs: await ctx.db.query('cronRuns').collect(),
    rows: await ctx.db.query('notificationDays').collect(),
  }));
  const want = new Map<number, Record<string, number>>();
  for (const run of runs) {
    const day = Math.floor(run.startedAt / DAY) * DAY;
    const sum = want.get(day) ?? {};
    for (const [k, n] of Object.entries(run.counts ?? {})) sum[k] = (sum[k] ?? 0) + n;
    want.set(day, sum);
  }
  // One row per day and writer, never two: the writers' rows are what the page sums.
  const keys = rows.map((r) => `${r.day}:${r.writer}`);
  expect(new Set(keys).size).toBe(keys.length);
  const got = new Map(dayTotalsOf(rows).map((d) => [d.day, underDayKeys(d.counts)]));
  const days = new Set([...want.keys(), ...got.keys()]);
  for (const day of days) {
    expect(got.get(day) ?? {}).toEqual(underDayKeys(want.get(day) ?? {}));
  }
}

describe('the day counter', () => {
  test('each day row equals the sums of the counts of the runs whose tick fell on that day', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 9 }), async (steps) => {
        vi.setSystemTime(T0);
        stubExpo();
        const t = harness();
        const seeded = await seedFan(t);
        const { fan } = seeded;
        const ticks: number[] = [];
        let seq = 0;
        for (const s of steps) {
          switch (s.kind) {
            case 'tick': {
              await queueRows(t, seeded, s.rows, seq++);
              const before = Date.now();
              await t.mutation(internal.cronRuns.tickMutation, { job: FLUSH });
              const run = await t.run((ctx) =>
                ctx.db
                  .query('cronRuns')
                  .withIndex('by_job_started', (q) => q.eq('job', FLUSH).gte('startedAt', before))
                  .first(),
              );
              ticks.push(run?.startedAt ?? before);
              await dropContinuations(t);
              break;
            }
            case 'pass': {
              const tickAt = ticks[s.which % Math.max(1, ticks.length)];
              if (tickAt === undefined) break;
              await queueRows(t, seeded, s.rows, seq++);
              await t.mutation(internal.notifications.flushNotificationQueue, {
                cutoff: Date.now(),
                tickAt,
              });
              await dropContinuations(t);
              break;
            }
            case 'deliver': {
              const args = await take(t, 'notificationDelivery:deliverBatch', s.which);
              if (args != null && s.reports) {
                await t.action(internal.notificationDelivery.deliverBatch, args);
              }
              break;
            }
            case 'receipts': {
              const args = await take(t, 'notificationDelivery:checkPushReceipts', s.which);
              if (args != null) {
                await t.action(internal.notificationDelivery.checkPushReceipts, args);
              }
              break;
            }
            case 'orphan': {
              // A batch whose tick's record was lost: nothing may reach a run, or its day.
              const id = await t.run((ctx) =>
                ctx.db.insert('notifications', {
                  userId: fan,
                  type: 'content_flag_resolved',
                  payload: {
                    kind: 'flag_resolved',
                    flagId: 'x',
                    resolution: 'actioned',
                    coalesceKey: `orphan:${seq++}`,
                  },
                  createdAt: Date.now(),
                }),
              );
              await t.action(internal.notificationDelivery.deliverBatch, {
                notificationIds: [id],
                run: { job: FLUSH, tickAt: Date.now() - 30_000 },
              });
              break;
            }
            case 'advance':
              vi.setSystemTime(Date.now() + s.minutes * MINUTE);
              break;
          }
          await expectDaysSumRuns(t);
        }
      }),
      { numRuns: 20 },
    );
  }, 300_000);
});
