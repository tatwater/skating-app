/**
 * Data export (D33/D62). The assertions that matter are the ones about what a bundle must NOT contain
 * (a live OAuth token, the Clerk subject) and the one that makes the whole feature worth building the
 * expensive way: photo bytes travel inside the file, so the export still works after the account it
 * describes is gone.
 */
import { DATA_EXPORT_TTL_DAYS, DATA_EXPORT_TTL_MS, EMAIL_REF_PATTERN } from '@skating/core';
import { hudBytes, hudDay, hudWhen } from '@skating/email';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  accountDecisions,
  accountDecisionWords,
  contentDecisions,
  MODERATION_DECISIONS_NOTE,
  RECORD_CAPS,
} from './dataExport';
import { retainOrphanedBundle } from './lib/exportBundles';
import { profileEmailFields } from './lib/profileEmail';
import schema from './schema';

/**
 * D189's minimum set (A10-2: `posts.create` holds every new Report to it, and `reports.create` is
 * that path) in the two values nothing downstream reads — no corroboration, no filter, no card —
 * so a fixture stays about what its test is about.
 */
const OBSERVED = { suitability: 'experienced_only' as const, surfaceTags: ['glass' as const] };

const modules = import.meta.glob('./**/*.*s');

function harness() {
  vi.useFakeTimers();
  // Pinned to `T0` so a fixture dated `T0` is a fresh report — the freshness window (D199, A10-2)
  // refuses one more than a week old at the write, whatever the wall clock says on the day.
  vi.setSystemTime(T0);
  return convexTest(schema, modules);
}

afterEach(() => {
  vi.useRealTimers();
});

const T0 = Date.UTC(2026, 0, 15, 14, 0, 0);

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

async function seedUser(t: ReturnType<typeof convexTest>, subject: string) {
  const id = (await t.run((ctx) =>
    ctx.db.insert('profiles', {
      // The Clerk subject is deliberately NOT the display name here: reusing one string would let the
      // "omits the Clerk subject" test pass on the display name instead of on the thing it names.
      clerkUserId: `clerk_${subject}`,
      displayName: subject,
      username: subject,
      homeCoord: { lat: 44.5, lng: -73.2 },
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 12,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: T0,
    }),
  )) as Id<'profiles'>;
  return { id, as: t.withIdentity({ subject: `clerk_${subject}` }) };
}

async function seedBody(t: ReturnType<typeof convexTest>) {
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId: 'osm/export-1',
        osmId: 'osm/export-1',
        name: 'Shelburne Pond',
        type: 'lakePond' as const,
        polygon: {
          type: 'Polygon' as const,
          coordinates: [
            [
              [0, 0],
              [0, 1],
              [1, 1],
              [1, 0],
              [0, 0],
            ],
          ],
        },
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        centroid: { lat: 0.5, lng: 0.5 },
      },
    ],
  });
  const bodies = await t.run((ctx) => ctx.db.query('waterBodies').collect());
  // biome-ignore lint/style/noNonNullAssertion: the import above just wrote it.
  return bodies[0]!._id;
}

describe('requestExport', () => {
  test('creates a building row and does not start a second build for a double-tap', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');

    const first = await user.as.mutation(api.dataExport.requestExport, {});
    const second = await user.as.mutation(api.dataExport.requestExport, {});

    expect(second).toBe(first);
    const rows = await t.run((ctx) => ctx.db.query('dataExports').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('building');
  });

  test('myExports is owner-scoped', async () => {
    const t = harness();
    const mine = await seedUser(t, 'mine');
    const theirs = await seedUser(t, 'theirs');
    await mine.as.mutation(api.dataExport.requestExport, {});

    expect(await mine.as.query(api.dataExport.myExports, {})).toHaveLength(1);
    expect(await theirs.as.query(api.dataExport.myExports, {})).toHaveLength(0);
    expect(await t.query(api.dataExport.myExports, {})).toHaveLength(0); // signed out
  });
});

