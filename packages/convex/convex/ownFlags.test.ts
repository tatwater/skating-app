/**
 * **A flag about a staff member is somebody else's to read** (D688): every staff read, asked by the
 * moderator it's about and by another one. What the first may not learn is who sent it, why, their
 * words, which post it's on, or any link to it; what they are told is that one is waiting.
 *
 * The flags about them are sent by one person (`Tattler`) who flags nothing else, so nothing with that
 * name, those words or those ids in it can be there for another reason.
 */
import { convexTest } from 'convex-test';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { markReady, refreshPersonRow } from './lib/peopleRows';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const DAY = 86_400_000;
const NOTE = 'the words only another moderator reads';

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

async function person(t: T, name: string, role: 'member' | 'moderator' | 'admin' = 'member') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: name,
      displayName: name,
      username: name.toLowerCase(),
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now() - 400 * DAY,
    }),
  );
  return { id, as: t.withIdentity({ subject: name }) };
}
type Person = Awaited<ReturnType<typeof person>>;

async function report(t: T, authorId: Id<'profiles'>, waterBodyId: Id<'waterBodies'>) {
  const now = Date.now();
  return t.run((ctx) =>
    ctx.db.insert('reports', {
      authorId,
      waterBodyId,
      point: { lat: 0.5, lng: 0.5 },
      skateEndTime: now - DAY,
      reportTime: now,
      source: 'native' as const,
      iceTypes: [],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible' as const,
      hazardIdsCreated: [],
      createdAt: now,
      updatedAt: now,
    }),
  );
}

