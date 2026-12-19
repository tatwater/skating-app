import {
  chipOfKind,
  DEPTH_SOURCES,
  ENRICHMENT_STEPS,
  pasteSafe,
  RUN_CHIPS,
  stepOfRun,
  stepsOfPipeline,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { RunRowView } from '../machineryTypes';
import {
  BOARD_ROWS,
  depthSteps,
  FAILED_LOAD_ID,
  FIXTURE_RULE,
  failedLoadDoc,
  failedLoadView,
  HEAD_COUNTING,
  HEAD_NONE,
  HEAD_WHOLE,
  NOW,
  noLadderDoc,
  ZONE,
} from './enrichmentFixtures';
import {
  checksOf,
  ENRICHMENT_LOOK,
  type EnrichmentHeadView,
  enrichmentRunFacts,
  headModel,
  hitReadCap,
  ladderModel,
  listingOfRun,
  percentOf,
  rowFacts,
  runAgainModel,
  runStats,
  sameHead,
  showsLadder,
  stepOf,
  stepRows,
  tookRange,
  topicChip,
} from './enrichmentModel';
import * as W from './enrichmentWords';

const DEPTH_LOAD = ENRICHMENT_STEPS.find((s) => s.step === 'Depth load');
const must = <T>(x: T | undefined | null): T => {
  if (x == null) throw new Error('missing');
  return x;
};

describe('the counting notes (B07 §2.3)', () => {
  it('time the fill by the drift lap where it runs, and promise nothing where it doesn’t', () => {
    expect(W.countingNote(12_400, 24_953)).toBe(
      'Counting · 12,400 of 24,953 bodies so far. The figures appear once every body is counted, within about a week.',
    );
    // Past 50,400 bodies the lap stretches, and the note with it.
    expect(W.countingNote(1, 60_000)).toContain('within about 8 days');
    expect(W.countingNote(12_400, 24_953, false)).toBe(
      'Counting · 12,400 of 24,953 bodies so far. The repair that reads every body again doesn’t run on this deployment, so the rest only fill in as bodies are refreshed for other reasons.',
    );
    expect(W.notCountedNote()).toContain('over about a week');
    expect(W.notCountedNote(false)).toContain('doesn’t run on this deployment');
    for (const runs of [true, false]) {
      expect(W.countingNote(1, 2, runs)).not.toMatch(/\b(safe|skateable|ice|D\d)/i);
    }
  });
});

describe('the head', () => {
  it('reads unread, not counted, counting and whole', () => {
    expect(headModel(undefined)).toEqual({ state: 'unread' });
    expect(headModel(HEAD_NONE)).toEqual({
      state: 'notCounted',
      waiting: null,
      driftRunsHere: true,
    });
    expect(headModel(HEAD_COUNTING)).toEqual({
      state: 'counting',
      counted: 12_400,
      listed: 24_953,
      waiting: 58,
      driftRunsHere: true,
    });
    expect(headModel({ ...HEAD_COUNTING, driftRunsHere: false })).toMatchObject({
      driftRunsHere: false,
    });
    // An older server's answer, without the field: the repair ran everywhere then.
    const { driftRunsHere: _, ...older } = HEAD_COUNTING;
    expect(headModel(older as EnrichmentHeadView)).toMatchObject({ driftRunsHere: true });
    expect(headModel(HEAD_WHOLE)).toMatchObject({ state: 'whole', listed: 24_953, sources: 9 });
  });

  it('never draws a partial count as a total (the founder’s ruling)', () => {
    const n = fc.option(fc.nat(100_000), { nil: null });
    fc.assert(
      fc.property(fc.nat(100_000), n, n, n, n, n, n, (listed, counted, e, w, d, c, waiting) => {
        const head: EnrichmentHeadView = {
          listed,
          counted,
          elevation: e,
          wind: w,
          depth: d,
          contours: c,
          waiting,
          depthBySource: null,
          driftRunsHere: true,
        };
        const model = headModel(head);
        if (model.state === 'whole') {
          // Whole only once every listed body is counted and every figure was sent.
          expect(counted).not.toBeNull();
          expect(counted as number).toBeGreaterThanOrEqual(listed);
          expect([e, w, d, c].every((x) => x !== null)).toBe(true);
        } else {
          expect(model.state).toBe('counting');
          // The counting note never claims more than the listed total.
          if (model.state === 'counting') expect(model.counted).toBeLessThanOrEqual(listed);
        }
      }),
    );
  });

  it('floors a share to a tenth, never rounding up to a whole', () => {
    expect(percentOf(24_834, 24_953)).toBe('99.5');
    expect(percentOf(24_952, 24_953)).toBe('99.9');
    expect(percentOf(6_039, 24_953)).toBe('24.2');
    expect(percentOf(5, 0)).toBe('0');
    fc.assert(
      fc.property(fc.nat(1_000_000), fc.integer({ min: 1, max: 1_000_000 }), (part, whole) => {
        const p = Number(percentOf(Math.min(part, whole - 1), whole));
        expect(p).toBeLessThan(100);
        expect(p).toBeGreaterThanOrEqual(0);
      }),
    );
  });

  it('compares answers by value', () => {
    expect(sameHead(HEAD_WHOLE, { ...HEAD_WHOLE })).toBe(true);
    expect(sameHead(HEAD_WHOLE, HEAD_COUNTING)).toBe(false);
  });
});

describe('the list', () => {
  it('titles a row by its step and chips it by its topic', () => {
    const row = must(BOARD_ROWS.find((r) => r.id === FAILED_LOAD_ID));
    expect(ENRICHMENT_LOOK.title(row)).toBe('Depth load');
    expect(ENRICHMENT_LOOK.kind(row)).toEqual({ label: 'depth', tone: 'default' });
  });

  it('falls back to the row’s own title and a dashed chip when no step was sent', () => {
    const bare = { ...must(BOARD_ROWS[2]) } as RunRowView & { step?: unknown; pipeline?: unknown };
    delete bare.step;
    delete bare.pipeline;
    expect(rowFacts(bare)).toEqual({ step: null, pipeline: null });
    expect(ENRICHMENT_LOOK.title(bare)).toBe(bare.title);
    expect(ENRICHMENT_LOOK.kind(bare)).toEqual({ label: W.TOPIC_NOT_RECORDED, tone: 'dim' });
    expect(topicChip(null).tone).toBe('dim');
  });

  it('chips every leftover kind archive or derived, as core’s chips say', () => {
    for (const kind of Object.keys(RUN_CHIPS)) {
      const step = must(stepOfRun({ kind, label: 'anything' }));
      expect(step.pipeline).toBe(chipOfKind(kind));
      expect(topicChip(step.pipeline).label).toBe(chipOfKind(kind));
    }
  });
});

describe('a run', () => {
  it('reads its step from core’s table', () => {
    expect(stepOf(failedLoadDoc())).toBe(DEPTH_LOAD);
    expect(stepOf({ kind: 'canonical_water', label: 'x' })).toBeNull();
  });

  it('lists on its stored page, a pass on Corpus, else its kind’s page', () => {
    expect(listingOfRun({ kind: 'lake_depth', listedIn: 'enrichment' })).toBe('enrichment');
    expect(listingOfRun({ kind: 'canonical_water', parentRunId: FAILED_LOAD_ID })).toBe('corpus');
    expect(listingOfRun({ kind: 'canonical_water' })).toBe('corpus');
    expect(listingOfRun({ kind: 'elevation' })).toBe('enrichment');
    expect(listingOfRun({ kind: 'not_a_kind' as never })).toBeNull();
  });

  it('draws the step’s stats over their whole, and the batches', () => {
    const stats = runStats(failedLoadDoc(), DEPTH_LOAD ?? null);
    expect(stats).toEqual([
      { key: 'updated', label: 'Lakes written', value: 64, of: 67, sub: '96% of 67' },
      { key: 'batches', label: 'Batches', value: 8, of: 9, sub: '1 batch failed' },
    ]);
    expect(runStats({ counts: [] }, DEPTH_LOAD ?? null)).toEqual([
      { key: 'updated', label: 'Lakes written', value: null, of: null, sub: 'Not recorded' },
    ]);
    expect(runStats({ counts: [] }, null)).toEqual([]);
  });

  it('knows the read limit by its words', () => {
    expect(hitReadCap(failedLoadDoc())).toBe(true);
    expect(hitReadCap({ failures: [], error: 'Too many bytes read' })).toBe(true);
    expect(hitReadCap({ failures: [{ stage: 'l', reason: 'timeout' }] })).toBe(false);
  });

  it('runs it again with the recorded input and one per batch after the read limit', () => {
    expect(runAgainModel(failedLoadDoc(), DEPTH_LOAD ?? null, 'dev')).toEqual({
      kind: 'command',
      comment: W.RUN_AGAIN_ONE_PER_BATCH,
      command:
        'pnpm --filter @skating/lake-depth load scripts/bathymetry/.scratch/state-agency-depths.ndjson --batch=1',
      notes: [],
    });
    // No input recorded: the command alone, and a note to add the file.
    const bare = { stages: [], failures: [], isProd: false };
    expect(runAgainModel(bare, DEPTH_LOAD ?? null, 'dev')).toMatchObject({
      command: 'pnpm --filter @skating/lake-depth load',
      notes: [W.RUN_AGAIN_INPUT_MISSING],
    });
    // A step with no command, or none at all.
    expect(runAgainModel(bare, stepOfRun({ kind: 'r2_mirror', label: '' }), 'dev')).toEqual({
      kind: 'none',
      reason: W.RUN_AGAIN_NO_COMMAND,
    });
    expect(runAgainModel(bare, null, 'dev').kind).toBe('none');
    // The OSM load refuses without its export, so its recorded file rides the command too.
    const osm = ENRICHMENT_STEPS.find((s) => s.step === 'OSM depth tags') ?? null;
    expect(
      runAgainModel(
        { stages: [{ name: 'load', input: 'osm-depths.ndjson' }], failures: [], isProd: false },
        osm,
        'dev',
      ),
    ).toMatchObject({ command: 'pnpm --filter @skating/etl load-depths osm-depths.ndjson' });
    // A path with a space is quoted; one that can't be pasted safely prints nothing.
    expect(
      runAgainModel(
        { stages: [{ name: 'load', input: 'my file.ndjson' }], failures: [], isProd: false },
        DEPTH_LOAD ?? null,
        'dev',
      ),
    ).toMatchObject({ command: "pnpm --filter @skating/lake-depth load 'my file.ndjson'" });
    expect(
      runAgainModel(
        { stages: [{ name: 'load', input: 'a\nb' }], failures: [], isProd: false },
        DEPTH_LOAD ?? null,
        'dev',
      ),
    ).toEqual({ kind: 'none', reason: W.RUN_AGAIN_UNSAFE });
  });

  it('offers it again only on the console of the deployment the run recorded on, --prod on production’s', () => {
    const prod = { ...failedLoadDoc(), isProd: true };
    expect(runAgainModel(prod, DEPTH_LOAD ?? null, 'production')).toMatchObject({
      kind: 'command',
      command:
        'pnpm --filter @skating/lake-depth load --prod scripts/bathymetry/.scratch/state-agency-depths.ndjson --batch=1',
    });
    // A production run copied to dev by a refresh: dev's console says where to run it again.
    expect(runAgainModel(prod, DEPTH_LOAD ?? null, 'dev')).toEqual({
      kind: 'none',
      reason: 'This step ran on production, so you’ll run it again from production’s console.',
    });
    expect(runAgainModel(failedLoadDoc(), DEPTH_LOAD ?? null, 'production')).toEqual({
      kind: 'none',
      reason: 'This step ran on dev, so you’ll run it again from dev’s console.',
    });
    // A console that can't tell which deployment it's on offers none, for either.
    for (const doc of [prod, failedLoadDoc()]) {
      expect(runAgainModel(doc, DEPTH_LOAD ?? null, 'unknown')).toEqual({
        kind: 'none',
        reason:
          'This console can’t tell which deployment it’s on, so it offers no commands to copy.',
      });
    }
    // Region stats is the call CLI's, as Afterwards prints it.
    const stats = ENRICHMENT_STEPS.find((s) => s.step === 'Region stats') ?? null;
    expect(
      runAgainModel({ stages: [], failures: [], isProd: true }, stats, 'production'),
    ).toMatchObject({
      command: 'pnpm --filter @skating/run-log call --prod regionStats:recompute',
    });
  });

  it('never prints a line a terminal would read past (any recorded input)', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (input) => {
        const out = runAgainModel(
          { stages: [{ name: 'load', input }], failures: [], isProd: true },
          DEPTH_LOAD ?? null,
          'production',
        );
        if (out.kind === 'command') {
          expect(pasteSafe([{ comment: out.comment, command: out.command }])).toBe(true);
        }
      }),
    );
  });

  it('says what to check by step: the terminal while quiet, the limit, the rerun, what follows', () => {
    expect(checksOf(failedLoadDoc(), DEPTH_LOAD ?? null, false).map((c) => c.label)).toEqual([
      W.CHECK_BATCH,
      W.CHECK_RERUN,
      W.CHECK_THEN,
    ]);
    const parking = ENRICHMENT_STEPS.find((s) => s.step === 'Parking') ?? null;
    expect(checksOf({ failures: [] }, parking, true)).toEqual([
      { label: W.CHECK_TERMINAL, value: W.TERMINAL_QUIET },
      { label: W.CHECK_RERUN, value: W.RERUN_WORDS.safe },
      { label: W.CHECK_THEN, value: W.THEN_PUT_INS },
    ]);
    const coverage = ENRICHMENT_STEPS.find((s) => s.step === 'Coverage') ?? null;
    expect(checksOf({ failures: [] }, coverage, false).at(-1)?.value).toBe(W.THEN_COVERAGE);
    // A snapshot writes only to the laptop: region stats are left as they were, so no *Then*.
    const snapshot = ENRICHMENT_STEPS.find((s) => s.step === 'ALSC snapshot') ?? null;
    expect(checksOf({ failures: [] }, snapshot, false).map((c) => c.label)).not.toContain(
      W.CHECK_THEN,
    );
    const elevation = ENRICHMENT_STEPS.find((s) => s.step === 'Elevation load') ?? null;
    expect(checksOf({ failures: [] }, elevation, false).at(-1)?.value).toBe(W.THEN_REGION_STATS);
    expect(checksOf({ failures: [] }, null, false)).toEqual([]);
  });

  it('writes when it ran', () => {
    const at = Date.UTC(2026, 9, 10, 2, 2);
    expect(tookRange(at, at + 12 * 60_000, NOW, ZONE)).toBe('Fri 22:02 → 22:14');
    expect(tookRange(NOW - 60_000, NOW, NOW, ZONE)).toBe('14:11 → 14:12');
  });
});

