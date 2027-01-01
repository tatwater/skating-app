import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

/** A signed-in caller with no profile: what an anonymous read meant before reads were gated (B07-2). */
const READER = { subject: 'reader' };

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
  moderatorDecision: false,
  supportEmailReceived: false,
};

async function seedUser(t: ReturnType<typeof convexTest>, subject: string, minor = false) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: minor ? Date.UTC(new Date().getUTCFullYear() - 16, 0, 1) : Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedBody(t: ReturnType<typeof convexTest>) {
  return t.run((ctx) =>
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
      createdAt: Date.now(),
    }),
  );
}

async function seedReport(
  t: ReturnType<typeof convexTest>,
  authorId: Id<'profiles'>,
  waterBodyId: Id<'waterBodies'>,
  moderationStatus: 'visible' | 'hidden' | 'removed' = 'visible',
) {
  const now = Date.now();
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
      moderationStatus,
      hazardIdsCreated: [],
      createdAt: now,
      updatedAt: now,
    }),
  );
}

describe('comments.create', () => {
  test('requires authentication', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    await expect(t.mutation(api.comments.create, { reportId, body: 'hi' })).rejects.toThrow(
      /not authenticated/i,
    );
  });

  test('rejects a minor author (read-only, D41)', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const minor = await seedUser(t, 'm', true);
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    await expect(minor.as.mutation(api.comments.create, { reportId, body: 'hi' })).rejects.toThrow(
      /under 18/i,
    );
  });

  test('rejects an empty body and a comment on a hidden report', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const body = await seedBody(t);
    const visible = await seedReport(t, author.id, body);
    const hidden = await seedReport(t, author.id, body, 'hidden');
    await expect(
      author.as.mutation(api.comments.create, { reportId: visible, body: '  ' }),
    ).rejects.toThrow(/between 1 and 2000/i);
    await expect(
      author.as.mutation(api.comments.create, { reportId: hidden, body: 'hi' }),
    ).rejects.toThrow(/report not found/i);
  });

  test('create bumps the author’s commentCount; author-remove decrements it once (idempotent)', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    const commenter = await seedUser(t, 'c');
    const countOf = async () => (await t.run((ctx) => ctx.db.get(commenter.id)))?.commentCount;

    const commentId = await commenter.as.mutation(api.comments.create, {
      reportId,
      body: 'nice ice',
    });
    expect(await countOf()).toBe(1);

    await commenter.as.mutation(api.comments.remove, { commentId });
    expect(await countOf()).toBe(0);
    // A second remove is a no-op and must not drive the counter negative.
    await commenter.as.mutation(api.comments.remove, { commentId });
    expect(await countOf()).toBe(0);
  });

  test('enforces the 2-level cap — a reply’s parent must be top-level (D25)', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    const top = await author.as.mutation(api.comments.create, { reportId, body: 'top' });
    const reply = await author.as.mutation(api.comments.create, {
      reportId,
      parentCommentId: top,
      body: 'reply',
    });
    // Replying to a reply is rejected (client should flatten via resolveReplyParentId).
    await expect(
      author.as.mutation(api.comments.create, { reportId, parentCommentId: reply, body: 'deep' }),
    ).rejects.toThrow(/one level deep/i);
  });
});

/** Make every queued notification due and flush it — the settle window (A08 / D169), fast-forwarded. */
async function flushAllDue(t: ReturnType<typeof convexTest>) {
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query('notificationQueue').collect()) {
      await ctx.db.patch(row._id, { flushAfter: Date.now() - 1 });
    }
  });
  await t.mutation(internal.notifications.flushNotificationQueue, {});
  return t.run((ctx) => ctx.db.query('notifications').collect());
}

