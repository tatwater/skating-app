import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CronLastRun, CronOpenRun } from './cronJobState';
import { type CronLiveness, type CronSchedule, cronLiveness } from './cronLiveness';
import {
  chainFailStreakOf,
  FAIL_STREAK_RED,
  failStreakOf,
  HEALTH_TONES,
  HEALTH_WORD_TONE,
  HEALTH_WORDS,
  type HealthFacts,
  type HealthInput,
  type HealthVerdict,
  healthCounts,
  healthState,
  healthStreakOf,
  healthVerdict,
  RETRIED_WINDOW_MS,
  runHealth,
  settledRunsOf,
  unrecordedFailure,
  worseHealth,
} from './healthState';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 28, 12, 0);

const quietFacts: HealthFacts = { failStreak: 0, lastFailedAt: null, parked: 0, failing: 0 };

const beat = (
  state: 'ok' | 'failed' | 'late' | 'stalled',
  extra: Partial<{ quietMs: number; expectedMs: number }> = {},
): CronLiveness => {
  const quietMs = extra.quietMs ?? MINUTE;
  return {
    state,
    lastTickAt: NOW - quietMs,
    quietMs,
    expectedMs: extra.expectedMs ?? 3 * MINUTE,
    nextAt: null,
  };
};
const NEVER: CronLiveness = { state: 'never' };
const RUNNING: CronLiveness = { state: 'running', since: NOW - MINUTE };
const KILLED: CronLiveness = { state: 'killed', since: NOW - HOUR };

const openRun = (liveness: CronOpenRun['liveness']): CronOpenRun => ({
  liveness,
  startedAt: NOW - 20 * MINUTE,
  progressAt: NOW - 5 * MINUTE,
});

const read = (
  liveness: CronLiveness,
  facts: Partial<HealthFacts> = {},
  lastRun: CronLastRun = null,
  open: CronOpenRun | null = null,
  now = NOW,
): HealthVerdict =>
  healthState({ liveness, lastRun, open, facts: { ...quietFacts, ...facts } }, now);

const word = (...args: Parameters<typeof read>) => read(...args).word;

const killedRun = { startedAt: NOW - MINUTE, outcome: 'killed' };

describe('the state rule’s vocabulary (D356)', () => {
  it('gives every word one tone, red words ranked ahead of amber ahead of the rest', () => {
    expect(Object.keys(HEALTH_WORD_TONE).sort()).toEqual([...HEALTH_WORDS].sort());
    const tones = HEALTH_WORDS.map((w) => HEALTH_WORD_TONE[w]);
    const lastRed = tones.lastIndexOf('red');
    const firstAmber = tones.indexOf('amber');
    const lastAmber = tones.lastIndexOf('amber');
    expect(lastRed).toBeLessThan(firstAmber);
    expect(tones.slice(lastAmber + 1)).not.toContain('red');
    expect(FAIL_STREAK_RED).toBe(3);
    expect(RETRIED_WINDOW_MS).toBe(86_400_000);
  });

  it('reads a stored streak, and derives one for a row from before the widen', () => {
    expect(failStreakOf({ failStreak: 4, lastOutcome: 'ok' })).toBe(4);
    expect(failStreakOf({ failStreak: 0, lastOutcome: 'failed' })).toBe(0);
    expect(failStreakOf({ failStreak: -2 })).toBe(0);
    expect(failStreakOf({ failStreak: 2.7 })).toBe(2);
    expect(failStreakOf({ failStreak: Number.NaN, lastOutcome: 'killed' })).toBe(1);
    expect(failStreakOf({ lastOutcome: 'failed' })).toBe(1);
    expect(failStreakOf({ lastOutcome: 'killed' })).toBe(1);
    expect(failStreakOf({ lastOutcome: 'worked' })).toBe(0);
    expect(failStreakOf({})).toBe(0);
  });

  it('ranks the worse of two verdicts and counts the callouts', () => {
    const late = healthVerdict('late');
    const parked = healthVerdict('parked');
    expect(parked).toEqual({ word: 'parked', tone: 'red' });
    expect(worseHealth(late, parked)).toBe(parked);
    expect(worseHealth(parked, late)).toBe(parked);
    expect(worseHealth(late, late)).toBe(late);
    expect(
      healthCounts(
        (['stalled', 'failed', 'late', 'retried', 'ok', 'running', 'notRecorded'] as const).map(
          healthVerdict,
        ),
      ),
    ).toEqual({ needsHand: 2, retrying: 2 });
  });
});

