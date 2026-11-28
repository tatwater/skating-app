import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CHAIN_QUIET_MS, type ChainState } from './cronChain';
import {
  CARD_STATES,
  CHAIN_CARD_STATE,
  type CronOpenRun,
  cronCardState,
  cronJobAt,
  cronJobState,
  cronOpenRunAt,
  foldCardState,
  JOB_STATES,
  weatherLaneTail,
  worstCronJob,
} from './cronJobState';
import { CRON_KILLED_AFTER_MS, type CronLiveness } from './cronLiveness';

const T = 1_764_201_600_000;
/** A ticked verdict: the union's member with a last tick (so a test can move `lastTickAt`). */
type Ticked = Extract<CronLiveness, { lastTickAt: number }>;
const tick = (state: 'ok' | 'failed' | 'late' | 'stalled'): Ticked => ({
  state,
  lastTickAt: T,
  quietMs: 0,
  expectedMs: 1,
  nextAt: null,
});
const run = (outcome: string) => ({ startedAt: T - 5, outcome });

describe('cronJobState (the Overview card’s mapping, shared)', () => {
  it('folds a killed tick into failed, and keeps a failed or killed last run failed', () => {
    expect(cronJobState({ state: 'killed', since: T }, null)).toBe('failed');
    expect(cronJobState({ state: 'running', since: T }, run('failed'))).toBe('failed');
    expect(cronJobState({ state: 'running', since: T }, run('killed'))).toBe('failed');
    expect(cronJobState({ state: 'running', since: T }, run('ok'))).toBe('running');
    expect(cronJobState(tick('ok'), run('killed'))).toBe('failed');
    expect(cronJobState(tick('ok'), run('refused'))).toBe('retried');
    expect(cronJobState(tick('ok'), null)).toBe('ok');
  });

  it('passes the rest through', () => {
    expect(cronJobState({ state: 'never' }, null)).toBe('never');
    for (const s of ['failed', 'late', 'stalled'] as const) {
      expect(cronJobState(tick(s), run('failed'))).toBe(s);
    }
  });

  it('dates the row by the run it is about, else the tick', () => {
    expect(cronJobAt(tick('ok'), run('failed'), 'failed')).toBe(T - 5);
    expect(cronJobAt({ state: 'running', since: T }, run('refused'), 'retried')).toBe(T - 5);
    expect(cronJobAt({ state: 'running', since: T }, null, 'running')).toBe(T);
    expect(cronJobAt({ state: 'killed', since: T }, null, 'failed')).toBe(T);
    expect(cronJobAt({ state: 'never' }, null, 'never')).toBeNull();
    expect(cronJobAt(tick('late'), run('failed'), 'late')).toBe(T);
  });

  it('orders worst first', () => {
    expect(JOB_STATES[0]).toBe('stalled');
    expect(JOB_STATES.at(-1)).toBe('never');
  });
});

describe('cronCardState (Machinery’s card: killed is its own state)', () => {
  it('draws a killed tick, and a killed last run not yet superseded, as killed', () => {
    expect(cronCardState({ state: 'killed', since: T }, null)).toBe('killed');
    expect(cronCardState(tick('ok'), run('killed'))).toBe('killed');
    expect(cronCardState({ state: 'running', since: T }, run('killed'))).toBe('killed');
  });

  it('agrees with the Overview everywhere else, and folds back to it', () => {
    const livenesses: CronLiveness[] = [
      { state: 'never' },
      { state: 'running', since: T },
      { state: 'killed', since: T },
      tick('ok'),
      tick('late'),
      tick('stalled'),
      tick('failed'),
    ];
    for (const l of livenesses) {
      for (const r of [null, run('ok'), run('failed'), run('killed'), run('refused')]) {
        expect(foldCardState(cronCardState(l, r))).toBe(cronJobState(l, r));
      }
    }
    // A stalled or late cron says so, whatever its last run.
    expect(cronCardState(tick('stalled'), run('killed'))).toBe('stalled');
  });
});

describe('worstCronJob (the lane’s tail)', () => {
  it('is never with no crons, and never ranks below ok', () => {
    expect(worstCronJob([])).toEqual({ state: 'never', at: null });
    expect(
      worstCronJob([
        { liveness: { state: 'never' }, lastRun: null },
        { liveness: tick('ok'), lastRun: null },
      ]),
    ).toEqual({ state: 'ok', at: T });
  });

  it('takes the worst, dated by its own run, and the newest among equals', () => {
    expect(
      worstCronJob([
        { liveness: tick('ok'), lastRun: null },
        { liveness: tick('ok'), lastRun: run('failed') },
        { liveness: { state: 'running', since: T + 9 }, lastRun: null },
      ]),
    ).toEqual({ state: 'failed', at: T - 5 });
    expect(
      worstCronJob([
        { liveness: { ...tick('ok'), lastTickAt: T - 100 }, lastRun: null },
        { liveness: tick('ok'), lastRun: null },
      ]),
    ).toEqual({ state: 'ok', at: T });
  });
});

