import type { Id } from '@skating/convex/dataModel';
import {
  AERIAL_REFUSED_NOTE,
  type AerialBuildStage,
  aerialBuildState,
  aerialFlownNote,
  aerialKindOf,
  aerialOffSeasonNote,
  aerialPilotOfLabel,
  aerialRunLiveness,
  isAerialPilotCampaign,
} from '@skating/core';

import type {
  AerialBuildPageView,
  AerialBuildRowView,
  AerialBuildsView,
  AerialStageRunView,
} from '../machineryTypes';
import type { RunEventView } from '../runs/runViews';

/**
 * **Summer aerial builds for the stories and tests** — every state the page draws, built the way the
 * server builds them (`machineryAerial.build`: each stage row's view, then core's `aerialBuildState`
 * over them), so a fixture can't hold a state the server couldn't send. The clock is pinned, and so is
 * the zone: Tuesday 1 December 2026, the build started 13:02 in New York, the page read at 16:10.
 *
 * Counts that B05-3's record adds (`round`, `machinesUp`, `writeMBps`, the thumbnails, verify's counts
 * read) are in the *with the new record* fixtures; the *today* ones carry only what today's stages
 * write, so every headline's *not reported yet* has a story.
 */

export const ZONE = 'America/New_York';
const MIN = 60_000;
/** A New York wall-clock time on 1 Dec 2026 (EST, UTC−5). */
export const at = (h: number, m: number, s = 0) => Date.UTC(2026, 11, 1, h + 5, m, s);
/** The page's clock: 16:10. */
export const NOW = at(16, 10);
export const CAMPAIGN = 'naip-20261201';
export const PILOT_CAMPAIGN = 'naip-pilot-20261127';

let seq = 0;
const nextId = () => `k17aerial${String(++seq).padStart(4, '0')}` as Id<'importRuns'>;

const PERSON = {
  id: 'p1' as Id<'profiles'>,
  name: 'Teagan Atwater',
  avatarUrl: null,
};

type Counts = Record<string, number>;

/** One stage row's view, as `machineryAerial.stageRunOf` draws it, at `now`. */
export function stageRun(
  stage: AerialBuildStage,
  over: Partial<Omit<AerialStageRunView, 'counts'>> & { counts?: Counts; campaign?: string } = {},
  now = NOW,
): AerialStageRunView {
  const campaign = over.campaign ?? CAMPAIGN;
  const pilot = isAerialPilotCampaign(campaign) ? ' (pilot north)' : '';
  const label =
    stage === 'select'
      ? `select ${campaign}${pilot}`
      : stage === 'tiles'
        ? `tiles ${campaign}${pilot}`
        : `${stage} ${campaign}${pilot}`;
  const status = over.status ?? 'succeeded';
  const marked = over.marked ?? false;
  const startedAt = over.startedAt ?? at(13, 2);
  const progressAt = over.progressAt === undefined ? startedAt : over.progressAt;
  const stallWaitUntil = over.stallWaitUntil ?? null;
  const facts = {
    stage,
    status,
    startedAt,
    finishedAt:
      over.finishedAt === undefined
        ? status === 'running'
          ? null
          : startedAt + 7 * MIN
        : over.finishedAt,
    progressAt,
    marked,
    refused: over.refused ?? false,
    stallWaitUntil,
    counts: Object.entries(over.counts ?? {}).map(([name, value]) => ({ name, value })),
  };
  const open = status === 'running' && !marked;
  return {
    id: over.id ?? nextId(),
    label: over.label ?? label,
    dryRun: over.dryRun ?? false,
    error: over.error ?? null,
    notes: over.notes ?? [],
    failures: over.failures ?? { stored: 0, total: 0, keys: [] },
    scope:
      over.scope === undefined
        ? { pass: 'archive', states: ['ME', 'NH', 'NY', 'VT'], complete: !pilot }
        : over.scope,
    ...facts,
    liveness: aerialRunLiveness(facts, now),
    livenessInputs: open
      ? {
          self: {
            kind: aerialKindOf(stage),
            status: 'running',
            ...(progressAt === null ? {} : { progressAt }),
            ...(stallWaitUntil === null ? {} : { stallWaitUntil }),
          },
          passes: [],
        }
      : null,
  };
}

