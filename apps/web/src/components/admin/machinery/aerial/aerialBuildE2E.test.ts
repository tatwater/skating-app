import abandonedReads from '@skating/convex/test/aerialBuildE2E/abandoned';
import pilotReads from '@skating/convex/test/aerialBuildE2E/pilot';
import quietReads from '@skating/convex/test/aerialBuildE2E/quiet';
import buildReads from '@skating/convex/test/aerialBuildE2E/reads';
import {
  AERIAL_TILES_BEAT_MS,
  aerialBuildState,
  RUN_LATE_FACTOR,
  RUN_STALLED_FACTOR,
  runHealth,
} from '@skating/core';
import { describe, expect, it } from 'vitest';

import { runActions } from '../actions/actionsShown';
import type {
  AerialBuildPageView,
  AerialBuildsView,
  AerialLaneTailView,
  LivenessView,
} from '../machineryTypes';
import { HEALTH_WORD_TITLE, laneTailWords } from '../words/machineryWords';
import {
  afterwardsOf,
  badgeOf,
  buildRowModel,
  buildStateAt,
  checksOf,
  endedWordsOf,
  failureOf,
  flyLineOf,
  headlineStat,
  machineOf,
  runsOf,
  sizeStat,
  stageRowsOf,
  stageStateWords,
  watchOf,
} from './aerialModel';
import * as W from './aerialWords';

/**
 * **The page's model over a build the stages really wrote** (B05-3's integration): the reads
 * `packages/convex/convex/aerialBuildE2E.test.ts` took — R's stage code writing through the real run
 * logger, replayed into the real Convex functions, read through `machineryAerial`, `machineryRuns`
 * and `machineryHealth` — fed to W's model as the page feeds it. A count or note the stages spell one
 * way and the page reads another would show here as *not reported yet* on a stat that has a value.
 *
 * And one rule, two answers: at exactly 2× and 10× the tiles gap, and a millisecond past each, the
 * page's verdict (core's state re-run on its clock), the lane's tail and Health (the server's, at the
 * same instant) and what the action bar offers agree — and at every read recorded, in every state the
 * page draws (a refused build reads *Refused* on the page, *refused* in the lane and in Health; a
 * verify whose checks failed reads *Checks failed* on the page and in Health, *checks failed* in the
 * lane; last night's build, a select left open beside it, reads built and checked in all three:
 * D370).
 */

type Reads = {
  name: string;
  now: number;
  build: AerialBuildPageView | null;
  builds: AerialBuildsView;
  lane: AerialLaneTailView;
  health: { verdict: { word: string; tone: string } } | null;
};

const BUILD = buildReads as unknown as Reads[];
const QUIET = quietReads as unknown as Reads[];
const PILOT = pilotReads as unknown as Reads[];
const ABANDONED = abandonedReads as unknown as Reads[];
const ZONE = 'America/New_York';

const byName = (reads: readonly Reads[], name: string) => {
  const r = reads.find((x) => x.name === name);
  if (r === undefined) throw new Error(`no read named ${name}`);
  return r;
};
const viewOf = (r: Reads) => {
  if (r.build === null) throw new Error(`${r.name}: no build`);
  return r.build;
};
const NOT_YET = /not reported yet/i;
/** The console of the deployment the build recorded on: its own commands, every line offered. */
const ownConsole = (view: { isProd: boolean }): 'production' | 'dev' =>
  view.isProd ? 'production' : 'dev';