describe('the ten rows, first match wins', () => {
  // A row's condition with every lower row's condition also true, so the row that should win does.
  const lower: Partial<HealthFacts> = { failing: 2, lastFailedAt: NOW - HOUR };

  it.each<[string, HealthVerdict['word'], () => HealthVerdict]>([
    ['1 · no tick recorded', 'notRecorded', () => read(NEVER)],
    ['2 · running inside the action limit', 'running', () => read(RUNNING)],
    ['2 · an open chain running', 'running', () => read(beat('ok'), {}, null, openRun('running'))],
    ['3 · stalled', 'stalled', () => read(beat('stalled'), { failStreak: 5, parked: 3, ...lower })],
    [
      '8 · an open chain stopped: a run cut off, retried on its own (Ma93)',
      'retrying',
      () => read(beat('ok'), {}, null, openRun('stopped')),
    ],
    [
      '4 · three failures in a row',
      'failed',
      () => read(beat('failed'), { failStreak: 3, parked: 3, ...lower }),
    ],
    ['4 · more than three, and late', 'failed', () => read(beat('late'), { failStreak: 12 })],
    [
      '4 · three in a row, the last killed',
      'cutOff',
      () => read(beat('failed'), { failStreak: 3 }, killedRun),
    ],
    ['5 · parked work', 'parked', () => read(beat('late'), { parked: 1, failStreak: 2, ...lower })],
    ['6 · late', 'late', () => read(beat('late'), { failStreak: 2, ...lower })],
    ['6 · an open chain quiet', 'late', () => read(beat('ok'), {}, null, openRun('quiet'))],
    ['7 · one failure', 'retrying', () => read(beat('failed'), { failStreak: 1, ...lower })],
    ['7 · two failures', 'retrying', () => read(beat('failed'), { failStreak: 2 })],
    [
      '7 · two in a row, the last killed (amber; the sub-line says so)',
      'retrying',
      () => read(beat('failed'), { failStreak: 2 }, killedRun),
    ],
    ['8 · failing work not parked', 'retrying', () => read(beat('ok'), lower)],
    ['9 · recovered within a day', 'retried', () => read(beat('ok'), { lastFailedAt: NOW - HOUR })],
    [
      '9 · a last run refused',
      'retried',
      () => read(beat('ok'), {}, { startedAt: NOW - HOUR, outcome: 'refused' }),
    ],
    [
      '10 · otherwise',
      'ok',
      () => read(beat('ok'), {}, { startedAt: NOW - HOUR, outcome: 'worked' }),
    ],
  ])('row %s → %s', (_row, expected, verdict) => {
    const v = verdict();
    expect(v.word).toBe(expected);
    expect(v.tone).toBe(HEALTH_WORD_TONE[expected]);
  });

  it('reads the tones each row names', () => {
    expect(read(NEVER).tone).toBe('quiet');
    expect(read(RUNNING).tone).toBe('live');
    expect(read(beat('stalled')).tone).toBe('red');
    expect(read(beat('failed'), { failStreak: 3 }).tone).toBe('red');
    expect(read(beat('ok'), { parked: 1 }).tone).toBe('red');
    expect(read(beat('late')).tone).toBe('amber');
    expect(read(beat('failed'), { failStreak: 1 }).tone).toBe('amber');
    expect(read(beat('ok'), { failing: 1 }).tone).toBe('amber');
    expect(read(beat('ok'), { lastFailedAt: NOW - HOUR }).tone).toBe('amber');
    expect(read(beat('ok')).tone).toBe('ok');
  });
});

describe('where the build reads the table as the worst of three readings', () => {
  it('a running tick doesn’t hide a red or a retrying job', () => {
    expect(word(RUNNING, { parked: 4 })).toBe('parked');
    expect(word(RUNNING, { failStreak: 3 })).toBe('failed');
    expect(word(RUNNING, { failStreak: 4 }, killedRun)).toBe('cutOff');
    expect(word(RUNNING, { failStreak: 1 })).toBe('retrying');
    expect(word(RUNNING, { failing: 1 })).toBe('retrying');
    // A recovery stays retried while the next tick runs: no flicker every three minutes.
    expect(word(RUNNING, { lastFailedAt: NOW - HOUR })).toBe('retried');
  });

  it('parked work is red before the first tick is recorded', () => {
    expect(word(NEVER, { parked: 1 })).toBe('parked');
    expect(word(NEVER, { failing: 1 })).toBe('retrying');
    expect(word(NEVER)).toBe('notRecorded');
  });

  it('a chained run’s tone is the worse of its heartbeat’s and its open chain’s', () => {
    expect(word(beat('stalled'), {}, null, openRun('running'))).toBe('stalled');
    expect(word(beat('failed'), { failStreak: 3 }, null, openRun('running'))).toBe('failed');
    expect(word(beat('failed'), { failStreak: 1 }, null, openRun('quiet'))).toBe('late');
    expect(word(beat('ok'), { parked: 1 }, null, openRun('stopped'))).toBe('parked');
    expect(word(beat('late'), {}, null, openRun('running'))).toBe('late');
    // A registry walk a corpus load started moves no heartbeat: the chain's word wins.
    expect(word(NEVER, {}, null, openRun('running'))).toBe('running');
    // `open` absent reads as no open run.
    expect(healthState({ liveness: beat('ok'), lastRun: null, facts: quietFacts }, NOW).word).toBe(
      'ok',
    );
  });

  it('a liveness read failed counts at least one failure, whatever the streak says', () => {
    expect(word(beat('failed'), { failStreak: 0 })).toBe('retrying');
    expect(word(beat('failed'), { failStreak: 2 })).toBe('retrying');
    expect(word(beat('failed'), { failStreak: 3 })).toBe('failed');
  });

  it('a tick read killed (not yet recorded) counts as one more failure, and cuts off at three', () => {
    expect(read(KILLED)).toEqual({ word: 'retrying', tone: 'amber' });
    expect(word(KILLED, { failStreak: 1 })).toBe('retrying');
    expect(word(KILLED, { failStreak: 2 })).toBe('cutOff');
    expect(word(KILLED, { parked: 1 })).toBe('parked');
  });

  it('reads nonsense counts as none', () => {
    expect(word(beat('ok'), { failStreak: Number.NaN, parked: -1, failing: Number.NaN })).toBe(
      'ok',
    );
    expect(word(beat('ok'), { failStreak: Number.POSITIVE_INFINITY })).toBe('ok');
    expect(word(beat('ok'), { failStreak: 2.9 })).toBe('retrying');
    expect(word(beat('ok'), { parked: 0.5 })).toBe('ok');
    expect(word(beat('ok'), { lastFailedAt: Number.NaN })).toBe('ok');
    // A failure stamped at infinity is no failure, not one forever recent.
    expect(word(beat('ok'), { lastFailedAt: Number.POSITIVE_INFINITY })).toBe('ok');
  });
});

