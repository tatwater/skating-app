import {
  CHAIN_LINES_HEAD,
  CHAIN_LINES_MAX,
  CHAIN_QUIET_MS,
  CRON_FAILURE_CAUSES,
  CRON_KILLED_AFTER_MS,
  planChainLines,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  causesTotal,
  chainProgressOf,
  isOpenChain,
  logGaps,
  runOutcomeWordsAt,
  runRowTone,
} from './cronChain';
import {
  BUSY,
  CLOSED,
  FAILED_HEAD,
  KILLED,
  LONG,
  QUIET,
  RUNNING,
  STOPPED,
  weatherRun,
} from './cronChainFixtures';
import { at, NOW, ZONE } from './cronFixtures';
import { dayWords } from './cronFormat';
import type { RunChainView } from './cronViews';
import { causeWords, countLabel, countValueWords, DEFAULT_COUNT_LABELS } from './cronWords';

const open = (progressAt: number, steps = 5): { chain: RunChainView } => ({
  chain: { open: 1, steps, progressAt, lines: 0, linesDropped: 0 },
});
const plain = () => 'plain words';

describe('chainProgressOf', () => {
  it('is null for a run that isn’t chained', () => {
    expect(chainProgressOf(BUSY, NOW)).toBeNull();
    expect(chainProgressOf({ chain: null }, NOW)).toBeNull();
  });

  it('reads core’s rule at its edges, on the viewer’s clock', () => {
    const p = NOW - 3_600_000;
    expect(chainProgressOf(open(p), p + CHAIN_QUIET_MS, ZONE)?.state).toBe('running');
    expect(chainProgressOf(open(p), p + CHAIN_QUIET_MS + 1, ZONE)?.state).toBe('quiet');
    expect(chainProgressOf(open(p), p + CRON_KILLED_AFTER_MS, ZONE)?.state).toBe('quiet');
    expect(chainProgressOf(open(p), p + CRON_KILLED_AFTER_MS + 1, ZONE)?.state).toBe('stopped');
    // A clock behind the server's reads running, never a negative quiet.
    expect(chainProgressOf(open(p), p - 60_000, ZONE)?.state).toBe('running');
  });

  it('words each state, and a chain that hasn’t reported a step yet', () => {
    expect(chainProgressOf(RUNNING, NOW, ZONE)?.text).toBe('Running · step 9');
    expect(chainProgressOf(QUIET, NOW, ZONE)?.text).toBe('Step 12 · no word since 13:50');
    expect(chainProgressOf(STOPPED, NOW, ZONE)?.text).toBe('Cut off after step 4');
    expect(chainProgressOf(CLOSED, NOW, ZONE)?.text).toBe('Done in 77 steps');
    const p = at(14, 0);
    expect(chainProgressOf(open(p, 0), p + 1_000, ZONE)?.text).toBe('Running · starting');
    expect(chainProgressOf(open(p, 0), p + CHAIN_QUIET_MS + 1, ZONE)?.text).toBe(
      'Started · no word since 14:00',
    );
    expect(chainProgressOf(open(p, 0), p + CRON_KILLED_AFTER_MS + 1, ZONE)?.text).toBe(
      'Cut off before its first step',
    );
    expect(
      chainProgressOf({ chain: { ...(CLOSED.chain as RunChainView), steps: 1 } }, NOW)?.text,
    ).toBe('Done in 1 step');
  });

  it('names the quiet time with its day once it is another day', () => {
    expect(chainProgressOf(open(at(23, 50, 0, 1)), at(0, 10), ZONE)?.text).toBe(
      'Step 5 · no word since Tue 13 23:50',
    );
  });
});

describe('a run’s row', () => {
  it('is toned by its progress while open, amber when it met failures, else as before', () => {
    expect(runRowTone(RUNNING, NOW)).toBe('live');
    expect(runRowTone(QUIET, NOW)).toBe('warn');
    expect(runRowTone(STOPPED, NOW)).toBe('bad');
    expect(runRowTone(CLOSED, NOW)).toBe('warn');
    expect(runRowTone(LONG, NOW)).toBe('quiet');
    expect(runRowTone(FAILED_HEAD, NOW)).toBe('bad');
    expect(runRowTone(KILLED, NOW)).toBe('bad');
    expect(runRowTone(BUSY, NOW)).toBe('quiet');
    expect(runRowTone({ outcome: 'refused', chain: null, causes: [] }, NOW)).toBe('warn');
  });

  it('is amber on an OK run with parts that never reported back, quiet with none', () => {
    const ok = { outcome: 'ok' as const, chain: null, causes: [] };
    expect(runRowTone({ ...ok, counts: { unreported: 2, links: 27 } }, NOW)).toBe('warn');
    expect(runRowTone({ ...ok, counts: { unreported: 0, links: 27 } }, NOW)).toBe('quiet');
    expect(runRowTone({ ...ok, counts: null }, NOW)).toBe('quiet');
    expect(runRowTone(ok, NOW)).toBe('quiet');
    // A failed run stays as it was: the count never softens it.
    expect(runRowTone({ ...KILLED, counts: { unreported: 3 } }, NOW)).toBe('bad');
  });

  it('says how an open chain goes whatever the page’s words; a closed one the page’s first', () => {
    const page = () => 'page words';
    expect(runOutcomeWordsAt(RUNNING, NOW, ZONE, page, plain)).toBe('Running · step 9');
    expect(runOutcomeWordsAt(CLOSED, NOW, ZONE, page, plain)).toBe('page words');
    expect(runOutcomeWordsAt(CLOSED, NOW, ZONE, () => null, plain)).toBe('Done · 18 failed');
    expect(runOutcomeWordsAt(LONG, NOW, ZONE, undefined, plain)).toBe('Done');
    expect(runOutcomeWordsAt(KILLED, NOW, ZONE, undefined, plain)).toBe(
      'Cut off before it finished',
    );
    expect(runOutcomeWordsAt(FAILED_HEAD, NOW, ZONE, undefined, plain)).toBe(
      'The first batch failed: Open-Meteo answered 503 Service Unavailable',
    );
    expect(runOutcomeWordsAt({ ...FAILED_HEAD, error: null }, NOW, ZONE, undefined, plain)).toBe(
      'Failed',
    );
    expect(runOutcomeWordsAt(BUSY, NOW, ZONE, page, plain)).toBe('plain words');
  });

  it('is open only while a branch is', () => {
    expect(isOpenChain(RUNNING)).toBe(true);
    expect(isOpenChain(CLOSED)).toBe(false);
    expect(isOpenChain(BUSY)).toBe(false);
    expect(isOpenChain({ chain: null })).toBe(false);
  });

  it('counts its failures over every cause, ignoring a count that isn’t one', () => {
    expect(causesTotal(CLOSED.causes)).toBe(18);
    expect(causesTotal([])).toBe(0);
    expect(causesTotal([{ count: 2 }, { count: Number.NaN }, { count: -1 }])).toBe(2);
  });
});