// ── A chained job's open run (B01-8c-2) ──────────────────────────────────────────────────────

const LIVENESSES: CronLiveness[] = [
  { state: 'never' },
  { state: 'running', since: T },
  { state: 'killed', since: T },
  tick('ok'),
  tick('late'),
  tick('stalled'),
  tick('failed'),
];
const LAST_RUNS = [null, run('ok'), run('failed'), run('killed'), run('refused'), run('capped')];
const open = (liveness: CronOpenRun['liveness']): CronOpenRun => ({
  liveness,
  startedAt: T - 600,
  progressAt: T - 60,
});

const arbLiveness = fc.constantFrom(...LIVENESSES);
const arbLastRun = fc.constantFrom(...LAST_RUNS);
const arbOpen = fc.option(
  fc.constantFrom<CronOpenRun['liveness']>('running', 'quiet', 'stopped').map(open),
  { nil: null },
);

describe('cronOpenRunAt (the open run the rule reads)', () => {
  const chain = (over: Partial<ChainState> = {}): ChainState => ({
    open: 1,
    steps: 3,
    progressAt: T,
    lines: 4,
    ...over,
  });
  it('is none for no run, an unchained run, or a closed chain', () => {
    expect(cronOpenRunAt(null, T)).toBeNull();
    expect(cronOpenRunAt(undefined, T)).toBeNull();
    expect(cronOpenRunAt({ startedAt: T, chain: null }, T)).toBeNull();
    expect(cronOpenRunAt({ startedAt: T, chain: chain({ open: 0 }) }, T)).toBeNull();
  });
  it('reads the chain by core’s chainLiveness at now', () => {
    const r = { startedAt: T - 5, chain: chain() };
    expect(cronOpenRunAt(r, T)).toEqual({ liveness: 'running', startedAt: T - 5, progressAt: T });
    expect(cronOpenRunAt(r, T + CHAIN_QUIET_MS + 1)?.liveness).toBe('quiet');
    expect(cronOpenRunAt(r, T + CRON_KILLED_AFTER_MS + 1)?.liveness).toBe('stopped');
  });
});

