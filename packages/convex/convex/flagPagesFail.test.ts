/**
 * **A page of flags that doesn't run to its end** (D717). A decision with more flags than one transaction
 * takes closes them behind it, and its undo opens them again the same way; Convex never runs a page again
 * that ran past its second. Here a page fails part way, in either direction, at the real page size, and the
 * look a couple of minutes later has to finish the job: once, within its tries, and with nothing to say
 * when there was nothing to do.
 */

import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { FLAGS_CLOSING_MS } from './lib/contentVerdicts';
import {
  FLAGS_CHECK_MS,
  FLAGS_OPENED_AT_ONCE,
  FLAGS_PER_PAGE,
  FLAGS_TRIES,
} from './lib/inboxFlags';
import { fileMember, flagSource, PAGE_SEAM } from './lib/inboxItems';
import { inboxDrift } from './lib/inboxRepair';
import schema from './schema';

/** Which flag's own row fails to be written, by its place among those written so far. */
const trip = vi.hoisted(() => ({
  action: '',
  seen: 0,
  fails: (_nth: number): boolean => false,
}));
vi.mock('./lib/audit', async (original) => {
  const real = await original<typeof import('./lib/audit')>();
  return {
    ...real,
    writeAudit: (...args: Parameters<typeof real.writeAudit>) => {
      if (args[1].action === trip.action && trip.fails(++trip.seen)) {
        throw new Error('ran past its second');
      }
      return real.writeAudit(...args);
    },
  };
});

const modules = import.meta.glob('./**/*.*s');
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

const MANY = FLAGS_PER_PAGE + 10;
const START = Date.UTC(2027, 0, 10, 12);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: START });
  // The scheduler prints each page that fails, which here is the point.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  trip.action = '';
  vi.restoreAllMocks();
  PAGE_SEAM.sources = Number.POSITIVE_INFINITY;
  vi.useRealTimers();
});

const failing = (action: string, fails: (nth: number) => boolean) => {
  trip.action = action;
  trip.seen = 0;
  trip.fails = fails;
};

async function world(about: 'report' | 'lake' = 'report', many = MANY) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const person = (subject: string, role: 'member' | 'admin' = 'member') =>
      ctx.db.insert('profiles', {
        clerkUserId: subject,
        displayName: subject,
        username: subject,
        driveTimePrefMinutes: 60,
        profileVisibility: 'public',
        notificationPrefs: PREFS,
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role,
        status: 'active',
        createdAt: 1,
      });
    const mod = await person('actor', 'admin');
    await person('colleague', 'admin');
    const author = await person('author');
    const lake = await ctx.db.insert('waterBodies', {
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
      createdAt: START,
    } as never);
    const report = await ctx.db.insert('reports', {
      authorId: author,
      waterBodyId: lake,
      point: { lat: 0.5, lng: 0.5 },
      skateEndTime: START - 3_600_000,
      reportTime: START - 3_600_000,
      source: 'native',
      iceTypes: [],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible',
      hazardIdsCreated: [],
      createdAt: START - 3_600_000,
      updatedAt: START - 3_600_000,
    });
    const flags: Id<'contentFlags'>[] = [];
    for (let i = 0; i < many; i++) {
      const id = await ctx.db.insert('contentFlags', {
        flaggerId: await person(`p${i}`),
        ...(about === 'report'
          ? { targetType: 'report', targetId: report, subjectUserId: author, reason: 'spam' }
          : { targetType: 'waterbody', targetId: lake, reason: 'no_public_access' }),
        origin: 'user',
        status: 'open',
        createdAt: START - 1_000_000 + i,
      });
      await fileMember(ctx, flagSource(id));
      flags.push(id);
    }
    return { lake, report, flags, author, mod };
  });
  const actor = t.withIdentity({ subject: 'actor' });
  const colleague = t.withIdentity({ subject: 'colleague' });
  const first = ids.flags[0] as Id<'contentFlags'>;
  return {
    t,
    ...ids,
    actor,
    colleague,
    itemId: (await t.run(async (ctx) => {
      const m = await ctx.db
        .query('inboxItemMembers')
        .withIndex('by_source', (q) => q.eq('sourceTable', 'contentFlags').eq('sourceId', first))
        .first();
      return m?.itemId;
    })) as Id<'inboxItems'>,
    /** One more flag on the report, sent now. */
    flagNow: (flaggerId: Id<'profiles'>) =>
      t.run(async (ctx) => {
        const id = await ctx.db.insert('contentFlags', {
          flaggerId,
          targetType: 'report',
          targetId: ids.report,
          subjectUserId: ids.author,
          reason: 'spam',
          origin: 'user',
          status: 'open',
          createdAt: Date.now(),
        });
        await fileMember(ctx, flagSource(id));
        return id;
      }),
    /** The item as its page shows it. */
    item: async () =>
      (
        await colleague.query(api.inbox.item, {
          ref: `flag:${first}`,
          now: Date.now(),
        })
      ).item,
    setStatus: (who: typeof actor, status: 'hidden' | 'visible' | 'removed') =>
      who.mutation(api.moderation.setModerationStatus, {
        targetType: 'report',
        targetId: ids.report,
        status,
        reason: 'Checked',
      }),
    rule: (verdict: 'none' | 'open') =>
      actor.mutation(api.waterBodies.setPublicAccess, {
        waterBodyId: ids.lake,
        verdict,
        reason: 'Checked',
      } as never),
  };
}
type W = Awaited<ReturnType<typeof world>>;

