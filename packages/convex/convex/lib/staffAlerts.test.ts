/**
 * **The words of every operator alert** (B08, D443): each alert's content from its facts — its tone,
 * title, facts, button and footer — and what it leaves out (a Clerk lock run's names, a lane email's
 * empty facts). Pure: the mutations that know the facts are tested where they schedule these.
 */

import { EXCERPT_EMPTY } from '@skating/core';
import {
  hudClock,
  hudWhen,
  renderHudText,
  SAFETY_TICKET_FOOTER,
  STAFF_TIME_ZONE,
  type StaffContent,
  SUPPORT_LANE_FOOTER,
  staffEmail,
} from '@skating/email';
import { describe, expect, it } from 'vitest';
import {
  accidentReportAlert,
  analyticsEraseFailedAlert,
  analyticsEraseOwedAlert,
  authCodesAlert,
  clerkFailedAlert,
  clerkLocksAlert,
  contradictionAlert,
  exportStuckAlert,
  ordinal,
  safetyFlagAlert,
  safetyTicketAlert,
  supportLaneAlert,
} from './staffAlerts';

const ET = STAFF_TIME_ZONE;
/** Wednesday 10 December 2026, 15:12 UTC: 10:12 am in New York. */
const AT = Date.parse('2026-12-10T15:12:00Z');

/** One block of a kind. */
const blockOf = <K extends StaffContent['blocks'][number]['kind']>(c: StaffContent, kind: K) =>
  c.blocks.find((b) => b.kind === kind) as Extract<StaffContent['blocks'][number], { kind: K }>;

/** Every word the email says, as its plain-text part renders it. */
const textOf = (c: StaffContent) =>
  renderHudText({
    ...staffEmail(c, { stamp: 'STAMP', webAppUrl: 'https://app.test' }),
    ref: 'REF',
  });

describe('ordinal', () => {
  it.each([
    [1, '1st'],
    [2, '2nd'],
    [3, '3rd'],
    [4, '4th'],
    [10, '10th'],
    [11, '11th'],
    [12, '12th'],
    [13, '13th'],
    [21, '21st'],
    [22, '22nd'],
    [23, '23rd'],
    [101, '101st'],
    [111, '111th'],
    [112, '112th'],
    [0, '0th'],
  ])('%d is %s', (n, word) => {
    expect(ordinal(n)).toBe(word);
  });
});

describe('accidentReportAlert', () => {
  const facts = {
    reportId: 'r1',
    lake: 'Example Pond',
    at: AT,
    roughTime: false,
    who: ['companion'] as const,
    author: 'Pat Doe',
    firstName: 'Pat',
    added: false,
  };

  it('posted, with the answer only staff and the author may read', () => {
    expect(accidentReportAlert({ ...facts, subArea: 'South bay', outcome: 'serious' })).toEqual({
      subject: 'Accident report, someone badly hurt: Example Pond',
      channel: 'ACCIDENT REPORT',
      tone: 'safety',
      meta: ['SENT AT ONCE'],
      title: 'Someone in Pat’s group went through the ice.',
      blocks: [
        {
          kind: 'lede',
          text: 'The report is up. You can hide it, clear the words about who helped, or take it out of the strip above Latest.',
        },
        {
          kind: 'facts',
          rows: [
            { label: 'Where', value: 'Example Pond · South bay' },
            { label: 'When', value: `About ${hudWhen(AT, ET)}` },
            {
              label: 'How everyone is',
              value: 'Someone was badly hurt',
              tone: 'safety',
            },
            { label: 'Posted by', value: 'Pat Doe' },
          ],
        },
        {
          kind: 'paragraph',
          text: 'Only moderators and the author can see how everyone is. Please keep it that way.',
        },
      ],
      button: { label: 'Read the report', path: '/report/r1' },
    });
  });

  it('names a death in the subject', () => {
    expect(accidentReportAlert({ ...facts, outcome: 'died' }).subject).toBe(
      'Accident report, someone died: Example Pond',
    );
  });

  it('added later, with no time and no answer; only the worst one is in the subject', () => {
    const alert = accidentReportAlert({ ...facts, roughTime: true, added: true });
    expect(alert.subject).toBe('Accident report: Example Pond');
    expect(blockOf(alert, 'lede').text).toMatch(
      /^This was added or changed on a report that’s already up\./,
    );
    expect(blockOf(alert, 'facts').rows.map((r) => r.value)).toEqual([
      'Example Pond',
      'Thu, Dec 10, time not given',
      'They didn’t say',
      'Pat Doe',
    ]);
    const hurt = accidentReportAlert({ ...facts, outcome: 'hurt' });
    expect(hurt.subject).toBe('Accident report: Example Pond');
    expect(textOf(hurt)).toContain('Someone was hurt');
  });
});

