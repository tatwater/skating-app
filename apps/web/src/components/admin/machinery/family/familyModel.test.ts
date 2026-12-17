import { healthVerdict, RETENTION_GROUPS } from '@skating/core';
import { describe, expect, test } from 'vitest';

import { whenSlot } from '../crons/CronCard';
import { cronReading, sparseQuiet } from '../crons/cronModel';
import {
  ALL_OK_SUMMARY,
  DAY_MS,
  FAMILY_DAYS,
  FAMILY_SUMMARY,
  FAMILY_TODAY,
  FIXTURE_SPEC,
  FLOOR_DAYS,
  NOW,
  ZONE,
} from './familyFixtures';
import {
  type FamilySummaryCron,
  familyCountsOf,
  familyCronsOf,
  familyGroupsOf,
  familyRowOf,
  familyRunHeadline,
  familyStatsOf,
  nextWords,
  nothingToDoYet,
  runColumnsOf,
  scheduleOf,
  selectedJobOf,
  totalWords,
  troubleTone,
  urgentJob,
  weekBarsOf,
} from './familyModel';

const DAY = 86_400_000;
const crons = (summary = FAMILY_SUMMARY, days = FAMILY_DAYS, today = FAMILY_TODAY) =>
  familyCronsOf(FIXTURE_SPEC, summary.crons, days, today, NOW, ZONE);
const one = (job: string, list = crons()) => {
  const s = list.find((c) => c.job === job);
  if (s === undefined) throw new Error(`no ${job}`);
  return s;
};
const groups = () => familyGroupsOf(FIXTURE_SPEC, crons());
const row = (job: string) => {
  const r = groups()
    .flatMap((g) => g.rows)
    .find((x) => x.job === job);
  if (r === undefined) throw new Error(`no row ${job}`);
  return r;
};

describe('the list’s order', () => {
  test('is the spec’s groups and order, never re-sorted by state', () => {
    const g = groups();
    expect(g.map((x) => x.id)).toEqual(RETENTION_GROUPS.map((x) => x.id));
    expect(g.map((x) => x.rows.map((r) => r.job))).toEqual(RETENTION_GROUPS.map((x) => x.jobs));
    expect(g[0]?.title).toBe('Erases a user');
  });
  test('leaves out a cron the summary doesn’t carry, and a group left empty', () => {
    const without = FAMILY_SUMMARY.crons.filter((c) => c.job !== 'finalize account deletions');
    const list = familyCronsOf(FIXTURE_SPEC, without, FAMILY_DAYS, FAMILY_TODAY, NOW, ZONE);
    expect(list.some((c) => c.job === 'finalize account deletions')).toBe(false);
    expect(familyGroupsOf(FIXTURE_SPEC, list).map((g) => g.id)).toEqual([
      'deletesForGood',
      'markedExpired',
    ]);
  });
});

describe('the most urgent cron', () => {
  test('is the worst verdict first', () => {
    expect(urgentJob(crons())).toBe('sweep orphan photos');
  });
  test('then the oldest', () => {
    // Without the red one, two retry on their own: the purge’s trouble is older than the cache’s.
    const list = crons().filter((c) => c.job !== 'sweep orphan photos');
    expect(urgentJob(list)).toBe('purge removed photos');
    // All on time: the one that last ran longest ago (a daily sweep, early this morning).
    expect(urgentJob(crons(ALL_OK_SUMMARY))).toBe('purge last season notifications');
  });
  test('is `null` with no crons, and the URL’s pick wins when the family has it', () => {
    expect(urgentJob([])).toBeNull();
    expect(selectedJobOf(crons(), 'expire bounties')).toBe('expire bounties');
    expect(selectedJobOf(crons(), 'not ours' as never)).toBe('sweep orphan photos');
    expect(selectedJobOf(crons(), null)).toBe('sweep orphan photos');
  });
});

