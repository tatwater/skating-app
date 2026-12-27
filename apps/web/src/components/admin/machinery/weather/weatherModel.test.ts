import {
  CHAIN_QUIET_MS,
  CRON_KILLED_AFTER_MS,
  fahrenheitToCelsius,
  healthVerdict,
  meterRunRefusal,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { LOWS_BOARD } from '../../season/sentinelLowsFixtures';
import { causeWords } from '../crons';
import { limitTone, meterLimitFacts, meterMonthUnits } from '../ledgerLimits';
import { runRefusal } from './WeatherActions';
import {
  APPEND_CRON,
  at,
  BAY_CRON,
  DEC_9,
  DEFERRED_PAGE,
  FAILURES_PAGE,
  HAZARD_CRON,
  METER_HISTORY,
  METER_TODAY,
  NORMAL_PAGE,
  NOTHING_PAGE,
  NOW,
  NWS_CRON,
  QUIET_PAGE,
  REPAIR_CRON,
  RUNNING_PAGE,
  SHUT_PAGE,
  STOPPED_PAGE,
  WALK_CRON,
  WATCH_CRON,
  weatherCron,
  weatherRun,
  ZONE,
} from './weatherFixtures';
import {
  archiveFacts,
  assistLine,
  BAY_APPEND,
  COUNT_LABELS,
  chainOpen,
  countOf,
  cronLabel,
  cronOf,
  deadChainOf,
  detailStateWords,
  detailStats,
  FAILING_SHOWN_PER_JOB,
  FILTER_APPEND,
  lakeDayWords,
  meterFacts,
  NWS,
  orderCrons,
  REPAIR,
  RUN_COLUMNS,
  rowFact,
  rowSubLine,
  rowWhen,
  runHeadline,
  runOf,
  scheduleLine,
  selectedCron,
  sentinelFacts,
  shortSiteName,
  WALK,
  WATCH,
  type WeatherPageView,
  weatherLaneTailFromPage,
  weatherLaneTailOf,
  weatherReading,
  weatherTailState,
  weatherWorkOf,
  weightedOf,
} from './weatherModel';
import { alertsSub } from './weatherWords';

const MIN = 60_000;
const cron = (page: WeatherPageView, job: Parameters<typeof cronOf>[1]) => {
  const c = cronOf(page, job);
  if (c === undefined) throw new Error(`no ${job}`);
  return c;
};
const NO_LOWS = { kind: 'none' } as const;

describe('a run’s counts', () => {
  test('absent reads as 0, and the weight is stored ×10', () => {
    const run = APPEND_CRON.lastRun;
    expect(countOf(run, 'cellsStored')).toBe(3_043);
    expect(countOf(run, 'nothing')).toBe(0);
    expect(countOf(null, 'cells')).toBe(0);
    expect(weightedOf(run)).toBeCloseTo(3_651.6);
  });

  test('the detail draws the open chain over the last run', () => {
    const c = cron(RUNNING_PAGE, FILTER_APPEND);
    expect(runOf(c)?.id).toBe('append-open');
    expect(chainOpen(runOf(c))).toBe(true);
    expect(runOf(NWS_CRON)?.id).toBe('nws-1146');
    expect(chainOpen(null)).toBe(false);
  });
});

describe('a cron’s state on the viewer’s clock', () => {
  test('the heartbeat alone: on time', () => {
    const r = weatherReading(APPEND_CRON, NOW);
    expect(r).toMatchObject({ state: 'ok', tone: 'quiet', chain: null, at: at(2, 0) });
    expect(r.nextAt).toBe(at(2, 0) + 24 * 60 * MIN);
  });

  test('an open chain reads running, then late, then cut off and retrying — the heartbeat says ok throughout', () => {
    expect(weatherReading(cron(RUNNING_PAGE, FILTER_APPEND), NOW)).toMatchObject({
      state: 'running',
      chain: 'running',
      tone: 'live',
    });
    expect(weatherReading(cron(QUIET_PAGE, FILTER_APPEND), NOW)).toMatchObject({
      state: 'late',
      chain: 'quiet',
      tone: 'warn',
    });
    // A chain past the action limit is a run cut off: its job tries again on its own (Ma93).
    expect(weatherReading(cron(STOPPED_PAGE, FILTER_APPEND), NOW)).toMatchObject({
      state: 'retrying',
      chain: 'stopped',
      tone: 'warn',
    });
  });

  test('a closed chain says nothing the heartbeat doesn’t', () => {
    const c = cron(RUNNING_PAGE, FILTER_APPEND);
    const closed = {
      ...c,
      openRun: {
        ...(c.openRun as NonNullable<typeof c.openRun>),
        chain: {
          ...(c.openRun?.chain as NonNullable<NonNullable<typeof c.openRun>['chain']>),
          open: 0,
        },
      },
    };
    expect(weatherReading(closed, NOW).chain).toBeNull();
  });

  test('no tick: not recorded yet, hollow', () => {
    const r = weatherReading(cron(NOTHING_PAGE, NWS), NOW);
    expect(r).toMatchObject({ state: 'notRecorded', tone: 'hollow', at: null });
    expect(rowWhen(r, NOW)).toBe('Not recorded yet');
  });

  test('the chain’s state moves with the clock alone, monotone (core’s rule, re-read)', () => {
    const rank = { running: 0, late: 1, retrying: 2 } as const;
    const c = cron(RUNNING_PAGE, FILTER_APPEND);
    const from = c.openRun?.chain?.progressAt ?? 0;
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 * CRON_KILLED_AFTER_MS }),
        fc.integer({ min: 0, max: 2 * CRON_KILLED_AFTER_MS }),
        (a, b) => {
          const [early, late] = a <= b ? [a, b] : [b, a];
          const s1 = weatherReading(c, from + early).state as keyof typeof rank;
          const s2 = weatherReading(c, from + late).state as keyof typeof rank;
          return rank[s1] <= rank[s2];
        },
      ),
    );
    expect(weatherReading(c, from + CHAIN_QUIET_MS).state).toBe('running');
    expect(weatherReading(c, from + CHAIN_QUIET_MS + 1).state).toBe('late');
    expect(weatherReading(c, from + CRON_KILLED_AFTER_MS + 1).state).toBe('retrying');
  });
});

