/**
 * **The Support lane's hour, under random arrivals** (`lib/supportDigest`). Up to ten tickets at
 * random gaps (none to an hour and a half), each of a random topic — safety among them — some from a
 * seeded person, and every window close run late by a random amount (none to twenty minutes, so past
 * the grace sometimes). Whatever the times:
 *
 * - no two lane emails are less than an hour apart;
 * - every safety ticket from a person is mailed at once, one email each, and no seeded ticket is;
 * - when no close was taken as lost, every other ticket from a person is counted exactly once across
 *   the lane emails (a lost close's held tickets may go uncounted, never counted twice);
 * - when the arrivals stop, the lane ends quiet: no window open, no close pending.
 *
 * The scheduler is driven by hand, as in `supportDigest.test.ts`; the emails themselves are read off
 * the scheduled `broadcastToStaff` jobs, not sent.
 */

import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import { busyUntil } from './lib/dailyThrottle';
import {
  SUPPORT_LANE_KEY,
  SUPPORT_WINDOW_LATE_MS,
  SUPPORT_WINDOW_LOST_LOG,
  SUPPORT_WINDOW_MS,
} from './lib/supportDigest';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const RUNS = 100;
const START = Date.parse('2026-12-14T15:00:00Z');
const MIN = 60_000;
/** The harness steps its clock a millisecond a transaction; a job is due within this of its time. */
const EPS = 500;

const arrival = fc.record({
  gap: fc.integer({ min: 0, max: 90 * MIN }),
  category: fc.constantFrom('bug', 'account', 'safety', 'other'),
  /** About one in five from a seeded person. */
  seeded: fc.integer({ min: 0, max: 9 }).map((n) => n < 2),
});

const scenario = fc.record({
  arrivals: fc.array(arrival, { minLength: 1, maxLength: 10 }),
  /** Each window close's lateness, in the order the closes are scheduled (cycled). */
  late: fc.array(fc.integer({ min: 0, max: SUPPORT_WINDOW_LATE_MS * 2 }), {
    minLength: 1,
    maxLength: 6,
  }),
});

type Scenario = typeof scenario extends fc.Arbitrary<infer S> ? S : never;
type Job = { _id: string; name: string; scheduledTime: number; args: unknown[] };

async function check(s: Scenario) {
  vi.setSystemTime(START);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const t = convexTest(schema, modules);
  const jobs = async () =>
    (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())) as Job[];

  const done = new Set<string>();
  const lateOf = new Map<string, number>();
  const late = (j: Job) => {
    let ms = lateOf.get(j._id);
    if (ms === undefined) {
      ms = s.late[lateOf.size % s.late.length] ?? 0;
      lateOf.set(j._id, ms);
    }
    return ms;
  };
  /** Every window close due by `to`, run at its time plus its lateness, in time order. */
  const runDue = async (to: number) => {
    for (;;) {
      const due = (await jobs())
        .filter((j) => j.name === 'operatorAlerts:closeSupportWindow' && !done.has(j._id))
        .map((j) => ({ j, at: j.scheduledTime + late(j) }))
        .filter(({ at }) => at <= to + EPS)
        .sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      done.add(due.j._id);
      vi.setSystemTime(Math.max(due.at, Date.now()));
      await t.mutation(internal.operatorAlerts.closeSupportWindow, due.j.args[0] as never);
    }
    vi.setSystemTime(Math.max(to, Date.now()));
  };

  let now = START;
  let counted = 0;
  let safety = 0;
  for (const [i, a] of s.arrivals.entries()) {
    now += a.gap;
    await runDue(now);
    const subject = a.seeded ? `seed_inbox_p${i}` : `user_p${i}`;
    await t.withIdentity({ subject }).mutation(api.support.create, {
      category: a.category,
      body: `Ticket ${i}`,
    });
    if (!a.seeded && a.category === 'safety') safety += 1;
    else if (!a.seeded) counted += 1;
  }
  await runDue(now + 10 * SUPPORT_WINDOW_MS);

  const mail = (await jobs())
    .filter((j) => j.name === 'operatorAlerts:broadcastToStaff')
    .map((j) => ({ at: j.scheduledTime, args: j.args[0] as { kind: string; subject: string } }));
  const lane = mail.filter((m) => m.args.kind === 'supportDigest').sort((a, b) => a.at - b.at);
  for (let i = 1; i < lane.length; i++) {
    expect((lane[i]?.at ?? 0) - (lane[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(SUPPORT_WINDOW_MS);
  }
  expect(mail.filter((m) => m.args.kind === 'supportTicket')).toHaveLength(safety);
  const total = lane.reduce((sum, m) => sum + Number.parseInt(m.args.subject, 10), 0);
  const lost = warn.mock.calls.some((c) => c[0] === SUPPORT_WINDOW_LOST_LOG);
  if (lost) expect(total).toBeLessThanOrEqual(counted);
  else expect(total).toBe(counted);
  // The lane ends quiet.
  expect(await t.run((ctx) => busyUntil(ctx, SUPPORT_LANE_KEY))).toBeNull();
  expect(
    (await jobs()).filter((j) => j.name.endsWith('closeSupportWindow') && !done.has(j._id)),
  ).toEqual([]);
  warn.mockRestore();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('no two lane emails within the hour, and every ticket counted once', async () => {
  await fc.assert(fc.asyncProperty(scenario, check), { numRuns: RUNS });
}, 120_000);
