import {
  recurrenceWindow,
  rolloverCountdown,
  seasonStartMs,
  standingRetryOf,
  standingWindow,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { tookWords } from '../crons/cronFormat';
import {
  AT_REST,
  DRY_FAILED,
  DRY_RUNNING,
  JULY_1_EARLY,
  JULY_3,
  JULY_4,
  JULY_5,
  JULY_6,
  JULY_20,
  JULY_DONE,
  JULY_FAILED_AFTER_WINDOW,
  JULY_FAILED_IN_WINDOW,
  JULY_LATE,
  JULY_LIVE,
  JULY_NOT_YET,
  JULY_RESTARTED,
  MOMENTS,
  NOTHING_YET,
  NOW,
  OCT_SUMMARY,
  PAST_ENDED,
  RECURRENCE_STOPPED,
  ROLLOVER_RECURRENCE_JOB,
  ROLLOVER_STANDING_JOB,
  rolloverSummary,
  SEED,
  STANDING_FAILED_SUMMARY,
  utc,
  ZONE,
} from './rolloversFixtures';
import type { RolloverSeasonsRead } from './rolloversModel';
import {
  checkedOf,
  countdownOf,
  detailHeadOf,
  firstSeasonOf,
  headTilesOf,
  JOB_KEYS,
  jobRowOf,
  listRowsOf,
  quietWords,
  recurrenceDurationOf,
  roughTook,
  rowIdOf,
  seasonDay,
  seasonSpan,
  seedCountsWords,
  selectionOfRow,
  standingDurationOf,
} from './rolloversPageModel';
import * as R from './rolloversWords';

const DAY = 86_400_000;
const crons = (s: typeof OCT_SUMMARY) => s.crons;

/** Every string the model draws for a moment: rows, tiles, the list, each row's detail head. */
function everyString(seasons: RolloverSeasonsRead, now: number, summary = OCT_SUMMARY): string[] {
  const out: string[] = [];
  const add = (x: unknown) => {
    if (typeof x === 'string') out.push(x);
    else if (Array.isArray(x)) x.forEach(add);
    else if (x !== null && typeof x === 'object') {
      // A row's id and selection are keys, never drawn.
      for (const [k, v] of Object.entries(x)) if (k !== 'id' && k !== 'selection') add(v);
    }
  };
  for (const key of JOB_KEYS) {
    const cron = summary.crons.find(
      (c) => c.job === (key === 'standing' ? ROLLOVER_STANDING_JOB : ROLLOVER_RECURRENCE_JOB),
    );
    add(jobRowOf(key, { seasons, cron, now, timeZone: ZONE }));
  }
  add(headTilesOf({ seasons, crons: crons(summary), now }));
  const rows = listRowsOf(seasons, now);
  add(rows);
  for (const row of rows) add(detailHeadOf(seasons, row.selection, now));
  return out;
}

describe('a season’s day is the calendar day it names', () => {
  it('never moves 1 July to the evening of 30 June, wherever the runner is', () => {
    expect(seasonDay(seasonStartMs(2027))).toBe('1 Jul 2027');
    // The instant before is the last of 30 June, as core keeps the day.
    expect(seasonDay(seasonStartMs(2027) - 1)).toBe('30 Jun 2027');
    fc.assert(
      fc.property(fc.integer({ min: 1990, max: 2090 }), (season) => {
        expect(seasonDay(seasonStartMs(season))).toBe(`1 Jul ${season}`);
      }),
    );
  });
});

describe('the countdown, in UTC days', () => {
  it('counts to the coming 1 July outside a window, and says the day inside it', () => {
    expect(countdownOf('standing', NOW)).toMatchObject({
      value: '260',
      unit: 'days',
      sub: 'To 1 Jul 2027',
    });
    expect(countdownOf('standing', JULY_3)).toMatchObject({
      value: 'Day 3',
      unit: 'of 14',
      sub: 'Into 2027–28',
    });
    // 10 July: the standing window still open, the recurrence's shut — a year to its next.
    const tenth = utc(2027, 7, 10, 12);
    expect(countdownOf('standing', tenth).value).toBe('Day 10');
    expect(countdownOf('recurrence', tenth)).toMatchObject({ value: '357', sub: 'To 1 Jul 2028' });
    expect(countdownOf('standing', utc(2027, 6, 30, 23, 59)).unit).toBe('day');
  });

  it('agrees with core at every instant: the words, the window and the head’s window line', () => {
    fc.assert(
      fc.property(fc.integer({ min: utc(2020, 1, 1), max: utc(2100, 1, 1) }), (now) => {
        const c = rolloverCountdown(now);
        for (const key of JOB_KEYS) {
          const w = key === 'standing' ? standingWindow(now) : recurrenceWindow(now);
          const view = countdownOf(key, now);
          expect(view.dayOfWindow !== null).toBe(w.inWindow);
          if (w.inWindow) {
            expect(view.dayOfWindow).toBe(Math.floor((now - w.windowStartMs) / DAY) + 1);
            expect(view.value).toBe(R.dayOf(view.dayOfWindow ?? 0));
            expect(view.unit).toBe(R.ofWindow(key === 'standing' ? 14 : 7));
            expect(view.sub).toBe(R.into(seasonSpan(w.season)));
            if (key === 'standing') expect(view.dayOfWindow).toBe(c.dayOfWindow);
          } else {
            expect(view.daysToNext).toBe(c.daysToNext);
            expect(view.value).toBe(c.daysToNext.toLocaleString('en-US'));
            expect(view.sub).toBe(R.toJuly(seasonDay(seasonStartMs(c.next))));
          }
        }
        const sub = headTilesOf({ seasons: NOTHING_YET, crons: [], now })[0]?.sub ?? '';
        expect(sub === R.WONT_ACT).toBe(!standingWindow(now).inWindow);
        if (standingWindow(now).inWindow) expect(sub).toBe(R.actingDay(c.dayOfWindow ?? 0));
        // The list's first row (the default selection): this July's inside the window, else the next.
        expect(firstSeasonOf(NOTHING_YET, now)).toBe(
          standingWindow(now).inWindow ? c.current : c.next,
        );
      }),
      { numRuns: 2_000 },
    );
  });

  it('turns over on the boundary milliseconds', () => {
    const start = seasonStartMs(2027);
    expect(countdownOf('standing', start - 1).daysToNext).toBe(1);
    expect(countdownOf('standing', start).dayOfWindow).toBe(1);
    expect(countdownOf('standing', start + 14 * DAY - 1).dayOfWindow).toBe(14);
    expect(countdownOf('standing', start + 14 * DAY).dayOfWindow).toBeNull();
    expect(countdownOf('recurrence', start + 7 * DAY - 1).dayOfWindow).toBe(7);
    expect(countdownOf('recurrence', start + 7 * DAY).dayOfWindow).toBeNull();
  });
});

describe('the standing row', () => {
  it('at rest: the expected run from the last measure, and which run measured it', () => {
    expect(standingDurationOf(AT_REST, NOW, 'UTC')).toEqual({
      kick: R.EXPECTED,
      kickTone: 'default',
      main: 'about 1 h 6 m',
      right: '8,334 pages',
      bar: { kind: 'full' },
      foot: 'Measured by the dry run on 14 Oct',
      footTone: 'default',
    });
    expect(standingDurationOf(JULY_DONE, JULY_20, 'UTC').foot).toBe(
      'Measured by the July pass on 9 Jul',
    );
    // What measured it is an event: its day is the viewer's (03:48 UTC on 9 Jul is the 8th in Hawaii).
    expect(standingDurationOf(JULY_DONE, JULY_20, 'Pacific/Honolulu').foot).toBe(
      'Measured by the July pass on 8 Jul',
    );
  });

  it('an expected length is rough: to the minute, never seconds once it is a minute', () => {
    expect(roughTook(43 * 60_000)).toBe('43 m');
    expect(roughTook(66 * 60_000 + 20_000)).toBe('1 h 6 m');
    expect(roughTook(120 * 60_000)).toBe('2 h');
    expect(roughTook(6_200)).toBe(tookWords(6_200));
    expect(standingDurationOf(JULY_DONE, JULY_20, 'UTC').main).toBe('about 43 m');
  });

  it('with no measure: not measured yet, a dashed empty bar', () => {
    expect(standingDurationOf(NOTHING_YET, NOW)).toMatchObject({
      main: R.NOT_MEASURED,
      right: null,
      bar: { kind: 'none' },
      foot: R.NOT_MEASURED_FOOT,
    });
  });

  it('a July walk live: its pages against the measure, its counts so far', () => {
    expect(standingDurationOf(JULY_LIVE, JULY_3)).toMatchObject({
      kick: R.RUNNING,
      kickTone: 'live',
      main: '2 m 00',
      right: 'page 118 of about 8,334',
      bar: { kind: 'live', fill: 118 / 8_334 },
      foot: 'Kept 642 · going dormant 27 so far',
      footTone: 'default',
    });
    // Nine minutes silent: core's runLiveness reads it late — amber words, never red.
    expect(standingDurationOf(JULY_LATE, JULY_3)).toMatchObject({
      kickTone: 'warn',
      foot: 'No word for 9 min',
      footTone: 'warn',
    });
    // A killed walk restarted by the check: the newest run is the one drawn, live.
    expect(standingDurationOf(JULY_RESTARTED, JULY_6)).toMatchObject({
      kick: R.RUNNING,
      right: 'page 2,104 of about 8,334',
      foot: 'Kept 1,011 · going dormant 3,420 so far',
    });
  });

  it('a dry run live says it would, not will', () => {
    expect(standingDurationOf(DRY_RUNNING, NOW)).toMatchObject({
      kick: R.DRY_RUN,
      foot: 'Kept 61 · would go dormant 3 so far',
    });
  });

  it('a July walk that failed in the window: how far it got, and the next check starts it again', () => {
    const view = standingDurationOf(JULY_FAILED_IN_WINDOW, JULY_5, ZONE);
    expect(view).toMatchObject({ kick: R.FAILED, kickTone: 'warn', footTone: 'warn' });
    // The next check is 6 Jul 03:05 UTC: 23:05 the evening before in New York.
    expect(view.foot).toBe(
      'Got to page 967 · 2,367 went dormant · starts again at the next check, 23:05',
    );
    const row = JULY_FAILED_IN_WINDOW.seasons.find((s) => s.season === 2027);
    if (row?.standing == null) throw new Error('fixture');
    expect(standingRetryOf(row.standingWindowEndMs, JULY_5, row.standing)).toBe('nextCheck');
  });

  it('a July walk that failed on the window’s last day waits for next July, amber, with no press', () => {
    const view = standingDurationOf(JULY_FAILED_AFTER_WINDOW, JULY_20);
    expect(view.foot).toBe('Got to page 4,210 · 11,903 went dormant · waits for next July');
    expect(view.kickTone).toBe('warn');
    // Still amber in October: the record says so until next July's walk exists.
    expect(standingDurationOf(JULY_FAILED_AFTER_WINDOW, utc(2027, 10, 1)).foot).toMatch(
      /waits for next July$/,
    );
  });

  it('a newer dry run that failed is amber in the foot, the measure kept', () => {
    expect(standingDurationOf(DRY_FAILED, NOW)).toMatchObject({
      kick: R.EXPECTED,
      foot: 'The last dry run stopped on page 412',
      footTone: 'warn',
    });
  });
});

describe('the recurrence row', () => {
  it('never claims a duration it can’t know', () => {
    expect(recurrenceDurationOf(NOTHING_YET, NOW)).toMatchObject({
      main: R.NEVER_WHOLE,
      bar: { kind: 'none' },
    });
  });

  it('a pass that computed whole: how long, and where its decisions stand', () => {
    expect(recurrenceDurationOf(JULY_LIVE, JULY_3, 'UTC')).toMatchObject({
      kick: R.TOOK,
      main: '6.2 s',
      right: 'Into 2027–28',
      foot: 'Computed 2 Jul · all 3 decided',
    });
    expect(recurrenceDurationOf(PAST_ENDED, NOW)).toMatchObject({
      foot: 'Ended with 4 undecided',
      footTone: 'warn',
    });
  });

  it('a pass whose run stopped is amber, for W-B’s Resume in the cell', () => {
    expect(recurrenceDurationOf(RECURRENCE_STOPPED, JULY_4)).toMatchObject({
      kick: R.STOPPED_PASS,
      kickTone: 'warn',
      main: 'after 41 steps',
      footTone: 'warn',
    });
  });
});

describe('the checked cell and the red rule', () => {
  it('the last tick in the viewer’s clock', () => {
    const cron = OCT_SUMMARY.crons.find((c) => c.job === ROLLOVER_STANDING_JOB);
    if (cron === undefined) throw new Error('fixture');
    // 03:05 UTC on 14 Oct is 23:05 on Tue 13 Oct in New York; 03:05 itself in UTC.
    expect(checkedOf(cron, NOW, ZONE)).toEqual({ text: 'Checked Tue 13 23:05', tone: 'quiet' });
    expect(checkedOf(cron, NOW, 'UTC')).toEqual({ text: 'Checked 03:05', tone: 'quiet' });
    // UTC+14: the tick is the afternoon of the 14th there, the morning of the 15th now.
    expect(checkedOf(cron, NOW, 'Pacific/Kiritimati').text).toBe('Checked Wed 14 17:05');
    expect(checkedOf(cron, NOW, 'Etc/GMT+12').text).toBe('Checked Tue 13 15:05');
  });

  it('nothing on the page is red but a Health verdict', () => {
    for (const m of MOMENTS) {
      const summary = rolloverSummary(m.now);
      for (const key of JOB_KEYS) {
        const cron = summary.crons.find(
          (c) => c.job === (key === 'standing' ? ROLLOVER_STANDING_JOB : ROLLOVER_RECURRENCE_JOB),
        );
        const row = jobRowOf(key, { seasons: m.seasons, cron, now: m.now });
        expect([row.tone, row.checked?.tone], m.name).not.toContain('bad');
      }
      const tiles = headTilesOf({ seasons: m.seasons, crons: summary.crons, now: m.now });
      expect(
        tiles.map((t) => t.tone),
        m.name,
      ).not.toContain('bad');
    }
    // Health's own red: the standing check failed three days running.
    const failed = STANDING_FAILED_SUMMARY.crons.find((c) => c.job === ROLLOVER_STANDING_JOB);
    const row = jobRowOf('standing', { seasons: AT_REST, cron: failed, now: NOW });
    expect(row.tone).toBe('bad');
    expect(row.checked).toEqual({ text: 'Failed', tone: 'bad' });
    expect(
      headTilesOf({ seasons: AT_REST, crons: STANDING_FAILED_SUMMARY.crons, now: NOW })[0],
    ).toMatchObject({ tone: 'bad', sub: `Failed · ${R.WONT_ACT}` });
  });

  it('amber trouble lights the row’s square amber; a live walk lights it', () => {
    const cron = rolloverSummary(JULY_5).crons[0];
    expect(jobRowOf('standing', { seasons: JULY_FAILED_IN_WINDOW, cron, now: JULY_5 }).tone).toBe(
      'warn',
    );
    expect(
      jobRowOf('standing', {
        seasons: JULY_LIVE,
        cron: rolloverSummary(JULY_3).crons[0],
        now: JULY_3,
      }).tone,
    ).toBe('live');
  });

  it('a read not in, or failed, is never drawn as nothing', () => {
    const loading = jobRowOf('standing', { seasons: undefined, cron: undefined, now: NOW });
    expect(loading.duration).toBeUndefined();
    expect(loading.checked).toBeUndefined();
    const failed = jobRowOf('standing', { seasons: null, cron: null, now: NOW });
    expect(failed.duration).toBeNull();
    const tiles = headTilesOf({ seasons: null, crons: undefined, now: NOW });
    expect(tiles[0]).toMatchObject({ loading: true });
    expect(tiles[1]).toMatchObject({ value: R.UNKNOWN, tone: 'dim' });
    expect(tiles[1]?.sub).toBeUndefined();
  });
});

describe('the head’s tiles', () => {
  it('October: both checks today, won’t act until July, last July didn’t run, advisories off', () => {
    expect(headTilesOf({ seasons: AT_REST, crons: OCT_SUMMARY.crons, now: NOW })).toEqual([
      {
        key: 'checks',
        label: R.TILE_CHECKS,
        value: '2',
        unit: 'of 2',
        sub: R.WONT_ACT,
      },
      {
        key: 'july',
        label: R.TILE_LAST_JULY,
        value: 'Didn’t run',
        sub: 'Standing didn’t run · recurrence didn’t run',
        tone: 'dim',
      },
      {
        key: 'advisories',
        label: R.TILE_ADVISORIES,
        value: R.ADVISORIES_OFF,
        sub: R.ADVISORIES_OFF_SUB,
        tone: 'dim',
      },
    ]);
  });

  it('July: each job’s word, the worse one large', () => {
    const tile = (s: RolloverSeasonsRead, now: number) =>
      headTilesOf({ seasons: s, crons: rolloverSummary(now).crons, now })[1];
    expect(tile(JULY_LIVE, JULY_3)).toMatchObject({
      label: R.TILE_THIS_JULY,
      value: 'Running',
      sub: 'Standing running · recurrence done',
    });
    expect(tile(JULY_FAILED_IN_WINDOW, JULY_5)).toMatchObject({ value: 'Failed', tone: 'warn' });
    expect(tile(RECURRENCE_STOPPED, JULY_4)).toMatchObject({
      value: 'Stopped',
      sub: 'Standing done · recurrence stopped',
    });
    expect(tile(JULY_NOT_YET, JULY_1_EARLY)).toMatchObject({
      value: 'Not yet',
      sub: 'Standing not yet · recurrence not yet',
    });
    expect(tile(JULY_DONE, JULY_20)).toMatchObject({ value: 'Done' });
    // A check from yesterday doesn't count as today's (the UTC day, which the label says).
    expect(R.TILE_CHECKS).toMatch(/, UTC$/);
    const early = headTilesOf({
      seasons: JULY_NOT_YET,
      crons: rolloverSummary(JULY_1_EARLY).crons,
      now: JULY_1_EARLY,
    })[0];
    expect(early).toMatchObject({ value: '0', sub: R.actingDay(1) });
  });
});

describe('the By season list', () => {
  it('at rest: Next, then Past (this season not run), then By hand', () => {
    const rows = listRowsOf(AT_REST, NOW);
    expect(rows.map((r) => [r.section, r.title])).toEqual([
      ['next', 'Into 2027–28'],
      ['past', 'Into 2026–27'],
      ['byHand', R.DRY_RUN_TITLE],
      ['byHand', R.SEED_TITLE],
    ]);
    expect(rows[0]).toMatchObject({
      chips: [{ text: R.CHIP.preview, tone: 'lit' }],
      sub: [{ text: '1 Jul 2027' }, { text: '56 going dormant' }],
      meta: '260 d',
    });
    expect(rows[1]).toMatchObject({
      chips: [{ text: R.CHIP.notRun, tone: 'dim' }],
      sub: [{ text: R.NEITHER_RAN }],
    });
    expect(rows[2]?.sub.map((s) => s.text)).toEqual([
      'Into 2027–28',
      '56 would go dormant · kept 1,356',
    ]);
    expect(rows[3]?.chips.map((c) => c.text)).toEqual([R.CHIP.seed, R.CHIP.applied]);
  });

  it('no dry run yet says so; a past season with nothing on record is left out', () => {
    const rows = listRowsOf(NOTHING_YET, NOW);
    expect(rows.map((r) => r.title)).toEqual(['Into 2027–28', 'Into 2026–27']);
    expect(rows[0]?.sub.map((s) => s.text)).toEqual(['1 Jul 2027', R.NO_DRY_RUN]);
  });

  it('in July the season under way is first, under This July', () => {
    const rows = listRowsOf(JULY_LIVE, JULY_3);
    expect(rows.map((r) => [r.section, r.title])).toEqual([
      ['now', 'Into 2027–28'],
      ['next', 'Into 2028–29'],
      ['byHand', R.DRY_RUN_TITLE],
    ]);
    expect(rows[0]?.chips[0]).toEqual({ text: R.CHIP.running, tone: 'live' });
    expect(rows[0]?.sub.map((s) => s.text)).toEqual(['walk on page 118', R.PASS_DONE]);
  });

  it('a failed walk is amber with what follows; an ended pass run by hand says so', () => {
    expect(listRowsOf(JULY_FAILED_AFTER_WINDOW, JULY_20)[1]).toMatchObject({
      section: 'past',
      chips: [{ text: R.CHIP.failed, tone: 'warn' }],
      sub: [
        { text: 'walk failed on page 4,210 · waits for next July', tone: 'warn' },
        { text: R.PASS_DONE },
      ],
    });
    const ended = listRowsOf(PAST_ENDED, NOW).find((r) => r.title === 'Into 2025–26');
    expect(ended).toMatchObject({
      chips: [
        { text: R.CHIP.ended, tone: 'warn' },
        { text: R.CHIP.byHand, tone: 'default' },
      ],
      sub: [{ text: 'pass ended with 4 undecided', tone: 'warn' }, { text: R.PASS_BY_HAND }],
    });
  });

  it('a seed’s tallies are words; a name with no word is left out, never drawn raw', () => {
    expect(seedCountsWords(SEED)).toBe('23,520 made dormant · 25,000 read');
    expect(seedCountsWords({ ...SEED, counts: [{ name: 'x', value: 1 }] })).toBe(R.NO_COUNTS);
  });

  it('a row id and its selection round-trip', () => {
    for (const row of listRowsOf(PAST_ENDED, NOW)) {
      expect(selectionOfRow(row.id)).toEqual(row.selection);
      expect(rowIdOf(row.selection)).toBe(row.id);
    }
  });
});

describe('the detail’s head', () => {
  it('the season, its UTC day, its badge', () => {
    expect(detailHeadOf(AT_REST, { kind: 'season', season: 2027 }, NOW)).toEqual({
      title: 'Into 2027–28',
      date: '1 Jul 2027',
      badge: { text: R.BADGE.preview, tone: 'dim' },
    });
    expect(detailHeadOf(JULY_LIVE, { kind: 'season', season: 2027 }, JULY_3).badge).toEqual({
      text: 'Running · page 118',
      tone: 'live',
    });
    expect(detailHeadOf(AT_REST, { kind: 'season', season: 2026 }, NOW).badge).toEqual({
      text: R.BADGE.notRun,
      tone: 'dim',
    });
    expect(detailHeadOf(JULY_DONE, { kind: 'season', season: 2027 }, JULY_20).badge?.text).toBe(
      R.BADGE.done,
    );
    expect(detailHeadOf(DRY_RUNNING, { kind: 'season', season: 2027 }, NOW).badge).toEqual({
      text: 'Dry run · page 412',
      tone: 'live',
    });
    // A season the read doesn't hold, or a read not in: no badge claimed.
    expect(detailHeadOf(AT_REST, { kind: 'season', season: 2019 }, NOW).badge).toBeNull();
    expect(detailHeadOf(undefined, { kind: 'season', season: 2027 }, NOW).badge).toBeNull();
  });

  it('a By hand walk: the dry run or the seed, by day, never by whom', () => {
    const dry = AT_REST.seasons[0]?.dryRun;
    if (dry == null) throw new Error('fixture');
    expect(detailHeadOf(AT_REST, { kind: 'walk', runId: dry.runId }, NOW, 'UTC')).toEqual({
      title: R.DRY_RUN_TITLE,
      date: '14 Oct 2026',
      badge: { text: R.BADGE.done, tone: 'default' },
    });
    expect(detailHeadOf(AT_REST, { kind: 'walk', runId: SEED.runId }, NOW, 'UTC')).toMatchObject({
      title: R.SEED_TITLE,
      date: '16 Sep 2026',
    });
    // A run's day is the viewer's (21:00 UTC on 16 Sep is the 17th in Kiritimati); a season's isn't.
    expect(
      detailHeadOf(AT_REST, { kind: 'walk', runId: SEED.runId }, NOW, 'Pacific/Kiritimati').date,
    ).toBe('17 Sep 2026');
    expect(detailHeadOf(AT_REST, { kind: 'season', season: 2027 }, NOW, 'Etc/GMT+12').date).toBe(
      '1 Jul 2027',
    );
    expect(detailHeadOf(AT_REST, { kind: 'walk', runId: 'nope' }, NOW)).toEqual({
      title: R.BY_HAND_TITLE,
      date: '',
      badge: null,
    });
  });
});

describe('the words', () => {
  it('no person, no internal name, no money, nothing about the ice, in anything the model draws', () => {
    for (const m of MOMENTS) {
      const strings = everyString(m.seasons, m.now);
      expect(strings.length, m.name).toBeGreaterThan(10);
      for (const s of strings) {
        expect(s, m.name).not.toMatch(/Teagan|@|\bby [A-Z]/);
        expect(s, m.name).not.toMatch(/standing-seed|standing-rollover|campaign|someInternalTally/);
        expect(s, m.name).not.toMatch(/\bnull\b|\bundefined\b|NaN|\[object/);
        expect(s, m.name).not.toMatch(/\$|\bD\d{2,3}\b|§|B01-|Ma\d+/);
        expect(s, m.name).not.toMatch(/\b(safe|skateable|good to go|frozen|ice)\b/i);
      }
    }
  });

  it('every count is a word: a figure is grouped and named', () => {
    const strings = everyString(JULY_FAILED_AFTER_WINDOW, JULY_20);
    expect(strings).toContain('page 4,210 of about 8,334');
    // A year is a year; any other run of four digits is a count left ungrouped.
    for (const s of strings) expect(s.replace(/\b20\d\d\b/g, '')).not.toMatch(/\d{4,}/);
  });

  it('a quiet’s length', () => {
    expect(quietWords(30_000)).toBe('1 min');
    expect(quietWords(9 * 60_000)).toBe('9 min');
    expect(quietWords(60 * 60_000)).toBe('1 h');
    expect(quietWords(72 * 60_000)).toBe('1 h 12 min');
  });
});