/** So much time going by, a second at a time, with every page that comes due run as it does. */
async function pass(w: W, ms: number) {
  for (let s = 0; s < ms / 1000; s++) {
    vi.advanceTimersByTime(1000);
    await w.t.finishInProgressScheduledFunctions();
  }
}
const open = (w: W) =>
  w.t.run(async (ctx) => {
    let n = 0;
    for (const id of w.flags) if ((await ctx.db.get(id))?.status === 'open') n++;
    return n;
  });
const jobs = async (w: W, name: string) =>
  (await w.t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).filter(
    (s) => s.name === `inboxWrites:${name}`,
  );
const waiting = async (w: W) =>
  (await w.t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).filter(
    (s) => s.state.kind === 'pending' && s.name.startsWith('inboxWrites:'),
  );
const rows = (w: W, action: string) =>
  w.t.run(async (ctx) =>
    (await ctx.db.query('moderationActions').collect()).filter((r) => r.action === action),
  );
const metaOf = (w: W, id: string) =>
  w.t.run(async (ctx) => (await ctx.db.get(id as Id<'moderationActions'>))?.metadata);
const undo = (who: W['actor'], actionId: string) =>
  who.mutation(api.undo.run, {
    actionId: actionId as Id<'moderationActions'>,
    reason: 'Undone',
  });
/** The row an undo of a flag decision wrote, the one its own undo is pressed on. */
const leadOf = async (w: W, action: 'dismiss_flag' | 'reopen_flag') =>
  (await rows(w, action)).filter((r) => r.metadata?.withActionId === undefined).at(-1)
    ?._id as string;
/** The stored Inbox is what its flags say. */
async function noDrift(w: W) {
  const drift = await w.t.run(async (ctx) => {
    const out: string[] = [];
    for (const item of await ctx.db.query('inboxItems').collect()) {
      out.push(...(await inboxDrift(ctx, item)));
    }
    return out;
  });
  expect(drift).toEqual([]);
}
/** Long enough for every look there is, and the pages between them. */
const EVERY_TRY = (FLAGS_TRIES + 1) * FLAGS_CHECK_MS + 60_000;