describe('the list’s order', () => {
  test('next due first on a normal day: the interval crons lead, by their last tick', () => {
    expect(orderCrons(NORMAL_PAGE.crons, NOW).map((o) => o.cron.job)).toEqual([
      NWS,
      'refresh hazard weather',
      FILTER_APPEND,
      BAY_APPEND,
      REPAIR,
      WATCH,
      WALK,
    ]);
  });

  test('anything cut off, quiet or running comes first', () => {
    expect(orderCrons(STOPPED_PAGE.crons, NOW)[0]?.cron.job).toBe(FILTER_APPEND);
    expect(orderCrons(QUIET_PAGE.crons, NOW)[0]?.cron.job).toBe(FILTER_APPEND);
    expect(orderCrons(RUNNING_PAGE.crons, NOW)[0]?.cron.job).toBe(FILTER_APPEND);
  });

  test('the URL’s cron is selected, else the most urgent', () => {
    expect(selectedCron(NORMAL_PAGE.crons, REPAIR, NOW)?.job).toBe(REPAIR);
    expect(selectedCron(NORMAL_PAGE.crons, undefined, NOW)?.job).toBe(NWS);
    expect(selectedCron([], undefined, NOW)).toBeNull();
  });
});

describe('times and days', () => {
  test('a lake day is drawn from its date, never shifted into the viewer’s zone', () => {
    // UTC midnight of 9 Dec: in New York that instant is still 8 Dec.
    expect(lakeDayWords(DEC_9)).toBe('Wed 9 Dec');
    expect(new Intl.DateTimeFormat('en-GB', { day: 'numeric', timeZone: ZONE }).format(DEC_9)).toBe(
      '8',
    );
  });

  test('a fixed-time cron: its cadence and next run in the viewer’s clock, its time with the zone its tooltip', () => {
    const r = weatherReading(APPEND_CRON, NOW);
    expect(scheduleLine(APPEND_CRON, r, ZONE)).toEqual({
      parts: ['Daily', 'next 02:00'],
      title: 'Runs at 02:00 EST',
    });
    const w = weatherReading(WALK_CRON, NOW);
    expect(scheduleLine(WALK_CRON, w, ZONE)).toEqual({
      parts: ['Weekly', 'next Sunday 00:00', 'and after each load'],
      title: 'Runs at Sunday 00:00 EST',
    });
  });

  test('a weekly cron whose weekday isn’t one: its time alone in the tooltip, and no made-up next day', () => {
    for (const dayOfWeek of [9, -1, 2.5]) {
      const odd = weatherCron(WALK, {
        schedule: { weekly: { dayOfWeek, hourUTC: 5, minuteUTC: 0 } },
      });
      expect(scheduleLine(odd, { at: null, nextAt: NOW + 3_600_000 }, ZONE, NOW)).toEqual({
        parts: ['Weekly', 'and after each load'],
        title: 'Runs at 00:00 EST',
      });
    }
  });

  test('with no next run known, the tooltip reads the time after now; with neither, none', () => {
    expect(scheduleLine(APPEND_CRON, { at: null, nextAt: null }, ZONE, NOW).title).toBe(
      'Runs at 02:00 EST',
    );
    expect(scheduleLine(APPEND_CRON, { at: null, nextAt: null }, 'Etc/GMT-14', NOW).title).toBe(
      'Runs at 21:00 GMT+14',
    );
    expect(scheduleLine(APPEND_CRON, { at: null, nextAt: null }, ZONE).title).toBeNull();
    // A summer next run reads in daylight time.
    const july = Date.UTC(2027, 6, 14, 7, 0);
    expect(scheduleLine(APPEND_CRON, { at: null, nextAt: july }, ZONE).title).toBe(
      'Runs at 03:00 EDT',
    );
  });

  test('an interval cron: its interval and its last tick, never a next-run time', () => {
    const r = weatherReading(NWS_CRON, NOW);
    expect(scheduleLine(NWS_CRON, r, ZONE)).toEqual({
      parts: ['Every 15 minutes', '14:01'],
      title: null,
    });
    expect(scheduleLine(HAZARD_CRON, weatherReading(HAZARD_CRON, NOW), ZONE).parts[0]).toBe(
      'Every hour',
    );
    const seconds = weatherCron(NWS, { schedule: { every: 90_000 } });
    expect(scheduleLine(seconds, { at: null, nextAt: null }).parts).toEqual(['Every 90 seconds']);
    // No weather cron is six-hourly; one that were would read as its six-hour cadence.
    const six = weatherCron(NWS, { schedule: { sixHourly: { hourUTC: 2, minuteUTC: 5 } } });
    expect(scheduleLine(six, { at: null, nextAt: null }).parts).toEqual(['Every 6 hours']);
  });
});

