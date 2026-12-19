import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AERIAL_BUILD_STAGES,
  AERIAL_COUNTS,
  AERIAL_FIRST_RECONCILE_ROUND,
  AERIAL_FLY_APP,
  AERIAL_LEFT_MAX_SECONDS,
  AERIAL_RATE_MIN_SPAN_MS,
  AERIAL_REFUSED_NOTE,
  AERIAL_STAGE_KINDS,
  AERIAL_VERIFY_CHECKS,
  type AerialBuildStage,
  type AerialRunFacts,
  aerialAbandoned,
  aerialArchiveOf,
  aerialBuildState,
  aerialCheckCountName,
  aerialChecksFailed,
  aerialCommands,
  aerialFailedAs,
  aerialFailedStateOf,
  aerialFlownNote,
  aerialFlownOf,
  aerialHeadline,
  aerialKindOf,
  aerialLastHeardAt,
  aerialMachinePattern,
  aerialOffSeasonNote,
  aerialOffSeasonOf,
  aerialPilotOfLabel,
  aerialReportOf,
  aerialRunLiveness,
  aerialStageIndex,
  aerialStageOf,
  aerialStagePace,
  aerialStamp,
  aerialWriteRate,
  isAerialCampaignId,
  isAerialFlyApp,
  isAerialPilotCampaign,
  isAerialRefused,
} from './aerialBuild';
import { pasteWords } from './corpusCommands';
import { D3_BANNED } from './d3Words';
import { RUN_WAIT_MS } from './runLiveness';

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 1, 16, 10);
const STAGES: AerialBuildStage[] = ['select', 'tiles', 'assemble', 'verify'];

/** A finished, succeeded stage row, started `start` minutes before NOW. */
function run(stage: AerialBuildStage, start: number, over: Partial<AerialRunFacts> = {}) {
  return {
    stage,
    status: 'succeeded' as const,
    startedAt: NOW - start * MINUTE,
    finishedAt: NOW - (start - 1) * MINUTE,
    progressAt: NOW - (start - 1) * MINUTE,
    marked: false,
    refused: false,
    stallWaitUntil: null,
    counts: [],
    ...over,
  } satisfies AerialRunFacts;
}

/** An open row, last heard `quiet` minutes ago. */
const open = (stage: AerialBuildStage, start: number, quiet: number, over = {}) =>
  run(stage, start, {
    status: 'running',
    finishedAt: null,
    progressAt: NOW - quiet * MINUTE,
    ...over,
  });

describe('the campaign and its Machines', () => {
  it('takes exactly the ids spawn.sh takes', () => {
    for (const id of ['naip-20261201', 'naip-pilot-20261127'])
      expect(isAerialCampaignId(id)).toBe(true);
    for (const id of [
      'naip-2026120',
      'naip-202612011',
      'a07a-20261012',
      'naip-pilot-x',
      ' naip-20261201',
      '',
    ]) {
      expect(isAerialCampaignId(id)).toBe(false);
    }
    expect(isAerialPilotCampaign('naip-pilot-20261127')).toBe(true);
    expect(isAerialPilotCampaign('naip-20261127')).toBe(false);
    expect(isAerialPilotCampaign('naip-pilot-x')).toBe(false);
  });

  it('stamps as spawn.sh does: naip- dropped, pilot- to p', () => {
    expect(aerialStamp('naip-20261201')).toBe('20261201');
    expect(aerialStamp('naip-pilot-20261127')).toBe('p20261127');
    expect(() => aerialStamp('naip-x')).toThrow();
  });

  it("selects this build's work tiles and assembler, and nothing of another build's or the pump's", () => {
    const names = [
      'aerial-20261201-602-745',
      'aerial-20261201-11-2',
      'aerial-asm-20261201',
      'aerial-20261202-602-745',
      'aerial-asm-20261202',
      'aerial-p20261201-602-745',
      'aerial-asm-p20261201',
      'aerial-202612010-1-1',
      'aerial-asm-202612011',
      'granule-hls-20261201-abc',
      'aerial-20261201',
    ];
    const ours = names.filter((n) => aerialMachinePattern('naip-20261201').test(n));
    expect(ours).toEqual([
      'aerial-20261201-602-745',
      'aerial-20261201-11-2',
      'aerial-asm-20261201',
      'aerial-20261201',
    ]);
    const pilot = names.filter((n) => aerialMachinePattern('naip-pilot-20261201').test(n));
    expect(pilot).toEqual(['aerial-p20261201-602-745', 'aerial-asm-p20261201']);
  });
});

describe('aerialStageOf', () => {
  it.each([
    ['aerial_select', 'Summer aerial: the frame rule over the NAIP catalog', 'select'],
    ['aerial_tiles', 'tiles naip-20261201', 'tiles'],
    ['aerial_assemble', 'assemble naip-20261201', 'assemble'],
    ['aerial_assemble', 'assemble naip-pilot-20261127 (pilot champlain)', 'assemble'],
    ['aerial_assemble', 'verify naip-20261201', 'verify'],
    ['aerial_assemble', 'naip-20261201 assemble', null],
    ['aerial_assemble', 'verify', null],
    ['lake_depth', 'verify naip-20261201', null],
  ] as const)('%s “%s” is %s', (kind, label, stage) => {
    expect(aerialStageOf({ kind, label })).toBe(stage);
  });

  it('is total, and never calls a verify label assemble', () => {
    const label = fc.oneof(
      fc.string(),
      fc.constantFrom('verify ', 'assemble ', 'tiles ').chain((p) => fc.string().map((r) => p + r)),
    );
    fc.assert(
      fc.property(
        fc.oneof(fc.constantFrom(...AERIAL_STAGE_KINDS), fc.string()),
        label,
        (kind, l) => {
          const stage = aerialStageOf({ kind, label: l });
          if (stage !== null) expect(aerialKindOf(stage)).toBe(kind);
          if (kind === 'aerial_assemble' && l.startsWith('verify ')) expect(stage).toBe('verify');
          if (stage === 'assemble') expect(l.startsWith('verify ')).toBe(false);
        },
      ),
    );
  });

  it('lists the four stages in order, each kind recorded by one or two of them', () => {
    expect(AERIAL_BUILD_STAGES.map((s) => s.stage)).toEqual(STAGES);
    expect(STAGES.map(aerialStageIndex)).toEqual([0, 1, 2, 3]);
    expect(new Set(AERIAL_BUILD_STAGES.map((s) => s.kind))).toEqual(new Set(AERIAL_STAGE_KINDS));
  });

  it('reads a pilot’s name from a stage label', () => {
    expect(aerialPilotOfLabel('tiles naip-pilot-20261127 (pilot champlain-north)')).toBe(
      'champlain-north',
    );
    expect(aerialPilotOfLabel('tiles naip-20261201')).toBeNull();
    expect(aerialPilotOfLabel('tiles x (pilot Bad Name)')).toBeNull();
  });
});

