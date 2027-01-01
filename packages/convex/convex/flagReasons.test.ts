/**
 * One person, one thing, more than one reason (D645). A report flagged as spam and then, by the same
 * person, as dangerously false is two flags: the second used to be dropped while the page said it was
 * sent, so a safety flag nobody ever read. Below, that rule, and everything that leaned on "one open
 * flag per person per thing", each on its own: the Inbox's lanes and its count of people, the undo's
 * reopen, the verdict's notice, taking one back, the daily limit, the hold on erasure, a merge, and
 * the most rows one person can put on one thing. A flag still never changes what hides a report (D3).
 */

import { addToFlagNote, FLAG_NOTE_MAX_CHARS, LIMITS, RETRACT_REFUSALS } from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { ONLY_A_PHOTO } from './contentFlags';
import { FLAG_REASONS } from './lib/enums';
import { PERSON_OPEN_FLAGS_MAX } from './lib/openFlags';
import schema from './schema';
import { mergeBodyInto } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
type Reason = Doc<'contentFlags'>['reason'];
type FlagId = Id<'contentFlags'>;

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

async function person(t: T, subject: string, role: 'member' | 'admin' = 'member') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Test-Person`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active',
      createdAt: 1,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}
type Person = Awaited<ReturnType<typeof person>>;

const lake = (t: T, name: string) =>
  t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond',
      source: 'osm',
      polygon: {
        type: 'Polygon',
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
      dedupStatus: 'clean',
      createdAt: Date.now(),
    }),
  );

async function world() {
  const t = harness();
  const author = await person(t, 'author');
  const ana = await person(t, 'ana');
  const ben = await person(t, 'ben');
  const mod = await person(t, 'mod', 'admin');
  const waterBodyId = await lake(t, 'Pond');
  const now = Date.now();
  const reportId = await t.run((ctx) =>
    ctx.db.insert('reports', {
      authorId: author.id,
      waterBodyId,
      point: { lat: 0.5, lng: 0.5 },
      skateEndTime: now,
      reportTime: now,
      source: 'native',
      iceTypes: [{ type: 'black_ice' }],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible',
      hazardIdsCreated: [],
      createdAt: now,
      updatedAt: now,
    }),
  );
  const flag = (who: Person, reason: Reason, note?: string) =>
    who.as.mutation(api.contentFlags.flag, {
      targetType: 'report',
      targetId: reportId,
      reason,
      ...(note === undefined ? {} : { note }),
    });
  return { t, author, ana, ben, mod, waterBodyId, reportId, flag };
}

const row = (t: T, id: FlagId) => t.run((ctx) => ctx.db.get(id));
const statuses = async (t: T, ids: FlagId[]) =>
  Promise.all(ids.map(async (id) => (await row(t, id))?.status));
const flags = (t: T) => t.run((ctx) => ctx.db.query('contentFlags').collect());

/** The Inbox item a flag belongs to now. */
const itemOf = (t: T, id: FlagId) =>
  t.run(async (ctx) => {
    const member = await ctx.db
      .query('inboxItemMembers')
      .withIndex('by_source', (q) => q.eq('sourceTable', 'contentFlags').eq('sourceId', id))
      .first();
    const item = member ? await ctx.db.get(member.itemId) : null;
    if (!item) throw new Error('the flag is in no item');
    return item;
  });

/** What the scheduler holds for the staff: nothing here is ever sent. */
const staffEmails = async (t: T) =>
  (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect()))
    .filter((j) => /^operatorAlerts:(send|broadcastToStaff)$/.test(j.name))
    .map((j) => j.args[0] as { kind: string; ref?: string; hud?: unknown });

const queued = (t: T) => t.run((ctx) => ctx.db.query('notificationQueue').collect());

/** Every queued notice, its window over. */
async function settle(t: T) {
  await t.run(async (ctx) => {
    for (const q of await ctx.db.query('notificationQueue').collect()) {
      await ctx.db.patch(q._id, { flushAfter: Date.now() - 1 });
    }
  });
  await t.mutation(internal.notifications.flushNotificationQueue, {});
  return t.run((ctx) => ctx.db.query('notifications').collect());
}

describe('another reason is another flag', () => {
  test('spam, then dangerously false: both kept, the second in the Safety lane with its email', async () => {
    const { t, ana, reportId, flag } = await world();
    const spam = await flag(ana, 'spam');
    expect(await staffEmails(t)).toEqual([]);
    const unsafe = await flag(ana, 'unsafe_false_report', 'I went through by the dam.');
    expect(unsafe).not.toBe(spam);
    expect(await row(t, unsafe)).toMatchObject({
      reason: 'unsafe_false_report',
      note: 'I went through by the dam.',
      status: 'open',
    });
    expect(await staffEmails(t)).toMatchObject([{ kind: 'safetyFlag', ref: `flag:${unsafe}` }]);
    expect(await itemOf(t, unsafe)).toMatchObject({ lane: 'safety', status: 'open' });
    expect(await itemOf(t, spam)).toMatchObject({ lane: 'contentFlags', status: 'open' });
    // Filed, and nothing else: no flag hides a report (D3).
    expect((await t.run((ctx) => ctx.db.get(reportId)))?.moderationStatus).toBe('visible');
  });

  test('two reasons of one lane reach one item, and its people are counted once each', async () => {
    const { t, ana, ben, mod, flag } = await world();
    const spam = await flag(ana, 'spam');
    expect((await itemOf(t, spam)).filers).toBeUndefined();
    const rude = await flag(ana, 'harassment');
    const item = await itemOf(t, rude);
    expect(item._id).toBe((await itemOf(t, spam))._id);
    expect(item).toMatchObject({ memberCount: 2, filers: 1 });
    await flag(ben, 'spam');
    expect(await itemOf(t, spam)).toMatchObject({ memberCount: 3, filers: 2 });
    const { rows } = await mod.as.query(api.inbox.listPage, { lane: 'contentFlags', pageSize: 10 });
    expect(rows).toMatchObject([{ kind: 'flag', memberCount: 3, filers: 2 }]);
    // One of hers taken back: two flags, two people, so the count says nothing of its own.
    await ana.as.mutation(api.contentFlags.retract, { flagId: rude });
    const after = await itemOf(t, spam);
    expect([after.memberCount, after.filers]).toEqual([2, undefined]);
  });

  test('a lake’s “no public access” is still one a person, whatever else they said of it', async () => {
    const { t, ana, waterBodyId } = await world();
    const say = (reason: Reason) =>
      ana.as.mutation(api.contentFlags.flag, {
        targetType: 'waterbody',
        targetId: waterBodyId,
        reason,
      });
    const other = await say('other');
    const access = await say('no_public_access');
    expect(access).not.toBe(other);
    expect(await say('no_public_access')).toBe(access);
    expect(await t.query(api.waterBodies.pendingAccessReportCount, { waterBodyId })).toBe(1);
    expect(await ana.as.query(api.contentFlags.myAccessFlags, {})).toEqual([waterBodyId]);
  });

  test('somebody else’s picture is a reason for a photo, and for nothing else', async () => {
    const { t, author, ana, mod, flag } = await world();
    const photoId = await t.run((ctx) =>
      ctx.db.insert('photos', {
        uploaderId: author.id,
        storageId: 's1',
        thumbStorageId: 's2',
        placeOnMap: false,
        moderationStatus: 'visible',
        createdAt: 1,
      }),
    );
    const id = await ana.as.mutation(api.contentFlags.flag, {
      targetType: 'photo',
      targetId: photoId,
      reason: 'not_their_photo',
      note: 'I took this one.',
    });
    // The staff's side has it: an ordinary content flag, on its photo, with its reason.
    expect(await itemOf(t, id)).toMatchObject({ lane: 'contentFlags', status: 'open' });
    const { rows } = await mod.as.query(api.inbox.listPage, { lane: 'contentFlags', pageSize: 10 });
    expect(rows).toMatchObject([
      { kind: 'flag', reasons: ['not_their_photo'], target: { targetType: 'photo' } },
    ]);
    expect(await staffEmails(t)).toEqual([]);
    await expect(flag(ana, 'not_their_photo')).rejects.toThrow(ONLY_A_PHOTO);
    expect(await flags(t)).toHaveLength(1);
  });

  test('a photo flagged as dangerously false tells staff its lake and whose it is, wherever it was put', async () => {
    const { t, author, ana, waterBodyId, reportId } = await world();
    const photo = (reportOf?: Id<'reports'>) =>
      t.run((ctx) =>
        ctx.db.insert('photos', {
          uploaderId: author.id,
          storageId: 's1',
          thumbStorageId: 's2',
          placeOnMap: false,
          moderationStatus: 'visible',
          createdAt: 1,
          ...(reportOf === undefined ? {} : { reportId: reportOf }),
        }),
      );
    const onReport = await photo(reportId);
    const atLaunch = await photo();
    const atLot = await photo();
    const onHazard = await photo();
    const nowhere = await photo();
    await t.run(async (ctx) => {
      const putInId = await ctx.db.insert('putIns', {
        waterBodyId,
        coord: { lat: 0.5, lng: 0.5 },
        source: 'official',
        status: 'visible',
        createdAt: 1,
      });
      await ctx.db.insert('accessPhotos', {
        targetType: 'put_in',
        putInId,
        photoId: atLaunch,
        uploaderId: author.id,
        createdAt: 1,
      });
      await ctx.db.insert('accessPhotos', {
        targetType: 'parking_area',
        photoId: atLot,
        uploaderId: author.id,
        createdAt: 1,
      });
      await ctx.db.insert('hazards', {
        waterBodyId,
        createdByUserId: author.id,
        type: 'open_water',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [0.5, 0.5] },
        bbox: { minLat: 0.5, minLng: 0.5, maxLat: 0.5, maxLng: 0.5 },
        firstReportedAt: 2,
        lastConfirmedAt: 2,
        confirmCount: 0,
        goneCount: 0,
        status: 'active',
        photoIds: [onHazard],
        moderationStatus: 'visible',
        createdAt: 2,
      } as never);
    });
    for (const targetId of [onReport, atLaunch, atLot, onHazard, nowhere]) {
      await ana.as.mutation(api.contentFlags.flag, {
        targetType: 'photo',
        targetId,
        reason: 'unsafe_false_report',
      });
    }
    const sent = await staffEmails(t);
    const said = sent.map(({ hud }) => JSON.stringify(hud));
    for (const at of [0, 1, 3]) expect(said[at]).toContain('A photo · Pond');
    for (const at of [2, 4]) expect(said[at]).toContain('"A photo"');
    for (const words of said) expect(words).toContain('author Test-Person');
  });

  test('an automatic flag that names them never stands in for one they file', async () => {
    const { t, ana, reportId, flag } = await world();
    await t.run((ctx) =>
      ctx.db.insert('contentFlags', {
        flaggerId: ana.id,
        targetType: 'report',
        targetId: reportId,
        reason: 'spam',
        status: 'open',
        origin: 'auto',
        createdAt: Date.now(),
      }),
    );
    expect(await row(t, await flag(ana, 'spam'))).toMatchObject({ origin: 'user' });
  });

  test('the most one person can have open on one thing is one a reason', async () => {
    const { t, ana, flag } = await world();
    for (let round = 0; round < 2; round++) {
      for (const reason of FLAG_REASONS) {
        // `no_public_access` is refused on a report; the system's own reason never comes from a person.
        await flag(ana, reason).catch(() => undefined);
      }
    }
    const mine = await flags(t);
    expect(mine.length).toBeGreaterThan(3);
    expect(new Set(mine.map((f) => f.reason)).size).toBe(mine.length);
    expect(mine.length).toBeLessThanOrEqual(PERSON_OPEN_FLAGS_MAX);
  });
});

describe('the same reason again is the same flag', () => {
  test('no second flag, no second email, and new words reach the note a moderator reads', async () => {
    const { t, ana, flag } = await world();
    const first = await flag(ana, 'unsafe_false_report', 'Thin by the dam.');
    expect(await flag(ana, 'unsafe_false_report')).toBe(first);
    expect(await flag(ana, 'unsafe_false_report', 'Thin by the dam.')).toBe(first);
    expect((await row(t, first))?.note).toBe('Thin by the dam.');
    expect(await flag(ana, 'unsafe_false_report', 'I went through there.')).toBe(first);
    expect((await row(t, first))?.note).toBe('Thin by the dam.\n\nI went through there.');
    expect(await flags(t)).toHaveLength(1);
    expect(await staffEmails(t)).toHaveLength(1);
    expect((await itemOf(t, first)).memberCount).toBe(1);
  });

  test('words that don’t fit are refused with the room there is, and the note is as it was', async () => {
    const { t, ana, flag } = await world();
    const held = 'n'.repeat(FLAG_NOTE_MAX_CHARS - 12);
    const id = await flag(ana, 'spam', held);
    const refused = addToFlagNote(held, 'x'.repeat(11));
    await expect(flag(ana, 'spam', 'x'.repeat(11))).rejects.toThrow(
      refused.kind === 'full' ? refused.message : 'it fits',
    );
    expect((await row(t, id))?.note).toBe(held);
  });

  test('the daily limit counts another reason, and never a repeat', async () => {
    const { t, ana, flag } = await world();
    await flag(ana, 'spam');
    const used = async () =>
      (await t.run((ctx) => ctx.db.query('personLimits').collect())).find(
        (r) => r.profileId === ana.id && r.action === 'flag',
      )?.stamps.length;
    expect(await used()).toBe(1);
    await flag(ana, 'spam', 'More about it.');
    expect(await used()).toBe(1);
    await flag(ana, 'harassment');
    expect(await used()).toBe(2);
    expect(LIMITS.flag.max).toBeGreaterThan(PERSON_OPEN_FLAGS_MAX);
  });
});

describe('a decision, and its undo', () => {
  test('a dismissal of both tells her once, and its undo opens both again', async () => {
    const { t, ana, mod, flag } = await world();
    const ids = [await flag(ana, 'spam'), await flag(ana, 'harassment')];
    const out = await mod.as.mutation(api.inboxWrites.dismissFlags, {
      itemId: (await itemOf(t, ids[0] as FlagId))._id,
    });
    expect(await statuses(t, ids)).toEqual(['dismissed', 'dismissed']);
    expect(await queued(t)).toHaveLength(1);
    await mod.as.mutation(api.undo.run, { actionId: out.actionId, reason: 'Undone' });
    expect(await statuses(t, ids)).toEqual(['open', 'open']);
    expect(await itemOf(t, ids[0] as FlagId)).toMatchObject({
      status: 'open',
      memberCount: 2,
      filers: 1,
    });
    // Taken back before it went, so there's nothing to tell.
    expect(await settle(t)).toEqual([]);
  });

  test('filed again since for another reason, a dismissed flag still opens; for the same one, it doesn’t', async () => {
    const { t, ana, mod, flag } = await world();
    const spam = await flag(ana, 'spam');
    const first = await mod.as.mutation(api.inboxWrites.dismissFlags, {
      itemId: (await itemOf(t, spam))._id,
    });
    await flag(ana, 'harassment');
    await mod.as.mutation(api.undo.run, { actionId: first.actionId, reason: 'Undone' });
    expect(await statuses(t, [spam])).toEqual(['open']);

    const second = await mod.as.mutation(api.moderation.resolveFlag, {
      flagId: spam,
      resolution: 'dismissed',
      reason: 'Not spam',
    });
    expect(second).toBeDefined();
    const decision = await t.run(async (ctx) =>
      (await ctx.db.query('moderationActions').collect()).filter((a) => a.targetId === spam).at(-1),
    );
    await flag(ana, 'spam');
    await expect(
      mod.as.mutation(api.undo.run, {
        actionId: decision?._id as Id<'moderationActions'>,
        reason: 'Undone',
      }),
    ).rejects.toThrow('The same person has flagged this again since');
  });

  test('a takedown closes hers in every lane, and she hears of it once', async () => {
    const { t, ana, ben, mod, flag } = await world();
    const ids = [
      await flag(ana, 'spam'),
      await flag(ana, 'unsafe_false_report'),
      await flag(ben, 'spam'),
    ];
    await mod.as.mutation(api.inboxWrites.takeDown, {
      itemId: (await itemOf(t, ids[1] as FlagId))._id,
      status: 'hidden',
      reason: 'Not true',
    });
    expect(await statuses(t, ids)).toEqual(['actioned', 'actioned', 'actioned']);
    const told = await settle(t);
    expect(told.map((n) => [n.userId, n.type])).toEqual([
      [ana.id, 'content_flag_resolved'],
      [ben.id, 'content_flag_resolved'],
    ]);
  });

  test.each([
    ['acted on, then dismissed', ['actioned', 'dismissed']],
    ['dismissed, then acted on', ['dismissed', 'actioned']],
  ] as const)(
    'decided apart inside a minute (%s): one notice, that something was done',
    async (_, order) => {
      const { t, ana, mod, flag } = await world();
      const ids = [await flag(ana, 'spam'), await flag(ana, 'unsafe_false_report')];
      for (const [i, resolution] of order.entries()) {
        await mod.as.mutation(api.moderation.resolveFlag, {
          flagId: ids[i] as FlagId,
          resolution,
          reason: 'Looked at it',
        });
      }
      const told = await settle(t);
      expect(told.map((n) => n.payload)).toMatchObject([
        { kind: 'flag_resolved', resolution: 'actioned' },
      ]);
    },
  );

  test.each(['before', 'after'] as const)(
    'one decision undone %s the other is made: she still hears about the other',
    async (when) => {
      const { t, ana, mod, flag } = await world();
      const [spam, unsafe] = [await flag(ana, 'spam'), await flag(ana, 'unsafe_false_report')];
      const decide = (flagId: FlagId, resolution: 'actioned' | 'dismissed') =>
        mod.as.mutation(api.moderation.resolveFlag, { flagId, resolution, reason: 'Looked at it' });
      const undoSpam = async () => {
        const decision = await t.run(async (ctx) =>
          (await ctx.db.query('moderationActions').collect()).find((a) => a.targetId === spam),
        );
        await mod.as.mutation(api.undo.run, {
          actionId: decision?._id as Id<'moderationActions'>,
          reason: 'Undone',
        });
      };
      await decide(spam, 'actioned');
      if (when === 'before') await undoSpam();
      await decide(unsafe, 'dismissed');
      if (when === 'after') await undoSpam();
      expect(await statuses(t, [spam, unsafe])).toEqual(['open', 'dismissed']);
      const told = await settle(t);
      expect(told.map((n) => n.payload)).toMatchObject([
        { kind: 'flag_resolved', flagId: unsafe, resolution: 'dismissed' },
      ]);
    },
  );
});

describe('what else one person’s flags hold', () => {
  test('taking one back leaves the other open, and what was deleted stays held for it', async () => {
    const { t, author, ana, reportId } = await world();
    const commentId = await author.as.mutation(api.comments.create, { reportId, body: 'Rude.' });
    const say = (reason: Reason) =>
      ana.as.mutation(api.contentFlags.flag, {
        targetType: 'comment',
        targetId: commentId,
        reason,
      });
    const [spam, rude] = [await say('spam'), await say('harassment')];
    await author.as.mutation(api.comments.remove, { commentId });
    const eraseAt = async () => (await t.run((ctx) => ctx.db.get(commentId)))?.eraseAt;
    expect(await eraseAt()).toBeUndefined();
    await ana.as.mutation(api.contentFlags.retract, { flagId: spam });
    expect(await statuses(t, [spam, rude])).toEqual(['retracted', 'open']);
    expect(await eraseAt()).toBeUndefined();
    await ana.as.mutation(api.contentFlags.retract, { flagId: rude });
    expect(await eraseAt()).toBeTypeOf('number');
  });

  test('a merge moves what she said only of the lake merged away, and leaves what’s said already', async () => {
    const { t, ana, mod } = await world();
    const [kept, gone] = [await lake(t, 'Kept'), await lake(t, 'Gone')];
    const say = (targetId: string, reason: Reason) =>
      ana.as.mutation(api.contentFlags.flag, { targetType: 'waterbody', targetId, reason });
    await say(kept, 'other');
    const same = await say(gone, 'other');
    const access = await say(gone, 'no_public_access');
    await t.run(async (ctx) => {
      await mergeBodyInto(ctx, {
        survivor: (await ctx.db.get(kept)) as Doc<'waterBodies'>,
        loser: (await ctx.db.get(gone)) as Doc<'waterBodies'>,
        actorId: mod.id,
        reason: 'One lake',
      });
    });
    expect((await row(t, access))?.targetId).toBe(kept);
    expect((await row(t, same))?.targetId).toBe(gone);
    expect(await t.query(api.waterBodies.pendingAccessReportCount, { waterBodyId: kept })).toBe(1);
  });
});

describe('what one person has flagged, said back to them', () => {
  const on = (who: Person, targetId: string) =>
    who.as.query(api.contentFlags.mine, { targetType: 'report', targetId });

  test('each reason, when, and their words; whether staff were emailed; and nobody else’s', async () => {
    const { t, ana, ben, reportId, flag } = await world();
    expect(await on(ana, reportId)).toEqual([]);
    const spam = await flag(ana, 'spam');
    const unsafe = await flag(ana, 'unsafe_false_report', ' Thin by the dam. ');
    await flag(ben, 'harassment', 'Rude.');
    expect(await on(ana, reportId)).toEqual([
      {
        flagId: spam,
        reason: 'spam',
        sentAt: expect.any(Number),
        canTakeBack: true,
        emailedStaff: false,
      },
      {
        flagId: unsafe,
        reason: 'unsafe_false_report',
        note: 'Thin by the dam.',
        sentAt: expect.any(Number),
        canTakeBack: true,
        emailedStaff: true,
      },
    ]);
    expect(
      await t.query(api.contentFlags.mine, { targetType: 'report', targetId: reportId }),
    ).toEqual([]);
    expect(await on(ana, 'nothing')).toEqual([]);
  });

  test('one taken back goes, and can be sent again; one decided goes, and says it’s too late', async () => {
    const { t, ana, mod, reportId, flag } = await world();
    const spam = await flag(ana, 'spam');
    const rude = await flag(ana, 'harassment');
    await ana.as.mutation(api.contentFlags.retract, { flagId: spam });
    expect((await on(ana, reportId)).map((f) => f.flagId)).toEqual([rude]);
    const again = await flag(ana, 'spam', 'It is, after all.');
    expect((await on(ana, reportId)).map((f) => f.flagId)).toEqual([rude, again]);
    await mod.as.mutation(api.inboxWrites.dismissFlags, {
      itemId: (await itemOf(t, rude))._id,
    });
    expect(await on(ana, reportId)).toEqual([]);
    await expect(ana.as.mutation(api.contentFlags.retract, { flagId: rude })).rejects.toThrow(
      RETRACT_REFUSALS.decided,
    );
  });

  test('an automatic flag that names them isn’t theirs', async () => {
    const { t, ana, reportId } = await world();
    await t.run((ctx) =>
      ctx.db.insert('contentFlags', {
        flaggerId: ana.id,
        targetType: 'report',
        targetId: reportId,
        reason: 'unsafe_false_report',
        status: 'open',
        origin: 'auto',
        createdAt: 1,
      }),
    );
    expect(await on(ana, reportId)).toEqual([]);
  });

  test('a lake’s own row hears that an ask of it was taken back, as it heard it was made', async () => {
    const { t, ana, waterBodyId } = await world();
    const queue = () => t.run((ctx) => ctx.db.query('bodyLibraryQueue').collect());
    const flagId = await ana.as.mutation(api.contentFlags.flag, {
      targetType: 'waterbody',
      targetId: waterBodyId,
      reason: 'no_public_access',
    });
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('bodyLibraryQueue').collect()) {
        await ctx.db.delete(row._id);
      }
    });
    await ana.as.mutation(api.contentFlags.retract, { flagId });
    expect((await queue()).map((r) => r.waterBodyId)).toEqual([waterBodyId]);
  });
});