describe('a row', () => {
  test('each cron’s fact from its last run', () => {
    expect(rowFact(NWS_CRON, NORMAL_PAGE)).toBe('2 active');
    expect(rowFact(HAZARD_CRON, NORMAL_PAGE)).toBe('14 hazards refreshed');
    expect(rowFact(APPEND_CRON, NORMAL_PAGE)).toBe('3,043 cells stored');
    expect(rowFact(BAY_CRON, NORMAL_PAGE)).toBe('128 bays');
    expect(rowFact(REPAIR_CRON, NORMAL_PAGE)).toBe('1 gap open');
    expect(rowFact(WATCH_CRON, NORMAL_PAGE)).toBe('the sentinels’ lows');
    expect(rowFact(WALK_CRON, NORMAL_PAGE)).toBe('3,043 cells');
    expect(rowFact(cron(NOTHING_PAGE, FILTER_APPEND), NOTHING_PAGE)).toBeNull();
  });

  test('a running chain says its step; a quiet one when it last spoke; a cut-off one its last step', () => {
    const tail = (page: WeatherPageView) => {
      const c = cron(page, FILTER_APPEND);
      return rowSubLine(c, weatherReading(c, NOW), page, ZONE).tail;
    };
    expect(tail(RUNNING_PAGE)).toBe('step 9');
    expect(tail(QUIET_PAGE)).toBe('No word since 13:52');
    expect(tail(STOPPED_PAGE)).toBe('cut off once · it’ll try again on its own');
    expect(tail(NORMAL_PAGE)).toBe('3,043 cells stored');
  });

  test('a dead chain tells one story before and after the daily sweep closes it (Ma93)', () => {
    const open = cron(STOPPED_PAGE, FILTER_APPEND);
    const run = open.openRun as NonNullable<typeof open.openRun>;
    const swept = {
      ...open,
      openRun: null,
      lastRun: {
        ...run,
        outcome: 'killed' as const,
        chain: { ...(run.chain as NonNullable<typeof run.chain>), open: 0 },
      },
    };
    const page = {
      ...STOPPED_PAGE,
      crons: STOPPED_PAGE.crons.map((c) => (c.job === FILTER_APPEND ? swept : c)),
    };
    const before = weatherReading(open, NOW);
    const after = weatherReading(swept, NOW);
    expect(after.state).toBe(before.state);
    expect(deadChainOf(swept, after)?.id).toBe(run.id);
    expect(detailStateWords(swept, after, ZONE)).toBe(detailStateWords(open, before, ZONE));
    expect(rowSubLine(swept, after, page, ZONE).tail).toBe(
      rowSubLine(open, before, STOPPED_PAGE, ZONE).tail,
    );
    expect(assistLine(swept, after, page, NOW, ZONE)).toEqual(
      assistLine(open, before, STOPPED_PAGE, NOW, ZONE),
    );
    expect(archiveFacts(page, NOW, ZONE).sub).toBe(archiveFacts(STOPPED_PAGE, NOW, ZONE).sub);
    // A good tick since settles it: no dead chain is named any more.
    expect(deadChainOf(swept, { ...after, state: 'ok' })).toBeNull();
  });

  test('the third dead chain in a row: red, and its assist line says a person is needed', () => {
    const open = cron(STOPPED_PAGE, FILTER_APPEND);
    const red = { ...open, facts: { ...open.facts, chainFailStreak: 2 } };
    const page = {
      ...STOPPED_PAGE,
      crons: STOPPED_PAGE.crons.map((c) => (c.job === FILTER_APPEND ? red : c)),
    };
    const reading = weatherReading(red, NOW);
    expect(reading.state).toBe('cutOff');
    const line = assistLine(red, reading, page, NOW, ZONE);
    expect(line?.tone).toBe('bad');
    expect(line?.text).toContain('needs a person');
    expect(line?.text).not.toContain('tries again on its own');
    expect(rowSubLine(red, reading, page, ZONE).tail).toBe(
      'failed 3 times in a row, the last cut off · needs a person',
    );
  });

  test('a failure says whether it tries again on its own, in its tone', () => {
    const once = weatherCron(NWS, {
      schedule: { every: 15 * MIN },
      inputs: { lastTickAt: at(14, 1), lastOutcome: 'failed' },
      facts: { failStreak: 1, lastFailedAt: at(14, 1) },
    });
    const r = weatherReading(once, NOW);
    expect(r.state).toBe('retrying');
    expect(rowSubLine(once, r, NORMAL_PAGE, ZONE)).toMatchObject({
      tail: 'failed once · it’ll try again on its own',
      tailTone: 'warn',
    });
    expect(rowWhen(r, NOW)).toBe('Retrying');
    const thrice = { ...once, facts: { failStreak: 3, lastFailedAt: at(14, 1) } };
    const red = weatherReading(thrice, NOW);
    expect(red.state).toBe('failed');
    expect(rowSubLine(thrice, red, NORMAL_PAGE, ZONE)).toMatchObject({
      tail: 'failed 3 times in a row · needs a person',
      tailTone: 'bad',
    });
    expect(rowWhen(red, NOW)).toBe('Failed');
  });

  test('a cron’s failing work: still in its walk is retrying, parked needs a person', () => {
    const repair = cron(FAILURES_PAGE, REPAIR);
    const nws = cron(FAILURES_PAGE, NWS);
    const failing = FAILURES_PAGE.failing;
    expect(weatherWorkOf(REPAIR, failing)).toMatchObject({ parked: 0 });
    expect(weatherWorkOf(REPAIR, failing).failing).toBeGreaterThan(0);
    expect(weatherWorkOf(FILTER_APPEND, failing)).toEqual({ parked: 0, failing: 0 });
    expect(weatherWorkOf(REPAIR, undefined)).toEqual({ parked: 0, failing: 0 });
    const r = weatherReading(repair, NOW, failing);
    expect(r.state).toBe('retrying');
    expect(rowSubLine(repair, r, FAILURES_PAGE, ZONE).tail).toMatch(
      /^\d+ still failing · it’ll try them again on its own$/,
    );
    expect(weatherReading(nws, NOW, failing).state).toBe('retrying');
    // Without the failing work (a caller that doesn't pass it), the heartbeat alone decides.
    expect(weatherReading(repair, NOW).state).not.toBe('retrying');
    // A key the server marks parked: red.
    const parkedRows = failing.map((row) => ({ ...row, parked: true }));
    expect(weatherReading(repair, NOW, parkedRows).state).toBe('parked');
    // The read lists at most 20 a job: 20 is a floor.
    const many = Array.from({ length: FAILING_SHOWN_PER_JOB }, (_, i) => ({
      ...(failing[0] as (typeof failing)[number]),
      job: 'weatherGaps' as const,
      key: `c:${i}`,
    }));
    expect(weatherWorkOf(REPAIR, many)).toEqual({ parked: 0, failing: 20, capped: true });
    expect(orderCrons(FAILURES_PAGE.crons, NOW, failing).map((o) => o.reading.state)).toContain(
      'retrying',
    );
  });

  test('the server’s own count of a cron’s work wins over the page’s newest keys', () => {
    const repair = cron(FAILURES_PAGE, REPAIR);
    const failing = FAILURES_PAGE.failing;
    // The newest twenty keys all still failing, a parked one older than them: the page's list
    // can't see it, the server's count (as the lane's and Health's) does.
    const counted = {
      ...repair,
      work: { failing: 20, parked: 1, capped: true, failingSince: null },
    };
    expect(weatherReading(counted, NOW, failing)).toMatchObject({
      state: 'parked',
      work: { parked: 1, capped: true },
    });
    // The read stopped at the failing count, not the parked one: one parked, exactly.
    expect(rowSubLine(counted, weatherReading(counted, NOW), FAILURES_PAGE, ZONE).tail).toBe(
      '1 parked · out of tries, needs a person',
    );
    const both = { ...repair, work: { failing: 20, parked: 20, capped: true, failingSince: null } };
    expect(rowSubLine(both, weatherReading(both, NOW), FAILURES_PAGE, ZONE).tail).toBe(
      '20+ parked · out of tries, needs a person',
    );
    // A counted zero is zero, whatever the list holds.
    const none = { ...repair, work: { failing: 0, parked: 0, capped: false, failingSince: null } };
    expect(weatherReading(none, NOW, failing).work).toEqual({
      failing: 0,
      parked: 0,
      capped: false,
      failingSince: null,
    });
  });

  test('on time, the right slot is the last run’s age', () => {
    expect(rowWhen(weatherReading(NWS_CRON, NOW), NOW)).toBe('11 min');
  });
});