describe('the notes the stages write and the page reads', () => {
  it('reads back the flown note it writes, and refuses a day that isn’t one', () => {
    const note = aerialFlownNote('2018-06-02', '2025-08-14');
    expect(note).toBe('flown 2018-06-02 to 2025-08-14');
    expect(aerialFlownOf(['report /x', note])).toEqual({ first: '2018-06-02', last: '2025-08-14' });
    expect(aerialFlownOf(['flown sometime'])).toBeNull();
    expect(aerialFlownOf(undefined)).toBeNull();
    expect(() => aerialFlownNote('2018-6-2', '2025-08-14')).toThrow();
  });

  it('reads back the off-season notes by reason, in order', () => {
    const notes = [
      aerialOffSeasonNote('allTurned', ['4506827se', '4407155ne']),
      aerialOffSeasonNote('noLeafOn', ['4107202se']),
      'something else',
    ];
    expect(aerialOffSeasonOf(notes)).toEqual([
      { why: 'noLeafOn', keys: ['4107202se'] },
      { why: 'allTurned', keys: ['4506827se', '4407155ne'] },
    ]);
    expect(aerialOffSeasonOf(['off-season noLeafOn: '])).toEqual([{ why: 'noLeafOn', keys: [] }]);
    expect(aerialOffSeasonOf(null)).toEqual([]);
  });

  it('reads the report, the archive (as made and as taken) and the refused note', () => {
    expect(aerialReportOf(['report scripts/aerial/.scratch/naip-20261201/report'])).toBe(
      'scripts/aerial/.scratch/naip-20261201/report',
    );
    expect(aerialReportOf(['report '])).toBeNull();
    expect(aerialReportOf(undefined)).toBeNull();
    expect(aerialArchiveOf(['archive dev/naip/naip-summer-20261201.pmtiles', 'index x'])).toBe(
      'dev/naip/naip-summer-20261201.pmtiles',
    );
    expect(
      aerialArchiveOf(['already assembled (2026-12-01T21:00:00Z): archive dev/naip/a.pmtiles']),
    ).toBe('dev/naip/a.pmtiles');
    expect(aerialArchiveOf(['index dev/naip/a.json'])).toBeNull();
    expect(aerialArchiveOf(undefined)).toBeNull();
    expect(isAerialRefused([AERIAL_REFUSED_NOTE])).toBe(true);
    expect(isAerialRefused(['refused'])).toBe(false);
    expect(isAerialRefused(undefined)).toBe(false);
  });

  it('names each check’s count as verify’s CLI does', () => {
    expect(aerialCheckCountName('spot reads')).toBe('spotreadsProblems');
    expect(AERIAL_VERIFY_CHECKS.map((c) => c.count)).toEqual([
      'archiveProblems',
      'countsProblems',
      'copiesProblems',
      'spotreadsProblems',
      'datesProblems',
      'pmtilesshowProblems',
    ]);
  });
});

