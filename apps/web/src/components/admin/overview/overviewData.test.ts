import { describe, expect, it } from 'vitest';

import { PASS_STATES } from '../corpus/pass/passFixtures';

import {
  type ActionRow,
  actionWords,
  type ConsoleOverview,
  corpusExtrasFrom,
  corpusFromReviewCounts,
  dollars,
  feedFromActions,
  inboxFootAges,
  inboxFromOverview,
  inboxHeadCount,
  inboxTotal,
  jobWhen,
  machineryFromJobs,
  machineryTrouble,
  peopleFromOverview,
  preIcePassOf,
  suspensionDetail,
  verbWords,
} from './overviewData';
import { HOME, MACHINERY } from './overviewFixtures';
import { dayMonth } from './overviewModel';

const c = (count: number, capped = false) => ({ count, capped });

const OVERVIEW: ConsoleOverview = {
  inbox: {
    safety: c(1),
    accessReports: c(3),
    requests: c(6),
    placesAsked: c(4),
    drawnBodies: c(1),
    contentFlags: c(2),
    support: null,
    oldestOpenAt: 1_000,
    medianOpenedAt: 2_500,
    pending: false,
  },
  people: {
    moderators: c(1),
    admins: c(2),
    newThisWeek: c(2),
    suspended: c(1),
    nextSuspensionEnds: 5_000,
    banned: c(0),
    flaggedPeople: c(1),
    appealsOpen: null,
    leaving: c(0),
    totalUsers: null,
    pending: [],
  },
};

describe('the Inbox card', () => {
  it('takes every lane from the server, a hidden lane as null', () => {
    const inbox = inboxFromOverview(OVERVIEW.inbox);
    expect(inbox.lanes.support).toBeNull();
    expect(inbox.lanes.safety).toEqual(c(1));
    expect(inbox.oldestOpenAt).toBe(1_000);
    expect(inboxTotal(inbox)).toEqual(c(17));
    expect(inboxHeadCount(inbox)).toEqual(c(17));
    expect(inboxHeadCount({ ...inbox, pending: true })).toBe('pending');
    expect(inboxHeadCount(undefined)).toEqual(c(0));
  });

  it('ages the oldest and the median item from now, never below zero', () => {
    const inbox = inboxFromOverview(OVERVIEW.inbox);
    expect(inboxFootAges(inbox, 4_000)).toEqual({ oldestMs: 3_000, medianMs: 1_500 });
    expect(inboxFootAges(inbox, 0)).toEqual({ oldestMs: 0, medianMs: 0 });
    expect(inboxFootAges({ ...inbox, oldestOpenAt: null }, 4_000)).toBeNull();
    expect(inboxFootAges({ ...inbox, medianOpenedAt: null }, 4_000)?.medianMs).toBeNull();
  });

  it('keeps aging the median between reads: the same read, a later clock, an older foot', () => {
    const inbox = inboxFromOverview(OVERVIEW.inbox);
    const DAY = 86_400_000;
    const first = inboxFootAges(inbox, 2_500 + DAY);
    const later = inboxFootAges(inbox, 2_500 + 3 * DAY);
    expect(first?.medianMs).toBe(DAY);
    expect(later?.medianMs).toBe(3 * DAY);
  });
});

