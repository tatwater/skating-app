import { PRIVACY_COUNTS, PRIVACY_JOBS, type PrivacyJob } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type FamilyCronState, familyCronsOf } from '../family/familyModel';
import type { HealthSummaryView } from '../machineryTypes';
import {
  CAPPED_HEAD,
  EMPTY_HEAD,
  FAILED_SUMMARY,
  FLOOR_DAYS,
  FRESH_PARKED,
  HEAD,
  NO_SETTLEMENTS,
  NOT_COUNTED_HEAD,
  NOTHING_PARKED,
  NOW,
  PARKED,
  PARKED_SUMMARY,
  PRIVACY_DAYS,
  PRIVACY_SUMMARY,
  PRIVACY_TODAY,
  SETTLEMENTS,
  UPLOADERS,
  ZONE,
} from './privacyFixtures';
import {
  actionOf,
  BAR_COUNT,
  cappedWords,
  dailyRetryClock,
  dailyRetryOf,
  ERASED_KEY_OF,
  erasedBreakdown,
  failedLockupOf,
  flowOf,
  headStatsOf,
  heldStatOf,
  kindRowsOf,
  owedRowsOf,
  type PrivacyReads,
  parkedItemRowsOf,
  parkedLockupOf,
  parkedSettlementRowsOf,
  parkedTotalOf,
  runColumnsOf,
  shortId,
  statsOf,
  subLineOf,
} from './privacyModel';
import { privacySpecOf } from './privacySpec';
import * as P from './privacyWords';

type ParkedItem = (typeof PARKED.items)[number];
type OwedSettlement = (typeof SETTLEMENTS.owed)[number];

const READS: PrivacyReads = {
  head: HEAD,
  settlements: NO_SETTLEMENTS,
  parked: NOTHING_PARKED,
  dailyRetry: dailyRetryOf(PRIVACY_SUMMARY.crons),
};
const NOTHING: PrivacyReads = {
  head: undefined,
  settlements: undefined,
  parked: undefined,
  dailyRetry: null,
};
const SPEC = privacySpecOf({
  ...READS,
  failures: { head: null, settlements: null, parked: null },
});

/** `days: null`: the day reads aren't in. */
function statesOf(
  summary: HealthSummaryView = PRIVACY_SUMMARY,
  days: typeof PRIVACY_DAYS | null = PRIVACY_DAYS,
): FamilyCronState<PrivacyJob>[] {
  return familyCronsOf(
    SPEC,
    summary.crons.filter((c) => c.family === 'privacy'),
    days ?? undefined,
    PRIVACY_TODAY,
    NOW,
    ZONE,
  );
}
const stateOf = (
  job: PrivacyJob,
  summary?: HealthSummaryView,
  days?: typeof PRIVACY_DAYS | null,
) => {
  const s = statesOf(summary, days).find((c) => c.job === job);
  if (s === undefined) throw new Error(`no ${job}`);
  return s;
};

describe('the counts', () => {
  it('every bar count and run column is a key its cron reports; no Took', () => {
    for (const job of PRIVACY_JOBS) {
      const keys = PRIVACY_COUNTS[job].keys as readonly string[];
      expect(keys).toContain(BAR_COUNT[job]);
      for (const c of runColumnsOf(job)) {
        expect(keys).toContain(c.key);
        expect(c.label).toBe(P.COUNT_LABEL[c.key]);
      }
      expect(runColumnsOf(job).map((c) => c.label)).not.toContain('Took');
    }
  });

  it('the erased kinds are the erasure’s report keys', () => {
    const keys = PRIVACY_COUNTS['erase withdrawn content'].keys as readonly string[];
    for (const key of Object.values(ERASED_KEY_OF)) expect(keys).toContain(key);
  });

  it('a breakdown names the two biggest kinds and sums the rest', () => {
    expect(erasedBreakdown({})).toBeNull();
    expect(erasedBreakdown({ erasedComment: 1 })).toBe('1 comment');
    expect(
      erasedBreakdown({ erasedComment: 26, erasedReport: 11, erasedHazard: 3, erasedFlag: 1 }),
    ).toBe('26 comments · 11 reports · 4 more');
  });

  it('property: a breakdown’s numbers always sum to the erased total', () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.constantFrom(...Object.values(ERASED_KEY_OF)), fc.nat(500)),
        (counts) => {
          const total = Object.values(counts).reduce((n, x) => n + x, 0);
          const words = erasedBreakdown(counts);
          if (total === 0) {
            expect(words).toBeNull();
            return;
          }
          const sum = (words ?? '')
            .split(' · ')
            .map((p) => Number.parseInt(p.replaceAll(',', ''), 10))
            .reduce((n, x) => n + x, 0);
          expect(sum).toBe(total);
        },
      ),
    );
  });

  it('short ids, capped words', () => {
    expect(shortId('kd81xq2w7vb5r3q')).toBe('kd81…r3q');
    expect(shortId('short')).toBe('short');
    expect(cappedWords({ n: 100, capped: true })).toBe('100+');
    expect(cappedWords({ n: 1_200, capped: false })).toBe('1,200');
  });
});

