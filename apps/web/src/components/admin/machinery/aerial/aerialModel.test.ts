import {
  AERIAL_BUILD_STAGES,
  AERIAL_COUNTS,
  AERIAL_RATE_MIN_SPAN_MS,
  AERIAL_VERIFY_CHECKS,
  type AerialBuildStage,
  aerialCheckCountName,
  aerialStagePace,
  type ConsoleTier,
  D3_MUST_CATCH,
  d3Banned,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { runActions } from '../actions/actionsShown';
import type { AerialBuildPageView, AerialStageRunView } from '../machineryTypes';
import {
  assembleLate,
  assembleRefused,
  assembleStarting,
  assembleWriting,
  assembleWritingToday,
  at,
  BETWEEN_NOW,
  BUILT_NOW,
  between,
  buildRow,
  buildView,
  built,
  CAMPAIGN,
  checksFailed,
  earlierTiles,
  KILLED_SELECT_AT,
  LAST_NIGHT_NOW,
  lastNight,
  NOW,
  PILOT_CAMPAIGN,
  partial,
  pilot,
  STALLED_NOW,
  selectDone,
  selectRunning,
  selectRunningToday,
  stageEvents,
  stageRun,
  tilesDone,
  tilesFailed,
  tilesLate,
  tilesMarked,
  tilesRound2,
  tilesRunning,
  tilesRunningToday,
  tilesStaleCount,
  tilesStalled,
  tilesWaiting,
  twoAtOnce,
  verifyDone,
  verifyRunning,
  withWait,
  ZONE,
} from './aerialFixtures';
import {
  actionTargetOf,
  afterwardsOf,
  badgeOf,
  betweenLineOf,
  buildRowModel,
  buildStateAt,
  checksOf,
  endedWordsOf,
  FLY_COUNT_STALE_MS,
  failureOf,
  flyAppFor,
  flyCommandOf,
  flyLineOf,
  headlineStat,
  imageryBucketFor,
  kickerOf,
  machineOf,
  narrowedOf,
  quietOf,
  reportOf,
  rowLivenessAt,
  runLivenessAt,
  runsOf,
  scopeChip,
  sizeStat,
  spanOf,
  stageRowsOf,
  stageSegmentsOf,
  stageStateWords,
  stagesLine,
  tailRunOf,
  tailStateOf,
  watchOf,
} from './aerialModel';
import * as W from './aerialWords';

const MIN = 60_000;
const stateOf = (view: AerialBuildPageView, now: number) => buildStateAt(view, now);
const livenessOf = (view: AerialBuildPageView, now: number) => {
  const s = stateOf(view, now);
  return s.current === null ? ({ state: 'finished' } as const) : s.liveness;
};

/** Every state the page draws, at its own clock. */
const STATES: readonly [string, AerialBuildPageView, number][] = [
  ['select running', selectRunning(), at(13, 8)],
  ['select running today', selectRunningToday(), at(13, 8)],
  ['tiles running', tilesRunning().view, NOW],
  ['tiles round 2', tilesRound2().view, NOW],
  ['tiles today', tilesRunningToday(), NOW],
  ['tiles late', tilesLate(), NOW],
  ['tiles stalled', tilesStalled(), STALLED_NOW],
  ['tiles waiting', tilesWaiting(), STALLED_NOW],
  ['assemble starting', assembleStarting(), at(18, 16)],
  ['assemble writing', assembleWriting(), at(19, 2)],
  ['assemble today', assembleWritingToday(), at(19, 2)],
  ['assemble late', assembleLate(), at(19, 30)],
  ['verify running', verifyRunning(), at(20, 5)],
  ['tiles marked', tilesMarked(), at(18, 25)],
  ['tiles failed', tilesFailed(), at(18, 40)],
  ['assemble refused', assembleRefused(), at(21, 20)],
  ['checks failed', checksFailed(), at(20, 30)],
  ['between', between(), BETWEEN_NOW],
  ['built', built(), BUILT_NOW],
  ['earlier', earlierTiles(), at(17, 30)],
  ['partial', partial(), NOW],
  ['pilot', pilot(), NOW],
];

describe('the build page, state by state', () => {
  it.each([
    ['select running', 'running', 'Running', 'live'],
    ['tiles running', 'running', 'Running', 'live'],
    ['tiles late', 'running', 'Late · 34 min quiet', 'warn'],
    ['tiles stalled', 'running', 'Stalled · 2 h quiet', 'bad'],
    ['tiles waiting', 'running', 'Waiting until 18:42', 'warn'],
    ['tiles marked', 'failed', 'Marked failed · 18:20', 'bad'],
    ['tiles failed', 'failed', 'Failed', 'bad'],
    ['assemble refused', 'refused', 'Refused', 'bad'],
    ['checks failed', 'checksFailed', 'Checks failed', 'bad'],
    ['between', 'between', 'Nothing running', 'quiet'],
    ['built', 'built', 'Built and checked', 'quiet'],
  ] as const)('%s: phase %s, badge %s', (name, phase, words, tone) => {
    const [, view, now] = STATES.find((s) => s[0] === name) as (typeof STATES)[number];
    const state = stateOf(view, now);
    expect(state.phase).toBe(phase);
    const markedAt = state.phase === 'failed' ? (view.marked?.at ?? null) : null;
    expect(badgeOf(state.phase, livenessOf(view, now), markedAt, ZONE)).toEqual({ words, tone });
  });

  it('says nothing reported yet for a build with no row', () => {
    expect(badgeOf('nothing', { state: 'finished' }, null)).toEqual({
      words: W.BADGE.nothing,
      tone: 'quiet',
    });
  });

  it('re-runs core’s state on the page’s clock: the same answer as the server at its clock', () => {
    for (const [, view, now] of STATES) {
      const state = stateOf(view, now);
      expect(state.phase).toBe(view.phase);
      expect(state.current?.id ?? null).toBe(view.currentRunId);
    }
  });

  it('turns a running stage late on the second, with no new answer', () => {
    const { view } = tilesRunning(NOW, at(16, 6));
    expect(stateOf(view, at(16, 26)).liveness.state).toBe('running');
    expect(stateOf(view, at(16, 26, 1)).liveness.state).toBe('late');
    expect(stateOf(view, at(17, 46, 1)).liveness.state).toBe('stalled');
  });
});

describe('the kicker', () => {
  it('names the scope: whole region, a pilot by name, a partial build by its states', () => {
    expect(kickerOf(tilesRunning().view)).toBe('Summer aerial build · whole region · dev');
    expect(kickerOf(pilot())).toBe('Summer aerial build · pilot north · dev');
    expect(kickerOf(partial())).toBe('Summer aerial build · partial · NH, VT · dev');
    expect(kickerOf({ ...pilot(), pilotName: null })).toBe('Summer aerial build · pilot · dev');
    expect(
      kickerOf({ ...partial(), scope: { pass: 'archive', states: null, complete: false } }),
    ).toBe('Summer aerial build · partial · dev');
    // Narrowed but over every state (built on the current archive): no list of all seven.
    const every = ['NY', 'VT', 'NH', 'ME', 'MA', 'CT', 'RI'];
    expect(
      kickerOf({ ...partial(), scope: { pass: 'archive', states: every, complete: false } }),
    ).toBe('Summer aerial build · partial · dev');
    expect(kickerOf({ ...built(), isProd: true }, true)).toBe(
      'Summer aerial build · whole region · Production · Dry run',
    );
  });
});

describe('the Stages stat', () => {
  it('reads one done, the stage at work, and what is left', () => {
    const v = tilesRunning().view;
    expect(stagesLine(stateOf(v, NOW), livenessOf(v, NOW))).toBe(
      '1 done · tiles running · 2 to go',
    );
    const s = tilesStalled();
    expect(stagesLine(stateOf(s, STALLED_NOW), livenessOf(s, STALLED_NOW))).toBe(
      '1 done · tiles stalled · 2 to go',
    );
    const w = tilesWaiting();
    expect(stagesLine(stateOf(w, STALLED_NOW), livenessOf(w, STALLED_NOW))).toBe(
      '1 done · tiles waited on · 2 to go',
    );
    const b = built();
    expect(stagesLine(stateOf(b, BUILT_NOW), livenessOf(b, BUILT_NOW))).toBe('4 done');
    const r = assembleRefused();
    expect(stagesLine(stateOf(r, at(21, 20)), { state: 'finished' })).toBe(
      '2 done · assemble refused · 1 to go',
    );
  });

  it('tones each segment by its stage’s state', () => {
    const tone = (v: AerialBuildPageView, now: number) =>
      stageSegmentsOf(stateOf(v, now), livenessOf(v, now)).map((s) => s.tone);
    expect(tone(tilesRunning().view, NOW)).toEqual(['done', 'running', 'idle', 'idle']);
    expect(tone(tilesLate(), NOW)).toEqual(['done', 'late', 'idle', 'idle']);
    expect(tone(tilesStalled(), STALLED_NOW)).toEqual(['done', 'stalled', 'idle', 'idle']);
    expect(tone(tilesWaiting(), STALLED_NOW)).toEqual(['done', 'waiting', 'idle', 'idle']);
    expect(tone(tilesFailed(), at(18, 40))).toEqual(['done', 'failed', 'idle', 'idle']);
    expect(tone(earlierTiles(), at(17, 30))).toEqual(['done', 'dead', 'idle', 'idle']);
  });
});

describe('each stage’s headline, and its counts absent', () => {
  const head = (stage: AerialBuildStage, run: AerialStageRunView) => headlineStat(stage, run);

  it('select: thumbnails scored while it runs, cells once closed', () => {
    const open = selectRunning().stages[0]?.run as AerialStageRunView;
    expect(head('select', open)).toMatchObject({
      label: 'Thumbnails scored',
      value: '4,200',
      unit: 'of 9,800',
      tone: 'default',
    });
    expect(head('select', selectDone())).toMatchObject({
      label: 'Cells',
      value: '9,168',
      sub: '1,764 work tiles to cut',
    });
  });

  it('select today: not reported yet, never 0', () => {
    const open = selectRunningToday().stages[0]?.run as AerialStageRunView;
    expect(head('select', open)).toMatchObject({ value: W.NOT_REPORTED, tone: 'dim' });
    expect(head('select', stageRun('select'))).toMatchObject({
      label: 'Cells',
      value: W.NOT_REPORTED,
      sub: 'Work tiles: not reported yet',
    });
    expect(
      head('select', stageRun('select', { status: 'running', counts: { thumbnailsScored: 12 } })),
    ).toMatchObject({ value: '12' });
  });

  it('tiles: landed of the whole, the round; at the close the rounds and what never landed', () => {
    expect(head('tiles', tilesRunning().tiles)).toMatchObject({
      label: 'Work tiles landed',
      value: '1,204',
      unit: 'of 1,764',
      sub: 'Round 1',
    });
    expect(head('tiles', tilesFailed().stages[1]?.run as AerialStageRunView)).toMatchObject({
      sub: '3 rounds · 12 outstanding',
    });
    expect(head('tiles', tilesDone())).toMatchObject({ sub: '1 round' });
    expect(
      head('tiles', stageRun('tiles', { status: 'running', counts: { landed: 0, round: 0 } })),
    ).toMatchObject({ value: '0', sub: 'Checking what landed before' });
  });

  it('tiles today: the round not reported, and nothing landed reads not reported, never 0', () => {
    const run = tilesRunningToday().stages[1]?.run as AerialStageRunView;
    expect(head('tiles', run)).toMatchObject({ sub: 'Round: not reported yet' });
    expect(head('tiles', stageRun('tiles', { status: 'running' }))).toMatchObject({
      value: W.NOT_REPORTED,
      tone: 'dim',
    });
    expect(head('tiles', stageRun('tiles'))).toMatchObject({ sub: 'Rounds: not reported yet' });
    expect(head('tiles', stageRun('tiles', { counts: { landed: 3 } }))).toMatchObject({
      value: '3',
    });
  });

  it('assemble: written of the archive, the zoom, the rate and time left only from a rate', () => {
    const run = assembleWriting().stages[2]?.run as AerialStageRunView;
    expect(head('assemble', run)).toMatchObject({
      label: 'Written',
      value: '112',
      unit: 'of 262 GB',
      sub: 'Zoom 17 · 46 MB/s, about 54 m to go',
    });
    const today = assembleWritingToday().stages[2]?.run as AerialStageRunView;
    expect(head('assemble', today)).toMatchObject({
      sub: 'Zoom 17 · Write rate after two beats five minutes apart',
    });
    const starting = assembleStarting().stages[2]?.run as AerialStageRunView;
    expect(head('assemble', starting)).toMatchObject({
      value: W.NOT_REPORTED,
      sub: 'Zoom: not reported yet',
    });
    expect(
      head('assemble', stageRun('assemble', { counts: { bytesWritten: 4e9, writeMBps: 40 } })),
    ).toMatchObject({ value: '4.0', sub: '40 MB/s' });
  });

  it('verify: checks passed of those it runs, the counts check part-way, problems in red', () => {
    const run = verifyRunning().stages[3]?.run as AerialStageRunView;
    expect(head('verify', run)).toMatchObject({
      label: 'Checks passed',
      value: '3',
      unit: 'of 5',
      sub: 'Tile counts: 1,150 of 1,764 work tiles read',
      tone: 'default',
    });
    const failed = checksFailed().stages[3]?.run as AerialStageRunView;
    expect(head('verify', failed)).toMatchObject({ tone: 'bad', sub: '2 checks found problems' });
    expect(head('verify', stageRun('verify', { status: 'running' }))).toMatchObject({
      value: '0',
      sub: W.CHECKING,
    });
    expect(
      head('verify', stageRun('verify', { counts: { countsWorkTilesRead: 9 } })),
    ).toMatchObject({
      sub: 'Tile counts: 9 of not reported yet work tiles read',
    });
    expect(head('verify', stageRun('verify')).sub).toBeUndefined();
    expect(head('verify', stageRun('verify', { counts: { countsProblems: 1 } }))).toMatchObject({
      sub: '1 check found problems',
    });
  });

  it('size: the archive’s bytes in decimal gigabytes, or not reported', () => {
    expect(sizeStat(stageRun('assemble', { counts: { archiveBytes: 262e9 } }))).toMatchObject({
      value: '262',
      unit: 'GB',
    });
    expect(sizeStat(null)).toMatchObject({ value: W.NOT_REPORTED, tone: 'dim' });
  });
});

describe('the Fly line', () => {
  it('draws the laptop’s count with the time Fly’s listing gave it while tiles is the open stage', () => {
    const v = tilesRunning().view;
    expect(flyLineOf(stateOf(v, NOW), NOW, ZONE)).toBe(W.flyLine(23, '16:06'));
    expect(W.flyLine(1, '16:06')).toContain('1 of this build’s Machines was up');
  });

  it('times the count by machinesUpAt, never the heartbeat; an old count says when it was last taken', () => {
    // The heartbeat is 16:06; Fly's listing last answered at 15:20 (later ones failed).
    const { view } = tilesStaleCount();
    const line = flyLineOf(stateOf(view, NOW), NOW, ZONE);
    expect(line).toBe(W.flyLineStale(23, '15:20'));
    expect(line).toContain('last counted at 15:20');
    expect(line).not.toContain('16:06');
    // Exactly two beats old is still the count as taken; a second older is said to be old.
    const twoBeats = tilesRunning(NOW, NOW, { machinesUpAt: NOW - FLY_COUNT_STALE_MS }).view;
    expect(flyLineOf(stateOf(twoBeats, NOW), NOW, ZONE)).toContain('as your laptop last counted');
    expect(flyLineOf(stateOf(twoBeats, NOW + 1000), NOW + 1000, ZONE)).toContain('last counted at');
  });

  it('says the assembler is one Machine while assemble is open, and nothing for select or verify', () => {
    const a = assembleStarting();
    expect(flyLineOf(stateOf(a, at(18, 16)), at(18, 16))).toBe(W.FLY_ASSEMBLER);
    expect(flyLineOf(stateOf(selectRunning(), at(13, 8)), at(13, 8))).toBeNull();
    expect(flyLineOf(stateOf(verifyRunning(), at(20, 5)), at(20, 5))).toBeNull();
  });

  it('reads not counted yet until Fly’s listing has answered; nothing from a stage that has closed', () => {
    expect(flyLineOf(stateOf(tilesRunningToday(), NOW), NOW)).toBe(W.FLY_NOT_COUNTED);
    // A count with no time of its own is not timed by the heartbeat: not counted yet.
    const untimed = tilesRunning(NOW, at(16, 6)).view;
    const run = untimed.stages[1]?.run as AerialStageRunView;
    const noAt = buildView([
      selectDone(),
      { ...run, counts: run.counts.filter((c) => c.name !== 'machinesUpAt') },
    ]);
    expect(flyLineOf(stateOf(noAt, NOW), NOW)).toBe(W.FLY_NOT_COUNTED);
    // A closed tiles row still carrying its last count: the page draws no Fly line from it.
    const closed = buildView([
      selectDone(),
      tilesDone({ counts: { workTiles: 1764, landed: 1764, machinesUp: 23, machinesUpAt: NOW } }),
    ]);
    expect(flyLineOf(stateOf(closed, NOW), NOW)).toBeNull();
    expect(flyLineOf(stateOf(tilesMarked(), at(18, 25)), at(18, 25))).toBeNull();
    expect(flyLineOf(stateOf(tilesFailed(), at(18, 40)), at(18, 40))).toBeNull();
  });

  it('property: an open tiles row always says its count or that there is none; nothing else draws it', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<AerialBuildStage>('select', 'tiles', 'assemble', 'verify'),
        fc.constantFrom('running', 'succeeded', 'failed') as fc.Arbitrary<
          'running' | 'succeeded' | 'failed'
        >,
        fc.boolean(),
        fc.option(fc.nat(40), { nil: undefined }),
        fc.option(fc.integer({ min: 0, max: 300 }), { nil: undefined }),
        fc.integer({ min: 0, max: 300 }),
        (stage, status, marked, machines, countedMin, quietMin) => {
          const now = NOW;
          const counts: Record<string, number> = {};
          if (machines !== undefined) counts.machinesUp = machines;
          if (countedMin !== undefined) counts.machinesUpAt = now - countedMin * MIN;
          const run = stageRun(
            stage,
            {
              status,
              marked,
              startedAt: at(13, 9),
              progressAt: now - quietMin * MIN,
              counts,
            },
            now,
          );
          const line = flyLineOf(stateOf(buildView([run], now), now), now);
          const open = status === 'running' && !marked;
          if (!open) return line === null;
          if (stage === 'assemble') return line === W.FLY_ASSEMBLER;
          if (stage !== 'tiles') return line === null;
          if (machines === undefined || countedMin === undefined) return line === W.FLY_NOT_COUNTED;
          const old = countedMin * MIN > FLY_COUNT_STALE_MS;
          return (
            line?.includes(machines.toLocaleString('en-US')) === true &&
            line.includes('last counted at') === old
          );
        },
      ),
    );
  });
});

