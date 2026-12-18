import type { GeometryJob } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { familyCronsOf } from '../family/familyModel';
import * as F from '../family/familyWords';
import type { HealthSummaryView } from '../machineryTypes';
import {
  GEOMETRY_DAYS,
  GEOMETRY_SUMMARY,
  GEOMETRY_TODAY,
  MANY_PARKED_OVERVIEW,
  NOW,
  OVERVIEW,
  PARKED,
  PARKED_OVERVIEW,
  PARKED_SUMMARY,
  RETRY_RUNNING_SUMMARY,
  RUNNING_OVERVIEW,
  RUNNING_SUMMARY,
  ZONE,
} from './geometryFixtures';
import {
  actionOf,
  BAR_COUNT,
  driftReasonsOf,
  type GeometryOverviewRead,
  type GeometryParkedBodyRead,
  type GeometryReads,
  geometryErrorLine,
  headStatsOf,
  parkedCountOf,
  parkedLockupOf,
  parkedRowsOf,
  parkedWhenOf,
  retryRunningOf,
  runColumnsOf,
  showsParked,
  statsOf,
  subLineOf,
} from './geometryModel';
import { geometrySpecOf } from './geometrySpec';
import * as G from './geometryWords';

const COMPUTE: GeometryJob = 'compute body geometry facts';
const RETRY: GeometryJob = 'retry parked body geometry';
const DRIFT: GeometryJob = 'repair body geometry drift';
const MISSING: GeometryJob = 'find bodies missing geometry';
const JOBS = [COMPUTE, RETRY, DRIFT, MISSING] as const;
const DAY = 86_400_000;

const reads = (overview: GeometryOverviewRead | undefined, parked = PARKED): GeometryReads => ({
  overview,
  parked,
});

/** Each cron as the scaffold holds it, built from the fixtures as the page builds them. */
function contextOf(
  job: GeometryJob,
  summary: HealthSummaryView = GEOMETRY_SUMMARY,
  counted = true,
) {
  const spec = geometrySpecOf({ overview: OVERVIEW, parked: PARKED });
  const crons = familyCronsOf(
    spec,
    summary.crons,
    counted ? GEOMETRY_DAYS : undefined,
    counted ? GEOMETRY_TODAY : undefined,
    NOW,
    ZONE,
  );
  const at = crons.find((c) => c.job === job);
  if (at === undefined) throw new Error(`no ${job}`);
  return at;
}

const byKey = <T extends { key: string }>(xs: readonly T[], key: string) => {
  const x = xs.find((s) => s.key === key);
  if (x === undefined) throw new Error(`no ${key}`);
  return x;
};

describe('the runs table and the bars', () => {
  it('each cron’s columns are its report’s counts, and its bar counts one of them', () => {
    for (const job of JOBS) {
      const keys = runColumnsOf(job).map((c) => c.key);
      expect(keys).toContain(BAR_COUNT[job]);
    }
    expect(runColumnsOf(MISSING).map((c) => c.key)).toContain('passes');
  });
});