describe('the edge cases', () => {
  const daily: CronSchedule = { daily: { hourUTC: 9, minuteUTC: 0 } };
  const dailyRun = (day: number) => Date.UTC(2026, 10, day, 9, 0, 5);

  it('a daily job’s first failure is amber for two days before it turns red', () => {
    for (const [day, streak, expected] of [
      [10, 1, 'retrying'],
      [11, 2, 'retrying'],
      [12, 3, 'failed'],
    ] as const) {
      const tick = dailyRun(day);
      const now = tick + 6 * HOUR;
      const liveness = cronLiveness({ lastTickAt: tick, lastOutcome: 'failed' }, daily, now);
      expect(liveness.state).toBe('failed');
      expect(word(liveness, { failStreak: streak, lastFailedAt: tick }, null, null, now)).toBe(
        expected,
      );
    }
    // The evening after a first failure, still waiting for tomorrow's run: amber.
    const now = dailyRun(10) + 23 * HOUR;
    const liveness = cronLiveness({ lastTickAt: dailyRun(10), lastOutcome: 'failed' }, daily, now);
    expect(read(liveness, { failStreak: 1 }, null, null, now).tone).toBe('amber');
  });

  it('a one-minute sparse job failing three ticks running is red within three minutes', () => {
    const every: CronSchedule = { every: MINUTE };
    for (const [minute, expected] of [
      [1, 'retrying'],
      [2, 'retrying'],
      [3, 'failed'],
    ] as const) {
      const tick = NOW + minute * MINUTE;
      const at = tick + 1_000;
      const liveness = cronLiveness(
        { lastTickAt: tick, lastOutcome: 'failed', quietFloorMs: HOUR },
        every,
        at,
      );
      expect(word(liveness, { failStreak: minute, lastFailedAt: tick }, null, null, at)).toBe(
        expected,
      );
    }
  });

  it('a killed deploy-time tick is amber once, then retried, then ok', () => {
    expect(read(KILLED).tone).toBe('amber');
    // The next tick's begin records the kill (streak 1) while it runs.
    expect(word(RUNNING, { failStreak: 1, lastFailedAt: NOW - HOUR })).toBe('retrying');
    // It ends well: the streak is 0, the failure inside the day.
    expect(word(beat('ok'), { lastFailedAt: NOW - HOUR })).toBe('retried');
    expect(word(beat('ok'), { lastFailedAt: NOW - DAY })).toBe('ok');
  });

  it('a manual press counts in the streak: the rule reads the number, not who pressed', () => {
    // Two cron failures and a failed press are three in a row.
    expect(word(beat('failed'), { failStreak: 3 })).toBe('failed');
  });

  it('a season-gated cron’s quiet off-season ticks are ok', () => {
    const tick = Date.UTC(2026, 6, 1, 3, 0);
    const now = tick + 50 * MINUTE;
    const liveness = cronLiveness(
      { lastTickAt: tick, lastOutcome: 'ok', quietFloorMs: HOUR },
      { every: 10 * MINUTE },
      now,
    );
    expect(read(liveness, {}, null, null, now)).toEqual({ word: 'ok', tone: 'ok' });
  });

  it('a capped parked count (the read’s 20) is still parked, red', () => {
    expect(read(beat('ok'), { parked: 20 })).toEqual({ word: 'parked', tone: 'red' });
  });

  it('a browser clock behind the server’s reads quiet 0, and a failure ahead of it is recent', () => {
    const tick = NOW + 5 * MINUTE;
    const liveness = cronLiveness(
      { lastTickAt: tick, lastOutcome: 'ok' },
      { every: 3 * MINUTE },
      NOW,
    );
    expect(liveness).toMatchObject({ state: 'ok', quietMs: 0 });
    expect(word(liveness, { lastFailedAt: tick })).toBe('retried');
  });

  it('retried expires at the window, exactly', () => {
    expect(word(beat('ok'), { lastFailedAt: NOW - RETRIED_WINDOW_MS + 1 })).toBe('retried');
    expect(word(beat('ok'), { lastFailedAt: NOW - RETRIED_WINDOW_MS })).toBe('ok');
  });

  it('a refused last run reads retried at any age, and loses to a failure', () => {
    const refused = { startedAt: NOW - 3 * DAY, outcome: 'refused' };
    expect(word(beat('ok'), {}, refused)).toBe('retried');
    expect(word(beat('failed'), { failStreak: 1 }, refused)).toBe('retrying');
  });

  it('a chained run that closed failed after its tick worked is retrying, never ok', () => {
    // The head's tick worked (streak 0, no `lastFailedAt`); the chain closed `failed` later.
    const chainFailed = { startedAt: NOW - 2 * HOUR, outcome: 'failed' };
    expect(read(beat('ok'), {}, chainFailed)).toEqual({ word: 'retrying', tone: 'amber' });
    // A chain a corpus load started, on a job whose heartbeat never ticked.
    expect(word(NEVER, {}, chainFailed)).toBe('retrying');
    // Newer than the heartbeat's last failure: still one it never saw.
    expect(word(beat('ok'), { lastFailedAt: NOW - DAY - HOUR }, chainFailed)).toBe('retrying');
    // A failed tick stamps `lastFailedAt` at its run's start: that failure is the streak's, so once
    // a good tick resets the streak it reads retried, then ok, as any failure does.
    const tickFailed = { startedAt: NOW - 2 * HOUR, outcome: 'failed' };
    expect(word(beat('ok'), { lastFailedAt: tickFailed.startedAt }, tickFailed)).toBe('retried');
    expect(
      word(
        beat('ok'),
        { lastFailedAt: NOW - 2 * DAY },
        { ...tickFailed, startedAt: NOW - 2 * DAY },
      ),
    ).toBe('ok');
    expect(unrecordedFailure({ startedAt: Number.NaN, outcome: 'failed' }, quietFacts)).toBe(false);
    expect(unrecordedFailure(chainFailed, { lastFailedAt: Number.NaN })).toBe(true);
    expect(unrecordedFailure(null, quietFacts)).toBe(false);
  });
});

