import {
  PEOPLE_CLERK_RETRY_MS,
  PEOPLE_COUNTS,
  PEOPLE_DRIFT_KEYS,
  PEOPLE_JOBS,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type FamilyCronState, familyCronsOf } from '../family/familyModel';
import * as F from '../family/familyWords';
import type { HealthSummaryView } from '../machineryTypes';
import {
  CLERK_TALLY_RUN,
  CLERK_TODAY,
  FACTS,
  FACTS_CAPPED,
  FACTS_CLERK,
  FACTS_DRIFT,
  FACTS_LIMIT,
  FACTS_RETRYING,
  FACTS_STOPPED,
  NEXT_ENDS,
  NOW,
  PARKED_NONE,
  PARKED_ONE,
  PARKED_SUMMARY,
  PEOPLE_DAYS,
  PEOPLE_SUMMARY,
  PEOPLE_TODAY,
  RESETS,
  RESETS_NO_PEOPLE,
  UNRECORDED_DAYS,
  ZONE,
} from './peopleFixtures';
import {
  actionOf,
  BAR_COUNT,
  CLERK_JOB,
  cappedWords,
  clerkHeadOf,
  clerkTallyOf,
  clerkTroubleOf,
  DRIFT_JOB,
  dailyClockOf,
  driftKindsOf,
  headStatsOf,
  ladderOf,
  METHODS_JOB,
  type PeopleReads,
  parkedLockupOf,
  parkedNoteNameOf,
  parkedRowsOf,
  RESET_JOB,
  RETRY_JOB,
  resetRowsOf,
  runColumnsOf,
  type SummaryCron,
  shortId,
  statsOf,
  subLineOf,
  summaryCronOf,
} from './peopleModel';
import { peopleSpecOf } from './peopleSpec';
import * as P from './peopleWords';

const totals = (counts: Record<string, number>, floor = false) => ({
  worked: 1,
  runs: 1,
  counts,
  floor,
});
const week = (counts: Record<string, number>, floor = false, counted = true) => ({
  week: totals(counts, floor),
  counted,
});

const readsOf = (summary: HealthSummaryView, over: Partial<PeopleReads> = {}): PeopleReads => ({
  facts: FACTS,
  resets: RESETS,
  parked: PARKED_NONE,
  retry: summaryCronOf(summary.crons, RETRY_JOB),
  sweep: summaryCronOf(summary.crons, RESET_JOB),
  ...over,
});

const specOf = (reads: PeopleReads) =>
  peopleSpecOf({ ...reads, parkedFailure: null, openPerson: () => null, peopleLink: null });

/** The family's crons as the scaffold holds them, from a summary and the day reads. */
function statesOf(
  summary: HealthSummaryView,
  days = PEOPLE_DAYS,
  today = PEOPLE_TODAY,
): FamilyCronState<(typeof PEOPLE_JOBS)[number]>[] {
  const spec = specOf(readsOf(summary));
  return familyCronsOf(spec, summary.crons, days, today, NOW, ZONE);
}
const stateOf = (summary: HealthSummaryView, job: string) => {
  const s = statesOf(summary).find((c) => c.job === job);
  if (s === undefined) throw new Error(job);
  return s;
};

describe('the spec', () => {
  const spec = specOf(readsOf(PEOPLE_SUMMARY));

  it('is People: its head, its two groups in the board’s words, every cron once', () => {
    expect(spec.title).toBe('People');
    expect(spec.kicker(5)).toBe('5 crons · on Convex');
    expect(spec.listTitle).toBe('Jobs');
    expect(spec.barLabel).toBe('Work done');
    expect(spec.groups.map((g) => g.title)).toEqual(['Suspensions', 'Keeping in step']);
    expect(spec.groups.flatMap((g) => g.jobs).sort()).toEqual([...PEOPLE_JOBS].sort());
  });

  it('every bar counts a key its cron reports and changes on', () => {
    for (const job of PEOPLE_JOBS) {
      expect(PEOPLE_COUNTS[job].changed).toContain(BAR_COUNT[job]);
      expect(spec.barCountOf(job)).toBe(BAR_COUNT[job]);
    }
  });

  it('every run column is a key its cron reports, in the page’s words', () => {
    for (const job of PEOPLE_JOBS) {
      const cols = runColumnsOf(job);
      expect(cols.length).toBeGreaterThan(0);
      for (const c of cols) {
        expect(PEOPLE_COUNTS[job].keys).toContain(c.key);
        expect(c.label).not.toBe(c.key);
      }
    }
    expect(runColumnsOf(CLERK_JOB).map((c) => c.label)).toEqual([
      'Steps',
      'Repaired',
      'Requests to Clerk',
    ]);
  });
});