describe('collect — what a bundle carries', () => {
  test('includes the account’s own content', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const bodyId = await seedBody(t);
    const reportId = await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0,
      iceTypes: [{ type: 'black_ice' as const }],
      surfaceTags: [],
      notes: 'Glass.',
    });
    await user.as.mutation(api.comments.create, { reportId, body: 'Still good.' });

    const data = await t.query(internal.dataExport.collect, { userId: user.id });

    expect(data.reports).toHaveLength(1);
    expect(data.reports[0]?.notes).toBe('Glass.');
    // The Post the report was born inside (A10 / D186) travels beside it.
    expect(data.posts).toHaveLength(1);
    expect(data.posts[0]?.reportIds).toEqual([reportId]);
    expect(data.comments).toHaveLength(1);
    expect(data.profile.displayName).toBe('exporter');
    expect(data.profile.homeCoord).toEqual({ lat: 44.5, lng: -73.2 });
  });

  test('a rating of theirs travels without the automatic flag it was counted on (D665)', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    await t.run(async (ctx) => {
      const countedFlagId = await ctx.db.insert('contentFlags', {
        flaggerId: user.id,
        targetType: 'report',
        targetId: 'r1',
        reason: 'auto_low_quality',
        status: 'open',
        origin: 'auto',
        createdAt: T0,
      });
      await ctx.db.insert('reportRatings', {
        targetType: 'report',
        targetId: 'r1',
        raterId: user.id,
        verdict: 'unhelpful',
        countedFlagId,
        createdAt: T0,
      });
    });
    const { reportRatings } = await t.query(internal.dataExport.collect, { userId: user.id });
    expect(reportRatings).toHaveLength(1);
    expect(reportRatings[0]).toMatchObject({ targetId: 'r1', verdict: 'unhelpful' });
    expect(reportRatings[0]).not.toHaveProperty('countedFlagId');
  });

  /**
   * The gaps B07-4 closed: every table that holds this person's own record now reaches the bundle,
   * each without what isn't theirs to carry — a push token (a live capability), a share's reply
   * address, the email's address and words, another person's id. Another account's rows stay out.
   */
  test('carries what they asked for, chose, were sent and did — and the answer on analytics', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const other = await seedUser(t, 'someone');
    const bodyId = await seedBody(t);
    await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0,
      iceTypes: [{ type: 'black_ice' as const }],
      surfaceTags: [],
    });
    const postId = (await t.run((ctx) => ctx.db.query('posts').first()))?._id as Id<'posts'>;
    await t.run(async (ctx) => {
      await ctx.db.patch(user.id, {
        analyticsConsent: { answer: 'no', at: T0 - 5, version: '2026-12-17' },
      });
      for (const who of [user.id, other.id]) {
        await ctx.db.insert('bounties', {
          requesterId: who,
          waterBodyId: bodyId,
          windowHours: 24,
          status: 'open',
          rewardPoints: 5,
          fulfillingReportIds: [],
          createdAt: T0,
          expiresAt: T0 + 86_400_000,
        });
        await ctx.db.insert('notifications', {
          userId: who,
          type: 'bounty_answered',
          payload: { note: 'x' },
          createdAt: T0,
        });
        await ctx.db.insert('signInDays', { userId: who, day: '2026-01-15', firstAt: T0 });
        await ctx.db.insert('sessionNudges', { userId: who, at: T0 });
        await ctx.db.insert('pushTokens', {
          userId: who,
          token: 'ExponentPushToken[secret]',
          platform: 'android',
          deviceName: 'Pixel',
          createdAt: T0,
          lastSeenAt: T0,
        });
        await ctx.db.insert('sentEmails', {
          kind: 'bounty_answered',
          refCode: who === user.id ? 'REF-MINE' : 'REF-THEIRS',
          profileId: who,
          sentAt: T0,
          outcome: 'accepted',
          resendId: 'resend_secret',
          keepUntil: T0 + 90 * 86_400_000,
        });
        await ctx.db.insert('bountyGateEvents', {
          waterBodyId: bodyId,
          requesterId: who,
          decision: 'allowed',
          weatherReopened: false,
          trustClass: 'internal',
          createdAt: T0,
        });
        await ctx.db.insert('clientSignalEvents', {
          userId: who,
          signal: 'future_skate',
          createdAt: T0,
        });
      }
      await ctx.db.insert('blocks', { blockerId: user.id, blockedId: other.id, createdAt: T0 });
      await ctx.db.insert('blocks', { blockerId: other.id, blockedId: user.id, createdAt: T0 });
      await ctx.db.insert('groupShares', {
        postId,
        authorId: user.id,
        status: 'sent',
        day: T0,
        createdAt: T0,
        sendAfter: T0,
        sentAt: T0 + 1,
        replyTo: 'me@example.test',
        maps: [
          {
            reportId: (await ctx.db.query('reports').first())?._id as Id<'reports'>,
            storageId: 's',
          },
        ],
      });
      await ctx.db.insert('termsReadings', {
        clerkUserId: 'clerk_exporter',
        termsVersion: '2026-12-01',
        openedAt: T0,
        surface: 'web',
      });
    });

    const data = await t.query(internal.dataExport.collect, { userId: user.id });
    const records = await t.query(internal.dataExport.collectRecords, { userId: user.id });

    expect(data.profile.analyticsConsent).toEqual({
      answer: 'no',
      at: T0 - 5,
      version: '2026-12-17',
    });
    expect(records.bounties).toHaveLength(1);
    expect(records.bounties[0]).not.toHaveProperty('requesterId');
    expect(records.blockedPeople).toEqual([{ username: 'someone', createdAt: T0 }]);
    // The kind and the times, never the payload (it names whoever acted, by id).
    expect(records.notifications).toEqual([{ type: 'bounty_answered', createdAt: T0 }]);
    expect(records.signInDays).toEqual([{ day: '2026-01-15', firstAt: T0 }]);
    expect(records.signedOutOtherDevicesAt).toBe(T0);
    expect(records.groupShares).toHaveLength(1);
    expect(records.groupShares[0]).toMatchObject({ status: 'sent', mapCount: 1 });
    expect(records.groupShares[0]).not.toHaveProperty('replyTo');
    expect(records.groupShares[0]).not.toHaveProperty('maps');
    expect(records.sentEmails).toEqual([
      { kind: 'bounty_answered', refCode: 'REF-MINE', sentAt: T0, outcome: 'accepted' },
    ]);
    expect(records.termsReadings).toHaveLength(1);
    expect(records.termsReadings[0]).not.toHaveProperty('clerkUserId');
    expect(records.pushDevices).toEqual([
      { platform: 'android', deviceName: 'Pixel', createdAt: T0, lastSeenAt: T0 },
    ]);
    expect(records.bountyGateEvents).toEqual([
      { waterBodyId: bodyId, decision: 'allowed', createdAt: T0 },
    ]);
    expect(records.clientSignals).toEqual([{ signal: 'future_skate', createdAt: T0 }]);

    const text = JSON.stringify({ data, records });
    for (const secret of ['ExponentPushToken', 'resend_secret', 'me@example.test', 'REF-THEIRS']) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toContain(other.id);
  });

  /**
   * **Nobody else is in it** (B07-4). A second person is planted in every field of the reader's rows
   * that can name another account — a notification's payload, a moderator's pin, retraction and
   * resolution, a flag's subject, a request's decider, the profile's moderator, a block — and the
   * bundle is searched for their id, address, name and words. The one trace the rule allows is the
   * handle the reader can still see, on a block; a blocked account that is gone is `null`, never the
   * stand-in it now holds.
   */
  test('a second person leaves no trace beyond a handle the reader can still see', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const other = await seedUser(t, 'zedother');
    const gone = await seedUser(t, 'goneperson');
    const bodyId = await seedBody(t);
    await t.run(async (ctx) => {
      await ctx.db.patch(other.id, { displayName: 'Zed Other', email: 'zed@other.example' });
      await ctx.db.patch(gone.id, { status: 'deleted', username: 'deleted-1a2b3c' });
    });
    const putInId = (await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: bodyId,
        coord: { lat: 0.5, lng: 0.5 },
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: T0,
      }),
    )) as Id<'putIns'>;
    const alertId = await user.as.mutation(api.accessAlerts.create, {
      targetType: 'put_in' as const,
      putInId,
      reason: 'not_plowed' as const,
    });
    const flagId = await user.as.mutation(api.contentFlags.flag, {
      targetType: 'waterbody',
      targetId: bodyId,
      reason: 'no_public_access',
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(alertId, { pinnedByUserId: other.id, retractedByUserId: other.id });
      await ctx.db.patch(flagId, { subjectUserId: other.id, resolvedByUserId: other.id });
      await ctx.db.patch(user.id, { moderatedByUserId: other.id });
      await ctx.db.insert('waterBodyRequests', {
        kind: 'admit',
        status: 'declined',
        requesterId: user.id,
        decidedByUserId: other.id,
        coord: { lat: 0.4, lng: 0.8 },
        createdAt: T0,
      });
      await ctx.db.insert('notifications', {
        userId: user.id,
        type: 'bounty_answered',
        payload: {
          actorIds: [other.id],
          requesterId: other.id,
          actorName: 'Zed Other',
          text: 'Zed wrote this',
        },
        createdAt: T0,
      });
      await ctx.db.insert('blocks', { blockerId: user.id, blockedId: other.id, createdAt: T0 });
      await ctx.db.insert('blocks', { blockerId: user.id, blockedId: gone.id, createdAt: T0 + 1 });
    });

    const data = await t.query(internal.dataExport.collect, { userId: user.id });
    const records = await t.query(internal.dataExport.collectRecords, { userId: user.id });
    const text = JSON.stringify({ data, records });

    for (const trace of [other.id, gone.id, 'zed@other.example', 'Zed Other', 'Zed wrote this']) {
      expect(text).not.toContain(trace);
    }
    expect(text).not.toContain('deleted-1a2b3c');
    expect(text).not.toContain('goneperson');
    expect(text.split('zedother').length - 1).toBe(1);
    expect(records.blockedPeople).toEqual(
      expect.arrayContaining([
        { username: 'zedother', createdAt: T0 },
        { username: null, createdAt: T0 + 1 },
      ]),
    );
    // The rows themselves still ship: only the other person is taken out.
    expect(data.accessAlerts).toHaveLength(1);
    expect(data.contentFlags).toHaveLength(1);
    expect(data.waterBodyRequests).toHaveLength(1);
    expect(records.notifications).toEqual([{ type: 'bounty_answered', createdAt: T0 }]);
  });

  /**
   * **The records fit one query** (B07-4): an account at every `RECORD_CAPS` cap, and one past each,
   * read by the harness that counts as the backend does — so a heavy account's export can't fail on
   * Convex's read limits, and a cap reached is named rather than cut silently.
   */
  test('an account past every cap still reads in one query, and says what was cut', async () => {
    const t = harness();
    const user = await seedUser(t, 'heavy');
    const other = await seedUser(t, 'blocked');
    const bodyId = await seedBody(t);
    // The one audit row every verdict below points at (no read follows it).
    const verdictActionId = (await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        action: 'hide',
        targetType: 'comment',
        targetId: 'c0',
        reason: 'r',
        createdAt: T0,
      }),
    )) as Id<'moderationActions'>;
    const rows: Array<[string, (i: number) => Record<string, unknown>]> = [
      [
        'bounties',
        (i) => ({
          requesterId: user.id,
          waterBodyId: bodyId,
          windowHours: 24,
          status: 'expired',
          rewardPoints: 5,
          fulfillingReportIds: [],
          createdAt: T0 + i,
          expiresAt: T0 + i,
        }),
      ],
      ['blocks', (i) => ({ blockerId: user.id, blockedId: other.id, createdAt: T0 + i })],
      [
        'notifications',
        (i) => ({ userId: user.id, type: 'bounty_answered', payload: { n: i }, createdAt: T0 + i }),
      ],
      ['signInDays', (i) => ({ userId: user.id, day: `d${i}`, firstAt: T0 + i })],
      [
        'sentEmails',
        (i) => ({
          kind: 'bounty_answered',
          refCode: `R${i}`,
          profileId: user.id,
          sentAt: T0 + i,
          outcome: 'accepted',
          keepUntil: T0,
        }),
      ],
      [
        'termsReadings',
        (i) => ({
          clerkUserId: 'clerk_heavy',
          termsVersion: `v${i}`,
          openedAt: T0 + i,
          surface: 'web',
        }),
      ],
      [
        'pushTokens',
        (i) => ({
          userId: user.id,
          token: `t${i}`,
          platform: 'android',
          createdAt: T0,
          lastSeenAt: T0,
        }),
      ],
      [
        'bountyGateEvents',
        (i) => ({
          waterBodyId: bodyId,
          requesterId: user.id,
          decision: 'allowed',
          weatherReopened: false,
          trustClass: 'internal',
          createdAt: T0 + i,
        }),
      ],
      [
        'clientSignalEvents',
        (i) => ({ userId: user.id, signal: 'future_skate', createdAt: T0 + i }),
      ],
      [
        'moderationActions',
        (i) => ({
          actorId: other.id,
          action: 'set_posting_permission',
          targetType: 'user',
          targetId: user.id,
          reason: `r${i}`,
          metadata: { permission: 'comments', allowed: i % 2 === 0, prev: { allowed: true } },
          createdAt: T0 + i,
        }),
      ],
      [
        'contentVerdicts',
        (i) => ({
          subjectUserId: user.id,
          targetType: 'comment',
          targetId: `c${i}`,
          actionId: verdictActionId,
          kind: 'hidden',
          at: T0 + i,
          standing: i % 2 === 0,
          ...(i % 2 === 0 ? {} : { endedAt: T0 + i + 1 }),
        }),
      ],
    ];
    const capOf: Record<string, number> = {
      bounties: RECORD_CAPS.bounties,
      blocks: RECORD_CAPS.blockedPeople,
      notifications: RECORD_CAPS.notifications,
      signInDays: RECORD_CAPS.signInDays,
      sentEmails: RECORD_CAPS.sentEmails,
      termsReadings: RECORD_CAPS.termsReadings,
      pushTokens: RECORD_CAPS.pushDevices,
      bountyGateEvents: RECORD_CAPS.bountyGateEvents,
      clientSignalEvents: RECORD_CAPS.clientSignals,
      moderationActions: RECORD_CAPS.accountDecisions,
      contentVerdicts: RECORD_CAPS.contentDecisions,
    };
    for (const [table, row] of rows) {
      const n = (capOf[table] ?? 0) + 1;
      for (let from = 0; from < n; from += 2000) {
        await t.run(async (ctx) => {
          for (let i = from; i < Math.min(n, from + 2000); i++) {
            // biome-ignore lint/suspicious/noExplicitAny: one loop over eleven tables' fixtures
            await ctx.db.insert(table as any, row(i) as any);
          }
        });
      }
    }

    await t.run((ctx) => ctx.db.insert('sessionNudges', { userId: user.id, at: T0 }));

    const records = await t.query(internal.dataExport.collectRecords, { userId: user.id });
    expect(records.notifications).toHaveLength(RECORD_CAPS.notifications);
    expect(records.blockedPeople).toHaveLength(RECORD_CAPS.blockedPeople);
    expect(records.recordsCapped).toEqual(
      expect.arrayContaining([
        'bounties',
        'blockedPeople',
        'notifications',
        'signInDays',
        'sentEmails',
        'termsReadings',
        'pushDevices',
        'bountyGateEvents',
        'clientSignals',
        'contentDecisions',
        'accountDecisions',
      ]),
    );
    // Every account row is a decision; the verdicts read are the standing (every even one) and then
    // the newest ended, and each ended one adds its reversal.
    const standing = Math.ceil((RECORD_CAPS.contentDecisions + 1) / 2);
    const ended = RECORD_CAPS.contentDecisions - standing;
    expect(records.moderationDecisions).toHaveLength(
      RECORD_CAPS.accountDecisions + standing + 2 * ended,
    );
  }, 120_000);

  /**
   * **What moderators decided, and nobody behind it** (B07-4, the founder's ruling: "definitely
   * better to keep the privacy of the moderators"). A moderator hides, restores and removes a comment
   * someone flagged, takes a post down twice over, retracts a live access alert, suspends and lifts,
   * and turns commenting off; an admin makes them a moderator and takes it back. The bundle lists
   * each decision and when, and the moderator, the admin and the flagger leave no trace: no id,
   * name, handle, or a word of the reasons and the flag's note.
   */
  test('moderation decisions are listed with their dates, and nobody who decided or flagged them', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const mod = await seedUser(t, 'modmarta');
    const admin = await seedUser(t, 'adminabe');
    const flagger = await seedUser(t, 'flaggerfay');
    const bodyId = await seedBody(t);
    await t.run(async (ctx) => {
      await ctx.db.patch(mod.id, { role: 'moderator', displayName: 'Marta Moderator' });
      await ctx.db.patch(admin.id, { role: 'admin', displayName: 'Abe Admin' });
      await ctx.db.patch(flagger.id, { displayName: 'Fay Flagger' });
    });
    const putInId = (await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: bodyId,
        coord: { lat: 0.5, lng: 0.5 },
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: T0,
      }),
    )) as Id<'putIns'>;
    const reportId = await user.as.mutation(api.reports.create, {
      ...OBSERVED,
      waterBodyId: bodyId,
      skateEndTime: T0,
      iceTypes: [{ type: 'black_ice' as const }],
      surfaceTags: [],
    });
    const postId = (await t.run((ctx) => ctx.db.get(reportId)))?.postId as Id<'posts'>;
    const commentId = await user.as.mutation(api.comments.create, { reportId, body: 'Rough.' });
    const alertId = await user.as.mutation(api.accessAlerts.create, {
      targetType: 'put_in' as const,
      putInId,
      reason: 'not_plowed' as const,
    });
    await flagger.as.mutation(api.contentFlags.flag, {
      targetType: 'comment',
      targetId: commentId,
      reason: 'harassment',
      note: 'FLAGNOTE they were rude to me at the launch',
    });

    let now = T0;
    const step = () => {
      now += 60_000;
      vi.setSystemTime(now);
      return now;
    };
    const set = (
      targetType: 'comment' | 'post',
      targetId: string,
      status: 'visible' | 'hidden' | 'removed',
    ) =>
      mod.as.mutation(api.moderation.setModerationStatus, {
        targetType,
        targetId,
        status,
        reason: `MODNOTE ${status} because Fay Flagger asked`,
      });
    const hidAt = step();
    await set('comment', commentId, 'hidden');
    const restoredAt = step();
    await set('comment', commentId, 'visible');
    const removedAt = step();
    await set('comment', commentId, 'removed');
    const postHidAt = step();
    await set('post', postId, 'hidden');
    const postRemovedAt = step();
    await set('post', postId, 'removed');
    const retractedAt = step();
    await mod.as.mutation(api.accessAlerts.retract, {
      accessAlertId: alertId,
      reason: 'MODNOTE never plowed, per Fay',
    });
    const grantedAt = step();
    await admin.as.mutation(api.admin.grantRole, {
      userId: user.id,
      role: 'moderator',
      reason: 'MODNOTE trusted',
    });
    const revokedAt = step();
    await admin.as.mutation(api.admin.revokeRole, {
      userId: user.id,
      reason: 'MODNOTE stepped back',
    });
    const commentsOffAt = step();
    await mod.as.mutation(api.moderation.setPostingPermission, {
      userId: user.id,
      permission: 'comments',
      allowed: false,
      reason: 'MODNOTE comments off after Fay',
    });
    const suspendedAt = step();
    const until = suspendedAt + 7 * 86_400_000;
    await mod.as.mutation(api.moderation.suspendUser, {
      userId: user.id,
      reason: 'MODNOTE cooling off',
      suspendedUntil: until,
    });
    const liftedAt = step();
    await mod.as.mutation(api.moderation.unbanUser, { userId: user.id, reason: 'MODNOTE appeal' });

    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const row = await t.run((ctx) => ctx.db.get(exportId));
    expect(row?.status).toBe('ready');
    const text = await t.run(async (ctx) => {
      const blob = await ctx.storage.get(row?.storageId as Id<'_storage'>);
      return (blob as Blob).text();
    });
    const bundle = JSON.parse(text);

    expect(bundle.moderationDecisionsNote).toBe(MODERATION_DECISIONS_NOTE);
    expect(bundle.moderationDecisions).toEqual([
      { decision: 'Your suspension was lifted', about: 'account', at: liftedAt },
      { decision: 'Your account was suspended', about: 'account', at: suspendedAt, until },
      { decision: 'Commenting was turned off for you', about: 'account', at: commentsOffAt },
      { decision: 'You stopped being a moderator', about: 'account', at: revokedAt },
      { decision: 'You were made a moderator', about: 'account', at: grantedAt },
      {
        decision: 'A moderator took down your access alert',
        about: 'accessAlert',
        id: alertId,
        at: retractedAt,
      },
      // A hide that became a removal is two decisions, never a reversal between them.
      { decision: 'A moderator removed your post', about: 'post', id: postId, at: postRemovedAt },
      { decision: 'A moderator hid your post', about: 'post', id: postId, at: postHidAt },
      {
        decision: 'A moderator removed your comment',
        about: 'comment',
        id: commentId,
        at: removedAt,
      },
      {
        decision: 'A moderator reversed hiding your comment',
        about: 'comment',
        id: commentId,
        at: restoredAt,
      },
      { decision: 'A moderator hid your comment', about: 'comment', id: commentId, at: hidAt },
    ]);
    // The ids it names are the ones the bundle's own lists carry.
    expect(bundle.comments.map((c: { _id: string }) => c._id)).toContain(commentId);
    expect(bundle.accessAlerts.map((a: { _id: string }) => a._id)).toContain(alertId);

    for (const trace of [
      mod.id,
      admin.id,
      flagger.id,
      'modmarta',
      'adminabe',
      'flaggerfay',
      'Marta Moderator',
      'Abe Admin',
      'Fay Flagger',
      'MODNOTE',
      'FLAGNOTE',
    ]) {
      expect(text).not.toContain(trace);
    }
  });

  test('an account decision is in words, and a row that is not one about the person is left out', () => {
    const row = (action: string, metadata?: Record<string, unknown>) =>
      ({
        action,
        metadata,
        targetType: 'user',
        reason: 'x',
        createdAt: T0,
      }) as unknown as Doc<'moderationActions'>;
    const words = (action: string, metadata?: Record<string, unknown>) =>
      accountDecisionWords(row(action, metadata));
    expect(words('ban')).toBe('Your account was banned');
    expect(words('unban', { lapsed: true })).toBe('Your suspension ended');
    expect(words('unban', { prev: { status: 'banned' } })).toBe('Your ban was lifted');
    expect(words('unban')).toBe('Your account was reinstated');
    expect(words('set_posting_permission', { permission: 'bounties', limit: 0 })).toBe(
      'Posting bounties was turned off for you',
    );
    expect(words('set_posting_permission', { permission: 'bounties', limit: 2 })).toBe(
      'Your limit on open bounties was set to 2',
    );
    expect(words('set_posting_permission', { permission: 'bounties', limit: null })).toBe(
      'Your limit on open bounties went back to the usual one',
    );
    expect(words('set_posting_permission', { permission: 'reports', allowed: true })).toBe(
      'Posting reports was turned back on for you',
    );
    expect(words('set_posting_permission', { permission: 'unknown', allowed: true })).toBeNull();
    expect(words('grant_role', { role: 'admin', priorRole: 'moderator' })).toBe(
      'Your role was changed to an admin',
    );
    expect(words('grant_role', { role: 'moderator' })).toBe('You were made a moderator');
    expect(words('grant_role', { role: 'member' })).toBeNull();
    expect(words('grant_role')).toBeNull();
    expect(words('set_posting_permission')).toBeNull();
    expect(words('revoke_role')).toBeNull();
    expect(words('revoke_role', { priorRole: 'member' })).toBeNull();
    expect(words('grant_ledger_editor')).toBe('You were given access to edit the cost ledger');
    expect(words('revoke_ledger_editor')).toBe(
      'Your access to edit the cost ledger was taken away',
    );
    expect(words('grant_expensive_runs')).toBe('You were given access to start the expensive runs');
    expect(words('revoke_expensive_runs')).toBe(
      'Your access to start the expensive runs was taken away',
    );
    expect(words('invite_to_strava')).toBe('You were invited to connect Strava');
    expect(words('withdraw_strava_invite')).toBe('Your invitation to connect Strava was withdrawn');
    // A staffer's action on their own account is not a decision about them.
    expect(words('send_test_notification', { pushes: 1 })).toBeNull();
    expect(words('delete_group_mail')).toBeNull();
    expect(accountDecisions([row('delete_group_mail'), row('ban')])).toEqual([
      { decision: 'Your account was banned', about: 'account', at: T0 },
    ]);
  });

  test('a removal a moderator reversed reads as two decisions', () => {
    const verdict = {
      targetType: 'photo',
      targetId: 'p1',
      actionId: 'm1',
      kind: 'removed',
      at: T0,
      standing: false,
      endedAt: T0 + 5,
      endedByActionId: 'm2',
    } as unknown as Doc<'contentVerdicts'>;
    expect(contentDecisions([verdict]).map((d) => d.decision)).toEqual([
      'A moderator removed your photo',
      'A moderator reversed removing your photo',
    ]);
  });

  test('a verdict on an alert its author took back reads as marked wrong, and its reversal too', () => {
    const verdict = {
      subjectUserId: 'u',
      targetType: 'accessAlert',
      targetId: 'a1',
      actionId: 'm1',
      kind: 'retracted',
      at: T0,
      standing: false,
      endedAt: T0 + 5,
      endedByActionId: 'm2',
    } as unknown as Doc<'contentVerdicts'>;
    expect(contentDecisions([verdict])).toEqual([
      {
        decision: 'A moderator marked your access alert as wrong, after you’d taken it back',
        about: 'accessAlert',
        id: 'a1',
        at: T0,
      },
      {
        decision: 'A moderator reversed marking your access alert as wrong',
        about: 'accessAlert',
        id: 'a1',
        at: T0 + 5,
      },
    ]);
  });

  /**
   * The two omissions, as tests rather than comments. A downloadable copy of a live Strava token is a
   * credential sitting in a Downloads folder; the Clerk subject is the join key a leaked bundle would
   * make most use of. Neither is something the person needs back.
   */
  test('strips OAuth secrets but keeps the connection record', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    await t.run((ctx) =>
      ctx.db.insert('activityConnections', {
        userId: user.id,
        provider: 'strava' as const,
        externalUserId: 'athlete-1',
        accessToken: 'ACCESS-SECRET',
        refreshToken: 'REFRESH-SECRET',
        scopes: ['activity:write'],
        connectedAt: T0,
      }),
    );

    const data = await t.query(internal.dataExport.collect, { userId: user.id });
    const serialized = JSON.stringify(data);

    expect(data.activityConnections).toHaveLength(1);
    expect(data.activityConnections[0]?.provider).toBe('strava');
    expect(serialized).not.toContain('ACCESS-SECRET');
    expect(serialized).not.toContain('REFRESH-SECRET');
  });

  test('carries their Strava invitation, when there is one (the gate, D481)', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    expect(
      (await t.query(internal.dataExport.collect, { userId: user.id })).stravaInvite,
    ).toBeNull();
    await t.run((ctx) =>
      ctx.db.insert('stravaInvites', { userId: user.id, invitedAt: T0, invitedBy: user.id }),
    );
    const data = await t.query(internal.dataExport.collect, { userId: user.id });
    // When, never who: the admin who invited them is not theirs to export.
    expect(data.stravaInvite).toEqual({ invitedAt: T0 });
  });

  /**
   * The access layer (A06d), which landed after this bundle's shape was settled — and that is the
   * failure mode worth a test: an export is only ever wrong by *omission*, and an omission looks
   * exactly like a person who never used the feature. Nothing errors, nothing is empty-looking, and
   * the promise of "everything about you" quietly stops being true one phase at a time.
   */
  test("carries the access layer's three user-authored tables", async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const bodyId = await seedBody(t);
    const putInId = (await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: bodyId,
        coord: { lat: 0.5, lng: 0.5 },
        source: 'osm' as const,
        status: 'visible' as const,
        createdAt: T0,
      }),
    )) as Id<'putIns'>;
    const alertId = await user.as.mutation(api.accessAlerts.create, {
      targetType: 'put_in' as const,
      putInId,
      reason: 'not_plowed' as const,
      note: 'Town stopped plowing past the bridge',
    });
    await user.as.mutation(api.accessAlerts.vote, {
      accessAlertId: alertId,
      verdict: 'still_blocked' as const,
    });

    const data = await t.query(internal.dataExport.collect, { userId: user.id });

    expect(data.accessAlerts).toHaveLength(1);
    expect(data.accessAlerts[0]?.note).toBe('Town stopped plowing past the bridge');
    // A verdict on somebody else's claim is a contribution, not bookkeeping — the same reasoning
    // that puts `hazardConfirmations` in the bundle.
    expect(data.accessAlertVotes).toHaveLength(1);
    expect(data.accessAlertVotes[0]?.verdict).toBe('still_blocked');
    expect(data.accessPhotos).toEqual([]);
  });

  /**
   * What a person filed for a moderator (D248): theirs to take back until decided, so theirs to see —
   * and once a retracted one is erased, nothing of it is left here either.
   */
  test('carries the flags and requests they filed, never a flag the system filed in their name', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const bodyId = await seedBody(t);
    const flagId = await user.as.mutation(api.contentFlags.flag, {
      targetType: 'waterbody',
      targetId: bodyId,
      reason: 'no_public_access',
      note: 'a new gate with a padlock',
    });
    await t.run((ctx) =>
      ctx.db.insert('contentFlags', {
        flaggerId: user.id,
        targetType: 'waterbody',
        targetId: bodyId,
        reason: 'auto_low_quality',
        note: 'system note',
        status: 'open',
        origin: 'auto',
        createdAt: T0,
      }),
    );
    const requestId = await t.run((ctx) =>
      ctx.db.insert('waterBodyRequests', {
        kind: 'admit',
        status: 'open',
        requesterId: user.id,
        coord: { lat: 0.4321, lng: 0.8765 },
        note: 'the pond behind the barn',
        candidate: {
          source: '3dhp' as const,
          externalId: 'x-1',
          name: 'Barn Pond',
          featureType: 390,
          polygon: {
            type: 'Polygon' as const,
            coordinates: [
              [
                [0, 0],
                [0, 1],
                [1, 1],
                [0, 0],
              ],
            ],
          },
          bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
          centroid: { lat: 0.5, lng: 0.5 },
          surfaceAreaSqM: 1000,
          serviceUrl: 'https://example.test',
          fetchedAt: T0,
        },
        createdAt: T0,
      }),
    );

    const data = await t.query(internal.dataExport.collect, { userId: user.id });
    expect(data.contentFlags.map((f) => f._id)).toEqual([flagId]);
    expect(data.contentFlags[0]?.note).toBe('a new gate with a padlock');
    expect(data.contentFlags[0]).not.toHaveProperty('resolvedByUserId');
    expect(JSON.stringify(data)).not.toContain('system note');
    expect(data.waterBodyRequests).toEqual([
      expect.objectContaining({
        _id: requestId,
        note: 'the pond behind the barn',
        candidate: { source: '3dhp', externalId: 'x-1', name: 'Barn Pond' },
      }),
    ]);

    // Retracted, then erased 30 days on: nothing of either is left.
    await user.as.mutation(api.contentFlags.retract, { flagId });
    await user.as.mutation(api.corpusRequests.retract, { requestId });
    await t.run(async (ctx) => {
      await ctx.db.patch(flagId, { eraseAt: 1 });
      await ctx.db.patch(requestId, { eraseAt: 1 });
    });
    await t.mutation(internal.erasure.eraseDue, {});
    const after = JSON.stringify(await t.query(internal.dataExport.collect, { userId: user.id }));
    expect(after).not.toContain('a new gate with a padlock');
    expect(after).not.toContain('the pond behind the barn');
    expect(after).not.toContain('0.4321');
  });

  test('carries the ways to sign in we keep a note of', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const signInMethods = { google: true, apple: false, passkeys: 2, phone: false };
    await t.run((ctx) => ctx.db.patch(user.id, { signInMethods }));
    const data = await t.query(internal.dataExport.collect, { userId: user.id });
    expect(data.profile).toMatchObject({ signInMethods });
  });

  test('omits the Clerk subject', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');

    const data = await t.query(internal.dataExport.collect, { userId: user.id });

    expect('clerkUserId' in data.profile).toBe(false);
    expect(JSON.stringify(data)).not.toContain('clerk_exporter');
  });

  test('omits the delivery details: the mirrored email, its compare form, the unsubscribe secret, and an emailed image’s keys', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    // Written the way every real writer writes it (`profileEmailFields`, the guard's helper): a
    // padded, mixed-case address and the key derived from it, in one patch.
    const ADDRESS = '  Exporter@Example.COM ';
    await t.run((ctx) =>
      ctx.db.patch(user.id, {
        ...profileEmailFields(ADDRESS),
        emailUnsubscribeSecret: 'unsub-secret-value',
        // The group reply address and one waiting on its code (B08-3b): delivery addresses too.
        groupReplyEmail: 'exporter.groups@example.com',
        groupReplyPendingEmail: 'exporter.next@example.com',
        groupReplyPendingAt: 1,
      }),
    );
    const stored = await t.run((ctx) => ctx.db.get(user.id));
    expect(stored?.emailKey).toBe('exporter@example.com');
    // An app ticket of theirs, answered by email with a photo kept (B06-6) and a file listed as not
    // kept — written as the keep run writes them: a stored file, its row, and the message naming both.
    const { storageId, imageId } = await t.run(async (ctx) => {
      const ticketId = await ctx.db.insert('supportTickets', {
        category: 'bug',
        body: 'The map is blank',
        status: 'open',
        createdAt: T0,
        clerkUserId: 'clerk_exporter',
        userId: user.id,
      });
      await ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'reply',
        authorId: user.id,
        body: 'Could you send a photo?',
        createdAt: T0 + 1,
        status: 'sent',
        sentAt: T0 + 1,
        recipientEmail: 'exporter@example.com',
      });
      const storageId = await ctx.storage.store(new Blob(['png'], { type: 'image/png' }));
      const imageId = await ctx.db.insert('emailImages', {
        lane: 'support',
        ordinal: 0,
        state: 'kept',
        createdAt: T0 + 2,
        runs: 1,
        storageId,
        bytes: 3,
      });
      const messageId = await ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'Here it is',
        createdAt: T0 + 2,
        fromEmail: 'exporter@example.com',
        via: 'token',
        emailMessageId: '<answer@mail.example.test>',
        images: [
          {
            imageId,
            storageId,
            type: 'png',
            bytes: 3,
            name: 'inlet.png',
            width: 4,
            height: 4,
            takenAt: { local: '2026-12-03T14:14:00', offsetMinutes: -300 },
          },
        ],
        attachmentsDropped: [
          { filename: 'site-plan.pdf', contentType: 'application/pdf', size: 9 },
        ],
      });
      await ctx.db.patch(imageId, { messageId, parentId: ticketId });
      return { storageId, imageId };
    });

    const data = await t.query(internal.dataExport.collect, { userId: user.id });
    // The kept image as text facts only; nothing listed as not kept.
    expect(data.supportTickets[0]?.answers).toEqual([
      {
        body: 'Here it is',
        receivedAt: T0 + 2,
        images: [
          {
            name: 'inlet.png',
            type: 'image/png',
            bytes: 3,
            // When the photo's file says it was taken: the camera's clock and its offset.
            takenAt: '2026-12-03T14:14:00-05:00',
          },
        ],
      },
    ]);

    expect('email' in data.profile).toBe(false);
    expect('emailKey' in data.profile).toBe(false);
    expect('emailUnsubscribeSecret' in data.profile).toBe(false);
    const bundle = JSON.stringify(data);
    // Neither field under any name anywhere in the bundle, and the address in no case at all.
    expect(bundle).not.toMatch(/"email(?:Key)?"\s*:/i);
    expect(bundle.toLowerCase()).not.toContain('exporter@example.com');
    expect(bundle).not.toContain('exporter.groups@example.com');
    expect(bundle).not.toContain('exporter.next@example.com');
    expect(bundle).not.toContain('unsub-secret-value');
    // No key to an image's bytes, and no id of its row, under any name.
    expect(bundle).not.toContain(storageId);
    expect(bundle).not.toContain(imageId);
    expect(bundle).not.toMatch(/"(?:storageId|imageId)"\s*:/);
    expect(bundle).not.toContain('site-plan');
  });
});