describe('a chained run whose closing step never came (Ma93)', () => {
  const stopped = openRun('stopped');

  it('reads retrying, cut off once and tried again on its own, never stalled', () => {
    expect(read(beat('ok'), {}, null, stopped)).toEqual({ word: 'retrying', tone: 'amber' });
    // The run row the heartbeat names is the chain itself, still `ok` while open.
    expect(read(beat('ok'), {}, { startedAt: stopped.startedAt, outcome: 'ok' }, stopped)).toEqual({
      word: 'retrying',
      tone: 'amber',
    });
    // Once closed `killed` (the sweep, or the job's next run), it reads the same.
    expect(
      read(beat('ok'), { chainFailStreak: 1 }, { ...killedRun, startedAt: NOW - HOUR }),
    ).toEqual({ word: 'retrying', tone: 'amber' });
    // A weekly job's heartbeat is fresh, but nothing ages a dead chain into red on its own.
    expect(read(beat('ok'), {}, null, { ...stopped, progressAt: NOW - 6 * DAY })).toEqual({
      word: 'retrying',
      tone: 'amber',
    });
  });

  it('three in a row are red: cut off', () => {
    expect(read(beat('ok'), { chainFailStreak: 2 }, null, stopped)).toEqual({
      word: 'cutOff',
      tone: 'red',
    });
    expect(read(beat('ok'), { chainFailStreak: 3 }, killedRun)).toEqual({
      word: 'cutOff',
      tone: 'red',
    });
    // Three closed chains that failed, the last failed (not killed): failed.
    expect(
      word(beat('ok'), { chainFailStreak: 3 }, { startedAt: NOW - HOUR, outcome: 'failed' }),
    ).toBe('failed');
    expect(word(beat('ok'), { chainFailStreak: 1 }, null, stopped)).toBe('retrying');
  });

  it('a good tick since settles it: the job tried again and found nothing to do', () => {
    // The season closed after the chain died: the next day's quiet tick moved `lastOkAt`.
    const later = stopped.startedAt + DAY;
    expect(read(beat('ok'), { lastOkAt: later }, null, stopped)).toEqual({
      word: 'ok',
      tone: 'ok',
    });
    expect(read(beat('ok'), { lastOkAt: later, chainFailStreak: 2 }, null, stopped).word).toBe(
      'ok',
    );
    const closed = { startedAt: stopped.startedAt, outcome: 'killed' };
    expect(read(beat('ok'), { lastOkAt: later, chainFailStreak: 3 }, closed).word).toBe('ok');
    // The chain's own head tick stamps `lastOkAt` at the run's start: that's no later tick.
    expect(
      read(beat('ok'), { lastOkAt: stopped.startedAt, chainFailStreak: 2 }, null, stopped).word,
    ).toBe('cutOff');
    expect(unrecordedFailure(closed, { lastFailedAt: null, lastOkAt: later })).toBe(false);
    // No last run read for it (a job whose quiet ticks name none): the chain's own date stands in.
    expect(
      read(beat('ok'), { lastOkAt: later, chainFailStreak: 3, chainNewestAt: stopped.startedAt })
        .word,
    ).toBe('ok');
    expect(read(beat('ok'), { chainFailStreak: 3, chainNewestAt: stopped.startedAt }).tone).toBe(
      'red',
    );
    expect(unrecordedFailure(closed, { lastFailedAt: null, lastOkAt: stopped.startedAt })).toBe(
      true,
    );
  });

  it('the sub-lines read the same streak the verdict does', () => {
    const input = (
      facts: Partial<HealthFacts>,
      open: CronOpenRun | null,
      lastRun: CronLastRun = null,
    ) =>
      ({ liveness: beat('ok'), lastRun, open, facts: { ...quietFacts, ...facts } }) as HealthInput;
    expect(healthStreakOf(input({ chainFailStreak: 2 }, stopped))).toEqual({
      streak: 3,
      lastCutOff: true,
    });
    expect(healthStreakOf(input({ failStreak: 1 }, null))).toEqual({
      streak: 1,
      lastCutOff: false,
    });
    expect(
      healthStreakOf(
        input({ chainFailStreak: 2 }, null, { startedAt: NOW - DAY, outcome: 'failed' }),
      ),
    ).toEqual({ streak: 2, lastCutOff: false });
  });

  it('a newer last run than the dead chain stays the last run', () => {
    const newer = { startedAt: stopped.startedAt + MINUTE, outcome: 'worked' };
    expect(settledRunsOf(newer, stopped)).toEqual({ lastRun: newer, open: null, cutOff: true });
    expect(settledRunsOf(null, stopped)).toEqual({
      lastRun: { startedAt: stopped.startedAt, outcome: 'killed' },
      open: null,
      cutOff: true,
    });
    const quiet = openRun('quiet');
    expect(settledRunsOf(null, quiet)).toEqual({ lastRun: null, open: quiet, cutOff: false });
    expect(settledRunsOf(null, null)).toEqual({ lastRun: null, open: null, cutOff: false });
  });

  it('counts closed chains that failed or were cut off, newest first, skipping open ones', () => {
    const c = (outcome: string, open = 0) => ({ outcome, chain: { open } });
    expect(chainFailStreakOf([])).toBe(0);
    expect(chainFailStreakOf([c('killed'), c('failed'), c('killed')])).toBe(3);
    expect(chainFailStreakOf([c('ok', 1), c('killed'), c('ok'), c('killed')])).toBe(1);
    expect(chainFailStreakOf([c('killed'), { outcome: 'failed' }, c('refused'), c('killed')])).toBe(
      1,
    );
    expect(chainFailStreakOf([{ outcome: 'killed', chain: null }, c('capped')])).toBe(0);
  });

  it('counts a cut-off run the heartbeat never saw as a failure, and one it saw only once', () => {
    expect(unrecordedFailure({ startedAt: NOW - HOUR, outcome: 'killed' }, quietFacts)).toBe(true);
    expect(
      unrecordedFailure({ startedAt: NOW - HOUR, outcome: 'killed' }, { lastFailedAt: NOW - HOUR }),
    ).toBe(false);
    expect(unrecordedFailure({ startedAt: NOW - HOUR, outcome: 'refused' }, quietFacts)).toBe(
      false,
    );
  });
});