/** A build's view from its rows, as `machineryAerial.build` answers at `now`. */
export function buildView(
  runs: readonly AerialStageRunView[],
  now = NOW,
  over: Partial<AerialBuildPageView> = {},
): AerialBuildPageView {
  const state = aerialBuildState(runs, now);
  const newest = [...runs].sort((a, b) => b.startedAt - a.startedAt)[0];
  const campaignId = over.campaignId ?? newest?.label.split(' ')[1] ?? CAMPAIGN;
  return {
    campaignId,
    pilot: isAerialPilotCampaign(campaignId),
    pilotName: runs.map((r) => aerialPilotOfLabel(r.label)).find((p) => p !== null) ?? null,
    deployment: 'dev',
    isProd: false,
    // Dev's deployment today: its FLY_APP unset, so production's app until the handover.
    flyApp: 'skating-imagery',
    // And its R2_BUCKET unset, so production's bucket until the handover.
    imageryBucket: 'skating-imagery',
    scope: newest?.scope ?? null,
    stages: state.stages,
    phase: state.phase,
    phaseStage: state.stage,
    next: state.next,
    current: state.current?.stage ?? null,
    currentRunId: state.current?.id ?? null,
    shownRunId: state.shown?.id ?? null,
    liveness: state.liveness,
    marked: null,
    waiting: null,
    campaignToo: null,
    clockSkewMs: null,
    capped: false,
    ...over,
  };
}

// ── The stages, done ───────────────────────────────────────────────────────────────────────────

/** Select, closed at 13:09 with its manifest's counts and the off-season keys. */
export const selectDone = (over: Parameters<typeof stageRun>[1] = {}) =>
  stageRun('select', {
    startedAt: at(13, 2),
    finishedAt: at(13, 9),
    progressAt: at(13, 9),
    counts: {
      cells: 9168,
      frames: 11_402,
      workTiles: 1764,
      workTilesCut: 1764,
      offSeasonNoLeafOn: 6,
      offSeasonAllTurned: 80,
      thumbnailsScored: 9800,
      thumbnailsToScore: 9800,
    },
    notes: [
      'cells 9,168 · work tiles to cut 1,764',
      aerialOffSeasonNote('noLeafOn', [
        'me_4406915',
        'me_4406916',
        'me_4507001',
        'me_4507002',
        'me_4507008',
        'ny_4207421',
      ]),
      aerialOffSeasonNote(
        'allTurned',
        Array.from({ length: 80 }, (_, i) => `vt_44072${String(i).padStart(2, '0')}`),
      ),
    ],
    ...over,
  });

/** Tiles, closed at 18:11 after one round. */
export const tilesDone = (over: Parameters<typeof stageRun>[1] = {}) =>
  stageRun('tiles', {
    startedAt: at(13, 9),
    finishedAt: at(18, 11),
    progressAt: at(18, 11),
    counts: { workTiles: 1764, landed: 1764, outstanding: 0, rounds: 1 },
    notes: ['1,764 work tiles landed'],
    ...over,
  });

/** Assemble, closed with the record's facts and the archive's key. */
export const assembleDone = (over: Parameters<typeof stageRun>[1] = {}) =>
  stageRun('assemble', {
    startedAt: at(18, 14),
    finishedAt: at(19, 45),
    progressAt: at(19, 45),
    counts: {
      workTilesRead: 1764,
      workTiles: 1764,
      archiveBytes: 262_000_000_000,
      bytesWritten: 262_000_000_000,
      tilesAddressed: 8_712_450,
      cellsDated: 9168,
      flights: 412,
      peakRssMb: 2_310,
    },
    notes: [
      'archive dev/naip/naip-summer-20261201.pmtiles',
      'index dev/naip/naip-summer-20261201.dates.json',
    ],
    ...over,
  });

/** Verify, closed: every check passed, the flown note and the report. */
export const verifyDone = (over: Parameters<typeof stageRun>[1] = {}) =>
  stageRun('verify', {
    startedAt: at(19, 47),
    finishedAt: at(20, 21),
    progressAt: at(20, 21),
    counts: {
      archiveProblems: 0,
      countsProblems: 0,
      copiesProblems: 0,
      spotreadsProblems: 0,
      datesProblems: 0,
      countsWorkTilesRead: 1764,
      countsWorkTiles: 1764,
    },
    notes: [
      aerialFlownNote('2018-06-02', '2025-08-14'),
      'report scripts/aerial/.scratch/naip-20261201/report/index.html',
    ],
    ...over,
  });

// ── Every state ────────────────────────────────────────────────────────────────────────────────

/** Select running, ten minutes in, with the new record's thumbnails count. */
export function selectRunning(now = at(13, 8)) {
  return buildView(
    [
      stageRun(
        'select',
        {
          status: 'running',
          startedAt: at(13, 2),
          progressAt: now - 40_000,
          counts: { thumbnailsScored: 4200, thumbnailsToScore: 9800 },
        },
        now,
      ),
    ],
    now,
  );
}