describe('safetyFlagAlert', () => {
  it('a flagged report: its place, time and calls, who posted and flagged it, and their note', () => {
    const alert = safetyFlagAlert({
      flagId: 'f1',
      target: {
        lake: 'Lake Morey',
        subArea: 'South bay',
        at: AT,
        says: 'Good · Not for beginners',
        author: 'Pat Doe',
      },
      flagger: 'Sam Rivera',
      flaggedAt: AT,
      note: '  The bay was open water.  ',
    });
    expect(alert).toEqual({
      subject: 'Safety flag: unsafe false report',
      channel: 'SAFETY FLAG',
      tone: 'safety',
      meta: ['LANE: PRIORITY'],
      title: 'Someone flagged a report as dangerously false',
      blocks: [
        { kind: 'lede', text: "It's waiting at the top of the priority lane." },
        {
          kind: 'facts',
          rows: [
            { label: 'Report', value: `Lake Morey · South bay · ${hudWhen(AT, ET)}` },
            { label: 'It says', value: 'Good · Not for beginners' },
            { label: 'Flagged as', value: 'Dangerously false', tone: 'safety' },
            { label: 'Posted by', value: 'Pat Doe' },
            { label: 'Flagged by', value: `Sam Rivera · ${hudClock(AT, ET)}` },
            { label: 'Their note', value: '“The bay was open water.”' },
          ],
        },
      ],
      button: { label: 'Review the flag', path: '/admin/inbox?item=flag:f1' },
    });
    expect(hudClock(AT, ET)).toBe('10:12 am');
  });

  it('a report with no sub-area or calls, and a blank note, leaves those rows out', () => {
    const alert = safetyFlagAlert({
      flagId: 'f2',
      target: { lake: 'Lake Morey', at: AT, author: 'Pat Doe' },
      flagger: 'Sam',
      flaggedAt: AT,
      note: '   ',
    });
    expect(blockOf(alert, 'facts').rows.map((r) => r.label)).toEqual([
      'Report',
      'Flagged as',
      'Posted by',
      'Flagged by',
    ]);
    expect(blockOf(alert, 'facts').rows[0]?.value).toBe(`Lake Morey · ${hudWhen(AT, ET)}`);
  });

  it('anything but a report is named by a sentence, with its author only when known', () => {
    const anon = safetyFlagAlert({
      flagId: 'f3',
      target: { what: 'A user' },
      flagger: 'Sam',
      flaggedAt: AT,
    });
    expect(anon.title).toBe('Someone flagged something as dangerously false');
    expect(blockOf(anon, 'facts').rows.map((r) => [r.label, r.value])).toEqual([
      ['Flagged', 'A user'],
      ['Flagged as', 'Dangerously false'],
      ['Flagged by', `Sam · ${hudClock(AT, ET)}`],
    ]);
    const known = safetyFlagAlert({
      flagId: 'f4',
      target: { what: 'A comment', author: 'Pat' },
      flagger: 'Sam',
      flaggedAt: AT,
    });
    expect(blockOf(known, 'facts').rows.map((r) => r.label)).toContain('Posted by');
  });

  it('a stranger’s note is shown as typed, and nothing says the ice is safe (D3)', () => {
    const alert = safetyFlagAlert({
      flagId: 'f5',
      target: { lake: 'L', at: AT, author: 'A' },
      flagger: 'B',
      flaggedAt: AT,
      note: '**thin** <b>keep off</b>',
    });
    expect(textOf(alert)).toContain('“**thin** <b>keep off</b>”');
    expect(textOf(alert)).not.toMatch(/\bsafe\b|good to go|skateable/i);
  });
});

