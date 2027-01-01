/**
 * What somebody is told when a moderator hides, removes or brings back what they wrote (D689): the notice
 * and its minute, and their own page for it. Nobody else learns anything from either.
 */
import { describeNotification, type NotificationView } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { OWED_COMMENTS } from './lib/notificationQueue';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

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
  moderatorDecision: true,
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

async function seedReport(t: ReturnType<typeof convexTest>, authorId: Id<'profiles'>) {
  const now = Date.now();
  const waterBodyId = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Lake Morey',
      searchText: 'Lake Morey',
      type: 'lakePond' as const,
      source: 'osm' as const,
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
      dedupStatus: 'clean' as const,
      createdAt: now,
    }),
  );
  return t.run((ctx) =>
    ctx.db.insert('reports', {
      authorId,
      waterBodyId,
      point: { lat: 0.5, lng: 0.5 },
      skateEndTime: now,
      reportTime: now,
      source: 'native' as const,
      iceTypes: [{ type: 'black_ice' as const }],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible' as const,
      hazardIdsCreated: [],
      createdAt: now,
      updatedAt: now,
    }),
  );
}

const SECOND = 1000;
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());
/** Let time pass. */
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

/** What has come due, flushed, `after` the last press: a minute and a little, unless a test says less. */
async function flushAllDue(t: ReturnType<typeof convexTest>, after = 61 * SECOND) {
  wait(after);
  await t.mutation(internal.notifications.flushNotificationQueue, {});
  return t.run((ctx) => ctx.db.query('notifications').collect());
}

/** What a write left to run at once, and what that left in turn. */
async function scheduled(t: ReturnType<typeof convexTest>) {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await t.finishInProgressScheduledFunctions();
  }
}

const withPost = async (t: ReturnType<typeof convexTest>, authorId: Id<'profiles'>, n: number) => {
  const reportIds: Id<'reports'>[] = [];
  for (let i = 0; i < n; i++) reportIds.push(await seedReport(t, authorId));
  const postId = await t.run(async (ctx) => {
    const now = Date.now();
    const id = await ctx.db.insert('posts', {
      authorId,
      reportIds,
      photoIds: [],
      title: 'Three lakes',
      latestSkateEndTime: now,
      moderationStatus: 'visible',
      createdAt: now,
      updatedAt: now,
    });
    for (const r of reportIds) await ctx.db.patch(r, { postId: id });
    return id;
  });
  return { postId, reportIds };
};

async function world() {
  const t = convexTest(schema, modules);
  const writer = await seedUser(t, 'writer');
  const other = await seedUser(t, 'other');
  const mod = await seedUser(t, 'mod', 'moderator');
  const set = (
    targetType: 'report' | 'post' | 'comment',
    targetId: string,
    status: 'visible' | 'hidden' | 'removed',
  ) =>
    mod.as.mutation(api.moderation.setModerationStatus, {
      targetType,
      targetId,
      status,
      reason: 'Something private about them',
    });
  const undo = (actionId: Id<'moderationActions'>) =>
    mod.as.mutation(api.undo.run, { actionId, reason: 'Changed my mind' });
  /** Every notice the writer has, newest first, in the words a phone shows. */
  const told = async (after?: number) => {
    await flushAllDue(t, after);
    const page = await writer.as.query(api.notifications.list, {
      paginationOpts: { numItems: 20, cursor: null },
      knows: ['moderator_decision'],
    });
    return (page.page as NotificationView[]).map((v) => describeNotification(v));
  };
  const comment = (reportId: Id<'reports'>, body = 'Went round the point') =>
    t.run((ctx) =>
      ctx.db.insert('comments', {
        reportId,
        authorId: writer.id,
        body,
        source: 'native',
        moderationStatus: 'visible',
        createdAt: Date.now(),
      }),
    );
  return { t, writer, other, mod, set, undo, told, comment };
}

