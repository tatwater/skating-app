import { healthVerdict, LISTS_COUNTS, LISTS_JOBS, type ListsJob } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { sparseQuiet } from '../crons/cronModel';
import { type FamilyCronState, familyCronsOf } from '../family/familyModel';
import type { HealthSummaryView } from '../machineryTypes';
import {
  BUSY_SUMMARY,
  DAILY_RETRY_CRON,
  DRIFT_TODAY,
  FAILED_SUMMARY,
  HEAD_BUSY,
  HEAD_CAPPED,
  HEAD_DRIFT,
  HEAD_PARKED,
  HEAD_QUIET,
  LISTS_DAYS,
  LISTS_SUMMARY,
  LISTS_TODAY,
  NOW,
  PARKED_MANY,
  PARKED_SUMMARY,
  PARKED_THREE,
  RETRYING_SUMMARY,
  UNRECORDED_DAYS,
  ZONE,
} from './listsFixtures';
import {
  BAR_COUNT,
  cappedWords,
  dailyRetryClock,
  dailyRetryNext,
  dailyRetryOf,
  drainProgressOf,
  headStatsOf,
  inJuly,
  type ListsHeadRead,
  type ListsParkedRead,
  type ListsReads,
  libraryLapOf,
  minutesLeftWords,
  nextTurnAt,
  outOfStepOf,
  parkedNoteOf,
  parkedRowsOf,
  runColumnsOf,
  statsOf,
  subLineOf,
} from './listsModel';
import { listsSpecOf } from './listsSpec';
import * as L from './listsWords';

const DRAIN = 'drain the bodies library queue';
const SEASON = 'turn the bodies library season';
const LIBRARY = 'repair bodies library drift';
const INBOX = 'repair inbox items drift';
const CORPUS = 'repair corpus tasks drift';

type ParkedRow = ListsParkedRead['rows'][number];

const READS: ListsReads = {
  head: HEAD_QUIET,
  parked: undefined,
  dailyRetry: dailyRetryOf([DAILY_RETRY_CRON]),
};
const spec = listsSpecOf({
  ...READS,
  parkedFailure: null,
  openBody: () => {},
  corpusLink: null,
  strip: () => null,
});

/** The family's crons; `null` for a day read that isn't in (a default stands in for `undefined`). */
function statesOf(
  summary: HealthSummaryView = LISTS_SUMMARY,
  days: typeof LISTS_DAYS | null = LISTS_DAYS,
  today: typeof LISTS_TODAY | null = LISTS_TODAY,
  now = NOW,
): FamilyCronState<ListsJob>[] {
  return familyCronsOf(spec, summary.crons, days ?? undefined, today ?? undefined, now, ZONE);
}
const stateOf = (job: ListsJob, ...args: Parameters<typeof statesOf>) => {
  const s = statesOf(...args).find((c) => c.job === job);
  if (s === undefined) throw new Error(`no ${job}`);
  return s;
};
const PARKED_ROW = (() => {
  const row = PARKED_THREE.rows[0];
  if (row === undefined) throw new Error('no parked row');
  return row;
})();
const keysOf = (stats: { key: string }[]) => stats.map((s) => s.key);
const statOf = (stats: { key: string }[], key: string) => {
  const s = stats.find((x) => x.key === key);
  if (s === undefined) throw new Error(`no ${key}`);
  return s as { key: string; value: string; unit?: string; sub?: string; tone?: string };
};