describe('a page that fails part way', () => {
  test.each([
    ['its first page', 12],
    ['its last page', FLAGS_PER_PAGE + 5],
  ])('hiding, in %s: the look behind it closes every flag, each once', async (_which, nth) => {
    const w = await world();
    failing('resolve_flag', (n) => n === nth);
    const { actionId } = await w.setStatus(w.actor, 'hidden');
    await pass(w, 30_000);
    // What the page had closed went back with it: nothing is half done, and nothing else comes.
    expect(await open(w)).toBe(nth < FLAGS_PER_PAGE ? MANY : MANY - FLAGS_PER_PAGE);
    expect(
      (await jobs(w, 'closeTakedownFlags')).filter((j) => j.state.kind === 'failed'),
    ).toHaveLength(1);
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    const closed = await rows(w, 'resolve_flag');
    expect(closed).toHaveLength(MANY);
    expect(new Set(closed.map((r) => r.metadata?.withActionId))).toEqual(new Set([actionId]));
    expect(await metaOf(w, actionId)).not.toHaveProperty('flagsClosing');
    expect(await waiting(w)).toEqual([]);
    await noDrift(w);
  });

  test('undoing: a few are open from the start, and the look behind it opens the rest', async () => {
    const w = await world();
    const { actionId } = await w.setStatus(w.actor, 'hidden');
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    failing('reopen_flag', (n) => n === 12);
    await undo(w.actor, actionId);
    expect(await open(w)).toBe(FLAGS_OPENED_AT_ONCE);
    await pass(w, 30_000);
    expect(await open(w)).toBe(FLAGS_OPENED_AT_ONCE);
    // Still on its way, so nothing is said of it yet.
    expect(await w.item()).not.toHaveProperty('flagsUnfinished');
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(MANY);
    expect(await rows(w, 'reopen_flag')).toHaveLength(MANY);
    expect(await metaOf(w, actionId)).not.toHaveProperty('flagsOpening');
    expect(await w.item()).not.toHaveProperty('flagsUnfinished');
    expect(await waiting(w)).toEqual([]);
    await noDrift(w);
  });

  test('a dismissal’s later page, and its undo’s, are finished the same way', async () => {
    const w = await world();
    failing('dismiss_flag', (n) => n === FLAGS_PER_PAGE + 3);
    const { actionId } = await w.actor.mutation(api.inboxWrites.dismissFlags, { itemId: w.itemId });
    await pass(w, 30_000);
    expect(await open(w)).toBe(MANY - FLAGS_PER_PAGE);
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    failing('reopen_flag', (n) => n === FLAGS_PER_PAGE + 3);
    await undo(w.actor, actionId);
    await pass(w, 30_000);
    expect(await open(w)).toBe(FLAGS_PER_PAGE);
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(MANY);
    await noDrift(w);
  });

  test('it is run again with fewer, and the page after it is a whole one', async () => {
    const w = await world();
    failing('resolve_flag', (n) => n === 12);
    await w.setStatus(w.actor, 'hidden');
    await pass(w, EVERY_TRY);
    const sizes = (await jobs(w, 'closeTakedownFlags')).map((j) => j.args[0].most);
    expect(sizes).toEqual([undefined, FLAGS_PER_PAGE / 5, undefined, undefined]);
  });
});