describe('the summary’s crons', () => {
  it('reads a cron’s schedule and parked count, or nothing for one it doesn’t carry', () => {
    expect(summaryCronOf(PARKED_SUMMARY.crons, RESET_JOB)?.parked).toEqual({ n: 1, capped: false });
    expect(summaryCronOf(PEOPLE_SUMMARY.crons, RETRY_JOB)?.schedule).toEqual({
      daily: { hourUTC: 9, minuteUTC: 50 },
    });
    expect(summaryCronOf([], RESET_JOB)).toBeNull();
    expect(summaryCronOf(undefined, RESET_JOB)).toBeNull();
  });

  it('a daily time on the viewer’s clock; none for an interval', () => {
    expect(dailyClockOf({ daily: { hourUTC: 9, minuteUTC: 50 } }, NOW, ZONE)).toBe('05:50');
    expect(dailyClockOf({ every: 60_000 }, NOW, ZONE)).toBeNull();
    expect(dailyClockOf(undefined, NOW, ZONE)).toBeNull();
  });

  it('a capped count reads N+', () => {
    expect(cappedWords({ n: 50, capped: true })).toBe('50+');
    expect(cappedWords({ n: 1_204, capped: false })).toBe('1,204');
  });
});

describe('a row’s sub-line', () => {
  const sweep = summaryCronOf(PEOPLE_SUMMARY.crons, RESET_JOB);
  it('the sweep’s resets this week; none; nothing while the days aren’t in; a floor', () => {
    expect(subLineOf(RESET_JOB, week({ reset: 1 }), { sweep })).toBe('1 reset this week');
    expect(subLineOf(RESET_JOB, week({}), { sweep })).toBe(P.NONE_RESET_THIS_WEEK);
    expect(subLineOf(RESET_JOB, week({ reset: 1 }, false, false), { sweep })).toBeNull();
    expect(subLineOf(RESET_JOB, week({ reset: 2 }, true), { sweep })).toBe(
      'at least 2 reset this week',
    );
    // A floor of zero is no news: never *none*.
    expect(subLineOf(RESET_JOB, week({}, true), { sweep })).toBeNull();
  });

  it('the retry what is parked, from the summary', () => {
    expect(subLineOf(RETRY_JOB, week({}), { sweep })).toBe(P.NOTHING_PARKED);
    expect(
      subLineOf(RETRY_JOB, week({}), { sweep: summaryCronOf(PARKED_SUMMARY.crons, RESET_JOB) }),
    ).toBe('1 parked');
    expect(subLineOf(RETRY_JOB, week({}), { sweep: null })).toBeNull();
    // Past Health's read the count is a floor, as Health says it.
    const floor = { ...(sweep as SummaryCron), parked: { n: 20, capped: true } };
    expect(subLineOf(RETRY_JOB, week({}), { sweep: floor })).toBe('20+ parked');
  });

  it('the drift its drifted rows; the Clerk check its repairs or in step', () => {
    expect(subLineOf(DRIFT_JOB, week({ drifted: 3 }), { sweep })).toBe('3 drifted this week');
    expect(subLineOf(DRIFT_JOB, week({}), { sweep })).toBe(P.NONE_DRIFTED_THIS_WEEK);
    expect(subLineOf(CLERK_JOB, week({ repaired: 1 }), { sweep })).toBe('1 repaired this week');
    expect(subLineOf(CLERK_JOB, week({}), { sweep })).toBe('in step');
  });

  it('the sign-in methods the week’s updates', () => {
    expect(subLineOf(METHODS_JOB, week({ updated: 2 }), { sweep })).toBe('2 updated this week');
    expect(subLineOf(METHODS_JOB, week({}), { sweep })).toBe(P.NONE_UPDATED_THIS_WEEK);
  });

  it('the fixtures’ week, through the scaffold: the board’s sub-lines', () => {
    const states = statesOf(PEOPLE_SUMMARY);
    const reads = readsOf(PEOPLE_SUMMARY);
    const sub = (job: (typeof PEOPLE_JOBS)[number]) => {
      const s = states.find((c) => c.job === job);
      return s === undefined ? undefined : subLineOf(job, s, reads);
    };
    expect(sub(RESET_JOB)).toBe('1 reset this week');
    expect(sub(RETRY_JOB)).toBe('nothing parked');
    expect(sub(DRIFT_JOB)).toBe('3 drifted this week');
    expect(sub(CLERK_JOB)).toBe('in step');
  });
});