describe('the build page over the stages’ own record', () => {
  it('re-runs core’s state on the page’s clock: the server’s phase and verdict at every read', () => {
    for (const r of BUILD) {
      if (r.build === null) continue;
      const state = buildStateAt(r.build, r.now);
      expect(state.phase, r.name).toBe(r.build.phase);
      expect(state.current?.id ?? null, r.name).toBe(r.build.currentRunId);
      expect(state.liveness, r.name).toEqual(r.build.liveness);
      // The builds list's row judges the same.
      const row = r.builds.builds.find((b) => b.campaignId === r.build?.campaignId);
      expect(row?.phase, r.name).toBe(r.build.phase);
    }
    expect(byName(BUILD, 'nothing reported').build).toBeNull();
  });

  it('draws a real value in every headline the stages wrote, in every phase', () => {
    for (const r of BUILD) {
      if (r.build === null) continue;
      const state = buildStateAt(r.build, r.now);
      const run = state.current ?? state.shown;
      // Before the assembler's first write (its start, or a refusal at its start) nothing is
      // written yet: *not reported yet* is the truth there, and its own state's test says so.
      if (run === null || state.phase === 'refused' || r.name === 'assemble starting') continue;
      const stat = headlineStat(run.stage, run);
      expect(stat.value, `${r.name}: ${run.stage}`).not.toMatch(NOT_YET);
      expect(stat.sub ?? '', `${r.name}: ${run.stage}`).not.toMatch(NOT_YET);
    }
  });

  it('select running: thumbnails scored of those to score', () => {
    const r = byName(BUILD, 'select running');
    const state = buildStateAt(viewOf(r), r.now);
    const stat = headlineStat('select', state.current as NonNullable<typeof state.current>);
    expect(stat).toMatchObject({ label: W.THUMBNAILS, sub: W.SCORING });
    expect(stat.unit).toMatch(/^of \d/);
    expect(
      watchOf(state, viewOf(r).campaignId, viewOf(r).flyApp, viewOf(r).imageryBucket).map(
        (w) => w.key,
      ),
    ).toEqual(['select-steps']);
  });

  it('tiles running: landed of the whole, the round, and the Machines counted with their own time', () => {
    const r = byName(BUILD, 'tiles running');
    const state = buildStateAt(viewOf(r), r.now);
    const tiles = state.current as NonNullable<typeof state.current>;
    expect(headlineStat('tiles', tiles)).toMatchObject({ label: W.WORK_TILES, sub: 'Round 1' });
    const fly = flyLineOf(state, r.now, ZONE);
    expect(fly).not.toBe(W.FLY_NOT_COUNTED);
    expect(fly).toMatch(/^\d+ of this build’s Machines (was|were) up at \d\d:\d\d, as your laptop/);
    expect(badgeOf(state.phase, state.liveness, null, ZONE).words).toBe('Running');
  });

  it('the refused assemble: Refused, its sentence quoted, and its re-run counted', () => {
    const r = byName(BUILD, 'assemble refused');
    const state = buildStateAt(viewOf(r), r.now);
    expect(badgeOf(state.phase, { state: 'finished' }, null).words).toBe(W.BADGE.refused);
    expect(failureOf(state)).toMatchObject({
      lead: 'The assembler refused',
      error: expect.stringMatching(/another selection/),
    });
    const rerun = byName(BUILD, 'assemble starting');
    const rows = stageRowsOf(buildStateAt(viewOf(rerun), rerun.now), viewOf(rerun).liveness);
    expect(rows.find((s) => s.stage === 'assemble')?.runs).toBe(W.runsWords(2));
  });

  it('assemble writing: written of the planned archive, the zoom, the measured rate and about how long', () => {
    const r = byName(BUILD, 'assemble writing');
    const state = buildStateAt(viewOf(r), r.now);
    const stat = headlineStat('assemble', state.current as NonNullable<typeof state.current>);
    expect(stat).toMatchObject({ label: W.WRITTEN, unit: 'of 262 GB' });
    expect(stat.sub).toMatch(/^Zoom 17 · 46 MB\/s, about (\d+ h )?\d+ m to go$/);
    expect(flyLineOf(state, r.now)).toBe(W.FLY_ASSEMBLER);
    expect(
      watchOf(state, viewOf(r).campaignId, viewOf(r).flyApp, viewOf(r).imageryBucket).map(
        (w) => w.key,
      ),
    ).toEqual(['assembler-pace', 'unfinished-uploads']);
    const starting = byName(BUILD, 'assemble starting');
    // Before the assembler's first beat: nothing written, said so, and no rate.
    const first = buildStateAt(viewOf(starting), starting.now).current;
    expect(headlineStat('assemble', first as NonNullable<typeof first>)).toMatchObject({
      value: W.NOT_REPORTED,
      sub: 'Zoom: not reported yet',
    });
    expect(
      watchOf(buildStateAt(viewOf(starting), starting.now), CAMPAIGN_OF(starting), null, null)[0]
        ?.key,
    ).toBe('assembler-start');
  });

  it('verify running: checks passed so far, and the counts check part-way of its whole', () => {
    const r = byName(BUILD, 'verify running');
    const state = buildStateAt(viewOf(r), r.now);
    const stat = headlineStat('verify', state.current as NonNullable<typeof state.current>);
    expect(stat).toMatchObject({ label: W.CHECKS, value: '1', unit: 'of 5' });
    expect(stat.sub).toMatch(/^Tile counts: [\d,]+ of 1,764 work tiles read$/);
  });

  it('checks failed: the failing check in red, Afterwards withheld', () => {
    const r = byName(BUILD, 'checks failed');
    const state = buildStateAt(viewOf(r), r.now);
    expect(checksOf(state)?.find((c) => c.label === 'Flight dates')?.problems).toBe(1);
    expect(afterwardsOf(state)).toBeNull();
  });

  it('built and checked: every fact Afterwards draws is the record’s, none not reported', () => {
    const r = byName(BUILD, 'built');
    const state = buildStateAt(viewOf(r), r.now);
    const after = afterwardsOf(state);
    expect(after).toMatchObject({
      archive: 'dev/naip/naip-summer-20261212.pmtiles',
      sizeBytes: 262e9,
      tiles: 8_712_450,
      flown: { first: '2018-06-02', last: '2025-08-14' },
      cellsDated: 9168,
      report: 'scripts/aerial/.scratch/naip-20261212/report',
    });
    expect(after?.offSeason.total).toBeGreaterThan(0);
    expect(after?.offSeason.keys.flatMap((k) => k.keys).length).toBe(after?.offSeason.total);
    expect(sizeStat(state.stages[2]?.run ?? null)).toMatchObject({ value: '262', unit: 'GB' });
    const verify = state.stages[3]?.run as NonNullable<(typeof state.stages)[number]['run']>;
    expect(headlineStat('verify', verify)).toMatchObject({ value: '5', unit: 'of 5' });
    expect(checksOf(state)?.every((c) => c.problems === 0)).toBe(true);
    expect(machineOf(viewOf(r), state, ownConsole(viewOf(r)))).toBeNull();
    expect(
      stageRowsOf(state, { state: 'finished' })
        .filter((s) => !s.attempt)
        .map((s) => s.runs),
    ).toEqual([null, null, W.runsWords(2), W.runsWords(2)]);
    expect(buildRowModel(r.builds.builds[0] as never, r.now, ZONE).state.label).toBe(
      W.BUILD_CHIP.built,
    );
  });

  it('a pilot: its name from select’s label, so its commands carry --pilot', () => {
    const r = byName(PILOT, 'pilot');
    const view = viewOf(r);
    expect(view.pilotName).toBe('north');
    const machine = machineOf(view, buildStateAt(view, r.now), ownConsole(view));
    expect(machine?.pilotMissing).toBe(false);
    expect(machine?.commands[0]?.command).toMatch(/--pilot north/);
  });
});

