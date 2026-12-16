import { STAFF_EMAIL_KINDS, seasonEmailLink } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CLERK_LOCKS,
  DIGEST,
  DIGEST_TO_OPERATOR,
  IMAGERY,
  NOBODY,
  NOW,
  SAFETY,
  SEASON_IMAGERY,
  SEASON_OPENED,
  STAFF_MAIL,
  SUPPORT,
  staffEmail,
  TEST_DONE,
  TEST_NOTHING,
  TEST_PENDING,
  TICKET_BEFORE,
  ZONE,
} from './staffFixtures';
import {
  audienceOf,
  badgeOf,
  kindWordsOf,
  rowViewOf,
  shownOf,
  staffLinkOf,
  statsOf,
  subLineOf,
  testStateOf,
  whenOf,
} from './staffMailModel';
import * as W from './staffWords';

/** A one-address alert (the founder's), at the support ticket's time. */
const FOUNDER_ALERT = {
  ...SUPPORT,
  kind: 'clerkLocks' as const,
  recipients: 1,
  accepted: 1,
  ref: null,
  sentTo: 'operator' as const,
};

const text = (row: ReturnType<typeof staffEmail>) =>
  [
    ...Object.values(rowViewOf(row, NOW, ZONE)),
    ...statsOf(row, ZONE).flatMap((s) => [s.label, s.value, s.unit, s.sub]),
    badgeOf(row).text,
    staffLinkOf(row)?.label,
    staffLinkOf(row)?.what,
  ]
    .filter((s): s is string => typeof s === 'string')
    .join('\n');

describe('the kinds in words', () => {
  it('every kind has a tag and words, and the test is one of them', () => {
    for (const kind of STAFF_EMAIL_KINDS) {
      expect(W.KIND_TAG[kind]).toMatch(/\S/);
      expect(W.KIND_WORDS[kind]).toMatch(/\S/);
    }
    expect(W.KIND_WORDS.test).toBe('Test send');
    expect(W.KIND_TAG.seasonWatch).toBe('Ice watch');
  });

  it('the emailed images’ day cap is an alert, said as what happened to the images', () => {
    expect(W.KIND_TAG.supportImagesCapped).toBe('Alert');
    expect(kindWordsOf({ kind: 'supportImagesCapped', ref: null })).toBe(
      'Emailed images reached the day’s limit',
    );
  });

  it('the emailed images’ full room is an alert of its own, said as what happened to the images', () => {
    expect(W.KIND_TAG.supportImagesFull).toBe('Alert');
    expect(kindWordsOf({ kind: 'supportImagesFull', ref: null })).toBe(
      'Emailed images ran out of room',
    );
  });

  it('the emailed images’ two near alerts are alerts too, said as a heads-up', () => {
    expect(W.KIND_TAG.supportImagesNearCap).toBe('Alert');
    expect(W.KIND_TAG.supportImagesNearFull).toBe('Alert');
    expect(kindWordsOf({ kind: 'supportImagesNearCap', ref: null })).toBe(
      'Emailed images neared the day’s limit',
    );
    expect(kindWordsOf({ kind: 'supportImagesNearFull', ref: null })).toBe(
      'Emailed images were running out of room',
    );
  });

  it('the season watch carries its own email’s kind, and an unknown one is the watch alone', () => {
    expect(kindWordsOf(SEASON_OPENED)).toBe('Season watch · Ice watch started');
    expect(kindWordsOf(SEASON_IMAGERY)).toBe('Season watch · Time to start imagery');
    expect(kindWordsOf({ kind: 'seasonWatch', ref: 'winter' })).toBe(
      'Season watch · Winter set in',
    );
    expect(kindWordsOf({ kind: 'seasonWatch', ref: 'closed' })).toBe(
      'Season watch · Ice watch ended',
    );
    expect(kindWordsOf({ kind: 'seasonWatch', ref: 'toString' })).toBe('Season watch');
    expect(kindWordsOf({ kind: 'seasonWatch', ref: null })).toBe('Season watch');
    // Only the watch reads its reference for words.
    expect(kindWordsOf({ kind: 'imagery', ref: 'opened' })).toBe('Imagery needs a look');
  });

  it('nothing says the ice is safe, and no dollar', () => {
    const words = Object.values(W).filter((w) => typeof w === 'string');
    const all = [...STAFF_MAIL.mail.map(text), ...words].join('\n');
    expect(all).not.toMatch(/\b(safe|skateable|good to go)\b/i);
    expect(all).not.toContain('$');
  });
});

