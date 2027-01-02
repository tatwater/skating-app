/**
 * **A continuation is the same act, in another transaction** (B01-5, PR #170). Every paged operation
 * — a flag decision's undo, a flag decision's later flags, a request decision's undo, a re-decline,
 * the sibling drain — is forced into pages (`PAGE_SEAM`), and between its first page and the rest a
 * write that can matter lands: the reporter files again, a colleague decides one of the remaining
 * sources, the asker withdraws one, the act is undone, the undo is undone, the actor is suspended.
 * The end state must be what the rule says — the per-source rule re-checked in the transaction that
 * applies it, the act stopping once it is undone, every later row written with the links its first
 * page's rows carry — and the stored Inbox must still be what its sources say.
 */

import { requestNameKeyFor } from '@skating/core';
import { makeFunctionReference } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { FLAGS_CLOSING_MS } from './lib/contentVerdicts';
import { fileMember, flagSource, PAGE_SEAM, requestSource } from './lib/inboxItems';
import { inboxDrift } from './lib/inboxRepair';
import { FLAGS_CLOSING_REFUSAL } from './lib/inboxRules';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.now();

const PREFS = {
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

beforeEach(() => {
  PAGE_SEAM.sources = 2;
});
afterEach(() => {
  vi.useRealTimers();
  PAGE_SEAM.sources = Number.POSITIVE_INFINITY;
});

const CONTINUATIONS = new Set([
  'corpusRequests:closeSiblings',
  'inboxWrites:closeFlagsRest',
  'inboxWrites:closeTakedownFlags',
  'inboxWrites:reopenRequestsRest',
  'inboxWrites:closeRequestsRest',
  'inboxWrites:reopenFlagsRest',
]);

/** From here no page runs until `drain` runs it: on a real timer, one could be gone before `midway` looked. */
const holdPages = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

/** What `drain` has run in each world: the scheduler still has it waiting, and would run it once. */
const ran = new WeakMap<T, Set<string>>();

/** Every continuation still waiting, run to the end — each its own execution. */
async function drain(t: T) {
  const seen = ran.get(t) ?? new Set<string>();
  ran.set(t, seen);
  for (let pages = 0; pages < 200; pages++) {
    const next = (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).find(
      (s) => !seen.has(s._id) && s.state.kind === 'pending' && CONTINUATIONS.has(s.name),
    );
    if (!next) return pages;
    seen.add(next._id);
    await t.mutation(makeFunctionReference<'mutation'>(next.name), next.args[0] as never);
  }
  throw new Error('a continuation never ended');
}

/** Whether a continuation is waiting — the act is mid-way. */
const midway = async (t: T) =>
  (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).some(
    (s) => s.state.kind === 'pending' && CONTINUATIONS.has(s.name),
  );

async function world() {
  const t = harness();
  const person = async (subject: string, role: 'member' | 'moderator' | 'admin' = 'member') => {
    const id = await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: subject,
        displayName: `${subject} Test-Person`,
        username: subject,
        driveTimePrefMinutes: 60,
        profileVisibility: 'public',
        notificationPrefs: PREFS,
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role,
        status: 'active',
        createdAt: 1,
      }),
    );
    return { id, as: t.withIdentity({ subject }) };
  };
  const actor = await person('actor', 'admin');
  const colleague = await person('colleague', 'admin');
  const people: { id: Id<'profiles'>; as: ReturnType<T['withIdentity']> }[] = [];
  for (let i = 0; i < 6; i++) people.push(await person(`p${i}`));
  const lake = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Pond',
      searchText: 'Pond',
      type: 'lakePond',
      source: 'osm',
      dedupStatus: 'clean',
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
      centroid: { lat: 0.5, lng: 0.5 },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      createdAt: NOW,
    } as never),
  );
  const report = await t.run((ctx) =>
    ctx.db.insert('reports', {
      authorId: people[5]?.id as Id<'profiles'>,
      waterBodyId: lake,
      point: { lat: 0.5, lng: 0.5 },
      skateEndTime: NOW - 3_600_000,
      reportTime: NOW - 3_600_000,
      source: 'native',
      iceTypes: [],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible',
      hazardIdsCreated: [],
      createdAt: NOW - 3_600_000,
      updatedAt: NOW - 3_600_000,
    }),
  );
  return { t, actor, colleague, people, lake, report };
}
type W = Awaited<ReturnType<typeof world>>;