describe('the detail', () => {
  test('its state never says retrying: a step, a quiet, a stop', () => {
    const words = (page: WeatherPageView) => {
      const c = cron(page, FILTER_APPEND);
      return detailStateWords(c, weatherReading(c, NOW), ZONE);
    };
    expect(words(RUNNING_PAGE)).toBe('Running · step 9');
    expect(words(QUIET_PAGE)).toBe('No word since 13:52');
    expect(words(STOPPED_PAGE)).toBe('Cut off after step 31');
    expect(words(NORMAL_PAGE)).toBe('On time');
  });

  const stats = (page: WeatherPageView, job: Parameters<typeof cronOf>[1]) =>
    Object.fromEntries(
      detailStats(cron(page, job), page, causeWords, NO_LOWS, ZONE).map((s) => [s.key, s]),
    );

  test('the append: its run, cells stored of the registry, weighted calls, failures by cause', () => {
    const s = stats(FAILURES_PAGE, FILTER_APPEND);
    expect(s.run).toMatchObject({ label: 'Last run', value: '77', unit: 'steps' });
    expect(s.stored).toMatchObject({ value: '3,028 / 3,043', sub: 'Of the cells registered' });
    expect(s.weighted).toMatchObject({ value: '3,652', sub: 'This run · 3,043 requests' });
    expect(s.failed).toMatchObject({
      value: '15',
      tone: 'warn',
      sub: 'Timed out · Asked too often · 2 more',
    });
    const open = stats(RUNNING_PAGE, FILTER_APPEND);
    expect(open.run).toMatchObject({ label: 'This run', sub: 'Started 13:56 · Teagan' });
    expect(open.weighted?.sub).toMatch(/^This run so far/);
  });

  test('the registry size falls back to the page’s when the run doesn’t carry it', () => {
    const c = {
      ...APPEND_CRON,
      lastRun: {
        ...(APPEND_CRON.lastRun as NonNullable<typeof APPEND_CRON.lastRun>),
        counts: { cellsStored: 10 },
      },
    };
    const page = { ...NORMAL_PAGE, crons: [c] };
    expect(stats(page, FILTER_APPEND).stored?.value).toBe('10 / 3,043');
    const unknown = {
      ...page,
      registry: { ...page.registry, filter: { cells: null, completedAt: null } },
    };
    expect(stats(unknown, FILTER_APPEND).stored).toMatchObject({
      value: '10',
      sub: 'The registry isn’t counted yet',
    });
  });

  test('the bays: of the bays asked', () => {
    expect(stats(NORMAL_PAGE, BAY_APPEND).stored).toMatchObject({
      value: '128 / 128',
      unit: 'bays',
      sub: 'Of 128 bays asked',
    });
  });

  test('the repair: gaps, the oldest open day as the lake’s date, partial days', () => {
    const s = stats(NORMAL_PAGE, REPAIR);
    expect(s.gaps).toMatchObject({ value: '12', sub: '9 filled · 2 borrowed · 1 still missing' });
    expect(s.open).toMatchObject({ value: '1', tone: 'warn', sub: 'Oldest Wed 9 Dec' });
    expect(s.partial).toMatchObject({ value: '4', sub: '3 filled · 1 still partial' });
    expect(stats(DEFERRED_PAGE, REPAIR).partial?.sub).toBe(
      '24 filled · 1 still partial · 23 deferred · 48 left as they are',
    );
  });

  test('the walk: weekly or after a load, both tiers’ cells, pruned, failed writes', () => {
    const s = stats(NORMAL_PAGE, WALK);
    expect(s.walk).toMatchObject({ value: '00:00', sub: 'Took 4 m 12 · Weekly' });
    expect(s.cells?.value).toBe('3,043 · 9,120');
    const afterLoad = {
      ...WALK_CRON,
      lastRun: {
        ...(WALK_CRON.lastRun as NonNullable<typeof WALK_CRON.lastRun>),
        trigger: 'manual' as const,
      },
    };
    expect(stats({ ...NORMAL_PAGE, crons: [afterLoad] }, WALK).walk?.sub).toMatch(
      /After a corpus load$/,
    );
  });

  test('NWS: states answered, active alerts, the run’s changes', () => {
    const s = stats(FAILURES_PAGE, NWS);
    expect(s.states).toMatchObject({ value: '4 / 5', tone: 'warn', sub: '4 of 5 states · 14:01' });
    expect(s.active).toMatchObject({ value: '2', unit: 'active' });
    expect(s.failed).toMatchObject({ value: '1', sub: 'Their server had a problem' });
  });

  test('NWS: the states asked are the refreshed plus the failed, as the job counts them', () => {
    const nwsWith = (counts: Record<string, number>) => {
      const page = {
        ...FAILURES_PAGE,
        // The server can't tell the last tick's answer: the last run's counts are read.
        alerts: { ...FAILURES_PAGE.alerts, statesAnswered: null },
        crons: FAILURES_PAGE.crons.map((c) =>
          c.job === NWS && c.lastRun !== null ? { ...c, lastRun: { ...c.lastRun, counts } } : c,
        ),
      };
      return stats(page, NWS).states?.value;
    };
    expect(nwsWith({ states: 5, statesFailed: 0 })).toBe('5 / 5');
    expect(nwsWith({ states: 4, statesFailed: 1 })).toBe('4 / 5');
    // A full outage: none refreshed, five asked, never a negative count.
    expect(nwsWith({ states: 0, statesFailed: 5 })).toBe('0 / 5');
  });

  test('NWS: a quiet tick after a failing run reads every state answered (no row, no run)', () => {
    // FAILURES_PAGE's last run had 4 of 5; a later quiet tick had all five answer.
    const page = { ...FAILURES_PAGE, alerts: { ...FAILURES_PAGE.alerts, statesAnswered: 5 } };
    const s = stats(page, NWS);
    expect(s.states).toMatchObject({ value: '5 / 5', sub: '5 states · 14:01' });
    expect(s.states?.tone).not.toBe('warn');
    // Every state answered with no alerts at all: checked, zero active, never "Not fetched yet".
    const empty = {
      ...NORMAL_PAGE,
      alerts: { ...NORMAL_PAGE.alerts, active: 0, states: [], newestFetchedAt: null },
    };
    expect(stats(empty, NWS).states?.sub).toBe('5 states · 14:01');
    expect(stats(empty, NWS).active?.value).toBe('0');
    // Unknown answers: the time alone.
    expect(alertsSub(null, 5, '14:01')).toBe('14:01');
  });

  test('the watch: its last tick and the lows; no run of its own needed', () => {
    const lows = sentinelFacts(LOWS_BOARD, true);
    const s = Object.fromEntries(
      detailStats(WATCH_CRON, NORMAL_PAGE, causeWords, lows, ZONE).map((x) => [x.key, x]),
    );
    expect(s.tick?.value).toBe('06:30');
    expect(s.lows).toMatchObject({
      value: 'Clouds 31 · Eagle 33 · Kinsman 37',
      unit: '°F',
      sub: 'Overnight air lows · Mon 12 Oct · 3 of 3',
    });
  });

  test('a cron with no run reads a dash, dim', () => {
    const s = stats(NOTHING_PAGE, FILTER_APPEND);
    expect(s.run).toMatchObject({ value: '—', tone: 'dim', sub: 'No run recorded yet' });
  });
});