describe('a row', () => {
  test('a fixed-time cron: its next run in the viewer’s clock, its time with the zone its tooltip', () => {
    const r = row('sweep orphan photos');
    expect(r.schedule).toBe('Daily · next tomorrow 02:30');
    expect(r.scheduleTitle).toBe('Runs at 02:30 EDT');
    expect(r.when).toBe('Failed');
    expect(r.trouble).toEqual({ text: 'failed 3 times in a row · needs a person', tone: 'red' });
  });
  test('a six-hourly cron: its next run in the viewer’s clock, its four times with the zone its tooltip', () => {
    const r = row('prune forecast cache');
    expect(r.schedule).toBe('Every 6 hours · next 16:15');
    expect(r.scheduleTitle).toBe('Runs at 04:15, 10:15, 16:15 and 22:15 EDT');
    // Past the day's last time, the next is tomorrow's first.
    expect(
      scheduleOf(
        { sixHourly: { hourUTC: 2, minuteUTC: 5 } },
        { nextAt: Date.UTC(2026, 9, 15, 2, 5), lastAt: null },
        Date.UTC(2026, 9, 15, 0, 30),
        'UTC',
      ),
    ).toEqual({
      text: 'Every 6 hours · next 02:05',
      title: 'Runs at 02:05, 08:05, 14:05 and 20:05 UTC',
    });
  });
  test('a weekly cron whose weekday isn’t one: its time alone in the tooltip, and no made-up next day', () => {
    for (const dayOfWeek of [9, -1, 2.5]) {
      expect(
        scheduleOf(
          { weekly: { dayOfWeek, hourUTC: 5, minuteUTC: 0 } },
          { nextAt: Date.UTC(2027, 0, 17, 5, 0), lastAt: null },
          Date.UTC(2027, 0, 16, 12, 0),
          'America/New_York',
        ),
      ).toEqual({ text: 'Weekly', title: 'Runs at 00:00 EST' });
    }
    // A weekday that is one keeps its day in both.
    expect(
      scheduleOf(
        { weekly: { dayOfWeek: 0, hourUTC: 5, minuteUTC: 0 } },
        { nextAt: Date.UTC(2027, 0, 17, 5, 0), lastAt: null },
        Date.UTC(2027, 0, 16, 12, 0),
        'America/New_York',
      ),
    ).toEqual({ text: 'Weekly · next tomorrow 00:00', title: 'Runs at Sunday 00:00 EST' });
  });

  test('a fixed time’s tooltip moves with daylight saving, by its next run', () => {
    const daily = { daily: { hourUTC: 9, minuteUTC: 50 } };
    const none = { nextAt: null, lastAt: null };
    const ny = 'America/New_York';
    // Spring forward is 07:00 UTC on 14 Mar 2027.
    expect(scheduleOf(daily, none, Date.UTC(2027, 2, 13, 9, 0), ny).title).toBe(
      'Runs at 04:50 EST',
    );
    expect(scheduleOf(daily, none, Date.UTC(2027, 2, 13, 12, 0), ny).title).toBe(
      'Runs at 05:50 EDT',
    );
  });
  test('an interval cron: its interval and when it last ran, then the family’s sub-line', () => {
    const r = row('finalize account deletions');
    expect(r.schedule).toBe('Every hour · last 13:48');
    expect(r.scheduleTitle).toBeNull();
    expect(r.trouble).toBeNull();
    expect(r.when).toBe('24 min');
    expect(r.sub).toBe(`Every hour · last 13:48 · ${r.note}`);
  });
  test('work its own walk retries stays amber however old, with its age', () => {
    const r = row('purge removed photos');
    expect(r.verdict).toEqual(healthVerdict('retrying'));
    expect(r.trouble).toEqual({ text: '2 failing since Sun 11', tone: 'amber' });
    expect(r.when).toBe('Retrying');
  });
  test('a first failure retries on its own; a cron not recorded yet is quiet', () => {
    expect(row('prune forecast cache').trouble).toEqual({
      text: 'failed once · it’ll try again on its own',
      tone: 'amber',
    });
    const quiet = row('sweep photo files');
    expect(quiet.verdict.tone).toBe('quiet');
    expect(quiet.when).toBe('Not recorded yet');
    expect(quiet.trouble).toBeNull();
  });
});