/** Select running as today's stage writes it: no beat, no count before its close. */
export function selectRunningToday(now = at(13, 8)) {
  return buildView(
    [stageRun('select', { status: 'running', startedAt: at(13, 2), progressAt: at(13, 2) }, now)],
    now,
  );
}

/** Tiles running, round 1, 1,204 of 1,764 landed, 23 Machines up at 16:06. */
export function tilesRunning(now = NOW, progressAt = at(16, 6), over: Counts = {}) {
  const tiles = stageRun(
    'tiles',
    {
      status: 'running',
      startedAt: at(13, 9),
      progressAt,
      counts: {
        workTiles: 1764,
        landed: 1204,
        outstanding: 560,
        round: 1,
        machinesUp: 23,
        // Fly's listing answered with the beat (the row's heartbeat and the count's time agree).
        machinesUpAt: progressAt,
        ...over,
      },
    },
    now,
  );
  return { view: buildView([selectDone({}), tiles], now), tiles };
}

/** Round 2: the tail of retries, six Machines up. */
export const tilesRound2 = (now = NOW) =>
  tilesRunning(now, now - 3 * MIN, {
    landed: 1740,
    outstanding: 24,
    round: 2,
    machinesUp: 6,
    machinesUpAt: now - 3 * MIN,
  });

/**
 * Tiles running, the heartbeat fresh but Fly's listing failing since 15:20: the laptop's last count
 * is older than two beats, and the page says when it was taken, not the heartbeat's time.
 */
export const tilesStaleCount = (now = NOW) =>
  tilesRunning(now, at(16, 6), { machinesUp: 23, machinesUpAt: at(15, 20) });

/** Tiles running as today's stage writes it: landed and outstanding, no round, no Machines count. */
export function tilesRunningToday(now = NOW) {
  const tiles = stageRun(
    'tiles',
    {
      status: 'running',
      startedAt: at(13, 9),
      progressAt: at(16, 6),
      counts: { workTiles: 1764, landed: 1204, outstanding: 560 },
    },
    now,
  );
  return buildView([selectDone(), tiles], now);
}

/** Tiles late: 34 minutes quiet (late past 20). */
export const tilesLate = (now = NOW) => tilesRunning(now, now - 34 * MIN).view;

/** Tiles stalled: the laptop slept at 16:10; read at 18:15, 2 h 5 min quiet. */
export const STALLED_NOW = at(18, 15);
export const tilesStalled = (now = STALLED_NOW) => tilesRunning(now, at(16, 10)).view;

/** Tiles stalled, held by *Wait 30 minutes* until 18:42. */
export function tilesWaiting(now = STALLED_NOW) {
  const until = at(18, 42);
  const tiles = stageRun(
    'tiles',
    {
      status: 'running',
      startedAt: at(13, 9),
      progressAt: at(16, 10),
      stallWaitUntil: until,
      counts: {
        workTiles: 1764,
        landed: 1204,
        outstanding: 560,
        round: 1,
        machinesUp: 23,
        machinesUpAt: at(16, 10),
      },
    },
    now,
  );
  return buildView([selectDone(), tiles], now, {
    waiting: { by: PERSON, at: now - 3 * MIN, until },
  });
}

/** Assemble open, before the Machine's first beat. */
export function assembleStarting(now = at(18, 16)) {
  const asm = stageRun(
    'assemble',
    { status: 'running', startedAt: at(18, 14), progressAt: at(18, 14) },
    now,
  );
  return buildView([selectDone(), tilesDone(), asm], now);
}

/** Assemble writing, with a rate: 112 of 262 GB at zoom 17, 46 MB/s. */
export function assembleWriting(now = at(19, 2)) {
  const asm = stageRun(
    'assemble',
    {
      status: 'running',
      startedAt: at(18, 14),
      progressAt: now - 2 * MIN,
      counts: {
        workTilesRead: 1764,
        workTiles: 1764,
        archiveBytes: 262_000_000_000,
        bytesWritten: 112_000_000_000,
        zoomWriting: 17,
        writeMBps: 46,
      },
    },
    now,
  );
  return buildView([selectDone(), tilesDone(), asm], now);
}

/** Assemble writing as today's stage writes it: bytes and zoom, no rate. */
export function assembleWritingToday(now = at(19, 2)) {
  const asm = stageRun(
    'assemble',
    {
      status: 'running',
      startedAt: at(18, 14),
      progressAt: now - 2 * MIN,
      counts: { archiveBytes: 262_000_000_000, bytesWritten: 112_000_000_000, zoomWriting: 17 },
    },
    now,
  );
  return buildView([selectDone(), tilesDone(), asm], now);
}