describe('the Corpus card', () => {
  it('folds the intake reasons into the Corpus tasks, the dissent bodies a row of their own', () => {
    const corpus = corpusFromReviewCounts({
      'duplicate-candidate': { count: 200, capped: false, advisory: false },
      'same-source-duplicate': { count: 83, capped: false, advisory: false },
      'name-conflict': { count: 412, capped: false, advisory: true },
      'class-conflict': { count: 100, capped: false, advisory: false },
      'class-dissent': { count: 40, capped: true, advisory: false },
      'bay-without-parent': { count: 61, capped: false, advisory: false },
    });
    expect(corpus.duplicates).toEqual(c(283));
    expect(corpus.nameConflicts).toEqual(c(412));
    // Class conflicts are `class-conflict` alone, as their lane is; the dissent is Contested.
    expect(corpus.classConflicts).toEqual(c(100));
    expect(corpus.contested).toEqual(c(40, true));
    expect(corpus.orphanBays).toEqual(c(61));
    // What no read carries yet stays out until the route passes it.
    expect(corpus.chordRefits).toBeNull();
    expect(corpus.preIcePass).toBeNull();
  });

  it('takes what else console.corpusCounts counts, never its old dedup, re-fit or name counts', () => {
    const corpus = corpusFromReviewCounts(
      { 'duplicate-candidate': { count: 200, capped: false, advisory: false } },
      corpusExtrasFrom({
        chordRefits: c(3),
        placeNames: c(9),
        preIcePass: null,
        enrichment: null,
        campaignAt: 11,
      } as Parameters<typeof corpusExtrasFrom>[0]),
    );
    // Before the lanes are read, the duplicate reasons' rows; re-fits and names wait for the lanes.
    expect(corpus.duplicates).toEqual(c(200));
    expect(corpus.chordRefits).toBeNull();
    expect(corpus.placeNames).toBeNull();
    expect(corpus.campaignAt).toBe(11);
    // `console.corpusCounts` carries no pass: its row reads the lanes' pass (B01-7d), never "not run".
    expect(corpus.preIcePass).toBeNull();
    expect(corpus.enrichment).toBeNull();
  });

  it('counts a built lane from its tasks — the figures the lanes read gives — over the reason’s rows', () => {
    const counts = {
      'name-conflict': { count: 50, capped: true, advisory: true },
      'class-conflict': { count: 9, capped: false, advisory: false },
      'class-dissent': { count: 7, capped: false, advisory: false },
    };
    const corpus = corpusFromReviewCounts(
      {
        ...counts,
        'duplicate-candidate': { count: 590, capped: false, advisory: false },
        'bay-without-parent': { count: 14, capped: false, advisory: false },
      },
      {},
      {
        duplicates: 295,
        nameConflicts: 412,
        classConflicts: 0,
        orphanBays: 14,
        chordRefits: 7,
        placeNames: 237,
      },
    );
    expect(corpus.nameConflicts).toEqual(c(412));
    expect(corpus.classConflicts).toEqual(c(0));
    // Duplicates counts pairs (B01-7b), not the bodies the reason flags; Orphan bays its tasks.
    expect(corpus.duplicates).toEqual(c(295));
    expect(corpus.orphanBays).toEqual(c(14));
    // The lane that isn't built still reads its reason.
    expect(corpus.contested).toEqual(c(7));
    // B01-7c's two count from their lanes alone (B01-7c).
    expect(corpus.chordRefits).toEqual(c(7));
    expect(corpus.placeNames).toEqual(c(237));
  });

  it('counts a reason the server left out as zero, and takes the extras it is given', () => {
    const corpus = corpusFromReviewCounts({}, { chordRefits: c(2), campaignAt: 9 });
    expect(corpus.duplicates).toEqual(c(0));
    expect(corpus.chordRefits).toEqual(c(2));
    expect(corpus.campaignAt).toBe(9);
  });
});

describe('the People card', () => {
  it('passes the server’s counts through, the total as read', () => {
    expect(peopleFromOverview(OVERVIEW.people).totalUsers).toBeNull();
    expect(peopleFromOverview({ ...OVERVIEW.people, totalUsers: c(38) }).totalUsers).toEqual(c(38));
  });

  it('names one suspension’s end, or the soonest of several', () => {
    const at = new Date(2027, 0, 19).getTime();
    expect(suspensionDetail(c(1), at, dayMonth)).toBe('until 19 Jan');
    expect(suspensionDetail(c(3), at, dayMonth)).toBe('next ends 19 Jan');
    expect(suspensionDetail(c(1, true), at, dayMonth)).toBe('next ends 19 Jan');
    expect(suspensionDetail(c(0), at, dayMonth)).toBeNull();
    expect(suspensionDetail(c(2), null, dayMonth)).toBeNull();
  });
});