describe('aerialHeadline', () => {
  const c = (o: Record<string, number>) =>
    Object.entries(o).map(([name, value]) => ({ name, value }));

  it('reads each stage’s facts', () => {
    expect(
      aerialHeadline('select', c({ cells: 9168, thumbnailsScored: 4200, thumbnailsToScore: 9800 })),
    ).toEqual({
      stage: 'select',
      cells: 9168,
      workTiles: null,
      workTilesCut: null,
      thumbnailsScored: 4200,
      thumbnailsToScore: 9800,
    });
    expect(
      aerialHeadline(
        'tiles',
        c({ workTiles: 1764, landed: 1204, outstanding: 560, round: 1, machinesUp: 23 }),
      ),
    ).toEqual({
      stage: 'tiles',
      landed: 1204,
      workTiles: 1764,
      outstanding: 560,
      round: 1,
      rounds: null,
      machinesUp: 23,
      machinesUpAt: null,
    });
    // The count's own time, written with it, is read beside it (never the row's heartbeat).
    expect(
      aerialHeadline('tiles', c({ machinesUp: 23, machinesUpAt: NOW - 25 * MINUTE })),
    ).toMatchObject({ machinesUp: 23, machinesUpAt: NOW - 25 * MINUTE });
    const verify = aerialHeadline(
      'verify',
      c({
        archiveProblems: 0,
        countsProblems: 0,
        copiesProblems: 2,
        countsWorkTilesRead: 1150,
        countsWorkTiles: 1764,
      }),
    );
    expect(verify).toMatchObject({
      stage: 'verify',
      checksRun: 3,
      checksPassed: 2,
      checksTotal: 5,
      countsWorkTilesRead: 1150,
      countsWorkTiles: 1764,
    });
    // The optional reader counts once it reports.
    expect(aerialHeadline('verify', c({ pmtilesshowProblems: 0 }))).toMatchObject({
      checksTotal: 6,
    });
  });

  it('gives a time left only from a rate, and only while bytes remain', () => {
    const gb = 1e9;
    const at = (o: Record<string, number>) => aerialHeadline('assemble', c(o));
    expect(
      at({ bytesWritten: 112 * gb, archiveBytes: 262 * gb, zoomWriting: 17, writeMBps: 46 }),
    ).toMatchObject({
      writeMBps: 46,
      secondsLeft: Math.ceil((150 * gb) / 46e6),
    });
    expect(at({ bytesWritten: 112 * gb, archiveBytes: 262 * gb })).toMatchObject({
      writeMBps: null,
      secondsLeft: null,
    });
    expect(at({ bytesWritten: 262 * gb, archiveBytes: 262 * gb, writeMBps: 46 }).stage).toBe(
      'assemble',
    );
    expect(at({ bytesWritten: 262 * gb, archiveBytes: 262 * gb, writeMBps: 46 })).toMatchObject({
      secondsLeft: null,
    });
    expect(at({ bytesWritten: 1, writeMBps: 46 })).toMatchObject({ secondsLeft: null });
    expect(at({ bytesWritten: 1, archiveBytes: 2, writeMBps: 0 })).toMatchObject({
      secondsLeft: null,
    });
  });

  it('reads round 0 as the first reconcile, before anything is spawned: the one meaning the stage writes and the page reads', () => {
    // The stage counts 0 as its first reconcile starts (with any wait for an earlier run's
    // Machines), then 1, 2, 3 as each spawn round starts (`runTileRounds`' `onRound`).
    expect(AERIAL_FIRST_RECONCILE_ROUND).toBe(0);
    expect(aerialHeadline('tiles', c({ round: AERIAL_FIRST_RECONCILE_ROUND }))).toMatchObject({
      round: 0,
      rounds: null,
    });
    expect(aerialHeadline('tiles', c({ round: 3, rounds: 3 }))).toMatchObject({
      round: 3,
      rounds: 3,
    });
  });

  it('puts a time left only on a sane estimate: never negative, never past a day, never without a rate', () => {
    const gb = 1e9;
    const at = (o: Record<string, number>) => aerialHeadline('assemble', c(o));
    // The planned archive size is the whole: 150 GB left at 46 MB/s is about 55 minutes.
    expect(at({ bytesWritten: 112 * gb, archiveBytes: 262 * gb, writeMBps: 46 })).toMatchObject({
      secondsLeft: Math.ceil((150 * gb) / 46e6),
    });
    expect(Math.round(Math.ceil((150 * gb) / 46e6) / 60)).toBe(54);
    // A rate near zero gives days: no estimate.
    expect(at({ bytesWritten: 1 * gb, archiveBytes: 262 * gb, writeMBps: 0.5 })).toMatchObject({
      secondsLeft: null,
    });
    expect(at({ bytesWritten: 1 * gb, archiveBytes: 262 * gb, writeMBps: 1e-300 })).toMatchObject({
      secondsLeft: null,
    });
    // Exactly a day is still said; a second more isn't.
    const mbps = (262 * gb - 1 * gb) / 1e6 / AERIAL_LEFT_MAX_SECONDS;
    expect(at({ bytesWritten: 1 * gb, archiveBytes: 262 * gb, writeMBps: mbps })).toMatchObject({
      secondsLeft: AERIAL_LEFT_MAX_SECONDS,
    });
    expect(
      at({ bytesWritten: 1 * gb, archiveBytes: 262 * gb, writeMBps: mbps * 0.999 }),
    ).toMatchObject({ secondsLeft: null });
    // Bytes past the plan read as the plan: nothing left, no estimate, nothing negative.
    expect(at({ bytesWritten: 300 * gb, archiveBytes: 262 * gb, writeMBps: 46 })).toMatchObject({
      bytesWritten: 262 * gb,
      secondsLeft: null,
    });
    // A negative or non-finite rate is no rate.
    for (const writeMBps of [-46, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(at({ bytesWritten: 1 * gb, archiveBytes: 262 * gb, writeMBps })).toMatchObject({
        writeMBps: null,
        secondsLeft: null,
      });
    }
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1e13, noNaN: true }),
        fc.double({ min: 0, max: 1e13, noNaN: true }),
        fc.double({ noNaN: false }),
        (written, archive, rate) => {
          const h = at({ bytesWritten: written, archiveBytes: archive, writeMBps: rate });
          if (h.stage !== 'assemble' || h.secondsLeft === null) return;
          expect(h.secondsLeft).toBeGreaterThan(0);
          expect(h.secondsLeft).toBeLessThanOrEqual(AERIAL_LEFT_MAX_SECONDS);
          expect(Number.isInteger(h.secondsLeft)).toBe(true);
          expect(rate).toBeGreaterThan(0);
          expect(written).toBeLessThan(archive);
        },
      ),
    );
  });

  it('never reads a part over its whole, nor anything negative or not finite', () => {
    const value = fc.oneof(
      fc.double({ noNaN: false }),
      fc.integer({ min: -5, max: 10_000 }),
      fc.constant(Number.POSITIVE_INFINITY),
    );
    const names: string[] = [
      ...Object.values(AERIAL_COUNTS),
      ...AERIAL_VERIFY_CHECKS.map((v) => v.count),
    ];
    fc.assert(
      fc.property(
        fc.constantFrom(...STAGES),
        fc.array(fc.record({ name: fc.constantFrom(...names), value }), { maxLength: 30 }),
        (stage, counts) => {
          const h = aerialHeadline(stage, counts);
          for (const v of Object.values(h)) {
            if (typeof v === 'number') expect(Number.isFinite(v) && v >= 0).toBe(true);
          }
          if (h.stage === 'tiles' && h.landed !== null && h.workTiles !== null) {
            expect(h.landed).toBeLessThanOrEqual(h.workTiles);
          }
          if (h.stage === 'select' && h.thumbnailsScored !== null && h.thumbnailsToScore !== null) {
            expect(h.thumbnailsScored).toBeLessThanOrEqual(h.thumbnailsToScore);
          }
          if (h.stage === 'assemble') {
            if (h.bytesWritten !== null && h.archiveBytes !== null) {
              expect(h.bytesWritten).toBeLessThanOrEqual(h.archiveBytes);
            }
            if (h.secondsLeft !== null) expect(h.writeMBps).not.toBeNull();
          }
          if (h.stage === 'verify') {
            expect(h.checksPassed).toBeLessThanOrEqual(h.checksRun);
            expect(h.checksRun).toBeLessThanOrEqual(h.checksTotal);
          }
        },
      ),
    );
  });

  it('tells checks that failed from a verify that found nothing', () => {
    expect(aerialChecksFailed(c({ archiveProblems: 0, datesProblems: 3 }))).toBe(true);
    expect(aerialChecksFailed(c({ archiveProblems: 0 }))).toBe(false);
    expect(aerialChecksFailed([])).toBe(false);
  });
});

describe('aerialWriteRate', () => {
  const s = (minute: number, gb: number) => ({ at: minute * MINUTE, bytesWritten: gb * 1e9 });

  it('reads the newest three beats spanning five minutes or more', () => {
    // 3 GB over 5 minutes is 10 MB/s; the oldest beat is outside the newest three.
    expect(aerialWriteRate([s(0, 0), s(10, 100), s(12, 101), s(15, 103)])).toBeCloseTo(
      3e9 / 1e6 / (5 * 60),
    );
    expect(aerialWriteRate([s(0, 0), s(5, 15)])).toBeCloseTo(50);
  });

  it('gives none from fewer than two beats, a short span, or across a restart', () => {
    expect(aerialWriteRate([])).toBeNull();
    expect(aerialWriteRate([s(0, 1)])).toBeNull();
    expect(aerialWriteRate([s(0, 1), s(4, 5)])).toBeNull();
    // Bytes going backwards is a new Machine: only what follows counts.
    expect(aerialWriteRate([s(0, 0), s(10, 100), s(11, 1)])).toBeNull();
    expect(aerialWriteRate([s(0, 0), s(10, 100), s(11, 1), s(16, 16)])).toBeCloseTo(50);
    // A clock that didn't move forward restarts too.
    expect(aerialWriteRate([s(0, 0), s(10, 100), s(10, 101)])).toBeNull();
    expect(aerialWriteRate([{ at: Number.NaN, bytesWritten: 1 }, s(0, 0), s(5, 3)])).toBeCloseTo(
      10,
    );
  });

  it('is never negative and never read over less than the minimum span', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({ at: fc.integer({ min: 0, max: 60 * MINUTE }), bytesWritten: fc.nat() }),
          { maxLength: 8 },
        ),
        (samples) => {
          const rate = aerialWriteRate(samples);
          if (rate !== null) expect(rate).toBeGreaterThanOrEqual(0);
          if (samples.length < 2) expect(rate).toBeNull();
        },
      ),
    );
    expect(AERIAL_RATE_MIN_SPAN_MS).toBe(5 * MINUTE);
  });
});