/** Five reporters' flags on the report, filed into its Content item. */
async function flags(w: W) {
  const ids: Id<'contentFlags'>[] = [];
  for (const p of w.people.slice(0, 5)) {
    ids.push(
      await p.as.mutation(api.contentFlags.flag, {
        targetType: 'report',
        targetId: w.report,
        reason: 'spam',
      }),
    );
  }
  holdPages();
  return ids;
}

/** Five bay asks for one bay, filed into its item. */
async function asks(w: W) {
  const ids = await w.t.run(async (ctx) => {
    const out: Id<'waterBodyRequests'>[] = [];
    for (const [i, p] of w.people.slice(0, 5).entries()) {
      const id = await ctx.db.insert('waterBodyRequests', {
        kind: 'name_bay',
        status: 'open',
        requesterId: p.id,
        coord: { lat: 0.5, lng: 0.5 },
        waterBodyId: w.lake,
        name: 'North Bay',
        nameKey: requestNameKeyFor('name_bay', 'North Bay'),
        createdAt: NOW - 1000 + i,
      });
      await fileMember(ctx, requestSource(id));
      out.push(id);
    }
    return out;
  });
  vi.useRealTimers();
  await new Promise((resolve) => setTimeout(resolve, 25));
  holdPages();
  return ids;
}

const itemOfFlag = (w: W, id: Id<'contentFlags'>) =>
  w.t.run(async (ctx) => {
    const m = await ctx.db
      .query('inboxItemMembers')
      .withIndex('by_source', (q) => q.eq('sourceTable', 'contentFlags').eq('sourceId', id))
      .first();
    return m?.itemId as Id<'inboxItems'>;
  });

const statuses = (w: W, ids: readonly string[]) =>
  w.t.run(async (ctx) =>
    Promise.all(ids.map(async (id) => (await ctx.db.get(id as Id<'contentFlags'>))?.status)),
  );

const rowsOf = (w: W, action: string) =>
  w.t.run(async (ctx) =>
    (await ctx.db.query('moderationActions').collect()).filter((r) => r.action === action),
  );

/** The stored Inbox is what its sources say: no item the repair would fix. */
async function noDrift(w: W) {
  const drift = await w.t.run(async (ctx) => {
    const out: string[] = [];
    for (const item of await ctx.db.query('inboxItems').collect()) {
      const kinds = await inboxDrift(ctx, item);
      if (kinds.length > 0) out.push(`${item.key}: ${kinds.join(',')}`);
    }
    return out;
  });
  expect(drift).toEqual([]);
}

const undo = (who: W['actor'], actionId: Id<'moderationActions'>) =>
  who.as.mutation(api.undo.run, { actionId, reason: 'Undone' });

describe('a flag decision’s undo, paged', () => {
  /** Five flags dismissed, then the dismissal undone — its first page reopens two. */
  async function reopening(w: W) {
    const ids = await flags(w);
    const out = await w.actor.as.mutation(api.inboxWrites.dismissFlags, {
      itemId: await itemOfFlag(w, ids[0] as Id<'contentFlags'>),
    });
    await drain(w.t);
    await undo(w.actor, out.actionId);
    expect(await midway(w.t)).toBe(true);
    return { ids, dismissal: out.actionId };
  }

  test('uninterrupted: every flag reopens, every later row linked to the undo as the first page’s are', async () => {
    const w = await world();
    const { ids, dismissal } = await reopening(w);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['open']));
    const rows = await rowsOf(w, 'reopen_flag');
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.undoesActionId)).toEqual(Array(5).fill(dismissal));
    expect(new Set(rows.map((r) => r.undoRoot))).toEqual(new Set([dismissal]));
    expect(new Set(rows.map((r) => r.undoDepth))).toEqual(new Set([1]));
    await noDrift(w);
  });

  test('the reporter files again between pages: their old flag stays closed, recorded; one open flag each', async () => {
    const w = await world();
    const { ids } = await reopening(w);
    // The last reporter's flag is on a later page, still closed: they file again.
    const reporter = w.people[4] as W['actor'];
    const fresh = await reporter.as.mutation(api.contentFlags.flag, {
      targetType: 'report',
      targetId: w.report,
      reason: 'spam',
    });
    await drain(w.t);
    const old = ids[4] as Id<'contentFlags'>;
    expect(await statuses(w, [old, fresh])).toEqual(['dismissed', 'open']);
    const open = await w.t.run(async (ctx) =>
      (await ctx.db.query('contentFlags').collect()).filter(
        (f) => f.flaggerId === reporter.id && f.status === 'open',
      ),
    );
    expect(open).toHaveLength(1);
    const lead = (await rowsOf(w, 'reopen_flag')).find((r) => r.metadata?.reopened);
    expect(lead?.metadata?.flagsLeftClosed?.map((l: { flagId: string }) => l.flagId)).toEqual([
      old,
    ]);
    expect(lead?.metadata?.reopened).not.toContain(old);
    await noDrift(w);
    // The undo of the undo closes what reopened, and only that.
    await undo(w.actor, lead?._id as Id<'moderationActions'>);
    await drain(w.t);
    expect(await statuses(w, [...ids.slice(0, 4), fresh])).toEqual([
      'dismissed',
      'dismissed',
      'dismissed',
      'dismissed',
      'open',
    ]);
  });

  test('the undo is undone between pages: the later pages reopen nothing more', async () => {
    const w = await world();
    const { ids } = await reopening(w);
    const lead = (await rowsOf(w, 'reopen_flag')).find((r) => r.metadata?.reopened);
    await undo(w.actor, lead?._id as Id<'moderationActions'>);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['dismissed']));
    await noDrift(w);
  });

  test('the actor is suspended between pages: the act they made completes, as one act', async () => {
    const w = await world();
    const { ids } = await reopening(w);
    await w.t.run((ctx) => ctx.db.patch(w.actor.id, { status: 'suspended' }));
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['open']));
    await noDrift(w);
  });
});