describe('the bars', () => {
  test('a week, oldest first: red or amber on a day with trouble, today in its verdict’s tone', () => {
    const orphan = row('sweep orphan photos').bars;
    expect(orphan).toHaveLength(7);
    expect(orphan.map((b) => b.day)).toEqual(
      Array.from({ length: 7 }, (_, i) => DAY_MS - (6 - i) * DAY),
    );
    expect(orphan.map((b) => b.tone)).toEqual(['ok', 'ok', 'ok', 'ok', 'red', 'red', 'red']);
    const cache = row('prune forecast cache').bars;
    expect(cache.map((b) => b.tone)).toEqual(['ok', 'ok', 'ok', 'amber', 'ok', 'ok', 'amber']);
    expect(row('finalize account deletions').bars.at(-1)?.tone).toBe('ok');
  });
  test('each day’s count of the spec’s bar key', () => {
    const bars = row('expire bounties').bars;
    const day1 = FAMILY_DAYS.days.find((d) => d.day === DAY_MS - DAY);
    const expected = day1?.work.find((w) => w.job === 'expire bounties')?.counts.expired;
    expect(bars.at(-2)?.value).toBe(expected);
  });
  test('a day the rollup skipped is no record; so is every day while a read isn’t in', () => {
    const list = crons(FAMILY_SUMMARY, FLOOR_DAYS);
    const r = familyGroupsOf(FIXTURE_SPEC, list)[0]?.rows[0];
    // Missing days 5 and 6 sit at the strip's first two places.
    expect(r?.bars.slice(0, 2).map((b) => b.tone)).toEqual(['none', 'none']);
    const unread = familyCronsOf(FIXTURE_SPEC, FAMILY_SUMMARY.crons, undefined, FAMILY_TODAY, NOW);
    const rows = familyGroupsOf(FIXTURE_SPEC, unread).flatMap((g) => g.rows);
    expect(rows.every((x) => x.bars.every((b) => b.tone === 'none' && b.value === 0))).toBe(true);
  });
  test('a day rolled up before work was kept is no record, never a quiet day', () => {
    const days = FAMILY_DAYS.days.map((d) =>
      d.day === DAY_MS - DAY ? { ...d, work: [], recorded: false } : d,
    );
    const bars = weekBarsOf(
      'expire bounties',
      'expired',
      days,
      undefined,
      healthVerdict('ok'),
      NOW,
    );
    expect(bars.at(-2)).toEqual({ day: DAY_MS - DAY, value: 0, tone: 'none' });
    expect(bars.at(-3)?.tone).toBe('ok');
  });
  test('today is no record when today’s answer is for another day', () => {
    const bars = weekBarsOf(
      'expire bounties',
      'expired',
      FAMILY_DAYS.days,
      { day: DAY_MS - DAY, work: [] },
      healthVerdict('ok'),
      NOW,
    );
    expect(bars.at(-1)).toEqual({ day: DAY_MS, value: 0, tone: 'none' });
  });
  test('today counted since a start or restart today is partial: its value a floor', () => {
    const today = {
      day: DAY_MS,
      work: [{ job: 'expire bounties', runs: 1, worked: 1, capped: false, counts: { expired: 4 } }],
    };
    const whole = weekBarsOf(
      'expire bounties',
      'expired',
      FAMILY_DAYS.days,
      today,
      healthVerdict('ok'),
      NOW,
    );
    expect(whole.at(-1)).toEqual({ day: DAY_MS, value: 4, tone: 'ok' });
    const partial = weekBarsOf(
      'expire bounties',
      'expired',
      FAMILY_DAYS.days,
      { ...today, recorded: false },
      healthVerdict('ok'),
      NOW,
    );
    expect(partial.at(-1)).toEqual({ day: DAY_MS, value: 4, tone: 'ok', partial: true });
  });
  test('a day’s trouble is red when a failure stayed, a tick was killed or it stalled', () => {
    const base = { job: 'x', failed: 0, killed: 0, recovered: 0, stalledSpells: 0 };
    expect(troubleTone({ ...base, failed: 1, recovered: 1 })).toBe('amber');
    expect(troubleTone({ ...base, failed: 2, recovered: 1 })).toBe('red');
    expect(troubleTone({ ...base, killed: 1 })).toBe('red');
    expect(troubleTone({ ...base, stalledSpells: 1 })).toBe('red');
    expect(troubleTone(base)).toBe('amber');
  });
});