describe('the rows’ sub-lines', () => {
  it('the computation: today’s computed, nothing while it runs or while the days aren’t in', () => {
    expect(subLineOf(COMPUTE, contextOf(COMPUTE), reads(OVERVIEW))).toBe(G.computedToday(6));
    expect(subLineOf(COMPUTE, contextOf(COMPUTE, RUNNING_SUMMARY), reads(OVERVIEW))).toBeNull();
    expect(
      subLineOf(COMPUTE, contextOf(COMPUTE, GEOMETRY_SUMMARY, false), reads(OVERVIEW)),
    ).toBeNull();
  });

  it('today a floor when counting started or restarted today: *at least N*', () => {
    const spec = geometrySpecOf({ overview: OVERVIEW, parked: PARKED });
    const partialToday = { ...GEOMETRY_TODAY, today: { ...GEOMETRY_TODAY.today, recorded: false } };
    const crons = familyCronsOf(
      spec,
      GEOMETRY_SUMMARY.crons,
      GEOMETRY_DAYS,
      partialToday,
      NOW,
      ZONE,
    );
    const at = (job: GeometryJob) => {
      const c = crons.find((x) => x.job === job);
      if (c === undefined) throw new Error(`no ${job}`);
      return c;
    };
    expect(subLineOf(COMPUTE, at(COMPUTE), reads(OVERVIEW))).toBe(G.computedToday(6, true));
    expect(G.computedToday(6, true)).toBe('at least 6 computed today, UTC');
    expect(subLineOf(DRIFT, at(DRIFT), reads(OVERVIEW))).toMatch(
      /^at least \d+ behind today, UTC$/,
    );
  });

  it('the retry: nothing parked, or what its last run tried and freed', () => {
    expect(subLineOf(RETRY, contextOf(RETRY), reads(OVERVIEW))).toBe(G.NOTHING_PARKED);
    expect(subLineOf(RETRY, contextOf(RETRY), reads(PARKED_OVERVIEW))).toMatch(
      /^tried 3 at 09:12, freed 0$/,
    );
    expect(subLineOf(RETRY, contextOf(RETRY), reads(undefined))).toBeNull();
    // Parked, but no retry has run yet.
    const neverRan = { ...PARKED_OVERVIEW, lastRuns: { ...PARKED_OVERVIEW.lastRuns, retry: null } };
    expect(subLineOf(RETRY, contextOf(RETRY), reads(neverRan))).toBeNull();
  });

  it('the drift check: today’s behind', () => {
    // The day counter's day is UTC's, and says so.
    expect(subLineOf(DRIFT, contextOf(DRIFT), reads(OVERVIEW))).toMatch(/ behind today, UTC$/);
    expect(G.computedToday(6)).toBe('6 computed today, UTC');
    expect(subLineOf(DRIFT, contextOf(DRIFT, GEOMETRY_SUMMARY, false), reads(OVERVIEW))).toBeNull();
  });

  it('the walk: none missing, what it found, or where it is', () => {
    const at = contextOf(MISSING);
    expect(subLineOf(MISSING, at, reads(OVERVIEW))).toBe(G.NONE_MISSING);
    const walk = OVERVIEW.walk as NonNullable<GeometryOverviewRead['walk']>;
    expect(subLineOf(MISSING, at, reads({ ...OVERVIEW, walk: { ...walk, missing: 4 } }))).toBe(
      G.missingFound(4),
    );
    expect(
      subLineOf(MISSING, at, reads({ ...OVERVIEW, walk: { ...walk, done: false, pages: 7 } })),
    ).toBe(G.walkUnderWay(7));
    // Cut short where the deployment stopped writing the shared data: stopped, never walking.
    expect(
      subLineOf(
        MISSING,
        at,
        reads({ ...OVERVIEW, walk: { ...walk, done: false, stopped: true, pages: 7 } }),
      ),
    ).toBe(G.walkStopped(7));
    expect(subLineOf(MISSING, at, reads({ ...OVERVIEW, walk: null }))).toBeNull();
  });

  it('the walk: a check that failed is skipped, so never *none missing*', () => {
    const at = contextOf(MISSING);
    const walk = OVERVIEW.walk as NonNullable<GeometryOverviewRead['walk']>;
    const failed = { ...OVERVIEW, walk: { ...walk, missing: 0, failed: 2 } };
    expect(subLineOf(MISSING, at, reads(failed))).toBe('none found · 2 not checked');
    expect(
      subLineOf(MISSING, at, reads({ ...OVERVIEW, walk: { ...walk, missing: 3, failed: 1 } })),
    ).toBe('3 missing · 1 not checked');
    expect(byKey(statsOf(MISSING, at, reads(failed)), 'walk').value).toBe(
      'None found · 2 not checked',
    );
    expect(G.walkMissing(4, 1)).toBe('4 missing · 1 not checked');
    expect(byKey(headStatsOf(failed, NOW, ZONE), 'missing').sub).toMatch(/ · 2 not checked$/);
  });
});