describe('a page that never gets through', () => {
  test('hiding: it stops after its tries, and the item says what is left can be decided', async () => {
    const w = await world();
    failing('resolve_flag', () => true);
    const { actionId } = await w.setStatus(w.actor, 'hidden');
    expect((await w.item())?.can).not.toMatchObject({ dismiss: null });
    await pass(w, EVERY_TRY);
    const tried = await jobs(w, 'closeTakedownFlags');
    expect(tried.map((j) => [j.state.kind, j.args[0].most])).toEqual([
      ['failed', undefined],
      ['failed', FLAGS_PER_PAGE / 5],
      ['failed', 1],
      ['failed', 1],
    ]);
    expect(await waiting(w)).toEqual([]);
    expect(await open(w)).toBe(MANY);
    expect(await metaOf(w, actionId)).toMatchObject({ flagsClosing: 'stopped' });
    expect(await w.item()).toMatchObject({ flagsUnfinished: 'closing', can: { dismiss: null } });
    // Decided by hand, there is nothing left to say.
    failing('', () => false);
    await w.colleague.mutation(api.inboxWrites.dismissFlags, { itemId: w.itemId });
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    expect(await w.item()).not.toHaveProperty('flagsUnfinished');
    await noDrift(w);
  });

  test('undoing: it stops after its tries, and the item, still in the queue, says there are more', async () => {
    const w = await world();
    const { actionId } = await w.setStatus(w.actor, 'hidden');
    await pass(w, EVERY_TRY);
    failing('reopen_flag', (n) => n > FLAGS_OPENED_AT_ONCE);
    await undo(w.actor, actionId);
    await pass(w, EVERY_TRY);
    expect(await jobs(w, 'reopenFlagsRest')).toHaveLength(1 + FLAGS_TRIES);
    expect(await waiting(w)).toEqual([]);
    expect(await open(w)).toBe(FLAGS_OPENED_AT_ONCE);
    expect(await metaOf(w, actionId)).toMatchObject({ flagsOpening: 'stopped' });
    expect(await w.item()).toMatchObject({ flagsUnfinished: 'opening', decided: null });
    await noDrift(w);
  });

  test('a dismissal: what is left is open, and the item says so', async () => {
    const w = await world();
    failing('dismiss_flag', (n) => n > FLAGS_PER_PAGE);
    await w.actor.mutation(api.inboxWrites.dismissFlags, { itemId: w.itemId });
    await pass(w, EVERY_TRY);
    expect(await jobs(w, 'closeFlagsRest')).toHaveLength(1 + FLAGS_TRIES);
    expect(await open(w)).toBe(MANY - FLAGS_PER_PAGE);
    expect(await w.item()).toMatchObject({ flagsUnfinished: 'closing' });
  });

  test('the reports about a lake’s access, when a ruling is undone: its item says so', async () => {
    const w = await world('lake');
    await w.rule('none');
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    const [ruling] = await rows(w, 'set_public_access');
    failing('reopen_flag', (n) => n > FLAGS_OPENED_AT_ONCE);
    await undo(w.actor, ruling?._id as string);
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(FLAGS_OPENED_AT_ONCE);
    expect(await w.item()).toMatchObject({ kind: 'access', flagsUnfinished: 'opening' });
  });

  test('a look that never came says the same, ten minutes on', async () => {
    const w = await world();
    const { actionId } = await w.setStatus(w.actor, 'hidden');
    expect(await w.item()).not.toHaveProperty('flagsUnfinished');
    vi.setSystemTime(Date.now() + FLAGS_CLOSING_MS + 1000);
    expect(await w.item()).toMatchObject({ flagsUnfinished: 'closing', can: { dismiss: null } });
    await pass(w, EVERY_TRY);
    await undo(w.actor, actionId);
    expect(await w.item()).not.toHaveProperty('flagsUnfinished');
    vi.setSystemTime(Date.now() + FLAGS_CLOSING_MS + 1000);
    expect(await w.item()).toMatchObject({ flagsUnfinished: 'opening' });
  });
});