describe('the head', () => {
  it('the five numbers: waiting, held back, erased and settled over 30 UTC days, the consent record', () => {
    const stats = headStatsOf(HEAD, statesOf(), ZONE);
    expect(stats.map((s) => s.key)).toEqual(['waiting', 'held', 'erased', 'settled', 'consent']);
    const [waiting, held, erased, settled, consent] = stats;
    expect(waiting).toMatchObject({ value: '9', unit: 'items', sub: 'First due Tue 20 Oct' });
    expect(held).toMatchObject({
      label: 'Held back',
      value: '2',
      unit: 'items',
      sub: 'A decision or a flag keeps them',
    });
    expect(erased?.label).toBe(P.HEAD_ERASED);
    expect(erased?.sub).toMatch(/comments · \d+ reports/);
    expect(settled?.unit).toBe(P.DELETED);
    expect(settled?.sub).toMatch(/kept · still in use or held/);
    expect(consent).toMatchObject({ value: P.NOTHING_DUE, sub: 'First purge in 2032' });
  });

  it('a count no read gave is —, never zero', () => {
    const stats = headStatsOf(undefined, statesOf(PRIVACY_SUMMARY, null), ZONE);
    expect(stats.every((s) => s.value === '—' && s.tone === 'dim')).toBe(true);
  });

  it('capped and short: 100+, at least N, a day not counted', () => {
    const stats = headStatsOf(CAPPED_HEAD, statesOf(PRIVACY_SUMMARY, FLOOR_DAYS), ZONE);
    expect(stats[0]?.value).toBe('104+');
    expect(stats[2]?.value).toMatch(/^at least /);
    expect(stats[2]?.sub).toBe(P.DAYS_NOT_COUNTED);
    expect(stats[3]?.sub).toBe(P.DAYS_NOT_COUNTED);
  });

  it('held back: a floor where a kind was capped, one item, none, and not counted yet as —', () => {
    expect(heldStatOf({ ...HEAD, held: { n: 100, capped: true } })).toMatchObject({
      value: '100+',
      unit: 'items',
      sub: P.HELD_WHY,
    });
    expect(heldStatOf({ ...HEAD, held: { n: 1, capped: false } })).toMatchObject({
      value: '1',
      unit: 'item',
    });
    expect(heldStatOf(EMPTY_HEAD)).toMatchObject({ value: '0', sub: P.NOTHING_HELD });
    // The server can't count it whole yet: never a number short of the truth.
    expect(heldStatOf(NOT_COUNTED_HEAD)).toEqual({
      key: 'held',
      label: P.HEAD_HELD,
      value: '—',
      tone: 'dim',
      sub: P.NOT_COUNTED_YET,
    });
    expect(heldStatOf(undefined)).toMatchObject({ value: '—', tone: 'dim' });
    expect(heldStatOf(undefined).sub).toBeUndefined();
  });

  it('nothing waiting, nobody finalized; records due', () => {
    const empty = headStatsOf(EMPTY_HEAD, statesOf(), ZONE);
    expect(empty[0]?.sub).toBe(P.NOTHING_WAITING);
    expect(empty[4]?.sub).toBe(P.NONE_CUT_YET);
    const due = headStatsOf(
      { ...HEAD, consent: { ...HEAD.consent, due: { n: 1, capped: false } } },
      statesOf(),
      ZONE,
    );
    expect(due[4]).toMatchObject({ value: '1', unit: 'record', sub: P.PURGE_NEXT_MORNING });
  });
});