describe('the head', () => {
  it('unknown, never zero, while the overview isn’t in', () => {
    const stats = headStatsOf(undefined, NOW, ZONE);
    expect(stats.map((s) => s.key)).toEqual(['due', 'parked', 'notComputed', 'drift', 'missing']);
    for (const s of stats) expect(s.value).toBe(G.UNKNOWN);
  });

  it('the five counts: capped figures with a +, parked red while any', () => {
    const quiet = headStatsOf(OVERVIEW, NOW, ZONE);
    expect(byKey(quiet, 'due').value).toBe('0');
    expect(byKey(quiet, 'parked').tone).toBeUndefined();
    expect(byKey(quiet, 'notComputed')).toMatchObject({
      value: '0 / 24,953',
      sub: G.HEAD_NOT_COMPUTED_ALL,
    });
    expect(byKey(quiet, 'drift')).toMatchObject({ value: '1,920', sub: G.lapDaysSub(13) });
    expect(byKey(quiet, 'missing')).toMatchObject({ value: '0', unit: G.FOUND });

    const busy = headStatsOf(RUNNING_OVERVIEW, NOW, ZONE);
    expect(byKey(busy, 'due').value).toBe('200+');
    expect(byKey(busy, 'notComputed')).toMatchObject({
      value: '112+ / 24,953',
      sub: G.notComputedSub('112+'),
    });
    const many = headStatsOf(MANY_PARKED_OVERVIEW, NOW, ZONE);
    expect(byKey(many, 'parked')).toMatchObject({ value: '20+', tone: 'bad' });
  });

  it('a zero the reads stopped short on is never every body', () => {
    const short = headStatsOf({ ...OVERVIEW, notComputed: { n: 0, capped: true } }, NOW, ZONE);
    expect(byKey(short, 'notComputed')).toMatchObject({
      value: '0+ / 24,953',
      sub: G.HEAD_NOT_COMPUTED_NONE_READ,
    });
    expect(byKey(short, 'notComputed').sub).not.toBe(G.HEAD_NOT_COMPUTED_ALL);
  });

  it('a lap’s length: the last whole lap’s, else the pace over the library, else a first lap', () => {
    const drift = OVERVIEW.drift;
    const noLap = { ...OVERVIEW, drift: { ...drift, lap: null } };
    expect(byKey(headStatsOf(noLap, NOW, ZONE), 'drift').sub).toBe(G.lapDaysSub(24_953 / 1_920));
    const empty = { ...noLap, libraryBodies: 0 };
    expect(byKey(headStatsOf(empty, NOW, ZONE), 'drift').sub).toBe(G.FIRST_LAP);
  });

  it('the walk: no walk yet, under way, or this morning’s / today’s / its day’s', () => {
    expect(byKey(headStatsOf({ ...OVERVIEW, walk: null }, NOW, ZONE), 'missing')).toMatchObject({
      value: G.UNKNOWN,
      sub: G.NO_WALK_YET,
    });
    const walk = OVERVIEW.walk as NonNullable<GeometryOverviewRead['walk']>;
    expect(
      byKey(
        headStatsOf({ ...OVERVIEW, walk: { ...walk, done: false, pages: 3 } }, NOW, ZONE),
        'missing',
      ).sub,
    ).toBe(G.walkUnderWay(3));
    expect(
      byKey(
        headStatsOf(
          { ...OVERVIEW, walk: { ...walk, done: false, stopped: true, pages: 3 } },
          NOW,
          ZONE,
        ),
        'missing',
      ).sub,
    ).toBe(G.walkStopped(3));
    expect(byKey(headStatsOf(OVERVIEW, NOW, ZONE), 'missing').sub).toMatch(/^This morning’s walk/);
    const afternoon = { ...walk, startedAt: Date.UTC(2026, 9, 14, 17, 0) };
    expect(
      byKey(headStatsOf({ ...OVERVIEW, walk: afternoon }, NOW + 6 * 3_600_000, ZONE), 'missing')
        .sub,
    ).toMatch(/^Today’s walk · 13:00$/);
    const lastWeek = { ...walk, startedAt: walk.startedAt - 7 * DAY };
    expect(
      byKey(headStatsOf({ ...OVERVIEW, walk: lastWeek }, NOW, ZONE), 'missing').sub,
    ).not.toMatch(/^(This morning|Today)/);
  });
});