describe('time left', () => {
  it('property: never drawn without a positive write rate', () => {
    fc.assert(
      fc.property(
        fc.option(fc.double({ min: -5, max: 200, noNaN: true }), { nil: undefined }),
        fc.option(fc.nat({ max: 300_000_000_000 }), { nil: undefined }),
        fc.option(fc.nat({ max: 300_000_000_000 }), { nil: undefined }),
        (rate, written, total) => {
          const counts: Record<string, number> = {};
          if (rate !== undefined) counts.writeMBps = rate;
          if (written !== undefined) counts.bytesWritten = written;
          if (total !== undefined) counts.archiveBytes = total;
          const stat = headlineStat(
            'assemble',
            stageRun('assemble', { status: 'running', counts }),
          );
          const left = stat.sub?.includes('to go') === true;
          if (rate === undefined || rate <= 0) return !left;
          return left ? written !== undefined && total !== undefined && total > written : true;
        },
      ),
    );
  });

  it('is said only while assemble writes, always as about, never on a closed row', () => {
    const counts = { bytesWritten: 112e9, archiveBytes: 262e9, zoomWriting: 17, writeMBps: 46 };
    const open = headlineStat('assemble', stageRun('assemble', { status: 'running', counts }));
    expect(open.sub).toBe('Zoom 17 · 46 MB/s, about 54 m to go');
    for (const status of ['succeeded', 'failed'] as const) {
      expect(headlineStat('assemble', stageRun('assemble', { status, counts })).sub).toBe(
        'Zoom 17 · 46 MB/s',
      );
    }
    const marked = stageRun('assemble', { status: 'running', marked: true, counts });
    expect(headlineStat('assemble', marked).sub).toBe('Zoom 17 · 46 MB/s');
    // A rate near zero would be days: the rate is said, no time.
    const crawl = stageRun('assemble', {
      status: 'running',
      counts: { ...counts, writeMBps: 0.4 },
    });
    expect(headlineStat('assemble', crawl).sub).toBe('Zoom 17 · 0.4 MB/s');
  });
});