describe('the spec', () => {
  it('is Lists: its head, three groups in the board’s words, every cron once', () => {
    expect(spec.title).toBe('Lists');
    expect(spec.kicker(5)).toBe('5 crons · on Convex');
    expect(spec.listTitle).toBe('Jobs');
    expect(spec.barLabel).toBe('Work done');
    expect(spec.groups.map((g) => g.title)).toEqual(['Bodies library', 'Inbox', 'Corpus tasks']);
    expect(spec.groups.flatMap((g) => g.jobs).sort()).toEqual([...LISTS_JOBS].sort());
  });

  it('nothing here is pressed: every cron runs on schedule only, with a reason', () => {
    const at = stateOf(DRAIN);
    for (const job of LISTS_JOBS) {
      const action = spec.actionOf(job, at);
      expect(action.kind).toBe('scheduleOnly');
      expect(action.kind === 'scheduleOnly' && action.reason).toMatch(/on its own|reads nothing/);
    }
    const quiet = spec.actionOf(DRAIN, at);
    expect(quiet.kind === 'scheduleOnly' && quiet.reason).toBe(
      'It drains ten a minute on its own.',
    );
  });

  it('the library lap: timed by the library’s size, or said not to run here (B07 §2.3)', () => {
    const DRIFT = 'repair bodies library drift' as const;
    const at = stateOf(DRIFT);
    const reads = { ...READS, head: HEAD_QUIET };
    const bodies = HEAD_QUIET.library.bodies;
    expect(statOf(statsOf(DRIFT, at, reads), 'lap').sub).toBe(L.libraryLapSub(bodies));
    const notHere = { ...at, verdict: healthVerdict('notRunHere') };
    expect(statOf(statsOf(DRIFT, notHere, reads), 'lap').sub).toBe(L.libraryLapSub(bodies, false));
    // The head reads the same from its crons.
    const crons = [{ job: DRIFT, month: at.month, counted: true, verdict: notHere.verdict }];
    expect(statOf(headStatsOf(HEAD_QUIET, crons, NOW, ZONE), 'drift').sub).toBe(
      L.libraryLapSub(bodies, false),
    );
    expect(L.libraryLapSub(24_961)).toBe('24,961 bodies · a lap about once a week');
    // Past 50,400 bodies the batch is capped and the lap stretches; the words follow it.
    expect(L.libraryLapSub(60_000)).toBe('60,000 bodies · a lap about every 8 days');
    expect(L.libraryLapSub(24_961, false)).toBe(
      '24,961 bodies · the repair doesn’t run on this deployment',
    );
  });

  it('a drift repair this deployment doesn’t run promises no schedule (B07 §2.3)', () => {
    const at = stateOf('repair bodies library drift');
    const notHere = { ...at, verdict: healthVerdict('notRunHere') };
    for (const job of ['repair bodies library drift', 'repair corpus tasks drift'] as const) {
      const action = spec.actionOf(job, notHere);
      expect(action).toEqual({ kind: 'scheduleOnly', reason: L.NOT_RUN_HERE_REASON });
      expect(action.kind === 'scheduleOnly' && action.reason).not.toMatch(/on its own/);
    }
  });

  it('with bodies parked, the drain’s reason names the daily retry, on the viewer’s clock', () => {
    const parkedSpec = listsSpecOf({
      ...READS,
      head: HEAD_PARKED,
      parkedFailure: null,
      openBody: () => {},
      corpusLink: null,
      strip: () => null,
    });
    const at = stateOf(DRAIN, PARKED_SUMMARY);
    const drain = parkedSpec.actionOf(DRAIN, at);
    expect(drain.kind === 'scheduleOnly' && drain.reason).toBe(
      'It drains ten a minute on its own. Parked bodies are tried again daily at 05:50, with the other parked work.',
    );
    // The summary's own parked fact is enough while the head's count says otherwise or isn't in.
    const factOnly = spec.actionOf(DRAIN, at);
    expect(factOnly.kind === 'scheduleOnly' && factOnly.reason).toContain('daily at 05:50');
    // Without a context (a bare call), the reason still reads, without a clock.
    const bare = parkedSpec.actionOf(DRAIN);
    expect(bare.kind === 'scheduleOnly' && bare.reason).toContain('tried again daily, with');
  });

  it('every bar count and run column is a key the job’s report has', () => {
    for (const job of LISTS_JOBS) {
      const keys = LISTS_COUNTS[job].keys as readonly string[];
      expect(keys).toContain(BAR_COUNT[job]);
      expect(LISTS_COUNTS[job].changed as readonly string[]).toContain(BAR_COUNT[job]);
      for (const col of runColumnsOf(job)) {
        expect(keys).toContain(col.key);
        expect(col.label).not.toBe(col.key);
      }
    }
    expect(runColumnsOf(DRAIN).map((c) => c.label)).toEqual([
      'Refreshed',
      'Failed',
      'Left waiting',
    ]);
  });
});

describe('the daily retry', () => {
  it('is read from the summary, and its clock is the viewer’s', () => {
    const retry = dailyRetryOf([DAILY_RETRY_CRON]);
    expect(retry).not.toBeNull();
    expect(dailyRetryClock(retry, NOW, ZONE)).toBe('05:50');
    expect(dailyRetryNext(retry, NOW, ZONE)).toMatch(/05:50/);
  });

  it('is null when the summary doesn’t carry it, or its schedule has no one time', () => {
    expect(dailyRetryOf(undefined)).toBeNull();
    expect(dailyRetryOf([])).toBeNull();
    expect(dailyRetryClock(null, NOW)).toBeNull();
    expect(dailyRetryNext(null, NOW)).toBeNull();
    const every = { schedule: { every: 60_000 }, lastTickAt: null };
    expect(dailyRetryClock(every, NOW)).toBeNull();
    expect(dailyRetryNext(every, NOW)).toBeNull();
    const noTick = dailyRetryOf([
      { ...DAILY_RETRY_CRON, inputs: { ...DAILY_RETRY_CRON.inputs, lastTickAt: undefined } },
    ]);
    expect(noTick?.lastTickAt).toBeNull();
  });
});