describe('buildExport', () => {
  test('produces a downloadable bundle with the photo bytes inside it', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob(['not-really-a-jpeg'], { type: 'image/jpeg' })),
    );
    await t.run((ctx) =>
      ctx.db.insert('photos', {
        moderationStatus: 'visible' as const,
        storageId,
        thumbStorageId: storageId,
        uploaderId: user.id,
        placeOnMap: false,
        createdAt: T0,
      }),
    );

    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const row = await t.run((ctx) => ctx.db.get(exportId));
    expect(row?.status).toBe('ready');
    expect(row?.photoCount).toBe(1);
    expect(row?.omittedPhotoCount).toBe(0);
    expect(row?.storageId).toBeDefined();

    // The bundle is self-contained — which is the whole reason bytes are embedded rather than linked.
    const bundle = JSON.parse(
      await t.run(async (ctx) => {
        // Read to text *inside* `t.run` — a Blob isn't a Convex value and can't cross the boundary.
        const blob = await ctx.storage.get(row?.storageId as Id<'_storage'>);
        return (blob as Blob).text();
      }),
    );
    expect(bundle.format).toBe('skating-data-export/1');
    expect(bundle.photoFiles).toHaveLength(1);
    expect(atob(bundle.photoFiles[0].base64)).toBe('not-really-a-jpeg');
    // No storage id leaves the server (B01-5e): the bytes ship, the key to them never.
    expect(bundle.photos[0]).not.toHaveProperty('storageId');
    expect(JSON.stringify(bundle)).not.toContain(storageId);
  });

  test('a bundle survives the deletion of the account it describes', async () => {
    const t = harness();
    const user = await seedUser(t, 'leaver');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const row = await t.run((ctx) => ctx.db.get(exportId));
    const downloaded = await t.run(async (ctx) => {
      const blob = await ctx.storage.get(row?.storageId as Id<'_storage'>);
      return (blob as Blob).text();
    });

    await t.mutation(internal.accountDeletion.finalizeNow, { userId: user.id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    // Our copy is gone (an assembled export of a deleted account would undo the deletion in one file)…
    expect(await t.run((ctx) => ctx.db.get(exportId))).toBeNull();
    // …but what the user already downloaded still reads, because nothing in it was a link.
    expect(JSON.parse(downloaded).profile.displayName).toBe('leaver');
  });

  /**
   * D485: a Garmin-delivered track is erased when the deletion is final, so a copy of it in our
   * storage is too — the emailed-bundle carve-out stops at a bundle that holds one.
   */
  test('an emailed bundle holding a Garmin track goes with the account; one without stays', async () => {
    const t = harness();
    const activity = (userId: Id<'profiles'>, provider: 'garmin' | 'native') =>
      t.run((ctx) =>
        ctx.db.insert('gpsActivities', {
          userId,
          provider,
          providerActivityId: `${provider}-1`,
          sportType: 'IceSkate',
          startTime: T0 - 3600_000,
          promptState: 'dismissed' as const,
          detectedAt: T0,
        }),
      );
    const watch = await seedUser(t, 'watch');
    const phone = await seedUser(t, 'phone');
    await activity(watch.id, 'garmin');
    await activity(phone.id, 'native');
    const watchExport = await watch.as.mutation(api.dataExport.requestExport, {});
    const phoneExport = await phone.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.run((ctx) => ctx.db.get(watchExport)))?.holdsAccountBoundTracks).toBe(true);
    expect(
      (await t.run((ctx) => ctx.db.get(phoneExport)))?.holdsAccountBoundTracks,
    ).toBeUndefined();
    // Both emailed and inside their lifetime: the carve-out's own conditions.
    for (const id of [watchExport, phoneExport]) {
      await t.run((ctx) => ctx.db.patch(id, { emailedAt: Date.now() }));
    }
    const watchBlob = (await t.run((ctx) => ctx.db.get(watchExport)))?.storageId as Id<'_storage'>;

    for (const user of [watch, phone]) {
      await t.mutation(internal.accountDeletion.finalizeNow, { userId: user.id });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    }

    expect(await t.run((ctx) => ctx.db.get(watchExport))).toBeNull();
    expect(await t.run((ctx) => ctx.storage.getUrl(watchBlob))).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(phoneExport))).not.toBeNull();
  });

  test('records a failure on the row rather than leaving it building forever', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    // Delete the profile out from under the build — `collect` throws, which is the generic failure path.
    await t.run((ctx) => ctx.db.delete(user.id));
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const row = await t.run((ctx) => ctx.db.get(exportId));
    expect(row?.status).toBe('failed');
    expect(row?.error).toBeTruthy();
  });

  test('no email goes out when Resend is unprovisioned, and the bundle is still ready', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const row = await t.run((ctx) => ctx.db.get(exportId));
    expect(row?.status).toBe('ready');
    expect(row?.emailedAt).toBeUndefined(); // the in-app listing is the path that works today
  });
});