// ---- properties -------------------------------------------------------------------------------

const arbVerdict = fc.constantFrom(...HEALTH_WORDS).map(healthVerdict);

const arbLiveness: fc.Arbitrary<CronLiveness> = fc.oneof(
  fc.constant<CronLiveness>(NEVER),
  fc
    .integer({ min: 0, max: 30 * MINUTE })
    .map<CronLiveness>((ago) => ({ state: 'running', since: NOW - ago })),
  fc
    .integer({ min: 31 * MINUTE, max: 3 * DAY })
    .map<CronLiveness>((ago) => ({ state: 'killed', since: NOW - ago })),
  fc
    .record({
      state: fc.constantFrom('failed', 'late', 'stalled', 'ok' as const),
      quietMs: fc.integer({ min: 0, max: 10 * DAY }),
    })
    .map(({ state, quietMs }) => beat(state, { quietMs })),
);

const arbFacts: fc.Arbitrary<HealthFacts> = fc.record({
  failStreak: fc.integer({ min: 0, max: 20 }),
  lastFailedAt: fc.option(fc.integer({ min: NOW - 5 * DAY, max: NOW + HOUR }), { nil: null }),
  parked: fc.integer({ min: 0, max: 20 }),
  failing: fc.integer({ min: 0, max: 20 }),
  chainFailStreak: fc.option(fc.integer({ min: 0, max: 4 }), { nil: undefined }),
});

const arbLastRun: fc.Arbitrary<CronLastRun> = fc.option(
  fc.record({
    startedAt: fc.integer({ min: NOW - 5 * DAY, max: NOW }),
    outcome: fc.constantFrom('worked', 'failed', 'killed', 'refused'),
  }),
  { nil: null },
);

