import type { Id } from '@skating/convex/dataModel';

import { at, cronRun, NOW, runId } from './cronFixtures';
import type { CronLogLineView, RunChainView, WeatherRunView } from './cronViews';

/**
 * **Chained runs on the boards' clock** (stories and tests only): the weather append's runs as the
 * server sends them once every run view carries its chain and causes (`WeatherRunView`, typed from
 * `api`) — running, quiet, stopped, closed with several causes, a head that failed, a chain cut off,
 * a long one that left lines out, a busy press (no chain), and their logs. "Now" is
 * {@link NOW}: Wed 14 Oct 2026, 14:12:30 in New York.
 */

export const APPEND = 'append daily weather archive';
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

const TEAGAN = { id: 'p_teagan' as Id<'profiles'>, name: 'Teagan', avatarUrl: null };

const chain = (over: Partial<RunChainView>): RunChainView => ({
  open: 0,
  steps: 0,
  progressAt: NOW,
  lines: 0,
  linesDropped: 0,
  ...over,
});

/** A weather run: a runs-list row with its chain and causes. */
export function weatherRun(startedAt: number, over: Partial<WeatherRunView> = {}): WeatherRunView {
  return {
    ...cronRun(APPEND, startedAt, { durationMs: null }),
    chain: null,
    causes: [],
    owed: null,
    owedUntil: null,
    ...over,
  };
}

const sample = (n: number) => `c:44.${String(120 + n).padStart(3, '0')},-71.${400 + n}`;

/** The append's counts for a run that asked for `cells`, `failed` of them failing. */
function appendCounts(cells: number, failed: number, steps: number) {
  return {
    registry: 3_043,
    pastDays: 3,
    cells,
    cellsStored: cells - failed,
    cellsFailed: failed,
    daysWritten: (cells - failed) * 3,
    calls: cells,
    weighted: cells * 12,
    fetchMs: steps * 41_000,
    fetchMsMax: 8_200,
  };
}

/** Running: a step ended a minute ago — *Running · step 9*. Pressed by hand, 3 timeouts so far. */
export const RUNNING = weatherRun(at(14, 0), {
  id: runId('append-running'),
  trigger: 'manual',
  by: TEAGAN,
  chain: chain({ open: 1, steps: 9, progressAt: at(14, 11, 20), lines: 12 }),
  counts: appendCounts(360, 3, 9),
  causes: [
    {
      cause: 'timeout',
      count: 3,
      sampleKey: sample(1),
      sampleText: 'Open-Meteo didn’t answer within 30 s',
      sampleAt: at(14, 6),
    },
  ],
});

/** Quiet: no step for 22 minutes — *Step 12 · no word since 13:50*. */
export const QUIET = weatherRun(at(13, 30), {
  id: runId('append-quiet'),
  chain: chain({ open: 1, steps: 12, progressAt: at(13, 50, 30), lines: 15 }),
  counts: appendCounts(480, 0, 12),
});

/** Stopped: past the action limit — *Cut off after step 4*. */
export const STOPPED = weatherRun(at(12, 40), {
  id: runId('append-stopped'),
  chain: chain({ open: 1, steps: 4, progressAt: at(13, 0), lines: 6 }),
  counts: appendCounts(160, 0, 4),
});

/** Closed yesterday at 03:00, 77 steps and five causes: *Done in 77 steps · 18 failed*. */
export const CLOSED = weatherRun(at(3, 0, 0, 1), {
  id: runId('append-closed'),
  chain: chain({ open: 0, steps: 77, progressAt: at(3, 48, 0, 1), lines: 165 }),
  durationMs: 48 * MIN + 12_000,
  finishedAt: at(3, 48, 12, 1),
  counts: appendCounts(3_043, 18, 77),
  causes: [
    {
      cause: 'timeout',
      count: 6,
      sampleKey: sample(2),
      sampleText: 'Open-Meteo didn’t answer within 30 s',
      sampleAt: at(3, 9, 0, 1),
    },
    {
      cause: 'rateLimit',
      count: 4,
      sampleKey: sample(3),
      sampleText: '429 Too Many Requests · daily API request limit exceeded',
      sampleAt: at(3, 21, 0, 1),
    },
    {
      cause: 'serverError',
      count: 2,
      sampleKey: sample(4),
      sampleText: '503 Service Unavailable',
      sampleAt: at(3, 22, 0, 1),
    },
    {
      cause: 'unreachable',
      count: 3,
      sampleKey: sample(5),
      sampleText: 'fetch failed · ECONNRESET',
      sampleAt: at(3, 30, 0, 1),
    },
    {
      cause: 'emptyAnswer',
      count: 3,
      sampleKey: sample(6),
      sampleText: 'A 200 with no hours in it',
      sampleAt: at(3, 41, 0, 1),
    },
  ],
});