describe('the tiles', () => {
  it('the computation: Due now, or Parked (red) while bodies are', () => {
    expect(statsOf(COMPUTE, contextOf(COMPUTE), reads(OVERVIEW))).toEqual([
      expect.objectContaining({ key: 'due', value: '0', sub: G.NOTHING_WAITING }),
    ]);
    expect(statsOf(COMPUTE, contextOf(COMPUTE), reads(RUNNING_OVERVIEW))[0]).toMatchObject({
      value: '200+',
      sub: G.dueWaiting('200+'),
    });
    expect(statsOf(COMPUTE, contextOf(COMPUTE), reads(undefined))[0]).toMatchObject({
      value: G.UNKNOWN,
    });
    const parked = statsOf(COMPUTE, contextOf(COMPUTE), reads(PARKED_OVERVIEW))[0];
    expect(parked).toMatchObject({ key: 'parked', value: '3', tone: 'bad' });
    expect(parked?.sub).toMatch(/^Out of tries since /);
    // The list not in yet: the head's words.
    expect(
      statsOf(COMPUTE, contextOf(COMPUTE), { overview: PARKED_OVERVIEW, parked: undefined })[0]
        ?.sub,
    ).toBe(G.HEAD_PARKED_SUB);
  });

  it('the retry: Parked while any, else nothing', () => {
    expect(statsOf(RETRY, contextOf(RETRY), reads(OVERVIEW))).toEqual([]);
    expect(statsOf(RETRY, contextOf(RETRY), reads(PARKED_OVERVIEW))).toHaveLength(1);
  });

  it('the drift check’s lap: a share under 100 until it closes, its rows on a first lap', () => {
    const lap = OVERVIEW.drift.lap as NonNullable<GeometryOverviewRead['drift']['lap']>;
    const tile = (l: typeof lap | null) =>
      statsOf(
        DRIFT,
        contextOf(DRIFT),
        reads({ ...OVERVIEW, drift: { ...OVERVIEW.drift, lap: l } }),
      )[0];
    expect(tile(lap)).toMatchObject({ value: '60', unit: '%' });
    expect(tile({ ...lap, checked: lap.lastLapRows as number })).toMatchObject({ value: '99' });
    expect(tile({ ...lap, lastLapRows: null, lastLapMs: null })).toMatchObject({
      value: G.lapChecked(lap.checked),
    });
    expect(tile({ ...lap, lastLapMs: null })?.sub).toBe(G.lapSince('Tue 6 Oct', null));
    expect(tile(null)).toMatchObject({ value: G.UNKNOWN, tone: 'dim' });
  });

  it('the walk: the last walk and the last that found any', () => {
    const [walk, found] = statsOf(MISSING, contextOf(MISSING), reads(OVERVIEW));
    expect(walk).toMatchObject({ value: 'Nothing missing', sub: G.walkChecked(24_953, 50) });
    expect(found).toMatchObject({ value: 'Wed 23 Sep', sub: G.lastFoundSub(2) });
    const w = OVERVIEW.walk as NonNullable<GeometryOverviewRead['walk']>;
    const [under, none] = statsOf(
      MISSING,
      contextOf(MISSING),
      reads({
        ...OVERVIEW,
        walk: { ...w, done: false, pages: 2, lastFoundAt: null, lastFound: null },
      }),
    );
    expect(under?.value).toBe(G.walkUnderWay(2));
    const [stopped] = statsOf(
      MISSING,
      contextOf(MISSING),
      reads({ ...OVERVIEW, walk: { ...w, done: false, stopped: true, pages: 2 } }),
    );
    expect(stopped?.value).toBe(G.walkStopped(2));
    expect(G.walkStopped(2)).toBe('Stopped after page 2 · it doesn’t run here now');
    expect(none).toMatchObject({ value: G.NONE_FOUND_YET });
    expect(statsOf(MISSING, contextOf(MISSING), reads({ ...OVERVIEW, walk: null }))).toEqual([
      expect.objectContaining({ key: 'walk', value: G.UNKNOWN }),
    ]);
  });
});