describe('comments — report_commented (A08 §2.1)', () => {
  test('notifies the report author, never the commenter, and coalesces a burst into one', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const b = await seedUser(t, 'b');
    const c = await seedUser(t, 'c');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);

    const c1 = await b.as.mutation(api.comments.create, { reportId, body: 'one' });
    const c2 = await c.as.mutation(api.comments.create, { reportId, body: 'two' });
    // The author's own comment on their own report is not news to them.
    await author.as.mutation(api.comments.create, { reportId, body: 'thanks' });

    const notes = await flushAllDue(t);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      userId: author.id,
      type: 'report_commented',
      payload: { reply: false, reportId, commentIds: [c1, c2], actorIds: [b.id, c.id], count: 2 },
    });
  });

  test('a reply notifies the parent comment’s author as a reply, keyed on their comment', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const b = await seedUser(t, 'b');
    const c = await seedUser(t, 'c');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    const parent = await b.as.mutation(api.comments.create, { reportId, body: 'question' });
    const reply = await c.as.mutation(api.comments.create, {
      reportId,
      parentCommentId: parent,
      body: 'answer',
    });

    const notes = await flushAllDue(t);
    // Two rows: the author hears about both comments on their report; b hears about the reply.
    const toAuthor = notes.find((n) => n.userId === author.id);
    const toB = notes.find((n) => n.userId === b.id);
    expect(toAuthor?.payload).toMatchObject({
      reply: false,
      commentIds: [parent, reply],
      count: 2,
    });
    expect(toB?.payload).toMatchObject({ reply: true, commentIds: [reply], actorIds: [c.id] });
  });

  test('a comment removed inside the settle window never sends; a blocked commenter is muted (D169)', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const b = await seedUser(t, 'b');
    const c = await seedUser(t, 'c');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);

    const gone = await b.as.mutation(api.comments.create, { reportId, body: 'oops' });
    await b.as.mutation(api.comments.remove, { commentId: gone });
    expect(await flushAllDue(t)).toHaveLength(0);

    // Block == mute: c's comment enqueues nothing once the author has blocked them…
    await author.as.mutation(api.blocks.block, { targetUserId: c.id });
    await c.as.mutation(api.comments.create, { reportId, body: 'hello?' });
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(0);

    // …and a block placed *after* enqueue is caught at flush.
    const d = await seedUser(t, 'd');
    await d.as.mutation(api.comments.create, { reportId, body: 'late block' });
    await author.as.mutation(api.blocks.block, { targetUserId: d.id });
    expect(await flushAllDue(t)).toHaveLength(0);
  });

  test('respects the reportCommented toggle at enqueue and at flush', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const b = await seedUser(t, 'b');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);

    await author.as.mutation(api.profiles.setNotificationPrefs, {
      prefs: { reportCommented: false },
    });
    await b.as.mutation(api.comments.create, { reportId, body: 'muted' });
    expect(await t.run((ctx) => ctx.db.query('notificationQueue').collect())).toHaveLength(0);

    await author.as.mutation(api.profiles.setNotificationPrefs, {
      prefs: { reportCommented: true },
    });
    await b.as.mutation(api.comments.create, { reportId, body: 'queued' });
    await author.as.mutation(api.profiles.setNotificationPrefs, {
      prefs: { reportCommented: false },
    });
    expect(await flushAllDue(t)).toHaveLength(0);
  });
});

describe('comments.listByReport', () => {
  test('returns a 2-level thread with author attribution', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    const top = await author.as.mutation(api.comments.create, { reportId, body: 'top' });
    await author.as.mutation(api.comments.create, {
      reportId,
      parentCommentId: top,
      body: 'reply',
    });

    const thread = await author.as.query(api.comments.listByReport, { reportId });
    expect(thread).toHaveLength(1);
    expect(thread[0]?.comment?.body).toBe('top');
    expect(thread[0]?.comment?.author?.username).toBe('a');
    expect(thread[0]?.comment?.isOwn).toBe(true);
    expect(thread[0]?.replies[0]?.comment?.body).toBe('reply');
  });

  test('hides a blocked author’s comment but keeps the report visible (D3)', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const other = await seedUser(t, 'b');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    await other.as.mutation(api.comments.create, { reportId, body: 'from b' });

    // `a` blocks `b`. b's comment disappears for a…
    await author.as.mutation(api.blocks.block, { targetUserId: other.id });
    const thread = await author.as.query(api.comments.listByReport, { reportId });
    expect(thread).toHaveLength(0);
    // …but the report itself is untouched by the block (still returned by reports.get).
    const report = await author.as.query(api.reports.get, { reportId });
    expect(report).not.toBeNull();
  });

  test('renders a moderation-hidden parent with a visible reply as a [hidden] placeholder', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    const top = await author.as.mutation(api.comments.create, { reportId, body: 'top' });
    await author.as.mutation(api.comments.create, {
      reportId,
      parentCommentId: top,
      body: 'reply',
    });
    // Author soft-removes the top-level comment.
    await author.as.mutation(api.comments.remove, { commentId: top });

    const thread = await author.as.query(api.comments.listByReport, { reportId });
    expect(thread).toHaveLength(1);
    expect(thread[0]?.hidden).toBe(true);
    expect(thread[0]?.comment).toBeNull(); // no content leaked
    expect(thread[0]?.replies[0]?.comment?.body).toBe('reply');
  });

  test('a placeholder says its author deleted it, and never why else it’s hidden (D666)', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const replier = await seedUser(t, 'b');
    const viewer = await seedUser(t, 'c');
    const reportId = await seedReport(t, author.id, await seedBody(t));
    const withReply = async (body: string) => {
      const id = await author.as.mutation(api.comments.create, { reportId, body });
      await replier.as.mutation(api.comments.create, { reportId, parentCommentId: id, body: 're' });
      return id;
    };
    const deleted = await withReply('deleted');
    const hidden = await withReply('hidden');
    const both = await withReply('hidden, then deleted');
    await t.run(async (ctx) => {
      await ctx.db.patch(hidden, { moderationStatus: 'hidden' });
      await ctx.db.patch(both, { moderationStatus: 'removed' });
    });
    await author.as.mutation(api.comments.remove, { commentId: deleted });
    await author.as.mutation(api.comments.remove, { commentId: both });
    const read = async () =>
      (await viewer.as.query(api.comments.listByReport, { reportId })).map((n) => ({
        id: n.id,
        comment: n.comment,
        deletedByAuthor: n.deletedByAuthor,
      }));
    expect(await read()).toEqual([
      { id: deleted, comment: null, deletedByAuthor: true },
      { id: hidden, comment: null, deletedByAuthor: undefined },
      { id: both, comment: null, deletedByAuthor: true },
    ]);
    // With a block either way, all three read alike.
    await author.as.mutation(api.blocks.block, { targetUserId: viewer.id });
    expect((await read()).map((n) => n.deletedByAuthor)).toEqual([undefined, undefined, undefined]);
  });
});