describe('aerialBuildState: the page’s states (B05 §11.4), as a table', () => {
  const T = (stage: AerialBuildStage, start: number, quiet: number, over = {}) =>
    open(stage, start, quiet, over);
  const failed = (stage: AerialBuildStage, start: number, over = {}) =>
    run(stage, start, { status: 'failed', ...over });

  it.each([
    ['nothing reported yet', [], 'nothing', null, null, 'finished'],
    ['select running', [T('select', 5, 0)], 'running', 'select', null, 'running'],
    [
      'tiles running',
      [run('select', 200), T('tiles', 190, 4)],
      'running',
      'tiles',
      null,
      'running',
    ],
    ['tiles late', [run('select', 200), T('tiles', 190, 34)], 'running', 'tiles', null, 'late'],
    [
      'tiles stalled',
      [run('select', 400), T('tiles', 390, 125)],
      'running',
      'tiles',
      null,
      'stalled',
    ],
    [
      'tiles stalled with a wait held',
      [run('select', 400), T('tiles', 390, 125, { stallWaitUntil: NOW + RUN_WAIT_MS })],
      'running',
      'tiles',
      null,
      'waiting',
    ],
    [
      'assemble running',
      [run('select', 400), run('tiles', 390), T('assemble', 60, 1)],
      'running',
      'assemble',
      null,
      'running',
    ],
    [
      'verify running',
      [run('select', 400), run('tiles', 390), run('assemble', 100), T('verify', 20, 2)],
      'running',
      'verify',
      null,
      'running',
    ],
    [
      'between stages',
      [run('select', 400), run('tiles', 390)],
      'between',
      'tiles',
      'assemble',
      'finished',
    ],
    [
      'tiles failed',
      [run('select', 400), failed('tiles', 390)],
      'failed',
      'tiles',
      null,
      'finished',
    ],
    [
      'tiles marked failed, the loader’s own close beside it',
      [run('select', 400), failed('tiles', 390, { marked: true })],
      'failed',
      'tiles',
      null,
      'finished',
    ],
    [
      'assemble refused',
      [run('select', 400), run('tiles', 390), failed('assemble', 60, { refused: true })],
      'refused',
      'assemble',
      null,
      'finished',
    ],
    [
      'verify’s checks failed',
      [
        run('select', 400),
        run('tiles', 390),
        run('assemble', 100),
        failed('verify', 20, {
          counts: [{ name: 'datesProblems', value: 2 }],
          notes: ['report scripts/aerial/.scratch/naip-20261201/report'],
        }),
      ],
      'checksFailed',
      'verify',
      null,
      'finished',
    ],
    [
      // A check counted problems, then a later one threw: no report was written, so no verdict.
      'a verify that threw after a check found problems is failed, its error shown',
      [
        run('select', 400),
        run('tiles', 390),
        run('assemble', 100),
        failed('verify', 20, { counts: [{ name: 'countsProblems', value: 2 }] }),
      ],
      'failed',
      'verify',
      null,
      'finished',
    ],
    [
      'a verify that threw is failed, not a verdict',
      [run('select', 400), run('tiles', 390), run('assemble', 100), failed('verify', 20)],
      'failed',
      'verify',
      null,
      'finished',
    ],
    [
      'built and checked',
      [run('select', 400), run('tiles', 390), run('assemble', 100), run('verify', 20)],
      'built',
      'verify',
      null,
      'finished',
    ],
    [
      'an earlier stage re-run: select after the tiles',
      [run('select', 400), run('tiles', 390), run('assemble', 100), run('select', 50)],
      'between',
      'select',
      'tiles',
      'finished',
    ],
    [
      'a failed tiles re-run that landed',
      [run('select', 400), failed('tiles', 390), run('tiles', 200)],
      'between',
      'tiles',
      'assemble',
      'finished',
    ],
  ] as const)('%s', (_name, runs, phase, stage, next, liveness) => {
    const s = aerialBuildState(runs as readonly AerialRunFacts[], NOW);
    expect(s.phase).toBe(phase);
    expect(s.stage).toBe(stage);
    expect(s.next).toBe(next);
    expect(s.liveness.state).toBe(liveness);
    expect(s.stages.map((e) => e.stage)).toEqual(STAGES);
    if (phase === 'running') expect(s.current?.stage).toBe(stage);
    else expect(s.current).toBeNull();
  });

  /**
   * **One rule for how a failed row ended** (D370): the *Stages* table's row, the build's phase (the
   * page's badge), and the word the sidebar's tail and Health take (`aerialFailedAs`) all come from
   * `aerialFailedStateOf`, so a verify whose checks failed can't read *Checks failed* on the page and
   * *failed* in the lane, and a verify that crashed can't read as a verdict anywhere.
   */
  describe('how a failed row ended: one rule for the table, the badge, the lane and Health', () => {
    const REPORT = ['report scripts/aerial/.scratch/naip-20261201/report'];
    const PROBLEMS = [{ name: 'datesProblems', value: 2 }];
    const before = [run('select', 400), run('tiles', 390), run('assemble', 100)];
    it.each([
      [
        'a verify that ran every check, some with problems',
        'verify',
        { counts: PROBLEMS, notes: REPORT },
        'checksFailed',
      ],
      [
        'a verify that threw after a check found problems (no report)',
        'verify',
        { counts: PROBLEMS },
        'failed',
      ],
      [
        'a verify that wrote its report, no check counting problems',
        'verify',
        { notes: REPORT },
        'failed',
      ],
      ['a verify that threw', 'verify', {}, 'failed'],
      [
        'a checks verdict marked failed by a person',
        'verify',
        { counts: PROBLEMS, notes: REPORT, marked: true },
        'failed',
      ],
      ['a refused stage', 'assemble', { refused: true }, 'refused'],
      ['a refused stage marked failed', 'assemble', { refused: true, marked: true }, 'failed'],
      [
        'another stage with problems counted and a report note',
        'assemble',
        { counts: PROBLEMS, notes: REPORT },
        'failed',
      ],
    ] as const)('%s: %s reads %s', (_name, stage, over, word) => {
      const row = failed(stage, 20, over);
      expect(aerialFailedStateOf(row)).toBe(word);
      const runs = [...before.filter((r) => r.stage !== stage), row];
      const s = aerialBuildState(runs, NOW);
      // The table's row and the badge say one thing.
      expect(s.stages.find((e) => e.stage === stage)?.state).toBe(word);
      expect(s.phase).toBe(word);
      // And the lane and Health say it too where it's more than failed.
      expect(aerialFailedAs(s.phase)).toBe(word === 'failed' ? null : word);
    });

    it('says more than failed only for a refused or checks-failed build', () => {
      for (const phase of [
        'nothing',
        'running',
        'between',
        'failed',
        'refused',
        'checksFailed',
        'built',
      ] as const) {
        expect(aerialFailedAs(phase)).toBe(
          phase === 'refused' || phase === 'checksFailed' ? phase : null,
        );
      }
    });

    it('agrees with the build for any failed verify: its row, the phase and the tail word', () => {
      fc.assert(
        fc.property(
          fc.record({
            problems: fc.nat(3),
            report: fc.boolean(),
            marked: fc.boolean(),
            refused: fc.boolean(),
          }),
          ({ problems, report, marked, refused }) => {
            const row = failed('verify', 20, {
              counts: [{ name: 'countsProblems', value: problems }],
              ...(report && { notes: REPORT }),
              marked,
              refused,
            });
            const s = aerialBuildState([...before, row], NOW);
            const word = aerialFailedStateOf(row);
            expect(s.stages[3]?.state).toBe(word);
            expect(s.phase).toBe(word);
            expect(word === 'checksFailed').toBe(problems > 0 && report && !marked && !refused);
            expect(aerialFailedAs(s.phase) ?? 'failed').toBe(word);
          },
        ),
      );
    });
  });

  it('draws each stage’s row: done, earlier, runs, attempts newest first', () => {
    const firstTiles = failed('tiles', 390);
    const secondTiles = run('tiles', 200);
    const s = aerialBuildState(
      [run('select', 400), firstTiles, secondTiles, run('assemble', 100), run('select', 50)],
      NOW,
    );
    expect(s.stages.map((e) => e.state)).toEqual(['done', 'earlier', 'earlier', 'notStarted']);
    const tiles = s.stages[1];
    expect(tiles?.run).toBe(secondTiles);
    expect(tiles?.attempts).toEqual([firstTiles]);
    expect(tiles?.runs).toBe(2);
    expect(tiles?.earlier).toBe(true);
    expect(s.stages[3]).toMatchObject({ run: null, attempts: [], runs: 0, earlier: false });
  });

  it('reads an open row stalled in the table, and a running one late or running', () => {
    const states = (quiet: number, over = {}) =>
      aerialBuildState([run('select', 400), T('tiles', 390, quiet, over)], NOW).stages[1]?.state;
    expect(states(4)).toBe('running');
    expect(states(34)).toBe('late');
    expect(states(125)).toBe('stalled');
    expect(states(125, { stallWaitUntil: NOW + RUN_WAIT_MS })).toBe('stalled');
    expect(states(0, { progressAt: null })).toBe('late');
    const refused = aerialBuildState([failed('select', 5, { refused: true })], NOW).stages[0];
    expect(refused?.state).toBe('refused');
    const marked = aerialBuildState([failed('select', 5, { refused: true, marked: true })], NOW);
    expect(marked.stages[0]?.state).toBe('failed');
    expect(marked.phase).toBe('failed');
  });

  it('takes the worst open row as current, an older attempt left open included while it holds', () => {
    // Heard from 300 minutes ago, after the tiles re-run started 400 ago: two processes at once, so
    // it holds the build (D370) and, stalled, leads it.
    const zombie = T('tiles', 600, 300);
    const live = T('assemble', 30, 1);
    const s = aerialBuildState([run('select', 700), zombie, run('tiles', 400), live], NOW);
    expect(s.phase).toBe('running');
    expect(s.current).toBe(zombie);
    expect(s.liveness.state).toBe('stalled');
    expect(s.abandoned).toEqual([]);
    // Last heard 500 minutes ago, before that re-run started and succeeded: abandoned, it holds
    // nothing, and the assemble at work leads.
    const killed = T('tiles', 600, 500);
    const t = aerialBuildState([run('select', 700), killed, run('tiles', 400), live], NOW);
    expect(t.current).toBe(live);
    expect(t.liveness.state).toBe('running');
    expect(t.abandoned).toEqual([killed]);
    expect(t.stages[1]?.attemptStates).toEqual(['abandoned']);
    // Two on time: the newer leads.
    const a = T('tiles', 100, 1);
    const b = T('assemble', 50, 1);
    expect(aerialBuildState([a, b], NOW).current).toBe(b);
    expect(aerialBuildState([b, a], NOW).current).toBe(b);
  });

  it('shows the open row, else the phase’s stage’s newest', () => {
    const v = run('verify', 20);
    expect(
      aerialBuildState([run('select', 400), run('tiles', 390), run('assemble', 100), v], NOW).shown,
    ).toBe(v);
    const t = run('tiles', 390);
    expect(aerialBuildState([run('select', 400), t], NOW).shown).toBe(t);
    expect(aerialBuildState([], NOW).shown).toBeNull();
  });

  // ── The properties ──
  const facts = fc.record({
    stage: fc.constantFrom(...STAGES),
    status: fc.constantFrom('running' as const, 'succeeded' as const, 'failed' as const),
    startedAt: fc.integer({ min: NOW - 1000 * MINUTE, max: NOW }),
    finishedAt: fc.constant(null),
    progressAt: fc.option(fc.integer({ min: NOW - 1000 * MINUTE, max: NOW }), { nil: null }),
    marked: fc.boolean(),
    refused: fc.boolean(),
    stallWaitUntil: fc.option(fc.integer({ min: NOW - 60 * MINUTE, max: NOW + 60 * MINUTE }), {
      nil: null,
    }),
    counts: fc.constantFrom([], [{ name: 'datesProblems', value: 1 }]),
  });
  const rows = fc.array(facts, { maxLength: 12 });
  const newestOf = (rs: readonly AerialRunFacts[], st: AerialBuildStage) =>
    rs.filter((r) => r.stage === st).sort((a, b) => b.startedAt - a.startedAt)[0];
  const isOpen = (r: AerialRunFacts) => r.status === 'running' && !r.marked;

  it('runs exactly when a row is open, unmarked and not abandoned', () => {
    fc.assert(
      fc.property(rows, (rs) => {
        const s = aerialBuildState(rs, NOW);
        expect(s.phase === 'running').toBe(rs.some((r) => isOpen(r) && !aerialAbandoned(r, rs)));
        expect(s.phase === 'nothing').toBe(rs.length === 0);
        if (s.phase === 'running') expect(s.liveness.state).not.toBe('finished');
        else expect(s.liveness).toEqual({ state: 'finished' });
      }),
    );
  });

  it('builds only when verify succeeded after assemble, after the tiles, after select', () => {
    fc.assert(
      fc.property(rows, (rs) => {
        const s = aerialBuildState(rs, NOW);
        if (s.phase !== 'built') return;
        const [sel, til, asm, ver] = STAGES.map((st) => newestOf(rs, st));
        for (const r of [sel, til, asm, ver]) {
          expect(r?.status).toBe('succeeded');
          expect(r?.marked).toBe(false);
        }
        expect((ver as AerialRunFacts).startedAt).toBeGreaterThan(
          (asm as AerialRunFacts).startedAt,
        );
        expect((asm as AerialRunFacts).startedAt).toBeGreaterThan(
          (til as AerialRunFacts).startedAt,
        );
        expect((til as AerialRunFacts).startedAt).toBeGreaterThan(
          (sel as AerialRunFacts).startedAt,
        );
      }),
    );
  });

  it('reads a stage row older than an earlier stage’s newest as earlier', () => {
    fc.assert(
      fc.property(rows, (rs) => {
        const s = aerialBuildState(rs, NOW);
        for (const [i, entry] of s.stages.entries()) {
          if (entry.run === null) {
            expect(entry.earlier).toBe(false);
            continue;
          }
          const older = STAGES.slice(0, i).some((st) => {
            const before = newestOf(rs, st);
            return (
              before !== undefined && before.startedAt >= (entry.run as AerialRunFacts).startedAt
            );
          });
          expect(entry.earlier).toBe(older);
          if (older && !isOpen(entry.run)) expect(entry.state).toBe('earlier');
          expect(entry.runs).toBe(rs.filter((r) => r.stage === entry.stage).length);
        }
      }),
    );
  });
});