describe('a flag reopen undone (the flags closed again), paged', () => {
  test('every later page’s rows carry the undo’s link and chain', async () => {
    const w = await world();
    const ids = await flags(w);
    const out = await w.actor.as.mutation(api.inboxWrites.dismissFlags, {
      itemId: await itemOfFlag(w, ids[0] as Id<'contentFlags'>),
    });
    await drain(w.t);
    await undo(w.actor, out.actionId);
    await drain(w.t);
    const lead = (await rowsOf(w, 'reopen_flag')).find((r) => r.metadata?.reopened);
    await undo(w.actor, lead?._id as Id<'moderationActions'>);
    expect(await midway(w.t)).toBe(true);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['dismissed']));
    const reclosed = (await rowsOf(w, 'dismiss_flag')).filter(
      (r) => r.undoesActionId === lead?._id,
    );
    expect(reclosed).toHaveLength(5);
    expect(new Set(reclosed.map((r) => r.undoDepth))).toEqual(new Set([2]));
    await noDrift(w);
  });
});

describe('a flag decision, paged (a takedown’s later flags)', () => {
  async function takingDown(w: W) {
    const ids = await flags(w);
    const out = await w.actor.as.mutation(api.inboxWrites.takeDown, {
      itemId: await itemOfFlag(w, ids[0] as Id<'contentFlags'>),
      status: 'hidden',
      reason: 'Checked',
    });
    expect(await midway(w.t)).toBe(true);
    return { ids, takedown: out.actionId };
  }

  test('a reporter withdraws a remaining flag: it stays withdrawn, never closed after', async () => {
    const w = await world();
    const { ids } = await takingDown(w);
    await (w.people[4] as W['actor']).as.mutation(api.contentFlags.retract, {
      flagId: ids[4] as Id<'contentFlags'>,
    });
    await drain(w.t);
    expect(await statuses(w, ids)).toEqual([
      'actioned',
      'actioned',
      'actioned',
      'actioned',
      'retracted',
    ]);
    await noDrift(w);
  });

  test('a colleague decides a remaining flag: it keeps the colleague’s decision', async () => {
    const w = await world();
    const { ids } = await takingDown(w);
    await w.colleague.as.mutation(api.moderation.resolveFlag, {
      flagId: ids[4] as Id<'contentFlags'>,
      resolution: 'dismissed',
      reason: 'Not this one',
    });
    await drain(w.t);
    const last = await w.t.run((ctx) => ctx.db.get(ids[4] as Id<'contentFlags'>));
    expect(last).toMatchObject({ status: 'dismissed', resolvedByUserId: w.colleague.id });
    await noDrift(w);
  });

  test('the takedown is undone between pages: the flags it hadn’t reached stay open', async () => {
    const w = await world();
    const { ids, takedown } = await takingDown(w);
    await undo(w.actor, takedown);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['open']));
    await noDrift(w);
  });
});