describe('Steps', () => {
  const view = failedLoadView();
  const rows = stepRows(
    depthSteps(),
    { doc: view.doc, marked: false, liveness: view.liveness },
    NOW,
    'dev',
    ZONE,
    FIXTURE_RULE,
  );
  const by = (step: string) => must(rows.find((r) => r.step === step));

  it('draws each step of the pipeline in the plan’s order', () => {
    expect(rows.map((r) => r.step)).toEqual(stepsOfPipeline('depth').map((s) => s.step));
  });

  it('reads every state at the page’s clock', () => {
    expect(by('ALSC snapshot').state).toEqual({ words: 'done', tone: 'quiet' });
    expect(by('CSLAP snapshot')).toMatchObject({ state: { words: 'no run yet' }, dim: true });
    expect(by('NH bands snapshot').state.tone).toBe('bad');
    expect(by('Transform')).toMatchObject({ state: { words: 'no row recorded' }, dim: true });
    expect(by('State-agency depths').state).toEqual({ words: 'running', tone: 'live' });
    expect(by('Bay depths').state).toEqual({ words: 'late', tone: 'warn' });
    expect(by('OSM depth tags').state).toEqual({ words: 'stalled', tone: 'bad' });
    expect(by('Depth load')).toMatchObject({ current: true, state: { words: 'failed' } });
  });

  it('offers a command to copy only where it runs as it stands', () => {
    // The load reads a file, the transform needs flags no run records: neither is offered bare.
    expect(by('Depth load').command).toBeNull();
    expect(by('Transform').command).toBeNull();
    expect(by('ALSC snapshot').command).toBe('pnpm --filter @skating/lake-depth snapshot-alsc');
    expect(DEPTH_LOAD?.takesInput).toBe(true);
    expect(by('Depth load').inOut).toBe('67 / 64');
    expect(by('Depth load').failed).toBe('3');
  });

  it('offers a step’s command on the console’s own tier: --prod on production’s, none on one that can’t tell', () => {
    const on = (tier: 'production' | 'unknown') =>
      stepRows(
        depthSteps(),
        { doc: view.doc, marked: false, liveness: view.liveness },
        NOW,
        tier,
        ZONE,
        FIXTURE_RULE,
      );
    const find = (r: ReturnType<typeof on>, step: string) => must(r.find((x) => x.step === step));
    expect(find(on('production'), 'ALSC snapshot').command).toBe(
      'pnpm --filter @skating/lake-depth snapshot-alsc --prod',
    );
    expect(find(on('unknown'), 'ALSC snapshot').command).toBeNull();
    expect(find(on('unknown'), 'State-agency depths').command).toBeNull();
  });

  it('never says no run yet when the search stopped short of the history', () => {
    const steps = depthSteps();
    const never = must(steps.rows.find((r) => r.step === 'CSLAP snapshot'));
    const [a, b] = stepRows(
      { ...steps, rows: [never, { ...never, searchedAll: false }] },
      { doc: view.doc, marked: false, liveness: view.liveness },
      NOW,
      'dev',
    );
    expect(a?.state.words).toBe('no run yet');
    expect(b?.state).toEqual({ words: 'none lately', tone: 'dim' });
  });

  it('reads an open step of a kind with no set pace as open, never on time or stuck', () => {
    const steps = depthSteps();
    const row = must(steps.rows[4]);
    const inputs = must(row.livenessInputs);
    // An elevation-shaped kind: core names no quiet gap for it, so its verdict carries no pace.
    const unpaced = {
      ...row,
      livenessInputs: { ...inputs, self: { ...inputs.self, kind: 'elevation' } },
    };
    const [a] = stepRows(
      { ...steps, rows: [unpaced] },
      { doc: view.doc, marked: false, liveness: view.liveness },
      NOW + 90 * 60_000,
      'dev',
    );
    expect(a?.state).toEqual({ words: 'open, no set pace', tone: 'dim' });
  });

  it('reads the server’s verdict, then running, when no inputs were sent', () => {
    const steps = depthSteps();
    const row = { ...must(steps.rows[4]), livenessInputs: null, liveness: null };
    const late = {
      ...row,
      liveness: { state: 'late', quietMs: 1, expectedMs: 1, waitUntil: null },
    };
    const [a, b] = stepRows(
      { ...steps, rows: [late, row] as typeof steps.rows },
      { doc: view.doc, marked: false, liveness: view.liveness },
      NOW,
      'dev',
    );
    expect(a?.state.words).toBe('late');
    expect(b?.state.words).toBe('running');
  });

  it('reads a marked step and the page’s own marked run as marked failed', () => {
    const steps = depthSteps();
    const marked = { ...must(steps.rows[0]), marked: true };
    const [a] = stepRows(
      { ...steps, rows: [marked] as typeof steps.rows },
      { doc: view.doc, marked: true, liveness: view.liveness },
      NOW,
      'dev',
    );
    expect(a?.state.words).toBe('marked failed');
    const own = stepRows(
      depthSteps(),
      { doc: view.doc, marked: true, liveness: view.liveness },
      NOW,
      'dev',
    );
    expect(own.find((r) => r.current)?.state.words).toBe('marked failed');
  });
});