describe('the assist line', () => {
  const line = (page: WeatherPageView, job: Parameters<typeof cronOf>[1]) => {
    const c = cron(page, job);
    return assistLine(c, weatherReading(c, NOW), page, NOW, ZONE);
  };

  test('failed cells name the cause and the repair’s next run — never a retry', () => {
    expect(line(RUNNING_PAGE, FILTER_APPEND)).toEqual({
      text: '3 cells weren’t fetched (Open-Meteo didn’t answer in time). The gap repair at 05:00 asks for their missing hours again.',
      tone: 'warn',
    });
    expect(line(FAILURES_PAGE, FILTER_APPEND)?.text).toContain('for a few different reasons');
  });

  test('quiet and stopped chains say what they mean', () => {
    expect(line(QUIET_PAGE, FILTER_APPEND)?.text).toMatch(/^No word since 13:52, after step 9\./);
    expect(line(STOPPED_PAGE, FILTER_APPEND)).toMatchObject({ tone: 'warn' });
    expect(line(STOPPED_PAGE, FILTER_APPEND)?.text).toMatch(
      /^It was cut off after step 31 · 1,160 of 3,043 cells, and tries again on its own at its next run\. The rest of the registry wasn’t asked today\./,
    );
  });

  test('a stopped bay append counts bays, never against the filter registry', () => {
    const open = weatherRun(BAY_APPEND, 'bays-open', {
      startedAt: NOW - 50 * MIN,
      finishedAt: NOW - 50 * MIN,
      durationMs: null,
      chain: { open: 1, steps: 2, progressAt: NOW - 40 * MIN, lines: 4, linesDropped: 0 },
      counts: { pastDays: 3, cells: 80, cellsStored: 80 },
    });
    const page = {
      ...NORMAL_PAGE,
      crons: [{ ...BAY_CRON, lastRun: open, openRun: open }],
    };
    const text = line(page, BAY_APPEND)?.text ?? '';
    expect(text).toMatch(/^It was cut off after step 2 · 80 bays,/);
    expect(text).not.toContain('3,043');
    expect(text).not.toContain('cells.');
  });

  test('out of season, the archive says the season isn’t open', () => {
    expect(line(SHUT_PAGE, FILTER_APPEND)?.text).toBe(
      'The archive starts when the watch opens the season.',
    );
    expect(line(SHUT_PAGE, REPAIR)?.text).toBe(
      'The archive starts when the watch opens the season.',
    );
  });

  test('the walk and the watch say when they run', () => {
    expect(line(NORMAL_PAGE, WALK)?.text).toBe('It runs on Sundays and after each corpus load.');
    expect(line(NORMAL_PAGE, WATCH)?.text).toMatch(/^The season watch runs on its own/);
  });

  test('NWS names the NWS; deferred partial days are said', () => {
    expect(line(FAILURES_PAGE, NWS)?.text).toBe(
      '1 state didn’t answer (The NWS had a server error). Their alerts stay as last fetched until the next run, in 15 minutes.',
    );
    expect(line(DEFERRED_PAGE, REPAIR)?.text).toMatch(/^23 partial days were put off/);
  });

  test('a run that failed says its error; a clean run says nothing', () => {
    const failed = {
      ...NWS_CRON,
      lastRun: weatherRun(NWS, 'x', { outcome: 'failed', error: 'Too many reads' }),
    };
    expect(line({ ...NORMAL_PAGE, crons: [failed] }, NWS)).toEqual({
      text: 'The run failed: Too many reads',
      tone: 'bad',
    });
    expect(line(NORMAL_PAGE, NWS)).toBeNull();
    expect(line(NORMAL_PAGE, FILTER_APPEND)).toBeNull();
  });
});

