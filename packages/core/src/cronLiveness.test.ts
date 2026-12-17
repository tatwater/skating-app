/**
 * The cron liveness rule. Mutation-checked: each mutation of `cronLiveness.ts` below was run and
 * seen to fail the tests named, then the source restored —
 *
 *  - **M1** the quiet's clamp dropped (`now − lastTickAt`): *a clock behind the server*;
 *  - **M2** late at `≥ 2E`: *reads an interval job at exactly 2E and 10E*, the sparse by-hand test;
 *    the factor 1 instead: those and *a sparse job's hour of quiet is never late*;
 *  - **M3** the quiet floor ignored: both sparse tests;
 *  - **M4** killed at the bare action limit (no minute's slack): *running inside the action limit*;
 *  - **M5** no early-stamp slack in `nextAt`, or a due time equal to the stamp kept (`<` for `<=`):
 *    *a tick stamped a moment before its minute*;
 *  - **M6** the fixed grace uncapped (a twelfth of a day, two hours): the daily and weekly tests;
 *  - **M7** failed checked before late: *a failed or killed last tick inside the window* and
 *    *never late inside 2E*.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CONVEX_ACTION_LIMIT_MS,
  CONVEX_NODE_ACTION_LIMIT_MS,
  CRON_EARLY_TICK_SLACK_MS,
  CRON_KILLED_AFTER_MS,
  CRON_SPARSE_QUIET_FLOOR_MS,
  type CronLiveness,
  type CronLivenessInput,
  type CronOutcome,
  type CronSchedule,
  cronLiveness,
  cronNextDueAt,
  cronOverdueAt,
  cronQuietFloorMs,
  cronSchedulePeriodMs,
  sixHourlyTimes,
} from './cronLiveness';
import { RUN_LATE_FACTOR, RUN_STALLED_FACTOR } from './runLiveness';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Friday 27 November 2026, 14:00 UTC. */
const NOW = Date.UTC(2026, 10, 27, 14, 0);

const PUMP: CronSchedule = { every: 3 * MINUTE };
const POLL: CronSchedule = { every: 6 * HOUR };
const WATCH: CronSchedule = { daily: { hourUTC: 11, minuteUTC: 30 } };
const WEEKLY: CronSchedule = { weekly: { dayOfWeek: 1, hourUTC: 9, minuteUTC: 15 } };
const SIX: CronSchedule = { sixHourly: { hourUTC: 2, minuteUTC: 5 } };

/** The ladder over time, best first: what a clock moving forward may only climb. */
const LADDER: Record<CronLiveness['state'], number> = {
  notRunHere: 0,
  never: 0,
  running: 0,
  ok: 0,
  failed: 0,
  killed: 1,
  late: 1,
  stalled: 2,
};

/** A verdict's rung: a never-ticked cron past its first due time climbs as a late one does (Ma157). */
const rung = (v: CronLiveness): number =>
  v.state === 'never' && v.overdue != null ? LADDER[v.overdue] : LADDER[v.state];

const schedule: fc.Arbitrary<CronSchedule> = fc.oneof(
  fc.integer({ min: 1, max: 7 * 24 * 60 }).map((m) => ({ every: m * MINUTE })),
  fc
    .record({
      hourUTC: fc.integer({ min: 0, max: 23 }),
      minuteUTC: fc.integer({ min: 0, max: 59 }),
    })
    .map((daily) => ({ daily })),
  fc
    .record({
      hourUTC: fc.integer({ min: 0, max: 5 }),
      minuteUTC: fc.integer({ min: 0, max: 59 }),
    })
    .map((sixHourly) => ({ sixHourly })),
  fc
    .record({
      dayOfWeek: fc.integer({ min: 0, max: 6 }),
      hourUTC: fc.integer({ min: 0, max: 23 }),
      minuteUTC: fc.integer({ min: 0, max: 59 }),
    })
    .map((weekly) => ({ weekly })),
);
const outcome = fc.constantFrom<CronOutcome>('ok', 'worked', 'failed', 'killed');
const instant = fc.integer({ min: Date.UTC(2024, 0, 1), max: Date.UTC(2032, 0, 1) });
const floor = fc.constantFrom(0, CRON_SPARSE_QUIET_FLOOR_MS);
const ticked: fc.Arbitrary<CronLivenessInput> = fc.record({
  lastTickAt: instant,
  lastOutcome: outcome,
  quietFloorMs: floor,
});
const span = fc.integer({ min: 0, max: 400 * DAY });