/**
 * PR #29 review (Greptile P1, both security-tagged). Two paths could remove the **only** database
 * pointer to a stored bundle while leaving the blob behind — which is worse than an ordinary orphan,
 * because a bundle is a complete copy of one account and a Convex storage URL stays valid until the
 * file is deleted. So these tests are about what happens when reclaiming *fails*.
 */
describe('bundle reclamation (PR #29 review)', () => {
  /**
   * **Coverage note, stated rather than implied.** convex-test can't make a *present* blob
   * undeletable, so the keep-the-row branch is driven by a storage id storage refuses to resolve — a
   * stand-in for the general failure, not a perfect one, but it runs the real code path end to end
   * including the attempt counter and the operator alert. The rest of the discrimination is pinned
   * directly: `getUrl` telling an already-gone blob (drop the row) from a live one (delete, then drop).
   */
  test('the happy path removes the row and the blob together', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const storageId = (await t.run((ctx) => ctx.db.get(exportId)))?.storageId as Id<'_storage'>;

    await t.run((ctx) => ctx.db.patch(exportId, { expiresAt: Date.now() - 1000 }));
    const swept = await t.mutation(internal.storageHygiene.sweepExpiredExports, {});

    expect(swept).toEqual({
      deleted: 1,
      retained: 0,
      cronReport: { worked: true, counts: { deleted: 1, kept: 0 } },
    });
    expect(await t.run((ctx) => ctx.db.get(exportId))).toBeNull();
    expect(await t.run((ctx) => ctx.storage.getUrl(storageId))).toBeNull();
  });

  test('a row whose blob is already gone is dropped rather than retried forever', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const row = await t.run((ctx) => ctx.db.get(exportId));

    // Blob vanishes independently (a manual dashboard delete, say). `storage.delete` would THROW on
    // it, so without the getUrl pre-check this row would be retried until the alert threshold.
    await t.run((ctx) => ctx.storage.delete(row?.storageId as Id<'_storage'>));
    await t.run((ctx) => ctx.db.patch(exportId, { expiresAt: Date.now() - 1000 }));

    expect(await t.mutation(internal.storageHygiene.sweepExpiredExports, {})).toEqual({
      deleted: 1,
      retained: 0,
      cronReport: { worked: true, counts: { deleted: 1, kept: 0 } },
    });
    expect(await t.run((ctx) => ctx.db.get(exportId))).toBeNull();
  });

  test('an expired row serves no download URL, even before the sweep reaches it', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect((await user.as.query(api.dataExport.myExports, {}))[0]?.url).not.toBeNull();
    await t.run((ctx) => ctx.db.patch(exportId, { expiresAt: Date.now() - 1000 }));

    const listed = (await user.as.query(api.dataExport.myExports, {}))[0];
    expect(listed?.expired).toBe(true);
    expect(listed?.url).toBeNull();
  });

  /**
   * The branch the whole first pass was built around, now that an unresolvable id can drive it: a
   * bundle whose blob won't go **keeps its row**, because that row is the only handle anyone — us or
   * the founder — has on the file. It counts attempts and pages a human exactly once at the threshold,
   * so a genuinely stuck bundle produces one email rather than one an hour, forever.
   */
  test('a bundle that will not delete keeps its row, counts attempts, and pages once', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.run((ctx) =>
      ctx.db.patch(exportId, { storageId: 'not-a-storage-id', expiresAt: Date.now() - 1000 }),
    );

    for (let tick = 1; tick <= 5; tick++) {
      expect(await t.mutation(internal.storageHygiene.sweepExpiredExports, {})).toEqual({
        deleted: 0,
        retained: 1,
        cronReport: { worked: false, counts: { deleted: 0, kept: 1 } },
      });
      expect((await t.run((ctx) => ctx.db.get(exportId)))?.cleanupAttempts).toBe(tick);
    }

    // One page, at the threshold — scheduled, not sent, since Resend is unprovisioned.
    const alerts = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const paged = alerts.filter((a) => a.name.includes('operatorAlerts'));
    expect(paged).toHaveLength(1);
    expect(JSON.stringify(paged[0]?.args)).toContain('not-a-storage-id');

    // Sixth tick: still kept, still no second page.
    await t.mutation(internal.storageHygiene.sweepExpiredExports, {});
    expect(await t.run((ctx) => ctx.db.get(exportId))).not.toBeNull();
    expect(
      (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).filter((a) =>
        a.name.includes('operatorAlerts'),
      ),
    ).toHaveLength(1);
  });

  /**
   * The second P1: the account is deleted *while* a bundle is building. `buildExport` stores the blob
   * before `finishExport` runs, so the row it would have recorded the `storageId` on is already gone —
   * and returning early would leave a complete copy of a just-deleted person's data in storage with
   * nothing pointing at it.
   */
  test('a build that finishes after its account is deleted reclaims its own blob', async () => {
    const t = harness();
    const user = await seedUser(t, 'leaver');

    // Hand `finishExport` a storageId for a row that no longer exists — exactly the race, without
    // needing to interleave the scheduler by hand.
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const orphan = await t.run((ctx) =>
      ctx.storage.store(new Blob(['{"a":1}'], { type: 'application/json' })),
    );
    await t.run((ctx) => ctx.db.delete(exportId));

    await t.mutation(internal.dataExport.finishExport, {
      exportId,
      userId: user.id,
      storageId: orphan,
      sizeBytes: 7,
    });

    expect(await t.run((ctx) => ctx.storage.getUrl(orphan))).toBeNull();
    // Reclaimed, so nothing to remember it by — the re-created pointer below is for the case where
    // the reclaim *fails*, and manufacturing one here would be a pointer to a file that isn't there.
    expect(await t.run((ctx) => ctx.db.query('dataExports').collect())).toHaveLength(0);
  });

  /**
   * The same race where the blob was *already* reclaimed by the deletion that removed the row — which
   * is the common case, since account finalization deletes the blob and the row together. `storage
   * .delete` throws on a missing file, so the pre-check is the only thing keeping that throw from
   * being read as "reclaim failed" and re-inserting a pointer to nothing.
   */
  test('a mid-build orphan whose blob is already gone leaves no phantom pointer', async () => {
    const t = harness();
    const user = await seedUser(t, 'leaver');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const gone = (await t.run((ctx) => ctx.db.get(exportId)))?.storageId as Id<'_storage'>;
    await t.run(async (ctx) => {
      await ctx.storage.delete(gone);
      await ctx.db.delete(exportId);
    });

    await t.mutation(internal.dataExport.finishExport, {
      exportId,
      userId: user.id,
      storageId: gone,
    });

    expect(await t.run((ctx) => ctx.db.query('dataExports').collect())).toHaveLength(0);
  });

  /**
   * The branch the coverage note above says convex-test can't force — a `storage.delete` that fails on
   * a blob that *is* there — reached from its other end. What that branch does is call
   * `retainOrphanedBundle`, so the thing worth pinning is that its output is a working retry: an
   * already-expired row the hourly sweep finds, reclaims and drops on its own, with no operator email
   * in the loop (unconfigured until the prod cutover, which is why a log line wasn't a record).
   */
  test('a bundle whose pointer was re-created is reclaimed by the ordinary sweep', async () => {
    const t = harness();
    const user = await seedUser(t, 'leaver');
    const stranded = await t.run((ctx) =>
      ctx.storage.store(new Blob(['{"whole":"account"}'], { type: 'application/json' })),
    );

    vi.setSystemTime(Date.now() + 1_000);
    await t.run((ctx) =>
      retainOrphanedBundle(ctx, { userId: user.id, storageId: stranded, error: 'storage said no' }),
    );

    const [pointer] = await t.run((ctx) => ctx.db.query('dataExports').collect());
    expect(pointer?.storageId).toBe(stranded);
    expect(pointer?.status).toBe('failed');
    expect(pointer?.expiresAt).toBeLessThanOrEqual(Date.now());
    // Inert as an export: no download is offered for a bundle nobody was promised.
    expect((await user.as.query(api.dataExport.myExports, {}))[0]?.url).toBeNull();

    vi.setSystemTime(Date.now() + 60 * 60 * 1000); // the next hourly tick
    expect(await t.mutation(internal.storageHygiene.sweepExpiredExports, {})).toEqual({
      deleted: 1,
      retained: 0,
      cronReport: { worked: true, counts: { deleted: 1, kept: 0 } },
    });
    expect(await t.run((ctx) => ctx.storage.getUrl(stranded))).toBeNull();
    expect(await t.run((ctx) => ctx.db.query('dataExports').collect())).toHaveLength(0);
  });

  /**
   * A build that stored its blob and then broke. The `storageId` exists only in the action's own
   * variable at that moment; if the failure path doesn't hand it over, the row goes `failed` with no
   * pointer and the bundle sits in storage unreachable.
   */
  test('a failure after the blob lands records it and expires it immediately', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    const stored = await t.run((ctx) =>
      ctx.storage.store(new Blob(['{"a":1}'], { type: 'application/json' })),
    );

    vi.setSystemTime(Date.now() + 1_000);
    await t.mutation(internal.dataExport.finishExport, {
      exportId,
      userId: user.id,
      storageId: stored,
      error: 'mutation failed after the store',
    });

    const row = await t.run((ctx) => ctx.db.get(exportId));
    expect(row?.status).toBe('failed');
    expect(row?.storageId).toBe(stored);
    expect(row?.expiresAt).toBeLessThanOrEqual(Date.now()); // no reason to hold the bytes for 7 days
    expect((await user.as.query(api.dataExport.myExports, {}))[0]?.url).toBeNull();

    vi.setSystemTime(Date.now() + 60 * 60 * 1000);
    await t.mutation(internal.storageHygiene.sweepExpiredExports, {});
    expect(await t.run((ctx) => ctx.storage.getUrl(stored))).toBeNull();
  });

  /**
   * The email race, from the row's side: a late failure — a mail step that threw, an account deleted
   * mid-send — must not walk a landed bundle back to `failed`. It used to, and the walk-back was the
   * call that dropped the `storageId`.
   */
  test('a late failure cannot unready a bundle that already landed', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const ready = await t.run((ctx) => ctx.db.get(exportId));

    await t.mutation(internal.dataExport.finishExport, {
      exportId,
      userId: user.id,
      error: 'the email blew up',
    });

    const row = await t.run((ctx) => ctx.db.get(exportId));
    expect(row?.status).toBe('ready');
    expect(row?.storageId).toBe(ready?.storageId);
    expect(row?.error).toBeUndefined();
  });

  /**
   * The email resolver is a *second* place URLs are minted, and it only checked `ready` — so a bundle
   * that finished after its own expiry would have had a fresh link minted and mailed, which is the one
   * way to hand someone a download for data we've already told them is gone.
   *
   * Both halves of the fix are here: the lifetime is rebased onto `readyAt`, so an ordinary slow build
   * lands with its full window rather than a shortened one, and `exportUrl` refuses an expired row
   * regardless, so nothing downstream depends on that rebase having happened.
   */
  test('a bundle’s lifetime runs from when it exists, not from when it was asked for', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    const requested = (await t.run((ctx) => ctx.db.get(exportId)))?.expiresAt as number;

    vi.setSystemTime(Date.now() + 60 * 60 * 1000); // a build that took an hour
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const row = await t.run((ctx) => ctx.db.get(exportId));
    expect(row?.expiresAt).toBe((row?.readyAt ?? 0) + DATA_EXPORT_TTL_MS);
    expect(row?.expiresAt).toBeGreaterThan(requested); // not the shortened window the email would lie about
  });

  test('the email resolver mints no URL for a bundle past its lifetime', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await t.query(internal.dataExport.exportUrl, { exportId })).not.toBeNull();
    await t.run((ctx) => ctx.db.patch(exportId, { expiresAt: Date.now() - 1000 }));

    // Same answer as `myExports` — the two minting paths must not disagree.
    expect(await t.query(internal.dataExport.exportUrl, { exportId })).toBeNull();
    expect((await user.as.query(api.dataExport.myExports, {}))[0]?.url).toBeNull();
  });

  /** Deleted between "ready" and the email bookkeeping — nothing to record, and not an error. */
  test('markEmailed on a vanished row is a no-op', async () => {
    const t = harness();
    const user = await seedUser(t, 'leaver');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.run((ctx) => ctx.db.delete(exportId));

    await expect(t.mutation(internal.dataExport.markEmailed, { exportId })).resolves.toBeNull();
  });

  test('account deletion leaves no export blob behind', async () => {
    const t = harness();
    const user = await seedUser(t, 'leaver');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const storageId = (await t.run((ctx) => ctx.db.get(exportId)))?.storageId as Id<'_storage'>;

    await t.mutation(internal.accountDeletion.finalizeNow, { userId: user.id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await t.run((ctx) => ctx.db.get(exportId))).toBeNull();
    expect(await t.run((ctx) => ctx.storage.getUrl(storageId))).toBeNull();
  });
});