describe('a row’s sub-line', () => {
  it('each cron’s week, the retry’s parked work, the purge’s year', () => {
    const line = (job: PrivacyJob, reads: PrivacyReads = READS) =>
      subLineOf(job, stateOf(job), reads);
    expect(line('erase withdrawn content')).toMatch(/^\d+ erased this week$/);
    expect(line('settle photos erasure let go of')).toMatch(/photos? deleted this week$/);
    expect(line('retry parked erasure work')).toBe(P.NOTHING_PARKED);
    expect(line('retry parked erasure work', { ...READS, parked: PARKED })).toBe('3 parked');
    expect(line('prune terms readings')).toMatch(/^\d+ this week$/);
    expect(line('purge due consent records')).toBe('nothing due until 2032');
    expect(line('purge due consent records', { ...READS, head: EMPTY_HEAD })).toBe(
      P.NOTHING_DUE_ROW,
    );
    expect(
      line('purge due consent records', {
        ...READS,
        head: { ...HEAD, consent: { ...HEAD.consent, due: { n: 2, capped: false } } },
      }),
    ).toBe('2 due');
  });

  it('a week with nothing says so; no day reads, no week', () => {
    const quiet = {
      ...stateOf('erase withdrawn content'),
      week: { ...stateOf('erase withdrawn content').week, counts: {} },
    };
    expect(subLineOf('erase withdrawn content', quiet, READS)).toBe(P.NONE_THIS_WEEK);
    const uncounted = stateOf('erase withdrawn content', PRIVACY_SUMMARY, null);
    expect(subLineOf('erase withdrawn content', uncounted, READS)).toBeNull();
    expect(subLineOf('retry parked erasure work', uncounted, NOTHING)).toBeNull();
  });

  it('the retry’s week: tried and freed', () => {
    const retry = stateOf('retry parked erasure work');
    const tried = { ...retry, week: { ...retry.week, counts: { tried: 2, freed: 0 } } };
    expect(subLineOf('retry parked erasure work', tried, READS)).toBe(
      'nothing parked · tried 2 this week, freed 0',
    );
  });
});

describe('the detail’s stats', () => {
  it('the erasure: Due now; Parked in red while items are parked, since the oldest', () => {
    expect(statsOf('erase withdrawn content', stateOf('erase withdrawn content'), READS)).toEqual([
      {
        key: 'dueNow',
        label: P.STAT_DUE_NOW,
        value: '0',
        unit: 'items',
        sub: P.NOTHING_PAST_30,
      },
    ]);
    const parked = stateOf('erase withdrawn content', PARKED_SUMMARY);
    const stats = statsOf('erase withdrawn content', parked, { ...READS, parked: FRESH_PARKED });
    expect(stats[1]).toMatchObject({
      key: 'parked',
      value: '2',
      tone: 'bad',
      sub: 'Out of tries since Today',
    });
    // Retried items: when they first parked isn't kept, so no day is said.
    const retried = statsOf('erase withdrawn content', parked, { ...READS, parked: PARKED });
    expect(retried[1]?.sub).toBeUndefined();
  });

  it('the settlement: Owed, red while one is parked', () => {
    const owed = statsOf(
      'settle photos erasure let go of',
      stateOf('settle photos erasure let go of'),
      {
        ...READS,
        settlements: SETTLEMENTS,
        parked: {
          ...PARKED,
          settlements: PARKED.settlements.map((s) => ({ ...s, dailyRetriedAt: null })),
        },
      },
    );
    expect(owed[0]).toMatchObject({ value: '3', unit: 'uploaders', tone: 'bad' });
    expect(owed[0]?.sub).toMatch(/^2 moving · 1 parked since /);
    const none = statsOf(
      'settle photos erasure let go of',
      stateOf('settle photos erasure let go of'),
      READS,
    );
    expect(none[0]).toMatchObject({ value: '0', sub: P.NOBODY_OWED });
    expect(none[0]?.tone).toBeUndefined();
  });

  it('the retry, the prune, the purge', () => {
    const retry = statsOf('retry parked erasure work', stateOf('retry parked erasure work'), {
      ...READS,
      parked: PARKED,
    });
    expect(retry[0]).toMatchObject({ value: '3', tone: 'bad', sub: P.PARKED_WHAT });
    expect(
      statsOf('prune terms readings', stateOf('prune terms readings'), READS)[0],
    ).toMatchObject({
      value: '3',
      unit: 'readings',
    });
    const purge = stateOf('purge due consent records');
    expect(statsOf('purge due consent records', purge, READS)[0]).toMatchObject({
      label: P.STAT_FIRST_DUE,
      value: '2032',
    });
    expect(
      statsOf('purge due consent records', purge, { ...READS, head: EMPTY_HEAD })[0],
    ).toMatchObject({
      value: '—',
      tone: 'dim',
    });
    expect(
      statsOf('purge due consent records', purge, {
        ...READS,
        head: { ...HEAD, consent: { ...HEAD.consent, due: { n: 3, capped: false } } },
      })[0],
    ).toMatchObject({ label: P.STAT_DUE_NOW, value: '3', unit: 'records' });
  });

  it('a read not in draws none of its stats', () => {
    for (const job of PRIVACY_JOBS) expect(statsOf(job, stateOf(job), NOTHING)).toEqual([]);
  });
});

