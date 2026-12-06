import { ROLLOVER_REFUSALS } from '@skating/core';

import type {
  DormantPageRead,
  MeasuredWalk,
  PassRow,
  RolloverSeasonRow,
  RolloverSeasonsRead,
  StandingRunRow,
} from '../rolloversModel';
import type { StandingSeedRow } from './seasonModel';

/**
 * Story and test support: a season's detail and the presses as the reads answer them, on 14 Oct
 * 2026 (the board's day: 260 days to 1 Jul 2027), in New York's clock. Counts and lakes' names only:
 * never a person. Nothing here touches a deployment.
 */

const id = (s: string) => s as never;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** 14 Oct 2026, 15:30 UTC (11:30 in New York). */
export const NOW = Date.UTC(2026, 9, 14, 15, 30);
export const ZONE = 'America/New_York';

type Counts = Partial<StandingRunRow['counts']>;

const COUNTS_NONE: StandingRunRow['counts'] = {
  pages: null,
  scanned: null,
  active: null,
  dormant: null,
  carried: null,
  retained: null,
  failed: null,
  documentsRead: null,
  bytesRead: null,
};

export function walkOf(
  over: Partial<Omit<StandingRunRow, 'counts'>> & { counts?: Counts },
): StandingRunRow {
  const { counts, ...rest } = over;
  return {
    runId: id('k17walk0000000001'),
    applied: false,
    status: 'succeeded',
    startedAt: NOW - 10 * MIN,
    finishedAt: NOW - 10 * MIN + 161_000,
    progressAt: NOW - 10 * MIN + 161_000,
    markedFailed: false,
    stallWaitUntil: null,
    retainedBy: {},
    dormantPages: 0,
    error: null,
    ...rest,
    counts: { ...COUNTS_NONE, ...counts },
  };
}

/** Today's dry run into 2027–28: 56 going dormant of 1,412 active (the board's). */
export const DRY_RUN_56 = walkOf({
  runId: id('k17dryrun00000056'),
  counts: {
    pages: 8334,
    scanned: 24953,
    active: 1412,
    dormant: 56,
    carried: null,
    retained: 1356,
    failed: 0,
    documentsRead: 33_420,
    bytesRead: 204_500_000,
  },
  retainedBy: { activity: 27, curated: 122, favorited: 9, put_in: 1198 },
  dormantPages: 1,
});

/** The first year's dry run: 23,611 going dormant, in 47 pages. */
export const FIRST_YEAR = walkOf({
  runId: id('k17dryrunfirst0001'),
  startedAt: NOW - 2 * DAY,
  finishedAt: NOW - 2 * DAY + 163_000,
  progressAt: NOW - 2 * DAY + 163_000,
  counts: {
    pages: 8338,
    scanned: 25044,
    active: 25044,
    dormant: 23611,
    retained: 1433,
    failed: 0,
    documentsRead: 33_510,
    bytesRead: 204_500_000,
  },
  retainedBy: { activity: 41, curated: 140, favorited: 12, put_in: 1240 },
  dormantPages: 47,
});

/** A dry run swept past its keep: its pages are gone (`dormantPage` answers `null`). */
export const SWEPT = walkOf({
  runId: id('k17dryrunswept001'),
  startedAt: NOW - 40 * DAY,
  finishedAt: NOW - 40 * DAY + 160_000,
  progressAt: NOW - 40 * DAY + 160_000,
  counts: { ...DRY_RUN_56.counts },
  retainedBy: DRY_RUN_56.retainedBy,
  dormantPages: 1,
});

/** A dry run on its way: page 4,100, 12,400 bodies so far, beating a minute ago. */
export const DRY_RUNNING = walkOf({
  runId: id('k17dryrunlive0001'),
  status: 'running',
  startedAt: NOW - 80_000,
  finishedAt: null,
  progressAt: NOW - 60_000,
  counts: { pages: 4100, scanned: 12_400, active: 700, dormant: 27, retained: 673, failed: 0 },
  retainedBy: { activity: 14, curated: 61, favorited: 4, put_in: 594 },
  dormantPages: 1,
});

/** A dry run that failed partway (a failed dry run starts no week's wait). */
export const DRY_FAILED = walkOf({
  runId: id('k17dryrunfail0001'),
  status: 'failed',
  startedAt: NOW - 3 * HOUR,
  finishedAt: NOW - 3 * HOUR + 50_000,
  progressAt: NOW - 3 * HOUR + 50_000,
  counts: { pages: 2210, scanned: 6630, active: 380, dormant: 14, retained: 366, failed: 0 },
  retainedBy: { activity: 7, curated: 33, favorited: 2, put_in: 324 },
  dormantPages: 1,
  error: 'Uncaught Error: Too many reads in a single function execution',
});