describe('the notes', () => {
  it('between stages: when the last finished and that the next hasn’t started', () => {
    expect(betweenLineOf(stateOf(between(), BETWEEN_NOW), BETWEEN_NOW, ZONE)).toBe(
      'Tiles finished at 18:02, 47 min ago, and assemble hasn’t started.',
    );
    expect(betweenLineOf(stateOf(built(), BUILT_NOW), BUILT_NOW)).toBeNull();
  });

  it('between stages: a next stage that ran before the last select needs running again, not starting', () => {
    const view = earlierTiles();
    expect(betweenLineOf(stateOf(view, at(17, 30)), at(17, 30), ZONE)).toBe(
      'Select finished at 17:09, 21 min ago, and tiles ran before the last select, so it needs running again.',
    );
  });

  it('a failure said where it happened; a tiles failure names its work tiles; a mark is its own', () => {
    expect(failureOf(stateOf(tilesFailed(), at(18, 40)))).toEqual({
      stage: 'tiles',
      lead: 'Tiles failed',
      error: '12 work tiles never landed after 3 rounds.',
      tiles:
        '12 work tiles never landed: 11/602/745, 11/603/745, 11/598/741, 11/611/737, 11/602/750 and 7 more.',
    });
    expect(failureOf(stateOf(assembleRefused(), at(21, 20)))).toMatchObject({
      lead: 'The assembler refused',
      tiles: null,
    });
    expect(failureOf(stateOf(tilesMarked(), at(18, 25)))).toBeNull();
    expect(failureOf(stateOf(built(), BUILT_NOW))).toBeNull();
    const noError = buildView([
      selectDone(),
      stageRun('tiles', { status: 'failed', startedAt: at(13, 9) }),
    ]);
    expect(failureOf(stateOf(noError, NOW))).toMatchObject({ error: W.NO_ERROR, tiles: null });
    const select = buildView([stageRun('select', { status: 'failed', refused: true })]);
    expect(failureOf(stateOf(select, NOW))).toMatchObject({ lead: 'Select refused' });
  });

  it('words a tiles failure with none named, one, and none more', () => {
    expect(W.neverLanded(1, ['a'])).toBe('1 work tile never landed: a.');
    expect(W.neverLanded(3, [])).toBe('3 work tiles never landed.');
    expect(W.neverLanded(2, ['a', 'b'])).toBe('2 work tiles never landed: a, b.');
  });
});

describe('the Stages table', () => {
  it('words each stage’s state, its start, how long it took and its runs', () => {
    const rows = (v: AerialBuildPageView, now: number) =>
      stageRowsOf(stateOf(v, now), livenessOf(v, now)).filter((r) => !r.attempt);
    const failed = rows(tilesFailed(), at(18, 40));
    expect(failed.map((r) => [r.name, r.state, r.tone, r.runs])).toEqual([
      ['Select', 'Done', 'quiet', '2 runs'],
      ['Tiles', 'Failed', 'bad', '2 runs'],
      ['Assemble', 'Not started', 'dim', null],
      ['Verify', 'Not started', 'dim', null],
    ]);
    expect(failed[1]?.tookMs).toBe(at(18, 11) - at(13, 9));
    expect(failed[2]?.runId).toBeNull();
    expect(rows(tilesRunning().view, NOW)[1]).toMatchObject({
      state: 'Running',
      tone: 'fg',
      tookMs: null,
    });
    expect(rows(tilesLate(), NOW)[1]).toMatchObject({ state: 'Late', tone: 'warn' });
    expect(rows(tilesStalled(), STALLED_NOW)[1]).toMatchObject({ state: 'Stalled', tone: 'bad' });
    expect(rows(tilesWaiting(), STALLED_NOW)[1]).toMatchObject({ state: 'Stalled', tone: 'warn' });
    expect(rows(tilesMarked(), at(18, 25))[1]).toMatchObject({
      state: 'Marked failed',
      tone: 'bad',
    });
    expect(rows(assembleRefused(), at(21, 20))[2]).toMatchObject({ state: 'Refused', tone: 'bad' });
    expect(rows(earlierTiles(), at(17, 30))[1]).toMatchObject({
      state: 'Ran before the last select',
      tone: 'dim',
    });
    expect(rows(built(), BUILT_NOW).map((r) => r.does)).toEqual(
      AERIAL_BUILD_STAGES.map((s) => s.does),
    );
  });

  it('draws each earlier run under its stage, newest first, by its own state: an abandoned one dimmed and saying why', () => {
    const all = (v: AerialBuildPageView, now: number) =>
      stageRowsOf(stateOf(v, now), livenessOf(v, now));
    const failed = all(tilesFailed(), at(18, 40));
    expect(failed.map((r) => [r.attempt, r.name, r.state, r.tone])).toEqual([
      [false, 'Select', 'Done', 'quiet'],
      [true, W.EARLIER_RUN, 'Done', 'dim'],
      [false, 'Tiles', 'Failed', 'bad'],
      // An earlier run that failed keeps its word, dimmed: history, not something to act on.
      [true, W.EARLIER_RUN, 'Failed', 'dim'],
      [false, 'Assemble', 'Not started', 'dim'],
      [false, 'Verify', 'Not started', 'dim'],
    ]);
    // Every key is unique, and an earlier run's is its row's id: a press shows that run.
    expect(new Set(failed.map((r) => r.key)).size).toBe(failed.length);
    for (const r of failed.filter((x) => x.attempt)) expect(r.key).toBe(r.runId);

    const night = all(lastNight(), LAST_NIGHT_NOW);
    expect(night.map((r) => [r.name, r.state, r.does === W.ABANDONED_NOTE])).toEqual([
      ['Select', 'Done', false],
      [W.EARLIER_RUN, W.STAGE_STATE.abandoned, true],
      ['Tiles', 'Done', false],
      ['Assemble', 'Done', false],
      ['Verify', 'Done', false],
    ]);
    expect(night[1]).toMatchObject({ tone: 'dim', tookMs: null, runs: null });

    // Two processes at once: the old select still holds the build and reads stalled, toned so.
    const two = all(twoAtOnce(), LAST_NIGHT_NOW);
    expect(two[1]).toMatchObject({ name: W.EARLIER_RUN, state: 'Stalled', tone: 'bad', does: '' });
  });
});