describe('by kind, parked, the lockups', () => {
  it('By kind: seven kinds in the board’s order, zeros dim', () => {
    const rows = kindRowsOf(HEAD, ZONE);
    expect(rows.map((r) => r.label)).toEqual([
      'Reports',
      'Posts',
      'Comments',
      'Hazards',
      'Flags',
      'Requests',
      'Access alerts',
    ]);
    expect(rows[0]).toMatchObject({
      waiting: '2',
      due: '0',
      held: '1',
      nextDue: 'Tue 20 Oct',
      lit: true,
    });
    expect(rows[1]).toMatchObject({ held: '0', nextDue: '', lit: false });
    expect(rows.map((r) => r.held)).toEqual(['1', '0', '0', '1', '0', '0', '0']);
  });

  it('By kind: held lights a kind with nothing waiting, and is — while not counted', () => {
    const onlyHeld = kindRowsOf(
      {
        ...EMPTY_HEAD,
        kinds: EMPTY_HEAD.kinds.map((k) =>
          k.kind === 'post' ? { ...k, held: { n: 100, capped: true } } : k,
        ),
      },
      ZONE,
    );
    expect(onlyHeld[1]).toMatchObject({ held: '100+', lit: true });
    expect(kindRowsOf(NOT_COUNTED_HEAD, ZONE).map((r) => r.held)).toEqual(Array(7).fill('—'));
  });

  it('parked items: oldest first, a retried one Earlier and Failed again, a fresh one Not yet', () => {
    const rows = parkedItemRowsOf(PARKED, NOW, ZONE);
    expect(rows.map((r) => r.item)).toEqual(['Comment', 'Report']);
    expect(rows[0]).toMatchObject({
      itemSub: 'kd81…r3q',
      tries: '3 / 3',
      parkedAt: P.EARLIER,
      retry: { when: '05:40', what: 'Failed again' },
      error: { cls: 'OverBudget' },
    });
    expect(rows[1]).toMatchObject({ parkedAt: '08:58', retry: { when: 'Not yet' } });
    expect(parkedTotalOf(PARKED)).toEqual({ n: 3, capped: false });
  });

  it('parked settlements: an uploader’s id over its step, or a piece', () => {
    const [own] = parkedSettlementRowsOf(PARKED, SETTLEMENTS, NOW, ZONE, 'uploader');
    expect(own).toMatchObject({
      item: 'k57x…9mp',
      itemSub: 'At reading their hazards',
      mono: true,
    });
    const [unread] = parkedSettlementRowsOf(PARKED, undefined, NOW, ZONE, 'uploader');
    expect(unread?.itemSub).toBe('');
    const [piece] = parkedSettlementRowsOf(PARKED, SETTLEMENTS, NOW, ZONE, 'piece');
    expect(piece).toMatchObject({
      item: P.PHOTO_SETTLEMENT,
      itemSub: 'k57x…9mp',
      id: UPLOADERS.parked,
    });
  });

  it('a retried row leads the never-retried ones, whatever time it was re-stamped', () => {
    const [retried, fresh] = PARKED.items as [ParkedItem, ParkedItem];
    const later = {
      ...PARKED,
      items: [fresh, { ...retried, lastTriedAt: NOW, dailyRetriedAt: NOW }],
    };
    expect(parkedItemRowsOf(later, NOW, ZONE).map((r) => r.item)).toEqual(['Comment', 'Report']);
  });

  it('the parked lockup: the oldest item, its tries, its error with kind and id', () => {
    expect(parkedLockupOf(NOTHING_PARKED, ZONE)).toBeNull();
    // Retried: when it first parked is lost, as its row says.
    expect(parkedLockupOf(PARKED, ZONE)).toEqual({
      title: `Parked · ${P.EARLIER}`,
      aside: '3 / 3 tries spent',
      message: 'Ran past its read limit',
      trace: ['OverBudget · comment kd81…r3q'],
      note: P.NOTHING_HALF_DONE,
    });
    expect(parkedLockupOf(FRESH_PARKED, ZONE)?.title).toBe('Parked · Wed 14 Oct 08:58');
  });

  it('the failed lockup: its streak and its error; none while all is well', () => {
    expect(
      failedLockupOf('erase withdrawn content', stateOf('erase withdrawn content')),
    ).toBeNull();
    const failed = failedLockupOf(
      'erase withdrawn content',
      stateOf('erase withdrawn content', FAILED_SUMMARY),
    );
    expect(failed).toMatchObject({
      title: 'Failed · Wed 14 Oct 13:58',
      aside: '3 in a row',
      message: 'A pass erased nothing and made no progress',
      note: P.FAILED_NOTE['erase withdrawn content'],
    });
  });
});