describe('Depth on file', () => {
  it('draws the nine rungs best first, with the run’s moves', () => {
    const ladder = ladderModel(
      headModel(HEAD_WHOLE),
      HEAD_WHOLE.depthBySource,
      failedLoadDoc(),
      DEPTH_LOAD ?? null,
    );
    expect(ladder.rungs.map((r) => r.source)).toEqual([...DEPTH_SOURCES]);
    expect(ladder.total).toBe(6_039);
    expect(ladder.showMoves).toBe(true);
    expect(ladder.movesRecorded).toBe(true);
    expect(ladder.rungs[1]).toMatchObject({ bodies: 1_964, move: 41 });
    expect(ladder.rungs[0]?.move).toBe(0);
    const shares = ladder.rungs.reduce((s, r) => s + (r.share ?? 0), 0);
    expect(shares).toBeCloseTo(1, 10);
  });

  it('waits for the counts, and says when the run’s moves weren’t recorded', () => {
    const ladder = ladderModel(headModel(HEAD_COUNTING), null, noLadderDoc(), DEPTH_LOAD ?? null);
    expect(ladder.total).toBeNull();
    expect(
      ladder.rungs.every((r) => r.bodies === null && r.share === null && r.move === null),
    ).toBe(true);
    expect(ladder.movesRecorded).toBe(false);
    expect(ladder.counting).toBe(true);
    // A head that hasn't loaded (or failed: the toast says so) never claims the counts are filling.
    expect(
      ladderModel(headModel(undefined), undefined, noLadderDoc(), DEPTH_LOAD ?? null).counting,
    ).toBe(false);
  });

  it('draws This run only for the two writes that move the ladder', () => {
    const snapshot = ENRICHMENT_STEPS.find((s) => s.step === 'ALSC snapshot') ?? null;
    expect(
      ladderModel(headModel(HEAD_WHOLE), HEAD_WHOLE.depthBySource, failedLoadDoc(), snapshot)
        .showMoves,
    ).toBe(false);
    expect(showsLadder(snapshot)).toBe(true);
    expect(showsLadder(ENRICHMENT_STEPS.find((s) => s.step === 'Elevation load') ?? null)).toBe(
      false,
    );
    expect(showsLadder(null)).toBe(false);
  });
});