const CHAIN_LIVENESS = ['running', 'quiet', 'stopped'] as const;
const arbOpen: fc.Arbitrary<CronOpenRun | null> = fc.option(
  fc.constantFrom(...CHAIN_LIVENESS).map(openRun),
  { nil: null },
);

const arbInput: fc.Arbitrary<HealthInput> = fc.record({
  liveness: arbLiveness,
  lastRun: arbLastRun,
  open: arbOpen,
  facts: arbFacts,
});

const rank = (v: HealthVerdict) => HEALTH_WORDS.indexOf(v.word);
const effectiveStreak = (input: HealthInput) => {
  let s = input.facts.failStreak;
  if (input.liveness.state === 'killed') s += 1;
  else if (input.liveness.state === 'failed') s = Math.max(s, 1);
  const chain = (input.facts.chainFailStreak ?? 0) + (input.open?.liveness === 'stopped' ? 1 : 0);
  return Math.max(s, chain);
};

describe('a laptop run (it never retries itself)', () => {
  const live = (state: 'running' | 'late' | 'stalled' | 'waiting') => ({
    state,
    quietMs: 0,
    expectedMs: null,
    waitUntil: null,
  });
  it('is red when it failed, was marked failed, or stalled', () => {
    expect(runHealth({ failed: true }, { state: 'finished' })).toEqual(healthVerdict('failed'));
    expect(runHealth({ failed: false }, live('stalled'))).toEqual(healthVerdict('stalled'));
    expect(healthVerdict('failed').tone).toBe('red');
  });
  it('is amber late, waiting, or running with no heartbeat recorded', () => {
    expect(runHealth({ failed: false }, live('late')).word).toBe('late');
    expect(runHealth({ failed: false }, live('waiting')).word).toBe('late');
    expect(runHealth({ failed: false }, { state: 'notRecorded' }).word).toBe('late');
  });
  it('is live running on time, and ok once finished without failing', () => {
    expect(runHealth({ failed: false }, live('running'))).toEqual(healthVerdict('running'));
    // A run still going is judged by its liveness, never by a failure flag it can't have yet.
    expect(runHealth({ failed: true }, live('running')).word).toBe('running');
    expect(runHealth({ failed: false }, { state: 'finished' })).toEqual(healthVerdict('ok'));
  });
  it('says refused for a failed run that refused, as red as failed; refused means nothing otherwise', () => {
    expect(runHealth({ failed: true, failedAs: 'refused' }, { state: 'finished' })).toEqual(
      healthVerdict('refused'),
    );
    expect(healthVerdict('refused').tone).toBe('red');
    expect(runHealth({ failed: true, failedAs: null }, { state: 'finished' }).word).toBe('failed');
    expect(runHealth({ failed: false, failedAs: 'refused' }, { state: 'finished' }).word).toBe(
      'ok',
    );
    expect(runHealth({ failed: true, failedAs: 'refused' }, live('stalled')).word).toBe('stalled');
    // Ranked with failed: a person's word, ahead of everything amber.
    expect(HEALTH_WORDS.indexOf('refused')).toBe(HEALTH_WORDS.indexOf('failed') + 1);
  });
  it('says checks failed for a build whose verify’s checks did, as red as failed; nothing otherwise', () => {
    expect(runHealth({ failed: true, failedAs: 'checksFailed' }, { state: 'finished' })).toEqual(
      healthVerdict('checksFailed'),
    );
    expect(healthVerdict('checksFailed').tone).toBe('red');
    expect(runHealth({ failed: false, failedAs: 'checksFailed' }, { state: 'finished' }).word).toBe(
      'ok',
    );
    expect(runHealth({ failed: true, failedAs: 'checksFailed' }, live('late')).word).toBe('late');
    // Ranked with failed and refused: a person's word, ahead of everything amber.
    expect(HEALTH_WORDS.indexOf('checksFailed')).toBe(HEALTH_WORDS.indexOf('refused') + 1);
    expect(HEALTH_WORDS.indexOf('checksFailed')).toBeLessThan(HEALTH_WORDS.indexOf('late'));
  });
});