describe('the settlement', () => {
  it('the oldest moving settlement’s place: done, now, next, last', () => {
    const flow = flowOf(SETTLEMENTS);
    expect(flow?.uploader).toBe('k2m9…d4c');
    expect(flow?.steps.map((s) => [s.state, s.sub])).toEqual([
      ['done', 'Done · 2 photos owed'],
      ['now', 'Now'],
      ['next', 'Next'],
      ['next', 'Last'],
    ]);
    const taking = flowOf({ ...SETTLEMENTS, owed: SETTLEMENTS.owed.slice(1) });
    expect(taking?.steps.map((s) => s.sub)).toEqual(['Now', 'Next', 'Then', 'Last']);
    expect(flowOf(NO_SETTLEMENTS)).toBeNull();
    // Clearing its debts it holds no photos to count: its first step says only Done.
    const [first] = SETTLEMENTS.owed as [OwedSettlement];
    const clearing = flowOf({
      ...SETTLEMENTS,
      owed: [{ ...first, phase: 'clear', photos: null }],
    });
    expect(clearing?.steps.map((s) => s.sub)).toEqual(['Done', 'Done', 'Done', 'Now']);
    expect(clearing?.steps.map((s) => s.title)).toEqual([
      'Take the debts',
      'Read their Reports',
      'Read their hazards, delete the unused',
      'Clear the paid debts',
    ]);
  });

  it('Owed: step words, the parked one red, tries and since', () => {
    const rows = owedRowsOf(SETTLEMENTS, NOW, ZONE);
    expect(rows.map((r) => r.step)).toEqual([
      'Reading their Reports',
      'Taking the debts',
      'Parked at reading their hazards',
    ]);
    expect(rows[2]).toMatchObject({ parked: true, tries: '3 / 3', photos: '4' });
    // Taking its debts it holds no photos yet: unknown, never 0.
    expect(rows[1]?.photos).toBe('—');
    expect(rows[0]?.since).toBe('13:58');
  });
});

describe('the bar', () => {
  it('the retry is always Health’s press; the erasure and settlement while they hold parked work', () => {
    const retry = actionOf(
      'retry parked erasure work',
      stateOf('retry parked erasure work'),
      READS.dailyRetry,
    );
    expect(retry).toMatchObject({
      kind: 'runNow',
      job: 'retry parked erasure work',
      label: 'Retry parked now',
      noun: 'Parked work',
      what: 'Tries the parked items and photo settlements again now. Otherwise the daily retry runs at 05:40.',
    });
    expect(actionOf('erase withdrawn content', stateOf('erase withdrawn content'), null)).toEqual({
      kind: 'scheduleOnly',
      reason: P.SCHEDULE_ONLY_REASON['erase withdrawn content'],
    });
    expect(
      actionOf('erase withdrawn content', stateOf('erase withdrawn content', PARKED_SUMMARY), null),
    ).toMatchObject({ kind: 'runNow', what: P.retryWhat(null) });
    expect(
      actionOf(
        'settle photos erasure let go of',
        stateOf('settle photos erasure let go of', PARKED_SUMMARY),
        null,
      ),
    ).toMatchObject({ kind: 'runNow' });
    expect(actionOf('purge due consent records', undefined, null)).toMatchObject({
      kind: 'scheduleOnly',
    });
  });

  it('the retry’s time on the viewer’s clock', () => {
    expect(dailyRetryClock(READS.dailyRetry, NOW, ZONE)).toBe('05:40');
    expect(dailyRetryClock({ schedule: { every: 3_600_000 } }, NOW, ZONE)).toBeNull();
    expect(dailyRetryOf(undefined)).toBeNull();
  });
});

describe('the words', () => {
  it('no ice, no dollars, no decision numbers, no person', () => {
    const all = JSON.stringify(P);
    expect(all).not.toMatch(/\bsafe\b|skateable|good to go|\$|\bD\d{2,}|§/i);
  });
});