describe('a row’s sub-line', () => {
  it('the drain: what waits, or nothing queued; quiet ticks kept hourly', () => {
    const at = stateOf(DRAIN);
    expect(sparseQuiet(at.cron, at.now)).toBe(true);
    expect(subLineOf(DRAIN, at, { head: HEAD_QUIET })).toBe(
      'nothing queued · quiet ticks recorded hourly',
    );
    const busy = stateOf(DRAIN, BUSY_SUMMARY);
    expect(sparseQuiet(busy.cron, busy.now)).toBe(false);
    expect(subLineOf(DRAIN, busy, { head: HEAD_BUSY })).toBe('282 waiting');
    expect(subLineOf(DRAIN, busy, { head: HEAD_CAPPED })).toBe('500+ waiting');
    expect(subLineOf(DRAIN, busy, { head: undefined })).toBeNull();
    expect(subLineOf(DRAIN, at, { head: undefined })).toBe(L.QUIET_HOURLY);
  });

  it('the season turn: idle until 1 July outside July, turning in July; never sparse', () => {
    const at = stateOf(SEASON);
    expect(sparseQuiet(at.cron, at.now)).toBe(false);
    expect(subLineOf(SEASON, at, { head: undefined })).toBe('idle until 1 July');
    const july = { ...at, now: Date.UTC(2027, 6, 3, 12) };
    expect(subLineOf(SEASON, july, { head: undefined })).toBe('turning the season');
  });

  it('a drift repair: its week’s fixes, none found, or nothing while the days aren’t in', () => {
    const inbox = stateOf(INBOX);
    expect(subLineOf(INBOX, inbox, { head: undefined })).toBe(
      '1 fixed this week · quiet ticks recorded hourly',
    );
    const library = stateOf(LIBRARY);
    expect(subLineOf(LIBRARY, library, { head: undefined })).toBe(
      'none found this week · quiet ticks recorded hourly',
    );
    const unread = stateOf(LIBRARY, LISTS_SUMMARY, null, null);
    expect(unread.counted).toBe(false);
    expect(subLineOf(LIBRARY, unread, { head: undefined })).toBe(L.QUIET_HOURLY);
    const floor = { ...library, week: { ...library.week, floor: true } };
    expect(subLineOf(LIBRARY, floor, { head: undefined })).toBe(L.QUIET_HOURLY);
    const some = { ...library, week: { ...library.week, counts: { fixed: 4 }, floor: true } };
    expect(subLineOf(LIBRARY, some, { head: undefined })).toMatch(/^at least 4 fixed this week/i);
  });

  it('the drain’s quiet tick past the hour is late, not quiet: the console’s one rule', () => {
    const at = stateOf(DRAIN);
    const late = { ...at, now: at.now + 60 * 60_000 };
    expect(subLineOf(DRAIN, late, { head: HEAD_QUIET })).toBe('nothing queued');
    const open = {
      ...at,
      cron: { ...at.cron, inputs: { ...at.cron.inputs, runningSince: at.now - 1_000 } },
    };
    expect(subLineOf(DRAIN, open, { head: HEAD_QUIET })).toBe('nothing queued');
  });

  it('a failed tick is never read as a quiet one', () => {
    const failed = stateOf(DRAIN, FAILED_SUMMARY);
    expect(sparseQuiet(failed.cron, failed.now)).toBe(false);
    const noTick = {
      ...failed,
      cron: { ...failed.cron, inputs: { ...failed.cron.inputs, lastTickAt: undefined } },
    };
    expect(sparseQuiet(noTick.cron, noTick.now)).toBe(false);
  });
});