describe('an attempt left open that a later success outlived: abandoned (D370)', () => {
  const at = (h: number, m: number, s: number, ms = 0) => Date.UTC(2026, 10, 30, h, m, s, ms);
  const row = (
    stage: AerialBuildStage,
    startedAt: number,
    finishedAt: number | null,
    over: Partial<AerialRunFacts> = {},
  ): AerialRunFacts => ({
    stage,
    status: finishedAt === null ? 'running' : 'succeeded',
    startedAt,
    finishedAt,
    progressAt: finishedAt ?? startedAt,
    marked: false,
    refused: false,
    stallWaitUntil: null,
    counts: [],
    ...over,
  });

  /**
   * **The night of 2026-11-30, exactly**: the first launch stopped with Ctrl-C a second into select
   * (its row never closed), the re-run built and verified the whole archive.
   */
  const lastNight = () => {
    const killed = row('select', at(5, 41, 41), null);
    return {
      killed,
      rows: [
        killed,
        row('select', at(5, 41, 56, 800), at(5, 41, 59, 900)),
        row('tiles', at(5, 42, 11, 500), at(11, 9, 43, 900)),
        row('assemble', at(11, 10, 16, 700), at(12, 47, 5, 600)),
        row('verify', at(12, 47, 8), at(13, 6, 12, 400)),
      ],
    };
  };

  it('reads last night built and checked at any later clock, the killed select abandoned', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: at(13, 6, 12, 400), max: at(13, 6, 12, 400) + 400 * 86_400_000 }),
        (now) => {
          const { killed, rows: rs } = lastNight();
          const s = aerialBuildState(rs, now);
          expect(s.phase).toBe('built');
          expect(s.current).toBeNull();
          expect(s.liveness).toEqual({ state: 'finished' });
          expect(s.abandoned).toEqual([killed]);
          expect(s.stages.map((e) => e.state)).toEqual(['done', 'done', 'done', 'done']);
          expect(s.stages[0]?.attempts).toEqual([killed]);
          expect(s.stages[0]?.attemptStates).toEqual(['abandoned']);
        },
      ),
    );
  });

  it('never lets the killed select hold the build while the re-run works on', () => {
    const { rows: rs } = lastNight();
    // An hour into tiles, the tiles stage leads, on time; at the stalled mark of select's own gap
    // (50 minutes after its last word) it would have read stalled under the old rule.
    const s = aerialBuildState(
      rs
        .slice(0, 3)
        .map((r) =>
          r.stage === 'tiles'
            ? { ...r, status: 'running' as const, finishedAt: null, progressAt: at(6, 40, 0) }
            : r,
        ),
      at(6, 42, 0),
    );
    expect(s.phase).toBe('running');
    expect(s.current?.stage).toBe('tiles');
    expect(s.liveness.state).toBe('running');
  });

  const open = (stage: AerialBuildStage, startedAt: number, heard: number, over = {}) =>
    row(stage, startedAt, null, { progressAt: heard, ...over });
  const H = 3_600_000;
  const T0 = Date.UTC(2026, 10, 30, 0, 0);
  const at_ = (hours: number) => T0 + hours * H;
  const done = (stage: AerialBuildStage, from: number, to: number, over = {}) =>
    row(stage, at_(from), at_(to), over);
  const NOW_ = at_(20);

  it.each([
    [
      'an old select left open, a later select, tiles, assemble and verify succeeded: built',
      [
        open('select', at_(1), at_(1)),
        done('select', 2, 3),
        done('tiles', 3, 8),
        done('assemble', 8, 10),
        done('verify', 10, 11),
      ],
      'built',
      ['select'],
    ],
    [
      // The only tiles run on record never closed: nothing says it finished, and the assemble that
      // followed may have read part of what it cut. Only a later tiles success lets it go.
      'an old tiles left open with no later tiles success, a later assemble succeeded: still held',
      [
        done('select', 0, 1),
        open('tiles', at_(1), at_(2)),
        done('assemble', 8, 10),
        done('verify', 10, 11),
      ],
      'running',
      [],
    ],
    [
      'an old select left open, a later select still running: both held, the worst leads',
      [open('select', at_(1), at_(1)), open('select', at_(2), at_(19.99))],
      'running',
      [],
    ],
    [
      'an old select left open, a later select that failed: still held',
      [open('select', at_(1), at_(1)), done('select', 2, 3, { status: 'failed' })],
      'running',
      [],
    ],
    [
      'an old select left open, a later select marked failed: still held',
      [open('select', at_(1), at_(1)), done('select', 2, 3, { marked: true })],
      'running',
      [],
    ],
    [
      'an old select left open, a later select refused: still held',
      [open('select', at_(1), at_(1)), done('select', 2, 3, { status: 'failed', refused: true })],
      'running',
      [],
    ],
    [
      'two processes at once: the old select beat after the later one started, so it holds',
      [
        open('select', at_(1), at_(2.5)),
        done('select', 2, 3),
        done('tiles', 3, 8),
        done('assemble', 8, 10),
        done('verify', 10, 11),
      ],
      'running',
      [],
    ],
    [
      'heard at the very instant the later run started: equal instants hold',
      [
        open('select', at_(1), at_(2)),
        done('select', 2, 3),
        done('tiles', 3, 8),
        done('assemble', 8, 10),
        done('verify', 10, 11),
      ],
      'running',
      [],
    ],
    [
      'heard a millisecond before the later run started: abandoned',
      [
        open('select', at_(1), at_(2) - 1),
        done('select', 2, 3),
        done('tiles', 3, 8),
        done('assemble', 8, 10),
        done('verify', 10, 11),
      ],
      'built',
      ['select'],
    ],
    [
      'an old tiles left open, a later tiles succeeded, a newer tiles running: the old let go, the newest leads',
      [
        done('select', 0, 1),
        open('tiles', at_(1), at_(1)),
        done('tiles', 2, 3),
        open('tiles', at_(4), at_(19.99)),
      ],
      'running',
      ['tiles'],
    ],
    [
      'a later success of another build’s rows never reaches here: only one build’s rows are read',
      [open('select', at_(1), at_(1))],
      'running',
      [],
    ],
  ] as const)('%s', (_name, rs, phase, abandoned) => {
    const s = aerialBuildState(rs as readonly AerialRunFacts[], NOW_);
    expect(s.phase).toBe(phase);
    expect(s.abandoned.map((r) => r.stage)).toEqual(abandoned);
    for (const r of s.abandoned) expect(s.current).not.toBe(r);
  });

  it('reads a row heard from by its newest beat, else its start', () => {
    expect(aerialLastHeardAt({ startedAt: 10, progressAt: null })).toBe(10);
    expect(aerialLastHeardAt({ startedAt: 10, progressAt: 25 })).toBe(25);
    // A stray older beat never moves it before the start.
    expect(aerialLastHeardAt({ startedAt: 10, progressAt: 5 })).toBe(10);
  });

  it('never calls a closed or marked row abandoned', () => {
    const later = done('select', 2, 3);
    expect(aerialAbandoned(done('select', 1, 1.5), [later])).toBe(false);
    expect(aerialAbandoned(open('select', at_(1), at_(1), { marked: true }), [later])).toBe(false);
    expect(aerialAbandoned(open('select', at_(1), at_(1)), [later])).toBe(true);
    // Another stage's success, however late, is not this stage's.
    expect(aerialAbandoned(open('select', at_(1), at_(1)), [done('tiles', 2, 3)])).toBe(false);
  });

  // ── The properties ──
  const STATES = ['running', 'notRecorded', 'late', 'waiting', 'stalled'] as const;
  const rank = (state: string) => STATES.indexOf(state as (typeof STATES)[number]);
  const facts = fc.record({
    stage: fc.constantFrom(...STAGES),
    status: fc.constantFrom('running' as const, 'succeeded' as const, 'failed' as const),
    startedAt: fc.integer({ min: NOW - 1000 * MINUTE, max: NOW }),
    finishedAt: fc.constant(null),
    progressAt: fc.option(fc.integer({ min: NOW - 1000 * MINUTE, max: NOW }), { nil: null }),
    marked: fc.boolean(),
    refused: fc.boolean(),
    stallWaitUntil: fc.option(fc.integer({ min: NOW - 60 * MINUTE, max: NOW + 60 * MINUTE }), {
      nil: null,
    }),
    counts: fc.constant([]),
  });
  const rows = fc.array(facts, { maxLength: 12 });

  it('a row still beating never lets the build read better: it holds, and it leads at least as badly as it reads', () => {
    fc.assert(
      fc.property(
        rows,
        fc.constantFrom(...STAGES),
        fc.integer({ min: NOW - 1000 * MINUTE, max: NOW }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.option(fc.integer({ min: NOW - 60 * MINUTE, max: NOW + 60 * MINUTE }), { nil: null }),
        (rs, stage, startedAt, where, stallWaitUntil) => {
          // Heard from at or after every start of its stage: still beating past any later run's start.
          const starts = rs.filter((r) => r.stage === stage).map((r) => r.startedAt);
          const heardFrom = Math.max(startedAt, ...starts);
          const progressAt = Math.round(heardFrom + where * (NOW - heardFrom));
          const beating: AerialRunFacts = {
            stage,
            status: 'running',
            startedAt,
            finishedAt: null,
            progressAt,
            marked: false,
            refused: false,
            stallWaitUntil,
            counts: [],
          };
          const all = [...rs, beating];
          expect(aerialAbandoned(beating, all)).toBe(false);
          const s = aerialBuildState(all, NOW);
          expect(s.phase).toBe('running');
          expect(rank(s.liveness.state)).toBeGreaterThanOrEqual(
            rank(aerialRunLiveness(beating, NOW).state),
          );
        },
      ),
    );
  });

  it('reads a build as it would without its abandoned rows, and lists them only as attempts', () => {
    fc.assert(
      fc.property(rows, (rs) => {
        const s = aerialBuildState(rs, NOW);
        const without = aerialBuildState(
          rs.filter((r) => !s.abandoned.includes(r)),
          NOW,
        );
        expect(s.phase).toBe(without.phase);
        expect(s.stage).toBe(without.stage);
        expect(s.next).toBe(without.next);
        expect(s.current).toBe(without.current);
        expect(s.shown).toBe(without.shown);
        expect(s.liveness).toEqual(without.liveness);
        expect(s.stages.map((e) => e.state)).toEqual(without.stages.map((e) => e.state));
        for (const e of s.stages) {
          // A stage's newest is never abandoned; an attempt is abandoned exactly when the rule says.
          expect(e.state).not.toBe('abandoned');
          expect(e.attemptStates.length).toBe(e.attempts.length);
          e.attempts.forEach((a, i) => {
            expect(e.attemptStates[i] === 'abandoned').toBe(s.abandoned.includes(a));
            expect(s.abandoned.includes(a)).toBe(aerialAbandoned(a, rs));
          });
        }
      }),
    );
  });
});