async function lake(t: T) {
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

/**
 * Two moderators and an admin. One skater's report flagged by `Neighbor`, which everybody reads; then
 * what `Tattler` sent about `who`: their report, their comment, and them.
 */
async function scene(t: T, who: 'moderator' | 'admin' = 'moderator') {
  const flagged = await person(t, 'Mo', who);
  const other = await person(t, 'Bo', 'moderator');
  const skater = await person(t, 'Skater');
  const neighbor = await person(t, 'Neighbor');
  const tattler = await person(t, 'Tattler');
  const waterBodyId = await lake(t);
  const theirs = await report(t, skater.id, waterBodyId);
  const ownReport = await report(t, flagged.id, waterBodyId);
  const ownComment = await t.run((ctx) =>
    ctx.db.insert('comments', {
      reportId: theirs,
      authorId: flagged.id,
      body: 'Nice one',
      source: 'native' as const,
      moderationStatus: 'visible' as const,
      createdAt: Date.now(),
    }),
  );
  await neighbor.as.mutation(api.contentFlags.flag, {
    targetType: 'report',
    targetId: theirs,
    reason: 'spam',
  });
  const own: Id<'contentFlags'>[] = [];
  for (const [targetType, targetId] of [
    ['report', ownReport],
    ['comment', ownComment],
    ['user', flagged.id],
  ] as const) {
    own.push(
      await tattler.as.mutation(api.contentFlags.flag, {
        targetType,
        targetId,
        reason: 'harassment',
        note: NOTE,
      }),
    );
  }
  return { flagged, other, skater, neighbor, tattler, waterBodyId, theirs, ownReport, own };
}

const itemsOf = (t: T) => t.run((ctx) => ctx.db.query('inboxItems').collect());
const ownItems = async (t: T, who: Person) =>
  (await itemsOf(t)).filter((i) => i.kind === 'flag' && i.subjectUserId === who.id);

/** Each of these, anywhere in an answer, names the flag, its sender, their words or its item. */
async function secrets(t: T, s: Awaited<ReturnType<typeof scene>>): Promise<string[]> {
  return [
    NOTE,
    'Tattler',
    s.tattler.id,
    ...s.own,
    ...(await ownItems(t, s.flagged)).map((i) => i._id),
  ];
}

const dayStart = () => Date.now() - DAY;

/** Every staff read of flags, by name. */
function reads(s: Awaited<ReturnType<typeof scene>>) {
  return {
    all: (as: T) => as.query(api.inbox.listPage, { lane: 'all' }),
    lane: (as: T) => as.query(api.inbox.listPage, { lane: 'contentFlags' }),
    decided: (as: T) => as.query(api.inbox.listPage, { lane: 'decided' }),
    byPerson: (as: T) =>
      as.query(api.inbox.listPage, {
        lane: 'all',
        filter: { subjectUserId: s.flagged.id },
      }),
    byBody: (as: T) =>
      as.query(api.inbox.listPage, { lane: 'all', filter: { waterBodyId: s.waterBodyId } }),
    byAge: (as: T) => as.query(api.inbox.listPage, { lane: 'all', filter: { minAgeDays: 0 } }),
    tail: (as: T) => as.query(api.inbox.tail, { lane: 'contentFlags' }),
    ...Object.fromEntries(
      s.own.map((id, i) => [
        `item${i}`,
        (as: T) => as.query(api.inbox.item, { ref: `flag:${id}` }),
      ]),
    ),
    listFlags: (as: T) => as.query(api.moderation.listFlags, {}),
    feed: (as: T) => as.query(api.moderation.listActions, {}),
    flagHistory: (as: T) =>
      as.query(api.moderation.listActions, {
        targetType: 'contentFlag',
        targetId: s.own[0] as string,
      }),
    person: (as: T) => as.query(api.people.person, { userId: s.flagged.id }),
    history: (as: T) => as.query(api.people.history, { userId: s.flagged.id }),
    decisions: (as: T) => as.query(api.people.decisions, { userId: s.other.id }),
    record: (as: T) =>
      as.query(api.contentRecord.item, { targetType: 'report', targetId: s.ownReport }),
  } as Record<string, (as: T) => Promise<unknown>>;
}

async function decideAll(t: T, s: Awaited<ReturnType<typeof scene>>) {
  for (const item of await ownItems(t, s.flagged)) {
    await s.other.as.mutation(api.inboxWrites.dismissFlags, { itemId: item._id });
  }
}

let t: T;
beforeEach(() => {
  t = harness();
});

describe('a flag about the moderator reading', () => {
  for (const role of ['moderator', 'admin'] as const) {
    test(`no staff read names it, its sender or their words, for a ${role}`, async () => {
      const s = await scene(t, role);
      const hidden = await secrets(t, s);
      for (const decided of [false, true]) {
        if (decided) await decideAll(t, s);
        const found: string[] = [];
        for (const [name, read] of Object.entries(reads(s))) {
          const answer = JSON.stringify(await read(s.flagged.as as unknown as T));
          for (const secret of hidden) {
            // The address they asked by is theirs already; the answer may not say more.
            if (answer.includes(secret)) found.push(`${name}: ${secret}`);
          }
        }
        expect(found, decided ? 'once decided' : 'while open').toEqual([]);
      }
    });
  }

  test('the page of whoever flagged them counts only the flags they can read', async () => {
    const t = convexTest(schema, modules);
    const s = await scene(t);
    await s.tattler.as.mutation(api.contentFlags.flag, {
      targetType: 'report',
      targetId: s.theirs,
      reason: 'spam',
    });
    // One from before flags were stamped with who they are about is theirs all the same.
    await t.run((ctx) =>
      ctx.db.patch(s.own[0] as Id<'contentFlags'>, { subjectUserId: undefined }),
    );
    const filed = async (who: Person) =>
      (await who.as.query(api.people.person, { userId: s.tattler.id }))?.rights.flagsFiled;
    expect(await filed(s.flagged)).toEqual({ count: 1, capped: false });
    expect(await filed(s.other)).toEqual({ count: 4, capped: false });
  });

  test('another moderator reads all of it, as before', async () => {
    const s = await scene(t);
    const as = s.other.as as unknown as T;
    const list = JSON.stringify(await reads(s).all?.(as));
    for (const i of await ownItems(t, s.flagged)) expect(list).toContain(i._id);
    const item = await s.other.as.query(api.inbox.item, { ref: `flag:${s.own[0]}` });
    expect(JSON.stringify(item)).toContain(NOTE);
    expect(JSON.stringify(item)).toContain('Tattler');
    const page = await s.other.as.query(api.people.person, { userId: s.flagged.id });
    expect(page?.open.flags).toHaveLength(3);
    expect(page?.flagAboutYou).toBeUndefined();
    const lanes = await s.other.as.query(api.inbox.lanes, { dayStart: dayStart() });
    expect(lanes.aboutYou).toBeUndefined();
    expect(lanes.allOpen).toBe(4);
    await decideAll(t, s);
    const history = await s.other.as.query(api.people.history, { userId: s.flagged.id });
    expect(history?.rows.filter((r) => r.action === 'dismiss_flag')).toHaveLength(3);
  });
});

describe('the one line', () => {
  test('says one waits, and nothing once it has been decided', async () => {
    const s = await scene(t);
    const lanes = () => s.flagged.as.query(api.inbox.lanes, { dayStart: dayStart() });
    const item = () => s.flagged.as.query(api.inbox.item, { ref: `flag:${s.own[0]}` });
    expect((await lanes()).aboutYou).toBe(true);
    expect(await item()).toEqual({ item: null, aboutYou: true, pending: expect.any(Boolean) });
    await decideAll(t, s);
    expect((await lanes()).aboutYou).toBeUndefined();
    expect(await item()).toEqual({ item: null, pending: expect.any(Boolean) });
  });

  test('a skater’s own ask isn’t taken for one', async () => {
    const s = await scene(t);
    await t.run(async (ctx) => {
      for (const i of await ctx.db.query('inboxItems').collect()) {
        if (i.subjectUserId === s.flagged.id) await ctx.db.patch(i._id, { kind: 'request' });
      }
    });
    expect(
      (await s.flagged.as.query(api.inbox.lanes, { dayStart: dayStart() })).aboutYou,
    ).toBeUndefined();
  });
});

describe('the figures', () => {
  test('match the rows the moderator is shown, lane by lane and tab by tab', async () => {
    const s = await scene(t);
    const check = async (who: Person) => {
      const figures = await who.as.query(api.inbox.lanes, { dayStart: dayStart() });
      for (const lane of figures.lanes) {
        for (const [facet, n] of Object.entries(lane.facets)) {
          const page = await who.as.query(api.inbox.listPage, { lane: lane.lane, facet });
          expect(page.rows, `${lane.lane} ${facet}`).toHaveLength(n);
        }
        for (const age of lane.olderThan) expect(age.count.count).toBeLessThanOrEqual(lane.open);
        const all = await who.as.query(api.inbox.listPage, { lane: lane.lane });
        expect(lane.oldestFiledAt).toBe(
          all.rows.length === 0 ? null : Math.min(...all.rows.map((r) => r.filedAt)),
        );
      }
      const all = await who.as.query(api.inbox.listPage, { lane: 'all' });
      expect(all.rows).toHaveLength(figures.allOpen);
      const decided = await who.as.query(api.inbox.listPage, { lane: 'decided' });
      expect(decided.rows).toHaveLength(figures.decided);
      expect(figures.today.count).toBe(figures.decided);
      const today = await who.as.query(api.inbox.today, { dayStart: dayStart() });
      expect(today.decided).toHaveLength(figures.decided);
      expect(today.filed).toHaveLength(figures.allOpen + figures.decided);
      expect(today.openAtStart).toBe(0);
      const overview = await who.as.query(api.console.overview, {});
      expect(overview.inbox.contentFlags.count).toBe(
        figures.lanes.find((l) => l.lane === 'contentFlags')?.open,
      );
      return figures;
    };
    expect((await check(s.flagged)).allOpen).toBe(1);
    expect((await check(s.other)).allOpen).toBe(4);
    await decideAll(t, s);
    expect(await check(s.flagged)).toMatchObject({ allOpen: 1, decided: 0 });
    expect(await check(s.other)).toMatchObject({ allOpen: 1, decided: 3 });
  });

  test('Metrics and People count the flags the moderator can read', async () => {
    const s = await scene(t);
    const metrics = (who: Person) => who.as.query(api.metrics.keepingUp, {});
    expect((await metrics(s.flagged)).keepingUp.openFlags?.total).toBe(1);
    expect((await metrics(s.other)).keepingUp.openFlags?.total).toBe(4);
    const flaggedLane = async (who: Person) => {
      const page = await who.as.query(api.people.listPage, { lane: 'flagged' });
      return page.rows.map((r) => r.userId);
    };
    expect(await flaggedLane(s.flagged)).not.toContain(s.flagged.id);
  });
});

describe('their own person page', () => {
  test('says one waits, and no figure', async () => {
    const s = await scene(t);
    const page = await s.flagged.as.query(api.people.person, { userId: s.flagged.id });
    expect(page?.flagAboutYou).toBe(true);
    expect(page?.strip.openFlags).toBeNull();
    expect(page?.open.flags).toEqual([]);
    await decideAll(t, s);
    const after = await s.flagged.as.query(api.people.person, { userId: s.flagged.id });
    expect(after?.flagAboutYou).toBeUndefined();
    expect(after?.strip.openFlags).toBeNull();
  });
});

describe('their own support ticket', () => {
  const ticketOf = async (who: Person, by: Person) => {
    const id = await who.as.mutation(api.support.create, { category: 'bug', body: 'It broke' });
    const read = await by.as.query(api.inbox.item, { ref: `ticket:${id}` });
    if (read.item?.kind !== 'ticket') throw new Error('no ticket');
    return read.item;
  };

  test('lists and counts no flag about them, where a colleague’s read does', async () => {
    const s = await scene(t);
    const own = await ticketOf(s.flagged, s.flagged);
    expect(own.person?.openFlags).toBeNull();
    for (const secret of await secrets(t, s)) expect(JSON.stringify(own)).not.toContain(secret);
    const theirs = await ticketOf(s.flagged, s.other);
    expect(theirs.person?.openFlags).toEqual({ count: 3, capped: false });
    expect(JSON.stringify(theirs)).toContain(s.own[0]);
  });
});

describe('the ways round the one line', () => {
  test('the record of an alert about them is in no Machinery read, and is in an admin colleague’s', async () => {
    const s = await scene(t, 'admin');
    const boss = await person(t, 'Ada', 'admin');
    // One open flag each on a post: the scene's own would stand in the way.
    await t.run(async (ctx) => {
      for (const id of s.own) await ctx.db.delete(id);
    });
    const ids: Id<'contentFlags'>[] = [];
    for (const targetId of [s.ownReport, s.theirs]) {
      ids.push(
        await s.tattler.as.mutation(api.contentFlags.flag, {
          targetType: 'report',
          targetId,
          reason: 'unsafe_false_report',
          note: NOTE,
        }),
      );
    }
    // The sender writes each record itself, address or none.
    const rows = await vi.waitFor(async () => {
      const all = await t.run((ctx) => ctx.db.query('staffEmails').collect());
      expect(all).toHaveLength(2);
      return all;
    });
    const ownRow = rows.find((r) => r.ref === `flag:${ids[0]}`);
    const otherRow = rows.find((r) => r.ref === `flag:${ids[1]}`);
    const list = async (who: Person) =>
      (await who.as.query(api.machineryNotifications.staffMail, { day: Date.now() })).mail;
    const byId = (who: Person) =>
      who.as.query(api.machineryNotifications.staffMailRecord, { id: ownRow?._id as string });
    const byRef = async (who: Person) =>
      (
        await who.as.query(api.machineryNotifications.lookupEmailRef, {
          code: ownRow?.refCode as string,
        })
      ).matches;
    expect((await list(s.flagged)).map((r) => r.id)).toEqual([otherRow?._id]);
    expect(await byId(s.flagged)).toBeNull();
    expect(await byRef(s.flagged)).toEqual([]);
    expect(await list(boss)).toHaveLength(2);
    expect(await byId(boss)).toMatchObject({ kind: 'safetyFlag' });
    expect(await byRef(boss)).toHaveLength(1);
  });

  test('a colleague’s totals count no decision their list leaves out', async () => {
    const s = await scene(t);
    await t.run(async (ctx) => {
      for (const who of [s.flagged, s.other]) await refreshPersonRow(ctx, who.id);
      for (const job of ['rows', 'flagSubjects', 'undoChains'] as const) await markReady(ctx, job);
    });
    await decideAll(t, s);
    const neighbors = (await itemsOf(t)).find((i) => i.kind === 'flag' && i.status === 'open');
    await s.other.as.mutation(api.inboxWrites.dismissFlags, {
      itemId: neighbors?._id as Id<'inboxItems'>,
    });
    const figures = async (who: Person) => {
      const stats = await who.as.query(api.people.staffStats, { userId: s.other.id });
      const lane = await who.as.query(api.people.listPage, { lane: 'staff' });
      const row = lane?.rows.find((r) => r?.userId === s.other.id);
      return {
        list: (await who.as.query(api.people.decisions, { userId: s.other.id }))?.rows.length,
        week: stats?.weeks.at(-1)?.count,
        lane: row?.staff?.decisionsThisWeek.count,
      };
    };
    expect(await figures(s.flagged)).toEqual({ list: 1, week: 1, lane: 1 });
    expect(await figures(s.other)).toEqual({ list: 4, week: 4, lane: 4 });
  });

  test('a flag never stamped with its person is still found in a history', async () => {
    const s = await scene(t);
    await decideAll(t, s);
    await t.run(async (ctx) => {
      for (const id of s.own) await ctx.db.patch(id, { subjectUserId: undefined });
    });
    for (const name of ['feed', 'history', 'decisions', 'flagHistory']) {
      const answer = JSON.stringify(await reads(s)[name]?.(s.flagged.as as unknown as T));
      for (const id of s.own) expect(answer, name).not.toContain(id);
    }
  });

  test('undoing a hide says nowhere which flags on the post it left closed', async () => {
    const s = await scene(t);
    const row = await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        actorId: s.other.id,
        action: 'restore' as const,
        targetType: 'report',
        targetId: s.ownReport,
        reason: 'Undo',
        metadata: { priorStatus: 'hidden', flagsLeftClosed: [{ flagId: s.own[0], why: 'x' }] },
        createdAt: Date.now(),
      }),
    );
    const { feed, decisions } = reads(s);
    for (const read of [feed, decisions]) {
      const answer = JSON.stringify(await read?.(s.flagged.as as unknown as T));
      expect(answer).toContain(row);
      expect(answer).toContain('"priorStatus":"hidden"');
      expect(answer).not.toContain(s.own[0]);
      expect(answer).not.toContain('flagsLeftClosed');
    }
  });

  test('a page keeps its place when the first flag about them comes in behind it', async () => {
    const s = await scene(t);
    const stranger = await person(t, 'Newcomer', 'moderator');
    const first = await stranger.as.query(api.inbox.listPage, { lane: 'all', pageSize: 1 });
    await s.neighbor.as.mutation(api.contentFlags.flag, {
      targetType: 'user',
      targetId: stranger.id,
      reason: 'spam',
    });
    const seen = first.rows.map((r) => r.itemId);
    let cursor = first.continueCursor;
    for (let i = 0; i < 6; i++) {
      const page = await stranger.as.query(api.inbox.listPage, {
        lane: 'all',
        pageSize: 1,
        cursor,
      });
      seen.push(...page.rows.map((r) => r.itemId));
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    expect(new Set(seen).size).toBe(4);
  });
});