const CAMPAIGN_OF = (r: Reads) => viewOf(r).campaignId;

describe('one rule, two answers: the page, the lane, Health and the action bar at the boundaries', () => {
  const late = RUN_LATE_FACTOR * AERIAL_TILES_BEAT_MS;
  const stalled = RUN_STALLED_FACTOR * AERIAL_TILES_BEAT_MS;

  /** Every reading of one instant: the page's (its own clock), the server's lane and Health, the bar. */
  function answers(r: Reads) {
    const view = viewOf(r);
    const state = aerialBuildState(runsOf(view), r.now);
    const liveness: LivenessView = state.current === null ? { state: 'finished' } : state.liveness;
    const bar =
      state.current === null
        ? { bar: false, markFailed: false, wait: false }
        : runActions({ status: state.current.status, liveness, marked: state.current.marked });
    return {
      page: liveness.state,
      lane: r.lane.state,
      laneWord: laneTailWords(r.lane.state, r.lane.at, r.now).word,
      health: r.health?.verdict.word ?? null,
      // Health's words for the same liveness, as core's one rule gives them.
      healthByRule: runHealth({ failed: view.phase === 'failed' }, liveness).word,
      bar: { bar: bar.bar, markFailed: bar.markFailed, wait: bar.wait },
    };
  }

  it('reads the instants the server read: exactly 2× and 10× the gap, and a millisecond past each', () => {
    const at2 = byName(QUIET, 'quiet exactly 2x');
    const past2 = byName(QUIET, 'quiet past 2x');
    const at10 = byName(QUIET, 'quiet exactly 10x');
    const past10 = byName(QUIET, 'quiet past 10x');
    const quietOf = (r: Reads) => (viewOf(r).liveness as { quietMs: number }).quietMs;
    expect(quietOf(at2)).toBe(late);
    expect(quietOf(past2)).toBe(late + 1);
    expect(quietOf(at10)).toBe(stalled);
    expect(quietOf(past10)).toBe(stalled + 1);
  });

  it.each([
    ['quiet exactly 2x', 'running', 'running', { bar: false, markFailed: false, wait: false }],
    ['quiet past 2x', 'late', 'late', { bar: true, markFailed: true, wait: false }],
    ['quiet exactly 10x', 'late', 'late', { bar: true, markFailed: true, wait: false }],
    ['quiet past 10x', 'stalled', 'stalled', { bar: true, markFailed: true, wait: true }],
    ['waiting', 'waiting', 'late', { bar: true, markFailed: true, wait: false }],
    ['marked failed', 'finished', 'failed', { bar: false, markFailed: false, wait: false }],
    ['mark undone', 'waiting', 'late', { bar: true, markFailed: true, wait: false }],
  ] as const)('%s: the page %s, Health %s, the bar as given', (name, page, health, bar) => {
    const a = answers(byName(QUIET, name));
    expect(a.page).toBe(page);
    // The lane's tail is the page's state (a mark reads failed: the row closed).
    expect(a.lane).toBe(page === 'finished' ? 'failed' : page);
    expect(a.health).toBe(health);
    expect(a.healthByRule).toBe(health);
    expect(a.bar).toEqual(bar);
    expect(a.laneWord).toBe(
      {
        running: 'running',
        late: 'late',
        stalled: 'stalled',
        waiting: 'waiting',
        finished: 'failed',
      }[page],
    );
  });
});

