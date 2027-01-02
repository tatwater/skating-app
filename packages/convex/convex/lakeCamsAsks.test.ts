/**
 * **What people ask about a camera** (B10): a flag on one, and an owner's "it's my camera". Who may,
 * what's refused and in which words, the limits both share with every other flag and ticket, where an
 * owner's address is kept (the ticket) and where it never is (the camera), and that each goes when it
 * should: a lake merged, a camera deleted, an account deleted.
 */

import {
  CAMERA_FLAG_REASONS,
  FLAG_NOTE_MAX_CHARS,
  LIMITS,
  MAX_CAMERA_ASK_CHARS,
  MAX_CAMERA_NAME_CHARS,
  MAX_SUPPORT_BODY_LENGTH,
  SUPPORT_REFUSAL_MESSAGES,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  CAMERA_NOT_OFF,
  FLAGGING_RESTRICTED,
  NOT_A_REASON_FOR_IT,
  NOTHING_TO_FLAG,
} from './contentFlags';
import { CAMERA_ALREADY_GONE } from './lakeCamsAsks';
import { bodiesOfTarget } from './lib/bodyLibrary';
import { CAMERA_REASONS } from './lib/enums';
import { FLAGS_PER_PAGE } from './lib/inboxFlags';
import { fileMember, ticketSource } from './lib/inboxItems';
import { NOT_A_CHOICE_REFUSAL } from './lib/inboxRules';
import { deleteCamera } from './lib/lakeCams/rows';
import { syncMapRowOfBody } from './lib/mapRows';
import { SETTLE_MS } from './lib/notificationQueue';
import { ROW_MAX, type RowKind } from './lib/readBudget';
import { NOT_AN_ADDRESS, OUR_OWN_ADDRESS } from './lib/supportFiling';
import { eraseTicketsOf, exportTicketsOf, replyAddressOf } from './lib/supportThread';
import { undoHandlers } from './lib/undoHandlers';
import type { UndoRead } from './lib/undoTypes';
import schema from './schema';
import { OWNER_NAMED_CAMERA } from './support';
import { mergeBodyInto } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const NOW = Date.UTC(2027, 0, 1, 17);
const HOUR = 3_600_000;
type T = ReturnType<typeof harness>;
const harness = () => convexTest(schema, modules);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW });
  vi.stubEnv('SUPPORT_INBOUND_EMAIL', 'support@example.test');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function person(t: T, subject: string, extra: Partial<Doc<'profiles'>> = {}) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Test-Person`,
      username: subject,
      email: `${subject}@example.org`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: {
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
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: NOW,
      ...extra,
    }),
  );
  return { id, subject, as: t.withIdentity({ subject }) };
}

const lake = (t: T, name = 'Lake Morey') =>
  t.run(async (ctx) => {
    const id = await ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond',
      source: 'osm',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [-73.1, 44.4],
            [-72.9, 44.4],
            [-72.9, 44.6],
            [-73.1, 44.6],
            [-73.1, 44.4],
          ],
        ],
      },
      bbox: { minLat: 44.4, minLng: -73.1, maxLat: 44.6, maxLng: -72.9 },
      centroid: { lat: 44.5, lng: -73 },
      dedupStatus: 'clean',
      createdAt: NOW,
    });
    await syncMapRowOfBody(ctx, (await ctx.db.get(id)) as Doc<'waterBodies'>);
    return id;
  });

type Row = Omit<Doc<'lakeCams'>, '_id' | '_creationTime'>;
const addCamera = (t: T, waterBodyId: Id<'waterBodies'>, extra: Partial<Row> = {}) =>
  t.run((ctx) =>
    ctx.db.insert('lakeCams', {
      waterBodyId,
      name: 'The resort',
      source: { kind: 'still', from: 'address', url: 'https://resort.example/cam.jpg' },
      pageUrl: 'https://resort.example/webcam',
      permission: { basis: 'none_found_against', lookedAt: NOW },
      createdAt: NOW,
      updatedAt: NOW,
      ...extra,
    }),
  );

async function world() {
  const t = harness();
  const waterBodyId = await lake(t);
  const cameraId = await addCamera(t, waterBodyId);
  const ana = await person(t, 'ana');
  const admin = await person(t, 'admin', { role: 'admin' });
  const row = <K extends 'contentFlags' | 'supportTickets' | 'lakeCams'>(id: Id<K>) =>
    t.run((ctx) => ctx.db.get(id));
  const mine = (
    extra: Partial<{ message: string; wants: 'link_only' | 'nothing'; replyTo: string }> = {},
  ) =>
    ana.as.mutation(api.lakeCamsAsks.itsMyCamera, {
      cameraId,
      message: '',
      wants: 'link_only',
      ...extra,
    });
  return { t, waterBodyId, cameraId, ana, admin, row, mine };
}

const HIDE: Partial<Row> = { hidden: { reason: 'gone_for_good', at: NOW } };
const REFUSED: Partial<Row> = { ownerNo: { how: 'asked', at: NOW } };

describe('a flag on a camera', () => {
  test('its reasons are core’s, less the owner’s ask, which is never a flag', async () => {
    expect([...CAMERA_REASONS]).toEqual(CAMERA_FLAG_REASONS.filter((r) => r !== 'my_camera'));
    const { ana, cameraId } = await world();
    await expect(
      ana.as.mutation(api.lakeCamsAsks.flag, { cameraId, reason: 'my_camera' as never }),
    ).rejects.toThrow();
  });

  describe('“It’s back”', () => {
    const LINK: Partial<Row> = { source: { kind: 'link' } };
    const OFF: Partial<Row> = { saidOff: { at: NOW } };

    test('only of one that’s off and that we don’t check', async () => {
      const { t, ana, waterBodyId, cameraId } = await world();
      const back = (id: Id<'lakeCams'>) =>
        ana.as.mutation(api.lakeCamsAsks.flag, { cameraId: id, reason: 'its_back' });
      // One we check, off or not, comes back by itself.
      await expect(back(cameraId)).rejects.toThrow(CAMERA_NOT_OFF);
      const upLink = await addCamera(t, waterBodyId, LINK);
      await expect(back(upLink)).rejects.toThrow(CAMERA_NOT_OFF);
      // By the door every flag uses, too.
      await expect(
        ana.as.mutation(api.contentFlags.flag, {
          targetType: 'lakeCam',
          targetId: upLink,
          reason: 'its_back',
        }),
      ).rejects.toThrow(CAMERA_NOT_OFF);
      await expect(
        back(await addCamera(t, waterBodyId, { ...LINK, ...OFF, ...HIDE })),
      ).rejects.toThrow('isn’t');
      // Taken down to its link, and then said to be off: nobody checks that one either.
      await back(await addCamera(t, waterBodyId, { ...REFUSED, ...OFF }));
      await back(await addCamera(t, waterBodyId, { ...LINK, ...OFF }));
      // A stream we have no words for never shows, and we never look.
      await back(
        await addCamera(t, waterBodyId, {
          source: { kind: 'youtube', channelId: `UC${'a'.repeat(22)}`, matchWords: [] },
        }),
      );
    });

    test('goes to the Inbox once, changes nothing for skaters, and isn’t trouble', async () => {
      const { t, ana, admin, waterBodyId, row } = await world();
      const cameraId = await addCamera(t, waterBodyId, { ...LINK, ...OFF });
      const back = () => ana.as.mutation(api.lakeCamsAsks.flag, { cameraId, reason: 'its_back' });
      const flagId = await back();
      expect(await back()).toBe(flagId);
      const { rows } = await admin.as.query(api.inbox.listPage, {
        lane: 'contentFlags',
        pageSize: 10,
      });
      expect(rows).toMatchObject([{ kind: 'flag', reasons: ['its_back'], memberCount: 1 }]);
      const seen = async () =>
        (await ana.as.query(api.lakeCams.listForBody, { waterBodyId })).cams.find(
          (c) => c._id === cameraId,
        )?.shows.as;
      expect(await seen()).toBe('off');
      const staffs = async () =>
        (await admin.as.query(api.lakeCamsStaff.list, { filter: 'all' })).cams.find(
          (c) => c._id === cameraId,
        );
      expect(await staffs()).toMatchObject({ openFlags: 0, saysBack: true, needsALook: false });
      // With a complaint beside it, the complaint is what counts, and is an item of its own.
      const wrong = await ana.as.mutation(api.lakeCamsAsks.flag, {
        cameraId,
        reason: 'wrong_place',
      });
      expect(await admin.as.query(api.lakeCamsAsks.openFlag, { cameraId })).toBe(wrong);
      expect(await staffs()).toMatchObject({ openFlags: 1, saysBack: true, needsALook: true });
      // Staff turn it on, and close it like any other.
      await admin.as.mutation(api.lakeCamsStaff.sayOn, { cameraId });
      expect(await seen()).toBe('link');
      expect(await staffs()).toMatchObject({ saysBack: false });
      const { item } = await admin.as.query(api.inbox.item, { ref: `flag:${flagId}` });
      const { itemId } = item as { itemId: Id<'inboxItems'> };
      await admin.as.mutation(api.inboxWrites.fixedFlags, { itemId });
      expect(await row(flagId)).toMatchObject({ status: 'actioned' });
      expect(await row(wrong)).toMatchObject({ status: 'open' });
    });

    test('dismissed, they hear it’s still off, and never that it was “left up”', async () => {
      const { t, ana, admin, waterBodyId } = await world();
      const cameraId = await addCamera(t, waterBodyId, { ...LINK, ...OFF });
      const flagId = await ana.as.mutation(api.lakeCamsAsks.flag, { cameraId, reason: 'its_back' });
      const { item } = await admin.as.query(api.inbox.item, { ref: `flag:${flagId}` });
      const { itemId } = item as { itemId: Id<'inboxItems'> };
      await admin.as.mutation(api.inboxWrites.dismissFlags, { itemId });
      vi.setSystemTime(NOW + SETTLE_MS + 1);
      await t.mutation(internal.notifications.flushNotificationQueue, {});
      const sent = await t.run((ctx) => ctx.db.query('notifications').collect());
      expect(sent).toMatchObject([
        { userId: ana.id, payload: { resolution: 'dismissed', stillOff: true } },
      ]);
    });
  });

  test('is a flag like any other: nobody’s content, in the Inbox with its lake, dismissed there', async () => {
    const { t, ana, admin, cameraId, waterBodyId, row } = await world();
    const flagId = await ana.as.mutation(api.lakeCamsAsks.flag, {
      cameraId,
      reason: 'shows_a_home',
      note: 'That’s a porch.',
    });
    expect(await row(flagId)).toMatchObject({
      targetType: 'lakeCam',
      targetId: cameraId,
      reason: 'shows_a_home',
      note: 'That’s a porch.',
      subjectUserId: null,
      status: 'open',
    });
    // Filed under its lake, as a flag on anything else there is.
    const items = await t.run((ctx) => ctx.db.query('inboxItems').collect());
    expect(items).toMatchObject([{ waterBodyId }]);
    // Somebody's home goes ahead of everything else staff are asked; any other reason waits its turn.
    await ana.as.mutation(api.lakeCamsAsks.flag, { cameraId, reason: 'wrong_place' });
    for (const [lane, reason] of [
      ['safety', 'shows_a_home'],
      ['contentFlags', 'wrong_place'],
    ] as const) {
      const { rows } = await admin.as.query(api.inbox.listPage, { lane, pageSize: 10 });
      expect(rows).toMatchObject([{ kind: 'flag', reasons: [reason], memberCount: 1 }]);
    }
    const { item } = await admin.as.query(api.inbox.item, { ref: `flag:${flagId}` });
    expect(item).toMatchObject({
      target: {
        targetType: 'lakeCam',
        exists: true,
        summary: 'The resort',
        camera: { cameraId, name: 'The resort', body: { waterBodyId, name: 'Lake Morey' } },
      },
      can: { dismiss: null },
    });
    // No content of a skater's to hide, so nothing to hide it with.
    expect(Object.keys((item as { can: object }).can)).toEqual(['dismiss', 'fixed']);
    // The camera gone meanwhile, the question stays readable.
    await t.run((ctx) => deleteCamera(ctx, cameraId, admin.id, NOW));
    const after = await admin.as.query(api.inbox.item, { ref: `flag:${flagId}` });
    expect(after.item).toMatchObject({ target: { targetType: 'lakeCam', exists: false } });
  });

  test('put right, its flags close as handled, and one undo opens them again', async () => {
    const { t, ana, admin, cameraId, row } = await world();
    const say = (who: typeof ana) =>
      who.as.mutation(api.lakeCamsAsks.flag, { cameraId, reason: 'points_another_way' });
    const flags = [await say(ana), await say(await person(t, 'ben'))];
    const other = await ana.as.mutation(api.lakeCamsAsks.flag, {
      cameraId,
      reason: 'shows_a_home',
    });
    const itemId = async (id: Id<'contentFlags'>) => {
      const { item } = await admin.as.query(api.inbox.item, { ref: `flag:${id}` });
      return (item as { itemId: Id<'inboxItems'> }).itemId;
    };
    const pressed = { itemId: await itemId(flags[0] as Id<'contentFlags'>) };
    await expect(ana.as.mutation(api.inboxWrites.fixedFlags, pressed)).rejects.toThrow(
      'Requires moderator role',
    );
    const done = await admin.as.mutation(api.inboxWrites.fixedFlags, pressed);
    expect(done).toMatchObject({ flagsClosed: 2, undoable: true });
    for (const id of flags) expect(await row(id)).toMatchObject({ status: 'actioned' });
    const after = await admin.as.query(api.inbox.item, { ref: `flag:${flags[0]}` });
    expect(after.item).toMatchObject({ decided: { decision: 'actioned', byMe: true } });
    // The home is another question, and nobody has answered it.
    expect(await row(other)).toMatchObject({ status: 'open' });
    await expect(admin.as.mutation(api.inboxWrites.fixedFlags, pressed)).rejects.toThrow(
      'This has already been decided.',
    );
    await admin.as.mutation(api.undo.run, { actionId: done.actionId });
    for (const id of flags) expect(await row(id)).toMatchObject({ status: 'open' });
  });

  describe('with more flags on it than close at once', () => {
    const MANY = FLAGS_PER_PAGE + 5;
    async function flaggedByMany() {
      const w = await world();
      const flags: Id<'contentFlags'>[] = [];
      for (let i = 0; i < MANY; i++) {
        const who = await person(w.t, `skater${i}`);
        flags.push(
          await who.as.mutation(api.lakeCamsAsks.flag, {
            cameraId: w.cameraId,
            reason: 'points_another_way',
          }),
        );
      }
      return {
        ...w,
        flags,
        /** Lets the pages behind a press run, short of the look at whether they did. */
        behind: async () => {
          for (let s = 0; s < 30; s++) {
            vi.advanceTimersByTime(1000);
            await w.t.finishInProgressScheduledFunctions();
          }
        },
        statuses: async () =>
          (await Promise.all(flags.map((id) => w.row(id)))).map((f) => f?.status),
      };
    }

    test('put right, every one of them closes as handled; undone they open, and undone again they close', async () => {
      const { t, admin, flags, behind, statuses } = await flaggedByMany();
      const { item } = await admin.as.query(api.inbox.item, { ref: `flag:${flags[0]}` });
      const { itemId } = item as { itemId: Id<'inboxItems'> };
      const done = await admin.as.mutation(api.inboxWrites.fixedFlags, { itemId });
      expect(done).toMatchObject({ flagsClosed: MANY, undoable: true });
      await behind();
      expect(await statuses()).toEqual(Array(MANY).fill('actioned'));
      await admin.as.mutation(api.undo.run, { actionId: done.actionId });
      await behind();
      expect(await statuses()).toEqual(Array(MANY).fill('open'));
      const undone = await t.run((ctx) =>
        ctx.db
          .query('moderationActions')
          .withIndex('by_undoes', (q) => q.eq('undoesActionId', done.actionId))
          .first(),
      );
      await admin.as.mutation(api.undo.run, {
        actionId: undone?._id as Id<'moderationActions'>,
        reason: 'Right the first time',
      });
      await behind();
      expect(await statuses()).toEqual(Array(MANY).fill('actioned'));
    });

    test('removed, the rest close behind it, with the camera already gone', async () => {
      const { t, admin, cameraId, flags, behind, statuses, row } = await flaggedByMany();
      await t.run((ctx) => deleteCamera(ctx, cameraId, admin.id, NOW));
      expect(await row(cameraId)).toBeNull();
      await behind();
      expect(await statuses()).toEqual(Array(MANY).fill('actioned'));
      const { item } = await admin.as.query(api.inbox.item, { ref: `flag:${flags[0]}` });
      expect(item).toMatchObject({ decided: { decision: 'removed', byMe: true } });
    });
  });

  test('a home counts as safety wherever flags are counted, and is the one staff are led to first', async () => {
    const { ana, admin, cameraId } = await world();
    const first = () => admin.as.query(api.lakeCamsAsks.openFlag, { cameraId });
    expect(await first()).toBeNull();
    const say = (reason: 'wrong_place' | 'shows_a_home') =>
      ana.as.mutation(api.lakeCamsAsks.flag, { cameraId, reason });
    const place = await say('wrong_place');
    expect(await first()).toBe(place);
    vi.setSystemTime(NOW + HOUR);
    const home = await say('shows_a_home');
    expect(await first()).toBe(home);
    await expect(ana.as.query(api.lakeCamsAsks.openFlag, { cameraId })).rejects.toThrow();
    const queue = await admin.as.query(api.moderation.listFlags, {});
    expect(queue.priority.map((f) => f.reason)).toEqual(['shows_a_home']);
    expect(queue.standard.map((f) => f.reason)).toEqual(['wrong_place']);
    const { keepingUp } = await admin.as.query(api.metrics.keepingUp, {});
    expect(keepingUp.openFlags).toEqual({ total: 2, safety: 1 });
  });

  test('what’s decided on a camera’s flag is in its lake’s History', async () => {
    const { t, ana, cameraId, waterBodyId } = await world();
    const flagId = await ana.as.mutation(api.lakeCamsAsks.flag, {
      cameraId,
      reason: 'wrong_place',
    });
    const bodies = () =>
      t.run(async (ctx) => (await bodiesOfTarget(ctx, 'contentFlag', flagId as string)).bodies);
    expect(await bodies()).toEqual([waterBodyId]);
  });

  test('only a camera’s flags are closed as fixed', async () => {
    const { t, ana, admin, waterBodyId } = await world();
    const flagId = await ana.as.mutation(api.contentFlags.flag, {
      targetType: 'waterbody',
      targetId: waterBodyId,
      reason: 'other',
    });
    const { item } = await admin.as.query(api.inbox.item, { ref: `flag:${flagId}` });
    const { itemId, can } = item as { itemId: Id<'inboxItems'>; can: object };
    expect(Object.keys(can)).toEqual(['dismiss']);
    await expect(admin.as.mutation(api.inboxWrites.fixedFlags, { itemId })).rejects.toThrow(
      NOT_A_CHOICE_REFUSAL,
    );
    expect(await t.run((ctx) => ctx.db.get(flagId))).toMatchObject({ status: 'open' });
  });

  test('a camera staff remove closes every flag on it as handled, for good; an owner’s ask stays open', async () => {
    const { t, ana, admin, waterBodyId, cameraId, row, mine } = await world();
    const say = (who: typeof ana, id: Id<'lakeCams'>, reason: 'wrong_place' | 'shows_a_home') =>
      who.as.mutation(api.lakeCamsAsks.flag, { cameraId: id, reason });
    const flags = [
      await say(ana, cameraId, 'wrong_place'),
      await say(ana, cameraId, 'shows_a_home'),
      // The remover's own too: nobody is left with one that points at nothing.
      await say(admin, cameraId, 'wrong_place'),
    ];
    const beside = await say(ana, await addCamera(t, waterBodyId), 'wrong_place');
    const ticket = await mine();
    await t.run((ctx) => deleteCamera(ctx, cameraId, admin.id, NOW));
    for (const id of flags)
      expect(await row(id)).toMatchObject({ status: 'actioned', resolvedByUserId: admin.id });
    expect((await row(beside))?.status).toBe('open');
    const { item } = await admin.as.query(api.inbox.item, { ref: `flag:${flags[1]}` });
    expect(item).toMatchObject({ decided: { decision: 'removed', byMe: true } });
    const open = await t.run((ctx) =>
      ctx.db
        .query('inboxItems')
        .filter((q) => q.eq(q.field('status'), 'open'))
        .collect(),
    );
    // The flag on the camera beside it, and the owner, who is waiting for an answer.
    expect(open.map((i) => i.kind).sort()).toEqual(['flag', 'ticket']);
    expect((await row(ticket))?.status).toBe('open');
    // Each says why, and nothing puts one back on a camera that isn't there.
    const rows = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .filter((q) => q.eq(q.field('action'), 'resolve_flag'))
        .collect(),
    );
    expect(rows.map((r) => r.reason)).toEqual(Array(3).fill('The camera was removed'));
    const undone = admin.as.mutation(api.undo.run, { actionId: rows[0]?._id as never });
    await expect(undone).rejects.toThrow('The camera has been removed');
  });

  test('an undo’s offer counts the camera as a camera, within what it reserved', async () => {
    const { t, ana, admin, cameraId } = await world();
    const flagId = await ana.as.mutation(api.lakeCamsAsks.flag, {
      cameraId,
      reason: 'wrong_place',
    });
    const { item } = await admin.as.query(api.inbox.item, { ref: `flag:${flagId}` });
    const { itemId } = item as { itemId: Id<'inboxItems'> };
    const { actionId } = await admin.as.mutation(api.inboxWrites.fixedFlags, { itemId });
    const { said, counted, bytes } = await t.run(async (ctx) => {
      const row = (await ctx.db.get(actionId)) as Doc<'moderationActions'>;
      const viewer = (await ctx.db.get(admin.id)) as Doc<'profiles'>;
      const handler = undoHandlers()[row.action];
      const counted: RowKind[] = [];
      const read = {
        row: async (kind: RowKind, id: Id<'contentFlags'>) => {
          counted.push(kind);
          return ctx.db.get(id);
        },
        take: async (kind: RowKind, n: number, get: () => Promise<unknown[]>) => {
          counted.push(...Array<RowKind>(n).fill(kind));
          return get();
        },
      } as unknown as UndoRead;
      const said = await handler?.refusal?.(ctx, row, read, viewer);
      return { said, counted, bytes: handler?.refusalCost?.('one', row)?.bytes ?? 0 };
    });
    expect(said).toBeNull();
    expect(counted.filter((kind) => kind === 'lakeCam')).toHaveLength(1);
    const read = counted.reduce((sum, kind) => sum + ROW_MAX[kind], 0);
    expect(read).toBeLessThanOrEqual(bytes);
  });

  test('the same reason again is the one they have, and it can be taken back', async () => {
    const { ana, cameraId, row } = await world();
    const say = (note?: string) =>
      ana.as.mutation(api.lakeCamsAsks.flag, {
        cameraId,
        reason: 'wrong_place',
        ...(note ? { note } : {}),
      });
    const first = await say('It’s by the beach');
    expect(await say('Next to the ramp')).toBe(first);
    expect((await row(first))?.note).toBe('It’s by the beach\n\nNext to the ramp');
    const sent = await ana.as.query(api.contentFlags.mine, {
      targetType: 'lakeCam',
      targetId: cameraId,
    });
    expect(sent).toMatchObject([{ flagId: first, canTakeBack: true, emailedStaff: false }]);
    await ana.as.mutation(api.contentFlags.retract, { flagId: first });
    expect((await row(first))?.status).toBe('retracted');
  });

  test('a reason goes with a camera or with the rest, never both', async () => {
    const { ana, cameraId, waterBodyId } = await world();
    const say = (
      targetType: 'lakeCam' | 'waterbody',
      targetId: string,
      reason: 'spam' | 'wrong_place',
    ) => ana.as.mutation(api.contentFlags.flag, { targetType, targetId, reason });
    await expect(say('lakeCam', cameraId, 'spam')).rejects.toThrow(NOT_A_REASON_FOR_IT);
    await expect(say('waterbody', waterBodyId, 'wrong_place')).rejects.toThrow(NOT_A_REASON_FOR_IT);
    // The other door is the same rule.
    await expect(say('lakeCam', cameraId, 'wrong_place')).resolves.toBeTruthy();
  });

  test('a camera skaters can’t see is gone to them, in one sentence; one down to its link isn’t', async () => {
    const { t, ana, admin, waterBodyId, cameraId } = await world();
    const flagged = (id: Id<'lakeCams'>) =>
      ana.as.mutation(api.lakeCamsAsks.flag, { cameraId: id, reason: 'not_this_lake' });
    await expect(flagged(await addCamera(t, waterBodyId, HIDE))).rejects.toThrow(NOTHING_TO_FLAG);
    await t.run((ctx) => deleteCamera(ctx, cameraId, admin.id, NOW));
    await expect(flagged(cameraId)).rejects.toThrow(NOTHING_TO_FLAG);
    await expect(flagged(await addCamera(t, waterBodyId, REFUSED))).resolves.toBeTruthy();
  });

  test('nobody signed out, nobody whose flagging is off, no note past the cap, and the day’s limit', async () => {
    const { t, ana, cameraId, waterBodyId } = await world();
    const args = { cameraId, reason: 'wrong_place' as const };
    await expect(t.mutation(api.lakeCamsAsks.flag, args)).rejects.toThrow('Not authenticated');
    const off = await person(t, 'off', { canFlag: false });
    await expect(off.as.mutation(api.lakeCamsAsks.flag, args)).rejects.toThrow(FLAGGING_RESTRICTED);
    await expect(
      ana.as.mutation(api.lakeCamsAsks.flag, {
        ...args,
        note: 'x'.repeat(FLAG_NOTE_MAX_CHARS + 1),
      }),
    ).rejects.toThrow('The note is');
    const most = Math.max(...Object.values(LIMITS.flag).filter((n) => typeof n === 'number'));
    let refused = false;
    for (let i = 0; i <= most && !refused; i++) {
      const id = await addCamera(t, waterBodyId);
      await ana.as
        .mutation(api.lakeCamsAsks.flag, { cameraId: id, reason: 'wrong_place' })
        .catch(() => {
          refused = true;
        });
    }
    expect(refused).toBe(true);
  }, 30_000);
});

describe('“It’s my camera”', () => {
  test('is a ticket that names the camera, in the owner’s own voice, and leaves the camera alone', async () => {
    const { t, mine, row, cameraId, ana } = await world();
    const before = await row(cameraId);
    const ticketId = await mine({
      message: '  Guests keep asking.  ',
      replyTo: 'Owner@Resort.example',
    });
    expect(await row(ticketId)).toMatchObject({
      category: 'other',
      status: 'open',
      userId: ana.id,
      clerkUserId: 'ana',
      lakeCamId: cameraId,
      replyToEmail: 'owner@resort.example',
      body: '“The resort” on Lake Morey is my camera. Please take its picture down. A link to my site is fine.\n\nGuests keep asking.',
    });
    // Their address is on the ticket and nowhere on the camera.
    expect(await row(cameraId)).toEqual(before);
    const states = await t.run((ctx) => ctx.db.query('lakeCamStates').collect());
    expect(JSON.stringify(states)).not.toContain('resort.example');
  });

  test('says what they want, for a video, for everything, and for a camera on no named lake', async () => {
    const { t, ana, waterBodyId, mine, row } = await world();
    expect((await row(await mine({ wants: 'nothing' })))?.body).toBe(
      '“The resort” on Lake Morey is my camera. Please take it off Gli completely, the link too.',
    );
    const video = await addCamera(t, waterBodyId, {
      source: { kind: 'youtube', channelId: `UC${'a'.repeat(22)}`, matchWords: [] },
    });
    const ask = { cameraId: video, message: '', wants: 'link_only' as const };
    const id = await ana.as.mutation(api.lakeCamsAsks.itsMyCamera, ask);
    expect((await row(id))?.body).toContain('Please take its video down.');
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query('waterBodyMapRows').collect()) await ctx.db.delete(r._id);
    });
    const nowhere = await ana.as.mutation(api.lakeCamsAsks.itsMyCamera, ask);
    expect((await row(nowhere))?.body).toMatch(/^“The resort” is my camera\./);
  });

  test('the longest ask of the longest name still fits a ticket; one past the cap is refused', async () => {
    const { t, ana, mine, row } = await world();
    const long = await lake(t, 'L'.repeat(200));
    const cameraId = await addCamera(t, long, { name: 'N'.repeat(MAX_CAMERA_NAME_CHARS) });
    const message = 'm'.repeat(MAX_CAMERA_ASK_CHARS);
    const id = await ana.as.mutation(api.lakeCamsAsks.itsMyCamera, {
      cameraId,
      message,
      wants: 'nothing',
    });
    const body = (await row(id))?.body ?? '';
    expect(body.endsWith(message)).toBe(true);
    expect(body.length).toBeLessThan(MAX_SUPPORT_BODY_LENGTH);
    await expect(mine({ message: `${message}m` })).rejects.toThrow('What you wrote is');
  });

  test('anybody signed in may: banned, or no profile yet. Nobody signed out, nor a leaving account', async () => {
    const { t, cameraId, row } = await world();
    const ask = { cameraId, message: '', wants: 'link_only' as const };
    await expect(t.mutation(api.lakeCamsAsks.itsMyCamera, ask)).rejects.toThrow(
      'Sign in to contact support',
    );
    const banned = await person(t, 'banned', { status: 'banned' });
    await expect(banned.as.mutation(api.lakeCamsAsks.itsMyCamera, ask)).resolves.toBeTruthy();
    const early = await t
      .withIdentity({ subject: 'early' })
      .mutation(api.lakeCamsAsks.itsMyCamera, { ...ask, replyTo: 'a@resort.example' });
    const ticket = await row(early);
    expect(ticket).toMatchObject({ clerkUserId: 'early', replyToEmail: 'a@resort.example' });
    expect(ticket?.userId).toBeUndefined();
    const leaving = await person(t, 'leaving', { status: 'deleting' });
    await expect(leaving.as.mutation(api.lakeCamsAsks.itsMyCamera, ask)).rejects.toThrow(
      'Account is not active',
    );
  });

  test('a camera already down to its link is still asked about; a deleted or hidden one is said gone', async () => {
    const { t, ana, admin, cameraId, waterBodyId } = await world();
    const ask = (id: Id<'lakeCams'>) =>
      ana.as.mutation(api.lakeCamsAsks.itsMyCamera, {
        cameraId: id,
        message: '',
        wants: 'nothing',
      });
    await expect(ask(await addCamera(t, waterBodyId, REFUSED))).resolves.toBeTruthy();
    await expect(ask(await addCamera(t, waterBodyId, HIDE))).rejects.toThrow(CAMERA_ALREADY_GONE);
    await t.run((ctx) => deleteCamera(ctx, cameraId, admin.id, NOW));
    await expect(ask(cameraId)).rejects.toThrow(CAMERA_ALREADY_GONE);
    // Refused, so nothing was filed.
    expect(await t.run((ctx) => ctx.db.query('supportTickets').collect())).toHaveLength(1);
  });

  test('the account’s own address is never copied, whatever its case; junk and ours are refused', async () => {
    const { mine, row, t } = await world();
    for (const replyTo of [undefined, '  ', ' ANA@example.org ']) {
      const id = await mine(replyTo === undefined ? {} : { replyTo });
      expect((await row(id))?.replyToEmail).toBeUndefined();
    }
    for (const replyTo of ['resort', 'The Resort <a@resort.example>', 'a@b.example, c@d.example'])
      await expect(mine({ replyTo })).rejects.toThrow(NOT_AN_ADDRESS);
    await expect(mine({ replyTo: 'support@example.test' })).rejects.toThrow(OUR_OWN_ADDRESS);
    expect(await t.run((ctx) => ctx.db.query('supportTickets').collect())).toHaveLength(3);
  });

  test('shares the five an hour with every other word to support', async () => {
    const { ana, mine } = await world();
    for (let i = 0; i < 4; i++) await mine();
    await ana.as.mutation(api.support.create, { category: 'bug', body: 'The map is blank' });
    await expect(mine()).rejects.toThrow(SUPPORT_REFUSAL_MESSAGES.support_rate_limited);
    vi.setSystemTime(NOW + 2 * HOUR);
    await expect(mine()).resolves.toBeTruthy();
  });

  test('our answer goes to the address they gave, not the account’s', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_placeholder');
    vi.stubEnv('SUPPORT_FROM_EMAIL', 'Gli Support <support@example.test>');
    const to: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        to.push(JSON.parse(String(init?.body)).to);
        return new Response(JSON.stringify({ id: 'sent' }), { status: 200 });
      }),
    );
    const { t, admin, mine, row } = await world();
    const ticketId = await mine({ replyTo: 'owner@resort.example' });
    await admin.as.mutation(api.support.reply, { ticketId, body: 'Taken down.' });
    vi.advanceTimersByTime(SETTLE_MS + 1);
    await t.finishInProgressScheduledFunctions();
    expect(to.flat()).toContain('owner@resort.example');
    expect(to.flat()).not.toContain('ana@example.org');
    const ticket = (await row(ticketId)) as Doc<'supportTickets'>;
    expect(replyAddressOf(ticket, { email: 'ana@example.org' })).toBe('owner@resort.example');
    expect(replyAddressOf({}, { email: 'ana@example.org' })).toBe('ana@example.org');
    // An emailed ticket's sender, whatever else is on the row (D430).
    expect(
      replyAddressOf(
        { origin: 'email', fromEmail: 'a@b.example', replyToEmail: 'x@y.example' },
        null,
      ),
    ).toBe('a@b.example');
  });
});

describe('a ticket’s camera, as staff work it', () => {
  const byEmail = (t: T) =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert('supportTickets', {
        category: 'other',
        body: 'We run the camera at the resort. Please take it down.',
        status: 'open',
        origin: 'email',
        fromEmail: 'desk@resort.example',
        createdAt: NOW,
      });
      await fileMember(ctx, ticketSource(id), { now: NOW });
      return id;
    });
  const read = async (who: { as: ReturnType<T['withIdentity']> }, id: Id<'supportTickets'>) => {
    const { item } = await who.as.query(api.inbox.item, { ref: `ticket:${id}` });
    const { rows } = await who.as.query(api.inbox.listPage, { lane: 'support', pageSize: 10 });
    return {
      camera: (item as { ticket: { camera: unknown } }).ticket.camera,
      chip: (rows[0] as { lakeCam: string | null }).lakeCam,
    };
  };

  test('an owner’s ask from the app arrives with its camera, and what they’d like done', async () => {
    const { admin, cameraId, mine } = await world();
    const ticketId = await mine({ wants: 'nothing' });
    expect(await read(admin, ticketId)).toEqual({
      camera: { cameraId, wants: 'nothing' },
      chip: 'owner',
    });
    // They said which one, so staff don't say otherwise.
    await expect(
      admin.as.mutation(api.support.setCamera, { ticketId, cameraId: null }),
    ).rejects.toThrow(OWNER_NAMED_CAMERA);
  });

  test('staff see the address an answer goes to, where it isn’t the account’s own', async () => {
    const { admin, mine } = await world();
    const replyTo = async (id: Id<'supportTickets'>) => {
      const { item } = await admin.as.query(api.inbox.item, { ref: `ticket:${id}` });
      return (item as unknown as { ticket: { replyTo: string | null } }).ticket.replyTo;
    };
    const asked = await mine({ replyTo: 'owner@resort.example' });
    expect(await replyTo(asked)).toBe('owner@resort.example');
    expect(await replyTo(await mine({ message: 'And the other one?' }))).toBeNull();
  });

  test('staff pick the camera for one that came by email, change it, and say there is none', async () => {
    const { t, ana, cameraId, waterBodyId } = await world();
    const mod = await person(t, 'mod', { role: 'moderator' });
    const ticketId = await byEmail(t);
    expect(await read(mod, ticketId)).toEqual({ camera: null, chip: null });
    const pick = (to: Id<'lakeCams'> | null, who = mod) =>
      who.as.mutation(api.support.setCamera, { ticketId, cameraId: to });
    await expect(pick(cameraId, ana)).rejects.toThrow('Requires moderator role');
    await pick(cameraId);
    await pick(cameraId);
    // What it's about, and no claim that whoever wrote owns it.
    expect(await read(mod, ticketId)).toEqual({
      camera: { cameraId, wants: null },
      chip: 'about',
    });
    const gone = await addCamera(t, waterBodyId, { name: 'The other one' });
    await t.run((ctx) => ctx.db.delete(gone));
    await expect(pick(gone)).rejects.toThrow('That camera has been deleted.');
    await pick(null);
    expect(await read(mod, ticketId)).toEqual({ camera: null, chip: null });
    // One line of the record for each change, saying nothing of who wrote in.
    const audit = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(audit.map((a) => [a.action, a.metadata])).toEqual([
      ['set_ticket_camera', { cameraId, reasonDefaulted: true }],
      ['set_ticket_camera', { cameraId: null, reasonDefaulted: true }],
    ]);
    expect(JSON.stringify(await t.run((ctx) => ctx.db.get(cameraId)))).not.toContain('desk@');
  });

  test('not on a conversation that’s resolved, going or gone', async () => {
    const { t, admin, cameraId } = await world();
    const ticketId = await byEmail(t);
    const pick = () => admin.as.mutation(api.support.setCamera, { ticketId, cameraId });
    await admin.as.mutation(api.support.resolve, { ticketId });
    await expect(pick()).rejects.toThrow('This has already been decided.');
    await t.run((ctx) => ctx.db.patch(ticketId, { erasingAt: NOW }));
    await expect(pick()).rejects.toThrow();
    await t.run((ctx) => ctx.db.delete(ticketId));
    await expect(pick()).rejects.toThrow();
  });

  test('a camera deleted since is still named, so staff know there was one', async () => {
    const { t, admin, cameraId, mine } = await world();
    const ticketId = await mine();
    await t.run((ctx) => deleteCamera(ctx, cameraId, admin.id, NOW));
    expect((await read(admin, ticketId)).camera).toEqual({ cameraId, wants: 'link_only' });
  });
});

describe('what happens to an ask later', () => {
  test('two lakes merge: the flag and the ticket still name the camera, now on the lake kept', async () => {
    const { t, ana, admin, cameraId, waterBodyId, mine, row } = await world();
    const flagId = await ana.as.mutation(api.lakeCamsAsks.flag, {
      cameraId,
      reason: 'wrong_place',
    });
    const ticketId = await mine();
    const kept = await lake(t, 'Lake Kept');
    await t.run(async (ctx) => {
      await mergeBodyInto(ctx, {
        survivor: (await ctx.db.get(kept)) as Doc<'waterBodies'>,
        loser: (await ctx.db.get(waterBodyId)) as Doc<'waterBodies'>,
        actorId: admin.id,
        reason: 'One lake',
      });
    });
    await t.finishInProgressScheduledFunctions();
    expect((await row(cameraId))?.waterBodyId).toBe(kept);
    expect((await row(flagId))?.targetId).toBe(cameraId);
    expect((await row(ticketId))?.lakeCamId).toBe(cameraId);
    const { item } = await admin.as.query(api.inbox.item, { ref: `flag:${flagId}` });
    expect(item).toMatchObject({ target: { camera: { body: { name: 'Lake Kept' } } } });
  });

  test('their own copy of their data says which camera and where they asked to be answered', async () => {
    const { t, ana, mine, cameraId } = await world();
    await mine({ replyTo: 'owner@resort.example' });
    await ana.as.mutation(api.support.create, { category: 'bug', body: 'The map is blank' });
    const { tickets } = await t.run((ctx) => exportTicketsOf(ctx, 'ana'));
    expect(tickets.map((x) => [x.lakeCamId, x.replyToEmail]).sort()).toEqual(
      [
        [cameraId, 'owner@resort.example'],
        [null, null],
      ].sort(),
    );
  });

  test('the account deleted: the ticket goes with its address; the flag’s words go, and the camera stays', async () => {
    const { t, ana, mine, row, cameraId } = await world();
    const ticketId = await mine({ replyTo: 'owner@resort.example', message: 'Private words' });
    await t.run((ctx) => eraseTicketsOf(ctx, 'ana', 50));
    expect(await row(ticketId)).toBeNull();
    const second = await mine({ replyTo: 'owner@resort.example' });
    const flagId = await ana.as.mutation(api.lakeCamsAsks.flag, {
      cameraId,
      reason: 'shows_a_home',
      note: 'My neighbor’s porch',
    });
    await t.mutation(internal.accountDeletion.finalizeNow, { userId: ana.id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await row(second)).toBeNull();
    expect((await row(flagId))?.note).toBeUndefined();
    expect(await row(cameraId)).not.toBeNull();
  });
});