describe('cronLiveness, by hand', () => {
  it('reads an interval job at exactly 2E and 10E', () => {
    const at = (q: number) => cronLiveness({ lastTickAt: NOW - q, lastOutcome: 'ok' }, PUMP, NOW);
    const E = 3 * MINUTE;
    expect(at(0).state).toBe('ok');
    expect(at(RUN_LATE_FACTOR * E).state).toBe('ok');
    expect(at(RUN_LATE_FACTOR * E + 1).state).toBe('late');
    expect(at(RUN_STALLED_FACTOR * E).state).toBe('late');
    expect(at(RUN_STALLED_FACTOR * E + 1).state).toBe('stalled');
    expect(at(7 * MINUTE)).toEqual({
      state: 'late',
      lastTickAt: NOW - 7 * MINUTE,
      quietMs: 7 * MINUTE,
      expectedMs: E,
      nextAt: null,
    });
  });

  it('never without a tick; a failed or killed last tick inside the window is failed', () => {
    expect(cronLiveness({}, POLL, NOW)).toEqual({ state: 'never' });
    expect(cronLiveness({ lastOutcome: 'ok' }, POLL, NOW)).toEqual({ state: 'never' });
    expect(cronLiveness({ lastTickAt: Number.NaN }, POLL, NOW)).toEqual({ state: 'never' });
    for (const o of ['failed', 'killed'] as const) {
      expect(cronLiveness({ lastTickAt: NOW - HOUR, lastOutcome: o }, POLL, NOW).state).toBe(
        'failed',
      );
    }
    for (const o of ['ok', 'worked'] as const) {
      expect(cronLiveness({ lastTickAt: NOW - HOUR, lastOutcome: o }, POLL, NOW).state).toBe('ok');
    }
    // Silence outranks the last outcome: a failed tick then twelve hours of nothing is late.
    expect(
      cronLiveness({ lastTickAt: NOW - 13 * HOUR, lastOutcome: 'failed' }, POLL, NOW).state,
    ).toBe('late');
  });

  it('holds the limits measured on dev (Ma27, 2026-12-17), not the docs’ 10 minutes', () => {
    expect(CONVEX_ACTION_LIMIT_MS).toBe(30 * MINUTE);
    expect(CONVEX_NODE_ACTION_LIMIT_MS).toBe(25 * MINUTE);
  });

  it('running inside the action limit and its minute of slack, killed past it', () => {
    const since = NOW - CRON_KILLED_AFTER_MS;
    expect(cronLiveness({ runningSince: since }, PUMP, NOW)).toEqual({ state: 'running', since });
    expect(cronLiveness({ runningSince: since - 1 }, PUMP, NOW)).toEqual({
      state: 'killed',
      since: since - 1,
    });
    expect(CRON_KILLED_AFTER_MS).toBe(31 * MINUTE);
    // A live action may run the measured 30 minutes: never killed inside them, nor the minute after.
    for (const d of [10 * MINUTE + 1, 29 * MINUTE, 30 * MINUTE, 31 * MINUTE]) {
      expect(cronLiveness({ runningSince: NOW - d }, PUMP, NOW).state).toBe('running');
    }
    // A begin after the last tick is the run; one older than it was never cleared, so isn't.
    const hb = { lastTickAt: NOW - 2 * MINUTE, lastOutcome: 'ok' as const };
    expect(cronLiveness({ ...hb, runningSince: NOW - MINUTE }, PUMP, NOW).state).toBe('running');
    expect(cronLiveness({ ...hb, runningSince: NOW - 2 * MINUTE }, PUMP, NOW).state).toBe(
      'running',
    );
    expect(cronLiveness({ ...hb, runningSince: NOW - HOUR }, PUMP, NOW).state).toBe('ok');
  });

  it('a daily job is late an hour after it was due, not two days on; its next time is shown', () => {
    const lastTickAt = Date.UTC(2026, 10, 26, 11, 30, 4);
    const due = Date.UTC(2026, 10, 27, 11, 30);
    const at = (now: number) => cronLiveness({ lastTickAt, lastOutcome: 'ok' }, WATCH, now);
    expect(at(due)).toMatchObject({ state: 'ok', nextAt: due, expectedMs: DAY });
    expect(at(due + HOUR).state).toBe('ok');
    expect(at(due + HOUR + 1).state).toBe('late');
    expect(at(lastTickAt + 10 * DAY + 1).state).toBe('stalled');
  });

  it('a weekly job: its next Monday, and late an hour past it', () => {
    // Monday 23 November 2026, 09:15 UTC.
    const lastTickAt = Date.UTC(2026, 10, 23, 9, 15);
    const due = Date.UTC(2026, 10, 30, 9, 15);
    const at = (now: number) => cronLiveness({ lastTickAt, lastOutcome: 'ok' }, WEEKLY, now);
    expect(at(NOW)).toMatchObject({ state: 'ok', nextAt: due, expectedMs: 7 * DAY });
    expect(at(due + HOUR).state).toBe('ok');
    expect(at(due + HOUR + 1).state).toBe('late');
    // From a Thursday: the coming Monday.
    expect(cronNextDueAt(WEEKLY, NOW)).toBe(due);
  });

  it('a tick stamped a moment before its minute is that minute’s run', () => {
    const due = Date.UTC(2026, 10, 27, 11, 30);
    expect(cronNextDueAt(WATCH, due - 1)).toBe(due + DAY);
    expect(cronNextDueAt(WATCH, due - CRON_EARLY_TICK_SLACK_MS)).toBe(due + DAY);
    // A press well before it (a manual run at 11:00) leaves today's due time owed.
    expect(cronNextDueAt(WATCH, due - 30 * MINUTE)).toBe(due);
    expect(cronNextDueAt(PUMP, due)).toBeNull();
  });

  it('a sparse job’s hour-old quiet tick is on time; two hours of silence is late', () => {
    const floor = cronQuietFloorMs('sparse');
    const minutely: CronSchedule = { every: MINUTE };
    const at = (q: number) =>
      cronLiveness({ lastTickAt: NOW - q, lastOutcome: 'ok', quietFloorMs: floor }, minutely, NOW);
    expect(at(HOUR + MINUTE)).toMatchObject({ state: 'ok', expectedMs: HOUR });
    expect(at(2 * HOUR).state).toBe('ok');
    expect(at(2 * HOUR + 1).state).toBe('late');
    expect(at(10 * HOUR + 1).state).toBe('stalled');
    // The same job recorded every tick is late after two minutes.
    expect(cronLiveness({ lastTickAt: NOW - 3 * MINUTE }, minutely, NOW).state).toBe('late');
    // A failure is recorded as it happens, so it reads at once.
    expect(
      cronLiveness(
        { lastTickAt: NOW - MINUTE, lastOutcome: 'failed', quietFloorMs: floor },
        minutely,
        NOW,
      ).state,
    ).toBe('failed');
    expect(cronQuietFloorMs('every')).toBe(0);
    expect(CRON_SPARSE_QUIET_FLOOR_MS).toBe(HOUR);
    // A floor under the period changes nothing; a negative or broken one is no floor.
    expect(cronLiveness({ lastTickAt: NOW - 13 * HOUR, quietFloorMs: HOUR }, POLL, NOW).state).toBe(
      'late',
    );
    expect(
      cronLiveness({ lastTickAt: NOW - 3 * MINUTE, quietFloorMs: -HOUR }, minutely, NOW).state,
    ).toBe('late');
    expect(
      cronLiveness({ lastTickAt: NOW - 3 * MINUTE, quietFloorMs: Number.NaN }, minutely, NOW).state,
    ).toBe('late');
  });

  it('a six-hourly job is due at the next of its four times, and late past it and half an hour', () => {
    expect(sixHourlyTimes({ hourUTC: 2, minuteUTC: 5 })).toEqual([
      [2, 5],
      [8, 5],
      [14, 5],
      [20, 5],
    ]);
    // An hour past the first of the day's times wraps to the first: 9 → 3, 15, 21.
    expect(sixHourlyTimes({ hourUTC: 9, minuteUTC: 0 }).map(([h]) => h)).toEqual([3, 9, 15, 21]);
    const due = Date.UTC(2026, 10, 27, 14, 5);
    expect(cronNextDueAt(SIX, NOW)).toBe(due);
    expect(cronNextDueAt(SIX, due)).toBe(due + 6 * HOUR);
    // Past the day's last time, the next is tomorrow's first.
    expect(cronNextDueAt(SIX, Date.UTC(2026, 10, 27, 20, 6))).toBe(Date.UTC(2026, 10, 28, 2, 5));
    // A tick stamped a moment early is that time's run.
    expect(cronNextDueAt(SIX, due - 30_000)).toBe(due + 6 * HOUR);
    const last = Date.UTC(2026, 10, 27, 8, 5);
    expect(
      cronLiveness({ lastTickAt: last, lastOutcome: 'ok' }, SIX, due + 30 * MINUTE).state,
    ).toBe('ok');
    expect(
      cronLiveness({ lastTickAt: last, lastOutcome: 'ok' }, SIX, due + 30 * MINUTE + 1).state,
    ).toBe('late');
  });

  it('a schedule’s period is its interval, six hours, a day or a week', () => {
    expect(cronSchedulePeriodMs(PUMP)).toBe(3 * MINUTE);
    expect(cronSchedulePeriodMs(SIX)).toBe(6 * HOUR);
    expect(cronSchedulePeriodMs(WATCH)).toBe(DAY);
    expect(cronSchedulePeriodMs(WEEKLY)).toBe(7 * DAY);
  });
});

