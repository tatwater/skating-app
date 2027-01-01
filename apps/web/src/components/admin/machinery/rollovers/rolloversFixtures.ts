import {
  ROLLOVER_DAILY_TIMES,
  ROLLOVER_JOBS,
  ROLLOVER_RECURRENCE_JOB,
  ROLLOVER_STANDING_JOB,
  type RolloverJob,
  seasonStartMs,
  standingWindow,
} from '@skating/core';

import { NOW, ZONE } from '../crons/cronFixtures';
import { healthCron, settled, summaryOf } from '../health/healthFixtures';
import type { HealthCronView, HealthSummaryView } from '../machineryTypes';
import type {
  MeasuredWalk,
  PassRow,
  RolloverSeasonRow,
  RolloverSeasonsRead,
  StandingRunRow,
} from './rolloversModel';

/**
 * **Machinery › Rollovers' fixtures** (B01-8h-2): `seasons` answers and the two crons' Health rows for
 * every moment of a yearly job's life — the off-season with nothing run yet this year (the next window
 * stated), a dry run finished, the July pass running, finished, failed inside the window (the next
 * check starts it again) and failed after it (it waits for next July), a killed walk restarted, the
 * recurrence pass stopped, and a past season not run. Counts and kinds only: never a person, and the
 * numbers are the record's proof's (8,334 pages for 25,000 bodies; 23,611 going dormant).
 *
 * The boards' "now" is the cron pieces' (Wed 14 Oct 2026, 14:12:30 in New York — 18:12:30 UTC):
 * 260 UTC days to 1 Jul 2027. July's moments are July 2027 UTC.
 */

export { NOW, ZONE };

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** A UTC instant. */
export const utc = (y: number, m: number, d: number, h = 0, min = 0) =>
  Date.UTC(y, m - 1, d, h, min);

/** The seasons `seasons({ season: 2026 })` covers (2027 down to 2023), and July 2027's (2028–2024). */
export const OCT_SEASON = 2026;
export const JULY_SEASON = 2027;

/** 3 Jul 2027, 14:00 UTC: day 3 of both windows. */
export const JULY_3 = utc(2027, 7, 3, 14);
/** 5 Jul 2027, 10:00 UTC: day 5, both windows open. */
export const JULY_5 = utc(2027, 7, 5, 10);
/** 4 Jul 2027, 12:00 UTC. */
export const JULY_4 = utc(2027, 7, 4, 12);
/** 20 Jul 2027, 16:00 UTC: both windows shut. */
export const JULY_20 = utc(2027, 7, 20, 16);
/** 1 Jul 2027, 01:30 UTC: inside both windows, before the first check. */
export const JULY_1_EARLY = utc(2027, 7, 1, 1, 30);

let ids = 0;
/** A Convex-shaped id (30–34 lower-case letters and digits). */
const idOf = (tag: string) => `${tag}${String(++ids).padStart(4, '0')}`.padEnd(32, 'x');