describe('totals', () => {
  test('a floor reads *at least N*', () => {
    expect(totalWords(6, false)).toBe('6');
    expect(totalWords(1_234, true)).toBe('at least 1,234');
  });
  test('the last 30 days: a skipped day makes the total a floor', () => {
    const month = familyStatsOf(
      FIXTURE_SPEC,
      one('expire bounties', crons(FAMILY_SUMMARY, FLOOR_DAYS)),
    )[2];
    expect(month?.label).toBe('Last 30 UTC days');
    expect(month?.value).toMatch(/^at least \d+$/);
    expect(month?.unit).toBe('expired');
    const whole = familyStatsOf(FIXTURE_SPEC, one('expire bounties'))[2];
    expect(whole?.value).toMatch(/^\d+$/);
    expect(whole?.sub).toMatch(/runs that changed something$/);
  });
  test('the last 30 days: a day rolled up before work was kept makes the total a floor', () => {
    const days = {
      ...FAMILY_DAYS,
      days: FAMILY_DAYS.days.map((d) =>
        d.day === DAY_MS - 10 * DAY ? { ...d, work: [], recorded: false } : d,
      ),
    };
    const month = familyStatsOf(FIXTURE_SPEC, one('expire bounties', crons(FAMILY_SUMMARY, days)));
    expect(month[2]?.value).toMatch(/^at least \d+$/);
  });
  test('a floor’s runs are a floor too, and a floor of none says nothing', () => {
    const base = one('expire bounties', crons(FAMILY_SUMMARY, FLOOR_DAYS));
    const floor = { ...base.month, floor: true };
    expect(familyStatsOf(FIXTURE_SPEC, { ...base, month: { ...floor, worked: 3 } })[2]?.sub).toBe(
      'at least 3 runs that changed something',
    );
    const none = familyStatsOf(FIXTURE_SPEC, { ...base, month: { ...floor, worked: 0 } })[2];
    expect(none?.sub).toBeUndefined();
    expect(none?.value).toMatch(/^at least/);
  });
  test('nothing is drawn as current while a day read isn’t in', () => {
    const unread = familyCronsOf(FIXTURE_SPEC, FAMILY_SUMMARY.crons, FAMILY_DAYS, undefined, NOW);
    const month = familyStatsOf(FIXTURE_SPEC, one('expire bounties', unread))[2];
    expect(month).toMatchObject({ value: '—', tone: 'dim' });
  });
});

describe('the detail’s stats', () => {
  test('a failed daily sweep: its streak across days, in red', () => {
    const [last, clean] = familyStatsOf(FIXTURE_SPEC, one('sweep orphan photos'));
    expect(last).toMatchObject({
      value: 'Failed',
      tone: 'bad',
      sub: '02:30 · failed 3 days running',
    });
    expect(clean).toMatchObject({ value: 'Sun 11', sub: '02:30' });
  });
  test('a six-hourly cron failing once: in amber, never *days running*', () => {
    const [last] = familyStatsOf(FIXTURE_SPEC, one('prune forecast cache'));
    expect(last).toMatchObject({ value: 'Failed', tone: 'warn', sub: '10:15 · failed once' });
    const twice = one('prune forecast cache');
    const again = familyStatsOf(FIXTURE_SPEC, {
      ...twice,
      reading: { ...twice.reading, facts: { ...twice.reading.facts, failStreak: 2 } },
    })[0];
    expect(again?.sub).toBe('10:15 · failed 2 times in a row');
  });
  test('a tick still open is the last run, never the one before it described at its start', () => {
    const base = one('sweep orphan photos');
    const at = (word: 'failed' | 'cutOff') => ({
      ...base,
      verdict: healthVerdict(word),
      cron: {
        ...base.cron,
        inputs: { ...base.cron.inputs, runningSince: NOW - 5 * 60_000 },
      },
    });
    // Failing three nights, tonight's tick running: *Running*, from when it began.
    expect(familyStatsOf(FIXTURE_SPEC, at('failed'))[0]).toMatchObject({
      value: 'Running',
      sub: '14:07',
    });
    // Silent past the limit: *Cut off*, in the verdict's tone — not the night before's outcome.
    const cut = familyStatsOf(FIXTURE_SPEC, at('cutOff'))[0];
    expect(cut).toMatchObject({ value: 'Cut off', sub: '14:07' });
    expect(cut?.sub).not.toMatch(/failed|nothing to do/);
  });
  test('a good tick says whether it changed something; nothing recorded says *Not yet*', () => {
    expect(familyStatsOf(FIXTURE_SPEC, one('finalize account deletions'))[0]).toMatchObject({
      value: 'Today',
      sub: '13:48 · did something',
    });
    expect(familyStatsOf(FIXTURE_SPEC, one('purge last season notifications'))[0]).toMatchObject({
      sub: '02:00 · nothing to do',
    });
    const files = familyStatsOf(FIXTURE_SPEC, one('sweep photo files'));
    expect(files[0]).toMatchObject({ value: 'Not yet', tone: 'dim' });
    expect(files[1]).toMatchObject({ value: 'Not yet', tone: 'dim' });
  });
});