describe('contradictionAlert', () => {
  it('names who, since when, which occurrence, and what to look at before acting', () => {
    const alert = contradictionAlert({
      flagId: 'f9',
      who: 'Pat Doe',
      joinedAt: Date.parse('2026-01-20T12:00:00Z'),
      occurrences: 3,
    });
    expect(alert).toMatchObject({
      subject: 'Safety flag: contradiction pattern',
      channel: 'SAFETY FLAG',
      tone: 'safety',
      meta: ['LANE: PRIORITY'],
      title: 'A contributor crossed the contradiction line',
      button: { label: 'Review the flag', path: '/admin/inbox?item=flag:f9' },
    });
    expect(blockOf(alert, 'facts').rows.slice(0, 2)).toEqual([
      { label: 'Who', value: 'Pat Doe · on Gli since Jan 2026' },
      { label: 'Occurrence', value: '3rd · on the same open flag' },
    ]);
    expect(blockOf(alert, 'facts').rows[2]?.label).toBe('Before acting');
  });

  it('a join in the last hours of a month in New York is that month, not UTC’s next', () => {
    const alert = contradictionAlert({
      flagId: 'f',
      who: 'P',
      joinedAt: Date.parse('2026-02-01T03:00:00Z'),
      occurrences: 1,
    });
    expect(blockOf(alert, 'facts').rows[0]?.value).toBe('P · on Gli since Jan 2026');
    expect(blockOf(alert, 'facts').rows[1]?.value).toBe('1st · on the same open flag');
  });
});

describe('clerkFailedAlert', () => {
  const base = {
    clerkUserId: 'user_2abc',
    failure: 'HTTP 503',
    attempts: 4,
    fix: 'Unban the user in the Clerk dashboard.',
  };

  it.each([
    ['ban', "A ban didn't reach Clerk"],
    ['unban', "An unban didn't reach Clerk"],
    ['delete', "A deletion didn't reach Clerk"],
  ])('%s: its own title', (what, title) => {
    const alert = clerkFailedAlert({ ...base, what, who: null });
    expect(alert.title).toBe(title);
    expect(alert.subject).toBe(`Clerk ${what} failed — manual fix needed`);
    expect(alert.channel).toBe('CLERK');
    expect(alert.button).toEqual({ label: 'Open people', path: '/admin/people' });
  });

  it('a named person: the name, the Clerk id under it; the error and the fix', () => {
    const alert = clerkFailedAlert({ ...base, what: 'unban', who: 'Sam Rivera' });
    expect(alert.meta).toEqual(['4 TRIES']);
    expect(blockOf(alert, 'facts').rows).toEqual([
      { label: 'Who', value: 'Sam Rivera', sub: 'user_2abc' },
      { label: 'Last error', value: 'HTTP 503 · after 4 tries', mono: true },
      { label: 'To fix', value: 'Unban the user in the Clerk dashboard.' },
    ]);
  });

  it('no profile: the Clerk id alone, in mono; one try reads singular', () => {
    const alert = clerkFailedAlert({ ...base, what: 'ban', who: null, attempts: 1 });
    expect(alert.meta).toEqual(['1 TRY']);
    expect(blockOf(alert, 'facts').rows[0]).toEqual({
      label: 'Who',
      value: 'user_2abc',
      mono: true,
    });
    expect(blockOf(alert, 'facts').rows[1]?.value).toBe('HTTP 503 · after 1 try');
  });

  it('the daily check: its own words, and the job named as a job, not a person', () => {
    const alert = clerkFailedAlert({
      ...base,
      what: 'reconcile',
      who: null,
      clerkUserId: 'the daily ban-lock check',
    });
    expect(alert.title).toBe("The daily ban-lock check didn't finish");
    expect(blockOf(alert, 'facts').rows[0]).toEqual({
      label: 'Job',
      value: 'the daily ban-lock check',
    });
  });

  it('a kind of write it has no words for still says what failed', () => {
    const alert = clerkFailedAlert({ ...base, what: 'rename', who: null });
    expect(alert.title).toBe('A Clerk rename failed');
    expect(blockOf(alert, 'lede').text).toBe('Gli asked Clerk to rename, and Clerk kept refusing.');
  });
});