/** Last July's pass into 2026–27, 3 Jul 2026: done, 71 made dormant (12 carried from a killed try). */
export const JULY_2026 = walkOf({
  runId: id('k17july2026000001'),
  applied: true,
  startedAt: Date.UTC(2026, 6, 3, 3, 5),
  finishedAt: Date.UTC(2026, 6, 3, 3, 8, 2),
  progressAt: Date.UTC(2026, 6, 3, 3, 8, 2),
  counts: {
    pages: 8301,
    scanned: 24890,
    active: 1484,
    dormant: 71,
    carried: 12,
    retained: 1413,
    failed: 0,
    documentsRead: 33_380,
    bytesRead: 203_900_000,
  },
  retainedBy: { activity: 30, curated: 120, favorited: 8, put_in: 1255 },
  dormantPages: 1,
});

/** A July pass that failed on 14 Jul 2026 after the day's check: it waits for next July. */
export const JULY_FAILED_LATE = walkOf({
  runId: id('k17julyfail000001'),
  applied: true,
  status: 'failed',
  startedAt: Date.UTC(2026, 6, 14, 3, 5),
  finishedAt: Date.UTC(2026, 6, 14, 3, 6, 40),
  progressAt: Date.UTC(2026, 6, 14, 3, 6, 40),
  counts: { pages: 4120, scanned: 12_360, active: 720, dormant: 33, retained: 687, failed: 0 },
  retainedBy: { activity: 15, curated: 58, favorited: 4, put_in: 610 },
  dormantPages: 1,
  error: 'Uncaught Error: Your request timed out',
});

export function passOf(over: Partial<PassRow>): PassRow {
  return {
    state: 'done',
    startedAt: Date.UTC(2026, 6, 1, 3, 0),
    computedAt: Date.UTC(2026, 6, 1, 3, 0, 6),
    openedAt: Date.UTC(2026, 6, 1, 3, 0, 7),
    doneAt: Date.UTC(2026, 8, 14, 18, 0),
    endedAt: null,
    endedOpen: null,
    total: 4,
    decided: 4,
    oneWinter: 2,
    skippedBodies: 0,
    run: {
      runId: id('k19passrun0000001'),
      startedAt: Date.UTC(2026, 6, 1, 3, 0),
      finishedAt: Date.UTC(2026, 6, 1, 3, 0, 6),
      outcome: 'ok',
      trigger: 'cron',
      chainOpen: 0,
      progressAt: Date.UTC(2026, 6, 1, 3, 0, 6),
      steps: 6,
    },
    ...over,
  };
}

export const PASS_DONE = passOf({});
export const PASS_OPEN = passOf({ state: 'open', doneAt: null, decided: 1 });
export const PASS_ENDED = passOf({
  state: 'ended',
  doneAt: null,
  endedAt: Date.UTC(2026, 6, 1, 3, 0),
  endedOpen: 3,
  decided: 1,
});
/** Computing, its run beating a minute ago. */
export const PASS_COMPUTING = passOf({
  state: 'computing',
  computedAt: null,
  openedAt: null,
  doneAt: null,
  startedAt: NOW - 10 * MIN,
  run: {
    runId: id('k19passrun0000002'),
    startedAt: NOW - 10 * MIN,
    finishedAt: NOW - 10 * MIN,
    outcome: 'ok',
    trigger: 'manual',
    chainOpen: 1,
    progressAt: NOW - MIN,
    steps: 3,
  },
});
/** Computing, its run silent for a day (stopped): *Resume the pass* is drawn. */
export const PASS_STOPPED = passOf({
  ...PASS_COMPUTING,
  skippedBodies: 1,
  run: { ...(PASS_COMPUTING.run as NonNullable<PassRow['run']>), progressAt: NOW - DAY, steps: 2 },
});

export function rowOf(season: number, over: Partial<RolloverSeasonRow> = {}): RolloverSeasonRow {
  return {
    season,
    standingWindowEndMs: Date.UTC(season, 6, 15),
    pass: null,
    standing: null,
    dryRun: null,
    ...over,
  };
}

/** What the last measured walk read: today's dry run. */
export const MEASURED: MeasuredWalk = {
  runId: DRY_RUN_56.runId,
  applied: false,
  season: 2027,
  startedAt: DRY_RUN_56.startedAt,
  finishedAt: DRY_RUN_56.finishedAt as number,
  pages: 8334,
  scanned: 24953,
  documentsRead: 33_420,
  bytesRead: 204_500_000,
};

/** Last July's pass as the measure (a dry run had none since). */
export const MEASURED_JULY: MeasuredWalk = {
  runId: JULY_2026.runId,
  applied: true,
  season: 2026,
  startedAt: JULY_2026.startedAt,
  finishedAt: JULY_2026.finishedAt as number,
  pages: 8301,
  scanned: 24890,
  documentsRead: 33_380,
  bytesRead: 203_900_000,
};