describe('the bundle’s email (B08)', () => {
  type Mail = {
    to: string;
    subject: string;
    text: string;
    reply_to?: string;
    tags?: Array<{ name: string; value: string }>;
  };
  const mailed: Mail[] = [];
  let resendStatus = 200;

  function provision() {
    mailed.length = 0;
    resendStatus = 200;
    vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_fake');
    vi.stubEnv('RESEND_API_KEY', 're_test_fake');
    vi.stubEnv('RESEND_FROM_EMAIL', 'Gli <updates@example.test>');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.startsWith('https://api.clerk.com/')) {
          return Response.json({
            primary_email_address_id: 'e1',
            email_addresses: [{ id: 'e1', email_address: 'exporter@example.test' }],
          });
        }
        if (url.startsWith('https://api.resend.com/')) {
          mailed.push(JSON.parse(String(init?.body)) as Mail);
          return Response.json({ id: 'em_export_1' }, { status: resendStatus });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function built(zone?: string, displayName?: string) {
    const t = harness();
    provision();
    const user = await seedUser(t, 'exporter');
    if (zone !== undefined) await t.run((ctx) => ctx.db.patch(user.id, { timezone: zone }));
    if (displayName !== undefined) await t.run((ctx) => ctx.db.patch(user.id, { displayName }));
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const row = await t.run((ctx) => ctx.db.get(exportId));
    const sent = await t.run((ctx) => ctx.db.query('sentEmails').collect());
    return { t, user, exportId, row, sent };
  }

  test('the size is the file’s bytes, not its characters', async () => {
    const { t, row } = await built(undefined, 'Zoë Łukasz 🧊');
    const storageId = row?.storageId;
    if (storageId === undefined) throw new Error('expected a stored export');
    const text = await t.run(
      async (ctx) => (await (await ctx.storage.get(storageId))?.text()) ?? '',
    );
    expect(text).toContain('Zoë Łukasz 🧊');
    expect(row?.sizeBytes).toBe(new TextEncoder().encode(text).length);
    expect(row?.sizeBytes).toBeGreaterThan(text.length);
  });

  test('accepted: the facts in the skater’s zone, the link, the REF on the email and its log row, and emailedAt', async () => {
    const { user, row, sent } = await built('America/Chicago');
    expect(mailed).toHaveLength(1);
    const [m] = mailed;
    expect(m?.to).toBe('exporter@example.test');
    expect(m?.subject).toBe('Your Gli data is ready to download');
    const zone = 'America/Chicago';
    expect(m?.text).toMatch(new RegExp(`ASKED FOR:\\s+${hudWhen(row?.requestedAt ?? 0, zone)}`));
    expect(m?.text).toContain(
      `${hudDay(row?.expiresAt ?? 0, zone)} · ${DATA_EXPORT_TTL_DAYS} days, then we delete the file`,
    );
    expect(m?.text).toContain(`JSON · ${hudBytes(row?.sizeBytes ?? 0)}`);
    expect(m?.text).toMatch(/Download your data: \S+/);
    expect(m?.text).toContain(`LINK VALID ${DATA_EXPORT_TTL_DAYS} DAYS`);
    // With email in off, the footer sends them to the app, and there is no reply-to.
    expect(m?.reply_to).toBeUndefined();
    expect(m?.text).toContain('Write to us from the app: Settings → Help.');
    const ref = m?.tags?.find((tag) => tag.name === 'ref')?.value;
    expect(ref).toMatch(EMAIL_REF_PATTERN);
    expect(m?.tags).toEqual([
      { name: 'ref', value: ref },
      { name: 'kind', value: 'dataExport' },
    ]);
    expect(m?.text).toContain(`REF ${ref}`);
    expect(sent).toMatchObject([
      {
        kind: 'dataExport',
        refCode: ref,
        profileId: user.id,
        outcome: 'accepted',
        resendId: 'em_export_1',
      },
    ]);
    expect(row?.emailedAt).toBeTypeOf('number');
  });

  test('with email in on, an answer goes to support', async () => {
    const t = harness();
    provision();
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', 'support@example.test');
    const user = await seedUser(t, 'exporter');
    await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(mailed[0]?.reply_to).toBe('support@example.test');
    expect(mailed[0]?.text).toContain("Reply to this email and we'll be in touch.");
  });

  test('a support address that is not one address reads as off: no reply-to', async () => {
    const t = harness();
    provision();
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', 'not an address');
    const user = await seedUser(t, 'exporter');
    await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(mailed[0]?.reply_to).toBeUndefined();
    expect(mailed[0]?.text).toContain('Write to us from the app: Settings → Help.');
  });

  test('refused or lost: logged as such, and emailedAt stays unset', async () => {
    for (const [status, outcome] of [
      [422, 'rejected'],
      [500, 'unknown'],
    ] as const) {
      const t = harness();
      provision();
      resendStatus = status;
      const user = await seedUser(t, 'exporter');
      const exportId = await user.as.mutation(api.dataExport.requestExport, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const row = await t.run((ctx) => ctx.db.get(exportId));
      expect(row?.status).toBe('ready');
      expect(row?.emailedAt).toBeUndefined();
      const sent = await t.run((ctx) => ctx.db.query('sentEmails').collect());
      expect(sent.map((s) => [s.kind, s.outcome, s.resendId])).toEqual([
        ['dataExport', outcome, undefined],
      ]);
    }
  });

  test('markEmailed queued before B08 (no send facts) still sets emailedAt, and logs nothing', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const exportId = await user.as.mutation(api.dataExport.requestExport, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.mutation(internal.dataExport.markEmailed, { exportId });
    expect((await t.run((ctx) => ctx.db.get(exportId)))?.emailedAt).toBeTypeOf('number');
    expect(await t.run((ctx) => ctx.db.query('sentEmails').collect())).toEqual([]);
  });

  test('the facts the email reads: none for a vanished row; size and zone only when known', async () => {
    const t = harness();
    const user = await seedUser(t, 'exporter');
    const exportId = await t.run((ctx) =>
      ctx.db.insert('dataExports', {
        userId: user.id,
        status: 'building',
        requestedAt: T0,
        expiresAt: T0 + DATA_EXPORT_TTL_MS,
      }),
    );
    expect(await t.query(internal.dataExport.exportEmailFacts, { exportId })).toEqual({
      requestedAt: T0,
      expiresAt: T0 + DATA_EXPORT_TTL_MS,
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(exportId, { sizeBytes: 4_200_000 });
      await ctx.db.patch(user.id, { timezone: 'America/Denver' });
    });
    expect(await t.query(internal.dataExport.exportEmailFacts, { exportId })).toEqual({
      requestedAt: T0,
      expiresAt: T0 + DATA_EXPORT_TTL_MS,
      sizeBytes: 4_200_000,
      timeZone: 'America/Denver',
    });
    await t.run((ctx) => ctx.db.delete(exportId));
    expect(await t.query(internal.dataExport.exportEmailFacts, { exportId })).toBeNull();
  });
});