describe('aerialRunLiveness and the pace', () => {
  it('judges a stage by its kind’s gap', () => {
    const tiles = open('tiles', 100, 21);
    expect(aerialRunLiveness(tiles, NOW).state).toBe('late');
    expect(aerialRunLiveness({ ...tiles, marked: true }, NOW).state).toBe('finished');
    expect(aerialRunLiveness(open('select', 100, 11), NOW).state).toBe('late');
    expect(aerialRunLiveness(open('verify', 100, 19), NOW).state).toBe('running');
    expect(aerialStagePace('tiles')).toEqual({
      expectedMs: 10 * MINUTE,
      lateAfterMs: 20 * MINUTE,
      stalledAfterMs: 100 * MINUTE,
    });
    expect(aerialStagePace('select').stalledAfterMs).toBe(50 * MINUTE);
  });
});

describe('aerialCommands', () => {
  it('a build that recorded on production carries --prod on every line that runs a stage', () => {
    const lines = aerialCommands('naip-20261201', 'tiles', null, false, true);
    const runs = lines.filter((l) => l.command.startsWith('caffeinate'));
    expect(runs.map((l) => l.command)).toEqual([
      'caffeinate -i scripts/aerial/run-aerial.sh naip-20261201 --prod',
      'caffeinate -i scripts/aerial/run-aerial.sh naip-20261201 --stage tiles --prod',
    ]);
    for (const l of lines.filter((x) => !x.command.startsWith('caffeinate'))) {
      expect(l.command).not.toContain('--prod');
    }
    expect(aerialCommands('naip-20261201', 'tiles').some((l) => l.command.includes('--prod'))).toBe(
      false,
    );
  });

  it('prints the five lines, each runnable from the repo’s root', () => {
    const lines = aerialCommands('naip-20261201', 'tiles');
    expect(lines.map((l) => l.command)).toEqual([
      'caffeinate -i scripts/aerial/run-aerial.sh naip-20261201',
      'caffeinate -i scripts/aerial/run-aerial.sh naip-20261201 --stage tiles',
      'tail -f scripts/aerial/.scratch/run-naip-20261201.log',
      'fly machine list --app skating-imagery',
      `fly machine list --app skating-imagery --json | jq -r '.[] | select((.name // "") | test("^aerial-(asm-)?20261201(-|$)")) | .id' | xargs -r -n1 fly machine stop --app skating-imagery`,
    ]);
    // Every line but the stop pipeline is a plain paste.
    for (const l of lines.slice(0, -1)) expect(pasteWords(l.command)).not.toBeNull();
  });

  it('leaves out the stage alone with no stage, and the run lines for a pilot without its name', () => {
    expect(aerialCommands('naip-20261201', null)).toHaveLength(4);
    // A pilot is narrowed (its select takes --cells): no carry on, its later stages alone.
    const pilot = aerialCommands('naip-pilot-20261127', 'assemble', 'champlain');
    expect(pilot.map((l) => l.command).slice(0, 2)).toEqual([
      'caffeinate -i scripts/aerial/run-aerial.sh naip-pilot-20261127 --stage assemble --pilot champlain',
      'tail -f scripts/aerial/.scratch/run-naip-pilot-20261127.log',
    ]);
    expect(pilot.at(-1)?.command).toContain('test("^aerial-(asm-)?p20261127(-|$)")');
    expect(aerialCommands('naip-pilot-20261127', 'tiles').map((l) => l.command)).toEqual(
      pilot.slice(1).map((l) => l.command),
    );
    expect(aerialCommands('naip-pilot-20261127', 'tiles', 'Bad Name')).toHaveLength(3);
    expect(aerialCommands('naip-x', 'tiles')).toEqual([]);
  });

  it('never prints a line that runs select for a narrowed build: without its flags select picks the whole region', () => {
    // Whatever the stage, a narrowed build's lines never run select — the whole build (stage all)
    // or select alone — and every stage after select is still given alone.
    fc.assert(
      fc.property(
        fc.constantFrom<AerialBuildStage | null>(null, 'select', 'tiles', 'assemble', 'verify'),
        fc.boolean(),
        (stage, pilot) => {
          const id = pilot ? 'naip-pilot-20261127' : 'naip-20261201';
          const runs = aerialCommands(id, stage, pilot ? 'champlain' : null, true)
            .map((l) => l.command)
            .filter((c) => c.includes('run-aerial.sh'));
          for (const c of runs) {
            expect(c).toMatch(/--stage (tiles|assemble|verify)\b/);
          }
          expect(runs).toHaveLength(stage === null || stage === 'select' ? 0 : 1);
        },
      ),
    );
    // Not narrowed: carry on runs the whole build, as before.
    expect(aerialCommands('naip-20261201', 'select')[0]?.command).toBe(
      'caffeinate -i scripts/aerial/run-aerial.sh naip-20261201',
    );
  });

  it('names the console’s own Fly app, and leaves the Fly lines out when it can’t know it', () => {
    const dev = aerialCommands('naip-20261201', 'tiles', null, false, false, 'skating-imagery-dev');
    const fly = dev.filter((l) => l.command.startsWith('fly '));
    expect(fly.map((l) => l.command)).toEqual([
      'fly machine list --app skating-imagery-dev',
      `fly machine list --app skating-imagery-dev --json | jq -r '.[] | select((.name // "") | test("^aerial-(asm-)?20261201(-|$)")) | .id' | xargs -r -n1 fly machine stop --app skating-imagery-dev`,
    ]);
    expect(dev.some((l) => l.command.includes('--app skating-imagery '))).toBe(false);
    // Unknown, or not strictly an app's name: no Fly line at all; the run lines and the log stay.
    for (const app of [null, '', 'Skating', 'a b', "x'; rm -rf ~", '-x']) {
      const lines = aerialCommands('naip-20261201', 'tiles', null, false, false, app);
      expect(lines.map((l) => l.comment)).not.toContain('What’s up on Fly');
      expect(lines.some((l) => l.command.includes('fly '))).toBe(false);
      expect(lines).toHaveLength(3);
    }
    expect(isAerialFlyApp('skating-imagery')).toBe(true);
    expect(isAerialFlyApp(AERIAL_FLY_APP)).toBe(true);
  });

  it('builds its stop selector from the same pattern the tests read', () => {
    fc.assert(
      fc.property(fc.integer({ min: 20000101, max: 20991231 }), fc.boolean(), (d, pilot) => {
        const id = `naip-${pilot ? 'pilot-' : ''}${d}`;
        const stop = aerialCommands(id, null).at(-1)?.command ?? '';
        expect(stop).toContain(`test("${aerialMachinePattern(id).source}")`);
      }),
    );
  });
});

describe('the words here', () => {
  it('say nothing D3 bans', () => {
    const words = [
      ...AERIAL_BUILD_STAGES.map((s) => s.does),
      ...AERIAL_VERIFY_CHECKS.map((c) => c.label),
      AERIAL_REFUSED_NOTE,
      ...aerialCommands('naip-20261201', 'tiles').map((l) => l.comment),
      ...STAGES.flatMap((st) => aerialCommands('naip-20261201', st).map((l) => l.comment)),
    ];
    for (const w of words) for (const re of D3_BANNED) expect(w, w).not.toMatch(re);
  });
});