describe('the head', () => {
  const DAY_LIMIT = [{ meter: 'open-meteo' as const, limitBase: 100_000, period: 'day' as const }];

  test('the meter: whole calls, against the typed day limit — amber from 70 %, red at it', () => {
    expect(meterFacts(METER_TODAY, METER_HISTORY, null, DAY_LIMIT)).toEqual({
      today: 4_118,
      yesterday: 4_410,
      peak: 4_521,
      history: true,
      due: null,
      limit: {
        kind: 'bar',
        meter: 'open-meteo',
        units: 10_000,
        period: 'day',
        value: 4_118,
        tone: 'default',
      },
      tone: 'default',
    });
    // A history that hasn't answered (or failed) draws no line, never "Yesterday not recorded".
    expect(meterFacts(METER_TODAY, undefined, null, DAY_LIMIT).history).toBe(false);
    expect(meterFacts({ ...METER_TODAY, weighted: 6_999 }, null, null, DAY_LIMIT).tone).toBe(
      'default',
    );
    expect(meterFacts({ ...METER_TODAY, weighted: 7_000 }, null, null, DAY_LIMIT).tone).toBe(
      'warn',
    );
    expect(meterFacts({ ...METER_TODAY, weighted: 10_000 }, null, null, DAY_LIMIT).tone).toBe(
      'bad',
    );
    expect(
      meterFacts(undefined, undefined, { weighted: 3_806.4, jobs: [FILTER_APPEND] }, DAY_LIMIT),
    ).toMatchObject({ today: null, yesterday: null, due: 3_806 });
    expect(meterFacts(null, null, { weighted: 0, jobs: [] }, DAY_LIMIT).due).toBeNull();
  });

  test('no typed limit: the count alone — no bar, no tone, whatever the count (no constant stands in)', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1e7, noNaN: true }), (weighted) => {
        const facts = meterFacts({ ...METER_TODAY, weighted }, null, null, []);
        expect(facts.limit).toEqual({ kind: 'none', meter: 'open-meteo' });
        expect(facts.tone).toBe('default');
      }),
    );
    // Another meter's limit is not Open-Meteo's.
    const ors = [{ meter: 'ors' as const, limitBase: 2_000, period: 'day' as const }];
    expect(meterFacts(METER_TODAY, null, null, ors).limit.kind).toBe('none');
    // Not held (loading, failed, withheld): nothing said of a limit at all.
    expect(meterFacts(METER_TODAY, null, null, undefined)).toMatchObject({
      limit: { kind: 'unread' },
      tone: 'default',
    });
  });

  test('each period measured against its own figure: day → today, month → the month so far, minute/hour → words', () => {
    const month = [
      { meter: 'open-meteo' as const, limitBase: 3_000_000, period: 'month' as const },
    ];
    expect(meterFacts(METER_TODAY, null, null, month, 250_000).limit).toEqual({
      kind: 'bar',
      meter: 'open-meteo',
      units: 300_000,
      period: 'month',
      value: 250_000,
      tone: 'warn',
    });
    // A month not rolled up yet: the limit in words, never measured against today's count.
    expect(meterFacts(METER_TODAY, null, null, month, null).limit.kind).toBe('words');
    for (const period of ['minute', 'hour'] as const) {
      const words = meterFacts({ ...METER_TODAY, weighted: 1e6 }, null, null, [
        { meter: 'open-meteo', limitBase: 6_000, period },
      ]);
      expect(words.limit).toEqual({ kind: 'words', meter: 'open-meteo', units: 600, period });
      expect(words.tone).toBe('default');
    }
  });

  test('the tone of a typed limit: red exactly at it, amber from 70 %', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1e9 }),
        fc.integer({ min: 0, max: 2e9 }),
        (units, v) => {
          const tone = limitTone(v, units);
          expect(tone).toBe(v >= units ? 'bad' : v >= units * 0.7 ? 'warn' : 'default');
        },
      ),
    );
  });

  test('a stored limit against the newest level (R2), and the month in its units', () => {
    const meters = [
      { meter: 'r2' as const, month: '2026-10', total: 2_400_000_000, peak: 0, peakDay: null },
    ];
    const gb = meterMonthUnits(meters, 'r2');
    expect(gb).toBe(2.4);
    expect(meterMonthUnits(meters, 'open-meteo')).toBeNull();
    expect(
      meterLimitFacts([{ meter: 'r2', limitBase: 10_000_000_000, period: 'stored' }], 'r2', {
        stored: gb,
      }),
    ).toMatchObject({ kind: 'bar', units: 10, value: 2.4, tone: 'default' });
  });

  test('the sentinels: last night’s low per site in °F, a gap a gap, hidden without the capability', () => {
    const lows = sentinelFacts(LOWS_BOARD, true);
    // The night the lows are for, never the watch's last tick (a failed tick moves it, not them).
    expect(lows).toMatchObject({ kind: 'value', had: 3, of: 3, night: LOWS_BOARD.lastDate });
    expect(lows).not.toHaveProperty('fetchedAt');
    if (lows.kind !== 'value') throw new Error('value');
    expect(lows.sites.map((s) => [s.short, s.f])).toEqual([
      ['Clouds', 31],
      ['Eagle', 33],
      ['Kinsman', 37],
    ]);
    const gap = {
      ...LOWS_BOARD,
      sentinels: LOWS_BOARD.sentinels.map((s, i) =>
        i === 0 ? { ...s, lows: [...s.lows.slice(0, -1), null] } : s,
      ),
    };
    const g = sentinelFacts(gap, true);
    expect(g.kind === 'value' && g.sites[0]?.f).toBeNull();
    expect(g.kind === 'value' && g.had).toBe(2);
    expect(sentinelFacts(LOWS_BOARD, false)).toEqual({ kind: 'hidden' });
    expect(sentinelFacts(null, true)).toEqual({ kind: 'none' });
    expect(fahrenheitToCelsius(31)).toBeLessThan(0);
  });

  test('a site’s short name is the word that names the place', () => {
    expect(shortSiteName('Upper Lake of the Clouds')).toBe('Clouds');
    expect(shortSiteName('Eagle Lake')).toBe('Eagle');
    expect(shortSiteName('Kinsman Pond')).toBe('Kinsman');
    expect(shortSiteName('Lake')).toBe('Lake');
  });

  test('the archive: yesterday’s cells of the registry, so far while running, the last append out of season', () => {
    expect(archiveFacts(NORMAL_PAGE, NOW, ZONE)).toEqual({
      kicker: 'Archive · yesterday',
      stored: 3_043,
      of: 3_043,
      running: false,
      sub: 'Append done · bays complete',
      tone: 'default',
    });
    expect(archiveFacts(RUNNING_PAGE, NOW, ZONE)).toMatchObject({
      stored: 1_160,
      running: true,
      sub: 'Append running · bays complete',
    });
    expect(archiveFacts(QUIET_PAGE, NOW, ZONE)).toMatchObject({ tone: 'warn' });
    expect(archiveFacts(STOPPED_PAGE, NOW, ZONE)).toMatchObject({
      tone: 'warn',
      sub: 'Append cut off · bays complete',
    });
    expect(archiveFacts(SHUT_PAGE, NOW, ZONE)).toMatchObject({
      kicker: 'Archive · last append',
      sub: 'Last appended Sun 12 Apr',
    });
    expect(archiveFacts(NOTHING_PAGE, NOW, ZONE)).toMatchObject({
      stored: null,
      sub: 'Nothing appended yet',
      tone: 'dim',
    });
  });
});