describe('machinery and cost', () => {
  it('counts the stalled and failed runs for the heads row', () => {
    expect(machineryTrouble(MACHINERY)).toEqual({ stalled: 1, failed: 2 });
    // Unread, withheld or loading: no run is said to be in trouble.
    for (const unread of [null, undefined, 'withheld'] as const) {
      expect(machineryTrouble(unread)).toEqual({ stalled: 0, failed: 0 });
    }
  });

  it('writes when a job last ran: minutes within the hour, then the clock, the weekday, the date', () => {
    // Friday 13 November 2026, 15:00 in the reader's zone.
    const now = new Date(2026, 10, 13, 15, 0).getTime();
    const MIN = 60_000;
    expect(jobWhen(null, now)).toBe('—');
    expect(jobWhen(now - 41 * MIN, now)).toBe('41 min');
    // A run the page's minute clock hasn't caught up to reads as just now, never a negative age.
    expect(jobWhen(now + 30_000, now)).toBe('0 min');
    expect(jobWhen(new Date(2026, 10, 13, 4, 12).getTime(), now)).toBe('04:12');
    expect(jobWhen(new Date(2026, 10, 12, 22, 14).getTime(), now)).toBe('Thu 22:14');
    expect(jobWhen(new Date(2026, 10, 3, 9, 0).getTime(), now)).toBe('3 Nov');
  });

  it('carries the run a job row stands for, and only a run id the read names', () => {
    const at = 1_000;
    const read = {
      jobs: [
        { id: 'import', name: 'Corpus · load', state: 'running', at, runId: 'k1' },
        { id: 'imagery-poll', name: 'Imagery poll', state: 'ok', at },
        { id: 'odd', name: 'Odd', state: 'ok', at, runId: 7 },
      ],
      more: 0,
      moreAllOk: true,
      untracked: 0,
    } as unknown as Parameters<typeof machineryFromJobs>[0];
    expect(machineryFromJobs(read).jobs).toEqual([
      { id: 'import', name: 'Corpus · load', state: 'running', at, runId: 'k1' },
      { id: 'imagery-poll', name: 'Imagery poll', state: 'ok', at },
      { id: 'odd', name: 'Odd', state: 'ok', at },
    ]);
    // A running import is neither stalled nor failed: the heads row says nothing of it.
    expect(machineryTrouble(machineryFromJobs(read))).toEqual({ stalled: 0, failed: 0 });
  });

  it('writes dollars to the cent', () => {
    expect(dollars(0)).toBe('$0.00');
    expect(dollars(48.9)).toBe('$48.90');
    expect(dollars(1234.5)).toBe('$1,234.50');
    expect(HOME.cost?.months).toHaveLength(4);
  });
});