describe('the diagnosis prompt’s facts', () => {
  it('says what ran and where, never a person', () => {
    const view = {
      ...failedLoadView(),
      marked: {
        by: { id: 'p' as never, name: 'Teagan Atwater', avatarUrl: null },
        at: NOW,
        reason: 'Teagan said so',
        loaderFinish: null,
      },
    };
    const facts = enrichmentRunFacts(view, view.liveness, ZONE);
    expect(facts.what).toBe(
      'the Depth load step of the depth enrichment ("lake depth join · VT state-agency depths")',
    );
    expect(facts.where).toBe('my laptop (@skating/lake-depth), recording to the dev deployment');
    expect(facts.failures[0]).toEqual({
      key: 'vt-anr/champlain-main',
      reason: 'load: Too many bytes read in a single function execution (limit: 16 MB)',
    });
    expect(facts.check).toContain(`${W.CHECK_BATCH}: ${W.BATCH_CAP}`);
    expect(JSON.stringify(facts)).not.toMatch(/Teagan/);
  });

  it('names no package for a run no step records, and production by its word', () => {
    const doc = failedLoadDoc({ kind: 'canonical_water' as never, isProd: true });
    const facts = enrichmentRunFacts({ doc, marked: null, waiting: null }, { state: 'finished' });
    expect(facts.what).toBe('the enrichment run "lake depth join · VT state-agency depths"');
    expect(facts.where).toBe('my laptop, recording to the production deployment');
  });
});