describe('the runs pane’s words', () => {
  test('every count key 8c-1 reports has a label; no column is the ×10 weight', () => {
    for (const k of [
      'registry',
      'pastDays',
      'cells',
      'cellsStored',
      'cellsFailed',
      'daysWritten',
      'calls',
      'fetchMs',
      'fetchMsMax',
      'digestFailed',
      'cellsChecked',
      'cellsUntouched',
      'holes',
      'filled',
      'borrowed',
      'stillMissing',
      'oldestOpenDay',
      'partialDays',
      'partialFilled',
      'partialStill',
      'partialDeferred',
      'partialLeft',
      'oldestPartialDay',
      'scanned',
      'cellsFilter',
      'cellsBrowse',
      'pruned',
      'writesFailed',
      'superseded',
      'states',
      'statesFailed',
      'active',
      'started',
      'ended',
      'swept',
      'zonesFetched',
      'zonesFailed',
      'refreshed',
      'skipped',
      'failed',
    ]) {
      expect(COUNT_LABELS[k], k).toBeTruthy();
    }
    for (const cols of Object.values(RUN_COLUMNS)) {
      expect(cols.map((c) => c.key)).not.toContain('weighted');
    }
  });

  test('a run’s headline, and a busy row’s own words', () => {
    expect(runHeadline(FILTER_APPEND, cron(FAILURES_PAGE, FILTER_APPEND).lastRun as never)).toBe(
      '3,028 cells stored · 15 failed',
    );
    // The bay append's runs say bays, as its row does.
    expect(runHeadline(BAY_APPEND, BAY_CRON.lastRun as never)).toBe('128 bays');
    expect(rowFact(BAY_CRON, NORMAL_PAGE)).toBe('128 bays');
    expect(runHeadline(REPAIR, REPAIR_CRON.lastRun as never)).toBe(
      '9 filled · 2 borrowed · 1 still missing',
    );
    expect(runHeadline(NWS, NWS_CRON.lastRun as never)).toBe('2 active');
    expect(runHeadline(WALK, WALK_CRON.lastRun as never)).toBe('3,043 cells');
    expect(runHeadline('refresh hazard weather', HAZARD_CRON.lastRun as never)).toBe(
      '14 hazards refreshed',
    );
    const busy = { outcome: 'ok', counts: null, detail: 'A run of this job is already going' };
    expect(runHeadline(FILTER_APPEND, busy)).toBe('A run of this job is already going');
    expect(runHeadline(FILTER_APPEND, { ...busy, outcome: 'failed' })).toBeNull();
    expect(cronLabel(NWS)).toBe('Refresh NWS alerts');
    expect(cronLabel('something else')).toBe('something else');
  });
});