/** Assemble late: the laptop asleep, its relay quiet 25 minutes. */
export function assembleLate(now = at(19, 30)) {
  const asm = stageRun(
    'assemble',
    {
      status: 'running',
      startedAt: at(18, 14),
      progressAt: at(19, 5),
      counts: { archiveBytes: 262_000_000_000, bytesWritten: 120_000_000_000, zoomWriting: 17 },
    },
    now,
  );
  return buildView([selectDone(), tilesDone(), asm], now);
}

/** Verify running: three checks passed, the counts check 1,150 of 1,764 in. */
export function verifyRunning(now = at(20, 5)) {
  const verify = stageRun(
    'verify',
    {
      status: 'running',
      startedAt: at(19, 47),
      progressAt: now - MIN,
      counts: {
        archiveProblems: 0,
        countsProblems: 0,
        copiesProblems: 0,
        countsWorkTilesRead: 1150,
        countsWorkTiles: 1764,
      },
    },
    now,
  );
  return buildView([selectDone(), tilesDone(), assembleDone(), verify], now);
}

type LoaderFinish = NonNullable<AerialBuildPageView['marked']>['loaderFinish'];

const MARK = (at_: number, loaderFinish: LoaderFinish) => ({
  by: PERSON,
  at: at_,
  reason: 'Laptop slept; the run’s terminal is gone.',
  loaderFinish,
});

/** Tiles marked failed by hand at 18:20 (the laptop asleep), its own close not come. */
export function tilesMarked(now = at(18, 25)) {
  const tiles = stageRun(
    'tiles',
    {
      status: 'running',
      marked: true,
      startedAt: at(13, 9),
      progressAt: at(16, 10),
      counts: { workTiles: 1764, landed: 1204, outstanding: 560, round: 1, machinesUp: 23 },
    },
    now,
  );
  return buildView([selectDone(), tiles], now, { marked: MARK(at(18, 20), null) });
}

/** The same mark, and the laptop's own close beside it once it woke. */
export function tilesMarkedThenClosed(now = at(19, 5)) {
  const tiles = stageRun(
    'tiles',
    {
      status: 'running',
      marked: true,
      startedAt: at(13, 9),
      progressAt: at(18, 58),
      counts: { workTiles: 1764, landed: 1764, outstanding: 0, round: 1, machinesUp: 0 },
    },
    now,
  );
  return buildView([selectDone(), tiles], now, {
    marked: MARK(at(18, 20), { status: 'succeeded', at: at(18, 58) }),
  });
}

const FAILED_KEYS = ['11/602/745', '11/603/745', '11/598/741', '11/611/737', '11/602/750'];

/** Tiles failed after three rounds, on its second run: 12 work tiles never landed. */
export function tilesFailed(now = at(18, 40)) {
  const first = stageRun('tiles', {
    status: 'failed',
    startedAt: at(9, 10),
    finishedAt: at(9, 40),
    progressAt: at(9, 40),
    error: 'Machines couldn’t start: Fly’s API refused the batch',
    counts: { workTiles: 1764, landed: 200, outstanding: 1564, rounds: 1 },
  });
  const tiles = stageRun('tiles', {
    status: 'failed',
    startedAt: at(13, 9),
    finishedAt: at(18, 11),
    progressAt: at(18, 11),
    error: '12 work tiles never landed after 3 rounds',
    counts: { workTiles: 1764, landed: 1752, outstanding: 12, rounds: 3 },
    failures: { stored: 12, total: 12, keys: FAILED_KEYS },
  });
  return buildView(
    [stageRun('select', { startedAt: at(9, 2), finishedAt: at(9, 9) }), selectDone(), first, tiles],
    now,
  );
}

/** Assemble refused: the Machine's assembler writes a record version the laptop can't read. */
export function assembleRefused(now = at(21, 20)) {
  const asm = stageRun('assemble', {
    status: 'failed',
    refused: true,
    startedAt: at(21, 14),
    finishedAt: at(21, 16),
    progressAt: at(21, 16),
    error:
      'this image’s assembler writes assembly record version 3, but the laptop that started it reads version 2: rebuild the image from the checkout you run the stage from, then assemble again; nothing was read or written',
    notes: [AERIAL_REFUSED_NOTE],
  });
  return buildView([selectDone(), tilesDone(), asm], now);
}