describe('why they were behind', () => {
  it('every reason in order: the last run’s counts when it was the last tick, and the week’s', () => {
    const rows = driftReasonsOf(contextOf(DRIFT), reads(OVERVIEW));
    expect(rows.map((r) => r.key)).toEqual(['outline', 'neighbor', 'places', 'rule', 'gone']);
    expect(rows.map((r) => r.last)).toEqual(['1', '1', '0', '0', '0']);
    for (const r of rows) expect(r.reason).toBe(G.DRIFT_REASON[r.key]);
  });

  it('a later quiet tick reads zero; unknown while the overview or the days aren’t in', () => {
    const drift = OVERVIEW.lastRuns.drift as NonNullable<GeometryOverviewRead['lastRuns']['drift']>;
    const older = {
      ...OVERVIEW,
      lastRuns: {
        ...OVERVIEW.lastRuns,
        drift: { ...drift, startedAt: drift.startedAt - 1_800_000 },
      },
    };
    expect(driftReasonsOf(contextOf(DRIFT), reads(older)).map((r) => r.last)).toEqual([
      '0',
      '0',
      '0',
      '0',
      '0',
    ]);
    expect(driftReasonsOf(contextOf(DRIFT), reads(undefined))[0]?.last).toBe(G.UNKNOWN);
    expect(
      driftReasonsOf(contextOf(DRIFT, GEOMETRY_SUMMARY, false), reads(OVERVIEW))[0]?.week,
    ).toBe(G.UNKNOWN);
  });

  it('a week with a day not counted: each reason a floor, as Lists and People say it', () => {
    const at = contextOf(DRIFT);
    const floor = { ...at, week: { ...at.week, counts: { outline: 4 }, floor: true } };
    const rows = driftReasonsOf(floor, reads(OVERVIEW));
    expect(rows[0]?.week).toBe('at least 4');
    expect(rows[1]?.week).toBe('at least 0');
    const exact = { ...at, week: { ...at.week, counts: { outline: 4 }, floor: false } };
    expect(driftReasonsOf(exact, reads(OVERVIEW))[0]?.week).toBe('4');
  });
});

describe('parked', () => {
  it('the count the overview read, or null', () => {
    expect(parkedCountOf(reads(PARKED_OVERVIEW))).toEqual({ n: 3, capped: false });
    expect(parkedCountOf(reads(undefined))).toBeNull();
  });

  it('shows on the computation and the retry while any is parked', () => {
    for (const job of JOBS) {
      expect(showsParked(job, reads(PARKED_OVERVIEW))).toBe(job === COMPUTE || job === RETRY);
      expect(showsParked(job, reads(OVERVIEW))).toBe(false);
    }
    expect(showsParked(COMPUTE, reads(undefined))).toBe(false);
  });

  it('when a body parked: parkedAt until the retry tries it, then its first failure', () => {
    const [retried, , fresh] = PARKED.bodies;
    expect(parkedWhenOf(retried as never)).toBe(retried?.firstFailedAt);
    expect(parkedWhenOf(fresh as never)).toBe(fresh?.parkedAt);
  });

  it('the rows: by name with its states, tries capped at three, the error in words', () => {
    const rows = parkedRowsOf(PARKED, NOW, ZONE, () => null);
    expect(rows.map((r) => r.item)).toEqual([
      'Lake Winnipesaukee',
      'Lake Champlain',
      'Moosehead Lake',
    ]);
    expect(rows[1]?.itemSub).toBe('VT · NY');
    expect(rows[0]?.tries).toBe(F.triesOf(3, 3));
    expect(rows[0]?.error?.line).toBe(G.GEOMETRY_ERROR_LINE.RangeError);
    expect(rows[0]?.retry.what).toBe(F.FAILED_AGAIN);
    expect(rows[2]?.retry).toEqual({ when: F.NOT_YET_RETRIED });
    const gone = parkedRowsOf(
      {
        ...PARKED,
        bodies: [{ ...(PARKED.bodies[0] as GeometryParkedBodyRead), name: null, states: [] }],
      },
      NOW,
      ZONE,
      () => null,
    );
    expect(gone[0]?.item).toBe(G.NOT_IN_LIBRARY);
    expect(gone[0]).not.toHaveProperty('itemSub');
  });

  it('the lockup: the body parked last, in the board’s words', () => {
    const lockup = parkedLockupOf(PARKED, ZONE);
    expect(lockup).toMatchObject({
      aside: G.triesSpent(3, 3),
      message: G.GEOMETRY_ERROR_LINE.RangeError,
      trace: ['RangeError · Moosehead Lake'],
      note: G.PARKED_ASSIST,
    });
    expect(lockup?.title).toMatch(/^Parked · Sun 11 Oct 03:15$/);
    expect(parkedLockupOf(undefined)).toBeNull();
    expect(parkedLockupOf({ ...PARKED, bodies: [] })).toBeNull();
  });

  it('past the list’s cap the newest isn’t listed: the first listed stands for it', () => {
    const lockup = parkedLockupOf({ ...PARKED, more: true }, ZONE);
    expect(lockup?.trace).toEqual(['RangeError · Lake Winnipesaukee']);
  });

  it('an error class: the page’s own words first, then Machinery’s', () => {
    expect(geometryErrorLine('RangeError')).toBe(G.GEOMETRY_ERROR_LINE.RangeError);
    expect(geometryErrorLine('SomethingNew')).not.toBe('');
  });
});

