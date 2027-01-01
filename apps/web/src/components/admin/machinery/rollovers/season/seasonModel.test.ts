import {
  CRON_KILLED_AFTER_MS,
  chainLiveness,
  DRY_RUN_COOLDOWN_MS,
  RETENTION_REASONS,
  ROLLOVER_REFUSALS,
  STANDING_STALE_MS,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { PassRow, RolloverSeasonsRead } from '../rolloversModel';
import {
  DRY_FAILED,
  DRY_RUN_56,
  DRY_RUNNING,
  FIRST_YEAR,
  JULY_2026,
  JULY_FAILED_LATE,
  MEASURED,
  MEASURED_JULY,
  NOW,
  PASS_COMPUTING,
  PASS_DONE,
  PASS_ENDED,
  PASS_OPEN,
  PASS_STOPPED,
  passOf,
  rowOf,
  SEASONS,
  SEASONS_FRESH,
  SEASONS_STOPPED,
  SEED,
  SWEPT,
  seasonsOf,
  walkOf,
  ZONE,
} from './seasonFixtures';
import {
  costWords,
  type DetailView,
  detailViewOf,
  dryRunRefusal,
  expectedTook,
  gatesOf,
  passStopped,
  resumeShown,
  splitBarParts,
  splitOf,
  walkState,
  whenWords,
  windowFromWords,
} from './seasonModel';
import * as W from './seasonWords';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const dry = (season = 2027) => ({ kind: 'season' as const, season });

describe('the gates', () => {
  const NY = 'America/New_York';
  const value = (rows: { label: string; value: string }[], label: string) =>
    rows.find((r) => r.label === label)?.value ?? '';

  it('name July’s days as days, and the checks as the viewer’s clock on 1 July', () => {
    // Read in December (EST), the checks still say July's clock: they act on 1 July, in EDT.
    const december = Date.UTC(2026, 11, 7, 15);
    const rows = gatesOf(december, NY);
    expect(value(rows, W.GATE_STANDING)).toMatch(
      /^Its daily check acts on 1–14 July; here that’s 23:05 EDT, the evening before each of those days\. .* after the window’s last check waits/,
    );
    expect(value(rows, W.GATE_RECURRENCE)).toMatch(
      /^Its daily check acts on 1–7 July; here that’s 23:00 EDT, the evening before each of those days\./,
    );
    expect(value(rows, W.GATE_BY_HAND)).toContain('never during 1–14 July');
    expect(value(gatesOf(december, 'UTC'), W.GATE_STANDING)).toContain(
      'here that’s 03:05 UTC on each of those days.',
    );
    // Just west of Greenwich the check is still on the named day (02:05 on 1 July at UTC−1).
    expect(value(gatesOf(december, 'Etc/GMT+1'), W.GATE_STANDING)).toContain(
      'here that’s 02:05 GMT-1 on each of those days.',
    );
    // Hawaii's check is the day before, but 17:05 isn't evening yet.
    expect(value(gatesOf(december, 'Pacific/Honolulu'), W.GATE_STANDING)).toContain(
      'here that’s 17:05 HST, the day before each of those days.',
    );
    // Far east the check is the next morning's clock, on the same named days.
    expect(value(gatesOf(december, 'Pacific/Kiritimati'), W.GATE_STANDING)).toMatch(
      /^Its daily check acts on 1–14 July; here that’s 17:05 GMT\+14 on each of those days\./,
    );
    // Inside the window, this July's; after it, next July's (both EDT).
    expect(value(gatesOf(Date.UTC(2027, 6, 3, 12), NY), W.GATE_STANDING)).toContain('23:05 EDT');
    expect(value(gatesOf(Date.UTC(2027, 8, 1), NY), W.GATE_STANDING)).toContain('23:05 EDT');
  });

  it('say evening only from 18:00, and the day after when a check lands past its named day', () => {
    const december = Date.UTC(2026, 11, 7, 15);
    // 04:00 UTC is 18:00 the day before at UTC−10 (evening), 17:59 one minute earlier (not yet).
    expect(W.gateCheckWords({ hourUTC: 4, minuteUTC: 0 }, december, 'Etc/GMT+10')).toBe(
      '18:00 GMT-10, the evening before each of those days',
    );
    expect(W.gateCheckWords({ hourUTC: 3, minuteUTC: 59 }, december, 'Etc/GMT+10')).toBe(
      '17:59 GMT-10, the day before each of those days',
    );
    // A late-UTC check far east lands on the viewer's next day.
    expect(W.gateCheckWords({ hourUTC: 23, minuteUTC: 0 }, december, 'Pacific/Kiritimati')).toBe(
      '13:00 GMT+14, the day after each of those days',
    );
  });

  it('carry no UTC clock and no UTC day in their words', () => {
    for (const row of gatesOf(NOW, ZONE)) expect(row.value).not.toMatch(/UTC/);
  });
});

describe('the days', () => {
  it('Use counts from is the first day of the three seasons the rule reads, named, never converted', () => {
    expect(windowFromWords(2027)).toBe('1 Jul 2024');
  });

  it('an event’s time is the viewer’s clock, today or its day', () => {
    expect(whenWords(DRY_RUN_56.startedAt, NOW, ZONE)).toBe('Today 10:10');
    expect(whenWords(DRY_RUN_56.startedAt, NOW, 'Pacific/Kiritimati')).toBe('Today 04:10');
    expect(whenWords(JULY_2026.startedAt, NOW, 'UTC')).toBe('3 Jul 03:05');
    expect(whenWords(Date.UTC(2025, 6, 3, 3, 5), NOW, 'UTC')).toBe('3 Jul 2025 03:05');
  });
});

describe('a preview’s detail (into 2027–28, today’s dry run)', () => {
  const view = detailViewOf({
    selection: dry(),
    row: SEASONS.seasons[0] ?? null,
    walk: null,
    seed: null,
    now: NOW,
    timeZone: ZONE,
  }) as Extract<DetailView, { kind: 'season' }>;

  it('its stats: 56 of 1,412 active, use from 1 Jul 2024, the last dry run’s time', () => {
    expect(view.preview).toBe(true);
    expect(view.stats).toEqual([
      {
        key: 'dormant',
        label: W.STAT_GOING_DORMANT,
        value: '56',
        unit: 'of 1,412 active',
        sub: W.SUB_AS_OF_DRY_RUN,
      },
      { key: 'useFrom', label: W.STAT_USE_FROM, value: '1 Jul 2024', sub: 'The last 3 seasons' },
      { key: 'when', label: W.STAT_LAST_DRY_RUN, value: '10:10', sub: 'Today' },
    ]);
  });

  it('its standing: the walk’s head line, done, with its list of one page', () => {
    if (view.standing.kind !== 'walk') throw new Error('no walk');
    expect(view.standing.title).toBe('Corpus standing · dry run');
    expect(view.standing.meta).toBe('Today 10:10 · 1 h 06 · 8,338 pages · nothing written');
    expect(view.standing.state).toEqual({ kind: 'done' });
    expect(view.standing.putInsKept).toBe(1194);
    expect(view.standing.lakeCamsKept).toBe(4);
    expect(view.standing.list).toMatchObject({ kind: 'pages', pages: 1, dormant: 56 });
    // A preview's bodies aren't dormant yet: no link to the dormant lane.
    expect(view.standing.list.dormantNowHref).toBeNull();
  });

  it('a preview with no dry run says so, never a zero', () => {
    const none = detailViewOf({
      selection: dry(),
      row: rowOf(2027),
      walk: null,
      seed: null,
      now: NOW,
    });
    if (none.kind !== 'season') throw new Error('kind');
    expect(none.stats[0]).toMatchObject({ value: W.EMPTY, sub: W.SUB_NO_DRY_RUN });
    expect(none.standing).toEqual({ kind: 'none', line: W.NO_WALK_PREVIEW });
    expect(none.recurrence.line).toBe(W.PASS_NOT_STARTED);
  });
});

describe('the split', () => {
  it('is in the order the rule counts by, the dormant last; first label reads as the sentence', () => {
    const parts = splitOf(DRY_RUN_56, 2027) ?? [];
    expect(parts.map((p) => p.key)).toEqual([...RETENTION_REASONS, 'dormant']);
    expect(parts.map((p) => p.label)).toEqual([
      'Kept by use since 1 Jul 2024',
      'A boost',
      'A favorite',
      'A put-in',
      'A lake cam',
      'Going dormant',
    ]);
    expect(parts.map((p) => p.value)).toEqual([27, 122, 9, 1194, 4, 56]);
    // Every active body is in exactly one part.
    expect(parts.reduce((s, p) => s + p.value, 0)).toBe(DRY_RUN_56.counts.active);
  });

  it('a walk from before lake cams counted says nothing of them', () => {
    expect((splitOf(JULY_2026, 2026) ?? []).some((p) => p.key === 'lake_cam')).toBe(false);
    expect(W.listWhy('1 Jul 2024', false)).not.toContain('lake cam');
    expect(W.listWhy('1 Jul 2024', true)).toContain('a put-in or a lake cam that counts');
  });

  it('a count of one reads as one', () => {
    expect(W.noteLakeCams(1)).toContain('1 stays for that alone.');
    expect(W.noteLakeCams(4)).toContain('4 stay for that alone.');
    expect(W.notePutIns(1)).toContain('1 stays for that,');
  });

  it('a body the walk couldn’t decide is its own amber part, only when there is one', () => {
    const w = walkOf({ ...DRY_RUN_56, counts: { ...DRY_RUN_56.counts, failed: 3 } });
    const parts = splitOf(w, 2027) ?? [];
    expect(parts.at(-2)).toEqual({ key: 'failed', label: W.KEY_FAILED, value: 3, warn: true });
    expect((splitOf(DRY_RUN_56, 2027) ?? []).some((p) => p.key === 'failed')).toBe(false);
  });

  it('a restarted July pass says how many came over from an earlier try', () => {
    const parts = splitOf(JULY_2026, 2026) ?? [];
    expect(parts.at(-1)).toEqual({
      key: 'dormant',
      label: 'Made dormant',
      value: 71,
      sub: '12 from an earlier try',
    });
  });

  it('on the kit’s bar: the dormant hatched and keyed last, the undecided amber, the rest on the ramp', () => {
    const w = walkOf({ ...JULY_2026, counts: { ...JULY_2026.counts, failed: 3 } });
    const bar = splitBarParts(splitOf(w, 2026) ?? []);
    expect(bar.map((p) => [p.key, p.tone, p.trailing])).toEqual([
      ...RETENTION_REASONS.filter((r) => r !== 'lake_cam').map((r) => [r, undefined, undefined]),
      ['failed', 'warn', undefined],
      ['dormant', 'hatched', true],
    ]);
    expect(bar.at(-1)).toMatchObject({
      label: 'Made dormant',
      value: 71,
      sub: '12 from an earlier try',
    });
    expect(bar[0]?.sub).toBeUndefined();
  });

  it('a walk that never wrote its active count draws no split', () => {
    expect(splitOf(walkOf({}), 2027)).toBeNull();
  });
});

describe('a walk’s state', () => {
  it('running: its page and bodies so far', () => {
    expect(walkState(DRY_RUNNING, NOW, null)).toEqual({
      kind: 'running',
      line: 'Running · page 4,100 · 12,400 bodies so far',
    });
  });

  it('a dry run that failed: how far it got, and that no week’s wait starts', () => {
    expect(walkState(DRY_FAILED, NOW, null)).toEqual({
      kind: 'trouble',
      lines: ['It stopped at page 2,210, after 6,630 bodies.', W.DRY_STOPPED],
    });
  });

  it('a July pass that failed after the last check of the window waits for next July: no press', () => {
    const state = walkState(JULY_FAILED_LATE, NOW, Date.UTC(2026, 6, 15));
    expect(state).toEqual({
      kind: 'trouble',
      lines: ['It stopped at page 4,120, after 12,360 bodies.', W.RETRY_NEXT_JULY],
    });
  });

  it('a July pass that failed inside the window is started again by the next daily check', () => {
    const failedEarly = walkOf({ ...JULY_FAILED_LATE, finishedAt: Date.UTC(2026, 6, 4, 3, 7) });
    const at = Date.UTC(2026, 6, 4, 9);
    expect(walkState(failedEarly, at, Date.UTC(2026, 6, 15), 'America/New_York')).toMatchObject({
      kind: 'trouble',
      // 03:05 UTC on 5 July is 23:05 on the 4th in New York: the viewer's clock and zone.
      lines: [expect.any(String), 'The next daily check, at 23:05 EDT, starts it again.'],
    });
    expect(walkState(failedEarly, at, Date.UTC(2026, 6, 15), 'UTC')).toMatchObject({
      lines: [expect.any(String), 'The next daily check, at 03:05 UTC, starts it again.'],
    });
  });

  it('a July walk silent for hours inside the window: quiet, and the check takes it once dead', () => {
    const silent = walkOf({
      ...JULY_2026,
      status: 'running',
      finishedAt: null,
      progressAt: Date.UTC(2026, 6, 3, 3, 30),
    });
    const at = Date.UTC(2026, 6, 3, 8, 30);
    const state = walkState(silent, at, Date.UTC(2026, 6, 15), 'UTC');
    expect(state.kind).toBe('trouble');
    if (state.kind !== 'trouble') return;
    expect(state.lines).toContain('No word from it for 5 h.');
    expect(state.lines.at(-1)).toBe(W.RETRY_AFTER_QUIET);
  });

  it('a July walk still running but silent past the window’s last check waits for next July', () => {
    const silent = walkOf({
      ...JULY_2026,
      status: 'running',
      finishedAt: null,
      progressAt: Date.UTC(2026, 6, 14, 1),
    });
    const at = Date.UTC(2026, 6, 14, 2);
    const state = walkState(silent, at, Date.UTC(2026, 6, 15));
    // Dead at 07:00 on the 14th, after that day's 03:05 check: no check is left before the 15th.
    expect(state.kind === 'trouble' && state.lines.at(-1)).toBe(W.RETRY_NEXT_JULY);
  });
});

describe('a past season (into 2026–27)', () => {
  const view = detailViewOf({
    selection: dry(2026),
    row: SEASONS.seasons[1] ?? null,
    walk: null,
    seed: null,
    now: NOW,
    timeZone: 'UTC',
  }) as Extract<DetailView, { kind: 'season' }>;

  it('shows its July pass: made dormant, its date, and a link to what’s dormant now', () => {
    expect(view.preview).toBe(false);
    expect(view.stats[0]).toMatchObject({
      label: W.STAT_MADE_DORMANT,
      value: '71',
      sub: W.SUB_IN_JULY,
    });
    expect(view.stats[2]).toEqual({
      key: 'when',
      label: W.STAT_JULY_PASS,
      value: 'Done',
      sub: '3 Jul',
    });
    if (view.standing.kind !== 'walk') throw new Error('no walk');
    expect(view.standing.title).toBe('Corpus standing · the July pass');
    expect(view.standing.list.dormantNowHref).toBe('/admin/corpus?lane=inactive');
    expect(view.standing.runHref).toBe(`/admin/machinery/corpus?run=${JULY_2026.runId}`);
  });

  it('a failed late July pass is amber on its stat and its section, with no press words', () => {
    const late = detailViewOf({
      selection: dry(2026),
      row: rowOf(2026, { standing: JULY_FAILED_LATE }),
      walk: null,
      seed: null,
      now: NOW,
    });
    if (late.kind !== 'season') throw new Error('kind');
    expect(late.stats[0]).toMatchObject({ tone: 'warn', sub: W.SUB_BEFORE_STOP });
    expect(late.stats[2]).toMatchObject({ value: 'Failed', tone: 'warn' });
    expect(JSON.stringify(late)).not.toMatch(/Dry run now|Resume the pass/);
  });

  it('a past season with no July pass says so', () => {
    const none = detailViewOf({
      selection: dry(2025),
      row: rowOf(2025),
      walk: null,
      seed: null,
      now: NOW,
    });
    if (none.kind !== 'season') throw new Error('kind');
    expect(none.standing).toEqual({ kind: 'none', line: W.NO_WALK_PAST });
    expect(none.stats[2]).toMatchObject({ value: W.WALK_STATE.notRun });
    expect(none.recurrence.line).toBe(W.PASS_NONE_PAST);
  });
});

describe('the recurrence half: the run only, and a link to Corpus', () => {
  const rec = (pass: PassRow | null, season = 2026) =>
    detailViewOf({
      selection: dry(season),
      row: rowOf(season, { pass }),
      walk: null,
      seed: null,
      now: NOW,
      timeZone: 'UTC',
    });
  const of = (pass: PassRow | null, season = 2026) => {
    const v = rec(pass, season);
    if (v.kind !== 'season') throw new Error('kind');
    return v.recurrence;
  };

  it('computing: its steps so far, no link yet', () => {
    expect(of(PASS_COMPUTING)).toEqual({
      line: 'Being computed · 3 steps so far',
      tone: 'default',
      facts: [],
      link: null,
    });
  });

  it('stopped: amber, and for this season how it starts again', () => {
    expect(of(PASS_STOPPED)).toEqual({
      line: W.PASS_STOPPED,
      tone: 'warn',
      facts: ['1 body stepped over', W.PASS_STOPPED_NOW],
      link: null,
    });
    expect(of(PASS_STOPPED, 2025).facts.at(-1)).toBe(W.PASS_STOPPED_PAST);
  });

  it('opened, done, ended: their words and the Corpus lane', () => {
    expect(of(PASS_OPEN)).toEqual({
      line: 'Opened 1 Jul · 1 of 4 decided',
      tone: 'default',
      facts: ['6 steps'],
      link: { label: W.CORPUS_DECIDE, href: '/admin/corpus?lane=recurrence' },
    });
    expect(of(PASS_DONE)).toMatchObject({
      line: 'Done 14 Sep · every task decided',
      link: { label: W.CORPUS_DECISIONS, href: '/admin/corpus?lane=recurrence&tab=promoted' },
    });
    expect(of(PASS_ENDED).line).toBe('Ended with 3 undecided');
  });
});

describe('a By hand row', () => {
  it('a dry run picked from By hand: its stats and standing, no recurrence', () => {
    const v = detailViewOf({
      selection: { kind: 'walk', runId: FIRST_YEAR.runId },
      row: rowOf(2027),
      walk: FIRST_YEAR,
      seed: null,
      now: NOW,
      timeZone: 'UTC',
    });
    expect(v.kind).toBe('walk');
    if (v.kind !== 'walk') return;
    expect(v.stats.map((s) => s.key)).toEqual(['dormant', 'useFrom', 'when', 'status']);
    expect(v.stats[0]).toMatchObject({ value: '23,611', unit: 'of 25,000 active' });
    if (v.standing.kind !== 'walk') throw new Error('no walk');
    expect(v.standing.list).toMatchObject({ kind: 'pages', pages: 66 });
  });

  it('a seed: its status and counts in words, by the names the script writes; never its label', () => {
    const v = detailViewOf({
      selection: { kind: 'walk', runId: SEED.runId },
      row: null,
      walk: null,
      seed: SEED,
      now: NOW,
      timeZone: 'UTC',
    });
    expect(v).toEqual({
      kind: 'seed',
      seed: {
        runId: SEED.runId,
        status: 'Done',
        tone: 'default',
        applied: W.SEED_APPLIED,
        time: '21:04',
        day: '16 Sep',
        counts: [
          { name: 'Bodies read', value: '25,000' },
          { name: 'Made dormant', value: '23,520' },
          { name: 'Already dormant', value: '0' },
          { name: 'Kept: on the keep list', value: '212' },
          { name: 'Kept: added by a skater', value: '9' },
          { name: 'Kept: a boost', value: '348' },
          { name: 'Kept: added on request', value: '4' },
          { name: 'Kept: something on record', value: '907' },
          { name: 'Keep list: names matched', value: '212' },
          { name: 'Keep list: names unclear', value: '6' },
          { name: 'Keep list: names not found', value: '31' },
        ],
      },
    });
  });

  it('a run the read doesn’t hold says so, with its run in Corpus', () => {
    expect(
      detailViewOf({
        selection: { kind: 'walk', runId: 'k17old' },
        row: null,
        walk: null,
        seed: SEED,
        now: NOW,
      }),
    ).toEqual({ kind: 'missing', runHref: '/admin/machinery/corpus?run=k17old' });
  });

  it('a season outside the read’s range says so', () => {
    expect(
      detailViewOf({ selection: dry(2031), row: null, walk: null, seed: null, now: NOW }),
    ).toEqual({
      kind: 'outOfRange',
      season: 2031,
    });
  });
});

describe('the list’s facts', () => {
  const facts = (walk = DRY_RUN_56) => {
    const v = detailViewOf({
      selection: dry(),
      row: rowOf(2027, { dryRun: walk }),
      walk: null,
      seed: null,
      now: NOW,
    });
    if (v.kind !== 'season' || v.standing.kind !== 'walk') throw new Error('no walk');
    return v.standing.list;
  };
  it('pages, nothing going dormant, a list never kept, a first page still to come', () => {
    expect(facts().kind).toBe('pages');
    expect(
      facts(
        walkOf({ ...DRY_RUN_56, dormantPages: 0, counts: { ...DRY_RUN_56.counts, dormant: 0 } }),
      ).kind,
    ).toBe('empty');
    expect(facts(walkOf({ ...DRY_RUN_56, dormantPages: 0 })).kind).toBe('noneKept');
    expect(facts(walkOf({ ...DRY_RUNNING, dormantPages: 0 })).kind).toBe('soon');
    expect(facts(SWEPT).kind).toBe('pages');
  });
});

describe('Dry run now: what the read already knows the server would refuse', () => {
  const july = Date.UTC(2027, 6, 3, 12);
  it('nothing in the way', () => {
    expect(dryRunRefusal(SEASONS_FRESH, NOW)).toBeNull();
  });
  it('inside 1–14 July', () => {
    expect(dryRunRefusal(SEASONS_FRESH, july)).toBe(ROLLOVER_REFUSALS.dryRunInWindow);
    expect(dryRunRefusal(SEASONS_FRESH, Date.UTC(2027, 6, 15))).toBeNull();
  });
  it('a dry run still going', () => {
    const read = seasonsOf({ seasons: [rowOf(2027, { dryRun: DRY_RUNNING })] });
    expect(dryRunRefusal(read, NOW)).toBe(ROLLOVER_REFUSALS.dryRunRunning);
    // Silent past the stale rule, it is no longer going: the press closes it and starts one.
    expect(dryRunRefusal(read, NOW + STANDING_STALE_MS)).toBeNull();
  });
  it('this season’s July pass still going', () => {
    const running = walkOf({
      ...JULY_2026,
      status: 'running',
      finishedAt: null,
      progressAt: NOW - 60_000,
    });
    const read = seasonsOf({ seasons: [rowOf(2027), rowOf(2026, { standing: running })] });
    expect(dryRunRefusal(read, NOW)).toBe(ROLLOVER_REFUSALS.julyPassRunning);
  });
  it('a successful dry run this week; a failed one starts no wait', () => {
    expect(dryRunRefusal(SEASONS, NOW)).toBe(ROLLOVER_REFUSALS.dryRunRecent);
    const finished = DRY_RUN_56.finishedAt as number;
    expect(dryRunRefusal(SEASONS, finished + DRY_RUN_COOLDOWN_MS)).toBeNull();
    const failed = seasonsOf({ seasons: [rowOf(2027, { dryRun: DRY_FAILED })] });
    expect(dryRunRefusal(failed, NOW)).toBeNull();
  });
});

describe('the expense warning', () => {
  it('says the size and how long, roughly, from the last measured walk', () => {
    expect(costWords(MEASURED, NOW, ZONE)).toBe(
      'It reads every lake’s record (25,000 of them last time), the same walk the July pass makes, so it’s expensive. The last full walk, a dry run earlier today, read about 205 MB over 8,338 pages and took about 66 minutes.',
    );
    expect(costWords(MEASURED_JULY, NOW, 'UTC')).toContain(
      'the July pass on 3 Jul, read about 258 MB over 8,334 pages and took about 43 minutes',
    );
    // The landing's estimate is the same measure's duration.
    expect(expectedTook(MEASURED)).toBe('about 66 minutes');
    // A name the script doesn't write is never drawn, raw or humanized.
    const odd = detailViewOf({
      selection: { kind: 'walk', runId: SEED.runId },
      row: null,
      walk: null,
      seed: { ...SEED, counts: [{ name: 'someInternalTally', value: 7 }] },
      now: NOW,
    });
    expect(odd.kind === 'seed' && odd.seed.counts).toEqual([]);
  });
  it('before any walk was measured, says so plainly', () => {
    expect(costWords(null, NOW)).toBe(W.COST_UNMEASURED);
    expect(expectedTook(null)).toBeNull();
  });
  it('rough sizes and durations', () => {
    expect(W.sizeWords(400_000)).toBe('under 1 MB');
    expect(W.sizeWords(4_240_000)).toBe('about 4.2 MB');
    expect(W.sizeWords(1_234_000_000)).toBe('about 1.2 GB');
    expect(W.durationWords(20_000)).toBe('under a minute');
    expect(W.durationWords(60_000)).toBe('about 1 minute');
    expect(W.durationWords(2 * HOUR)).toBe('about 2 hours');
    expect(W.durationWords(Number.NaN)).toBe('under a minute');
  });
});

/** Every string the model and its words can put in front of a person, from every fixture. */
function everyString(): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === 'string') out.push(v);
    else if (typeof v === 'function') return;
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === 'object') Object.values(v).forEach(walk);
  };
  const walks = [
    DRY_RUN_56,
    FIRST_YEAR,
    SWEPT,
    DRY_RUNNING,
    DRY_FAILED,
    JULY_2026,
    JULY_FAILED_LATE,
  ];
  const passes = [null, PASS_DONE, PASS_OPEN, PASS_ENDED, PASS_COMPUTING, PASS_STOPPED];
  for (const at of [NOW, Date.UTC(2027, 6, 3), Date.UTC(2027, 6, 20)]) {
    for (const w of walks) {
      for (const p of passes) {
        for (const season of [2027, 2026]) {
          const row = rowOf(season, {
            pass: p,
            standing: w.applied ? w : null,
            dryRun: w.applied ? null : w,
          });
          walk(
            detailViewOf({
              selection: dry(season),
              row,
              walk: null,
              seed: null,
              now: at,
              timeZone: ZONE,
            }),
          );
        }
      }
      walk(
        detailViewOf({
          selection: { kind: 'walk', runId: w.runId },
          row: rowOf(2027),
          walk: w,
          seed: null,
          now: at,
        }),
      );
    }
    walk(
      detailViewOf({
        selection: { kind: 'walk', runId: SEED.runId },
        row: null,
        walk: null,
        seed: SEED,
        now: at,
      }),
    );
    for (const read of [SEASONS, SEASONS_FRESH, SEASONS_STOPPED] as RolloverSeasonsRead[]) {
      walk(dryRunRefusal(read, at));
      walk(costWords(read.lastMeasured, at));
    }
  }
  // Every way a gate's check can fall: the evening before, the day before, the day itself, the day after.
  for (const zone of [ZONE, 'Pacific/Honolulu', 'UTC', 'Pacific/Kiritimati']) {
    walk(gatesOf(NOW, zone));
  }
  walk(W.gateCheckWords({ hourUTC: 23, minuteUTC: 0 }, NOW, 'Pacific/Kiritimati'));
  walk(W);
  for (const f of Object.values(W)) {
    if (typeof f !== 'function') continue;
    try {
      walk((f as (...a: unknown[]) => unknown)(3, 10));
    } catch {
      // A word that takes an object (the measure) is walked through `costWords` above.
    }
  }
  return out;
}