export const SEED: StandingSeedRow = {
  runId: id('k17seed2026091601'),
  label: 'standing-seed-20260916',
  campaignId: null,
  status: 'succeeded',
  startedAt: Date.UTC(2026, 8, 16, 21, 4),
  finishedAt: Date.UTC(2026, 8, 16, 21, 40),
  applied: true,
  counts: [
    { name: 'scanned', value: 24953 },
    { name: 'demoted', value: 23520 },
    { name: 'keptActive', value: 1433 },
  ],
};

export function seasonsOf(over: Partial<RolloverSeasonsRead> = {}): RolloverSeasonsRead {
  return {
    seasons: [
      rowOf(2027, { dryRun: DRY_RUN_56 }),
      rowOf(2026, { pass: PASS_DONE, standing: JULY_2026 }),
      rowOf(2025),
      rowOf(2024),
      rowOf(2023),
    ],
    seeds: [SEED],
    lastMeasured: MEASURED,
    lastDryRunPress: { at: DRY_RUN_56.startedAt, season: 2027, runId: DRY_RUN_56.runId },
    ...over,
  };
}

/** The board's read: a preview with today's dry run, last July done. */
export const SEASONS = seasonsOf();
/** Nothing measured and no dry run, nothing in the way of a press. */
export const SEASONS_FRESH = seasonsOf({
  seasons: [rowOf(2027), rowOf(2026, { pass: PASS_DONE }), rowOf(2025), rowOf(2024), rowOf(2023)],
  lastMeasured: null,
  lastDryRunPress: null,
});
/** Last July measured, the dry run long ago: the press is open, warned with July's numbers. */
export const SEASONS_JULY_MEASURED = seasonsOf({
  seasons: [
    rowOf(2027, { dryRun: SWEPT }),
    rowOf(2026, { pass: PASS_DONE, standing: JULY_2026 }),
    rowOf(2025),
    rowOf(2024),
    rowOf(2023),
  ],
  lastMeasured: MEASURED_JULY,
});
/** This season's pass stopped: *Resume the pass* is drawn. */
export const SEASONS_STOPPED = seasonsOf({
  seasons: [
    rowOf(2027, { dryRun: SWEPT }),
    rowOf(2026, { pass: PASS_STOPPED, standing: JULY_2026 }),
    rowOf(2025),
    rowOf(2024),
    rowOf(2023),
  ],
});

/** The four refusals the presses may meet, as the server words them (and the role's own). */
export const REFUSALS = {
  window: ROLLOVER_REFUSALS.dryRunInWindow,
  running: ROLLOVER_REFUSALS.dryRunRunning,
  july: ROLLOVER_REFUSALS.julyPassRunning,
  recent: ROLLOVER_REFUSALS.dryRunRecent,
  role: 'Requires admin role',
} as const;

// ── The going-dormant pages ─────────────────────────────────────────────────────────────────────

const PONDS = [
  'Pierce Pond',
  'Long Pond',
  'Mud Pond',
  'Spectacle Pond',
  'Round Pond',
  'Little Pond',
  'Horseshoe Pond',
  'Otter Pond',
  'Beaver Pond',
  'Duck Pond',
  'Upper Range Pond',
  'Bog Pond',
];
const STATES = ['ME', 'NH', 'VT', 'MA'];

/**
 * One stored page of a walk's list, largest first within itself: `size` entries (pages hold up to
 * 500 and fewer at each continuation), names and areas from the page's place.
 */
export function dormantPageOf(
  walk: StandingRunRow,
  page: number,
  size: number,
  pages = walk.dormantPages,
): NonNullable<DormantPageRead> {
  return {
    runId: walk.runId,
    season: 2027,
    applied: walk.applied,
    page,
    pages,
    entries: Array.from({ length: size }, (_, i) => {
      const k = page * 1000 + i;
      return {
        waterBodyId: id(`k1body${String(k).padStart(10, '0')}`),
        name: `${PONDS[k % PONDS.length]}${k >= PONDS.length ? ` ${Math.floor(k / PONDS.length) + 1}` : ''}`,
        states:
          k % 17 === 0 ? [] : k % 11 === 0 ? ['NH', 'VT'] : [STATES[k % STATES.length] as string],
        areaSqM: k % 13 === 5 ? null : Math.round(6_700_000 / (1 + i) / (1 + page * 0.1)),
        completeHave: k % 7 === 3 ? null : (k % 10) + 1,
        completeOf: k % 7 === 3 ? null : 10,
      };
    }),
  };
}

/** The 56-entry list's one page. */
export const PAGE_56 = dormantPageOf(DRY_RUN_56, 0, 56);