describe('the sections each state draws', () => {
  it('what to watch: select’s steps, tiles’ three, assemble’s start then two, verify’s steps, the uploads after assemble failed, else none', () => {
    const keys = (v: AerialBuildPageView, now: number) =>
      watchOf(stateOf(v, now), v.campaignId, v.flyApp, v.imageryBucket).map((w) => w.key);
    expect(keys(tilesRunning().view, NOW)).toEqual([
      'planetary-computer',
      'fly-api',
      'slowest-tile',
    ]);
    expect(keys(assembleWriting(), at(19, 2))).toEqual(['assembler-pace', 'unfinished-uploads']);
    expect(keys(assembleStarting(), at(18, 16))).toEqual([
      'assembler-start',
      'assembler-pace',
      'unfinished-uploads',
    ]);
    expect(keys(assembleRefused(), at(21, 20))).toEqual(['unfinished-uploads']);
    expect(keys(selectRunning(), at(13, 8))).toEqual(['select-steps']);
    expect(keys(verifyRunning(), at(20, 5))).toEqual(['verify-steps']);
    expect(keys(tilesFailed(), at(18, 40))).toEqual([]);
    expect(keys(built(), BUILT_NOW)).toEqual([]);
  });

  it('the uploads’ commands name this build’s campaign for spawn.sh', () => {
    const uploads = watchOf(
      stateOf(assembleRefused(), at(21, 20)),
      CAMPAIGN,
      'skating-imagery',
      'skating-imagery',
    )[0];
    expect(uploads?.commands.map((c) => c.command)).toEqual([
      'rclone backend list-multipart-uploads r2:skating-imagery',
      `scripts/aerial/spawn.sh status ${CAMPAIGN}`,
      'rclone backend cleanup r2:skating-imagery -o max-age=1h',
    ]);
  });

  it('what to check: only while the open stage is quiet; the relay line on assemble alone', () => {
    const q = (v: AerialBuildPageView, now: number) => quietOf(stateOf(v, now), livenessOf(v, now));
    expect(q(tilesRunning().view, NOW)).toBeNull();
    expect(q(tilesLate(), NOW)).toEqual({ relay: false });
    expect(q(tilesStalled(), STALLED_NOW)).toEqual({ relay: false });
    expect(q(tilesWaiting(), STALLED_NOW)).toEqual({ relay: false });
    expect(q(assembleLate(), at(19, 30))).toEqual({ relay: true });
    expect(q(tilesFailed(), at(18, 40))).toBeNull();
    const noBeat = buildView([stageRun('tiles', { status: 'running', progressAt: null })]);
    expect(q(noBeat, NOW)).toEqual({ relay: false });
  });

  it('your machine: core’s lines, the stage at hand alone; none once built; a nameless pilot says why', () => {
    const lines = (v: AerialBuildPageView, now: number) => machineOf(v, stateOf(v, now), 'dev');
    const running = lines(tilesRunning().view, NOW);
    expect(running?.commands.map((c) => c.command)).toEqual([
      `caffeinate -i scripts/aerial/run-aerial.sh ${CAMPAIGN}`,
      `caffeinate -i scripts/aerial/run-aerial.sh ${CAMPAIGN} --stage tiles`,
      `tail -f scripts/aerial/.scratch/run-${CAMPAIGN}.log`,
      'fly machine list --app skating-imagery',
      expect.stringContaining('xargs -r -n1 fly machine stop --app skating-imagery'),
    ]);
    expect(running?.pilotMissing).toBe(false);
    expect(lines(between(), BETWEEN_NOW)?.commands[1]?.command).not.toContain('--stage');
    expect(lines(checksFailed(), at(20, 30))?.commands[1]?.command).toContain('--stage verify');
    expect(lines(built(), BUILT_NOW)).toBeNull();
    expect(lines(pilot(), NOW)?.commands[0]?.command).toContain('--pilot north');
    const nameless = { ...pilot(), pilotName: null };
    const none = lines(nameless, NOW);
    expect(none?.pilotMissing).toBe(true);
    expect(none?.commands[0]?.command).toMatch(/^tail -f/);
  });

  it('your machine, by console: a production build’s run lines carry --prod; elsewhere none run a stage', () => {
    const on = (v: AerialBuildPageView, consoleTier: 'production' | 'dev' | 'unknown') =>
      machineOf(v, stateOf(v, NOW), consoleTier);
    const runs = (m: ReturnType<typeof on>) =>
      (m?.commands ?? []).map((c) => c.command).filter((c) => c.includes('run-aerial.sh'));
    const dev = tilesRunning().view;
    const prod = { ...dev, isProd: true };
    // On its own console: a production build's run lines carry --prod, a dev build's never do.
    expect(runs(on(prod, 'production'))).toEqual([
      `caffeinate -i scripts/aerial/run-aerial.sh ${CAMPAIGN} --prod`,
      `caffeinate -i scripts/aerial/run-aerial.sh ${CAMPAIGN} --stage tiles --prod`,
    ]);
    expect(on(prod, 'production')?.elsewhere).toBeNull();
    expect(runs(on(dev, 'dev')).every((c) => !c.includes('--prod'))).toBe(true);
    // On the other deployment's console: no line runs a stage, and it says where to go.
    for (const [view, consoleTier, ran] of [
      [dev, 'production', 'dev'],
      [prod, 'dev', 'production'],
    ] as const) {
      const m = on(view, consoleTier);
      expect(runs(m)).toEqual([]);
      expect(m?.elsewhere).toBe(W.machineElsewhere(ran));
      // Nor a Fly line: this console's app isn't the one the build cut on. The log stays.
      expect(m?.commands.map((c) => c.command)).toEqual([
        `tail -f scripts/aerial/.scratch/run-${CAMPAIGN}.log`,
      ]);
    }
    // A console that can't say which deployment it is on offers no stage either.
    const unknown = on(dev, 'unknown');
    expect(runs(unknown)).toEqual([]);
    expect(unknown?.elsewhere).toBe(W.MACHINE_CONSOLE_UNKNOWN);
    // Elsewhere, the pilot and narrowed notes give way: there is nothing here to run.
    const nameless = { ...pilot(), pilotName: null };
    expect(on(nameless, 'production')?.pilotMissing).toBe(false);
    expect(on(partial(), 'production')?.narrowed).toBe(false);
    // A view that doesn't say (no isProd) is read as this console's own.
    const { isProd: _drop, ...unsaid } = dev;
    expect(on(unsaid as AerialBuildPageView, 'dev')?.elsewhere).toBeNull();
  });

  it('your machine, narrowed: no line runs select again, the next stage alone between stages, and why', () => {
    const lines = (v: AerialBuildPageView, now: number) => machineOf(v, stateOf(v, now), 'dev');
    const runs = (v: AerialBuildPageView, now: number) =>
      (lines(v, now)?.commands ?? [])
        .map((c) => c.command)
        .filter((c) => c.includes('run-aerial.sh'));
    // `--states NH,VT`: carry on would pick the whole region; only tiles alone is given.
    expect(narrowedOf(partial())).toBe(true);
    expect(runs(partial(), NOW)).toEqual([
      `caffeinate -i scripts/aerial/run-aerial.sh ${CAMPAIGN} --stage tiles`,
    ]);
    expect(lines(partial(), NOW)?.narrowed).toBe(true);
    // Between stages, a narrowed build is carried on by the next stage alone.
    const scope = {
      pass: 'archive' as const,
      states: ['NH' as const, 'VT' as const],
      complete: false,
    };
    const narrowBetween = buildView(
      [
        selectDone({ scope }),
        tilesDone({ scope, startedAt: at(13, 9), finishedAt: at(18, 2), progressAt: at(18, 2) }),
      ],
      BETWEEN_NOW,
    );
    expect(runs(narrowBetween, BETWEEN_NOW)).toEqual([
      `caffeinate -i scripts/aerial/run-aerial.sh ${CAMPAIGN} --stage assemble`,
    ]);
    // A whole-region build is not narrowed; a pilot always is.
    expect(narrowedOf(tilesRunning().view)).toBe(false);
    expect(lines(tilesRunning().view, NOW)?.narrowed).toBe(false);
    expect(narrowedOf(pilot())).toBe(true);
    // A nameless pilot says it needs the name, not the narrowing too.
    expect(lines({ ...pilot(), pilotName: null }, NOW)?.narrowed).toBe(false);
  });

  it('the Fly command What to check draws is core’s listing, never the stop line', () => {
    expect(flyCommandOf(CAMPAIGN, 'skating-imagery')?.command).toBe(
      'fly machine list --app skating-imagery',
    );
    expect(flyCommandOf(PILOT_CAMPAIGN, 'skating-imagery-dev')?.command).toBe(
      'fly machine list --app skating-imagery-dev',
    );
    expect(flyCommandOf('not-a-campaign', 'skating-imagery')).toBeNull();
    expect(flyCommandOf(CAMPAIGN, null)).toBeNull();
  });

  it('every Fly line names this console’s own app, for its own builds only (D474)', () => {
    const dev = { ...tilesRunning().view, flyApp: 'skating-imagery-dev' };
    const prod = { ...dev, isProd: true, flyApp: 'skating-imagery' };
    expect(flyAppFor(dev, 'dev')).toBe('skating-imagery-dev');
    expect(flyAppFor(prod, 'production')).toBe('skating-imagery');
    // Another deployment's build, a console that can't tell, or an app the server couldn't name.
    expect(flyAppFor(prod, 'dev')).toBeNull();
    expect(flyAppFor(dev, 'production')).toBeNull();
    expect(flyAppFor(dev, 'unknown')).toBeNull();
    expect(flyAppFor({ ...dev, flyApp: null }, 'dev')).toBeNull();
    expect(flyAppFor({ isProd: false }, 'dev')).toBeNull();
    // On dev's console after the handover: the list, the stop line and the logs name dev's app.
    const fly = (machineOf(dev, stateOf(dev, NOW), 'dev')?.commands ?? [])
      .map((c) => c.command)
      .filter((c) => c.startsWith('fly '));
    expect(fly).toHaveLength(2);
    for (const c of fly) {
      expect(c).toContain('--app skating-imagery-dev');
      expect(c).not.toMatch(/--app skating-imagery( |$)/);
    }
    const logs = watchOf(stateOf(dev, NOW), CAMPAIGN, flyAppFor(dev, 'dev'), null).flatMap((w) =>
      w.commands.map((c) => c.command),
    );
    expect(logs).toContain('fly logs --app skating-imagery-dev');
    expect(logs).not.toContain(W.FLY_LOGS);
    // No app: no Fly line anywhere, the run lines and the log still there.
    const none = { ...dev, flyApp: null };
    const lines = (machineOf(none, stateOf(none, NOW), 'dev')?.commands ?? []).map(
      (c) => c.command,
    );
    expect(lines.some((c) => c.includes('fly '))).toBe(false);
    expect(lines.filter((c) => c.includes('run-aerial.sh'))).toHaveLength(2);
    expect(
      watchOf(stateOf(none, NOW), CAMPAIGN, null, null).flatMap((w) =>
        w.commands.map((c) => c.command),
      ),
    ).toEqual([]);
  });

  it('dev’s console after the handover with no FLY_APP prints no Fly line naming production’s app', () => {
    // The server names no app there (`flyAppOf`: production's is never a fallback past the
    // handover), so the list, the stop line, the logs and the failure's log line all go.
    for (const v of [
      { ...tilesRunning().view, isProd: false, flyApp: null },
      { ...tilesFailed(), isProd: false, flyApp: null },
      { ...assembleRefused(), isProd: false, flyApp: null, imageryBucket: null },
    ]) {
      const state = stateOf(v, at(21, 20));
      const app = flyAppFor(v, 'dev');
      expect(app).toBeNull();
      const printed = [
        ...(machineOf(v, state, 'dev')?.commands ?? []).map((c) => c.command),
        ...watchOf(state, CAMPAIGN, app, imageryBucketFor(v, 'dev')).flatMap((w) =>
          w.commands.map((c) => c.command),
        ),
        ...[flyCommandOf(CAMPAIGN, app)?.command ?? ''],
      ];
      for (const c of printed) {
        expect(c).not.toMatch(/^fly /);
        expect(c).not.toContain('skating-imagery');
      }
      // The run lines and the log stay: the build is this console's own.
      expect(printed.some((c) => c.includes('run-aerial.sh'))).toBe(true);
    }
  });

  it('the uploads’ rclone lines name this console’s own bucket, for its own builds only (D474)', () => {
    const failed = assembleRefused();
    const now = at(21, 20);
    const rclone = (v: typeof failed, tier: ConsoleTier) =>
      watchOf(stateOf(v, now), CAMPAIGN, flyAppFor(v, tier), imageryBucketFor(v, tier))
        .flatMap((w) => w.commands.map((c) => c.command))
        .filter((c) => c.startsWith('rclone '));
    // Dev's console after the handover prints dev's bucket, never production's.
    const dev = { ...failed, isProd: false, imageryBucket: 'gli-imagery-dev' };
    expect(rclone(dev, 'dev')).toEqual([
      'rclone backend list-multipart-uploads r2:gli-imagery-dev',
      'rclone backend cleanup r2:gli-imagery-dev -o max-age=1h',
    ]);
    // Production's console, its own build.
    const prod = { ...failed, isProd: true, imageryBucket: 'skating-imagery' };
    expect(rclone(prod, 'production')).toEqual([
      'rclone backend list-multipart-uploads r2:skating-imagery',
      'rclone backend cleanup r2:skating-imagery -o max-age=1h',
    ]);
    // Another deployment's build, a console that can't tell, or no bucket the server could name:
    // no rclone line, and spawn.sh's status still there.
    for (const [v, tier] of [
      [prod, 'dev'],
      [dev, 'production'],
      [dev, 'unknown'],
      [{ ...dev, imageryBucket: null }, 'dev'],
    ] as const) {
      expect(rclone(v, tier), `${v.isProd} on ${tier}`).toEqual([]);
      expect(
        watchOf(stateOf(v, now), CAMPAIGN, null, imageryBucketFor(v, tier))[0]?.commands,
      ).toEqual([
        {
          comment: 'Is an assembler up? (it must print none)',
          command: `scripts/aerial/spawn.sh status ${CAMPAIGN}`,
        },
      ]);
    }
  });

  it('past the handover, no console but production’s ever prints production’s bucket in a cleanup line', () => {
    const failed = assembleRefused();
    const now = at(21, 20);
    let printed = 0;
    fc.assert(
      fc.property(
        fc.constantFrom<ConsoleTier>('production', 'dev', 'unknown'),
        fc.boolean(),
        fc.option(fc.constantFrom('skating-imagery', 'gli-imagery-dev', 'other-bucket'), {
          nil: null,
        }),
        (tier, isProd, served) => {
          // The bucket a console's server names (`imageryBucketOf`): production's only on
          // production's own host, or on dev until the handover, when dev's builds do go there.
          // Past it, dev's server names dev's own or none, which is what's modeled here.
          const imageryBucket =
            tier !== 'production' && served === 'skating-imagery' ? null : served;
          const v = { ...failed, isProd, imageryBucket };
          const cleanup = watchOf(stateOf(v, now), CAMPAIGN, null, imageryBucketFor(v, tier))
            .flatMap((w) => w.commands.map((c) => c.command))
            .filter((c) => c.startsWith('rclone backend cleanup'));
          if (tier !== 'production') {
            for (const c of cleanup) expect(c).not.toMatch(/r2:skating-imagery( |$)/);
          }
          // A build recorded on production prints a cleanup on production's console alone.
          if (isProd && tier !== 'production') expect(cleanup).toEqual([]);
          printed += cleanup.length;
        },
      ),
      { numRuns: 500 },
    );
    // The property met consoles that do print a cleanup, not only ones that print none.
    expect(printed).toBeGreaterThan(0);
  });

  it('checks: listed for checks failed (the optional one only once it reported), with the report', () => {
    const c = checksOf(stateOf(checksFailed(), at(20, 30)));
    expect(c?.map((x) => [x.label, x.problems])).toEqual([
      ['The archive', 0],
      ['Tile counts', 3],
      ['Copied work tiles', 0],
      ['Spot reads', 0],
      ['Flight dates', 2],
    ]);
    expect(reportOf(stateOf(checksFailed(), at(20, 30)))).toBe(
      'scripts/aerial/.scratch/naip-20261201/report/index.html',
    );
    expect(checksOf(stateOf(tilesRunning().view, NOW))).toBeNull();
    expect(reportOf(stateOf(tilesRunning().view, NOW))).toBeNull();
    const withReader = buildView([
      selectDone(),
      tilesDone(),
      stageRun('assemble', { startedAt: at(18, 14) }),
      verifyDone({ counts: { archiveProblems: 0, pmtilesshowProblems: 0 } }),
    ]);
    expect(checksOf(stateOf(withReader, BUILT_NOW))?.at(-1)).toEqual({
      label: 'The pmtiles reader',
      problems: 0,
    });
  });
});