describe('the sub-lines', () => {
  it('one-address alerts say the founder’s address; a miss says so', () => {
    expect(subLineOf(FOUNDER_ALERT)).toBe('Founder’s address');
    expect(subLineOf({ ...FOUNDER_ALERT, accepted: 0 })).toBe('Founder’s address · Not accepted');
  });

  it('a safety ticket’s email and the Support lane’s hourly one go to every staff member', () => {
    expect(subLineOf(SUPPORT)).toBe('Every active staff member · 3 of 3');
    expect(subLineOf(DIGEST)).toBe('Every active staff member · 3 of 3');
    expect(subLineOf({ ...SUPPORT, accepted: 2 })).toBe('Every active staff member · 2 of 3');
  });

  it('who it went to is the row’s own word: a fan-out that fell back to the operator address says that address', () => {
    expect(audienceOf(DIGEST_TO_OPERATOR)).toBe('founder');
    expect(subLineOf(DIGEST_TO_OPERATOR)).toBe('Founder’s address');
    expect(subLineOf({ ...DIGEST_TO_OPERATOR, accepted: 0 })).toBe(
      'Founder’s address · Not accepted',
    );
    const people = statsOf(DIGEST_TO_OPERATOR, ZONE).find((s) => s.key === 'people');
    expect(people?.sub).toBe(W.FOUNDER_ADDRESS_SUB);
    expect(statsOf(DIGEST_TO_OPERATOR, ZONE).find((s) => s.key === 'by')?.sub).toBe(
      W.ALERT_ADDRESS,
    );
    // The same for a safety ticket's, the season watch's and the admins' imagery alert.
    for (const row of [SUPPORT, SEASON_OPENED, IMAGERY]) {
      expect(audienceOf({ ...row, sentTo: 'operator' })).toBe('founder');
    }
    expect(audienceOf(IMAGERY)).toBe('admins');
    expect(audienceOf(SUPPORT)).toBe('staff');
    expect(audienceOf(TEST_DONE)).toBe('presser');
  });

  it('a ticket’s email from before senders recorded it: any ticket, to the operator address', () => {
    expect(kindWordsOf(TICKET_BEFORE)).toBe('Support ticket');
    expect(subLineOf(TICKET_BEFORE)).toBe('Founder’s address');
    expect(statsOf(TICKET_BEFORE, ZONE).find((s) => s.key === 'by')?.sub).toBe(W.ALERT_ADDRESS);
    expect(staffLinkOf(TICKET_BEFORE)).toMatchObject({
      to: '/admin/inbox',
      item: 'ticket:k17fedcba9876543210',
      what: 'The ticket it was about.',
    });
    expect(text(TICKET_BEFORE)).not.toMatch(/safety/i);
    // Today's, recorded as a fan-out, is a safety ticket's.
    expect(kindWordsOf(SUPPORT)).toBe('Safety ticket');
    expect(staffLinkOf(SUPPORT)?.what).toBe('The safety ticket it was about.');
    expect(kindWordsOf({ ...SUPPORT, sentTo: 'operator' })).toBe('Safety ticket');
    // Every other kind before senders recorded it reads by its kind's sender then.
    expect(audienceOf({ ...SEASON_OPENED, sentTo: null })).toBe('staff');
    expect(audienceOf({ ...IMAGERY, sentTo: null })).toBe('admins');
    expect(audienceOf({ ...SAFETY, sentTo: null })).toBe('founder');
    expect(audienceOf({ ...DIGEST, sentTo: null })).toBe('staff');
  });

  it('the emailed images’ day cap goes to every staff member, as the other alerts about email in do', () => {
    const capped = staffEmail(16, { kind: 'supportImagesCapped', recipients: 3, accepted: 3 });
    for (const sentTo of [null, 'staff'] as const) {
      expect(audienceOf({ ...capped, sentTo })).toBe('staff');
      expect(audienceOf({ ...capped, sentTo })).toBe(audienceOf({ kind: 'inboundCapped', sentTo }));
      expect(subLineOf({ ...capped, sentTo })).toBe('Every active staff member · 3 of 3');
    }
    expect(audienceOf({ ...capped, sentTo: 'operator' })).toBe('founder');
    expect(statsOf(capped, ZONE).find((s) => s.key === 'people')?.sub).toBe(W.EVERY_STAFF_SUB);
  });

  it('the emailed images’ full room goes to every staff member, as the day cap’s does', () => {
    const full = staffEmail(17, { kind: 'supportImagesFull', recipients: 3, accepted: 2 });
    for (const sentTo of [null, 'staff'] as const) {
      expect(audienceOf({ ...full, sentTo })).toBe('staff');
      expect(audienceOf({ ...full, sentTo })).toBe(
        audienceOf({ kind: 'supportImagesCapped', sentTo }),
      );
      expect(subLineOf({ ...full, sentTo })).toBe('Every active staff member · 2 of 3');
    }
    expect(audienceOf({ ...full, sentTo: 'operator' })).toBe('founder');
  });

  it('the two near alerts go to every staff member, as the full ones do', () => {
    for (const kind of ['supportImagesNearCap', 'supportImagesNearFull'] as const) {
      const near = staffEmail(18, { kind, recipients: 3, accepted: 3 });
      for (const sentTo of [null, 'staff'] as const) {
        expect(audienceOf({ ...near, sentTo })).toBe('staff');
        expect(subLineOf({ ...near, sentTo })).toBe('Every active staff member · 3 of 3');
      }
      expect(audienceOf({ ...near, sentTo: 'operator' })).toBe('founder');
    }
  });

  it('broadcasts say who and how many took it', () => {
    expect(subLineOf(SEASON_OPENED)).toBe('Every active staff member · 3 of 3');
    expect(subLineOf(SEASON_IMAGERY)).toBe('Every active staff member · 2 of 3');
    expect(subLineOf(IMAGERY)).toBe('Admins · 2 of 2');
  });

  it('nobody set to receive it reads plainly', () => {
    expect(subLineOf(NOBODY)).toBe(W.NOBODY);
    expect(subLineOf({ ...IMAGERY, recipients: 0, accepted: 0 })).toBe(W.NOBODY);
    expect(badgeOf(NOBODY)).toEqual({ text: 'Nobody to send to', tone: 'dim' });
  });

  it('a test: still sending, its sends, nothing accepted, nowhere', () => {
    expect(subLineOf(TEST_PENDING)).toBe('Still sending');
    expect(subLineOf(TEST_DONE)).toBe('2 phones · 2 ok · Email accepted');
    expect(subLineOf({ ...TEST_DONE, pushes: 1, pushesOk: 1, recipients: 0, accepted: 0 })).toBe(
      '1 phone · 1 ok · No email',
    );
    expect(subLineOf({ ...TEST_DONE, pushes: 1, pushesOk: 1, accepted: 0 })).toBe(
      '1 phone · 1 ok · Email not accepted',
    );
    expect(subLineOf(TEST_NOTHING)).toBe('Done · nothing was accepted');
    expect(subLineOf({ ...TEST_DONE, pushes: 0, pushesOk: 0, recipients: 0, accepted: 0 })).toBe(
      'Done · there was nowhere to send it',
    );
  });

  it('a test stopped past the action limit reads as done, never as an error', () => {
    // `abandonTest`: pending cleared, the counts as they were at the press.
    const abandoned = { ...TEST_PENDING, pending: false };
    expect(testStateOf(abandoned)).toBe('nothing');
    expect(badgeOf(abandoned)).toEqual({ text: 'Nothing accepted', tone: 'dim' });
    expect(text(abandoned)).not.toMatch(/fail|error|wrong/i);
  });
});

