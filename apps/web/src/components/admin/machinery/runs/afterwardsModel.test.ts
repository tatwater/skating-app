import { CATALOG_COVERAGE_COMMAND, REGION_STATS_COMMAND } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ZONE } from '../corpus/runFixtures';
import { afterwardsView, PAGE_NOW, READ_AT, REGION_RULE } from './afterwardsFixtures';
import { afterwardsModel, regionStatsLiveness } from './afterwardsModel';
import { AFTER_WORDS as W } from './commandWords';

const MIN = 60_000;
const model = (...a: Parameters<typeof afterwardsView>) =>
  afterwardsModel(afterwardsView(...a), READ_AT, PAGE_NOW, ZONE, REGION_RULE);

describe('the weather cells line', () => {
  it.each([
    ['synced', W.synced, 'quiet', '13:52'],
    ['waiting', W.waiting, 'warn', 'Asked 13:40'],
    ['notAskedFailed', W.notAskedFailed, 'dim', W.weekly],
    ['notAskedNothing', W.notAskedNothing, 'dim', W.weekly],
    ['notNeeded', W.notNeeded, 'dim', 'Last walk Sun'],
  ] as const)('%s', (cells, words, tone, sub) => {
    const m = model(cells).cells;
    expect(m.words).toBe(words);
    expect(m.tone).toBe(tone);
    expect(m.sub).toBe(sub);
  });

  it('says what it can when a time is missing', () => {
    const v = afterwardsView('waiting');
    const waiting = afterwardsModel(
      { ...v, cells: { ...v.cells, requestedAt: null } },
      READ_AT,
      PAGE_NOW,
      ZONE,
    ).cells;
    expect(waiting.sub).toBeNull();
    const none = afterwardsModel(
      {
        ...v,
        cells: { state: 'notInvalidating', completedAt: null, requestedAt: null, why: null },
      },
      READ_AT,
      PAGE_NOW,
      ZONE,
    ).cells;
    expect(none.sub).toBe(W.noWalk);
    const unexplained = afterwardsModel(
      { ...v, cells: { state: 'notAsked', completedAt: null, requestedAt: null, why: null } },
      READ_AT,
      PAGE_NOW,
      ZONE,
    ).cells;
    expect(unexplained.words).toBe(W.asksAtClose);
  });
});

describe('catalog coverage and region stats', () => {
  it('carry their commands to copy, exactly', () => {
    const m = model();
    expect(m.catalog.command).toBe(CATALOG_COVERAGE_COMMAND);
    expect(m.regionStats.command).toBe(REGION_STATS_COMMAND);
    expect(model('synced', 'finished', false).catalog.words).toBe(W.neverMeasured);
  });

  it('carry none from a deployment that states no tier, and the lines all the same', () => {
    const m = afterwardsModel(
      afterwardsView('synced', 'finished', true, false),
      READ_AT,
      PAGE_NOW,
      ZONE,
    );
    expect(m.catalog.command).toBeNull();
    expect(m.regionStats.command).toBeNull();
    expect(m.catalog.words).toBe(W.measured('1 Oct'));
    expect(m.regionStats.state).toBe('finished');
    expect(W.consoleUnknown).toBe(
      'This console can’t tell which deployment it’s on, so it offers no command to copy.',
    );
  });

  it('dates catalog coverage by its snapshot’s own day, in every zone', () => {
    const v = afterwardsView();
    for (const zone of ['Etc/GMT-14', 'Etc/GMT+11', 'UTC', ZONE]) {
      const m = afterwardsModel(v, READ_AT, PAGE_NOW, zone, REGION_RULE);
      expect(m.catalog.words).toBe(W.measured('1 Oct'));
      expect(m.catalog.tone).toBe('quiet');
    }
    const last = afterwardsModel(
      { ...v, catalog: { ...v.catalog, measuredOn: '2026-12-31' } },
      READ_AT,
      PAGE_NOW,
      'Etc/GMT+11',
    );
    expect(last.catalog.words).toBe(W.measured('31 Dec'));
  });

  it.each([
    ['never', 'never', 'Never run', 'dim'],
    ['running', 'running', 'Running', 'live'],
    ['late', 'late', 'Late · 10 min quiet', 'warn'],
    ['stalled', 'stalled', 'Stalled · 42 min quiet', 'bad'],
    ['finished', 'finished', 'Finished Sat 3 Oct', 'quiet'],
    ['failed', 'finished', 'Failed 12:44', 'bad'],
  ] as const)('region stats %s', (region, state, words, tone) => {
    const m = model('synced', region).regionStats;
    expect(m.state).toBe(state);
    expect(m.words.startsWith(words.split(' ')[0] as string)).toBe(true);
    if (region !== 'finished') expect(m.words).toBe(words);
    expect(m.tone).toBe(tone);
  });

  it('a running recompute’s sub-line says when it started; a finished one, what it wrote', () => {
    expect(model('synced', 'running').regionStats.sub).toBe('started 13:58');
    expect(model('synced', 'finished').regionStats.sub).toBe('5 states written');
    expect(model('synced', 'failed').regionStats.sub).toBeNull();
  });
});