describe('Afterwards', () => {
  it('draws the archive, its flights, the cells and the off-season keys for a build built and checked', () => {
    expect(afterwardsOf(stateOf(built(), BUILT_NOW))).toEqual({
      archive: 'dev/naip/naip-summer-20261201.pmtiles',
      sizeBytes: 262_000_000_000,
      tiles: 8_712_450,
      flown: { first: '2018-06-02', last: '2025-08-14' },
      cellsDated: 9168,
      offSeason: {
        total: 86,
        noLeafOn: 6,
        allTurned: 80,
        keys: [
          { why: 'noLeafOn', keys: expect.arrayContaining(['me_4406915']) },
          { why: 'allTurned', keys: expect.any(Array) },
        ],
      },
      report: 'scripts/aerial/.scratch/naip-20261201/report/index.html',
    });
  });

  it('is never drawn for a verify that failed, or for any build not built', () => {
    for (const [name, view, now] of STATES) {
      const a = afterwardsOf(stateOf(view, now));
      if (name === 'built') expect(a).not.toBeNull();
      else expect(a).toBeNull();
    }
  });

  it('reads not reported where the rows wrote nothing', () => {
    const bare = buildView([
      stageRun('select', { startedAt: at(13, 2) }),
      stageRun('tiles', { startedAt: at(13, 9) }),
      stageRun('assemble', { startedAt: at(18, 14) }),
      stageRun('verify', { startedAt: at(19, 47) }),
    ]);
    expect(afterwardsOf(stateOf(bare, BUILT_NOW))).toEqual({
      archive: null,
      sizeBytes: null,
      tiles: null,
      flown: null,
      cellsDated: null,
      offSeason: { total: null, noLeafOn: null, allTurned: null, keys: [] },
      report: null,
    });
  });

  it('words a flight span and the off-season counts', () => {
    expect(W.flownWords('2018-06-02', '2025-08-14')).toBe('2 Jun 2018 – 14 Aug 2025');
    expect(W.offSeasonWords(86, 6, 80)).toBe('86 cells · 6 with no summer flight · 80 turned');
    expect(W.offSeasonWords(1, null, 1)).toBe('1 cell · 1 turned');
    expect(W.sizeWords(4_200_000_000)).toBe('4.2 GB');
  });
});