describe('the bar', () => {
  const reads = readsOf(PEOPLE_SUMMARY);

  it('the daily retry is Health’s press, its tooltip the retry’s own time', () => {
    const a = actionOf(RETRY_JOB, stateOf(PEOPLE_SUMMARY, RETRY_JOB), reads);
    expect(a).toEqual({
      kind: 'runNow',
      job: RETRY_JOB,
      label: 'Retry parked now',
      noun: 'Parked work',
      what: 'Tries the parked resets again now. Otherwise the daily retry runs at 05:50.',
    });
  });

  it('the sweep has the press only while it holds parked work', () => {
    expect(actionOf(RESET_JOB, stateOf(PEOPLE_SUMMARY, RESET_JOB), reads)).toEqual({
      kind: 'scheduleOnly',
      reason: 'It runs every 15 minutes on its own.',
    });
    const parked = actionOf(RESET_JOB, stateOf(PARKED_SUMMARY, RESET_JOB), reads);
    expect(parked.kind).toBe('runNow');
    expect(parked.kind === 'runNow' && parked.job).toBe(RETRY_JOB);
  });

  it('the drift and the Clerk check run on schedule only, each with its reason', () => {
    expect(actionOf(DRIFT_JOB, stateOf(PEOPLE_SUMMARY, DRIFT_JOB), reads)).toEqual({
      kind: 'scheduleOnly',
      reason: 'It runs every ten minutes on its own.',
    });
    expect(actionOf(CLERK_JOB, stateOf(PEOPLE_SUMMARY, CLERK_JOB), reads)).toEqual({
      kind: 'scheduleOnly',
      reason:
        'It checks everyone against Clerk once a day, at 06:20. A status change syncs to Clerk on its own.',
    });
  });

  it('the sign-in methods run on schedule only, at their own time, with no stats of their own', () => {
    expect(actionOf(METHODS_JOB, stateOf(PEOPLE_SUMMARY, METHODS_JOB), reads)).toEqual({
      kind: 'scheduleOnly',
      reason:
        'It reads everyone’s ways to sign in from Clerk once a day, at 06:25. Most changes arrive from Clerk as they happen.',
    });
    const a = actionOf(METHODS_JOB, undefined, reads);
    expect(a.kind === 'scheduleOnly' && a.reason).toContain('once a day. Most changes');
    const at = { now: NOW, timeZone: ZONE, cron: stateOf(PEOPLE_SUMMARY, METHODS_JOB).cron };
    expect(statsOf(METHODS_JOB, at, { facts: FACTS, parked: undefined })).toEqual([]);
  });

  it('without a cron’s context, no clock is made up', () => {
    const a = actionOf(CLERK_JOB, undefined, reads);
    expect(a.kind === 'scheduleOnly' && a.reason).toBe(
      'It checks everyone against Clerk once a day. A status change syncs to Clerk on its own.',
    );
    const r = actionOf(RETRY_JOB, undefined, { retry: null });
    expect(r.kind === 'runNow' && r.what).toBe(
      'Tries the parked resets again now. Otherwise the daily retry runs on its own.',
    );
    expect(P.scheduleOnlyReason(null, null)[RETRY_JOB]).toMatch(/once a day/);
    expect(P.scheduleOnlyReason(null, '05:50')[RETRY_JOB]).toBe(
      'It runs at 05:50 each day on its own.',
    );
  });
});