describe('the busy drain', () => {
  it('reads what this spell refreshed of it and what waits, while the spell is live', () => {
    const p = drainProgressOf(HEAD_BUSY);
    expect(p).toMatchObject({ done: 30, total: 312, floor: false, words: '30 of 312 refreshed' });
    expect(p?.percent).toBeCloseTo((100 * 30) / 312);
  });

  it('is nothing while nothing waits, no spell, or the spell went quiet', () => {
    expect(drainProgressOf(undefined)).toBeNull();
    expect(drainProgressOf(HEAD_QUIET)).toBeNull();
    expect(drainProgressOf({ ...HEAD_BUSY, drainSpell: null })).toBeNull();
    // Went quiet by the answer's own clock: its newest run eleven minutes before it.
    const spell = HEAD_BUSY.drainSpell as NonNullable<ListsHeadRead['drainSpell']>;
    expect(drainProgressOf({ ...HEAD_BUSY, answeredAt: spell.lastAt + 11 * 60_000 })).toBeNull();
  });

  it('is live by the answer’s clock, however far the page’s runs ahead of it', () => {
    // The read clock floors to ten minutes and the paced read rests ten more: the browser's clock
    // can be twenty minutes past the newest run of a spell still draining.
    const spell = HEAD_BUSY.drainSpell as NonNullable<ListsHeadRead['drainSpell']>;
    expect(HEAD_BUSY.answeredAt).toBeGreaterThanOrEqual(spell.lastAt);
    expect(drainProgressOf(HEAD_BUSY)).not.toBeNull();
    const later = stateOf(DRAIN, BUSY_SUMMARY);
    const stats = statsOf(
      DRAIN,
      { ...later, now: spell.lastAt + 20 * 60_000 },
      {
        ...READS,
        head: HEAD_BUSY,
      },
    );
    expect(keysOf(stats)).toEqual(['waiting', 'pace', 'failed']);
  });

  it('reads a floor past a cap, and draws no fill against a total it doesn’t know', () => {
    const p = drainProgressOf({ ...HEAD_CAPPED, drainSpell: HEAD_BUSY.drainSpell });
    expect(p?.floor).toBe(true);
    expect(p?.words).toBe('At least 30 of 530+ refreshed');
    expect(p?.percent).toBeNull();
    // Only the spell's sums short: the total is a floor too, the fill (understated) still drawn.
    const short = drainProgressOf({
      ...HEAD_BUSY,
      drainSpell: {
        ...(HEAD_BUSY.drainSpell as NonNullable<ListsHeadRead['drainSpell']>),
        capped: true,
      },
    });
    expect(short?.floor).toBe(true);
    expect(short?.percent).toBeCloseTo((100 * 30) / 312);
  });

  it('done + waiting is always the total, and the percent stays in [0, 100]', () => {
    fc.assert(
      fc.property(
        fc.nat(10_000),
        fc.integer({ min: 1, max: 500 }),
        fc.boolean(),
        (done, waiting, capped) => {
          const head: ListsHeadRead = {
            ...HEAD_BUSY,
            queue: { ...HEAD_BUSY.queue, waiting: { count: waiting, capped } },
            drainSpell: {
              ...(HEAD_BUSY.drainSpell as NonNullable<ListsHeadRead['drainSpell']>),
              refreshed: done,
            },
          };
          const p = drainProgressOf(head);
          expect(p).not.toBeNull();
          if (p === null) return;
          expect(p.total).toBe(done + waiting);
          if (capped) expect(p.percent).toBeNull();
          else {
            expect(p.percent).toBeGreaterThanOrEqual(0);
            expect(p.percent).toBeLessThanOrEqual(100);
          }
          expect(p.floor).toBe(capped);
        },
      ),
    );
  });

  it('minutes left at ten a minute', () => {
    expect(minutesLeftWords({ count: 282, capped: false })).toBe('About 29 minutes left');
    expect(minutesLeftWords({ count: 7, capped: false })).toBe('About 1 minute left');
    // Past the queue's count cap (500, as the server sends it): a floor, never an estimate.
    expect(minutesLeftWords({ count: 500, capped: true })).toBe('At least 50 minutes left');
    expect(minutesLeftWords({ count: 499, capped: false })).toBe('About 50 minutes left');
  });

  it('capped words', () => {
    expect(cappedWords({ count: 1234, capped: false })).toBe('1,234');
    expect(cappedWords({ count: 500, capped: true })).toBe('500+');
  });
});

describe('the season', () => {
  it('turns on 1 July UTC', () => {
    expect(inJuly(NOW)).toBe(false);
    expect(inJuly(Date.UTC(2027, 6, 1))).toBe(true);
    expect(inJuly(Date.UTC(2027, 6, 31, 23, 59))).toBe(true);
    expect(inJuly(Date.UTC(2027, 7, 1))).toBe(false);
    expect(nextTurnAt(NOW)).toBe(Date.UTC(2027, 6, 1));
    expect(nextTurnAt(Date.UTC(2027, 5, 30))).toBe(Date.UTC(2027, 6, 1));
    expect(nextTurnAt(Date.UTC(2027, 6, 2))).toBe(Date.UTC(2028, 6, 1));
  });

  it('the next turn is always after now, within a year', () => {
    fc.assert(
      fc.property(fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2040, 0, 1) }), (now) => {
        const t = nextTurnAt(now);
        expect(t).toBeGreaterThan(now);
        expect(t - now).toBeLessThanOrEqual(366 * 86_400_000);
        expect(new Date(t).getUTCMonth()).toBe(6);
        expect(new Date(t).getUTCDate()).toBe(1);
      }),
    );
  });
});