/** Verify's checks failed: tile counts and flight dates found problems. */
export function checksFailed(now = at(20, 30)) {
  const verify = verifyDone({
    status: 'failed',
    error: 'counts: 3 work tiles’ tiles missing from the archive; dates: 2 cells undated',
    counts: {
      archiveProblems: 0,
      countsProblems: 3,
      copiesProblems: 0,
      spotreadsProblems: 0,
      datesProblems: 2,
      countsWorkTilesRead: 1764,
      countsWorkTiles: 1764,
    },
    notes: ['report scripts/aerial/.scratch/naip-20261201/report/index.html'],
  });
  return buildView([selectDone(), tilesDone(), assembleDone(), verify], now);
}

/** Between stages: tiles finished at 18:02, read at 18:49, assemble not started. */
export const BETWEEN_NOW = at(18, 49);
export function between(now = BETWEEN_NOW) {
  return buildView(
    [selectDone(), tilesDone({ finishedAt: at(18, 2), progressAt: at(18, 2) })],
    now,
  );
}

/** Built and checked. */
export const BUILT_NOW = at(21, 43);
export function built(now = BUILT_NOW) {
  return buildView([selectDone(), tilesDone(), assembleDone(), verifyDone()], now);
}

// ── Last night: an attempt left open (D370) ──────────────────────────────────────────────────

/** The night of 30 November 2026, as the rows were written (UTC). */
const night = (h: number, m: number, s: number, ms = 0) => Date.UTC(2026, 10, 30, h, m, s, ms);
export const LAST_NIGHT = 'naip-20261130';
/** The page's clock for last night's build: 09:00 in New York, after verify closed (08:06). */
export const LAST_NIGHT_NOW = night(14, 0, 0);
/** The select a Ctrl-C stopped a second in: its row never closed. */
export const KILLED_SELECT_AT = night(5, 41, 41);

/**
 * **Last night's five rows, exactly**: the first launch stopped with Ctrl-C a second into select (its
 * row left open, last heard at its start), the re-run's select 05:41:56.8–05:41:59.9, tiles
 * 05:42:11.5–11:09:43.9, assemble 11:10:16.7–12:47:05.6, verify 12:47:08.0–13:06:12.4 — the numbers
 * the verified archive reported. `killedHeardAt` moves the killed row's last word: after the re-run
 * started, it is two processes at once ({@link twoAtOnce}).
 */
function lastNightRows(killedHeardAt: number, now: number): AerialStageRunView[] {
  const span = (from: number, to: number) => ({ startedAt: from, finishedAt: to, progressAt: to });
  const campaign = LAST_NIGHT;
  return [
    stageRun(
      'select',
      { campaign, status: 'running', startedAt: KILLED_SELECT_AT, progressAt: killedHeardAt },
      now,
    ),
    selectDone({
      campaign,
      ...span(night(5, 41, 56, 800), night(5, 41, 59, 900)),
      counts: {
        cells: 9168,
        workTiles: 1764,
        workTilesCut: 1764,
        offSeasonNoLeafOn: 6,
        offSeasonAllTurned: 37,
        thumbnailsScored: 9168,
        thumbnailsToScore: 9168,
      },
      notes: [
        'cells 9,168 · work tiles to cut 1,764',
        aerialOffSeasonNote('noLeafOn', [
          'me_4406915',
          'me_4406916',
          'me_4507001',
          'me_4507002',
          'me_4507008',
          'ny_4207421',
        ]),
        aerialOffSeasonNote(
          'allTurned',
          Array.from({ length: 37 }, (_, i) => `vt_44072${String(i).padStart(2, '0')}`),
        ),
      ],
    }),
    tilesDone({ campaign, ...span(night(5, 42, 11, 500), night(11, 9, 43, 900)) }),
    assembleDone({
      campaign,
      ...span(night(11, 10, 16, 700), night(12, 47, 5, 600)),
      counts: {
        workTilesRead: 1764,
        workTiles: 1764,
        archiveBytes: 223_800_000_000,
        bytesWritten: 223_800_000_000,
        tilesAddressed: 8_780_822,
        cellsDated: 9168,
        flights: 140,
        peakRssMb: 2_310,
      },
      notes: [
        `archive dev/naip/naip-summer-${LAST_NIGHT.slice('naip-'.length)}.pmtiles`,
        `index dev/naip/naip-summer-${LAST_NIGHT.slice('naip-'.length)}.dates.json`,
      ],
    }),
    verifyDone({
      campaign,
      ...span(night(12, 47, 8), night(13, 6, 12, 400)),
      notes: [
        aerialFlownNote('2015-08-17', '2025-09-20'),
        `report scripts/aerial/.scratch/${LAST_NIGHT}/report/index.html`,
      ],
    }),
  ];
}