describe('the lane', () => {
  test('the worst of the seven at the clock: a quiet chain is late, a stopped one retrying', () => {
    expect(weatherTailState(weatherLaneTailFromPage(NORMAL_PAGE), NOW)).toEqual({
      state: 'ok',
      at: at(14, 1),
    });
    expect(weatherTailState(weatherLaneTailFromPage(RUNNING_PAGE), NOW).state).toBe('running');
    expect(weatherTailState(weatherLaneTailFromPage(QUIET_PAGE), NOW).state).toBe('late');
    expect(weatherTailState(weatherLaneTailFromPage(STOPPED_PAGE), NOW).state).toBe('retrying');
    expect(weatherTailState(weatherLaneTailFromPage(NOTHING_PAGE), NOW).state).toBe('notRecorded');
    // The page's own tail carries its failing work: still-failing keys read retrying.
    expect(weatherTailState(weatherLaneTailFromPage(FAILURES_PAGE), NOW).state).toBe('retrying');
  });

  test('the gate shut reads off season, unless a cron is late, retrying or needs a person', () => {
    expect(weatherTailState(weatherLaneTailFromPage(SHUT_PAGE), NOW).state).toBe('seasonShut');
    const stopped = { ...weatherLaneTailFromPage(STOPPED_PAGE), seasonOpen: false };
    expect(weatherTailState(stopped, NOW).state).toBe('retrying');
    const retrying = { ...weatherLaneTailFromPage(FAILURES_PAGE), seasonOpen: false };
    expect(weatherTailState(retrying, NOW).state).toBe('retrying');
    // Parked work the server counted shows through the shut gate too.
    const parked = { ...weatherLaneTailFromPage(SHUT_PAGE), health: healthVerdict('parked') };
    expect(weatherTailState(parked, NOW).state).toBe('parked');
  });

  test('the server’s verdict counts the work the lane’s crons don’t carry: its red or amber stands', () => {
    const lane = { ...weatherLaneTailFromPage(NORMAL_PAGE), failing: undefined };
    const plain = weatherTailState({ ...lane, health: null }, NOW);
    expect(plain.state).toBe('ok');
    expect(weatherTailState({ ...lane, health: healthVerdict('parked') }, NOW)).toEqual({
      state: 'parked',
      at: plain.at,
    });
    expect(weatherTailState({ ...lane, health: healthVerdict('retrying') }, NOW).state).toBe(
      'retrying',
    );
    // A calmer word is an older clock's: it never overrides the re-read.
    expect(weatherTailState({ ...lane, health: healthVerdict('running') }, NOW).state).toBe('ok');
    // A worse re-read beats a milder server word.
    const stopped = { ...weatherLaneTailFromPage(STOPPED_PAGE), health: healthVerdict('retried') };
    expect(weatherTailState(stopped, NOW).state).toBe('retrying');
  });

  test('the lanes read’s weather key, or no tail — never a guess', () => {
    expect(weatherLaneTailOf({ state: 'ok', at: null, seasonOpen: true, crons: [] })).toEqual({
      seasonOpen: true,
      crons: [],
      health: null,
    });
    expect(
      weatherLaneTailOf({ seasonOpen: true, crons: [], health: { word: 'parked', tone: 'red' } })
        ?.health,
    ).toEqual(healthVerdict('parked'));
    expect(weatherLaneTailOf({ seasonOpen: false, crons: [] })?.seasonOpen).toBe(false);
    expect(weatherLaneTailOf({ gate: { open: true }, crons: [] })).toBeUndefined();
    expect(weatherLaneTailOf({ crons: 'x' })).toBeUndefined();
    expect(weatherLaneTailOf(null)).toBeUndefined();
    expect(weatherLaneTailOf(undefined)).toBeUndefined();
  });
});

describe('Run now’s tooltip', () => {
  const metered = { runNowRefusal: null, expectedWeighted: 3_651.6 };
  test('the server’s refusal first, then the meter’s rule — the order runNow throws them in', () => {
    expect(runRefusal({ runNowRefusal: 'Busy.', expectedWeighted: 9_999 }, 6_999)).toBe('Busy.');
    expect(runRefusal(metered, 4_000)).toBe(meterRunRefusal(4_000, 3_651.6));
    expect(runRefusal(metered, 4_000)).toContain('Runs by hand stop at 6,000');
    // Under D158's 7,000 but past the repair line runs by hand stop at (B07-2).
    expect(runRefusal(metered, 3_000)).not.toBeNull();
    expect(runRefusal(metered, 2_000)).toBeNull();
  });

  test('a cron the meter never judges, or a meter not yet read, is refused only by the server', () => {
    expect(runRefusal({ runNowRefusal: null, expectedWeighted: null }, 9_000)).toBeNull();
    expect(runRefusal(metered, null)).toBeNull();
  });

  test('it equals core’s rule at every meter reading (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20_000 }),
        fc.integer({ min: 0, max: 20_000 }),
        (m, c) =>
          Object.is(
            runRefusal({ runNowRefusal: null, expectedWeighted: c }, m),
            meterRunRefusal(m, c),
          ),
      ),
    );
  });
});