describe('the detail’s stats', () => {
  it('the drain, quiet: Waiting and Last busy', () => {
    const stats = statsOf(DRAIN, stateOf(DRAIN), READS);
    expect(keysOf(stats)).toEqual(['waiting', 'lastBusy']);
    expect(statOf(stats, 'waiting')).toMatchObject({
      value: '0',
      unit: 'bodies',
      sub: 'Nothing queued',
    });
    expect(statOf(stats, 'lastBusy')).toMatchObject({ value: '11:44' });
    expect(statOf(stats, 'lastBusy').sub).toMatch(/29 refreshed$/);
  });

  it('the drain, busy: Waiting, Pace and Failed', () => {
    const stats = statsOf(DRAIN, stateOf(DRAIN, BUSY_SUMMARY), { ...READS, head: HEAD_BUSY });
    expect(keysOf(stats)).toEqual(['waiting', 'pace', 'failed']);
    expect(statOf(stats, 'waiting').sub).toMatch(/^Oldest queued/);
    expect(statOf(stats, 'pace')).toMatchObject({
      value: '10',
      unit: 'a minute',
      sub: 'About 29 minutes left',
    });
    expect(statOf(stats, 'failed')).toMatchObject({ value: '0', sub: 'None this drain' });
    const failing = statsOf(DRAIN, stateOf(DRAIN, BUSY_SUMMARY), {
      ...READS,
      head: {
        ...HEAD_BUSY,
        drainSpell: {
          ...(HEAD_BUSY.drainSpell as NonNullable<ListsHeadRead['drainSpell']>),
          failed: 2,
        },
      },
    });
    expect(statOf(failing, 'failed')).toMatchObject({
      value: '2',
      tone: 'warn',
      sub: '2 this drain',
    });
  });

  it('the drain, busy past the spell’s read: Failed is that hour’s, never the drain’s', () => {
    const spell = HEAD_BUSY.drainSpell as NonNullable<ListsHeadRead['drainSpell']>;
    const at = stateOf(DRAIN, BUSY_SUMMARY);
    const none = statsOf(DRAIN, at, {
      ...READS,
      head: { ...HEAD_BUSY, drainSpell: { ...spell, capped: true } },
    });
    expect(statOf(none, 'failed')).toMatchObject({
      value: '0',
      sub: 'None in its last hour of runs',
    });
    const two = statsOf(DRAIN, at, {
      ...READS,
      head: { ...HEAD_BUSY, drainSpell: { ...spell, capped: true, failed: 2 } },
    });
    expect(statOf(two, 'failed')).toMatchObject({
      value: '2+',
      unit: 'bodies',
      sub: '2 in its last hour of runs',
      tone: 'warn',
    });
  });

  it('the drain, past the queue’s cap: Pace says at least', () => {
    const at = stateOf(DRAIN, BUSY_SUMMARY);
    const head = { ...HEAD_CAPPED, drainSpell: HEAD_BUSY.drainSpell };
    expect(statOf(statsOf(DRAIN, at, { ...READS, head }), 'pace').sub).toBe(
      'At least 50 minutes left',
    );
    expect(statOf(headStatsOf(head, [], NOW, ZONE), 'queue').sub).toBe('At least 50 minutes left');
  });

  it('the drain, parked: Parked in red and the daily retry’s next run', () => {
    const at = stateOf(DRAIN, PARKED_SUMMARY);
    const stats = statsOf(DRAIN, at, { ...READS, head: HEAD_PARKED, parked: PARKED_THREE });
    expect(keysOf(stats)).toEqual(['waiting', 'parked', 'dailyRetry', 'lastBusy']);
    expect(statOf(stats, 'parked')).toMatchObject({ value: '3', unit: 'bodies', tone: 'bad' });
    expect(statOf(stats, 'parked').sub).toMatch(/^Out of tries since/);
    // The oldest re-stamped by the daily retry: its row reads Earlier, and so does Parked.
    const [first, ...rest] = PARKED_THREE.rows as [ParkedRow, ...ParkedRow[]];
    const retried = { ...PARKED_THREE, rows: [{ ...first, dailyTries: 1 }, ...rest] };
    const earlier = statsOf(DRAIN, at, { ...READS, head: HEAD_PARKED, parked: retried });
    expect(statOf(earlier, 'parked').sub).toMatch(/^Out of tries earlier · retried /);
    expect(parkedRowsOf(retried, NOW, ZONE)[0]?.parkedAt).toBe(L.EARLIER);
    expect(statOf(stats, 'dailyRetry').value).toMatch(/^Next .*05:50/);
    const unknown = statsOf(DRAIN, at, { head: HEAD_PARKED, parked: undefined, dailyRetry: null });
    expect(statOf(unknown, 'parked').sub).toBeUndefined();
    expect(statOf(unknown, 'dailyRetry')).toMatchObject({ value: '—', tone: 'dim' });
  });

  it('the drain draws nothing of its own while the head isn’t in', () => {
    expect(statsOf(DRAIN, stateOf(DRAIN), { ...READS, head: undefined })).toEqual([]);
  });

  it('the season turn outside July: Last turned and Next turn on a named UTC day', () => {
    const at = stateOf(SEASON);
    const stats = statsOf(SEASON, { ...at, cron: { ...at.cron, lastRun: null } }, READS);
    expect(statOf(stats, 'lastTurned')).toMatchObject({ value: 'Not yet', tone: 'dim' });
    expect(statOf(stats, 'nextTurn').value).toBe('Thu 1 July');
    const turned = statsOf(
      SEASON,
      {
        ...at,
        cron: { ...at.cron, lastRun: { startedAt: Date.UTC(2026, 6, 1, 0, 0), outcome: 'ok' } },
      },
      READS,
    );
    expect(statOf(turned, 'lastTurned').sub).toBe('20:00');
  });

  it('the season turn in July: what it re-counted and closed this July', () => {
    const at = stateOf(SEASON);
    const july = {
      ...at,
      now: Date.UTC(2027, 6, 2, 12),
      month: { worked: 3, runs: 3, counts: { refreshed: 30, closed: 2 }, floor: false },
    };
    const stats = statsOf(SEASON, july, READS);
    expect(keysOf(stats)).toEqual(['recounted', 'closed']);
    expect(statOf(stats, 'recounted').value).toBe('30');
    expect(statOf(stats, 'closed').value).toBe('2');
    expect(statsOf(SEASON, { ...july, counted: false }, READS)).toEqual([]);
  });

  it('on 31 July the 30-day totals miss 1 July: this July’s say at least', () => {
    const at = stateOf(SEASON);
    const month = { worked: 3, runs: 3, counts: { refreshed: 30, closed: 2 }, floor: false };
    const thirtieth = statsOf(SEASON, { ...at, now: Date.UTC(2027, 6, 30, 12), month }, READS);
    expect(statOf(thirtieth, 'recounted').value).toBe('30');
    const last = statsOf(SEASON, { ...at, now: Date.UTC(2027, 6, 31, 12), month }, READS);
    expect(statOf(last, 'recounted').value).toBe('at least 30');
    expect(statOf(last, 'closed').value).toBe('at least 2');
  });

  it('the library drift: its lap; no rows yet when the library is empty', () => {
    const at = stateOf(LIBRARY);
    expect(statOf(statsOf(LIBRARY, at, READS), 'lap')).toMatchObject({
      value: '3½ days',
      unit: 'a lap',
    });
    const empty = { ...HEAD_QUIET, library: { bodies: 0, oldestRefreshedAt: null } };
    expect(statOf(statsOf(LIBRARY, at, { ...READS, head: empty }), 'lap')).toMatchObject({
      value: 'No rows yet',
      tone: 'dim',
    });
    expect(statsOf(LIBRARY, at, { ...READS, head: undefined })).toEqual([]);
  });

  it('the Corpus tasks drift: its lap by part, done, or not started', () => {
    const at = stateOf(CORPUS);
    expect(statOf(statsOf(CORPUS, at, READS), 'lap')).toMatchObject({
      value: '5 of 13',
      unit: 'parts',
    });
    const done = {
      ...HEAD_QUIET,
      corpusLap: { part: 13, parts: 13, startedAt: NOW - 86_400_000, done: true },
    };
    expect(statOf(statsOf(CORPUS, at, { ...READS, head: done }), 'lap').value).toBe('Lap done');
    const none = { ...HEAD_QUIET, corpusLap: null };
    expect(statOf(statsOf(CORPUS, at, { ...READS, head: none }), 'lap')).toMatchObject({
      value: 'Not started',
      tone: 'dim',
    });
  });

  it('the Inbox drift retrying its own failures reads amber Still failing, never parked', () => {
    const at = stateOf(INBOX, RETRYING_SUMMARY);
    expect(at.verdict.word).not.toBe('parked');
    const stats = statsOf(INBOX, at, READS);
    expect(statOf(stats, 'failing')).toMatchObject({
      label: 'Still failing',
      value: '2',
      tone: 'warn',
    });
    expect(statOf(stats, 'failing').sub).toMatch(/^Tries again next lap · since/);
    const noSince = statsOf(INBOX, { ...at, failingSince: null }, READS);
    expect(statOf(noSince, 'failing').sub).toBe('Tries again next lap');
    expect(statsOf(INBOX, stateOf(INBOX), READS)).toEqual([]);
  });
});