/** Last night's build at `now`: built and checked, the killed select listed as abandoned. */
export function lastNight(now = LAST_NIGHT_NOW) {
  return buildView(lastNightRows(KILLED_SELECT_AT, now), now);
}

/**
 * The guard's case: the killed select wasn't dead — it beat at 05:42:30, after the re-run started
 * (two processes at once, which the campaign lock is meant to prevent). It holds the build, stalled
 * by select's own gap, though everything after it succeeded.
 */
export function twoAtOnce(now = LAST_NIGHT_NOW) {
  return buildView(lastNightRows(night(5, 42, 30), now), now);
}

/** Select re-run after tiles: tiles reads *Ran before the last select*, between stages. */
export function earlierTiles(now = at(17, 30)) {
  return buildView(
    [
      stageRun('select', { startedAt: at(9, 2), finishedAt: at(9, 9) }),
      tilesDone({ startedAt: at(9, 10), finishedAt: at(14, 0), progressAt: at(14, 0) }),
      selectDone({ startedAt: at(17, 2), finishedAt: at(17, 9), progressAt: at(17, 9) }),
    ],
    now,
  );
}

/** A partial build (`--states VT,NH`), tiles running. */
export function partial(now = NOW) {
  const scope = { pass: 'archive', states: ['NH', 'VT'], complete: false };
  const tiles = stageRun(
    'tiles',
    {
      status: 'running',
      startedAt: at(13, 9),
      progressAt: at(16, 6),
      scope,
      counts: {
        workTiles: 412,
        landed: 120,
        outstanding: 292,
        round: 1,
        machinesUp: 25,
        machinesUpAt: at(16, 6),
      },
    },
    now,
  );
  return buildView([selectDone({ scope }), tiles], now);
}

/** A pilot (`naip-pilot-20261127`, *north*), tiles running. */
export function pilot(now = NOW) {
  const tiles = stageRun(
    'tiles',
    {
      campaign: PILOT_CAMPAIGN,
      status: 'running',
      startedAt: at(13, 9),
      progressAt: at(16, 6),
      counts: {
        workTiles: 28,
        landed: 20,
        outstanding: 8,
        round: 1,
        machinesUp: 8,
        machinesUpAt: at(16, 6),
      },
    },
    now,
  );
  return buildView([selectDone({ campaign: PILOT_CAMPAIGN }), tiles], now);
}

/**
 * The build once a wait landed on `runId` until `until` — as the server's read answers after
 * `waitOnRun`: the row holds its stall, and the page's wait note names who and when. A story's fake
 * server applies it, so *Wait*'s receipt sits beside the page it changed.
 */
export function withWait(
  view: AerialBuildPageView,
  runId: string,
  until: number,
  now: number,
): AerialBuildPageView {
  const runs = view.stages
    .flatMap((s) => (s.run === null ? [] : [s.run, ...s.attempts]))
    .map((r) => {
      if (r.id !== runId) return r;
      const held = { ...r, stallWaitUntil: until };
      return {
        ...held,
        liveness: aerialRunLiveness(held, now),
        livenessInputs:
          r.livenessInputs === null
            ? null
            : { ...r.livenessInputs, self: { ...r.livenessInputs.self, stallWaitUntil: until } },
      };
    });
  // The state is recomputed from the rows; everything else the read says is the build's own, kept.
  const state = buildView(runs, now);
  return {
    ...view,
    stages: state.stages,
    phase: state.phase,
    phaseStage: state.phaseStage,
    next: state.next,
    current: state.current,
    currentRunId: state.currentRunId,
    shownRunId: state.shownRunId,
    liveness: state.liveness,
    waiting: { by: PERSON, at: now, until },
  };
}

// ── The tail ───────────────────────────────────────────────────────────────────────────────────

/** A number as a beat's label writes it (`1,204`); a flush writes counts raw (`landed=1204`). */
const n = (v: number) => v.toLocaleString('en-US');

/**
 * **A stage row's own log**, as the run logger writes it (`scripts/run-log`'s `runLogger.ts`, driven
 * by the stage's code in `scripts/aerial`): its `start` line (the label, the scope, the deployment),
 * the stage's flushes and beats up to its last heartbeat, and its close. The stages never send
 * `stage` lines; a flush carries the counts that changed, raw; only select and tiles beat (verify and
 * assemble flush alone); a tiles failure is a `fail` line before the close. So each stage's story
 * shows a log that belongs to that stage — never another stage's.
 */