describe('properties', () => {
  it('never answers outside the vocabulary, and the tone is always the word’s', () => {
    fc.assert(
      fc.property(arbInput, (input) => {
        const v = healthState(input, NOW);
        expect(HEALTH_WORDS).toContain(v.word);
        expect(HEALTH_TONES).toContain(v.tone);
        expect(v.tone).toBe(HEALTH_WORD_TONE[v.word]);
        // A laptop pass's word is never a cron's, nor a summer aerial build's.
        expect(v.word).not.toBe('waitingOnYou');
        expect(v.word).not.toBe('refused');
        expect(v.word).not.toBe('checksFailed');
      }),
    );
  });

  it('worst-first ordering is total; worseHealth is commutative, associative, idempotent', () => {
    expect(new Set(HEALTH_WORDS).size).toBe(HEALTH_WORDS.length);
    fc.assert(
      fc.property(arbVerdict, arbVerdict, arbVerdict, (a, b, c) => {
        const ab = worseHealth(a, b);
        expect([a, b]).toContain(ab);
        expect(rank(ab)).toBe(Math.min(rank(a), rank(b)));
        expect(worseHealth(b, a)).toEqual(ab);
        expect(worseHealth(worseHealth(a, b), c)).toEqual(worseHealth(a, worseHealth(b, c)));
        expect(worseHealth(a, a)).toEqual(a);
      }),
    );
  });

  it('is red exactly when stalled, three failures in a row, or holding parked work', () => {
    fc.assert(
      fc.property(arbInput, (input) => {
        const red =
          input.liveness.state === 'stalled' ||
          effectiveStreak(input) >= FAIL_STREAK_RED ||
          input.facts.parked > 0;
        expect(healthState(input, NOW).tone === 'red').toBe(red);
      }),
    );
  });

  it('is never red inside a streak of two with no parked work and no stall', () => {
    fc.assert(
      fc.property(arbInput, fc.integer({ min: 0, max: 2 }), (input, streak) => {
        const killed = input.liveness.state === 'killed';
        const calm: HealthInput = {
          ...input,
          liveness: input.liveness.state === 'stalled' ? beat('late') : input.liveness,
          // A chain that stopped is one more cut-off run on top of the chain's own streak.
          open: input.open,
          // A tick read killed is one failure the streak hasn't counted yet.
          facts: {
            ...input.facts,
            parked: 0,
            failStreak: killed ? Math.min(streak, 1) : streak,
            chainFailStreak: input.open?.liveness === 'stopped' ? Math.min(streak, 1) : streak,
          },
        };
        expect(healthState(calm, NOW).tone).not.toBe('red');
      }),
    );
  });

  it('adding a failure never improves a verdict (monotone toward red as the streak grows)', () => {
    fc.assert(
      fc.property(arbInput, fc.integer({ min: 1, max: 5 }), (input, more) => {
        const before = healthState(input, NOW);
        const facts = { ...input.facts, failStreak: input.facts.failStreak + more };
        expect(rank(healthState({ ...input, facts }, NOW))).toBeLessThanOrEqual(rank(before));
      }),
    );
  });

  it('more parked or failing work never improves a verdict', () => {
    fc.assert(
      fc.property(arbInput, fc.nat(5), fc.nat(5), (input, p, f) => {
        const facts = {
          ...input.facts,
          parked: input.facts.parked + p,
          failing: input.facts.failing + f,
        };
        expect(rank(healthState({ ...input, facts }, NOW))).toBeLessThanOrEqual(
          rank(healthState(input, NOW)),
        );
      }),
    );
  });

  it('retried is never past the window', () => {
    fc.assert(
      fc.property(arbInput, (input) => {
        const v = healthState(input, NOW);
        const failedAt = input.facts.lastFailedAt;
        if (v.word === 'retried') {
          const recent = failedAt !== null && NOW - failedAt < RETRIED_WINDOW_MS;
          expect(recent || input.lastRun?.outcome === 'refused').toBe(true);
        }
      }),
    );
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10 * DAY }), (ago) => {
        expect(word(beat('ok'), { lastFailedAt: NOW - ago })).toBe(
          ago < RETRIED_WINDOW_MS ? 'retried' : 'ok',
        );
      }),
    );
  });

  it('a sparse job is never late inside two hours of quiet', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: MINUTE, max: HOUR }),
        fc.integer({ min: 0, max: 2 * HOUR }),
        (every, quiet) => {
          const liveness = cronLiveness(
            { lastTickAt: NOW - quiet, lastOutcome: 'ok', quietFloorMs: HOUR },
            { every },
            NOW,
          );
          expect(read(liveness).word).toBe('ok');
        },
      ),
    );
  });

  it('the callout counts equal a recount of the rows’ tones', () => {
    fc.assert(
      fc.property(fc.array(arbInput, { maxLength: 60 }), (inputs) => {
        const verdicts = inputs.map((i) => healthState(i, NOW));
        const counts = healthCounts(verdicts);
        expect(counts.needsHand).toBe(verdicts.filter((v) => v.tone === 'red').length);
        expect(counts.retrying).toBe(verdicts.filter((v) => v.tone === 'amber').length);
      }),
    );
  });

  it('a live chain’s reading is the worse of its heartbeat’s alone and its chain’s', () => {
    const chainWord = { running: 'running', quiet: 'late' } as const;
    fc.assert(
      fc.property(arbInput, fc.constantFrom('running', 'quiet' as const), (input, l) => {
        const alone = healthState({ ...input, open: null }, NOW);
        expect(healthState({ ...input, open: openRun(l) }, NOW)).toEqual(
          worseHealth(alone, healthVerdict(chainWord[l])),
        );
      }),
    );
  });

  it('a stopped chain reads exactly as the cut-off run it is, closed or not (Ma93)', () => {
    fc.assert(
      fc.property(arbInput, (input) => {
        const stopped = openRun('stopped');
        const open = healthState({ ...input, open: stopped }, NOW);
        // The sweep or the next run closes it `killed`: the row joins the chain's streak, and the
        // last run is that row — the reading must not move.
        const newer = input.lastRun === null || !(input.lastRun.startedAt > stopped.startedAt);
        const closed = healthState(
          {
            ...input,
            open: null,
            lastRun: newer ? { startedAt: stopped.startedAt, outcome: 'killed' } : input.lastRun,
            facts: { ...input.facts, chainFailStreak: (input.facts.chainFailStreak ?? 0) + 1 },
          },
          NOW,
        );
        expect(open).toEqual(closed);
      }),
    );
  });

  it('a dead run never reads ok, running or quiet: amber at least (Ma93)', () => {
    fc.assert(
      fc.property(arbInput, (input) => {
        const v = healthState({ ...input, open: openRun('stopped') }, NOW);
        expect(['red', 'amber']).toContain(v.tone);
      }),
    );
    // A closed run the heartbeat never saw cut off: amber at least, as a failed one is.
    fc.assert(
      fc.property(arbInput, fc.constantFrom('failed', 'killed'), (input, outcome) => {
        const lastFailedAt = input.facts.lastFailedAt;
        const startedAt = (lastFailedAt ?? NOW - 5 * DAY) + 1;
        const v = healthState({ ...input, open: null, lastRun: { startedAt, outcome } }, NOW);
        expect(['red', 'amber']).toContain(v.tone);
      }),
    );
  });
});