describe('a sparse cron’s quiet tick', () => {
  // The hourly finalize, recorded sparse: its last tick (24 min ago) was quiet, no run at it.
  const sparse = (over: Partial<FamilySummaryCron> = {}, now = NOW) => {
    const base = one('finalize account deletions');
    return {
      ...base,
      now,
      cron: { ...base.cron, record: 'sparse' as const, lastRun: null, ...over },
    };
  };
  const TICK = one('finalize account deletions').cron.inputs.lastTickAt as number;

  test('reads *Within the hour* in the schedule, the row’s age and the Last run stat', () => {
    const s = sparse();
    expect(sparseQuiet(s.cron, s.now)).toBe(true);
    const r = familyRowOf(FIXTURE_SPEC, s);
    expect(r.schedule).toBe('Every hour · last within the hour');
    expect(r.when).toBe('< 1 h');
    expect(familyStatsOf(FIXTURE_SPEC, s)[0]).toMatchObject({
      value: 'Within the hour',
      sub: 'nothing to do',
    });
    expect(familyStatsOf(FIXTURE_SPEC, s)[0]).not.toHaveProperty('tone');
  });
  test('a run, a failure, a cut-off or an open tick keeps its own time', () => {
    const lastRun = one('finalize account deletions').cron.lastRun;
    if (lastRun === null) throw new Error('the fixture’s finalize has a run');
    const ran = sparse({ lastRun: { ...lastRun, startedAt: TICK } });
    expect(sparseQuiet(ran.cron, NOW)).toBe(false);
    expect(familyRowOf(FIXTURE_SPEC, ran).schedule).toBe('Every hour · last 13:48');
    expect(familyStatsOf(FIXTURE_SPEC, ran)[0]).toMatchObject({ sub: '13:48 · did something' });
    for (const lastOutcome of ['failed', 'killed'] as const) {
      const base = sparse();
      const bad = sparse({ inputs: { ...base.cron.inputs, lastOutcome } });
      expect(sparseQuiet(bad.cron, NOW)).toBe(false);
    }
    const base = sparse();
    const open = sparse({ inputs: { ...base.cron.inputs, runningSince: NOW - 60_000 } });
    expect(sparseQuiet(open.cron, NOW)).toBe(false);
    // An open tick older than the last one recorded is stale: the quiet tick still reads.
    const stale = sparse({ inputs: { ...base.cron.inputs, runningSince: TICK - 60_000 } });
    expect(sparseQuiet(stale.cron, NOW)).toBe(true);
  });
  test('an every-tick cron, no tick, or a tick past the hour keeps its own time', () => {
    const every = sparse({ record: 'every' as never });
    expect(sparseQuiet(every.cron, NOW)).toBe(false);
    expect(familyRowOf(FIXTURE_SPEC, every).when).toBe('24 min');
    const base = sparse();
    const none = sparse({ inputs: { ...base.cron.inputs, lastTickAt: undefined } });
    expect(sparseQuiet(none.cron, NOW)).toBe(false);
    // An hour after the kept tick the cron is late, and the tick's own time is the honest word.
    const late = sparse({}, TICK + 60 * 60_000);
    expect(sparseQuiet(late.cron, late.now)).toBe(false);
    expect(sparseQuiet(late.cron, TICK + 60 * 60_000 - 1)).toBe(true);
    expect(familyRowOf(FIXTURE_SPEC, late).schedule).toBe('Every hour · last 13:48');
  });
  test('a fixed-time sparse cron’s schedule names its next run, its stat the hour', () => {
    const base = one('prune oauth states');
    const inputs = { ...base.cron.inputs, lastTickAt: NOW - 10 * 60_000 };
    const s = { ...base, cron: { ...base.cron, record: 'sparse' as const, lastRun: null, inputs } };
    expect(sparseQuiet(s.cron, s.now)).toBe(true);
    expect(familyRowOf(FIXTURE_SPEC, s).schedule).toBe(familyRowOf(FIXTURE_SPEC, base).schedule);
    expect(familyRowOf(FIXTURE_SPEC, s).schedule).toMatch(/^Every 6 hours · next /);
    expect(familyStatsOf(FIXTURE_SPEC, s)[0]).toMatchObject({ value: 'Within the hour' });
  });
  test('the cron card’s time slot (Notifications’ flush, Health’s cards) reads it the same', () => {
    const s = sparse();
    const reading = cronReading(s.cron, NOW);
    expect(whenSlot(reading, NOW, ZONE, s.cron)).toEqual({
      text: 'Within the hour',
      hidden: whenSlot(reading, NOW, ZONE).hidden,
    });
    // Without the cron, or for one that ran at its tick, the slot keeps the tick's clock.
    expect(whenSlot(reading, NOW, ZONE).text).toBe('13:48');
    const ran = { ...s.cron, lastRun: { startedAt: TICK, outcome: 'ok' } };
    expect(whenSlot(cronReading(ran as never, NOW), NOW, ZONE, ran).text).toBe('13:48');
  });
});