describe('the tail', () => {
  it('shows the picked stage, else the open one, else the shown one', () => {
    const v = tilesFailed();
    const s = stateOf(v, at(18, 40));
    expect(tailRunOf(s, null)?.stage).toBe('tiles');
    const select = v.stages[0]?.run?.id ?? null;
    expect(tailRunOf(s, select)?.stage).toBe('select');
    const attempt = v.stages[1]?.attempts[0]?.id ?? null;
    expect(tailRunOf(s, attempt)?.id).toBe(attempt);
    expect(tailRunOf(s, 'nope' as never)?.stage).toBe('tiles');
    const t = tilesRunning().view;
    expect(tailRunOf(stateOf(t, NOW), null)?.stage).toBe('tiles');
  });

  it('draws live while a row writes, failed once failed or marked, else finished', () => {
    expect(tailStateOf(tilesRunning().tiles)).toBe('live');
    // Abandoned: open on the record, writing nothing more — history.
    expect(tailStateOf(tilesRunning().tiles, true)).toBe('finished');
    expect(tailStateOf(stageRun('tiles', { status: 'failed' }))).toBe('failed');
    expect(tailStateOf(stageRun('tiles', { status: 'running', marked: true }))).toBe('failed');
    expect(tailStateOf(stageRun('tiles'))).toBe('finished');
  });
});

describe('the span', () => {
  it('starts at the oldest row and ends at the newest close once the build has ended', () => {
    expect(spanOf(built(), 'built')).toEqual({ startedAt: at(13, 2), endedAt: at(20, 21) });
    expect(spanOf(tilesRunning().view, 'running')).toEqual({ startedAt: at(13, 2), endedAt: null });
    expect(spanOf(between(), 'between').endedAt).toBeNull();
    expect(spanOf({ stages: [] }, 'nothing')).toEqual({ startedAt: null, endedAt: null });
  });

  it('collects every row, attempts included', () => {
    expect(runsOf(tilesFailed())).toHaveLength(4);
  });
});

describe('the builds list', () => {
  it('a running build: its open row re-read on the page’s clock', () => {
    const row = buildRow(tilesRunning().view);
    expect(buildRowModel(row, NOW, ZONE)).toMatchObject({
      id: CAMPAIGN,
      title: CAMPAIGN,
      state: { label: 'running', tone: 'lit' },
      kind: { label: 'whole region' },
      sub: 'Tiles running · Started 13:02',
      age: '4 min',
      live: 'running',
    });
    expect(buildRowModel(row, at(16, 40), ZONE)).toMatchObject({
      state: { label: 'late', tone: 'warn' },
      sub: 'Tiles late · Started 13:02',
    });
    expect(buildRowModel(row, at(19, 0), ZONE)).toMatchObject({
      state: { label: 'stalled', tone: 'bad' },
    });
    expect(rowLivenessAt({ ...row, current: null }, NOW)).toBe(row.liveness);
  });

  it('every phase’s chip and the stage it reached', () => {
    const model = (v: AerialBuildPageView, now: number) => buildRowModel(buildRow(v), now, ZONE);
    expect(model(between(), BETWEEN_NOW)).toMatchObject({
      state: { label: 'between stages' },
      sub: 'Tiles finished · Started 13:02',
      live: null,
    });
    expect(model(tilesFailed(), at(18, 40))).toMatchObject({
      state: { label: 'failed', tone: 'bad' },
      sub: 'Tiles failed · Started 09:02',
    });
    expect(model(assembleRefused(), at(21, 20))).toMatchObject({
      state: { label: 'refused', tone: 'bad' },
      sub: 'Assemble refused · Started 13:02',
    });
    expect(model(checksFailed(), at(20, 30))).toMatchObject({
      state: { label: 'checks failed' },
      sub: 'Checks failed · Started 13:02',
    });
    expect(model(built(), BUILT_NOW)).toMatchObject({
      state: { label: 'built', tone: 'ok' },
      sub: 'Built and checked · Started 13:02',
      age: '20:21',
    });
    expect(model(tilesWaiting(), STALLED_NOW).state).toEqual({ label: 'waiting', tone: 'warn' });
    const noBeat = buildView([stageRun('tiles', { status: 'running', progressAt: null })]);
    expect(model(noBeat, NOW).state).toEqual({ label: 'no heartbeat', tone: 'warn' });
    expect(model(noBeat, NOW).sub).toBe('Tiles running · Started 13:02');
    const nothing = { ...buildRow(built()), phase: 'nothing' as const, phaseStage: null };
    expect(buildRowModel(nothing, BUILT_NOW, ZONE)).toMatchObject({
      state: { label: 'nothing yet' },
      sub: 'Started 13:02',
    });
  });

  it('a scope chip: pilot, partial or the whole region', () => {
    expect(scopeChip(buildRow(pilot())).label).toBe('pilot');
    expect(scopeChip(buildRow(partial())).label).toBe('partial');
    expect(scopeChip(buildRow(built())).label).toBe('whole region');
  });

  it('dates an old build by its day', () => {
    const row = { ...buildRow(built()), lastHeartbeatAt: at(20, 21) - 30 * 86_400_000 };
    expect(buildRowModel(row, BUILT_NOW, ZONE).age).toBe('1 Nov');
  });
});