describe('the look', () => {
  /** The page that failed, and the look at it, held before it comes. */
  async function failed(w: W, page: 'closeTakedownFlags' | 'reopenFlagsRest') {
    await pass(w, 30_000);
    const job = (await jobs(w, page)).find((j) => j.state.kind === 'failed');
    return { jobId: job?._id as Id<'_scheduled_functions'>, page, tries: 0 };
  }
  const look = (w: W, args: Awaited<ReturnType<typeof failed>>) =>
    w.t.mutation(internal.inboxWrites.checkFlagsPage, args);

  test('run twice, it runs the page once', async () => {
    const w = await world();
    failing('resolve_flag', (n) => n === 12);
    await w.setStatus(w.actor, 'hidden');
    const args = await failed(w, 'closeTakedownFlags');
    await look(w, args);
    await look(w, args);
    expect(await jobs(w, 'closeTakedownFlags')).toHaveLength(2);
    await pass(w, EVERY_TRY);
    expect(await rows(w, 'resolve_flag')).toHaveLength(MANY);
    expect(await open(w)).toBe(0);
    await noDrift(w);
  });

  test('a page run again that had gone through after all changes nothing', async () => {
    const w = await world();
    await w.setStatus(w.actor, 'hidden');
    await pass(w, EVERY_TRY);
    const before = await w.t.run((ctx) => ctx.db.query('moderationActions').collect());
    for (const job of await jobs(w, 'closeTakedownFlags')) {
      await w.t.mutation(internal.inboxWrites.closeTakedownFlags, job.args[0]);
    }
    await pass(w, EVERY_TRY);
    const after = await w.t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(after.map((r) => r._id)).toEqual(before.map((r) => r._id));
    await noDrift(w);
  });

  test('the hide was undone before it came: the flags stay open', async () => {
    const w = await world();
    failing('resolve_flag', (n) => n === FLAGS_PER_PAGE + 5);
    const { actionId } = await w.setStatus(w.actor, 'hidden');
    await pass(w, 30_000);
    await undo(w.colleague, actionId);
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(MANY);
    expect(await w.item()).not.toHaveProperty('flagsUnfinished');
    expect(await waiting(w)).toEqual([]);
    await noDrift(w);
  });

  test('it was hidden again before the undo’s look came: every flag closes, and that hide’s undo opens them all', async () => {
    const w = await world();
    const first = await w.setStatus(w.actor, 'hidden');
    await pass(w, EVERY_TRY);
    failing('reopen_flag', (n) => n === 12);
    await undo(w.actor, first.actionId);
    await pass(w, 30_000);
    const second = await w.setStatus(w.colleague, 'hidden');
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    expect(await waiting(w)).toEqual([]);
    await noDrift(w);
    await undo(w.colleague, second.actionId);
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(MANY);
    await noDrift(w);
  });

  test('a dismissal undone, and that undone, with a page that failed: nothing is left half open', async () => {
    const w = await world();
    const { actionId } = await w.actor.mutation(api.inboxWrites.dismissFlags, { itemId: w.itemId });
    await pass(w, EVERY_TRY);
    failing('reopen_flag', (n) => n === FLAGS_PER_PAGE + 3);
    await undo(w.actor, actionId);
    await pass(w, 30_000);
    const undid = (await rows(w, 'reopen_flag')).find((r) => r.metadata?.reopened !== undefined);
    await undo(w.actor, undid?._id as string);
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    expect(await metaOf(w, actionId)).not.toHaveProperty('flagsOpening');
    await noDrift(w);
  });

  test('quiet when every page went through', async () => {
    const w = await world();
    const { actionId } = await w.setStatus(w.actor, 'hidden');
    await pass(w, EVERY_TRY);
    expect(await jobs(w, 'closeTakedownFlags')).toHaveLength(2);
    const looks = await jobs(w, 'checkFlagsPage');
    expect(looks.map((j) => j.state.kind)).toEqual(['success', 'success']);
    expect(await metaOf(w, actionId)).not.toHaveProperty('flagsRetried');
    expect(await waiting(w)).toEqual([]);
  });

  test('a page that hasn’t started is looked at again, and no more than its tries', async () => {
    const w = await world();
    const { actionId } = await w.setStatus(w.actor, 'hidden');
    const [job] = await jobs(w, 'closeTakedownFlags');
    const args = {
      jobId: job?._id as Id<'_scheduled_functions'>,
      page: 'closeTakedownFlags' as const,
    };
    await look(w, { ...args, page: 'closeTakedownFlags', tries: 0 });
    expect((await jobs(w, 'checkFlagsPage')).map((j) => j.args[0].tries)).toEqual([0, 1]);
    expect(await jobs(w, 'closeTakedownFlags')).toHaveLength(1);
    await look(w, { ...args, page: 'closeTakedownFlags', tries: FLAGS_TRIES });
    expect(await metaOf(w, actionId)).toMatchObject({ flagsClosing: 'stopped' });
    // Late, but it runs, and takes that back.
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    expect(await metaOf(w, actionId)).not.toHaveProperty('flagsClosing');
  });
});