describe('the recompute’s liveness, carried from the read to the page’s clock', () => {
  it('turns late and stalled on the page’s clock, not at the next read', () => {
    const run = afterwardsView('synced', 'running').regionStats.lastRun;
    if (run === null) throw new Error('fixture');
    expect(regionStatsLiveness(run, READ_AT, READ_AT, REGION_RULE).state).toBe('running');
    expect(regionStatsLiveness(run, READ_AT, READ_AT + 6 * MIN, REGION_RULE).state).toBe('late');
    expect(regionStatsLiveness(run, READ_AT, READ_AT + 40 * MIN, REGION_RULE).state).toBe(
      'stalled',
    );
  });

  it('is the rule read at the page’s clock from the inputs the read sends, for any gap', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 120 * MIN }),
        fc.integer({ min: 0, max: 120 * MIN }),
        (quiet, ahead) => {
          const progressAt = READ_AT - quiet;
          const liveness = REGION_RULE(
            { kind: 'region_stats', status: 'running', progressAt },
            READ_AT,
          );
          const run = {
            runId: 'r' as never,
            status: 'running' as const,
            liveness,
            livenessInputs: {
              self: { kind: 'region_stats', status: 'running' as const, progressAt },
              passes: [],
            },
            startedAt: progressAt,
            finishedAt: null,
            statesWritten: null,
          };
          const carried = regionStatsLiveness(run, READ_AT, READ_AT + ahead, REGION_RULE);
          const direct = REGION_RULE(
            { kind: 'region_stats', status: 'running', progressAt },
            READ_AT + ahead,
          );
          return carried.state === direct.state;
        },
      ),
    );
  });

  it('reads the inputs the read sends by core’s rule, when it sends them', () => {
    const run = afterwardsView('synced', 'running').regionStats.lastRun;
    if (run === null) throw new Error('fixture');
    // The beat the inputs carry wins over the read's verdict: 40 minutes quiet at the page.
    const withInputs = {
      ...run,
      livenessInputs: {
        self: {
          kind: 'region_stats',
          status: 'running' as const,
          progressAt: PAGE_NOW - 40 * MIN,
        },
        passes: [],
      },
    };
    expect(regionStatsLiveness(withInputs, READ_AT, PAGE_NOW, REGION_RULE).state).toBe('stalled');
    // Closed or marked: no inputs, the server's word.
    expect(
      regionStatsLiveness({ ...run, livenessInputs: null }, READ_AT, READ_AT, REGION_RULE).state,
    ).toBe('running');
  });

  it('a page clock behind the read never turns a verdict back', () => {
    const run = afterwardsView('synced', 'late').regionStats.lastRun;
    if (run === null) throw new Error('fixture');
    expect(regionStatsLiveness(run, READ_AT, READ_AT - 30 * MIN, REGION_RULE).state).toBe('late');
  });

  it('a finished run keeps the server’s word', () => {
    const run = afterwardsView('synced', 'finished').regionStats.lastRun;
    if (run === null) throw new Error('fixture');
    expect(regionStatsLiveness(run, READ_AT, PAGE_NOW + 99 * MIN)).toEqual({ state: 'finished' });
  });
});