describe('the badge', () => {
  it('a miss is amber, never red', () => {
    expect(badgeOf(SEASON_IMAGERY)).toEqual({ text: 'Sent · 2 of 3', tone: 'warn' });
    expect(badgeOf(SEASON_OPENED)).toEqual({ text: 'Sent · 3 of 3', tone: 'default' });
    expect(badgeOf(TEST_PENDING)).toEqual({ text: 'Sending', tone: 'lit' });
    expect(badgeOf(TEST_DONE)).toEqual({ text: 'Sent', tone: 'default' });
    for (const row of STAFF_MAIL.mail) expect(badgeOf(row).tone).not.toBe('bad');
  });
});

describe('the links', () => {
  it('a flag or a ticket opens its Inbox item; imagery Imagery', () => {
    expect(staffLinkOf(SUPPORT)).toMatchObject({
      to: '/admin/inbox',
      item: 'ticket:k17abcdef0123456789',
    });
    expect(staffLinkOf(SAFETY)).toMatchObject({
      to: '/admin/inbox',
      item: 'flag:k27abcdef0123456789',
    });
    expect(staffLinkOf({ kind: 'contradiction', ref: 'flag:abc' })).toMatchObject({
      to: '/admin/inbox',
    });
    expect(staffLinkOf(IMAGERY)).toMatchObject({ to: '/admin/machinery/imagery' });
  });

  it('a season email points where its own button does: Start imagery to Imagery, news to Seasons', () => {
    expect(staffLinkOf(SEASON_OPENED)).toMatchObject({ to: '/admin/machinery/imagery' });
    expect(staffLinkOf({ kind: 'seasonWatch', ref: 'imagery' })).toMatchObject({
      to: '/admin/machinery/imagery',
    });
    expect(staffLinkOf({ kind: 'seasonWatch', ref: 'winter' })).toMatchObject({
      to: '/admin/seasons',
    });
    expect(staffLinkOf({ kind: 'seasonWatch', ref: 'closed' })).toMatchObject({
      to: '/admin/seasons',
    });
    // A kind the rule doesn't know, or none: the watch's own page.
    expect(staffLinkOf({ kind: 'seasonWatch', ref: null })).toMatchObject({ to: '/admin/seasons' });
    expect(staffLinkOf({ kind: 'seasonWatch', ref: 'toString' })).toMatchObject({
      to: '/admin/seasons',
    });
    // The one rule the email's button reads.
    for (const ref of ['opened', 'imagery', 'winter', 'closed']) {
      expect(staffLinkOf({ kind: 'seasonWatch', ref })?.to).toBe(seasonEmailLink(ref));
    }
  });

  it('the Support lane’s hourly email opens the lane, whatever its reference', () => {
    const lane = { to: '/admin/inbox', lane: 'support', label: W.INBOX_LINK };
    expect(staffLinkOf(DIGEST)).toMatchObject(lane);
    expect(staffLinkOf(DIGEST)).not.toHaveProperty('item');
    expect(staffLinkOf({ kind: 'supportDigest', ref: 'ticket:abc' })).toMatchObject(lane);
    expect(staffLinkOf(DIGEST)?.what).toBe(W.SUPPORT_LANE_FOR);
  });

  it('the alerts about email coming in open the Support lane, as their own button does', () => {
    for (const kind of [
      'inboundFailed',
      'inboundCapped',
      'supportImagesCapped',
      'supportImagesFull',
      'supportImagesNearCap',
      'supportImagesNearFull',
    ] as const) {
      expect(staffLinkOf({ kind, ref: null })).toEqual({
        to: '/admin/inbox',
        lane: 'support',
        label: W.INBOX_LINK,
        what: 'The Support lane, where emailed tickets come in.',
      });
      expect(staffLinkOf({ kind, ref: 'ticket:abc' })).not.toHaveProperty('item');
    }
  });

  it('a reference of any other shape is no link', () => {
    expect(staffLinkOf({ kind: 'supportTicket', ref: null })).toBeNull();
    expect(staffLinkOf({ kind: 'supportTicket', ref: 'flag:abc' })).toBeNull();
    expect(staffLinkOf({ kind: 'safetyFlag', ref: 'ticket:abc' })).toBeNull();
    expect(staffLinkOf({ kind: 'safetyFlag', ref: 'flag:Kate Donovan' })).toBeNull();
    expect(staffLinkOf({ kind: 'safetyFlag', ref: 'kate@example.com' })).toBeNull();
    expect(staffLinkOf({ kind: 'safetyFlag', ref: 'body:abc' })).toBeNull();
    expect(staffLinkOf({ kind: 'safetyFlag', ref: `flag:${'a'.repeat(65)}` })).toBeNull();
    expect(staffLinkOf({ kind: 'exportStuck', ref: 'dataExports:abc' })).toBeNull();
    expect(staffLinkOf(CLERK_LOCKS)).toBeNull();
    expect(staffLinkOf(TEST_DONE)).toBeNull();
  });

  it('a reference is never drawn, whatever it holds', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...STAFF_EMAIL_KINDS),
        fc.string({ minLength: 1, maxLength: 40 }),
        fc.boolean(),
        (kind, junk, prefixed) => {
          const ref = `${prefixed ? 'flag:' : ''}ZQX${junk}`;
          const row = staffEmail(1, { kind, ref, recipients: 2, accepted: 1 });
          expect(text(row)).not.toContain('ZQX');
        },
      ),
    );
  });
});