describe('the bar', () => {
  it('the retry running is its liveness, not its word (which reads parked)', () => {
    expect(retryRunningOf(RETRY_RUNNING_SUMMARY.crons, NOW)).toBe(true);
    expect(retryRunningOf(PARKED_SUMMARY.crons, NOW)).toBe(false);
    expect(retryRunningOf(undefined, NOW)).toBe(false);
    expect(retryRunningOf([], NOW)).toBe(false);
  });

  it('the retry: Retry parked now, off while it runs, else Health’s gate (off for nothing parked)', () => {
    // No refusal of its own: Health's `runNowGate` turns it off with Health's reason when nothing is
    // parked (the founder, 2026-12-12).
    expect(actionOf(RETRY, contextOf(RETRY), reads(OVERVIEW), false)).toEqual({
      kind: 'runNow',
      job: RETRY,
      label: G.RETRY_LABEL,
      noun: G.RETRY_NOUN,
      what: G.RETRY_WHAT,
    });
    expect(actionOf(RETRY, contextOf(RETRY), reads(PARKED_OVERVIEW), true)).toMatchObject({
      refusal: G.RETRY_BUSY,
    });
  });

  it('the computation: the retry’s press while bodies are parked (even while it runs), else schedule only', () => {
    expect(actionOf(COMPUTE, contextOf(COMPUTE), reads(OVERVIEW), false)).toEqual({
      kind: 'scheduleOnly',
      reason: G.COMPUTE_REASON,
    });
    expect(
      actionOf(COMPUTE, contextOf(COMPUTE, RUNNING_SUMMARY), reads(PARKED_OVERVIEW), false),
    ).toMatchObject({ kind: 'runNow', job: RETRY });
    // Before the overview: the summary's parked count.
    expect(
      actionOf(COMPUTE, contextOf(COMPUTE, PARKED_SUMMARY), reads(undefined), false).kind,
    ).toBe(
      PARKED_SUMMARY.crons.find((c) => c.job === COMPUTE)?.facts.parked ? 'runNow' : 'scheduleOnly',
    );
    expect(actionOf(COMPUTE, undefined, reads(undefined), false).kind).toBe('scheduleOnly');
  });

  it('the drift check and the walk: schedule only, each with its reason', () => {
    expect(actionOf(DRIFT, contextOf(DRIFT), reads(OVERVIEW), false)).toEqual({
      kind: 'scheduleOnly',
      reason: G.driftReason(40),
    });
    expect(actionOf(DRIFT, undefined, reads(undefined), false)).toEqual({
      kind: 'scheduleOnly',
      reason: G.driftReason(40),
    });
    expect(actionOf(MISSING, contextOf(MISSING), reads(OVERVIEW), false)).toEqual({
      kind: 'scheduleOnly',
      reason: G.missingReason('Wednesday', '01:00'),
    });
    expect(actionOf(MISSING, undefined, reads(OVERVIEW), false)).toEqual({
      kind: 'scheduleOnly',
      reason: G.missingReason('', ''),
    });
  });
});

describe('the words', () => {
  it('the walk’s reason with and without its time', () => {
    expect(G.missingReason('Wednesday', '01:00')).toMatch(/on Wednesdays at 01:00/);
    expect(G.missingReason('', '')).not.toMatch(/ at $| on $/);
  });

  it('a capped figure carries a +', () => {
    expect(G.cappedFigure(1_200, true)).toBe('1,200+');
    expect(G.cappedFigure(0, false)).toBe('0');
  });
});