describe('cronLiveness, its properties', () => {
  it('is monotone in time with the heartbeat fixed', () => {
    fc.assert(
      fc.property(
        fc.record({
          lastTickAt: fc.option(instant, { nil: undefined }),
          lastOutcome: fc.option(outcome, { nil: undefined }),
          runningSince: fc.option(instant, { nil: undefined }),
          quietFloorMs: floor,
          watchedSince: fc.option(instant, { nil: undefined }),
          scheduleSince: fc.option(instant, { nil: undefined }),
        }),
        schedule,
        instant,
        span,
        (hb, s, now, d) => {
          const a = cronLiveness(hb, s, now);
          const b = cronLiveness(hb, s, now + d);
          expect(rung(b)).toBeGreaterThanOrEqual(rung(a));
          if ('quietMs' in a && 'quietMs' in b) expect(b.quietMs).toBeGreaterThanOrEqual(a.quietMs);
        },
      ),
    );
  });

  it('an interval job is never late inside 2E, nor stalled inside 10E', () => {
    fc.assert(
      fc.property(ticked, fc.integer({ min: 1, max: 7 * 24 * 60 }), span, (hb, m, q) => {
        const s = { every: m * MINUTE };
        const E = Math.max(m * MINUTE, hb.quietFloorMs ?? 0);
        const v = cronLiveness(hb, s, (hb.lastTickAt as number) + q);
        if (q <= RUN_LATE_FACTOR * E) expect(['ok', 'failed']).toContain(v.state);
        if (q <= RUN_STALLED_FACTOR * E) expect(v.state).not.toBe('stalled');
        if (q > RUN_STALLED_FACTOR * E) expect(v.state).toBe('stalled');
        if (q > RUN_LATE_FACTOR * E) expect(['late', 'stalled']).toContain(v.state);
      }),
    );
  });

  it('a fixed-time job is never late before its due time and its grace, nor stalled inside 10E', () => {
    fc.assert(
      fc.property(
        ticked,
        schedule.filter((s) => !('every' in s)),
        span,
        (hb, s, q) => {
          const v = cronLiveness(hb, s, (hb.lastTickAt as number) + q);
          const next = cronNextDueAt(s, hb.lastTickAt as number) as number;
          if ((hb.lastTickAt as number) + q <= next + HOUR) {
            expect(['ok', 'failed']).toContain(v.state);
          }
          if (q <= RUN_STALLED_FACTOR * cronSchedulePeriodMs(s)) {
            expect(v.state).not.toBe('stalled');
          }
        },
      ),
    );
  });

  it('a sparse job’s hour of quiet is never late', () => {
    fc.assert(
      fc.property(
        instant,
        fc.integer({ min: 1, max: 30 }),
        fc.integer({ min: 0, max: HOUR + 30 * MINUTE }),
        (lastTickAt, m, q) => {
          const v = cronLiveness(
            { lastTickAt, lastOutcome: 'ok', quietFloorMs: cronQuietFloorMs('sparse') },
            { every: m * MINUTE },
            lastTickAt + q,
          );
          expect(v.state).toBe('ok');
        },
      ),
    );
  });

  it('nextAt is after the last tick, on the schedule’s minute, within one period of it', () => {
    fc.assert(
      fc.property(ticked, schedule, instant, (hb, s, now) => {
        const v = cronLiveness(hb, s, now);
        if (!('nextAt' in v)) return;
        if ('every' in s) {
          expect(v.nextAt).toBeNull();
          return;
        }
        const next = v.nextAt as number;
        const last = hb.lastTickAt as number;
        expect(next).toBeGreaterThan(last);
        expect(next - last).toBeLessThanOrEqual(cronSchedulePeriodMs(s) + CRON_EARLY_TICK_SLACK_MS);
        const d = new Date(next);
        const fixed = 'daily' in s ? s.daily : 'sixHourly' in s ? s.sixHourly : s.weekly;
        const hours =
          'sixHourly' in s ? sixHourlyTimes(s.sixHourly).map(([h]) => h) : [fixed.hourUTC];
        expect(hours).toContain(d.getUTCHours());
        expect([d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()]).toEqual([
          fixed.minuteUTC,
          0,
          0,
        ]);
        if ('weekly' in s) expect(d.getUTCDay()).toBe(s.weekly.dayOfWeek);
      }),
    );
  });

  it('killed only past the action limit and its slack; running inside it', () => {
    fc.assert(
      fc.property(instant, fc.integer({ min: -HOUR, max: 2 * HOUR }), schedule, (since, d, s) => {
        const v = cronLiveness({ runningSince: since }, s, since + d);
        expect(v.state).toBe(d > CRON_KILLED_AFTER_MS ? 'killed' : 'running');
      }),
    );
  });

  it('a clock behind the server reads a quiet of 0, and nothing worse than the last outcome', () => {
    fc.assert(
      fc.property(ticked, schedule, fc.integer({ min: 0, max: DAY }), (hb, s, ahead) => {
        const v = cronLiveness(hb, s, (hb.lastTickAt as number) - ahead);
        expect(v).toMatchObject({ quietMs: 0 });
        const bad = hb.lastOutcome === 'failed' || hb.lastOutcome === 'killed';
        expect(v.state).toBe(bad ? 'failed' : 'ok');
      }),
    );
  });
});