describe('the notice', () => {
  test('a hidden report: what happened and who can see it, never why or by whom', async () => {
    const w = await world();
    const reportId = await seedReport(w.t, w.writer.id);
    await w.set('report', reportId, 'hidden');
    // Nothing until its minute is up.
    expect(await w.t.run((ctx) => ctx.db.query('notifications').collect())).toEqual([]);
    const row = await w.t.run((ctx) => ctx.db.query('notificationQueue').first());
    expect((row?.flushAfter ?? 0) - (row?.createdAt ?? 0)).toBe(60_000);
    expect(await w.told()).toEqual([
      {
        title: 'A moderator hid your report on Lake Morey',
        detail: 'Only you and the moderators can see it.',
        target: { kind: 'report', id: reportId },
      },
    ]);
    const stored = await w.t.run((ctx) => ctx.db.query('notifications').collect());
    expect(JSON.stringify(stored)).not.toMatch(/private|mod\b/);
    expect(stored.map((n) => n.userId)).toEqual([w.writer.id]);
  });

  test('a hide undone inside the minute tells nobody, however often', async () => {
    const w = await world();
    const reportId = await seedReport(w.t, w.writer.id);
    for (let i = 0; i < 2; i++) {
      const { actionId } = await w.set('report', reportId, 'hidden');
      await w.undo(actionId);
    }
    expect(await w.told()).toEqual([]);
    // Nor is the restore told later: they never knew it was down.
    await w.set('report', reportId, 'hidden');
    await w.set('report', reportId, 'visible');
    expect(await w.told()).toEqual([]);
  });

  test('brought back after they were told: a second notice, unless that is undone too', async () => {
    const w = await world();
    const reportId = await seedReport(w.t, w.writer.id);
    const { actionId } = await w.set('report', reportId, 'hidden');
    expect(await w.told()).toHaveLength(1);
    await w.undo(actionId);
    const [back] = await w.told();
    expect(back).toMatchObject({
      title: 'A moderator brought back your report on Lake Morey',
      detail: 'Other skaters can see it again.',
    });
    // Hidden again, and that undone at once: where it stands is what they were last told.
    const again = await w.set('report', reportId, 'hidden');
    await w.undo(again.actionId);
    expect(await w.told()).toHaveLength(2);
  });

  test('a hide then a removal are two things; the second says they can’t see it now', async () => {
    const w = await world();
    const reportId = await seedReport(w.t, w.writer.id);
    await w.set('report', reportId, 'hidden');
    await w.told();
    await w.set('report', reportId, 'removed');
    expect((await w.told())[0]).toMatchObject({
      title: 'A moderator removed your report on Lake Morey',
      detail: 'Only the moderators can see it now.',
    });
  });

  test('a whole post is one notice, and so is its coming back', async () => {
    const w = await world();
    const { postId } = await withPost(w.t, w.writer.id, 3);
    const { actionId } = await w.set('post', postId, 'hidden');
    expect((await w.told()).map((n) => n.title)).toEqual([
      'A moderator hid 3 of your reports, Lake Morey among them',
    ]);
    await w.undo(actionId);
    expect((await w.told()).map((n) => n.title)).toEqual([
      'A moderator brought back 3 of your reports, Lake Morey among them',
      'A moderator hid 3 of your reports, Lake Morey among them',
    ]);
  });

  test('each press has its own minute, whatever else is waiting on the same post', async () => {
    const w = await world();
    const { reportIds } = await withPost(w.t, w.writer.id, 3);
    const [a, b] = reportIds as [Id<'reports'>, Id<'reports'>];
    await w.set('report', a, 'hidden');
    wait(55 * SECOND);
    const second = await w.set('report', b, 'hidden');
    // The first's minute is up, the second's isn't: only the first is said.
    expect((await w.told(6 * SECOND)).map((n) => n.title)).toEqual([
      'A moderator hid your report on Lake Morey',
    ]);
    await w.undo(second.actionId);
    expect(await w.told()).toHaveLength(1);

    // Brought back while the other goes: both are said, and a later hide of the first is news again.
    await w.set('report', a, 'visible');
    wait(SECOND);
    await w.set('report', b, 'hidden');
    expect((await w.told()).map((n) => n.title).sort()).toEqual([
      'A moderator brought back your report on Lake Morey',
      'A moderator hid your report on Lake Morey',
      'A moderator hid your report on Lake Morey',
    ]);
    await w.set('report', a, 'hidden');
    expect(await w.told()).toHaveLength(4);
  });

  test('pressed again inside the first minute, it is the last press’s minute that counts', async () => {
    const w = await world();
    const reportId = await seedReport(w.t, w.writer.id);
    const { actionId } = await w.set('report', reportId, 'hidden');
    await w.undo(actionId);
    wait(50 * SECOND);
    const again = await w.set('report', reportId, 'hidden');
    expect(await w.told(20 * SECOND)).toEqual([]);
    await w.undo(again.actionId);
    expect(await w.told()).toEqual([]);
  });

  test('one hidden and one removed are two things: who can see them isn’t the same', async () => {
    const w = await world();
    const { postId, reportIds } = await withPost(w.t, w.writer.id, 3);
    await w.set('post', postId, 'hidden');
    wait(SECOND);
    await w.set('report', reportIds[0] as string, 'removed');
    expect((await w.told()).map((n) => n.detail).sort()).toEqual([
      'Only the moderators can see it now.',
      'Only you and the moderators can see them.',
    ]);
  });

  test('the undo of a restore that puts some back hidden and some removed is two notices', async () => {
    const w = await world();
    const { postId, reportIds } = await withPost(w.t, w.writer.id, 2);
    await w.set('report', reportIds[0] as string, 'removed');
    await w.set('post', postId, 'hidden');
    const back = await w.mod.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'post',
      targetId: postId,
      status: 'visible',
      withReportIds: [reportIds[0] as Id<'reports'>],
    });
    expect(await w.told()).toEqual([]);
    await w.undo(back.actionId);
    expect((await w.told()).map((n) => n.title).sort()).toEqual([
      'A moderator hid your report on Lake Morey',
      'A moderator removed your report on Lake Morey',
    ]);
  });

  test('a comment, and its coming back', async () => {
    const w = await world();
    const reportId = await seedReport(w.t, w.other.id);
    const commentId = await w.comment(reportId);
    await w.set('comment', commentId, 'hidden');
    expect(await w.told()).toEqual([
      {
        title: 'A moderator hid your comment on a report on Lake Morey',
        detail: 'Only you and the moderators can see it.',
        target: { kind: 'report', id: reportId },
      },
    ]);
    await w.set('comment', commentId, 'visible');
    expect((await w.told())[0]?.title).toBe(
      'A moderator brought back your comment on a report on Lake Morey',
    );
  });

  test('a comment on a report that is down itself: nothing, since nobody can see it again', async () => {
    const w = await world();
    const reportId = await seedReport(w.t, w.other.id);
    const commentId = await w.comment(reportId);
    await w.set('comment', commentId, 'hidden');
    expect(await w.told()).toHaveLength(1);
    await w.set('report', reportId, 'hidden');
    await w.set('comment', commentId, 'visible');
    expect(await w.told()).toHaveLength(1);
  });

  test('and told once the report is back, if it is still news then', async () => {
    const w = await world();
    const reportId = await seedReport(w.t, w.other.id);
    const commentId = await w.comment(reportId);
    const other = await w.comment(reportId, 'Another');
    await w.set('comment', commentId, 'hidden');
    await w.set('comment', other, 'hidden');
    expect(await w.told()).toHaveLength(2);
    await w.set('report', reportId, 'hidden');
    await w.set('comment', commentId, 'visible');
    await w.set('comment', other, 'visible');
    // Silent while it is down, and while the press that brought it back can still be undone.
    expect(await w.told()).toHaveLength(2);
    const back = await w.set('report', reportId, 'visible');
    await scheduled(w.t);
    await w.undo(back.actionId);
    expect(await w.told()).toHaveLength(2);
    // Back for good, with one of them hidden again meanwhile: its author knows that one as hidden.
    await w.set('comment', other, 'hidden');
    await w.told();
    await w.set('report', reportId, 'visible');
    await scheduled(w.t);
    const notices = await w.told();
    expect(notices).toHaveLength(3);
    expect(notices[0]?.title).toBe(
      'A moderator brought back your comment on a report on Lake Morey',
    );
    const owed = await w.t.run((ctx) => ctx.db.query('comments').collect());
    expect(owed.map((c) => c.noticeOwedAt)).toEqual([undefined, undefined]);
    // Once, however often the report comes and goes.
    await w.set('report', reportId, 'hidden');
    await w.set('report', reportId, 'visible');
    await scheduled(w.t);
    expect(await w.told()).toHaveLength(3);
  });

  test('a comment hidden while its report is down is told of when the whole post is back', async () => {
    const w = await world();
    const { postId, reportIds } = await withPost(w.t, w.other.id, 2);
    const commentId = await w.comment(reportIds[0] as Id<'reports'>);
    await w.set('post', postId, 'hidden');
    await w.set('comment', commentId, 'hidden');
    expect(await w.told()).toEqual([]);
    await w.set('post', postId, 'visible');
    await scheduled(w.t);
    expect((await w.told()).map((n) => n.title)).toEqual([
      'A moderator hid your comment on a report on Lake Morey',
    ]);
  });

  test('more owed than one transaction tells are told in the next', async () => {
    const w = await world();
    const reportId = await seedReport(w.t, w.other.id);
    await w.t.run(async (ctx) => {
      for (let i = 0; i < OWED_COMMENTS + 1; i++) {
        await ctx.db.insert('comments', {
          reportId,
          authorId: w.writer.id,
          body: `c${i}`,
          source: 'native',
          moderationStatus: 'visible',
          noticeOwedAt: Date.now(),
          createdAt: Date.now(),
        });
      }
    });
    await w.t.mutation(internal.notifications.tellOwedComments, { reportId });
    await scheduled(w.t);
    expect(await w.t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(
      OWED_COMMENTS + 1,
    );
    // Each stands where its author knows it, so none is said.
    expect(await w.told()).toEqual([]);
  });

  test('obeys the switch for a moderator’s decisions, and says nothing of their own delete', async () => {
    const w = await world();
    const mine = await seedReport(w.t, w.writer.id);
    await w.writer.as.mutation(api.reports.remove, { reportId: mine });
    expect(await w.told()).toEqual([]);

    const gone = await seedReport(w.t, w.writer.id);
    await w.set('report', gone, 'hidden');
    await w.t.run((ctx) => ctx.db.patch(gone, { authorDeletedAt: Date.now() }));
    expect(await w.told()).toEqual([]);

    await w.t.run((ctx) =>
      ctx.db.patch(w.writer.id, {
        notificationPrefs: { ...NOTIF_PREFS, moderatorDecision: false },
      }),
    );
    await w.set('report', await seedReport(w.t, w.writer.id), 'hidden');
    expect(await w.t.run((ctx) => ctx.db.query('notificationQueue').collect())).toEqual([]);
  });

  test('a build that doesn’t know the words gets a row it can draw', async () => {
    const w = await world();
    await w.set('report', await seedReport(w.t, w.writer.id), 'hidden');
    await flushAllDue(w.t);
    const page = await w.writer.as.query(api.notifications.list, {
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(page.page.map((v) => v.type)).toEqual(['unknown']);
  });
});

describe('the writer’s own page for it', () => {
  test('says so to them alone, with their words while it is hidden and none once removed', async () => {
    const w = await world();
    const reportId = await seedReport(w.t, w.writer.id);
    await w.t.run((ctx) => ctx.db.patch(reportId, { notes: 'Glass to the island' }));
    const seen = (who: typeof w.writer) =>
      who.as.query(api.moderation.ownReportTakedown, { reportId });
    expect(await seen(w.writer)).toBeNull();
    await w.set('report', reportId, 'hidden');
    expect(await seen(w.writer)).toMatchObject({
      status: 'hidden',
      lake: 'Lake Morey',
      notes: 'Glass to the island',
    });
    expect(JSON.stringify(await seen(w.writer))).not.toMatch(/private|mod\b/);
    await w.set('report', reportId, 'removed');
    expect(await seen(w.writer)).toMatchObject({ status: 'removed', notes: null, title: null });
    for (const who of [w.other, w.mod]) expect(await seen(who)).toBeNull();
    expect(await w.t.query(api.moderation.ownReportTakedown, { reportId })).toBeNull();
    // What everybody else is served is unchanged, the writer's `reports.get` included.
    expect(await w.other.as.query(api.reports.get, { reportId })).toBeNull();
    expect(
      await w.writer.as.query(api.moderation.ownReportTakedown, { reportId: 'nonsense' }),
    ).toBeNull();
  });

  test('their copy holds what they typed in the main box, which is the whole post’s, until it is removed', async () => {
    const w = await world();
    const reportId = await seedReport(w.t, w.writer.id);
    const beside = await seedReport(w.t, w.writer.id);
    const postId = await w.t.run(async (ctx) => {
      const id = await ctx.db.insert('posts', {
        authorId: w.writer.id,
        title: 'Two lakes',
        body: 'Gray ice to the island',
        reportIds: [reportId, beside],
        photoIds: [],
        latestSkateEndTime: Date.now(),
        moderationStatus: 'visible',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      for (const r of [reportId, beside]) await ctx.db.patch(r, { postId: id });
      return id;
    });
    const mine = () => w.writer.as.query(api.moderation.ownReportTakedown, { reportId });
    await w.set('report', reportId, 'hidden');
    const post = { title: 'Two lakes', body: 'Gray ice to the island', several: true };
    expect(await mine()).toMatchObject({ title: 'Two lakes', post });
    // Its post removed while it is only hidden: the post's words are no longer theirs to read back.
    await w.t.run((ctx) => ctx.db.patch(postId, { moderationStatus: 'removed' }));
    expect(await mine()).toMatchObject({ status: 'hidden', title: null });
    expect(await mine()).not.toHaveProperty('post');
    await w.t.run((ctx) => ctx.db.patch(postId, { moderationStatus: 'visible' }));
    await w.set('report', reportId, 'removed');
    expect(await mine()).not.toHaveProperty('post');
  });

  test('their hidden comments under the thread, and nobody else’s', async () => {
    const w = await world();
    const reportId = await seedReport(w.t, w.other.id);
    const hidden = await w.comment(reportId, 'Went round the point');
    const removed = await w.comment(reportId, 'Something worse');
    await w.comment(reportId, 'Still up');
    await w.set('comment', hidden, 'hidden');
    await w.set('comment', removed, 'removed');
    const seen = (who: typeof w.writer) =>
      who.as.query(api.moderation.ownCommentTakedowns, { reportId });
    expect(await seen(w.writer)).toMatchObject([
      { id: removed, status: 'removed', body: null },
      { id: hidden, status: 'hidden', body: 'Went round the point' },
    ]);
    for (const who of [w.other, w.mod]) expect(await seen(who)).toEqual([]);
    expect(await w.t.query(api.moderation.ownCommentTakedowns, { reportId })).toEqual([]);
    const thread = await w.other.as.query(api.comments.listByReport, { reportId });
    expect(thread.map((n) => n.comment?.body)).toEqual(['Still up']);
  });
});

describe('a flag somebody took back', () => {
  async function flagged() {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator');
    const author = await seedUser(t, 'author');
    const [kept, back] = [await seedUser(t, 'kept'), await seedUser(t, 'back')];
    const reportId = await seedReport(t, author.id);
    const on = { targetType: 'report' as const, targetId: reportId };
    await kept.as.mutation(api.contentFlags.flag, { ...on, reason: 'spam' });
    const flagId = await back.as.mutation(api.contentFlags.flag, { ...on, reason: 'spam' });
    const hide = () =>
      mod.as.mutation(api.moderation.setModerationStatus, {
        ...on,
        status: 'hidden',
        reason: 'Spam',
      });
    const heard = async () => {
      const rows = await flushAllDue(t);
      return rows.filter((n) => n.type === 'content_flag_resolved').map((n) => n.userId);
    };
    return { t, mod, kept, back, flagId, reportId, hide, heard };
  }

  test('leaves the moderator’s open list and its count, and the last one takes the row with it', async () => {
    const { mod, kept, back, flagId, reportId } = await flagged();
    const seen = async () => {
      const page = await mod.as.query(api.inbox.listPage, { lane: 'all' });
      const lanes = await mod.as.query(api.inbox.lanes, { dayStart: Date.now() - 3_600_000 });
      const flags = (await mod.as.query(api.moderation.listFlags, {})).standard.length;
      return { rows: page.rows.length, open: lanes.allOpen, flags };
    };
    expect(await seen()).toEqual({ rows: 1, open: 1, flags: 2 });
    await back.as.mutation(api.contentFlags.retract, { flagId });
    expect(await seen()).toEqual({ rows: 1, open: 1, flags: 1 });
    const [left] = await kept.as.query(api.contentFlags.mine, {
      targetType: 'report',
      targetId: reportId,
    });
    await kept.as.mutation(api.contentFlags.retract, {
      flagId: left?.flagId as Id<'contentFlags'>,
    });
    expect(await seen()).toEqual({ rows: 0, open: 0, flags: 0 });
  });

  test('before the hide: it isn’t closed, and its sender hears nothing', async () => {
    const { back, kept, flagId, hide, heard } = await flagged();
    await back.as.mutation(api.contentFlags.retract, { flagId });
    expect(await hide()).toMatchObject({ flagsClosed: 1 });
    expect(await heard()).toEqual([kept.id]);
  });

  test('between a hide undone and one that stands: its sender hears nothing of either', async () => {
    const { t, mod, back, kept, flagId, hide, heard } = await flagged();
    const { actionId } = await hide();
    await mod.as.mutation(api.undo.run, { actionId: actionId as Id<'moderationActions'> });
    await back.as.mutation(api.contentFlags.retract, { flagId });
    expect(await hide()).toMatchObject({ flagsClosed: 1 });
    expect(await heard()).toEqual([kept.id]);
    expect((await t.run((ctx) => ctx.db.get(flagId)))?.status).toBe('retracted');
  });
});