describe('a takedown with more flags than close with it', () => {
  const on = (w: W) => ({ targetType: 'report' as const, targetId: w.report as string });
  const hide = (w: W, who = w.actor) =>
    who.as.mutation(api.moderation.setModerationStatus, {
      ...on(w),
      status: 'hidden',
      reason: 'Checked',
    });
  const statusOf = (w: W) => w.t.run(async (ctx) => (await ctx.db.get(w.report))?.moderationStatus);
  const rowOf = (w: W, id: string) => w.t.run((ctx) => ctx.db.get(id as Id<'moderationActions'>));
  /** The first page alone: two flags of the five (the scheduler still has it, so `drain` walks it again). */
  async function onePage(w: W) {
    const next = (
      await w.t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())
    ).find((s) => s.state.kind === 'pending' && s.name === 'inboxWrites:closeTakedownFlags');
    await w.t.mutation(internal.inboxWrites.closeTakedownFlags, next?.args[0] as never);
  }
  /** Who is told their flag was answered, once every queued word has come due. */
  async function told(w: W) {
    await w.t.run(async (ctx) => {
      for (const row of await ctx.db.query('notificationQueue').collect()) {
        await ctx.db.patch(row._id, { flushAfter: Date.now() - 1 });
      }
    });
    await w.t.mutation(internal.notifications.flushNotificationQueue, {});
    const rows = await w.t.run((ctx) => ctx.db.query('notifications').collect());
    return rows.filter((n) => n.type === 'content_flag_resolved').map((n) => n.userId);
  }
  const canOf = async (w: W, id: Id<'contentFlags'>) =>
    (await w.colleague.as.query(api.inbox.item, { ref: `flag:${id}` })).item;

  test('the content goes at once, its flags still open; then each closes under its row, each sender told once', async () => {
    const w = await world();
    const ids = await flags(w);
    const done = await hide(w);
    expect(done).toMatchObject({ flagsClosed: 0, flagsClosing: true });
    expect(await statusOf(w)).toBe('hidden');
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['open']));
    expect((await rowOf(w, done.actionId))?.metadata).toMatchObject({ flagsClosing: true });
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['actioned']));
    const rows = await rowsOf(w, 'resolve_flag');
    expect(rows.map((r) => r.metadata?.withActionId)).toEqual(Array(5).fill(done.actionId));
    expect((await rowOf(w, done.actionId))?.metadata).not.toHaveProperty('flagsClosing');
    expect((await told(w)).sort()).toEqual(
      w.people
        .slice(0, 5)
        .map((p) => p.id)
        .sort(),
    );
    await noDrift(w);
  });

  test('in between, its page says the flags are closing, and Restore is still there', async () => {
    const w = await world();
    const ids = await flags(w);
    const { actionId } = await hide(w);
    await onePage(w);
    const last = ids[4] as Id<'contentFlags'>;
    const item = await canOf(w, last);
    expect(item).toMatchObject({
      memberCount: 3,
      can: { dismiss: FLAGS_CLOSING_REFUSAL, restore: null },
    });
    await expect(
      w.colleague.as.mutation(api.inboxWrites.dismissFlags, { itemId: await itemOfFlag(w, last) }),
    ).rejects.toThrow(FLAGS_CLOSING_REFUSAL);
    // A job that died never holds the flags it left: after ten minutes they can be dismissed by hand.
    await w.t.run((ctx) =>
      ctx.db.patch(actionId, {
        metadata: { flagsClosing: true, flagsAt: Date.now() - FLAGS_CLOSING_MS },
      }),
    );
    expect((await canOf(w, last))?.can).toMatchObject({ dismiss: null, restore: null });
    await expect(
      w.colleague.as.mutation(api.inboxWrites.dismissFlags, { itemId: await itemOfFlag(w, last) }),
    ).resolves.toMatchObject({ flagsClosed: 3 });
  });

  test('a flag that arrives while they close is a new question: it stays open, and can be dismissed after', async () => {
    const w = await world();
    const ids = await flags(w);
    const { actionId } = await hide(w);
    const late = await w.t.run(async (ctx) => {
      const id = await ctx.db.insert('contentFlags', {
        ...on(w),
        flaggerId: w.colleague.id,
        reason: 'harassment',
        origin: 'user',
        status: 'open',
        createdAt: Date.now() + 1,
      });
      await fileMember(ctx, flagSource(id));
      return id;
    });
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['actioned']));
    expect(await statuses(w, [late])).toEqual(['open']);
    expect((await rowOf(w, actionId))?.metadata).not.toHaveProperty('flagsClosing');
    const item = (await w.actor.as.query(api.inbox.item, { ref: `flag:${late}` })).item;
    expect(item?.can).toMatchObject({ dismiss: null, restore: null });
    await noDrift(w);
  });

  test('the moderator’s own flag is left for somebody else', async () => {
    const w = await world();
    const ids = await flags(w);
    vi.useRealTimers();
    const own = await w.actor.as.mutation(api.contentFlags.flag, { ...on(w), reason: 'spam' });
    holdPages();
    await hide(w);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['actioned']));
    expect(await statuses(w, [own])).toEqual(['open']);
  });

  test('undone part of the way: it is back at once, every flag opens again, and nobody hears of it', async () => {
    const w = await world();
    const ids = await flags(w);
    const { actionId } = await hide(w);
    await onePage(w);
    expect((await statuses(w, ids)).filter((s) => s === 'actioned')).toHaveLength(2);
    await undo(w.colleague, actionId);
    expect(await statusOf(w)).toBe('visible');
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['open']));
    expect(await told(w)).toEqual([]);
    await noDrift(w);
  });

  test('undone once they have all closed: back at once, and a flag not open again yet says nothing', async () => {
    const w = await world();
    const ids = await flags(w);
    const { actionId } = await hide(w);
    await drain(w.t);
    await undo(w.actor, actionId);
    expect(await statusOf(w)).toBe('visible');
    // The first few open with it, so it is in the queue; the rest follow.
    expect((await statuses(w, ids)).filter((s) => s === 'open')).toHaveLength(2);
    expect(await told(w)).toEqual([]);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['open']));
    await noDrift(w);
  });

  test('restored from the Inbox part of the way: the rest are dismissed by the restore, none as acted on', async () => {
    const w = await world();
    const ids = await flags(w);
    const { actionId } = await hide(w);
    await onePage(w);
    const open = (await statuses(w, ids)).indexOf('open');
    await w.colleague.as.mutation(api.inboxWrites.restoreAndDismiss, {
      itemId: await itemOfFlag(w, ids[open] as Id<'contentFlags'>),
    });
    expect(await statusOf(w)).toBe('visible');
    await drain(w.t);
    const now = await statuses(w, ids);
    expect(now.filter((s) => s === 'actioned')).toHaveLength(2);
    expect(now.filter((s) => s === 'dismissed')).toHaveLength(3);
    // Its row still says it never finished, which is what an undo of the restore goes by.
    expect((await rowOf(w, actionId))?.metadata).toMatchObject({ flagsClosing: true });
    await noDrift(w);
  });

  test('restored from its own page part of the way: the flags it hadn’t reached stay open', async () => {
    const w = await world();
    const ids = await flags(w);
    await hide(w);
    await onePage(w);
    await w.colleague.as.mutation(api.moderation.setModerationStatus, {
      ...on(w),
      status: 'visible',
    });
    await drain(w.t);
    expect((await statuses(w, ids)).filter((s) => s === 'open')).toHaveLength(3);
    await noDrift(w);
  });

  test('a second moderator removes it part of the way: every flag closes once, under one or the other', async () => {
    const w = await world();
    const ids = await flags(w);
    const first = await hide(w);
    await onePage(w);
    const second = await w.colleague.as.mutation(api.moderation.setModerationStatus, {
      ...on(w),
      status: 'removed',
      reason: 'Worse',
    });
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['actioned']));
    const rows = await rowsOf(w, 'resolve_flag');
    expect(new Set(rows.map((r) => r.targetId)).size).toBe(rows.length);
    const under = (id: string) => rows.filter((r) => r.metadata?.withActionId === id).length;
    expect([under(first.actionId), under(second.actionId)]).toEqual([2, 3]);
    expect(await told(w)).toHaveLength(5);
    await noDrift(w);
  });

  /** The undo's own row, to undo in turn: the one it wrote on the report. */
  const undoRowOn = (w: W, undone: string) =>
    w.t.run(async (ctx) => {
      const rows = await ctx.db
        .query('moderationActions')
        .withIndex('by_undoes', (q) => q.eq('undoesActionId', undone as Id<'moderationActions'>))
        .collect();
      return rows.find((r) => r.targetType === 'report')?._id as Id<'moderationActions'>;
    });
  /** One page of whichever continuation is waiting, as the scheduler would run it. */
  async function oneMore(w: W, name: string) {
    const next = (await w.t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect()))
      .filter((s) => s.state.kind === 'pending' && s.name === `inboxWrites:${name}`)
      .at(-1);
    await w.t.mutation(makeFunctionReference<'mutation'>(`inboxWrites:${name}`), next?.args[0]);
  }
  const everyone = (w: W) =>
    w.people
      .slice(0, 5)
      .map((p) => p.id)
      .sort();

  test('hidden again while an undo is still opening its flags: none is left open, and the last undo finds them all', async () => {
    const w = await world();
    const ids = await flags(w);
    const first = await hide(w);
    await drain(w.t);
    await undo(w.actor, first.actionId);
    expect((await statuses(w, ids)).filter((s) => s === 'open')).toHaveLength(2);
    // Few enough are open to close with it, and the undo's pages are yet to open the rest.
    const second = await hide(w);
    expect(second).toMatchObject({ flagsClosed: 2 });
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['actioned']));
    expect((await told(w)).sort()).toEqual(everyone(w));
    await noDrift(w);
    await undo(w.colleague, second.actionId);
    await drain(w.t);
    expect(await statusOf(w)).toBe('visible');
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['open']));
    await noDrift(w);
  });

  test('hidden again and undone again before the first undo is through: all of them open', async () => {
    const w = await world();
    const ids = await flags(w);
    const first = await hide(w);
    await drain(w.t);
    await undo(w.actor, first.actionId);
    await oneMore(w, 'reopenFlagsRest');
    const second = await hide(w);
    await undo(w.actor, second.actionId);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['open']));
    expect(await told(w)).toEqual([]);
    await noDrift(w);
  });

  test.each([
    ['part of the way', true],
    ['once it was through', false],
  ])(
    'an undo undone %s is the whole hide again, and its own undo opens every flag',
    async (_when, partWay) => {
      const w = await world();
      const ids = await flags(w);
      const { actionId } = await hide(w);
      await drain(w.t);
      await undo(w.actor, actionId);
      if (partWay) await oneMore(w, 'reopenFlagsRest');
      else await drain(w.t);
      const undid = await undoRowOn(w, actionId);
      await undo(w.actor, undid);
      expect(await statusOf(w)).toBe('hidden');
      await drain(w.t);
      expect(new Set(await statuses(w, ids))).toEqual(new Set(['actioned']));
      expect((await told(w)).sort()).toEqual(everyone(w));
      await noDrift(w);
      await undo(w.actor, await undoRowOn(w, undid));
      await drain(w.t);
      expect(await statusOf(w)).toBe('visible');
      expect(new Set(await statuses(w, ids))).toEqual(new Set(['open']));
      await noDrift(w);
    },
  );

  test('a removal made while a hide was closing them, and undone: hidden as before, and the rest close', async () => {
    const w = await world();
    const ids = await flags(w);
    await hide(w);
    await onePage(w);
    const removal = await w.colleague.as.mutation(api.moderation.setModerationStatus, {
      ...on(w),
      status: 'removed',
      reason: 'Worse',
    });
    await oneMore(w, 'closeTakedownFlags');
    await undo(w.colleague, removal.actionId);
    expect(await statusOf(w)).toBe('hidden');
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['actioned']));
    expect((await told(w)).sort()).toEqual(everyone(w));
    await noDrift(w);
  });

  test('a removal made once the hide had closed them, and undone, opens what it closed itself', async () => {
    const w = await world();
    const ids = await flags(w);
    await hide(w);
    await drain(w.t);
    // One sent by somebody on staff, who can still read it.
    vi.useRealTimers();
    const late = await w.colleague.as.mutation(api.contentFlags.flag, { ...on(w), reason: 'spam' });
    holdPages();
    const removal = await w.actor.as.mutation(api.moderation.setModerationStatus, {
      ...on(w),
      status: 'removed',
      reason: 'Worse',
    });
    await drain(w.t);
    expect(await statuses(w, [late])).toEqual(['actioned']);
    await undo(w.actor, removal.actionId);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['actioned']));
    expect(await statuses(w, [late])).toEqual(['open']);
    await noDrift(w);
  });

  test.each(['dismissed', 'restored'] as const)(
    'hidden while flags are still being %s: the rest close as acted on, under the hide',
    async (by) => {
      const w = await world();
      const ids = await flags(w);
      if (by === 'restored') {
        await w.t.run((ctx) => ctx.db.patch(w.report, { moderationStatus: 'hidden' }));
        await w.actor.as.mutation(api.inboxWrites.restoreAndDismiss, {
          itemId: await itemOfFlag(w, ids[0] as Id<'contentFlags'>),
        });
      } else {
        await w.actor.as.mutation(api.inboxWrites.dismissFlags, {
          itemId: await itemOfFlag(w, ids[0] as Id<'contentFlags'>),
        });
      }
      const { actionId } = await hide(w, w.colleague);
      await oneMore(w, 'closeFlagsRest');
      const then = await statuses(w, ids);
      expect(then.filter((s) => s === 'dismissed')).toHaveLength(2);
      expect(then.filter((s) => s === 'open')).toHaveLength(3);
      await drain(w.t);
      const now = await statuses(w, ids);
      expect(now.filter((s) => s === 'dismissed')).toHaveLength(2);
      expect(now.filter((s) => s === 'actioned')).toHaveLength(3);
      await undo(w.colleague, actionId);
      await drain(w.t);
      expect((await statuses(w, ids)).filter((s) => s === 'open')).toHaveLength(3);
      await noDrift(w);
    },
  );

  test('a dismissal undone and the undo undone part of the way: the ones still dismissed hear so', async () => {
    const w = await world();
    const ids = await flags(w);
    const { actionId } = await w.actor.as.mutation(api.inboxWrites.dismissFlags, {
      itemId: await itemOfFlag(w, ids[0] as Id<'contentFlags'>),
    });
    await drain(w.t);
    await undo(w.actor, actionId);
    const undid = (await rowsOf(w, 'reopen_flag')).find((r) => r.metadata?.reopened !== undefined);
    await undo(w.actor, undid?._id as Id<'moderationActions'>);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['dismissed']));
    expect((await told(w)).sort()).toEqual(everyone(w));
    await noDrift(w);
  });

  test('a ruling made while another is still closing the reports on the lake: the rest close under the new one', async () => {
    const w = await world();
    const ids: string[] = [];
    for (const p of w.people.slice(0, 5)) {
      ids.push(
        await p.as.mutation(api.contentFlags.flag, {
          targetType: 'waterbody',
          targetId: w.lake,
          reason: 'no_public_access',
        }),
      );
    }
    holdPages();
    const rule = (verdict: 'none' | 'open') =>
      w.actor.as.mutation(api.waterBodies.setPublicAccess, {
        waterBodyId: w.lake,
        verdict,
        reason: 'Checked',
      } as never);
    await rule('none');
    expect((await statuses(w, ids)).filter((s) => s === 'actioned')).toHaveLength(2);
    const [earlier] = (
      await w.t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())
    ).filter((s) => s.name === 'inboxWrites:closeFlagsRest');
    await rule('open');
    // The first ruling's page, and whatever it leaves behind it, before the second's.
    await w.t.mutation(internal.inboxWrites.closeFlagsRest, earlier?.args[0] as never);
    await oneMore(w, 'closeFlagsRest');
    await drain(w.t);
    const now = await statuses(w, ids);
    expect(now.filter((s) => s === 'actioned')).toHaveLength(2);
    expect(now.filter((s) => s === 'dismissed')).toHaveLength(3);
    await noDrift(w);
  });

  test('one person’s two flags close in the page that reached them, and are one piece of news', async () => {
    const w = await world();
    const ids = await flags(w);
    vi.useRealTimers();
    // The second of them in the walk's order, so a page of two would end between their flags.
    const second = w.people[1] as W['actor'];
    const other = await second.as.mutation(api.contentFlags.flag, {
      ...on(w),
      reason: 'harassment',
    });
    holdPages();
    await hide(w);
    await onePage(w);
    expect(await statuses(w, [ids[1] as string, other])).toEqual(['actioned', 'actioned']);
    await drain(w.t);
    expect((await told(w)).filter((id) => id === second.id)).toHaveLength(1);
    await noDrift(w);
  });
});