describe('a cron that has never ticked (Ma157)', () => {
  /** The coverage sweep: Saturday at 05:00 UTC (`cronJobs.ts`). */
  const SWEEP: CronSchedule = { weekly: { dayOfWeek: 6, hourUTC: 5, minuteUTC: 0 } };
  /** Its first recorded tick is due here, on dev: the first Saturday 05:00 after recording began. */
  const DUE = Date.UTC(2026, 11, 5, 5, 0);
  /** The grace a weekly job gets: a twelfth of a week, at most an hour. */
  const GRACE = HOUR;
  /** Recording began for it after the merge's deploy, on a Monday: the daily records tick's stamp. */
  const WATCHED = Date.UTC(2026, 10, 30, 10, 50);

  it('reads quiet with no clock for it, however long (as before)', () => {
    expect(cronLiveness({}, SWEEP, DUE + 400 * DAY)).toEqual({ state: 'never' });
  });

  it('the coverage sweep is quiet before its first due time and its grace, late after, stalled past 10E', () => {
    const at = (now: number) => cronLiveness({ watchedSince: WATCHED }, SWEEP, now);
    expect(at(Date.UTC(2026, 10, 30, 20, 0))).toEqual({
      state: 'never',
      since: WATCHED,
      nextAt: DUE,
      overdue: null,
    });
    expect(at(DUE - MINUTE)).toMatchObject({ state: 'never', overdue: null });
    expect(at(DUE + GRACE)).toMatchObject({ state: 'never', overdue: null });
    expect(at(DUE + GRACE + 1)).toMatchObject({ state: 'never', nextAt: DUE, overdue: 'late' });
    expect(at(WATCHED + RUN_STALLED_FACTOR * 7 * DAY)).toMatchObject({ overdue: 'late' });
    expect(at(WATCHED + RUN_STALLED_FACTOR * 7 * DAY + 1)).toMatchObject({ overdue: 'stalled' });
  });

  it('a stamp taken on the due minute itself waits for the next week', () => {
    const v = cronLiveness({ watchedSince: DUE }, SWEEP, DUE + 2 * HOUR);
    expect(v).toMatchObject({ state: 'never', nextAt: DUE + 7 * DAY, overdue: null });
  });

  it('an interval job is late past 2E since recording began, stalled past 10E', () => {
    const at = (q: number) => cronLiveness({ watchedSince: NOW }, POLL, NOW + q);
    expect(at(2 * 6 * HOUR)).toMatchObject({ state: 'never', nextAt: null, overdue: null });
    expect(at(2 * 6 * HOUR + 1)).toMatchObject({ overdue: 'late' });
    expect(at(10 * 6 * HOUR + 1)).toMatchObject({ overdue: 'stalled' });
  });

  it('a tick recorded wins over the stamp', () => {
    const v = cronLiveness(
      { watchedSince: NOW - 400 * DAY, lastTickAt: NOW, lastOutcome: 'ok' },
      SWEEP,
      NOW,
    );
    expect(v.state).toBe('ok');
  });

  it('turns late exactly when a cron that ticked at the stamp would', () => {
    fc.assert(
      fc.property(schedule, instant, span, floor, (s, w, d, f) => {
        const never = cronLiveness({ watchedSince: w, quietFloorMs: f }, s, w + d);
        const ticked = cronLiveness(
          { lastTickAt: w, lastOutcome: 'ok', quietFloorMs: f },
          s,
          w + d,
        );
        const word = ticked.state === 'late' || ticked.state === 'stalled' ? ticked.state : null;
        expect(never).toMatchObject({ state: 'never', since: w, overdue: word });
        expect('nextAt' in ticked && never.state === 'never' ? never.nextAt : null).toBe(
          'nextAt' in ticked ? ticked.nextAt : null,
        );
      }),
    );
  });
});