describe('every word on the page (D3)', () => {
  /** Every string the words module holds or builds, at sample arguments. */
  function everyWord(): string[] {
    const out: string[] = [];
    const visit = (v: unknown) => {
      if (typeof v === 'string') out.push(v);
      else if (typeof v === 'function') {
        const f = v as (...a: unknown[]) => unknown;
        const samples: unknown[][] = [
          [3, 'tiles', 'assemble'],
          ['tiles', '18:02', '47 min', 'assemble'],
          ['16:10'],
          [CAMPAIGN],
          [12, ['a', 'b']],
          ['2018-06-02', '2025-08-14'],
          [86, 6, 80],
          [2, 'x', 1],
        ];
        for (const args of samples) {
          try {
            visit(f(...args));
          } catch {
            // A sample a builder doesn't take.
          }
        }
      } else if (Array.isArray(v)) v.forEach(visit);
      else if (v !== null && typeof v === 'object') Object.values(v).forEach(visit);
    };
    visit(W);
    return out;
  }

  it('holds the banned phrase list to its own must-catch phrases', () => {
    for (const phrase of D3_MUST_CATCH) expect(d3Banned(phrase), phrase).not.toBeNull();
  });

  it('says nothing banned, in any word or sentence', () => {
    const words = everyWord();
    expect(words.length).toBeGreaterThan(150);
    for (const w of words) expect(d3Banned(w), w).toBeNull();
  });

  it('says nothing banned in any state’s headline, notes or rows', () => {
    for (const [, view, now] of STATES) {
      const state = stateOf(view, now);
      const lv = livenessOf(view, now);
      const texts = [
        kickerOf(view),
        badgeOf(state.phase, lv, null, ZONE).words,
        stagesLine(state, lv),
        ...stageRowsOf(state, lv).flatMap((r) => [r.state, r.does, r.runs ?? '']),
        flyLineOf(state, now, ZONE) ?? '',
        betweenLineOf(state, now, ZONE) ?? '',
        failureOf(state)?.lead ?? '',
        failureOf(state)?.tiles ?? '',
        ...(state.shown === null
          ? []
          : Object.values(headlineStat(state.shown.stage, state.shown))),
        buildRowModel(buildRow(view), now, ZONE).sub,
      ];
      for (const t of texts) expect(d3Banned(String(t)), String(t)).toBeNull();
    }
  });
});

describe('the words that name a pace say core’s number, never a copy of it', () => {
  // The gaps are provisional and tuned from the first run in a one-line change to core; a minute
  // count spelled in a sentence here would go on saying the old one.
  it('says each stage’s late quiet from its pace', () => {
    const minutes = (stage: AerialBuildStage) => aerialStagePace(stage).lateAfterMs / 60_000;
    expect(W.WATCH_SELECT_STEPS.trips).toContain(`Late here (${minutes('select')} minutes quiet)`);
    expect(W.WATCH_ASSEMBLER_START.trips).toContain(
      `Late here (${minutes('assemble')} minutes quiet)`,
    );
    expect(W.WATCH_VERIFY_STEPS.trips).toContain(`Late here (${minutes('verify')} minutes quiet)`);
  });

  it('says the rate waits on beats five minutes apart because core’s rule does', () => {
    expect(AERIAL_RATE_MIN_SPAN_MS).toBe(5 * 60_000);
    expect(W.NO_RATE_YET).toContain('five minutes apart');
  });
});

describe('one word for one state', () => {
  it('the badge of a build that failed or refused says its stage row’s word, and so does the Ended stat', () => {
    for (const [name, view, now] of STATES) {
      const state = stateOf(view, now);
      const lv = livenessOf(view, now);
      const rows = stageRowsOf(state, lv);
      const row = rows.find((r) => r.stage === state.stage);
      if ((state.phase === 'failed' || state.phase === 'refused') && state.shown?.marked !== true) {
        expect(badgeOf(state.phase, lv, null, ZONE).words, name).toBe(row?.state);
      }
      const ended = endedWordsOf(state);
      if (state.current !== null) {
        expect(ended, name).toBeNull();
      } else if (state.shown !== null) {
        const entry = state.stages.find((s) => s.run === state.shown);
        expect(ended, name).toBe(stageStateWords(entry?.state ?? 'done'));
      }
    }
  });

  it('a refusal reads refused on the whole page: badge, table, stat, stages line, list chip and sub-line', () => {
    const view = assembleRefused();
    const now = at(21, 20);
    const state = stateOf(view, now);
    const lv = livenessOf(view, now);
    expect(state.phase).toBe('refused');
    expect(badgeOf(state.phase, lv, null, ZONE).words).toBe('Refused');
    expect(stageRowsOf(state, lv).find((r) => r.stage === 'assemble')?.state).toBe('Refused');
    expect(endedWordsOf(state)).toBe('Refused');
    expect(stagesLine(state, lv)).toContain('assemble refused');
    const row = buildRowModel(buildRow(view), now, ZONE);
    expect(row.state.label).toBe('refused');
    expect(row.sub).toMatch(/^Assemble refused/);
    // And nothing on it says failed.
    const said = [
      badgeOf(state.phase, lv, null, ZONE).words,
      endedWordsOf(state),
      stagesLine(state, lv),
      row.state.label,
      row.sub,
    ].join(' ');
    expect(said).not.toMatch(/failed/i);
  });

  it('a failure reads failed in the same places; a mark keeps its own words in the table', () => {
    const failed = stateOf(tilesFailed(), at(18, 40));
    expect(endedWordsOf(failed)).toBe('Failed');
    expect(badgeOf(failed.phase, { state: 'finished' }, null, ZONE).words).toBe('Failed');
    expect(stageStateWords('failed', true)).toBe('Marked failed');
    expect(endedWordsOf(stateOf(between(), BETWEEN_NOW))).toBe('Done');
  });
});

describe('the Stages stat’s line', () => {
  it('breaks only after a dot: every part and the space before each dot are non-breaking', () => {
    expect(W.unbroken('2 done · assemble refused · 1 to go')).toBe(
      '2\u00a0done\u00a0· assemble\u00a0refused\u00a0· 1\u00a0to\u00a0go',
    );
    expect(W.unbroken('4 done')).toBe('4\u00a0done');
  });
});

describe('a stage’s error, as a sentence', () => {
  it('capitalizes a plain first word and ends on a period, leaving the words alone', () => {
    expect(W.asSentence('nothing was read or written')).toBe('Nothing was read or written.');
    expect(W.asSentence('this image’s assembler writes v3; nothing was read')).toBe(
      'This image’s assembler writes v3; nothing was read.',
    );
    expect(W.asSentence('Already a sentence.')).toBe('Already a sentence.');
    expect(W.asSentence('Is it?')).toBe('Is it?');
    expect(W.asSentence('  spaced  ')).toBe('Spaced.');
    expect(W.asSentence('')).toBe('');
  });

  it('never capitalizes a path, a key, a flag or a number', () => {
    expect(W.asSentence('scripts/aerial/.scratch missing')).toBe(
      'scripts/aerial/.scratch missing.',
    );
    expect(W.asSentence('naip-20261201 has no manifest')).toBe('naip-20261201 has no manifest.');
    expect(W.asSentence('--stage needs a name')).toBe('--stage needs a name.');
    expect(W.asSentence('spawn.sh exited 1')).toBe('spawn.sh exited 1.');
    expect(W.asSentence('12 work tiles never landed')).toBe('12 work tiles never landed.');
    expect(W.asSentence('rclone copyto failed: 403')).toBe('rclone copyto failed: 403.');
    expect(W.asSentence('fly: no machines')).toBe('fly: no machines.');
  });

  it('property: the words are the error’s own, at most its first letter raised and a period added', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (raw) => {
        const t = raw.trim();
        const out = W.asSentence(raw);
        if (t === '') return out === '';
        const body = out.endsWith('.') && !/[.!?…:]["”’)]*$/.test(t) ? out.slice(0, -1) : out;
        return (
          body.slice(1) === t.slice(1) && body.charAt(0).toLowerCase() === t.charAt(0).toLowerCase()
        );
      }),
    );
  });
});

describe('every count named', () => {
  it('names every count core lists and every verify check’s problems, from the one map', () => {
    for (const name of Object.values(AERIAL_COUNTS)) {
      expect(W.COUNT_LABELS[name], name).toBeDefined();
    }
    for (const c of AERIAL_VERIFY_CHECKS) {
      expect(W.COUNT_LABELS[aerialCheckCountName(c.check)], c.check).toBeDefined();
    }
  });

  it('gives no key a raw label, and no two counts one stage writes the same label', () => {
    for (const [key, label] of Object.entries(W.COUNT_LABELS)) {
      expect(label, key).not.toBe(key);
      expect(label, key).toMatch(/^[A-Z]/);
      // Short enough for the outcome's label column on one line (the stories measure it).
      expect(label.length, key).toBeLessThanOrEqual(18);
    }
    for (const run of [selectDone(), tilesDone(), verifyDone()]) {
      const labels = run.counts.map((c) => W.countLabel(c.name));
      expect(new Set(labels).size, run.stage).toBe(labels.length);
    }
  });

  it('labels the counts built from a pattern, and humanizes a key it doesn’t know', () => {
    expect(W.countLabel('itemsNY')).toBe('Frames in NY');
    expect(W.countLabel('zoom17Tiles')).toBe('Zoom 17 tiles');
    expect(W.countLabel('zoom17')).toBe('Zoom 17 tiles');
    expect(W.countLabel('writeSeconds')).toBe('Writing (s)');
    expect(W.countLabel('mysterySeconds')).toBe('Mystery (s)');
    expect(W.countLabel('spotreadsProblems')).toBe('Bad spot reads');
    expect(W.countLabel('countsWorkTilesRead')).toBe('Counted so far');
    expect(W.countLabel('someNewCount')).toBe('Some new count');
    // A key named like an object's built-in is a word too, never the built-in itself.
    expect(W.countLabel('constructor')).toBe('Constructor');
    expect(W.countLabel('toString')).toBe('To string');
    expect(W.countLabel('constructorSeconds')).toBe('Constructor (s)');
  });
});