describe('the detail’s stats', () => {
  const at = { now: NOW, timeZone: ZONE, cron: stateOf(PEOPLE_SUMMARY, RESET_JOB).cron };

  it('the sweep: next to lapse, with who is suspended', () => {
    expect(statsOf(RESET_JOB, at, { facts: FACTS, parked: PARKED_NONE })).toEqual([
      {
        key: 'nextToLapse',
        label: 'Next to lapse',
        value: 'Fri 16',
        sub: '09:00 · 2 suspended now',
      },
    ]);
    expect(NEXT_ENDS).toBeGreaterThan(NOW);
  });

  it('the sweep with nobody, or nobody with an end, suspended', () => {
    const none = { ...FACTS, suspended: { n: 0, capped: false }, nextEndsAt: null };
    expect(statsOf(RESET_JOB, at, { facts: none, parked: undefined })[0]).toMatchObject({
      value: P.NONE,
      tone: 'dim',
      sub: P.NOBODY_SUSPENDED,
    });
    const openEnded = { ...none, suspended: { n: 1, capped: false } };
    expect(statsOf(RESET_JOB, at, { facts: openEnded, parked: undefined })[0]?.sub).toBe(
      P.NO_END_SET,
    );
    expect(statsOf(RESET_JOB, at, { facts: undefined, parked: undefined })).toEqual([]);
  });

  it('the sweep and the retry while a reset is parked: red, since the oldest parked', () => {
    const parked = {
      key: 'parked',
      label: 'Parked',
      value: '1',
      unit: 'person',
      tone: 'bad',
      sub: 'Out of tries since Mon 12',
    };
    expect(statsOf(RESET_JOB, at, { facts: FACTS, parked: PARKED_ONE })).toEqual([parked]);
    expect(statsOf(RETRY_JOB, at, { facts: FACTS, parked: PARKED_ONE })).toEqual([parked]);
    expect(statsOf(RETRY_JOB, at, { facts: FACTS, parked: PARKED_NONE })).toEqual([]);
  });

  it('the drift: its backlog, and its failing refreshes only when there are some', () => {
    expect(statsOf(DRIFT_JOB, at, { facts: FACTS, parked: undefined })).toEqual([
      { key: 'stale', label: P.STAT_STALE, value: '0', unit: 'rows', sub: P.ALL_REFRESHED },
    ]);
    const out = statsOf(DRIFT_JOB, at, { facts: FACTS_DRIFT, parked: undefined });
    expect(out[1]).toMatchObject({ key: 'failing', value: '1', unit: 'row', tone: 'warn' });
    expect(statsOf(DRIFT_JOB, at, { facts: FACTS_CAPPED, parked: undefined })[0]).toMatchObject({
      value: '100+',
      unit: 'rows',
      sub: P.CATCHING_UP,
    });
    expect(statsOf(DRIFT_JOB, at, { facts: undefined, parked: undefined })).toEqual([]);
  });

  it('the Clerk check: its requests on its last run, none while it retries', () => {
    expect(statsOf(CLERK_JOB, at, { facts: FACTS_CLERK, parked: undefined })).toEqual([
      {
        key: 'clerkReads',
        label: 'Requests to Clerk',
        value: '2',
        unit: 'this run',
        sub: 'In 2 steps',
      },
    ]);
    expect(statsOf(CLERK_JOB, at, { facts: FACTS_RETRYING, parked: undefined })).toEqual([]);
    expect(statsOf(CLERK_JOB, at, { facts: FACTS, parked: undefined })).toEqual([]);
    const noReads = {
      ...FACTS,
      clerk: { unfinished: null, lastRun: { ...CLERK_TALLY_RUN, counts: { repaired: 1 } } },
    };
    expect(statsOf(CLERK_JOB, at, { facts: noReads, parked: undefined })).toEqual([]);
    expect(P.inSteps(1)).toBe('In 1 step');
  });
});