describe('a cron that has never ticked, past its first due time (Ma157)', () => {
  const facts = { failStreak: 0, lastFailedAt: null, parked: 0, failing: 0 };
  const at = (overdue: 'late' | 'stalled' | null) =>
    healthState(
      { liveness: { state: 'never', since: 0, nextAt: 1, overdue }, lastRun: null, facts },
      2,
    );
  it('is not recorded yet before it, late after, stalled past ten periods', () => {
    expect(at(null)).toEqual({ word: 'notRecorded', tone: 'quiet' });
    expect(at('late')).toEqual({ word: 'late', tone: 'amber' });
    expect(at('stalled')).toEqual({ word: 'stalled', tone: 'red' });
  });
});

describe('a job not run on this deployment (B07 §2.3)', () => {
  const heartbeat = fc.record(
    {
      lastTickAt: fc.integer({ min: NOW - 60 * DAY, max: NOW }),
      lastOutcome: fc.constantFrom('ok', 'worked', 'failed', 'killed' as const),
      runningSince: fc.integer({ min: NOW - 60 * DAY, max: NOW }),
      watchedSince: fc.integer({ min: NOW - 60 * DAY, max: NOW }),
      quietFloorMs: fc.constantFrom(0, HOUR),
    },
    { requiredKeys: [] },
  );
  const facts = fc.record({
    failStreak: fc.integer({ min: 0, max: 50 }),
    lastFailedAt: fc.option(fc.integer({ min: NOW - 60 * DAY, max: NOW })),
    parked: fc.integer({ min: 0, max: 50 }),
    failing: fc.integer({ min: 0, max: 50 }),
    chainFailStreak: fc.integer({ min: 0, max: 9 }),
  });
  const schedules: fc.Arbitrary<CronSchedule> = fc.constantFrom(
    { every: 3 * MINUTE },
    { daily: { hourUTC: 7, minuteUTC: 0 } },
    { weekly: { dayOfWeek: 0, hourUTC: 5, minuteUTC: 0 } },
  );

  it('reads not run here, quiet, whatever its old heartbeat, facts, runs or chain say', () => {
    fc.assert(
      fc.property(
        heartbeat,
        facts,
        schedules,
        fc.constantFrom<CronLastRun>(null, killedRun, { startedAt: NOW - DAY, outcome: 'failed' }),
        fc.constantFrom<CronOpenRun | null>(
          null,
          openRun('running'),
          openRun('quiet'),
          openRun('stopped'),
        ),
        fc.integer({ min: 0, max: 400 * DAY }),
        (hb, f, schedule, lastRun, open, later) => {
          const at = NOW + later;
          const liveness = cronLiveness({ ...hb, notRunHere: true }, schedule, at);
          expect(liveness).toEqual({ state: 'notRunHere' });
          const verdict = healthState({ liveness, lastRun, open, facts: f }, at);
          expect(verdict).toEqual({ word: 'notRunHere', tone: 'quiet' });
          expect(healthStreakOf({ liveness, lastRun, open, facts: f })).toEqual({
            streak: 0,
            lastCutOff: false,
          });
        },
      ),
    );
  });

  it('counts in neither callout, and ranks below every other word', () => {
    expect(healthCounts([healthVerdict('notRunHere')])).toEqual({ needsHand: 0, retrying: 0 });
    expect(HEALTH_WORDS.at(-1)).toBe('notRunHere');
    expect(worseHealth(healthVerdict('notRunHere'), healthVerdict('ok')).word).toBe('ok');
  });

  it('a job that runs here reads as before', () => {
    const liveness = cronLiveness(
      { lastTickAt: NOW - DAY * 3, notRunHere: false },
      { every: HOUR },
      NOW,
    );
    expect(liveness.state).toBe('stalled');
  });
});