export function stageEvents(run: AerialStageRunView): RunEventView[] {
  const lines: RunEventView[] = [];
  const t0 = run.startedAt;
  const t1 = run.finishedAt ?? run.progressAt ?? run.startedAt;
  // `k` of `of` steps along the row's span, so every line sits inside it.
  const when = (k: number, of: number) => Math.round(t0 + ((t1 - t0) * k) / of);
  const push = (kind: string, text: string, loggedAt: number) =>
    lines.push({ seq: lines.length + 1, kind, text, loggedAt, dropped: null });
  const count = (name: string) => run.counts.find((c) => c.name === name)?.value ?? null;
  const flush = (pairs: Record<string, number>, at: number) =>
    push(
      'flush',
      Object.entries(pairs)
        .map(([k, v]) => `${k}=${v}`)
        .join(', '),
      at,
    );
  const scope =
    run.scope === null
      ? ''
      : ` · ${run.scope.pass}, ${run.scope.states?.length === 1 ? run.scope.states[0] : `${run.scope.states?.length ?? 7} states`}${run.scope.complete ? '' : ', partial'}`;
  const label =
    run.stage === 'select'
      ? `Summer aerial: the frame rule over the NAIP catalog${run.label.includes('(pilot') ? ' (pilot north)' : ''}`
      : run.label;
  push('start', `Run started · ${label}${scope} · dev:quick-fox-123`, t0);

  switch (run.stage) {
    case 'select': {
      push('beat', 'Walking the catalog · NY page 31', when(1, 8));
      flush({ itemsNY: 4120, itemsVT: 1210, itemsNH: 1388, itemsME: 3904 }, when(2, 8));
      push('beat', 'Applying the frame rule to 10,622 frames', when(2, 8));
      flush(
        { items: 10_622, droppedCoarse: 812, droppedExcluded: 14, droppedOutsideState: 31 },
        when(3, 8),
      );
      const scored = count('thumbnailsScored');
      const toScore = count('thumbnailsToScore');
      if (scored !== null && toScore !== null) {
        flush({ thumbnailsToScore: toScore, thumbnailsScored: scored }, when(5, 8));
        push('beat', `Scoring thumbnails · ${n(scored)} of ${n(toScore)}`, when(5, 8));
      }
      if (run.status !== 'running') {
        flush(
          {
            cells: count('cells') ?? 9168,
            frames: count('frames') ?? 11_402,
            workTiles: count('workTiles') ?? 1764,
            workTilesCut: count('workTilesCut') ?? 1764,
            offSeasonNoLeafOn: count('offSeasonNoLeafOn') ?? 6,
            offSeasonAllTurned: count('offSeasonAllTurned') ?? 80,
          },
          when(7, 8),
        );
        push('beat', 'Writing the manifest and the cloud contact sheet', when(7, 8));
      }
      break;
    }
    case 'tiles': {
      const total = count('workTiles') ?? 1764;
      const landed = count('landed') ?? 0;
      const up = count('machinesUp');
      flush({ workTiles: total, round: 0, landed: 0, outstanding: total }, when(1, 10));
      // Round 1's beats, every ten minutes or so, up to what the row has landed.
      const steps = [0.25, 0.5, 0.75, 1].map((f) => Math.round(landed * f));
      steps.forEach((l, i) => {
        const at = when(2 + i * 2, 10);
        const m = i === steps.length - 1 && up !== null ? up : 25;
        flush({ landed: l, outstanding: total - l, machinesUp: m }, at);
        push('beat', `Round 1 · ${n(l)} of ${n(total)} landed · ${m} Machines up`, at);
      });
      const failed = run.failures.total;
      if (failed > 0) {
        push(
          'fail',
          `${failed} new failures · e.g. ${run.failures.keys[0] ?? '11/602/745'} · no done record with the manifest’s input hash`,
          t1,
        );
      }
      if (run.status !== 'running') flush({ rounds: count('rounds') ?? 1 }, t1);
      break;
    }
    case 'assemble': {
      const total = count('workTiles') ?? 1764;
      const written = count('bytesWritten');
      if (written !== null || run.status === 'running') {
        flush({ workTilesRead: total, workTiles: total }, when(1, 8));
        flush({ overviewTiles: 21_840 }, when(2, 8));
        flush({ tilesAddressed: 8_712_450, archiveBytes: 262_000_000_000 }, when(3, 8));
      }
      if (written !== null) {
        flush({ zoomWriting: 15, bytesWritten: Math.round(written * 0.3) }, when(4, 8));
        flush({ zoomWriting: 16, bytesWritten: Math.round(written * 0.6) }, when(5, 8));
        const rate = count('writeMBps');
        flush(
          {
            zoomWriting: count('zoomWriting') ?? 17,
            bytesWritten: written,
            ...(rate !== null && { writeMBps: rate }),
          },
          when(6, 8),
        );
      }
      break;
    }
    case 'verify': {
      const problems = (check: string) => count(`${check}Problems`);
      const archive = problems('archive');
      if (archive !== null) flush({ archiveProblems: archive, bytes: 262_000_000_000 }, when(1, 8));
      const of = count('countsWorkTiles') ?? 1764;
      const read = count('countsWorkTilesRead');
      if (read !== null) {
        flush({ countsWorkTiles: of, countsWorkTilesRead: Math.min(25, read) }, when(2, 8));
        flush({ countsWorkTilesRead: read }, when(3, 8));
      }
      const counts = problems('counts');
      if (counts !== null) {
        flush(
          // The stage also flushes `expected`; left out here, as the page's word scan reads the log.
          { countsProblems: counts, addressed: 8_712_450, missing: counts },
          when(4, 8),
        );
      }
      const copies = problems('copies');
      if (copies !== null) flush({ copiesProblems: copies, copiedWorkTilesRead: 0 }, when(5, 8));
      const spot = problems('spotreads');
      if (spot !== null) flush({ spotreadsProblems: spot, compared: 300 }, when(6, 8));
      const dates = problems('dates');
      if (dates !== null) {
        flush({ datesProblems: dates, cells: 9168, flights: 412, undatedTiles: dates }, when(7, 8));
      }
      break;
    }
  }

  if (run.status === 'succeeded') push('close', 'Succeeded', t1);
  if (run.status === 'failed' && !run.marked) {
    push('close', `Failed: ${run.error ?? 'no reason given'}`, t1);
  }
  return lines;
}

