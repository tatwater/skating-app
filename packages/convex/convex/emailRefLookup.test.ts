/**
 * **The REF box's read** (B08, D443): `machineryNotifications.lookupEmailRef` finds an email's row
 * on either send log from its REF as a person pastes it — case, spaces, the dash and a leading
 * "REF" forgiven — answers a code that can't be one without throwing, links a person's row to their
 * page only while the account is there, and is admins' only (`machinery.read`). Nothing it answers
 * is a body, a subject or an address.
 */

import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { REF_MATCHES_READ } from './machineryNotifications';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-10T15:00:00Z');
const REF = '4C1D-90AE';

const NOTIF_PREFS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: false,
  greatReportNearby: false,
  moderatorDecision: false,
  supportEmailReceived: false,
};

type ProfileOver = Partial<Omit<Doc<'profiles'>, '_id' | '_creationTime'>>;
async function seedPerson(
  t: T,
  subject: string,
  role: 'member' | 'moderator' | 'admin',
  over: ProfileOver = {},
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      email: `${subject}@example.com`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: NOW - 100 * DAY,
      ...over,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

type SentOver = Partial<Omit<Doc<'sentEmails'>, '_id' | '_creationTime'>>;
const seedSent = (t: T, over: SentOver = {}) =>
  t.run((ctx) =>
    ctx.db.insert('sentEmails', {
      kind: 'dataExport' as const,
      refCode: REF,
      sentAt: NOW - DAY,
      outcome: 'accepted' as const,
      resendId: 'resend-123',
      keepUntil: NOW + 89 * DAY,
      ...over,
    }),
  );

type StaffOver = Partial<Omit<Doc<'staffEmails'>, '_id' | '_creationTime'>>;
const seedStaff = (t: T, over: StaffOver = {}) =>
  t.run((ctx) =>
    ctx.db.insert('staffEmails', {
      kind: 'safetyFlag' as const,
      sentAt: NOW - 2 * DAY,
      recipients: 1,
      accepted: 1,
      ref: 'flag:abc123',
      sentTo: 'operator' as const,
      refCode: REF,
      keepUntil: NOW + 33 * DAY,
      ...over,
    }),
  );

async function setup() {
  const t = harness();
  const admin = await seedPerson(t, 'admin', 'admin');
  const lookup = (code: string) =>
    admin.as.query(api.machineryNotifications.lookupEmailRef, { code });
  return { t, admin, lookup };
}

describe('lookupEmailRef', () => {
  test("finds a person's email: its kind, time, outcome, Resend's id and their page", async () => {
    const { t, lookup } = await setup();
    const skater = await seedPerson(t, 'skater', 'member');
    const id = await seedSent(t, { profileId: skater.id });
    expect(await lookup(REF)).toEqual({
      code: REF,
      matches: [
        {
          log: 'person',
          id,
          kind: 'dataExport',
          sentAt: NOW - DAY,
          outcome: 'accepted',
          resendId: 'resend-123',
          profileId: skater.id,
        },
      ],
    });
  });

  test('finds a staff email: its record as the To staff tab draws it', async () => {
    const { t, lookup } = await setup();
    const id = await seedStaff(t);
    expect(await lookup(REF)).toEqual({
      code: REF,
      matches: [
        {
          log: 'staff',
          id,
          kind: 'safetyFlag',
          sentAt: NOW - 2 * DAY,
          recipients: 1,
          accepted: 1,
          ref: 'flag:abc123',
          sentTo: 'operator',
          pushes: null,
          pushesOk: null,
          pending: false,
        },
      ],
    });
  });

  test('a REF on both logs answers both, newest first', async () => {
    const { t, lookup } = await setup();
    const staff = await seedStaff(t, { sentAt: NOW - DAY / 2 });
    const sent = await seedSent(t, { sentAt: NOW - DAY });
    const { matches } = await lookup(REF);
    expect(matches.map((m) => m.id)).toEqual([staff, sent]);
  });

  test.each([
    ['lowercase', '4c1d-90ae'],
    ['no dash', '4C1D90AE'],
    ['spaces around and inside', '  4c1d 90ae  '],
    ['a leading REF', 'REF 4C1D-90AE'],
    ['a leading ref with a colon', 'ref: 4c1d90ae'],
  ])('reads a REF typed with %s', async (_, typed) => {
    const { t, lookup } = await setup();
    await seedSent(t);
    const answer = await lookup(typed);
    expect(answer.code).toBe(REF);
    expect(answer.matches).toHaveLength(1);
  });

  test.each([
    ['empty', ''],
    ['too short', '4C1D-90A'],
    ['too long', '4C1D-90AE1'],
    ['not hex', '4C1D-90AZ'],
    ['a name', 'Jane Skater'],
    ['far too long', `${'4C1D-90AE '.repeat(20)}`],
  ])('answers "not a REF" for %s, never a throw', async (_, typed) => {
    const { t, lookup } = await setup();
    await seedSent(t);
    expect(await lookup(typed)).toEqual({ code: null, matches: [] });
  });

  test('a REF nobody holds answers no matches', async () => {
    const { t, lookup } = await setup();
    await seedSent(t);
    await seedStaff(t, { refCode: undefined });
    expect(await lookup('0000-0000')).toEqual({ code: '0000-0000', matches: [] });
  });

  test('a staff row from before REFs is never matched', async () => {
    const { t, lookup } = await setup();
    await seedStaff(t, { refCode: undefined });
    expect((await lookup(REF)).matches).toEqual([]);
  });

  test('a clash answers every row, up to the cap per log', async () => {
    const { t, lookup } = await setup();
    for (let i = 0; i < REF_MATCHES_READ + 2; i++) await seedSent(t, { sentAt: NOW - i * DAY });
    const { matches } = await lookup(REF);
    expect(matches).toHaveLength(REF_MATCHES_READ);
    expect(matches.map((m) => m.sentAt)).toEqual(
      [...matches.map((m) => m.sentAt)].sort((a, b) => b - a),
    );
  });

  describe("the person's page", () => {
    test('absent when the row names no one', async () => {
      const { t, lookup } = await setup();
      await seedSent(t);
      const [match] = (await lookup(REF)).matches;
      expect(match).toMatchObject({ log: 'person', profileId: null });
    });

    test('absent when the account was deleted', async () => {
      const { t, lookup } = await setup();
      const gone = await seedPerson(t, 'gone', 'member', { status: 'deleted' });
      await seedSent(t, { profileId: gone.id });
      const [match] = (await lookup(REF)).matches;
      expect(match).toMatchObject({ profileId: null });
    });

    test('absent when the profile row is gone', async () => {
      const { t, lookup } = await setup();
      const gone = await seedPerson(t, 'gone', 'member');
      await seedSent(t, { profileId: gone.id });
      await t.run((ctx) => ctx.db.delete(gone.id));
      const [match] = (await lookup(REF)).matches;
      expect(match).toMatchObject({ profileId: null });
    });

    test("present for a suspended account (they're still there)", async () => {
      const { t, lookup } = await setup();
      const held = await seedPerson(t, 'held', 'member', { status: 'suspended' });
      await seedSent(t, { profileId: held.id, outcome: 'rejected', resendId: undefined });
      const [match] = (await lookup(REF)).matches;
      expect(match).toMatchObject({ profileId: held.id, outcome: 'rejected', resendId: null });
    });
  });

  test('never answers an address, a name, a subject or a body', async () => {
    const { t, lookup } = await setup();
    const skater = await seedPerson(t, 'skater', 'member');
    await seedSent(t, { profileId: skater.id });
    await seedStaff(t);
    const answer = await lookup(REF);
    const text = JSON.stringify(answer);
    expect(text).not.toContain('@');
    expect(text).not.toContain('example.com');
    expect(text).not.toMatch(/"skater"/);
    const allowed = new Set([
      'log',
      'id',
      'kind',
      'sentAt',
      'outcome',
      'resendId',
      'profileId',
      'recipients',
      'accepted',
      'ref',
      'sentTo',
      'pushes',
      'pushesOk',
      'pending',
    ]);
    for (const match of answer.matches) {
      for (const key of Object.keys(match)) expect(allowed).toContain(key);
    }
  });

  describe('the gate (machinery.read: admins only)', () => {
    const refused: [string, 'member' | 'moderator'][] = [
      ['a skater', 'member'],
      ['a moderator', 'moderator'],
    ];
    test.each(refused)('refuses %s', async (_, role) => {
      const t = harness();
      const who = await seedPerson(t, role, role);
      await seedSent(t);
      await expect(
        who.as.query(api.machineryNotifications.lookupEmailRef, { code: REF }),
      ).rejects.toThrow();
    });

    test('refuses a visitor who is not signed in', async () => {
      const t = harness();
      await seedSent(t);
      await expect(
        t.query(api.machineryNotifications.lookupEmailRef, { code: REF }),
      ).rejects.toThrow();
    });

    test('refuses before reading the code: a non-REF is refused too', async () => {
      const t = harness();
      const who = await seedPerson(t, 'member', 'member');
      await expect(
        who.as.query(api.machineryNotifications.lookupEmailRef, { code: 'nope' }),
      ).rejects.toThrow();
    });
  });
});
