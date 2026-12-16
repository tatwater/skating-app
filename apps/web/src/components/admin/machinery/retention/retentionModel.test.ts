import {
  INBOUND_LEDGER_KEEP_DAYS,
  RETENTION_COUNTS,
  RETENTION_JOBS,
  RETENTION_RULER,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { FamilyCronContext } from '../family/familyModel';
import { WIDE_PX } from './RetentionRuler';
import {
  DELETIONS,
  DELETIONS_EMPTY,
  DELETIONS_NO_PEOPLE,
  DELETIONS_QUIET,
  NOW,
  WAITING,
  WAITING_CAPPED,
} from './retentionFixtures';
import {
  BAR_COUNT,
  chainTotalsWords,
  deletionsViewOf,
  keptWords,
  type RetentionReads,
  rulerGroupsOf,
  rulerLayoutOf,
  runColumnsOf,
  stageWords,
  statsOf,
  subLineOf,
  tickX,
  waitingOf,
  weekWords,
} from './retentionModel';
import { retentionSpecOf } from './retentionSpec';
import * as R from './retentionWords';

const ZONE = 'America/New_York';
const DAY = 86_400_000;
const totals = (counts: Record<string, number>, floor = false) => ({
  worked: 1,
  runs: 1,
  counts,
  floor,
});
const at = (
  over: Partial<Pick<FamilyCronContext, 'week' | 'counted' | 'now'>> = {},
): Pick<FamilyCronContext, 'week' | 'counted' | 'now' | 'timeZone'> => ({
  week: totals({}),
  counted: true,
  now: NOW,
  timeZone: ZONE,
  ...over,
});
const READS: RetentionReads = { waiting: WAITING, deletions: DELETIONS };
const NONE: RetentionReads = { waiting: undefined, deletions: undefined };

describe('the spec', () => {
  const spec = retentionSpecOf(READS);

  it('is Retention: its head, its three groups in the board’s words, every cron once', () => {
    expect(spec.title).toBe('Retention');
    expect(spec.kicker(13)).toBe('13 crons · on Convex');
    expect(spec.kicker(1)).toBe('1 cron · on Convex');
    expect(spec.listTitle).toBe('Sweeps');
    expect(spec.barLabel).toBe('Removed');
    expect(spec.barNoun).toBe('This sweep');
    expect(spec.groups.map((g) => g.title)).toEqual([
      'Erases a user',
      'Deletes for good',
      'Marks expired, keeps the row',
    ]);
    expect(spec.groups.flatMap((g) => g.jobs).sort()).toEqual([...RETENTION_JOBS].sort());
  });

  it('no cron can be pressed: every one runs on schedule only, with its own reason', () => {
    const reasons = new Set<string>();
    for (const job of RETENTION_JOBS) {
      const action = spec.actionOf(job);
      expect(action.kind).toBe('scheduleOnly');
      if (action.kind !== 'scheduleOnly') continue;
      expect(action.reason.length).toBeGreaterThan(30);
      reasons.add(action.reason);
    }
    expect(reasons.size).toBe(RETENTION_JOBS.length);
  });

  it('the support email ledger’s reason names its keep, from core', () => {
    expect(INBOUND_LEDGER_KEEP_DAYS).toBe(30);
    expect(R.SCHEDULE_ONLY_REASON['purge support email ledger']).toBe(
      'It deletes the record of emails received more than 30 days ago, for good. The tickets they became stay. It runs every night.',
    );
  });

  it('the support clear says it also finishes an erase that stopped part-way', () => {
    expect(R.SCHEDULE_ONLY_REASON['clear old support conversations']).toBe(
      'It erases, for good, support conversations resolved before 1 June, with their messages and kept images, each July. An appeal from someone still suspended or banned is kept until that lifts, and the next night takes it. Open conversations are never touched. A conversation an admin is keeping for a legal reason is never touched. It also finishes any erase that stopped part-way.',
    );
  });

  it('the support images’ sweep says what it clears, and its counts have words', () => {
    expect(R.SCHEDULE_ONLY_REASON['sweep email images']).toBe(
      'It deletes, for good, any file an emailed image’s run stored before it died, and lists that image as not kept, along with any still waiting a day after its email. It also deletes any kept image whose email is already gone. It runs every night, and tries again on any file it couldn’t delete.',
    );
    expect(BAR_COUNT['sweep email images']).toBe('deleted');
    expect(runColumnsOf('sweep email images')).toEqual([
      { key: 'reconciled', label: 'Reconciled' },
      { key: 'gaveUp', label: 'Given up' },
      { key: 'deleted', label: 'Deleted' },
      { key: 'failed', label: 'Failed' },
      { key: 'leftBehind', label: 'Left behind' },
      { key: 'passes', label: 'Passes' },
    ]);
  });

  it('every count a cron reports has a word', () => {
    for (const job of RETENTION_JOBS) {
      for (const key of RETENTION_COUNTS[job].keys) expect(R.COUNT_LABEL[key]).toBeTruthy();
    }
    expect(runColumnsOf('finalize account deletions').map((c) => c.label)).toContain('Records');
  });

  it('bars and columns name only counts each cron reports, the bar count among its changes', () => {
    for (const job of RETENTION_JOBS) {
      const keys = RETENTION_COUNTS[job].keys as readonly string[];
      expect(keys).toContain(spec.barCountOf(job));
      for (const c of runColumnsOf(job)) {
        expect(keys).toContain(c.key);
        expect(c.label).toBe(R.COUNT_LABEL[c.key]);
      }
    }
  });

  it('a section under finalize only: Account deletions', () => {
    const ctx = { now: NOW, timeZone: ZONE } as FamilyCronContext;
    expect(spec.sectionsOf?.('finalize account deletions', ctx)).not.toBeNull();
    expect(spec.sectionsOf?.('expire bounties', ctx)).toBeNull();
  });

  it('nothing it says on screen is about the ice, a decision number or a dollar', () => {
    const words = JSON.stringify(R);
    expect(words).not.toMatch(/\b(safe|skateable|good to go)\b/i);
    expect(words).not.toMatch(/\bD\d{2,3}\b|§|\$/);
  });
});

describe('a row’s sub-line', () => {
  it('what a read counts waiting comes first; none due when it counts none', () => {
    expect(subLineOf('purge removed photos', at(), READS)).toBe('2 waiting');
    expect(subLineOf('sweep expired exports', at(), READS)).toBe(R.NONE_DUE);
    expect(subLineOf('finalize account deletions', at(), READS)).toBe('2 waiting');
    expect(
      subLineOf('sweep expired exports', at(), { waiting: WAITING_CAPPED, deletions: undefined }),
    ).toBe('100+ waiting');
    expect(
      subLineOf('expire departed skaters photos', at(), {
        waiting: WAITING_CAPPED,
        deletions: undefined,
      }),
    ).toBe('25+ waiting');
  });

  it('else the week: a count, at least a count, none; nothing when the days aren’t in', () => {
    const job = 'expire bounties';
    expect(subLineOf(job, at({ week: totals({ expired: 3 }) }), READS)).toBe('3 this week');
    expect(subLineOf(job, at({ week: totals({ expired: 1_234 }, true) }), READS)).toBe(
      'at least 1,234 this week',
    );
    expect(subLineOf(job, at({ week: totals({}) }), READS)).toBe(R.NONE_THIS_WEEK);
    // A floor of zero is no figure at all, never "none".
    expect(subLineOf(job, at({ week: totals({}, true) }), READS)).toBeNull();
    expect(subLineOf(job, at({ counted: false, week: totals({ expired: 3 }) }), READS)).toBeNull();
    // A waiting sweep whose read isn't in falls back on its week.
    expect(subLineOf('purge removed photos', at({ week: totals({ purged: 4 }) }), NONE)).toBe(
      '4 this week',
    );
  });

  it('the notifications purge is idle outside July, and counts in it', () => {
    const job = 'purge last season notifications';
    expect(subLineOf(job, at(), READS)).toBe(R.IDLE_UNTIL_JULY);
    const july = Date.UTC(2027, 6, 2, 16);
    expect(subLineOf(job, at({ now: july, week: totals({ deleted: 9 }) }), READS)).toBe(
      '9 this week',
    );
  });

  it('the OAuth prune says what it clears, with its week when it cleared some', () => {
    const job = 'prune oauth states';
    expect(subLineOf(job, at(), READS)).toBe(R.OAUTH_WHAT);
    expect(subLineOf(job, at({ week: totals({ deleted: 2 }) }), READS)).toBe(
      `${R.OAUTH_WHAT} · 2 this week`,
    );
  });

  it('every row’s week is its bar count', () => {
    for (const job of RETENTION_JOBS) {
      expect(weekWords(job, at({ week: totals({ [BAR_COUNT[job]]: 2 }) }))).toBe('2 this week');
    }
  });
});

const DAILY = { daily: { hourUTC: 6, minuteUTC: 20 } };
const HOURLY = { every: 3_600_000 };

describe('the detail’s own stats', () => {
  const cron = (failing: number, failStreak = 0, capped = false, schedule: object = DAILY) =>
    ({ facts: { failing, failStreak, parked: 0, lastFailedAt: null }, capped, schedule }) as never;
  const ctx = (
    failing = 0,
    failingSince: number | null = null,
    failStreak = 0,
    schedule: object = DAILY,
  ) => ({
    cron: cron(failing, failStreak, false, schedule),
    failingSince,
    now: NOW,
    timeZone: ZONE,
  });

  it('waiting where a read counts it, past its cap with a plus', () => {
    expect(statsOf('purge removed photos', ctx(), READS)).toEqual([
      expect.objectContaining({ key: 'waiting', value: '2', unit: 'photos' }),
    ]);
    expect(
      statsOf('sweep expired exports', ctx(), { waiting: WAITING_CAPPED, deletions: undefined }),
    ).toEqual([expect.objectContaining({ value: '100+' })]);
    expect(statsOf('expire bounties', ctx(), READS)).toEqual([]);
    expect(statsOf('purge removed photos', ctx(), NONE)).toEqual([]);
  });

  it('the people waiting out their 30 days, and the first due day', () => {
    const [s] = statsOf('finalize account deletions', ctx(), READS);
    expect(s).toMatchObject({ label: R.STAT_WAITING_PEOPLE, value: '2', unit: 'people' });
    expect(s?.sub).toBe('Read-only · first due Wed 21');
    const [none] = statsOf('finalize account deletions', ctx(), {
      ...READS,
      deletions: DELETIONS_EMPTY,
    });
    expect(none).toMatchObject({ value: '0', sub: R.NOBODY_WAITING });
  });

  it('work its own sweep retries: amber, its oldest day once the summary carries it', () => {
    const [w, f] = statsOf('purge removed photos', ctx(2, NOW - 3 * DAY), READS);
    expect(w?.key).toBe('waiting');
    expect(f).toMatchObject({
      key: 'failing',
      value: '2',
      tone: 'warn',
      sub: 'Since Sun 11 · retried every night',
    });
    const [, fallback] = statsOf('purge removed photos', ctx(2), READS);
    expect(fallback?.sub).toBe('Retried every night by its own sweep');
    // An hourly sweep's failing work (an export it couldn't delete) is retried on its next run.
    const hourly = statsOf('sweep expired exports', ctx(1, NOW - DAY, 0, HOURLY), {
      waiting: undefined,
      deletions: undefined,
    });
    expect(hourly).toEqual([
      expect.objectContaining({
        key: 'failing',
        unit: 'piece',
        sub: 'Since Tue 13 · retried on each run',
      }),
    ]);
    expect(statsOf('sweep expired exports', ctx(1, null, 0, HOURLY), NONE)[0]?.sub).toBe(
      'Retried on each run by its own sweep',
    );
    // A cron failing ticks on its own streak is the scaffold's, not this tile's.
    expect(statsOf('expire bounties', ctx(2, null, 3), READS)).toEqual([]);
  });
});

describe('Account deletions', () => {
  it('counts, then the people by handle, then the finalized as Deleted account', () => {
    const v = deletionsViewOf(DELETIONS, NOW, ZONE);
    expect(v.counts.waiting).toEqual({ value: '2', sub: 'First due Wed 21' });
    expect(v.counts.running.value).toBe('1');
    expect(v.counts.overdue).toMatchObject({ value: '0', bad: false });
    expect(v.counts.finalized).toEqual({ value: '3', sub: R.LAST_30 });
    expect(v.waiting.rows.map((r) => r.handle)).toEqual(['@river_otter', '@slow_glide']);
    expect(v.waiting.rows[0]?.line).toBe('Asked Mon 21 Sep 11:31 · due Wed 21');
    expect(v.running.rows[0]).toMatchObject({
      handle: '@north_cove',
      detail: 'at Erase, step 3 of 7',
    });
    expect(v.running.rows[0]?.line).toBe('Asked Mon 14 Sep 13:20 · started Today 13:20');
    expect(v.finalized.rows.every((r) => r.handle === null && r.finalized)).toBe(true);
    expect(v.finalized.rows[0]?.detail).toBe('Erased 21 · Redacted 4 · Kept for a report 5');
  });

  it('no handle for a viewer who may not see people, even one the read let through', () => {
    const leaky = { ...DELETIONS, seesPeople: false };
    const v = deletionsViewOf(leaky, NOW, ZONE);
    expect(
      [...v.waiting.rows, ...v.running.rows, ...v.finalized.rows].every((r) => r.handle === null),
    ).toBe(true);
    expect(deletionsViewOf(DELETIONS_NO_PEOPLE, NOW, ZONE).seesPeople).toBe(false);
  });

  it('a chain begun before records, and an overdue count, said as such', () => {
    const v = deletionsViewOf(DELETIONS_QUIET, NOW, ZONE);
    expect(v.running.rows[0]?.line).toContain(R.STARTED_UNKNOWN);
    expect(v.running.rows[0]?.detail).toBe(R.NO_STAGE_YET);
    expect(v.counts.overdue).toMatchObject({ value: '1', bad: true, sub: R.OVERDUE_SUB });
  });

  it('more than the read lists: counted where it can, said where it can’t', () => {
    const more = {
      ...DELETIONS,
      waiting: { ...DELETIONS.waiting, count: { n: 5, capped: false } },
      running: { ...DELETIONS.running, count: { n: 51, capped: true } },
    };
    const v = deletionsViewOf(more, NOW, ZONE);
    expect(v.waiting.more).toBe('and 3 more not listed');
    expect(v.running.more).toBe(R.MORE_UNCOUNTED);
    expect(v.counts.running.value).toBe('51+');
    expect(deletionsViewOf(DELETIONS, NOW, ZONE).waiting.more).toBeNull();
  });

  it('a finalized chain’s counts: zeros left out, consent’s cut records not kept for a report', () => {
    expect(chainTotalsWords([])).toBe(R.NOTHING_TOUCHED);
    expect(
      chainTotalsWords([
        { stage: 'consent', startedAt: 0, pages: 1, severed: 4 },
        { stage: 'erase', startedAt: 0, pages: 1, deleted: 2 },
      ]),
    ).toBe('Erased 2');
    expect(stageWords('tombstone')).toBe('at Tombstone, step 7 of 7');
  });

  it('waitingOf reads the deletions for finalize, the waiting read for three sweeps, else nothing', () => {
    expect(waitingOf('finalize account deletions', READS)).toEqual({ n: 2, capped: false });
    expect(waitingOf('prune weather cache', READS)).toBeNull();
  });
});

describe('the ruler', () => {
  const groups = rulerGroupsOf();

  it('one tick per keep, shortest first, then 1 July, then for good; every row once', () => {
    expect(groups.map((g) => g.tick)).toEqual([
      '15 min',
      '1 h',
      '1 day',
      '2 days',
      '30 days',
      '180 days',
      '1 July',
      'For good',
    ]);
    expect(groups.flatMap((g) => g.items.map((i) => i.id)).sort()).toEqual(
      RETENTION_RULER.map((r) => r.id).sort(),
    );
    for (const g of groups) for (const i of g.items) expect(R.RULER_THING[i.id]).toBeDefined();
    expect(keptWords({ kind: 'duration', ms: 3 * 60_000 })).toBe('3 min');
    expect(keptWords({ kind: 'duration', ms: DAY })).toBe('1 day');
  });

  it('resolved support tickets go for good on 1 July; the label says only resolved ones do', () => {
    const july = groups.find((g) => g.tick === '1 July');
    const item = july?.items.find((i) => i.id === 'supportConversations');
    expect(item).toMatchObject({ fate: 'deletedForGood' });
    expect(R.RULER_THING.supportConversations).toBe('Resolved support tickets');
  });

  it('durations on a log scale: each tick right of the last; the calendar after the break', () => {
    const W = 1100;
    const xs = groups.map((g) => tickX(g.kept, groups, W));
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1] as number);
    expect(xs[0]).toBe(14);
    expect(xs.at(-1)).toBe(W - 1);
    // Tenfold is the same distance anywhere on the durations' scale.
    const x = (ms: number) => tickX({ kind: 'duration', ms }, groups, W);
    expect(
      Math.abs(x(150 * 60_000) - x(15 * 60_000) - (x(1_500 * 60_000) - x(150 * 60_000))),
    ).toBeLessThanOrEqual(1);
  });

  it('a clean layout leaves no box on a line it doesn’t own; at the board’s width it is clean', () => {
    // Each box about as wide as its longest name at the assist step (± a fifth, for fonts).
    const estimate = groups.map((g) => 16 + 6.6 * Math.max(...g.items.map((i) => i.label.length)));
    const sizesOf = (scale: readonly number[]) =>
      groups.map((g, i) => ({
        w: Math.ceil((estimate[i] ?? 0) * (scale[i] ?? 1)),
        h: 17 * g.items.length,
      }));
    fc.assert(
      fc.property(
        fc.integer({ min: WIDE_PX, max: 2400 }),
        fc.array(fc.double({ min: 0.8, max: 1.2, noNaN: true }), {
          minLength: groups.length,
          maxLength: groups.length,
        }),
        (W, scale) => {
          const sizes = sizesOf(scale);
          const { placed, clean } = rulerLayoutOf(groups, sizes, W);
          // The board's band (1100 wide) and wider always hold the line.
          if (W >= 1100) expect(clean).toBe(true);
          if (!clean) return;
          placed.forEach((g, i) => {
            for (const [j, h] of placed.entries()) {
              if (i === j) continue;
              const lineTop = h.bottom + (sizes[j]?.h ?? 0);
              if (h.x > g.x0 - 4 && h.x < g.x1 + 4) expect(lineTop).toBeLessThanOrEqual(g.bottom);
            }
          });
        },
      ),
    );
  });

  it('two boxes across each other’s lines: not clean (the page draws a list)', () => {
    const tight = groups.map((g) => ({ w: 600, h: 17 * g.items.length }));
    expect(rulerLayoutOf(groups, tight, 900).clean).toBe(false);
  });
});