describe('one rule, three surfaces: the page, the lane and Health at every read recorded', () => {
  /**
   * Each read's answer on every surface: the page's badge (core's state re-run on the page's clock),
   * the lane's tail word and Health's word for the build (the server's, at the same instant). One row
   * per read the stages' record and the abandoned build were read at: every state the page draws.
   */
  it.each([
    // name, the page's badge, the lane's word, Health's word
    ['nothing reported', null, 'not run', null],
    ['select running', 'Running', 'running', 'Running'],
    ['tiles running', 'Running', 'running', 'Running'],
    ['assemble refused', 'Refused', 'refused', 'Refused'],
    ['assemble starting', 'Running', 'running', 'Running'],
    ['assemble writing', 'Running', 'running', 'Running'],
    ['verify running', 'Running', 'running', 'Running'],
    ['checks failed', 'Checks failed', 'checks failed', 'Checks failed'],
    ['built', 'Built and checked', /^ok/, 'On time'],
    ['quiet exactly 2x', 'Running', 'running', 'Running'],
    ['quiet past 2x', /^Late · /, 'late', 'Late'],
    ['quiet exactly 10x', /^Late · /, 'late', 'Late'],
    ['quiet past 10x', /^Stalled · /, 'stalled', 'Stalled'],
    ['waiting', /^Waiting until /, 'waiting', 'Late'],
    ['marked failed', /^Marked failed/, 'failed', 'Failed'],
    ['mark undone', /^Waiting until /, 'waiting', 'Late'],
    ['pilot', 'Nothing running', /^ok/, 'On time'],
    ['abandoned: tiles at work', 'Running', 'running', 'Running'],
    ['abandoned: built', 'Built and checked', /^ok/, 'On time'],
    ['abandoned: built, a month on', 'Built and checked', /^ok/, 'On time'],
    ['two at once: late', /^Late · /, 'late', 'Late'],
    ['two at once: stalled after the build', /^Stalled · /, 'stalled', 'Stalled'],
  ] as const)('%s: the page %s, the lane %s, Health %s', (name, page, lane, health) => {
    const r = byName([...BUILD, ...QUIET, ...PILOT, ...ABANDONED], name);
    const words = (w: string | RegExp | null, got: string | null) =>
      w === null || got === null ? expect(got).toBe(w) : expect(got).toMatch(w);
    if (r.build === null) {
      expect(page).toBeNull();
    } else {
      const state = buildStateAt(r.build, r.now);
      const liveness: LivenessView =
        state.current === null ? { state: 'finished' } : state.liveness;
      const markedAt = state.phase === 'failed' ? (r.build.marked?.at ?? null) : null;
      words(page, badgeOf(state.phase, liveness, markedAt, ZONE).words);
      // The server's verdict at the read's instant is the page's at the same instant.
      expect(state.phase, name).toBe(r.build.phase);
    }
    words(lane, laneTailWords(r.lane.state, r.lane.at, r.now).word);
    const word = r.health?.verdict.word ?? null;
    words(health, word === null ? null : HEALTH_WORD_TITLE[word as keyof typeof HEALTH_WORD_TITLE]);
  });

  it('covers every read recorded: a state added to the record is added to this table', () => {
    const named = [...BUILD, ...QUIET, ...PILOT, ...ABANDONED].map((r) => r.name);
    expect(new Set(named).size).toBe(named.length);
    expect(named.length).toBe(22);
  });

  it('says refused in one word everywhere: the page’s state word, the lane’s and Health’s', () => {
    const r = byName(BUILD, 'assemble refused');
    expect(r.lane.state).toBe('refused');
    expect(r.health?.verdict).toEqual({ word: 'refused', tone: 'red' });
    const one = stageStateWords('refused');
    expect(W.BADGE.refused).toBe(one);
    expect(HEALTH_WORD_TITLE.refused).toBe(one);
    expect(laneTailWords('refused', r.lane.at, r.now)).toEqual({
      word: one.toLowerCase(),
      tone: 'bad',
    });
    // Red as a failure: it needs a person, and the rail counts it.
    expect(runHealth({ failed: true, failedAs: 'refused' }, { state: 'finished' }).tone).toBe(
      'red',
    );
  });

  it('says checks failed in one word everywhere: the badge, the table, Ended, the lane, Health, the list', () => {
    const r = byName(BUILD, 'checks failed');
    const view = viewOf(r);
    const state = buildStateAt(view, r.now);
    expect(r.lane.state).toBe('checksFailed');
    expect(r.health?.verdict).toEqual({ word: 'checksFailed', tone: 'red' });
    const one = stageStateWords('checksFailed');
    expect(W.BADGE.checksFailed).toBe(one);
    expect(badgeOf(state.phase, { state: 'finished' }, null, ZONE).words).toBe(one);
    expect(stageRowsOf(state, { state: 'finished' }).find((s) => s.key === 'verify')?.state).toBe(
      one,
    );
    expect(endedWordsOf(state)).toBe(one);
    expect(HEALTH_WORD_TITLE.checksFailed).toBe(one);
    expect(laneTailWords('checksFailed', r.lane.at, r.now)).toEqual({
      word: one.toLowerCase(),
      tone: 'bad',
    });
    expect(buildRowModel(r.builds.builds[0] as never, r.now, ZONE).state.label).toBe(
      one.toLowerCase(),
    );
    // Red as a failure: it needs a person, and the rail counts it.
    expect(runHealth({ failed: true, failedAs: 'checksFailed' }, { state: 'finished' }).tone).toBe(
      'red',
    );
    // Once verify re-ran and passed, the earlier verdict stays listed in its own word, dimmed.
    const built = byName(BUILD, 'built');
    expect(
      stageRowsOf(buildStateAt(viewOf(built), built.now), { state: 'finished' }).find(
        (s) => s.attempt && s.stage === 'verify',
      ),
    ).toMatchObject({ state: one, tone: 'dim' });
  });

  it('lists last night’s killed select as abandoned, and never leads the lane or Health with it', () => {
    for (const name of ['abandoned: built', 'abandoned: built, a month on']) {
      const r = byName(ABANDONED, name);
      const view = viewOf(r);
      const state = buildStateAt(view, r.now);
      expect(state.abandoned.length, name).toBe(1);
      const killed = state.abandoned[0];
      const rows = stageRowsOf(state, { state: 'finished' });
      expect(rows.find((x) => x.runId === killed?.id)).toMatchObject({
        attempt: true,
        state: W.STAGE_STATE.abandoned,
        does: W.ABANDONED_NOTE,
      });
      expect(r.health).toMatchObject({ verdict: { word: 'ok' } });
      expect((r.health as { runId: string } | null)?.runId).not.toBe(killed?.id);
    }
  });
});