describe('comments.update / remove', () => {
  test('author-only edit stamps editedAt; a non-author is rejected', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const other = await seedUser(t, 'b');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    const commentId = await author.as.mutation(api.comments.create, { reportId, body: 'orig' });

    await author.as.mutation(api.comments.update, { commentId, body: 'edited' });
    const edited = await t.run((ctx) => ctx.db.get(commentId));
    expect(edited?.body).toBe('edited');
    expect(edited?.editedAt).toBeGreaterThan(0);

    await expect(
      other.as.mutation(api.comments.update, { commentId, body: 'hijack' }),
    ).rejects.toThrow(/only the author/i);
  });

  test('author soft-remove sets moderationStatus removed', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    const commentId = await author.as.mutation(api.comments.create, { reportId, body: 'bye' });
    await author.as.mutation(api.comments.remove, { commentId });
    const removed = await t.run((ctx) => ctx.db.get(commentId));
    expect(removed?.moderationStatus).toBe('removed');
  });

  test('a moderated (removed) comment can no longer be edited', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    const commentId = await author.as.mutation(api.comments.create, { reportId, body: 'orig' });
    await author.as.mutation(api.comments.remove, { commentId });
    await expect(
      author.as.mutation(api.comments.update, { commentId, body: 'sneaky' }),
    ).rejects.toThrow(/moderated/i);
  });
});

describe('comments — coverage completeness', () => {
  test('rejects a reply whose parent does not exist', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    const missingParent = await t.run((ctx) =>
      ctx.db.insert('comments', {
        reportId, // valid report, but we delete the parent below to make it dangling
        authorId: author.id,
        body: 'gone',
        source: 'native' as const,
        moderationStatus: 'visible' as const,
        createdAt: Date.now(),
      }),
    );
    await t.run((ctx) => ctx.db.delete(missingParent));
    await expect(
      author.as.mutation(api.comments.create, {
        reportId,
        parentCommentId: missingParent,
        body: 'reply',
      }),
    ).rejects.toThrow(/parent comment not found/i);
  });

  test('update rejects an invalid (empty) body', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    const commentId = await author.as.mutation(api.comments.create, { reportId, body: 'orig' });
    await expect(
      author.as.mutation(api.comments.update, { commentId, body: '   ' }),
    ).rejects.toThrow(/between 1 and 2000/i);
  });

  test('a non-author cannot remove a comment', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const other = await seedUser(t, 'b');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    const commentId = await author.as.mutation(api.comments.create, { reportId, body: 'mine' });
    await expect(other.as.mutation(api.comments.remove, { commentId })).rejects.toThrow(
      /only the author/i,
    );
  });

  test('includes the author avatar when the profile has one', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    await t.run((ctx) => ctx.db.patch(author.id, { profileImageUrl: 'https://img/a.png' }));
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    await author.as.mutation(api.comments.create, { reportId, body: 'hi' });
    const thread = await author.as.query(api.comments.listByReport, { reportId });
    expect(thread[0]?.comment?.author?.profileImageUrl).toBe('https://img/a.png');
  });

  test('renders a null author when the commenter’s profile is gone', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'a');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    await author.as.mutation(api.comments.create, { reportId, body: 'hi' });
    // Drop the author profile: the thread still renders the comment, with author attribution null.
    await t.run((ctx) => ctx.db.delete(author.id));
    const thread = await t.withIdentity(READER).query(api.comments.listByReport, { reportId });
    expect(thread).toHaveLength(1);
    expect(thread[0]?.comment?.author).toBeNull();
  });
});