// ── The builds list ────────────────────────────────────────────────────────────────────────────

/** A build's row in the list, from its view (as `machineryAerial.builds` draws it). */
export function buildRow(view: AerialBuildPageView): AerialBuildRowView {
  const runs = view.stages.flatMap((s) => (s.run === null ? [] : [s.run, ...s.attempts]));
  const beats = runs.flatMap((r) => (r.progressAt === null ? [] : [r.progressAt]));
  const current = runs.find((r) => r.id === view.currentRunId) ?? null;
  const reached = [...view.stages].reverse().find((e) => e.run !== null && !e.earlier);
  return {
    campaignId: view.campaignId,
    pilot: view.pilot,
    pilotName: view.pilotName,
    scope: view.scope,
    deployment: view.deployment,
    isProd: view.isProd,
    phase: view.phase,
    phaseStage: view.phaseStage,
    next: view.next,
    stageReached: reached?.stage ?? null,
    startedAt: Math.min(...runs.map((r) => r.startedAt)),
    lastHeartbeatAt: beats.length === 0 ? null : Math.max(...beats),
    liveness: view.liveness,
    current:
      current === null
        ? null
        : { id: current.id, stage: current.stage, livenessInputs: current.livenessInputs },
    runs: runs.length,
    capped: view.capped,
  };
}

/** No build has ever reported. */
export const NO_BUILDS: AerialBuildsView = { builds: [], more: false };

/** One build, tiles running. */
export const ONE_RUNNING = (): AerialBuildsView => ({
  builds: [buildRow(tilesRunning().view)],
  more: false,
});

/** Several: tiles running, a pilot, last June's build, one that failed. */
export const SEVERAL = (): AerialBuildsView => {
  const june = buildView(
    [selectDone(), tilesDone(), assembleDone(), verifyDone()].map((r) => ({
      ...r,
      startedAt: r.startedAt - 183 * 86_400_000,
      finishedAt: r.finishedAt === null ? null : r.finishedAt - 183 * 86_400_000,
      progressAt: r.progressAt === null ? null : r.progressAt - 183 * 86_400_000,
    })),
    NOW,
    { campaignId: 'naip-20260601' },
  );
  return {
    builds: [
      buildRow(tilesRunning().view),
      buildRow({ ...pilot(), campaignId: PILOT_CAMPAIGN }),
      buildRow(june),
    ],
    more: false,
  };
};

/** Ten listed, and more past them. */
export const CAPPED_LIST = (): AerialBuildsView => {
  const base = buildRow(built());
  return {
    builds: Array.from({ length: 10 }, (_, i) => ({
      ...base,
      campaignId: `naip-2026${String(12 - Math.floor(i / 3)).padStart(2, '0')}${String(28 - i).padStart(2, '0')}`,
      startedAt: base.startedAt - i * 7 * 86_400_000,
      lastHeartbeatAt: (base.lastHeartbeatAt ?? base.startedAt) - i * 7 * 86_400_000,
    })),
    more: true,
  };
};