describe('an undo that gives up', () => {
  const giveUp = async (w: W) => {
    const job = (await jobs(w, 'reopenFlagsRest')).at(-1);
    await w.t.mutation(internal.inboxWrites.checkFlagsPage, {
      jobId: job?._id as Id<'_scheduled_functions'>,
      page: 'reopenFlagsRest',
      tries: FLAGS_TRIES,
    });
  };

  test('says nothing when the hide had closed none: every flag is open', async () => {
    const w = await world();
    const { actionId } = await w.setStatus(w.actor, 'hidden');
    await undo(w.actor, actionId);
    expect(await metaOf(w, actionId)).toMatchObject({ flagsOpening: true });
    await giveUp(w);
    expect(await metaOf(w, actionId)).not.toHaveProperty('flagsOpening');
    expect(await open(w)).toBe(MANY);
    expect(await w.item()).not.toHaveProperty('flagsUnfinished');
  });

  test('says nothing when the one still closed was left so on purpose', async () => {
    const w = await world();
    await w.flagNow(w.mod);
    const { actionId } = await w.setStatus(w.colleague, 'hidden');
    await pass(w, EVERY_TRY);
    // The one who undoes it can't open the flag they sent themselves.
    await undo(w.actor, actionId);
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(MANY);
    await w.t.run(async (ctx) => {
      const job = (await ctx.db.system.query('_scheduled_functions').collect())
        .filter((j) => j.name === 'inboxWrites:reopenFlagsRest')
        .at(-1);
      await ctx.db.patch(job?._id as never, { state: { kind: 'failed', error: '' } } as never);
    });
    await giveUp(w);
    expect(await metaOf(w, actionId)).not.toHaveProperty('flagsOpening');
  });
});