describe('the head', () => {
  it('quiet: the queue, parked, the library lap, drift found and the Corpus lap', () => {
    const stats = headStatsOf(HEAD_QUIET, statesOf(), NOW, ZONE);
    expect(keysOf(stats)).toEqual(['queue', 'parked', 'drift', 'found', 'lap']);
    expect(statOf(stats, 'queue')).toMatchObject({ value: '0', sub: 'Drains 10 a minute' });
    expect(statOf(stats, 'parked').tone).toBeUndefined();
    expect(statOf(stats, 'drift')).toMatchObject({ value: '3½ days' });
    expect(statOf(stats, 'found')).toMatchObject({
      value: '1',
      unit: 'row',
      sub: '1 Inbox item · 0 Corpus tasks · 0 library',
    });
  });

  it('busy, parked and capped', () => {
    expect(statOf(headStatsOf(HEAD_BUSY, statesOf(), NOW, ZONE), 'queue').sub).toBe(
      'About 29 minutes left',
    );
    expect(statOf(headStatsOf(HEAD_PARKED, statesOf(), NOW, ZONE), 'parked')).toMatchObject({
      value: '3',
      tone: 'bad',
    });
    const capped = headStatsOf(HEAD_CAPPED, statesOf(), NOW, ZONE);
    expect(statOf(capped, 'queue')).toMatchObject({ value: '500+', unit: 'bodies' });
  });

  it('drift found counts today’s fixes too, and reads a floor for an uncounted day', () => {
    const today = headStatsOf(
      HEAD_DRIFT,
      statesOf(LISTS_SUMMARY, LISTS_DAYS, DRIFT_TODAY),
      NOW,
      ZONE,
    );
    expect(statOf(today, 'found')).toMatchObject({
      value: '4',
      unit: 'rows',
      sub: '3 Corpus tasks · 1 Inbox item · 0 library',
    });
    const floor = headStatsOf(HEAD_QUIET, statesOf(LISTS_SUMMARY, UNRECORDED_DAYS), NOW, ZONE);
    expect(statOf(floor, 'found').value).toMatch(/^at least/i);
    expect(statOf(floor, 'found').sub).toMatch(/at least/i);
  });

  it('every number no read gave is —, never zero', () => {
    const stats = headStatsOf(undefined, statesOf(LISTS_SUMMARY, null, null), NOW, ZONE);
    expect(keysOf(stats)).toEqual(['queue', 'parked', 'drift', 'found', 'lap']);
    for (const s of stats) expect(s).toMatchObject({ value: '—', tone: 'dim' });
    const missing = headStatsOf(HEAD_QUIET, [], NOW, ZONE);
    expect(statOf(missing, 'found').value).toBe('—');
  });

  it('drift found is the sum of its three parts, in its sub-line', () => {
    const base = statesOf();
    fc.assert(
      fc.property(fc.nat(1000), fc.nat(1000), fc.nat(1000), (inbox, corpus, library) => {
        const by: Partial<Record<ListsJob, number>> = {
          [INBOX]: inbox,
          [CORPUS]: corpus,
          [LIBRARY]: library,
        };
        const crons = base.map((c) => ({
          ...c,
          month: { ...c.month, counts: { fixed: by[c.job] ?? 0 }, floor: false },
        }));
        const found = statOf(headStatsOf(HEAD_QUIET, crons, NOW, ZONE), 'found');
        expect(found.value).toBe((inbox + corpus + library).toLocaleString('en-US'));
        const parts = (found.sub ?? '').split(' · ');
        const n = (kind: RegExp) => {
          const part = parts.find((p) => kind.test(p)) ?? '';
          return Number(part.replace(/[^\d]/g, ''));
        };
        expect(n(/Inbox/)).toBe(inbox);
        expect(n(/Corpus/)).toBe(corpus);
        expect(n(/library/)).toBe(library);
        // Biggest first.
        const ns = parts.map((p) => Number(p.replace(/[^\d]/g, '')));
        expect(ns).toEqual([...ns].sort((a, b) => b - a));
      }),
    );
  });
});

