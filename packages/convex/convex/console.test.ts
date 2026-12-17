import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { markReady, refreshPersonRow } from './lib/peopleRows';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

/**
 * The Inbox's stored items for rows seeded raw (B01-5): the Overview's Inbox card reads the items'
 * counts, so a test that seeds source rows directly files them the way the backfill does.
 */
async function fileStored(t: {
  mutation: (
    fn: typeof internal.inboxItems.backfill,
    args: { restart?: boolean },
  ) => Promise<{ done: boolean }>;
}) {
  for (let i = 0; i < 100; i++) {
    const pass = await t.mutation(internal.inboxItems.backfill, i === 0 ? { restart: true } : {});
    if (pass.done) return;
  }
  throw new Error('the Inbox backfill did not finish');
}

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

async function seedUser(
  t: ReturnType<typeof convexTest>,
  subject: string,
  role: 'member' | 'moderator' | 'admin' = 'member',
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

const DAY = 86_400_000;

async function seedFlag(
  t: ReturnType<typeof convexTest>,
  flaggerId: Id<'profiles'>,
  reason: 'unsafe_false_report' | 'no_public_access' | 'spam',
  targetType: 'report' | 'waterbody' | 'user',
  targetId: string,
  subjectUserId: Id<'profiles'> | null = null,
) {
  await t.run((ctx) =>
    ctx.db.insert('contentFlags', {
      flaggerId,
      targetType,
      targetId,
      reason,
      status: 'open',
      // Whose it is, as the writers stamp it; these targets are made up, so nobody's by default.
      ...(targetType === 'user' ? {} : { subjectUserId }),
      createdAt: Date.now(),
    }),
  );
}

/** Every profile's People row, as the writers and the backfill keep them. */
async function syncPeople(t: ReturnType<typeof convexTest>) {
  await t.run(async (ctx) => {
    for (const p of await ctx.db.query('profiles').collect()) await refreshPersonRow(ctx, p._id);
    await markReady(ctx, 'rows');
  });
}

async function seedRequest(
  t: ReturnType<typeof convexTest>,
  requesterId: Id<'profiles'>,
  kind: 'activate' | 'name_bay' | 'name_landmark',
) {
  await t.run((ctx) =>
    ctx.db.insert('waterBodyRequests', {
      kind,
      status: 'open',
      requesterId,
      coord: { lat: 43.6, lng: -72.1 },
      ...(kind === 'name_bay' ? { name: 'Shaker cove', nameKey: 'shaker cove' } : {}),
      createdAt: Date.now(),
    }),
  );
}

describe('console.overview (B01 §5.1)', () => {
  test('counts every inbox lane, access reports per body, and places apart from requests', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const skater = await seedUser(t, 's');
    await seedFlag(t, skater.id, 'unsafe_false_report', 'report', 'r1');
    await seedFlag(t, skater.id, 'no_public_access', 'waterbody', 'b1');
    await seedFlag(t, skater.id, 'no_public_access', 'waterbody', 'b1');
    await seedFlag(t, skater.id, 'no_public_access', 'waterbody', 'b2');
    await seedFlag(t, skater.id, 'spam', 'report', 'r2');
    await seedFlag(t, skater.id, 'spam', 'user', skater.id);
    await seedRequest(t, skater.id, 'activate');
    await seedRequest(t, skater.id, 'name_bay');
    await seedRequest(t, skater.id, 'name_landmark');
    await syncPeople(t);

    await fileStored(t);
    const o = await mod.as.query(api.console.overview, {});
    expect(o.inbox.safety).toEqual({ count: 1, capped: false });
    expect(o.inbox.accessReports).toEqual({ count: 2, capped: false });
    expect(o.inbox.contentFlags).toEqual({ count: 2, capped: false });
    expect(o.inbox.requests).toEqual({ count: 1, capped: false });
    expect(o.inbox.placesAsked).toEqual({ count: 2, capped: false });
    expect(o.inbox.drawnBodies).toEqual({ count: 0, capped: false });
    expect(o.inbox.oldestOpenAt).not.toBeNull();
    expect(o.people.flaggedPeople).toEqual({ count: 1, capped: false });
  });

  test('flagged people are the people flagged and the people whose content is (one rule with the lane)', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const filer = await seedUser(t, 'f');
    const flagged = await seedUser(t, 'flagged');
    const author = await seedUser(t, 'author');
    await seedFlag(t, filer.id, 'spam', 'user', flagged.id);
    await seedFlag(t, filer.id, 'spam', 'report', 'r1', author.id);
    await seedFlag(t, filer.id, 'unsafe_false_report', 'report', 'r2', author.id);
    await syncPeople(t);
    await t.run((ctx) => markReady(ctx, 'flagSubjects'));
    await fileStored(t);
    const o = await mod.as.query(api.console.overview, {});
    expect(o.people.flaggedPeople).toEqual({ count: 2, capped: false });
    expect(o.people.pending).toEqual([]);
    const lanes = await mod.as.query(api.people.lanes, {});
    expect(lanes.lanes.find((l) => l.lane === 'flagged')?.count).toEqual(o.people.flaggedPeople);
    // A content flag the subject backfill hasn't reached: the card says not ready, not capped.
    await t.run((ctx) =>
      ctx.db.insert('contentFlags', {
        flaggerId: filer.id,
        targetType: 'report',
        targetId: 'r3',
        reason: 'spam',
        status: 'open',
        createdAt: Date.now(),
      }),
    );
    await fileStored(t);
    const later = (await mod.as.query(api.console.overview, {})).people;
    expect(later.flaggedPeople).toEqual({ count: 2, capped: false });
    expect(later.pending).toEqual(['flagSubjects']);
  });

  test('support is counted for every staff member, a moderator as an admin (B06)', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const admin = await seedUser(t, 'adm', 'admin');
    const appellant = await seedUser(t, 'appellant');
    await t.run(async (ctx) => {
      // An appeal is from someone suspended or banned (D438).
      await ctx.db.patch(appellant.id, { status: 'banned' });
    });
    await t.run((ctx) =>
      ctx.db.insert('supportTickets', {
        userId: appellant.id,
        category: 'account',
        status: 'open',
        body: 'Appeal: my suspension',
        createdAt: Date.now(),
      }),
    );
    await syncPeople(t);
    // Moderators read the Support lane since the founder's ruling of 2026-12-14, and with it the
    // counts that ride on its read: the Inbox card's support and People's open appeals.
    await fileStored(t);
    const m = await mod.as.query(api.console.overview, {});
    expect(m.inbox.support).toEqual({ count: 1, capped: false });
    expect(m.people.appealsOpen).toEqual({ count: 1, capped: false });
    await fileStored(t);
    const a = await admin.as.query(api.console.overview, {});
    expect(a.inbox.support).toEqual({ count: 1, capped: false });
    expect(a.people.appealsOpen).toEqual({ count: 1, capped: false });
  });

  test('people: staff, live suspensions with the soonest end, the new, the banned, the leaving', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    await seedUser(t, 'adm', 'admin');
    const live = await seedUser(t, 'live');
    const lapsed = await seedUser(t, 'lapsed');
    const gone = await seedUser(t, 'gone');
    const leaver = await seedUser(t, 'leaver');
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.patch(live.id, { status: 'suspended', suspendedUntil: now + 3 * DAY });
      await ctx.db.patch(lapsed.id, { status: 'suspended', suspendedUntil: now - DAY });
      await ctx.db.patch(gone.id, { status: 'banned' });
      await ctx.db.patch(leaver.id, { deletionRequestedAt: now - DAY });
      await ctx.db.patch(mod.id, { createdAt: now - 30 * DAY });
    });
    await syncPeople(t);

    await fileStored(t);
    const p = (await mod.as.query(api.console.overview, {})).people;
    expect(p.moderators.count).toBe(1);
    expect(p.admins.count).toBe(1);
    expect(p.suspended).toEqual({ count: 1, capped: false });
    expect(p.nextSuspensionEnds).toBe(now + 3 * DAY);
    expect(p.banned.count).toBe(1);
    expect(p.leaving.count).toBe(1);
    // Everyone but the back-dated moderator joined this week.
    expect(p.newThisWeek.count).toBe(5);
  });

  test('a no-public-access flag on anything but a body is a content flag, as the Inbox lists it', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const skater = await seedUser(t, 's');
    await seedFlag(t, skater.id, 'no_public_access', 'report', 'r1');
    await fileStored(t);
    const o = await mod.as.query(api.console.overview, {});
    expect(o.inbox.accessReports).toEqual({ count: 0, capped: false });
    expect(o.inbox.contentFlags).toEqual({ count: 1, capped: false });
  });

  test('a support ticket in progress is still waiting; a resolved one is not', async () => {
    const t = convexTest(schema, modules);
    const admin = await seedUser(t, 'adm', 'admin');
    const one = await seedUser(t, 'one');
    const two = await seedUser(t, 'two');
    await t.run(async (ctx) => {
      // An appeal is from someone suspended or banned (D438).
      await ctx.db.patch(one.id, { status: 'banned' });
      await ctx.db.patch(two.id, { status: 'suspended' });
      for (const status of ['open', 'in_progress', 'resolved'] as const) {
        await ctx.db.insert('supportTickets', {
          userId: status === 'in_progress' ? two.id : one.id,
          category: 'account',
          status,
          body: `Appeal (${status})`,
          createdAt: Date.now(),
          ...(status === 'resolved' ? { resolvedAt: Date.now() } : {}),
        });
      }
      // A second waiting appeal from the same person: appeals are counted as people (one rule
      // with the Appeals open lane), so it adds nothing.
      await ctx.db.insert('supportTickets', {
        userId: one.id,
        category: 'account',
        status: 'open',
        body: 'Appeal again',
        createdAt: Date.now(),
      });
    });
    await syncPeople(t);
    await fileStored(t);
    const o = await admin.as.query(api.console.overview, {});
    expect(o.inbox.support).toEqual({ count: 3, capped: false });
    expect(o.people.appealsOpen).toEqual({ count: 2, capped: false });
    const lanes = await admin.as.query(api.people.lanes, {});
    expect(lanes.lanes.find((l) => l.lane === 'appeals')?.count).toEqual(o.people.appealsOpen);
  });

  test('a suspension read past the cap says so, though the live count is filtered', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    await t.run(async (ctx) => {
      for (let i = 0; i < 201; i++) {
        await ctx.db.insert('profiles', {
          clerkUserId: `s${i}`,
          displayName: `s${i}`,
          username: `s${i}`,
          driveTimePrefMinutes: 60,
          profileVisibility: 'public' as const,
          notificationPrefs: NOTIF_PREFS,
          dateOfBirth: Date.UTC(1990, 0, 1),
          reputationPoints: 0,
          role: 'member' as const,
          status: 'suspended' as const,
          suspendedUntil: Date.now() + DAY,
          createdAt: Date.now(),
        });
      }
    });
    await syncPeople(t);
    await fileStored(t);
    const p = (await mod.as.query(api.console.overview, {})).people;
    expect(p.suspended).toEqual({ count: 200, capped: true });
  });

  test('a lane past the old read cap is counted whole: the card reads the stored counts (B01-5)', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const skater = await seedUser(t, 's');
    for (let i = 0; i < 201; i++) await seedFlag(t, skater.id, 'spam', 'report', `r${i}`);
    await fileStored(t);
    const o = await mod.as.query(api.console.overview, {});
    expect(o.inbox.contentFlags).toEqual({ count: 201, capped: false });
  });

  test('flagged people are people: several flags on one account count it once', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const target = await seedUser(t, 'target');
    const other = await seedUser(t, 'other');
    for (const subject of ['f1', 'f2', 'f3']) {
      const flagger = await seedUser(t, subject);
      await seedFlag(t, flagger.id, 'spam', 'user', target.id);
    }
    await seedFlag(t, mod.id, 'spam', 'user', other.id);
    await syncPeople(t);
    await fileStored(t);
    const o = await mod.as.query(api.console.overview, {});
    expect(o.people.flaggedPeople).toEqual({ count: 2, capped: false });
  });

  test('an appeal past a full page of other tickets still counts, and is whole', async () => {
    const t = convexTest(schema, modules);
    const admin = await seedUser(t, 'adm', 'admin');
    const appellant = await seedUser(t, 'appellant');
    await t.run(async (ctx) => {
      await ctx.db.patch(appellant.id, { status: 'suspended' });
      for (let i = 0; i < 201; i++) {
        await ctx.db.insert('supportTickets', {
          category: 'bug',
          status: 'open',
          body: `bug ${i}`,
          createdAt: Date.now(),
        });
      }
      await ctx.db.insert('supportTickets', {
        userId: appellant.id,
        category: 'account',
        status: 'in_progress',
        body: 'Appeal: my suspension',
        createdAt: Date.now(),
      });
    });
    await syncPeople(t);
    await fileStored(t);
    const o = await admin.as.query(api.console.overview, {});
    expect(o.inbox.support).toEqual({ count: 202, capped: false });
    // Appeals read their own index range (account tickets), so a full page of bugs can't hide one.
    expect(o.people.appealsOpen).toEqual({ count: 1, capped: false });
  });

  test('a member is refused', async () => {
    const t = convexTest(schema, modules);
    const member = await seedUser(t, 'm');
    await fileStored(t);
    await expect(member.as.query(api.console.overview, {})).rejects.toThrow(/requires moderator/i);
  });
});