describe('clerkLocksAlert', () => {
  const quiet = {
    unlocked: 0,
    locked: 0,
    bannedChecked: 3,
    lockedChecked: 5,
    overCap: 0,
    maxRepairs: 50,
    capped: false,
    maxReads: 1000,
  };

  it('repairs both ways: counts in the rows and the subject, the caution, and no names', () => {
    const alert = clerkLocksAlert({ ...quiet, unlocked: 2, locked: 1 });
    expect(alert.subject).toBe('Clerk sign-in locks: 3 repaired');
    expect(alert.title).toBe('Sign-in locks: 3 repaired');
    expect(alert.channel).toBe('DAILY CHECK');
    expect(blockOf(alert, 'facts').rows).toEqual([
      { label: 'Unlocked 2', value: 'Not banned in Gli, but Clerk was blocking their sign-in' },
      { label: 'Locked 1', value: 'Banned in Gli, but Clerk still let them sign in' },
      { label: 'Checked', value: '3 banned in Gli · 5 locked in Clerk', mono: true },
    ]);
    expect(blockOf(alert, 'caution').text).toContain('A repair means a sync was lost');
    // The run keeps no names, so the alert can carry none: every value is a count or our words.
    expect(JSON.stringify(alert)).not.toMatch(/user_|@/);
  });

  it('past its repair cap: the rest are counted, with what that suggests', () => {
    const alert = clerkLocksAlert({ ...quiet, unlocked: 50, overCap: 7 });
    const over = blockOf(alert, 'facts').rows.find((r) => r.label === 'Still out of step');
    expect(over?.value).toContain("7 more, past this run's limit of 50 repairs.");
  });

  it('out of step with nothing repaired (all over the cap): no caution about repairs', () => {
    const alert = clerkLocksAlert({ ...quiet, overCap: 4 });
    expect(alert.subject).toBe('Clerk sign-in locks: 0 repaired');
    expect(alert.blocks.some((b) => b.kind === 'caution')).toBe(false);
  });

  it('a run that only hit its read limit says so, not that it found anyone out of step', () => {
    const alert = clerkLocksAlert({ ...quiet, capped: true });
    expect(alert.subject).toBe('Clerk sign-in locks: the daily check stopped at its limit');
    expect(alert.title).toBe('The lock check stopped early');
    expect(blockOf(alert, 'facts').rows.map((r) => r.label)).toEqual(['Checked', 'Stopped at']);
    expect(blockOf(alert, 'facts').rows[1]?.value).toBe(
      'Its limit of 1000 Clerk reads, before it had checked everyone',
    );
    expect(JSON.stringify(alert)).not.toMatch(/out of step|A repair means/);
  });
});

describe('exportStuckAlert', () => {
  it('names the storage id and the row, so the file can be found and deleted', () => {
    const alert = exportStuckAlert({ storageId: 'kg2abc', exportId: 'j57xyz', attempts: 5 });
    expect(alert).toMatchObject({
      subject: 'Data-export bundle could not be deleted',
      channel: 'DATA EXPORT',
      meta: ['5 TRIES'],
      title: "An export file won't delete",
      button: { label: 'Open the console', path: '/admin' },
    });
    expect(blockOf(alert, 'lede').text).toContain('5 tries to delete it have failed');
    expect(blockOf(alert, 'facts').rows.slice(0, 2)).toEqual([
      { label: 'Storage ID', value: 'kg2abc', mono: true },
      { label: 'Export row', value: 'j57xyz', mono: true },
    ]);
  });
});

describe('analyticsEraseFailedAlert', () => {
  it('names the PostHog id, the last error and the fix, and counts one try as one', () => {
    const alert = analyticsEraseFailedAlert({
      distinctId: 'user_2abc',
      failure: '403 Forbidden',
      attempts: 1,
    });
    expect(alert).toMatchObject({
      subject: 'Analytics deletion failed — manual fix needed',
      channel: 'POSTHOG',
      meta: ['1 TRY'],
      title: "A deletion didn't reach PostHog",
    });
    const rows = blockOf(alert, 'facts').rows;
    expect(rows[0]).toEqual({ label: 'PostHog ID', value: 'user_2abc', mono: true });
    expect(rows[1]?.value).toBe('403 Forbidden · after 1 try');
    expect(rows[2]?.value).toMatch(/analyticsErasure:sendOwed/);
    expect(analyticsEraseFailedAlert({ distinctId: 'x', failure: 'f', attempts: 4 }).meta).toEqual([
      '4 TRIES',
    ]);
  });
});

describe('analyticsEraseOwedAlert', () => {
  it('says what is missing and how to send what waits', () => {
    const alert = analyticsEraseOwedAlert({ missing: 'POSTHOG_PERSONS_KEY' });
    expect(alert).toMatchObject({ channel: 'POSTHOG', meta: ['OWED'] });
    const rows = blockOf(alert, 'facts').rows;
    expect(rows[0]).toEqual({ label: 'Missing', value: 'POSTHOG_PERSONS_KEY', mono: true });
    expect(rows[1]?.value).toMatch(/analyticsErasure:sendOwed/);
  });
});