describe('the stories’ logs', () => {
  it('give each stage row a log of its own: its start, its counts, its close; never another stage’s lines', () => {
    const rows = [
      selectRunning().stages[0]?.run,
      selectDone(),
      tilesRunning().tiles,
      tilesFailed().stages[1]?.run,
      assembleWriting().stages[2]?.run,
      assembleRefused().stages[2]?.run,
      verifyRunning().stages[3]?.run,
      checksFailed().stages[3]?.run,
      pilot().stages[1]?.run,
    ];
    for (const run of rows) {
      if (run == null) throw new Error('fixture row missing');
      const log = stageEvents(run);
      const first = log[0];
      expect(first?.kind, run.label).toBe('start');
      expect(first?.text, run.label).toMatch(/^Run started · /);
      if (run.stage !== 'select') expect(first?.text, run.label).toContain(run.label);
      // The stages send no stage lines; only select and tiles beat.
      expect(
        log.some((e) => e.kind === 'stage'),
        run.label,
      ).toBe(false);
      if (run.stage === 'assemble' || run.stage === 'verify') {
        expect(
          log.some((e) => e.kind === 'beat'),
          run.label,
        ).toBe(false);
      }
      if (run.stage !== 'tiles') {
        expect(
          log.some((e) => /Round \d/.test(e.text)),
          run.label,
        ).toBe(false);
      }
      // Inside the row's own span, in order.
      const end = run.finishedAt ?? run.progressAt ?? run.startedAt;
      for (const e of log) {
        expect(e.loggedAt).toBeGreaterThanOrEqual(run.startedAt);
        expect(e.loggedAt).toBeLessThanOrEqual(end);
      }
      if (run.status === 'failed' && !run.marked) {
        expect(log.at(-1)?.text).toBe(`Failed: ${run.error}`);
      }
      for (const e of log) expect(d3Banned(e.text), e.text).toBeNull();
    }
  });

  it('a landed wait holds the stall on the page; the rest of the build is as it was', () => {
    const view = tilesStalled();
    const id = view.currentRunId;
    if (id === null) throw new Error('no open row');
    const until = STALLED_NOW + 30 * MIN;
    // The read's own facts ride through: only the state and the wait move.
    const held = withWait({ ...view, clockSkewMs: 4000, capped: true }, id, until, STALLED_NOW);
    expect(held.clockSkewMs).toBe(4000);
    expect(held.capped).toBe(true);
    const state = stateOf(held, STALLED_NOW);
    expect(state.liveness.state).toBe('waiting');
    expect(held.waiting?.until).toBe(until);
    expect(held.campaignId).toBe(view.campaignId);
    expect(runsOf(held).map((r) => r.id)).toEqual(runsOf(view).map((r) => r.id));
    expect(stateOf(view, STALLED_NOW).liveness.state).toBe('stalled');
  });
});

describe('an attempt left open: last night’s build (D370)', () => {
  it('reads built and checked at any later clock, every surface of the page saying so', () => {
    fc.assert(
      fc.property(
        fc.integer({
          min: Date.UTC(2026, 10, 30, 13, 6, 12, 400),
          max: LAST_NIGHT_NOW + 400 * 86_400_000,
        }),
        (now) => {
          const view = lastNight(now);
          const state = stateOf(view, now);
          expect(state.phase).toBe('built');
          expect(badgeOf(state.phase, livenessOf(view, now), null).words).toBe(W.BADGE.built);
          expect(state.abandoned.map((r) => r.startedAt)).toEqual([KILLED_SELECT_AT]);
          expect(actionTargetOf(state, null)).toBeNull();
          expect(quietOf(state, livenessOf(view, now))).toBeNull();
          expect(machineOf(view, state, 'dev')).toBeNull();
          expect(buildRowModel(buildRow(view), now, ZONE).state.label).toBe(W.BUILD_CHIP.built);
        },
      ),
    );
  });

  it('offers Mark failed on the abandoned run only once it is picked, and never Wait', () => {
    const view = lastNight();
    const state = stateOf(view, LAST_NIGHT_NOW);
    const killed = state.abandoned[0] as AerialStageRunView;
    expect(actionTargetOf(state, null)).toBeNull();
    // Picking a run that isn't abandoned raises nothing on a built build.
    expect(actionTargetOf(state, state.stages[0]?.run?.id ?? null)).toBeNull();
    expect(actionTargetOf(state, killed.id)).toEqual({ run: killed, abandoned: true });
    const shown = runActions({
      status: killed.status,
      liveness: runLivenessAt(killed, LAST_NIGHT_NOW),
      marked: killed.marked,
      abandoned: true,
    });
    expect(shown).toMatchObject({ bar: true, markFailed: true, wait: false, stop: false });
    // Its own quiet is past select's stalled mark: without the rule it would offer Wait too.
    expect(runLivenessAt(killed, LAST_NIGHT_NOW).state).toBe('stalled');
    // Marked, it offers nothing more.
    expect(
      runActions({
        status: 'running',
        liveness: { state: 'finished' },
        marked: true,
        abandoned: true,
      }),
    ).toMatchObject({ bar: false, markFailed: false, wait: false });
  });

  it('two processes at once: the old select holds the build, stalled, and the bar acts on it', () => {
    const view = twoAtOnce();
    const state = stateOf(view, LAST_NIGHT_NOW);
    expect(state.phase).toBe('running');
    expect(state.abandoned).toEqual([]);
    expect(state.current?.startedAt).toBe(KILLED_SELECT_AT);
    expect(livenessOf(view, LAST_NIGHT_NOW).state).toBe('stalled');
    expect(badgeOf(state.phase, livenessOf(view, LAST_NIGHT_NOW), null).words).toMatch(/^Stalled/);
    expect(actionTargetOf(state, null)).toEqual({ run: state.current, abandoned: false });
    // The stat says it too: never *4 done* beside a *Stalled* badge.
    const liveness = livenessOf(view, LAST_NIGHT_NOW);
    expect(stagesLine(state, liveness)).toBe('3 done · select stalled');
    expect(stageSegmentsOf(state, liveness).map((s) => s.tone)).toEqual([
      'stalled',
      'done',
      'done',
      'done',
    ]);
  });

  it('never puts a picked abandoned run ahead of an open row that needs a hand', () => {
    const killed = stageRun('select', {
      status: 'running',
      startedAt: at(9, 0),
      progressAt: at(9, 0),
    });
    const now = STALLED_NOW;
    const view = buildView(
      [
        killed,
        selectDone({ startedAt: at(9, 1), finishedAt: at(9, 2), progressAt: at(9, 2) }),
        stageRun('tiles', { status: 'running', startedAt: at(9, 3), progressAt: at(9, 30) }, now),
      ],
      now,
    );
    const state = stateOf(view, now);
    expect(state.abandoned).toEqual([killed]);
    expect(livenessOf(view, now).state).toBe('stalled');
    // The stalled tiles row keeps its bar (Mark failed and Wait) though the old select is picked.
    expect(actionTargetOf(state, killed.id)).toEqual({ run: state.current, abandoned: false });
    // On time, the open row raises no bar of its own, so the picked abandoned run gets it.
    const calm = buildView(
      [
        killed,
        selectDone({ startedAt: at(9, 1), finishedAt: at(9, 2), progressAt: at(9, 2) }),
        stageRun('tiles', { status: 'running', startedAt: at(9, 3), progressAt: now }, now),
      ],
      now,
    );
    const calmState = stateOf(calm, now);
    const calmKilled = calmState.abandoned[0] as AerialStageRunView;
    expect(actionTargetOf(calmState, calmKilled.id)).toEqual({ run: calmKilled, abandoned: true });
    expect(actionTargetOf(calmState, null)).toEqual({ run: calmState.current, abandoned: false });
  });
});