describe('the head', () => {
  const tick = stateOf(PEOPLE_SUMMARY, CLERK_JOB).cron.inputs.lastTickAt as number;

  it('the board’s five numbers from the reads and the 30 days', () => {
    const stats = headStatsOf(readsOf(PEOPLE_SUMMARY), statesOf(PEOPLE_SUMMARY), NOW, ZONE);
    expect(stats.map((s) => [s.label, s.value, s.unit, s.sub])).toEqual([
      ['Suspended now', '2', 'people', 'Next ends Fri 16'],
      ['Reset · 30 UTC days', '3', 'people', 'Each one ran its course'],
      ['Parked resets', '0', 'people', 'Retried daily at 05:50'],
      ['Clerk locks', 'In step', undefined, 'Checked 06:20'],
      ['Rows drifted · 30 UTC days', '5', 'rows', 'Found by the ten-minute check'],
    ]);
  });

  it('Parked resets past Health’s read: a floor, as Health says it', () => {
    const reads = readsOf(PEOPLE_SUMMARY);
    const sweep = { ...(reads.sweep as SummaryCron), parked: { n: 20, capped: true } };
    const stats = headStatsOf({ ...reads, sweep }, statesOf(PEOPLE_SUMMARY), NOW, ZONE);
    expect(stats.find((s) => s.key === 'parked')).toMatchObject({
      value: '20+',
      unit: 'people',
      tone: 'bad',
    });
  });

  it('nothing in: every number a dash, never zero', () => {
    const stats = headStatsOf(
      { facts: undefined, retry: null, sweep: null },
      familyCronsOf(
        specOf(readsOf(PEOPLE_SUMMARY)),
        PEOPLE_SUMMARY.crons,
        undefined,
        undefined,
        NOW,
        ZONE,
      ),
      NOW,
      ZONE,
    );
    expect(stats.map((s) => s.value)).toEqual(['—', '—', '—', '—', '—']);
    expect(stats.every((s) => s.tone === 'dim')).toBe(true);
    expect(stats[2]?.sub).toBe('Retried daily');
  });

  it('a parked reset reads red; a month not counted whole reads at least N', () => {
    const stats = headStatsOf(
      readsOf(PARKED_SUMMARY),
      statesOf(PARKED_SUMMARY, UNRECORDED_DAYS),
      NOW,
      ZONE,
    );
    expect(stats[2]).toMatchObject({ value: '1', unit: 'person', tone: 'bad' });
    expect(stats[1]?.value).toMatch(/^at least \d+$/);
    expect(stats[4]?.value).toMatch(/^at least \d+$/);
  });

  it('the Clerk check’s state: in step with its tally, a repair, retrying, stopped, a limit', () => {
    expect(clerkHeadOf(undefined, tick, ZONE)).toMatchObject({ value: '—', tone: 'dim' });
    expect(clerkHeadOf(FACTS, null, ZONE)).toMatchObject({ value: F.NOT_YET, tone: 'dim' });
    expect(clerkHeadOf(FACTS_CLERK, tick, ZONE)).toMatchObject({
      value: 'In step',
      sub: 'Checked 06:20 · 1 repaired',
    });
    const quietRun = {
      ...FACTS,
      clerk: {
        unfinished: null,
        lastRun: { ...CLERK_TALLY_RUN, counts: { ...CLERK_TALLY_RUN.counts, repaired: 0 } },
      },
    };
    expect(clerkHeadOf(quietRun, tick, ZONE).sub).toBe('Checked 06:20 · 3 banned, 3 locked');
    // A run kept on an earlier day isn't this check's.
    expect(clerkHeadOf(FACTS_CLERK, tick + 86_400_000, ZONE).sub).toBe('Checked 06:20');
    expect(clerkHeadOf(FACTS_RETRYING, tick, ZONE)).toMatchObject({
      value: 'Checking',
      tone: 'warn',
      sub: 'Turned down at 06:20 · trying again',
    });
    expect(clerkHeadOf(FACTS_STOPPED, tick, ZONE)).toMatchObject({
      value: 'Stopped',
      tone: 'bad',
      sub: 'Stopped at 06:56 · you were emailed',
    });
    expect(clerkHeadOf(FACTS_LIMIT, tick, ZONE)).toMatchObject({
      value: 'Unfinished',
      tone: 'warn',
      sub: P.STOPPED_AT_LIMIT,
    });
    const legacy = {
      ...FACTS,
      clerk: {
        unfinished: {
          ...(FACTS_LIMIT.clerk.unfinished as object),
          scope: null,
          cause: 'Unfinished',
        },
        lastRun: null,
      },
    } as typeof FACTS;
    expect(clerkHeadOf(legacy, tick, ZONE).sub).toBe('The run stopped before it finished');
  });

  it('the resets’ total is both resetting crons’ month, summed (any days)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.nat(5), { minLength: 29, maxLength: 29 }),
        fc.array(fc.nat(5), { minLength: 29, maxLength: 29 }),
        (sweep, retry) => {
          const days = {
            ...PEOPLE_DAYS,
            days: PEOPLE_DAYS.days.map((d, i) => ({
              ...d,
              work: [
                {
                  job: RESET_JOB,
                  worked: 1,
                  runs: 1,
                  counts: { reset: sweep[i] ?? 0 },
                  capped: false,
                },
                {
                  job: RETRY_JOB,
                  worked: 1,
                  runs: 1,
                  counts: { reset: retry[i] ?? 0 },
                  capped: false,
                },
              ],
            })),
          };
          const today = { ...PEOPLE_TODAY, today: { ...PEOPLE_TODAY.today, work: [] } };
          const stats = headStatsOf(
            readsOf(PEOPLE_SUMMARY),
            statesOf(PEOPLE_SUMMARY, days, today),
            NOW,
            ZONE,
          );
          const total = [...sweep, ...retry].reduce((a, b) => a + b, 0);
          expect(stats[1]?.value).toBe(total.toLocaleString('en-US'));
        },
      ),
      { numRuns: 50 },
    );
  });
});