describe('the audit feed', () => {
  const row = (over: Partial<ActionRow>): ActionRow =>
    ({
      id: 'a',
      action: 'decline_request',
      targetType: 'waterBodyRequest',
      targetId: 'r1',
      reason: '',
      createdAt: 10,
      actor: { userId: 'u', username: 'sarah', displayName: 'Sarah Berman' },
      undo: { kind: 'none' },
      ...over,
    }) as unknown as ActionRow;

  it('names staff by first name, the machine as null, an author in full', () => {
    const [staff, machine, author] = feedFromActions([
      row({}),
      row({ id: 'b', actor: null, action: 'activate_body', targetType: 'waterbody' }),
      row({
        id: 'c',
        action: 'author_delete',
        targetType: 'report',
        actor: { userId: 'r', username: 'rtremblay', displayName: 'Rob Tremblay' },
      }),
    ]);
    expect(staff).toEqual({
      id: 'a',
      at: 10,
      actor: 'Sarah',
      action: 'Declined request',
      target: { type: 'waterBodyRequest', id: 'r1', label: 'Request' },
    });
    expect(machine?.actor).toBeNull();
    expect(machine?.action).toBe('Activated body');
    expect(machine?.target.label).toBe('Body');
    expect(author?.actor).toBe('Rob Tremblay');
  });

  it('carries what a person made the write through, and nothing on a row without it', () => {
    const [scripted, plain] = feedFromActions([
      row({ via: 'seed-destinations' } as Partial<ActionRow>),
      row({ id: 'b' }),
    ]);
    expect(scripted?.via).toBe('seed-destinations');
    expect(plain).not.toHaveProperty('via');
  });

  it('carries the body a target hangs on when the read names it, and nothing otherwise', () => {
    const [named, unnamed, blank] = feedFromActions([
      row({ targetType: 'bodyLandmark', bodyId: 'k1body' }),
      row({ id: 'b', targetType: 'bodyLandmark' }),
      row({ id: 'c', targetType: 'putIn', bodyId: '' }),
    ]);
    expect(named?.target.bodyId).toBe('k1body');
    expect(unnamed?.target).not.toHaveProperty('bodyId');
    expect(blank?.target).not.toHaveProperty('bodyId');
  });

  it('names a skater saying “It’s open” on their own alert in full, and the erasure as the machine', () => {
    const [resolved, erased] = feedFromActions([
      row({
        id: 'd',
        action: 'author_resolve_access_alert',
        targetType: 'accessAlert',
        actor: { userId: 'r', username: 'rtremblay', displayName: 'Rob Tremblay' },
      }),
      row({ id: 'e', actor: null, action: 'erase', targetType: 'comment' }),
    ]);
    expect(resolved?.actor).toBe('Rob Tremblay');
    expect(resolved?.action).toBe('Said “It’s open” on their pinned alert');
    expect(erased?.actor).toBeNull();
    expect(erased?.action).toBe('Erased');
  });

  it('falls back to the username, and — for a verb this build has no words for — the verb in words', () => {
    const [r] = feedFromActions([
      row({
        action: 'set_ice_color' as ActionRow['action'],
        targetType: 'someNewThing' as ActionRow['targetType'],
        actor: { userId: 'u', username: 'matt', displayName: '  ' },
      }),
    ]);
    expect(r?.actor).toBe('matt');
    expect(r?.action).toBe('Set ice color');
    expect(r?.target.label).toBe('SomeNewThing');
    expect(verbWords('set_ice_color')).toBe('Set ice color');
  });

  it('writes every verb the table holds in the past tense, never its code name', () => {
    expect(actionWords('dismiss_flag')).toBe('Dismissed flag');
    expect(actionWords('grant_ledger_editor')).toBe('Gave ledger editing');
    expect(actionWords('promote_landmark')).toBe('Promoted landmark');
    expect(actionWords('create_sub_area')).toBe('Drew sub-area');
    expect(actionWords('set_lake_depth')).toBe('Set depth');
    expect(actionWords('overturn_verdict')).toBe('Overturned verdict');
  });
});

describe('the Pre-Season Pass’s row (B01-7d, GR38, GR43)', () => {
  const OCT_2 = Date.UTC(2026, 9, 2);
  const SEP_2 = Date.UTC(2026, 8, 2);
  const none = { recurrence: 0, promotion: 0 };

  it('has no row for a pass not served, unread or hidden', () => {
    expect(preIcePassOf(null, none, OCT_2)).toBeNull();
    expect(preIcePassOf(undefined, none, OCT_2)).toBeNull();
    expect(preIcePassOf(PASS_STATES.hidden, none, OCT_2)).toBeNull();
  });

  it('opens its first lane with an open task, amber, the status bar naming it from 1 October', () => {
    expect(preIcePassOf(PASS_STATES.open, { recurrence: 0, promotion: 3 }, OCT_2)).toEqual({
      value: '3 of 10 decided',
      tone: 'warn',
      lane: 'promotion',
      tab: null,
      overdue: true,
    });
    expect(preIcePassOf(PASS_STATES.open, none, SEP_2)?.overdue).toBe(false);
  });

  it('is red where the run stopped', () => {
    expect(preIcePassOf(PASS_STATES.notComputed, none, OCT_2)).toMatchObject({
      value: 'Not computed — see Machinery',
      tone: 'bad',
      overdue: true,
    });
  });

  it('says the long forms once done, and opens Recurrence’s decisions', () => {
    expect(preIcePassOf(PASS_STATES.done, none, OCT_2, 'America/New_York')).toEqual({
      value: 'Done 14 Sep',
      tone: 'default',
      lane: 'recurrence',
      tab: 'promoted',
      overdue: false,
    });
    expect(preIcePassOf(PASS_STATES.nothingToDecide, none, OCT_2)?.value).toBe('Nothing to decide');
    expect(preIcePassOf(PASS_STATES.ended, none, OCT_2)?.value).toBe('Ended with 3 undecided');
  });
});