describe('undo after undo, with flags still on their way', () => {
  test.each([
    ['one right after the other', 0],
    ['a minute apart', 60_000],
  ])('a dismissal undone, put back and undone again, %s: every flag is open', async (_how, gap) => {
    const w = await world();
    const { actionId } = await w.actor.mutation(api.inboxWrites.dismissFlags, { itemId: w.itemId });
    await pass(w, EVERY_TRY);
    await undo(w.actor, actionId);
    expect(await open(w)).toBe(FLAGS_PER_PAGE);
    await undo(w.colleague, await leadOf(w, 'reopen_flag'));
    await pass(w, gap);
    expect(await open(w)).toBe(0);
    await undo(w.actor, await leadOf(w, 'dismiss_flag'));
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(MANY);
    expect(await w.item()).not.toHaveProperty('flagsUnfinished');
    await noDrift(w);
    // And put back once more, they all close: the ones the first undo never got to with them.
    await undo(w.actor, await leadOf(w, 'reopen_flag'));
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    await noDrift(w);
  });

  test.each([0, 1, 3])(
    'nine undos in turn of a dismissal of 90, %i seconds apart: every flag is open',
    async (seconds) => {
      const w = await world('report', 90);
      await w.actor.mutation(api.inboxWrites.dismissFlags, { itemId: w.itemId });
      await pass(w, EVERY_TRY);
      expect(await open(w)).toBe(0);
      // The dismissal, its undo, that one's undo and on: the ninth opens them, as the first did.
      for (let n = 1; n <= 9; n++) {
        const last = n % 2 === 1 ? 'dismiss_flag' : 'reopen_flag';
        await undo(n % 3 === 0 ? w.colleague : w.actor, await leadOf(w, last));
        await pass(w, seconds * 1000);
      }
      await pass(w, EVERY_TRY);
      expect(await open(w)).toBe(90);
      expect(await w.item()).not.toHaveProperty('flagsUnfinished');
      await noDrift(w);
    },
  );

  test('the second undo gave up: the item says so, whichever decision its flags were closed by', async () => {
    const w = await world();
    const { actionId } = await w.actor.mutation(api.inboxWrites.dismissFlags, { itemId: w.itemId });
    await pass(w, EVERY_TRY);
    await undo(w.actor, actionId);
    await undo(w.actor, await leadOf(w, 'reopen_flag'));
    await pass(w, 60_000);
    failing('reopen_flag', (n) => n > FLAGS_PER_PAGE);
    await undo(w.actor, await leadOf(w, 'dismiss_flag'));
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(FLAGS_PER_PAGE);
    expect(await w.item()).toMatchObject({ flagsUnfinished: 'opening' });
  });

  test('a hide undone, put back, restored, and that undone: nothing is open on what is hidden', async () => {
    const w = await world();
    const { actionId } = await w.setStatus(w.actor, 'hidden');
    await pass(w, EVERY_TRY);
    await undo(w.actor, actionId);
    const [shown] = await rows(w, 'restore');
    await undo(w.actor, shown?._id as string);
    const { actionId: restored } = await w.setStatus(w.actor, 'visible');
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    await undo(w.actor, restored);
    await pass(w, EVERY_TRY);
    expect(await w.t.run(async (ctx) => (await ctx.db.get(w.report))?.moderationStatus)).toBe(
      'hidden',
    );
    expect(await open(w)).toBe(0);
    await noDrift(w);
  });

  test('a hide restored while it was closing its flags: undone and put back, its flags go both ways with it', async () => {
    const w = await world();
    await w.setStatus(w.actor, 'hidden');
    const { actionId: shown } = await w.setStatus(w.actor, 'visible');
    // Undone, it's hidden again, and the flags the hide never got to close with it.
    await undo(w.actor, shown);
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    const newest = async () =>
      (await w.t.run((ctx) => ctx.db.query('moderationActions').collect()))
        .filter((r) => r.targetType === 'report')
        .at(-1)?._id as string;
    await undo(w.actor, await newest());
    expect(await open(w)).toBe(FLAGS_OPENED_AT_ONCE);
    await undo(w.actor, await newest());
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    await noDrift(w);
  });

  /** A restore-and-dismiss on a hide that was still closing its flags, all of them dismissed by it. */
  async function restoredAndDismissed() {
    const w = await world();
    await w.setStatus(w.actor, 'hidden');
    const { actionId } = await w.actor.mutation(api.inboxWrites.restoreAndDismiss, {
      itemId: w.itemId,
    });
    await pass(w, EVERY_TRY);
    return {
      w,
      actionId: actionId as string,
      undoNewest: async () => {
        const last = (await w.t.run((ctx) => ctx.db.query('moderationActions').collect()))
          .filter((r) => r.targetType === 'report')
          .at(-1);
        await undo(w.actor, last?._id as string);
      },
      statuses: () =>
        w.t.run(async (ctx) => {
          const flags = await Promise.all(w.flags.map((id) => ctx.db.get(id)));
          return [...new Set(flags.map((f) => f?.status))];
        }),
    };
  }

  test('a restore-and-dismiss undone, put back and undone again: none stays dismissed', async () => {
    const { w, undoNewest, statuses } = await restoredAndDismissed();
    await undoNewest();
    await undoNewest();
    await pass(w, EVERY_TRY);
    await undoNewest();
    await pass(w, EVERY_TRY);
    // Hidden again, by a hide that never finished closing them.
    expect(await statuses()).toEqual(['actioned']);
    await noDrift(w);
  });

  test('and where the first of those undos had given up, the last one starts on the flags again', async () => {
    const { w, actionId, undoNewest, statuses } = await restoredAndDismissed();
    failing('reopen_flag', () => true);
    await undoNewest();
    await pass(w, EVERY_TRY);
    expect(await metaOf(w, actionId)).toMatchObject({ flagsOpening: 'stopped' });
    expect(await statuses()).toEqual(['dismissed']);
    failing('', () => false);
    await undoNewest();
    await undoNewest();
    await pass(w, EVERY_TRY);
    expect(await statuses()).toEqual(['actioned']);
    expect(await metaOf(w, actionId)).not.toHaveProperty('flagsOpening');
    await noDrift(w);
  });
});