describe('a request decision, paged: the drain, the undo, the re-decline', () => {
  /** Five asks declined from the first — its first page closes the primary and one sibling. */
  async function declining(w: W) {
    const ids = await asks(w);
    await w.actor.as.mutation(api.corpusRequests.decline, {
      requestId: ids[0] as Id<'waterBodyRequests'>,
      note: 'No',
    });
    expect(await midway(w.t)).toBe(true);
    const decision = (await rowsOf(w, 'decline_request')).find((r) => r.targetId === ids[0]);
    return { ids, decision: decision?._id as Id<'moderationActions'> };
  }

  // (An asker can't withdraw an ask once a moderator acted on its question — the retraction's own
  // rule — so a withdrawal can't land between a decision's pages.)
  test('the drain: a colleague decides a remaining ask, and a new ask is filed', async () => {
    const w = await world();
    const { ids } = await declining(w);
    await w.colleague.as.mutation(api.corpusRequests.decline, {
      requestId: ids[3] as Id<'waterBodyRequests'>,
      note: 'Mine',
    });
    const later = await w.t.run(async (ctx) => {
      const id = await ctx.db.insert('waterBodyRequests', {
        kind: 'name_bay',
        status: 'open',
        requesterId: (w.people[5] as W['actor']).id,
        coord: { lat: 0.5, lng: 0.5 },
        waterBodyId: w.lake,
        name: 'North Bay',
        nameKey: requestNameKeyFor('name_bay', 'North Bay'),
        createdAt: Date.now(),
      });
      await fileMember(ctx, requestSource(id));
      return id;
    });
    await drain(w.t);
    expect(await statuses(w, [...ids, later])).toEqual([
      'declined',
      'declined',
      'declined',
      'declined',
      'declined',
      'open',
    ]);
    const colleagues = await w.t.run((ctx) => ctx.db.get(ids[3] as Id<'waterBodyRequests'>));
    expect(colleagues?.decidedByUserId).toBe(w.colleague.id);
    await noDrift(w);
  });

  test('the decision is undone between drain pages: the drain stops, and every ask is open', async () => {
    const w = await world();
    const { ids, decision } = await declining(w);
    await undo(w.actor, decision);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['open']));
    await noDrift(w);
  });

  /** Declined in full, then undone — the undo's first page reopens two. */
  async function reopening(w: W) {
    const { ids, decision } = await declining(w);
    await drain(w.t);
    await undo(w.actor, decision);
    expect(await midway(w.t)).toBe(true);
    const reopen = (await rowsOf(w, 'reopen_request'))[0];
    return { ids, decision, reopen: reopen?._id as Id<'moderationActions'> };
  }

  test('the request undo: uninterrupted every ask reopens; undone between pages, the rest stay declined', async () => {
    const w = await world();
    const { ids } = await reopening(w);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['open']));
    await noDrift(w);

    const w2 = await world();
    const second = await reopening(w2);
    const firstPage = await statuses(w2, second.ids);
    await undo(w2.actor, second.reopen);
    await drain(w2.t);
    expect(new Set(await statuses(w2, second.ids))).toEqual(new Set(['declined']));
    expect(firstPage.filter((s) => s === 'open').length).toBeGreaterThan(0);
    await noDrift(w2);
  });

  /** Reopened in full, then the reopen undone — the re-decline's first page closes two. */
  async function redeclining(w: W) {
    const r = await reopening(w);
    await drain(w.t);
    await undo(w.actor, r.reopen);
    expect(await midway(w.t)).toBe(true);
    return r;
  }

  test('the re-decline: every later row linked to the undo; a colleague’s decision kept', async () => {
    const w = await world();
    const { ids, reopen } = await redeclining(w);
    await w.colleague.as.mutation(api.corpusRequests.decline, {
      requestId: ids[3] as Id<'waterBodyRequests'>,
      note: 'Mine',
    });
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['declined']));
    const redeclined = (await rowsOf(w, 'decline_request')).filter(
      (r) => r.undoesActionId === reopen,
    );
    // The primary and the first page's siblings, linked to the undo. The colleague's decline answered
    // the same question — its own drain closed the last ask — so the later page found both decided.
    expect(redeclined.map((r) => r.targetId).sort()).toEqual(
      [ids[0], ids[1], ids[2]].map(String).sort(),
    );
    const last = await w.t.run((ctx) => ctx.db.get(ids[4] as Id<'waterBodyRequests'>));
    expect(last?.decidedByUserId).toBe(w.colleague.id);
    await noDrift(w);
  });

  test('the re-decline uninterrupted: every row of every page carries the undo’s link and chain', async () => {
    const w = await world();
    const { ids, reopen } = await redeclining(w);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['declined']));
    const redeclined = (await rowsOf(w, 'decline_request')).filter(
      (r) => r.undoesActionId === reopen,
    );
    expect(redeclined.map((r) => r.targetId).sort()).toEqual(ids.map(String).sort());
    expect(new Set(redeclined.map((r) => r.undoDepth))).toEqual(new Set([2]));
    await noDrift(w);
  });

  test('the re-decline undone between pages: the asks it hadn’t reached stay open', async () => {
    const w = await world();
    const { ids } = await redeclining(w);
    const redecline = (await rowsOf(w, 'decline_request')).find(
      (r) => r.undoesActionId !== undefined && r.targetId === ids[0],
    );
    await undo(w.actor, redecline?._id as Id<'moderationActions'>);
    await drain(w.t);
    expect(new Set(await statuses(w, ids))).toEqual(new Set(['open']));
    await noDrift(w);
  });
});