describe('logGaps', () => {
  it('finds nothing unless the run says it dropped lines', () => {
    expect(logGaps([{ seq: 0 }, { seq: 5 }], 0)).toEqual([]);
  });

  it('is exactly what the server dropped, for any run’s lines, once they are all loaded', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 60 }), { maxLength: 30 }), (steps) => {
        // Replay the server's rule step by step, keeping the seqs it would keep.
        let state = { lines: 0, linesDropped: 0 };
        let kept: number[] = [];
        for (const incoming of steps) {
          const plan = planChainLines(state, incoming);
          if (plan.drop !== null) {
            const { from, to } = plan.drop;
            kept = kept.filter((s) => s < from || s >= to);
          }
          kept.push(...plan.insert.map((i) => i.seq));
          state = { lines: plan.lines, linesDropped: plan.linesDropped };
        }
        kept.sort((a, b) => a - b);
        const gaps = logGaps(
          kept.map((seq) => ({ seq })),
          state.linesDropped,
        );
        expect(kept.length).toBeLessThanOrEqual(CHAIN_LINES_MAX);
        expect(gaps.reduce((n, g) => n + g.count, 0)).toBe(state.linesDropped);
        if (state.linesDropped > 0) {
          expect(gaps).toEqual([{ afterSeq: CHAIN_LINES_HEAD - 1, count: state.linesDropped }]);
        }
      }),
    );
  });
});

describe('words', () => {
  it('names every cause the server can send, in plain words', () => {
    for (const cause of CRON_FAILURE_CAUSES) expect(causeWords[cause]).toBeTruthy();
    expect(Object.keys(causeWords)).toHaveLength(CRON_FAILURE_CAUSES.length);
    // D3: pipeline facts only.
    const all = Object.values(causeWords).join(' ').toLowerCase();
    for (const word of ['safe', 'ice', 'skate', 'frozen', 'good']) expect(all).not.toContain(word);
  });

  it('labels a count by the page’s words, the defaults, or the key humanized', () => {
    expect(countLabel('cellsStored')).toBe('Cells stored');
    expect(countLabel('cellsStored', { cellsStored: 'Cells' })).toBe('Cells');
    expect(countLabel('somethingNew')).toBe('Something new');
    expect(DEFAULT_COUNT_LABELS.weighted).toBe('Weighted calls');
  });

  it('writes a count by its key’s kind: ×10 weights, durations, lake days, whole counts', () => {
    expect(countValueWords('weighted', 36_516)).toBe('3,651.6');
    expect(countValueWords('weighted', 4_320)).toBe('432');
    expect(countValueWords('fetchMs', 3_157_000)).toBe('52 m 37');
    expect(countValueWords('fetchMsMax', 8_200)).toBe('8.2 s');
    // A lake day is UTC midnight of its date: the date, whatever the viewer's zone.
    expect(countValueWords('oldestOpenDay', Date.UTC(2026, 9, 13))).toBe('Tue 13 Oct');
    expect(countValueWords('cellsStored', 3_025)).toBe('3,025');
    expect(countValueWords('cells', Number.POSITIVE_INFINITY)).toBe('—');
  });

  it('writes a run’s day alone: today, this month, another month', () => {
    expect(dayWords(at(3, 0), NOW, ZONE)).toBe('Today');
    expect(dayWords(at(3, 0, 0, 1), NOW, ZONE)).toBe('Tue 13');
    expect(dayWords(at(3, 0, 0, 20), NOW, ZONE)).toBe('Thu 24 Sep');
  });

  it('builds a weather run from the fixtures with its chain and causes', () => {
    expect(weatherRun(NOW)).toMatchObject({ chain: null, causes: [] });
  });
});