describe('when the item says nothing', () => {
  const NOTE = 'flagsUnfinished';

  test('once it is decided, though some never opened again', async () => {
    const w = await world();
    const { actionId } = await w.setStatus(w.actor, 'hidden');
    await pass(w, EVERY_TRY);
    failing('reopen_flag', (n) => n > FLAGS_OPENED_AT_ONCE);
    await undo(w.actor, actionId);
    await pass(w, EVERY_TRY);
    expect(await w.item()).toMatchObject({ [NOTE]: 'opening' });
    await w.colleague.mutation(api.inboxWrites.dismissFlags, { itemId: w.itemId });
    expect(await open(w)).toBe(0);
    expect(await w.item()).not.toHaveProperty(NOTE);
  });

  /** A dismissal that closed four of eight, and then no more. */
  async function halfDismissed() {
    PAGE_SEAM.sources = 2;
    const w = await world('report', 8);
    failing('dismiss_flag', (n) => n > 4);
    const { actionId } = await w.actor.mutation(api.inboxWrites.dismissFlags, { itemId: w.itemId });
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(4);
    expect(await w.item()).toMatchObject({ [NOTE]: 'closing' });
    failing('', () => false);
    return { w, actionId };
  }

  test('of a dismissal that didn’t finish, once it is undone', async () => {
    const { w, actionId } = await halfDismissed();
    await undo(w.actor, actionId as string);
    // Two of its four are open again, and two are on their way.
    expect(await open(w)).toBe(6);
    expect(await w.item()).not.toHaveProperty(NOTE);
  });

  test('of an undo that didn’t finish, once that is undone', async () => {
    const w = await world();
    const { actionId } = await w.actor.mutation(api.inboxWrites.dismissFlags, { itemId: w.itemId });
    await pass(w, EVERY_TRY);
    failing('reopen_flag', (n) => n > FLAGS_PER_PAGE);
    await undo(w.actor, actionId);
    await pass(w, EVERY_TRY);
    expect(await w.item()).toMatchObject({ [NOTE]: 'opening' });
    failing('', () => false);
    await w.flagNow(w.author);
    await undo(w.actor, await leadOf(w, 'reopen_flag'));
    await pass(w, EVERY_TRY);
    expect(await open(w)).toBe(0);
    expect(await w.item()).toMatchObject({ decided: null });
    expect(await w.item()).not.toHaveProperty(NOTE);
  });

  test.each(['a dismissal', 'a hide'])(
    'of %s that didn’t finish, when the only flag open came after it',
    async (which) => {
      PAGE_SEAM.sources = 2;
      const w = await world('report', 8);
      failing(which === 'a hide' ? 'resolve_flag' : 'dismiss_flag', (n) => n > 4);
      if (which === 'a hide') await w.setStatus(w.actor, 'hidden');
      else await w.actor.mutation(api.inboxWrites.dismissFlags, { itemId: w.itemId });
      await pass(w, EVERY_TRY);
      expect(await w.item()).toMatchObject({ [NOTE]: 'closing' });
      await w.flagNow(w.author);
      for (const [i, id] of w.flags.entries()) {
        if (await w.t.run(async (ctx) => (await ctx.db.get(id))?.status !== 'open')) continue;
        await w.t
          .withIdentity({ subject: `p${i}` })
          .mutation(api.contentFlags.retract, { flagId: id });
      }
      expect(await open(w)).toBe(0);
      expect(await w.item()).toMatchObject({ decided: null });
      expect(await w.item()).not.toHaveProperty(NOTE);
    },
  );
});