describe('the library lap', () => {
  it('reads whole and half days', () => {
    const day = 86_400_000;
    const lap = (ms: number) =>
      libraryLapOf({ ...HEAD_QUIET, library: { bodies: 1, oldestRefreshedAt: NOW - ms } }, NOW);
    expect(lap(0)).toBe('Under a day');
    expect(lap(day)).toBe('1 day');
    expect(lap(1.5 * day)).toBe('1½ days');
    expect(lap(2.8 * day)).toBe('3 days');
    expect(lap(-day)).toBe('Under a day');
  });
});

describe('parked bodies', () => {
  it('the note leads with the first ones listed only when the list is shorter than the count', () => {
    expect(parkedNoteOf(3, { count: 3 })).toBe(L.PARKED_NOTE);
    // At the cap the list is full: the count's *20+* says the rest.
    expect(parkedNoteOf(20, { count: 20 })).toBe(L.PARKED_NOTE);
    expect(parkedNoteOf(3, { count: 7 })).toBe(
      `The first 3 parked, oldest first. ${L.PARKED_NOTE}`,
    );
  });

  it('named from the library, never a body document; Not listed yet otherwise', () => {
    const rows = parkedRowsOf(PARKED_THREE, NOW, ZONE);
    expect(rows.map((r) => r.item)).toEqual(['Lake Champlain', 'Squam Lake', 'Not listed yet']);
    expect(rows[0]?.itemSub).toMatch(/^Rows from (?!before)/);
    expect(rows[2]?.itemSub).toBe('No rows yet');
  });

  it('rows the drift repair refreshed since it parked: from before its parking', () => {
    const [first] = PARKED_THREE.rows as [ParkedRow];
    const read = { ...PARKED_THREE, rows: [{ ...first, rowsBefore: true }] };
    expect(parkedRowsOf(read, NOW, ZONE)[0]?.itemSub).toMatch(/^Rows from before /);
  });

  it('tries cap at the drain’s, errors read plainly, and a retried body parked Earlier', () => {
    const [first, , last] = parkedRowsOf(PARKED_THREE, NOW, ZONE);
    expect(first?.tries).toBe(last?.tries);
    expect(first?.error?.cls).toBe('OverBudget');
    expect(first?.error?.line.length).toBeGreaterThan(0);
    expect(first?.retry.what).toBeUndefined();
    expect(first?.parkedAt).not.toBe('Earlier');
    expect(last?.parkedAt).toBe('Earlier');
    expect(last?.retry.what).toBeDefined();
    const noError = parkedRowsOf(
      { ...PARKED_THREE, rows: [{ ...PARKED_ROW, lastErrorClass: null }] },
      NOW,
    );
    expect(noError[0]?.error).toBeNull();
  });

  it('twenty at most, each keyed by its body', () => {
    const rows = parkedRowsOf(PARKED_MANY, NOW, ZONE);
    expect(rows).toHaveLength(20);
    expect(new Set(rows.map((r) => r.key)).size).toBe(20);
  });
});

describe('what was out of step', () => {
  it('one row a kind, in the board’s order, with the newest find’s time', () => {
    const found = outOfStepOf(HEAD_DRIFT);
    expect(found?.rows.map((r) => r.n)).toEqual([1, 1, 1, 0, 0]);
    expect(found?.rows.every((r) => r.label !== r.key)).toBe(true);
    expect(outOfStepOf(HEAD_QUIET)).toBeNull();
    expect(outOfStepOf(undefined)).toBeNull();
  });
});

describe('the words', () => {
  it('lap days', () => {
    expect(L.lapDaysWords(3.5 * 86_400_000)).toBe('3½ days');
  });

  it('never speak of the ice, dollars, or decision numbers', () => {
    const all = Object.values(L)
      .flatMap((v) =>
        typeof v === 'string' ? [v] : typeof v === 'object' ? JSON.stringify(v) : [],
      )
      .join(' ');
    expect(all).not.toMatch(/\b(safe|skateable|good to go)\b/i);
    expect(all).not.toMatch(/\$|\bD\d+\b|§/);
    for (const r of Object.values(L.scheduleOnlyReason('05:50'))) {
      expect(r).not.toMatch(/\b(safe|skateable)\b/i);
    }
  });
});