type Counts = StandingRunRow['counts'];
const NO_COUNTS: Counts = {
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

/** A standing walk (the July pass when `applied`, else a dry run), as `seasons` returns it. */
export function walkRow(
  over: Partial<Omit<StandingRunRow, 'counts'>> & { counts?: Partial<Counts> } = {},
): StandingRunRow {
  const { counts, ...rest } = over;
  return {
    runId: idOf('walk') as never,
    applied: false,
    status: 'succeeded',
    startedAt: NOW - HOUR,
    finishedAt: NOW,
    progressAt: NOW,
    markedFailed: false,
    stallWaitUntil: null,
    counts: { ...NO_COUNTS, ...counts },
    retainedBy: {},
    dormantPages: 0,
    error: null,
    ...rest,
  };
}

/** A whole corpus walked: the proof's numbers. */
const WHOLE: Partial<Counts> = {
  pages: 8_334,
  scanned: 25_000,
  active: 1_412,
  dormant: 56,
  carried: 0,
  retained: 1_356,
  failed: 0,
  documentsRead: 51_041,
  bytesRead: 204_500_000,
};

/** A Pre-Season Pass row. */
export function passRow(over: Partial<PassRow> = {}): PassRow {
  return {
    state: 'done',
    startedAt: NOW - DAY,
    computedAt: NOW - DAY + 6_200,
    openedAt: NOW - DAY + 7_000,
    doneAt: NOW - DAY + 8_000,
    endedAt: null,
    endedOpen: null,
    total: 0,
    decided: 0,
    oneWinter: 3,
    skippedBodies: 0,
    run: null,
    ...over,
  };
}

/** A pass's run, chained, last stepped `quietMs` before `at`. */
export function passRun(
  at: number,
  quietMs: number,
  over: Partial<NonNullable<PassRow['run']>> = {},
) {
  return {
    runId: idOf('pass') as never,
    startedAt: at - quietMs - 10 * MIN,
    finishedAt: at - quietMs - 10 * MIN,
    outcome: 'ok' as const,
    trigger: 'cron' as const,
    chainOpen: 1,
    progressAt: at - quietMs,
    steps: 12,
    ...over,
  } satisfies NonNullable<PassRow['run']>;
}

/** One season's row. */
export function seasonRow(
  season: number,
  over: Partial<RolloverSeasonRow> = {},
): RolloverSeasonRow {
  return {
    season,
    standingWindowEndMs: standingWindow(seasonStartMs(season)).windowEndMs,
    pass: null,
    standing: null,
    dryRun: null,
    ...over,
  };
}

/** `seasons({ season })`: `season + 1` down to `season − 3`, each overridden by `over[s]`. */
export function seasonsRead(
  season: number,
  over: Partial<Record<number, Partial<RolloverSeasonRow>>> = {},
  rest: Partial<Omit<RolloverSeasonsRead, 'seasons'>> = {},
): RolloverSeasonsRead {
  const seasons: RolloverSeasonRow[] = [];
  for (let s = season + 1; s >= season - 3; s--) seasons.push(seasonRow(s, over[s] ?? {}));
  return { seasons, seeds: [], lastMeasured: null, lastDryRunPress: null, ...rest };
}

/** The last measure, from a walk. */
export function measuredOf(walk: StandingRunRow, season: number): MeasuredWalk {
  return {
    runId: walk.runId,
    applied: walk.applied,
    season,
    startedAt: walk.startedAt,
    finishedAt: walk.finishedAt ?? walk.startedAt,
    pages: walk.counts.pages,
    scanned: walk.counts.scanned,
    documentsRead: walk.counts.documentsRead ?? 0,
    bytesRead: walk.counts.bytesRead ?? 0,
  };
}

// ── October: at rest ────────────────────────────────────────────────────────────────────────────

/** Today's dry run into 2027–28: 11:20 in New York, the whole corpus in 66 minutes, 56 going dormant. */
export const OCT_DRY = walkRow({
  startedAt: utc(2026, 10, 14, 15, 20),
  finishedAt: utc(2026, 10, 14, 16, 26),
  progressAt: utc(2026, 10, 14, 16, 26),
  counts: WHOLE,
  // What kept the 1,356 (the board's split).
  retainedBy: { activity: 27, curated: 122, favorited: 9, put_in: 1_194, lake_cam: 4 },
  dormantPages: 1,
});

/**
 * The standing seed of 16 Sep, applied: what the script writes (`scripts/seed-destinations`'
 * `standing.ts` — its label, which carries a build token the page never draws, and its tallies by
 * their own names).
 */
export const SEED = {
  runId: idOf('seed') as never,
  label: 'corpus standing seed (A07b)',
  campaignId: null,
  status: 'succeeded' as const,
  startedAt: utc(2026, 9, 16, 21),
  finishedAt: utc(2026, 9, 16, 21, 40),
  applied: true,
  counts: [
    { name: 'scanned', value: 25_000 },
    { name: 'demoted', value: 23_520 },
    { name: 'kept.alreadyInactive', value: 0 },
    { name: 'kept.keepList', value: 212 },
    { name: 'kept.userCreated', value: 9 },
    { name: 'kept.curated', value: 348 },
    { name: 'kept.includedByRequest', value: 4 },
    { name: 'kept.attached', value: 907 },
    { name: 'keepList.matched', value: 212 },
    { name: 'keepList.ambiguous', value: 6 },
    { name: 'keepList.unmatched', value: 31 },
  ],
};

/** At rest in October: a preview from today's dry run, 2026–27 not run (the jobs reached dev late). */
export const AT_REST: RolloverSeasonsRead = seasonsRead(
  OCT_SEASON,
  { 2027: { dryRun: OCT_DRY } },
  { seeds: [SEED], lastMeasured: measuredOf(OCT_DRY, 2027) },
);

/** The off-season with nothing run yet: no dry run, no measure, no seed. */
export const NOTHING_YET: RolloverSeasonsRead = seasonsRead(OCT_SEASON);

/** A dry run going now (page 412 of about 8,334), started four minutes ago (the proof's pace). */
export const DRY_RUNNING: RolloverSeasonsRead = seasonsRead(
  OCT_SEASON,
  {
    2027: {
      dryRun: walkRow({
        status: 'running',
        startedAt: NOW - 4 * MIN,
        finishedAt: null,
        progressAt: NOW - 40_000,
        counts: { pages: 412, scanned: 1_236, retained: 61, dormant: 3 },
      }),
    },
  },
  { lastMeasured: measuredOf(OCT_DRY, 2027) },
);

/** The newest dry run failed after the last measure: amber in the row's foot, never a cooldown. */
export const DRY_FAILED: RolloverSeasonsRead = seasonsRead(
  OCT_SEASON,
  {
    2027: {
      dryRun: walkRow({
        status: 'failed',
        startedAt: NOW - HOUR - 4 * MIN,
        finishedAt: NOW - HOUR,
        counts: { pages: 412 },
        error: 'too many system operations',
      }),
    },
  },
  {
    lastMeasured: measuredOf(
      walkRow({ ...OCT_DRY, startedAt: NOW - 9 * DAY, finishedAt: NOW - 9 * DAY + 66 * MIN }),
      2027,
    ),
  },
);

// ── July ────────────────────────────────────────────────────────────────────────────────────────

/** Last October's dry run into 2027–28, the measure July is drawn against. */
const LAST_OCT_MEASURE = measuredOf(OCT_DRY, 2027);

/** Done on 2 Jul at 03:00: 6.2 s, three patterns, all decided. */
const PASS_DONE_JULY = passRow({
  startedAt: utc(2027, 7, 2, 3),
  computedAt: utc(2027, 7, 2, 3) + 6_200,
  openedAt: utc(2027, 7, 2, 3) + 7_000,
  doneAt: utc(2027, 7, 2, 9),
  total: 3,
  decided: 3,
  run: { ...passRun(utc(2027, 7, 2, 3, 1), 0), chainOpen: 0 },
});

/** 3 Jul 2027: the July pass on page 118, beating; the recurrence pass done the day before. */
export const JULY_LIVE: RolloverSeasonsRead = seasonsRead(
  JULY_SEASON,
  {
    2027: {
      dryRun: OCT_DRY,
      pass: PASS_DONE_JULY,
      standing: walkRow({
        applied: true,
        status: 'running',
        startedAt: JULY_3 - 2 * MIN,
        finishedAt: null,
        progressAt: JULY_3 - 30_000,
        counts: { pages: 118, scanned: 354, active: 669, retained: 642, dormant: 27, carried: 0 },
        retainedBy: { activity: 12, curated: 60, favorited: 5, put_in: 565 },
      }),
    },
  },
  { lastMeasured: LAST_OCT_MEASURE },
);

/** The same walk, silent for nine minutes: late (amber), still going. */
export const JULY_LATE: RolloverSeasonsRead = seasonsRead(
  JULY_SEASON,
  {
    2027: {
      dryRun: OCT_DRY,
      pass: PASS_DONE_JULY,
      standing: walkRow({
        applied: true,
        status: 'running',
        startedAt: JULY_3 - 11 * MIN,
        finishedAt: null,
        progressAt: JULY_3 - 9 * MIN,
        counts: { pages: 118, retained: 642, dormant: 27 },
      }),
    },
  },
  { lastMeasured: LAST_OCT_MEASURE },
);

/** The July pass finished on 9 Jul (43 minutes, 8,334 pages); seen on 20 Jul. */
export const JULY_PASS = walkRow({
  applied: true,
  startedAt: utc(2027, 7, 9, 3, 5),
  finishedAt: utc(2027, 7, 9, 3, 48),
  progressAt: utc(2027, 7, 9, 3, 48),
  counts: { ...WHOLE, dormant: 23_611, retained: 1_389, carried: 0, active: 25_000 },
  // The proof's 1,389 kept: by a report, a boost, a favorite and a put-in.
  retainedBy: { activity: 347, curated: 348, favorited: 347, put_in: 347 },
  dormantPages: 66,
});
export const JULY_DONE: RolloverSeasonsRead = seasonsRead(
  JULY_SEASON,
  { 2027: { dryRun: OCT_DRY, pass: PASS_DONE_JULY, standing: JULY_PASS } },
  { lastMeasured: measuredOf(JULY_PASS, 2027) },
);

/** 5 Jul 2027: the July pass failed yesterday on page 967; the next check (tomorrow 03:05) tries again. */
export const JULY_FAILED_IN_WINDOW: RolloverSeasonsRead = seasonsRead(
  JULY_SEASON,
  {
    2027: {
      dryRun: OCT_DRY,
      pass: PASS_DONE_JULY,
      standing: walkRow({
        applied: true,
        status: 'failed',
        startedAt: utc(2027, 7, 4, 3, 5),
        finishedAt: utc(2027, 7, 4, 3, 16),
        progressAt: utc(2027, 7, 4, 3, 16),
        counts: { pages: 967, dormant: 2_367, retained: 120 },
        error: 'a page read past its limit',
      }),
    },
  },
  { lastMeasured: LAST_OCT_MEASURE },
);

/** 20 Jul 2027: the July pass failed on 14 Jul, the window's last day: it waits for next July. */
export const JULY_FAILED_AFTER_WINDOW: RolloverSeasonsRead = seasonsRead(
  JULY_SEASON,
  {
    2027: {
      dryRun: OCT_DRY,
      pass: PASS_DONE_JULY,
      standing: walkRow({
        applied: true,
        status: 'failed',
        startedAt: utc(2027, 7, 14, 3, 5),
        finishedAt: utc(2027, 7, 14, 3, 40),
        progressAt: utc(2027, 7, 14, 3, 40),
        counts: { pages: 4_210, dormant: 11_903, retained: 702 },
        // Its list so far, kept: about 360 a page.
        dormantPages: 33,
        error: 'a page read past its limit',
      }),
    },
  },
  { lastMeasured: LAST_OCT_MEASURE },
);

/**
 * 6 Jul 2027, 03:20 UTC: an earlier try was killed (the 03:05 check closed it and started again); the
 * restarted pass is on page 2,104 a quarter hour in, listing again the 2,740 its earlier try made
 * dormant.
 */
export const JULY_6 = utc(2027, 7, 6, 3, 20);
export const JULY_RESTARTED: RolloverSeasonsRead = seasonsRead(
  JULY_SEASON,
  {
    2027: {
      dryRun: OCT_DRY,
      pass: PASS_DONE_JULY,
      standing: walkRow({
        applied: true,
        status: 'running',
        startedAt: utc(2027, 7, 6, 3, 5),
        finishedAt: null,
        progressAt: JULY_6 - 20_000,
        counts: {
          pages: 2_104,
          scanned: 6_312,
          active: 4_431,
          retained: 1_011,
          dormant: 3_420,
          carried: 2_740,
        },
        retainedBy: { activity: 250, curated: 254, favorited: 253, put_in: 254 },
      }),
    },
  },
  { lastMeasured: LAST_OCT_MEASURE },
);

/** The July pass, done on its first day. */
const JULY_1_PASS: StandingRunRow = {
  ...JULY_PASS,
  startedAt: utc(2027, 7, 1, 3, 5),
  finishedAt: utc(2027, 7, 1, 3, 48),
};

/** 4 Jul 2027: the July pass done; the recurrence pass computing, its run silent two hours: stopped. */
export const RECURRENCE_STOPPED: RolloverSeasonsRead = seasonsRead(
  JULY_SEASON,
  {
    2027: {
      dryRun: OCT_DRY,
      standing: JULY_1_PASS,
      pass: passRow({
        state: 'computing',
        startedAt: utc(2027, 7, 1, 3),
        computedAt: null,
        openedAt: null,
        doneAt: null,
        run: passRun(JULY_4, 2 * HOUR, { steps: 41 }),
      }),
    },
  },
  { lastMeasured: measuredOf(JULY_1_PASS, 2027) },
);

/** 1 Jul 2027, 01:30 UTC: the windows are open, neither check has run yet. */
export const JULY_NOT_YET: RolloverSeasonsRead = seasonsRead(
  JULY_SEASON,
  { 2027: { dryRun: OCT_DRY } },
  { lastMeasured: LAST_OCT_MEASURE },
);

/** A past season whose pass ended with four undecided and was run by hand; for the list. */
export const PAST_ENDED: RolloverSeasonsRead = seasonsRead(
  OCT_SEASON,
  {
    2027: { dryRun: OCT_DRY },
    2025: {
      pass: passRow({
        state: 'ended',
        startedAt: utc(2025, 7, 1, 3),
        computedAt: utc(2025, 7, 1, 3) + 4_100,
        endedAt: utc(2026, 7, 1, 3),
        endedOpen: 4,
        total: 9,
        decided: 5,
        run: { ...passRun(utc(2025, 7, 1, 3, 2), 0), chainOpen: 0, trigger: 'manual' },
      }),
    },
  },
  { seeds: [SEED], lastMeasured: measuredOf(OCT_DRY, 2027) },
);

// ── The two crons, as Health's summary carries them ─────────────────────────────────────────────

/** A rollover cron's last daily tick at or before `at` (03:00 / 03:05 UTC). */
export function lastCheckAt(job: RolloverJob, at: number): number {
  const { hourUTC, minuteUTC } = ROLLOVER_DAILY_TIMES[job];
  const today = Math.floor(at / DAY) * DAY + hourUTC * HOUR + minuteUTC * MIN;
  return today <= at ? today : today - DAY;
}

/** A rollover cron on time at `at`: its daily check ticked, quiet. */
export function rolloverCron(
  job: RolloverJob,
  at: number,
  over: Partial<HealthCronView> = {},
): HealthCronView {
  const tick = lastCheckAt(job, at);
  return settled(
    healthCron(job, {
      schedule: { daily: { ...ROLLOVER_DAILY_TIMES[job] } },
      inputs: { lastTickAt: tick, lastOutcome: 'ok' },
      lastOkAt: tick,
      ...over,
    }),
    at,
  );
}

/** The two crons on time at `at`, as one summary. */
export function rolloverSummary(
  at: number,
  over: Partial<Record<RolloverJob, Partial<HealthCronView>>> = {},
): HealthSummaryView {
  const crons = ROLLOVER_JOBS.map((job) => rolloverCron(job, at, over[job] ?? {}));
  return { ...summaryOf(crons), answeredAt: at, crons };
}

export const OCT_SUMMARY = rolloverSummary(NOW);

/** The standing check's last tick failed (Health's own red): the one red the page draws. */
export const STANDING_FAILED_SUMMARY = rolloverSummary(NOW, {
  [ROLLOVER_STANDING_JOB]: {
    inputs: { lastTickAt: lastCheckAt(ROLLOVER_STANDING_JOB, NOW), lastOutcome: 'failed' },
    lastOkAt: lastCheckAt(ROLLOVER_STANDING_JOB, NOW) - 3 * DAY,
    lastRun: { startedAt: lastCheckAt(ROLLOVER_STANDING_JOB, NOW), outcome: 'failed' },
    lastError: 'importRuns.start · write conflict',
    facts: {
      failStreak: 3,
      lastFailedAt: lastCheckAt(ROLLOVER_STANDING_JOB, NOW),
      parked: 0,
      failing: 0,
    },
  },
});

/** Every `seasons` fixture with the instant it is drawn at, for the model's sweeps. */
export const MOMENTS: readonly { name: string; seasons: RolloverSeasonsRead; now: number }[] = [
  { name: 'at rest', seasons: AT_REST, now: NOW },
  { name: 'nothing yet', seasons: NOTHING_YET, now: NOW },
  { name: 'dry running', seasons: DRY_RUNNING, now: NOW },
  { name: 'dry failed', seasons: DRY_FAILED, now: NOW },
  { name: 'July live', seasons: JULY_LIVE, now: JULY_3 },
  { name: 'July late', seasons: JULY_LATE, now: JULY_3 },
  { name: 'July done', seasons: JULY_DONE, now: JULY_20 },
  { name: 'July failed in window', seasons: JULY_FAILED_IN_WINDOW, now: JULY_5 },
  { name: 'July failed after window', seasons: JULY_FAILED_AFTER_WINDOW, now: JULY_20 },
  { name: 'July restarted', seasons: JULY_RESTARTED, now: JULY_6 },
  { name: 'recurrence stopped', seasons: RECURRENCE_STOPPED, now: JULY_4 },
  { name: 'July not yet', seasons: JULY_NOT_YET, now: JULY_1_EARLY },
  { name: 'past ended', seasons: PAST_ENDED, now: NOW },
];

export { ROLLOVER_RECURRENCE_JOB, ROLLOVER_STANDING_JOB };