describe('the combining rule: a chained job’s open run', () => {
  it('a quiet chain is late, a stopped one cut off, a running one running — on an ok heartbeat', () => {
    // The case the heartbeat alone got wrong (8c-1's proof: a 15.6-minute quiet chain read *ok*).
    expect(cronCardState(tick('ok'), run('ok'), open('running'))).toBe('running');
    expect(cronCardState(tick('ok'), run('ok'), open('quiet'))).toBe('late');
    expect(cronCardState(tick('ok'), run('ok'), open('stopped'))).toBe('killed');
    expect(cronJobState(tick('ok'), run('ok'), open('quiet'))).toBe('late');
    expect(cronJobState(tick('ok'), run('ok'), open('stopped'))).toBe('failed');
  });

  it('a chain a corpus load started (no heartbeat) reads as its chain', () => {
    expect(cronCardState({ state: 'never' }, null, open('running'))).toBe('running');
    expect(cronJobState({ state: 'never' }, null, open('running'))).toBe('running');
  });

  it('a heartbeat already worse keeps its word', () => {
    expect(cronCardState(tick('stalled'), null, open('running'))).toBe('stalled');
    expect(cronCardState(tick('late'), null, open('running'))).toBe('late');
    expect(cronCardState(tick('ok'), run('failed'), open('running'))).toBe('failed');
    expect(cronCardState(tick('stalled'), null, open('stopped'))).toBe('stalled');
  });

  it('dates a state the chain set by the run: a running one from its start, else its last word', () => {
    const o = open('running');
    expect(cronJobAt(tick('ok'), run('ok'), 'running', o)).toBe(o.startedAt);
    const q = open('quiet');
    expect(cronJobAt(tick('ok'), run('ok'), 'late', q)).toBe(q.progressAt);
    const s = open('stopped');
    expect(cronJobAt(tick('ok'), run('ok'), 'failed', s)).toBe(s.progressAt);
    // A state the heartbeat set keeps the heartbeat's time.
    expect(cronJobAt(tick('stalled'), null, 'stalled', o)).toBe(T);
  });

  it('no open run is 8b-2’s answer, exactly', () => {
    for (const l of LIVENESSES) {
      for (const r of LAST_RUNS) {
        expect(cronCardState(l, r, null)).toBe(cronCardState(l, r));
        expect(cronJobState(l, r, null)).toBe(cronJobState(l, r));
      }
    }
  });

  // Mutation-checked: mapping `quiet` to `running` in CHAIN_CARD_STATE fails "never better than its
  // chain"; taking the better instead of the worse (`<` → `>` in `worseCardState`) fails "never
  // better than the heartbeat"; dropping `open` from `cronJobState`'s fold fails "the card folds".
  it('the card folds to the Overview’s state, at every input (property)', () => {
    fc.assert(
      fc.property(arbLiveness, arbLastRun, arbOpen, (l, r, o) => {
        expect(foldCardState(cronCardState(l, r, o))).toBe(cronJobState(l, r, o));
      }),
    );
  });

  it('is never better than the heartbeat, nor than the chain (property)', () => {
    const rank = (s: string) => CARD_STATES.indexOf(s as (typeof CARD_STATES)[number]);
    fc.assert(
      fc.property(arbLiveness, arbLastRun, arbOpen, (l, r, o) => {
        const card = cronCardState(l, r, o);
        expect(rank(card)).toBeLessThanOrEqual(rank(cronCardState(l, r)));
        if (o !== null) expect(rank(card)).toBeLessThanOrEqual(rank(CHAIN_CARD_STATE[o.liveness]));
      }),
    );
  });

  it('a live chain never reads ok or not recorded, a quiet one never running (property)', () => {
    fc.assert(
      fc.property(arbLiveness, arbLastRun, arbOpen, (l, r, o) => {
        const card = cronCardState(l, r, o);
        if (o !== null) expect(['ok', 'never']).not.toContain(card);
        if (o?.liveness === 'quiet' || o?.liveness === 'stopped') expect(card).not.toBe('running');
        if (o?.liveness === 'stopped') expect(['stalled', 'killed']).toContain(card);
      }),
    );
  });

  it('the rule over time: a chain that stops reporting walks running → late → cut off (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3 * CRON_KILLED_AFTER_MS }),
        fc.integer({ min: 0, max: 3 * CRON_KILLED_AFTER_MS }),
        (a, b) => {
          const [early, late] = a <= b ? [a, b] : [b, a];
          const chain: ChainState = { open: 1, steps: 2, progressAt: T, lines: 1 };
          const at = (dt: number) =>
            cronCardState(tick('ok'), run('ok'), cronOpenRunAt({ startedAt: T, chain }, T + dt));
          const rank = (s: string) => CARD_STATES.indexOf(s as (typeof CARD_STATES)[number]);
          // Monotone: a later look is never better; never cut off inside the action limit.
          expect(rank(at(late))).toBeLessThanOrEqual(rank(at(early)));
          if (early <= CRON_KILLED_AFTER_MS) expect(at(early)).not.toBe('killed');
        },
      ),
    );
  });

  it('the worst of a pipeline reads each cron’s open run', () => {
    expect(
      worstCronJob([
        { liveness: tick('ok'), lastRun: run('ok') },
        { liveness: tick('ok'), lastRun: run('ok'), open: open('quiet') },
      ]),
    ).toEqual({ state: 'late', at: T - 60 });
    expect(
      worstCronJob([
        { liveness: tick('ok'), lastRun: run('ok'), open: null },
        { liveness: { state: 'never' }, lastRun: null, open: open('running') },
      ]),
    ).toEqual({ state: 'running', at: T - 600 });
  });
});

describe('weatherLaneTail (the Weather lane)', () => {
  const ok = { liveness: tick('ok'), lastRun: run('ok') };
  it('is the worst of its crons in season', () => {
    expect(weatherLaneTail([ok, { ...ok, open: open('quiet') }], { seasonOpen: true })).toEqual({
      state: 'late',
      at: T - 60,
    });
    expect(weatherLaneTail([ok], { seasonOpen: true })).toEqual({ state: 'ok', at: T });
  });
  it('is quiet out of season unless something needs a look', () => {
    expect(weatherLaneTail([ok], { seasonOpen: false })).toEqual({ state: 'seasonShut', at: T });
    expect(weatherLaneTail([], { seasonOpen: false })).toEqual({ state: 'seasonShut', at: null });
    expect(
      weatherLaneTail([ok, { liveness: tick('ok'), lastRun: run('failed') }], {
        seasonOpen: false,
      }),
    ).toEqual({ state: 'failed', at: T - 5 });
  });
});