describe('a cron whose schedule moved (Ma250)', () => {
  /** The rollover recurrence check: daily at 03:00 UTC, moved there from every 24 hours. */
  const CHECK: CronSchedule = { daily: { hourUTC: 3, minuteUTC: 0 } };
  /** Its last tick, on the old phase. */
  const LAST = Date.UTC(2026, 11, 5, 18, 0);
  /** When the move is known to have landed after (the read's bound, or the stamp). */
  const SINCE = Date.UTC(2026, 11, 6, 10, 50);
  /** Its first due time under the new schedule after the move. */
  const DUE = Date.UTC(2026, 11, 7, 3, 0);
  const at = (now: number, since: number | null = SINCE) =>
    cronLiveness(
      {
        lastTickAt: LAST,
        lastOutcome: 'ok',
        ...(since === null ? {} : { scheduleSince: since }),
      },
      CHECK,
      now,
    );

  it('read late against the new schedule from the old tick (the defect)', () => {
    expect(at(Date.UTC(2026, 11, 7, 1, 41), null).state).toBe('late');
  });

  it('is on time until its first new due time and the grace, then late, then stalled', () => {
    expect(at(Date.UTC(2026, 11, 7, 1, 41))).toEqual({
      state: 'ok',
      lastTickAt: LAST,
      quietMs: Date.UTC(2026, 11, 7, 1, 41) - LAST,
      expectedMs: DAY,
      nextAt: DUE,
    });
    expect(at(DUE + HOUR).state).toBe('ok');
    expect(at(DUE + HOUR + 1)).toMatchObject({ state: 'late', nextAt: DUE });
    expect(at(SINCE + RUN_STALLED_FACTOR * DAY).state).toBe('late');
    expect(at(SINCE + RUN_STALLED_FACTOR * DAY + 1).state).toBe('stalled');
  });

  it('a failed last tick still reads failed inside the window', () => {
    const v = cronLiveness(
      { lastTickAt: LAST, lastOutcome: 'failed', scheduleSince: SINCE },
      CHECK,
      DUE - HOUR,
    );
    expect(v.state).toBe('failed');
  });

  it('a move at or before the last tick changes nothing', () => {
    for (const since of [LAST, LAST - DAY]) {
      expect(at(Date.UTC(2026, 11, 7, 1, 41), since)).toEqual(
        at(Date.UTC(2026, 11, 7, 1, 41), null),
      );
    }
  });

  it('a never-run cron moved after recording began is quiet until the new first due time', () => {
    const v = (now: number) =>
      cronLiveness({ watchedSince: LAST, scheduleSince: SINCE }, CHECK, now);
    expect(v(DUE - MINUTE)).toEqual({ state: 'never', since: LAST, nextAt: DUE, overdue: null });
    expect(v(DUE + HOUR + 1)).toMatchObject({ state: 'never', overdue: 'late' });
    expect(cronLiveness({ watchedSince: LAST }, CHECK, DUE - MINUTE)).toMatchObject({
      overdue: 'late',
    });
  });

  it('judges as a cron that ticked at the move would, its quiet still from the last tick', () => {
    fc.assert(
      fc.property(schedule, ticked, span, span, (s, hb, gap, d) => {
        const last = hb.lastTickAt as number;
        const since = last + gap;
        const moved = cronLiveness({ ...hb, scheduleSince: since }, s, since + d);
        const fresh = cronLiveness({ ...hb, lastTickAt: since }, s, since + d);
        expect(moved.state).toBe(fresh.state);
        expect('nextAt' in moved && moved.nextAt).toBe('nextAt' in fresh && fresh.nextAt);
        expect('quietMs' in moved && moved.quietMs).toBe(since + d - last);
      }),
    );
  });

  it('cronOverdueAt is the rule’s own threshold', () => {
    fc.assert(
      fc.property(schedule, instant, span, floor, (s, from, d, f) => {
        const v = cronLiveness(
          { lastTickAt: from, lastOutcome: 'ok', quietFloorMs: f },
          s,
          from + d,
        );
        const word = v.state === 'late' || v.state === 'stalled' ? v.state : null;
        expect(cronOverdueAt(s, f, from, from + d)).toBe(word);
      }),
    );
  });
});