describe('the safety alert’s email', () => {
  /** What a dangerously-false flag on `targetId` sends, as it's queued. */
  const sent = async (s: Awaited<ReturnType<typeof scene>>, targetId: Id<'reports'>) => {
    await s.tattler.as.mutation(api.contentFlags.flag, {
      targetType: 'report',
      targetId,
      reason: 'unsafe_false_report',
      note: NOTE,
    });
    const jobs = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const mail = jobs.filter((j) => j.name.includes('operatorAlerts'));
    expect(mail).toHaveLength(1);
    // The words that leave; the record's own reference is what keeps the record from that person.
    return JSON.stringify(mail[0]?.args[0]?.hud);
  };

  test('about somebody on staff it says only that one is waiting: it may reach them', async () => {
    const s = await scene(t);
    const said = await sent(s, s.ownReport);
    for (const secret of [NOTE, 'Tattler', 'flag:', 'Mo', 'afety flag', 'alsely']) {
      expect(said).not.toContain(secret);
    }
    expect(said).toContain('A flag about somebody on staff is waiting');
  });

  test('about a skater it says everything, as before', async () => {
    const s = await scene(t);
    const said = await sent(s, s.theirs);
    for (const fact of [NOTE, 'Tattler', 'flag:', 'Lake Morey']) expect(said).toContain(fact);
  });
});