describe('Reset this week', () => {
  it('who, until when, when reset; nobody named for a viewer who may not see people', () => {
    expect(resetRowsOf(RESETS, NOW, ZONE)).toEqual([
      {
        key: 'audit_jamie',
        userId: 'k4ymjamie0c2d',
        name: 'Jamie Moreau',
        handle: 'jm_ice',
        imageUrl: null,
        until: 'Tue 13 09:00',
        resetAt: 'Tue 13 09:15',
      },
    ]);
    const [row] = resetRowsOf(RESETS_NO_PEOPLE, NOW, ZONE);
    expect(row).toMatchObject({ userId: null, name: null, handle: null });
    const unknownEnd = {
      ...RESETS,
      people: RESETS.people.map((p) => ({ ...p, suspendedUntil: null })),
    };
    expect(resetRowsOf(unknownEnd, NOW, ZONE)[0]?.until).toBe(P.UNKNOWN_END);
  });
});

describe('parked', () => {
  it('the shared table’s rows: until when, tries of the cap, the error, the daily retry', () => {
    expect(parkedRowsOf(PARKED_ONE, NOW, ZONE)).toEqual([
      {
        key: 'jf7xmirror0r2q',
        userId: 'k3tbluc000n8w',
        name: 'Luc Pelletier',
        handle: 'lucp',
        imageUrl: null,
        itemSub: 'Until Mon 12 13:45',
        tries: '3 / 3',
        error: { line: 'A code error', cls: 'TypeError' },
        parkedAt: 'Mon 12 14:15',
        retry: { when: '05:50', what: 'Failed again' },
      },
    ]);
    const fresh = {
      ...PARKED_ONE,
      people: PARKED_ONE.people.map((p) => ({
        ...p,
        tries: 5,
        retriedAt: null,
        suspendedUntil: null,
      })),
    };
    expect(parkedRowsOf(fresh, NOW, ZONE)[0]).toMatchObject({
      tries: '3 / 3',
      itemSub: undefined,
      retry: { when: 'Not yet' },
    });
  });

  it('the note names the one parked person by first name; several, or nobody seen, are They', () => {
    expect(parkedNoteNameOf(PARKED_ONE)).toBe('Luc');
    const two = { ...PARKED_ONE, people: [...PARKED_ONE.people, ...PARKED_ONE.people] };
    expect(parkedNoteNameOf(two)).toBeNull();
    const unseen = { ...PARKED_ONE, people: PARKED_ONE.people.map((p) => ({ ...p, name: null })) };
    expect(parkedNoteNameOf(unseen)).toBeNull();
    const blank = { ...PARKED_ONE, people: PARKED_ONE.people.map((p) => ({ ...p, name: '  ' })) };
    expect(parkedNoteNameOf(blank)).toBeNull();
  });

  it('the lockup: the oldest parked, its tries spent, its error over its class and the reset', () => {
    expect(parkedLockupOf(PARKED_ONE, NOW, ZONE)).toEqual({
      title: 'Parked · Mon 12 14:15',
      aside: '3 / 3 tries spent',
      message: 'A code error',
      trace: 'TypeError · reset jf7x…r2q',
    });
    expect(parkedLockupOf(PARKED_NONE, NOW, ZONE)).toBeNull();
    expect(shortId('short')).toBe('short');
  });
});