describe('the runs', () => {
  test('a chained run’s passes are its outcome’s words, never a column', () => {
    expect(familyRunHeadline({ outcome: 'ok', counts: { deleted: 1_200, passes: 3 } })).toBe(
      '1,200 deleted · First pass · 3 more followed',
    );
    expect(familyRunHeadline({ outcome: 'ok', counts: { passes: 1 } })).toBe(
      'First pass · 1 more followed',
    );
    expect(familyRunHeadline({ outcome: 'ok', counts: { deleted: 2 } })).toBeNull();
    expect(familyRunHeadline({ outcome: 'ok', counts: null })).toBeNull();
    expect(familyRunHeadline({ outcome: 'failed', counts: { passes: 2 } })).toBeNull();
    expect(runColumnsOf(FIXTURE_SPEC, 'prune weather cache').map((c) => c.key)).toEqual([
      'deleted',
    ]);
    expect(runColumnsOf({}, 'x')).toEqual([]);
  });
  test('a cron with no run and no failure has nothing to do yet', () => {
    expect(nothingToDoYet(one('purge last season notifications').cron)).toBe(true);
    expect(nothingToDoYet(one('sweep orphan photos').cron)).toBe(false);
    expect(nothingToDoYet(one('finalize account deletions').cron)).toBe(false);
  });
});

describe('words', () => {
  test('the head’s counts are core’s', () => {
    expect(familyCountsOf(crons())).toEqual({ needsHand: 1, retrying: 2 });
  });
  test('a next run: today, tomorrow, else its weekday', () => {
    expect(nextWords(NOW + 3_600_000, NOW, ZONE)).toBe('15:12');
    expect(nextWords(NOW + DAY, NOW, ZONE)).toBe('tomorrow 14:12');
    // The night the clocks fall back (a 25-hour day): tomorrow is still tomorrow.
    expect(
      nextWords(Date.UTC(2026, 10, 2, 7, 30), Date.UTC(2026, 10, 1, 4, 30), 'America/New_York'),
    ).toBe('tomorrow 02:30');
    // And late the evening before they spring forward (tomorrow is a 23-hour day).
    expect(
      nextWords(Date.UTC(2027, 2, 14, 7, 30), Date.UTC(2027, 2, 14, 4, 30), 'America/New_York'),
    ).toBe('tomorrow 03:30');
    expect(nextWords(NOW + 3 * DAY, NOW, ZONE)).toBe('Saturday 14:12');
  });
  test('a weekly schedule names its day; an interval with no tick says only its interval', () => {
    expect(
      scheduleOf(
        { weekly: { dayOfWeek: 0, hourUTC: 5, minuteUTC: 0 } },
        { nextAt: null, lastAt: null },
        NOW,
        ZONE,
      ),
    ).toEqual({ text: 'Weekly', title: 'Runs at Sunday 01:00 EDT' });
    expect(scheduleOf({ every: 6 * 3_600_000 }, { nextAt: null, lastAt: null }, NOW, ZONE)).toEqual(
      {
        text: 'Every 6 hours',
        title: null,
      },
    );
  });
});