describe('no person, no internal name, no D3 claim, ever', () => {
  const strings = everyString();
  it('reaches many strings', () => {
    expect(strings.length).toBeGreaterThan(300);
  });
  it.each([
    ['a presser', /\bby (?!hand\b|a\b|the\b|use\b)[A-Za-z]+/],
    ['a person’s name', /Teagan|Matt\b/],
    ['a D-number, §, or phase token', /\bD\d{2,}\b|§|\bB0\d\b|\bMa\d+\b/],
    [
      'a field, table or registry name',
      /retainedBy|dormantPages|importRuns|cronRuns|standing_rollover|dryRunStanding|resumePass|ROLLOVER_|demote inactive|at the rollover/,
    ],
    ['dollars', /\$/],
    ['ice called safe or predicted', /\bsafe\b|skateable|good to go|all clear|\bice\b/i],
  ])('no %s', (_what, pattern) => {
    for (const s of strings) expect(s).not.toMatch(pattern);
  });
});

describe('Resume the pass is drawn exactly when the pass has stopped (property)', () => {
  const runArb = fc.option(
    fc.record({
      chainOpen: fc.option(fc.integer({ min: 0, max: 3 }), { nil: null }),
      quietMs: fc.integer({ min: 0, max: 3 * CRON_KILLED_AFTER_MS }),
    }),
    { nil: null },
  );
  const stateArb = fc.constantFrom('computing', 'open', 'done', 'ended') as fc.Arbitrary<
    PassRow['state']
  >;

  it('computing and its run stopped, closed or absent — and never otherwise', () => {
    fc.assert(
      fc.property(stateArb, runArb, fc.boolean(), (state, run, thisSeason) => {
        const pass = passOf({
          state,
          run:
            run === null
              ? null
              : {
                  runId: 'k19r' as never,
                  startedAt: NOW - 2 * DAY,
                  finishedAt: NOW - 2 * DAY,
                  outcome: 'ok',
                  trigger: 'cron',
                  chainOpen: run.chainOpen,
                  progressAt: run.chainOpen === null ? null : NOW - run.quietMs,
                  steps: run.chainOpen === null ? null : 2,
                },
        });
        const read = seasonsOf({
          seasons: [rowOf(2027), rowOf(thisSeason ? 2026 : 2025, { pass })],
        });
        const live =
          run === null || run.chainOpen === null
            ? null
            : chainLiveness(
                { open: run.chainOpen, steps: 2, progressAt: NOW - run.quietMs, lines: 0 },
                NOW,
              );
        const expected =
          thisSeason &&
          state === 'computing' &&
          (live === null || live === 'stopped' || live === 'closed');
        expect(resumeShown(read, NOW)).toBe(expected);
        expect(passStopped(pass, NOW)).toBe(
          state === 'computing' && (live === null || live === 'stopped' || live === 'closed'),
        );
      }),
      { numRuns: 500 },
    );
  });

  it('a read not in, or failed, draws no press', () => {
    expect(resumeShown(undefined, NOW)).toBe(false);
    expect(resumeShown(null, NOW)).toBe(false);
    expect(resumeShown(SEASONS_STOPPED, NOW)).toBe(true);
    expect(resumeShown(SEASONS, NOW)).toBe(false);
  });
});