describe('safetyTicketAlert', () => {
  it('who, when, their cleaned words quoted, the ticket’s button and the safety footer', () => {
    const alert = safetyTicketAlert({
      ticketId: 't1',
      fromName: 'Sam Rivera',
      origin: 'member',
      createdAt: AT,
      excerpt: 'The sign at the **north** launch is down',
    });
    expect(alert).toEqual({
      subject: 'New safety ticket',
      channel: 'SUPPORT · SAFETY',
      tone: 'safety',
      meta: ['SENT AT ONCE'],
      title: 'New safety ticket',
      blocks: [
        {
          kind: 'lede',
          text: `From Sam Rivera, ${hudWhen(AT, ET)}. Safety tickets come to you right away.`,
        },
        {
          kind: 'quote',
          label: 'THEIR MESSAGE',
          text: 'The sign at the **north** launch is down',
          rule: 'safety',
        },
      ],
      button: { label: 'Open the ticket', path: '/admin/inbox?item=ticket:t1' },
      footer: SAFETY_TICKET_FOOTER,
    });
  });

  it('an emailed one names no sender; one with no words left says so in our voice', () => {
    const emailed = safetyTicketAlert({
      ticketId: 't',
      fromName: 'never shown',
      origin: 'email',
      createdAt: AT,
      excerpt: EXCERPT_EMPTY,
    });
    expect(emailed.blocks).toEqual([
      {
        kind: 'lede',
        text: `By email, ${hudWhen(AT, ET)}. Safety tickets come to you right away.`,
      },
      { kind: 'paragraph', text: EXCERPT_EMPTY },
    ]);
    expect(textOf(emailed)).not.toContain('never shown');
    // A member's ticket with no name to give is still a member's: never "From undefined".
    expect(
      blockOf(
        safetyTicketAlert({ ticketId: 't', origin: 'member', createdAt: AT, excerpt: 'x' }),
        'lede',
      ).text,
    ).toMatch(/^From a signed-in member, /);
  });
});

describe('supportLaneAlert', () => {
  const base = {
    title: '3 new in Support',
    lede: 'Since the last email.',
    path: '/admin/inbox?lane=support',
  };

  it('topics and since: both rows, the lane button and the lane footer', () => {
    const alert = supportLaneAlert({ ...base, topics: '2 bug · 1 other', since: AT });
    expect(alert).toEqual({
      subject: '3 new in Support',
      channel: 'SUPPORT · HOURLY',
      meta: ['AT MOST HOURLY'],
      title: '3 new in Support',
      blocks: [
        { kind: 'lede', text: 'Since the last email.' },
        {
          kind: 'facts',
          rows: [
            { label: 'By topic', value: '2 bug · 1 other' },
            { label: 'Since', value: 'The last email, at 10:12 am' },
          ],
        },
      ],
      button: { label: 'Open support', path: '/admin/inbox?lane=support' },
      footer: SUPPORT_LANE_FOOTER,
    });
  });

  it('with no rows it leaves the facts block out', () => {
    const alert = supportLaneAlert({ ...base, topics: null });
    expect(alert.blocks).toEqual([{ kind: 'lede', text: 'Since the last email.' }]);
    // An empty topic line is no topic.
    expect(supportLaneAlert({ ...base, topics: '' }).blocks).toHaveLength(1);
  });

  it('only one of the two rows when only one is known', () => {
    expect(blockOf(supportLaneAlert({ ...base, topics: null, since: AT }), 'facts').rows).toEqual([
      { label: 'Since', value: 'The last email, at 10:12 am' },
    ]);
    expect(blockOf(supportLaneAlert({ ...base, topics: '1 bug' }), 'facts').rows).toEqual([
      { label: 'By topic', value: '1 bug' },
    ]);
  });
});

describe('authCodesAlert', () => {
  it('counts the notes sent in a code’s place, and names each mark as it holds', () => {
    const e = authCodesAlert({ count: 50, at: Date.UTC(2026, 11, 21, 12) });
    expect(e.subject).toBe('50 sign-in codes in the last hour');
    const text = JSON.stringify(e.blocks);
    expect(text).toContain('counting the notes sent instead of a code');
    expect(text).toContain(
      '10 sign-in codes an hour to one inbox from one network. Sign-up codes and the two notes: 10 an hour to one inbox, and 10 an hour from one network, all three together.',
    );
  });
});