describe('the Clerk check', () => {
  it('its tally both ways, from its last kept run', () => {
    const t = clerkTallyOf(CLERK_TALLY_RUN);
    expect(t?.banned.rows.map((r) => [r.label, r.n])).toEqual([
      ['Checked', 3],
      ['Lock asked for', 0],
      ['Not in Clerk, left alone', 0],
      ['Dev seed people, skipped', 2],
    ]);
    expect(t?.locked.rows.map((r) => [r.label, r.n])).toEqual([
      ['Checked', 3],
      ['Unlock asked for', 1],
      ['No profile, left alone', 0],
      ['Being deleted, left alone', 0],
    ]);
    expect(t?.overCap).toBe(0);
    expect(clerkTallyOf(null)).toBeNull();
  });

  it('every tally key is one the reconcile reports', () => {
    const keys = PEOPLE_COUNTS[CLERK_JOB].keys;
    for (const k of [...P.BANNED_KEYS, ...P.LOCKED_KEYS]) expect(keys).toContain(k);
  });

  it('the ladder: one step waiting, those before turned down, the rest and the mail not reached', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: PEOPLE_CLERK_RETRY_MS.length }), (tries) => {
        const u = FACTS_RETRYING.clerk.unfinished;
        if (u === null) throw new Error('fixture');
        const steps = ladderOf({ ...u, tries }, ZONE);
        expect(steps).toHaveLength(PEOPLE_CLERK_RETRY_MS.length + 1);
        expect(steps.filter((s) => s.tone === 'now')).toHaveLength(1);
        expect(steps.findIndex((s) => s.tone === 'now')).toBe(tries - 1);
        expect(steps.filter((s) => s.tone === 'fail')).toHaveLength(tries - 1);
        expect(steps.at(-1)).toMatchObject({ title: P.THEN_EMAILED, tone: 'skip' });
      }),
    );
  });

  it('the board’s ladder at 06:22: 30 s turned down, 5 min waiting at 06:25', () => {
    const u = FACTS_RETRYING.clerk.unfinished;
    if (u === null) throw new Error('fixture');
    expect(ladderOf(u, ZONE).map((s) => [s.title, s.sub])).toEqual([
      ['After 30 s · turned down', 'Clerk said too many requests'],
      ['After 5 min · waiting', 'Tries at 06:25'],
      ['After 30 min', 'Not reached'],
      ['Then you’re emailed', 'Not reached'],
    ]);
    expect(ladderOf({ ...u, retryAt: null }, ZONE)[1]?.sub).toBe(P.TRYING_AGAIN);
  });

  it('its trouble: amber retrying, red stopped and emailed, amber at a limit, none in step', () => {
    expect(clerkTroubleOf(null, NOW, ZONE)).toBeNull();
    expect(clerkTroubleOf(FACTS_RETRYING.clerk.unfinished, NOW, ZONE)).toMatchObject({
      tone: 'warn',
      title: 'Turned down · Today 06:20',
      aside: 'Trying again at 06:25',
      message: 'Clerk said too many requests',
      note: P.HALF_READ,
    });
    expect(clerkTroubleOf(FACTS_STOPPED.clerk.unfinished, NOW, ZONE)).toMatchObject({
      tone: 'bad',
      title: 'Stopped · Today 06:56',
      aside: 'You were emailed',
      trace: 'Tried again after 30 s, 5 min and 30 min',
      ladder: null,
    });
    expect(clerkTroubleOf(FACTS_LIMIT.clerk.unfinished, NOW, ZONE)).toMatchObject({
      tone: 'warn',
      message: 'It reached its read limit',
      aside: P.LIMIT_ASIDE,
    });
    const u = FACTS_STOPPED.clerk.unfinished;
    if (u === null) throw new Error('fixture');
    expect(clerkTroubleOf({ ...u, tries: 1 }, NOW, ZONE)?.trace).toBeNull();
    // Stopped on its second try: it waited once, and says only that wait.
    expect(clerkTroubleOf({ ...u, tries: 2 }, NOW, ZONE)?.trace).toBe('Tried again after 30 s');
    expect(clerkTroubleOf({ ...u, tries: 3 }, NOW, ZONE)?.trace).toBe(
      'Tried again after 30 s and 5 min',
    );
    // A row from before scopes: Unfinished, as the head says, never "at its limit".
    const legacy = clerkTroubleOf({ ...u, scope: null, cause: 'Unfinished' }, NOW, ZONE);
    expect(legacy).toMatchObject({
      tone: 'warn',
      title: 'Unfinished · Today 06:56',
      aside: P.UNTIL_A_RUN_FINISHES,
      message: 'The run stopped before it finished',
    });
    expect(legacy?.title).not.toMatch(/limit/);
    expect(clerkTroubleOf({ ...u, scope: 'retrying', retryAt: null }, NOW, ZONE)?.aside).toBe(
      P.TRYING_AGAIN,
    );
    expect(P.causeLine('SomethingNew')).toBe('SomethingNew');
    expect(P.triedAgainAfter(['30 s'])).toBe('Tried again after 30 s');
  });
});

describe('what had drifted', () => {
  it('each kind’s rows over the month; nothing while the days aren’t in', () => {
    const s = statesOf(PEOPLE_SUMMARY).find((c) => c.job === DRIFT_JOB);
    if (s === undefined) throw new Error('drift');
    expect(driftKindsOf(s)?.rows.map((r) => [r.label, r.n])).toEqual([
      ['Status', 2],
      ['Role', 0],
      ['Restrictions', 0],
      ['Name or photo', 1],
      ['Something else', 2],
    ]);
    expect(driftKindsOf({ ...s, counted: false })).toBeNull();
  });

  it('every kind is a key the drift reports', () => {
    for (const k of PEOPLE_DRIFT_KEYS) expect(PEOPLE_COUNTS[DRIFT_JOB].keys).toContain(k);
  });
});

describe('the fixtures', () => {
  it('Clerk’s repair today is counted in its week', () => {
    const states = statesOf(PEOPLE_SUMMARY, PEOPLE_DAYS, CLERK_TODAY);
    expect(states.find((c) => c.job === CLERK_JOB)?.week.counts.repaired).toBe(1);
  });
});