/** A long run two days ago: 340 lines, the middle 40 left out. Clean. */
export const LONG = weatherRun(at(3, 0, 0, 2), {
  id: runId('append-long'),
  chain: chain({ open: 0, steps: 77, progressAt: at(3, 51, 0, 2), lines: 300, linesDropped: 40 }),
  durationMs: 51 * MIN,
  finishedAt: at(3, 51, 0, 2),
  counts: appendCounts(3_043, 0, 77),
});

/** The head failed on its first batch: the run closed at once, *failed*. */
export const FAILED_HEAD = weatherRun(at(3, 0, 0, 3), {
  id: runId('append-failed-head'),
  outcome: 'failed',
  chain: chain({ open: 0, steps: 0, progressAt: at(3, 0, 2, 3), lines: 2 }),
  durationMs: 2_100,
  finishedAt: at(3, 0, 2, 3),
  error: 'The first batch failed: Open-Meteo answered 503 Service Unavailable',
  counts: { registry: 3_043, pastDays: 3 },
  causes: [
    {
      cause: 'serverError',
      count: 1,
      sampleKey: sample(7),
      sampleText: '503 Service Unavailable',
      sampleAt: at(3, 0, 2, 3),
    },
  ],
});

/** Cut off: no word after step 2, closed when the next run began. */
export const KILLED = weatherRun(at(3, 0, 0, 4), {
  id: runId('append-killed'),
  outcome: 'killed',
  chain: chain({ open: 0, steps: 2, progressAt: at(3, 2, 0, 4), lines: 4 }),
  durationMs: 2 * MIN,
  finishedAt: at(3, 2, 0, 4),
  error: 'No word after step 2; closed when the next run began',
  counts: appendCounts(80, 0, 2),
});

/** A press while a run was going: a plain row, no chain, no counts. */
export const BUSY = weatherRun(at(13, 40), {
  id: runId('append-busy'),
  trigger: 'manual',
  by: TEAGAN,
  durationMs: 40,
  detail: 'A run of this job is already going',
});

/** The append's runs, newest first, for the pane. */
export const APPEND_RUNS: readonly WeatherRunView[] = [
  RUNNING,
  BUSY,
  CLOSED,
  LONG,
  FAILED_HEAD,
  KILLED,
];

const line = (seq: number, loggedAt: number, kind: string, text: string): CronLogLineView => ({
  seq,
  loggedAt,
  kind,
  text,
  dropped: null,
});

/** A chained run's kept lines, oldest first: the start, a line a step, the end; the middle dropped. */
export function chainLines(run: WeatherRunView): CronLogLineView[] {
  const t = run.startedAt;
  const c = run.chain;
  if (c === null) return [line(0, t, 'line', run.detail ?? 'did its work')];
  if (run.outcome === 'failed') {
    return [
      line(0, t, 'start', 'archive · yesterday · 3,043 cells to ask for'),
      line(1, t + 2_000, 'fail', run.error ?? 'failed'),
    ];
  }
  const total = c.lines + c.linesDropped;
  const out: CronLogLineView[] = [];
  for (let seq = 0; seq < total; seq++) {
    if (seq >= 200 && seq < total - 100 && c.linesDropped > 0) continue;
    const when = t + seq * 9_000;
    if (seq === 0)
      out.push(line(seq, when, 'start', 'archive · yesterday · 3,043 cells to ask for'));
    else if (c.open === 0 && seq === total - 1) {
      out.push(
        run.outcome === 'killed'
          ? line(seq, when, 'fail', run.error ?? 'cut off')
          : line(seq, when, 'stage', `Done in ${c.steps} steps`),
      );
    } else if (seq % 10 === 0) out.push(line(seq, when, 'stage', `step ${seq} · 40 cells`));
    else out.push(line(seq, when, 'line', `stored ${sample(seq % 50)} · 3 days`));
  }
  return out;
}

/** {@link NOW} less a day, for a test's arithmetic. */
export const YESTERDAY = NOW - DAY;