describe('the detail’s tiles', () => {
  it('an alert: sent, people N of M, sent by Resend to the alert address', () => {
    expect(statsOf(FOUNDER_ALERT, ZONE)).toEqual([
      expect.objectContaining({ key: 'sent', value: '10:12', sub: 'Mon 12 Oct' }),
      expect.objectContaining({
        key: 'people',
        value: '1',
        unit: 'of 1',
        sub: 'The one alert address',
      }),
      expect.objectContaining({ key: 'by', value: 'Resend', sub: 'To the alert address' }),
    ]);
  });

  it('a broadcast that missed one is amber; nobody is dim', () => {
    const people = (row: typeof SUPPORT) => statsOf(row, ZONE).find((s) => s.key === 'people');
    expect(people(SEASON_IMAGERY)).toMatchObject({ value: '2', unit: 'of 3', tone: 'warn' });
    expect(people(SEASON_IMAGERY)?.sub).toBe('Admins and moderators');
    expect(people(IMAGERY)).toMatchObject({ sub: 'Admins only' });
    expect(people(IMAGERY)?.tone).toBeUndefined();
    expect(people(NOBODY)).toMatchObject({ value: '0', tone: 'dim', sub: W.NOBODY });
    // A safety ticket's email is a broadcast now, its addresses from Clerk.
    expect(people(SUPPORT)).toMatchObject({
      value: '3',
      unit: 'of 3',
      sub: 'Admins and moderators',
    });
    expect(statsOf(SUPPORT, ZONE).find((s) => s.key === 'by')?.sub).toBe(W.ADDRESSES_FROM_CLERK);
  });

  it('a test: its phones, its email, straight from the console', () => {
    expect(statsOf(TEST_DONE, ZONE).map((s) => [s.key, s.value, s.unit, s.sub])).toEqual([
      ['sent', '13:47', undefined, 'Wed 14 Oct'],
      ['push', '2', 'phones', '2 ok'],
      ['email', '1', 'of 1', 'Accepted by Resend'],
      ['by', 'Expo', '+\u00a0Resend', 'Straight from the console'],
    ]);
    const pending = statsOf(TEST_PENDING, ZONE);
    expect(pending.find((s) => s.key === 'push')?.sub).toBe('Still sending');
    expect(pending.find((s) => s.key === 'email')?.sub).toBe('Still sending');
    const none = statsOf(
      { ...TEST_DONE, pushes: 0, pushesOk: 0, recipients: 0, accepted: 0 },
      ZONE,
    );
    expect(none.find((s) => s.key === 'push')).toMatchObject({
      sub: 'No phones signed in',
      tone: 'dim',
    });
    expect(none.find((s) => s.key === 'email')).toMatchObject({
      sub: 'No address on file',
      tone: 'dim',
    });
    expect(statsOf(TEST_NOTHING, ZONE).find((s) => s.key === 'email')?.sub).toBe(
      'Resend didn’t take it',
    );
    expect(statsOf({ ...TEST_DONE, pushes: 1 }, ZONE).find((s) => s.key === 'push')?.unit).toBe(
      'phone',
    );
  });

  it('nothing on a test suggests the skaters’ queue or an inbox', () => {
    for (const row of [TEST_DONE, TEST_PENDING, TEST_NOTHING]) {
      expect(text(row)).not.toMatch(/queue|inbox/i);
    }
  });
});

describe('the time and the selection', () => {
  it('the clock today, else the weekday and the day, in the viewer’s zone', () => {
    expect(whenOf(NOW - 60_000, NOW, ZONE)).toBe('14:11');
    expect(whenOf(NOW - 2 * 86_400_000, NOW, ZONE)).toBe('Mon 12 Oct');
    // 23:30 the night before in New York is already today in UTC: the viewer's day decides.
    const lateLastNight = Date.UTC(2026, 9, 14, 3, 30);
    expect(whenOf(lateLastNight, NOW, ZONE)).toBe('Tue 13 Oct');
    expect(whenOf(lateLastNight, NOW, 'UTC')).toBe('03:30');
  });

  it('the URL’s record, else the newest; one not listed says so', () => {
    expect(shownOf(STAFF_MAIL.mail, undefined)).toEqual({ row: TEST_DONE, missing: false });
    expect(shownOf(STAFF_MAIL.mail, IMAGERY.id)).toEqual({ row: IMAGERY, missing: false });
    expect(shownOf(STAFF_MAIL.mail, 'k57nothere')).toEqual({ row: null, missing: true });
    expect(shownOf([], undefined)).toEqual({ row: null, missing: false });
  });
});
