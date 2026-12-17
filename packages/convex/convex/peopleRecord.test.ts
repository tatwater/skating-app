/**
 * A person's record on the People page: History (the union of what was done to them and to their
 * content, ledger rows for holders only), a staffer's Decisions and strip, and the reports trend.
 */
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { writeAudit } from './lib/audit';
import { PERSON_APPEAL_TICKETS, readPersonAppeals } from './lib/peopleFigures';
import { markReady, refreshPersonRow } from './lib/peopleRows';
import { ReadBudget, ROW_MAX } from './lib/readBudget';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
/** A Saturday in the season: 14 November 2026, noon UTC. */
const T0 = Date.UTC(2026, 10, 14, 12);
type T = ReturnType<typeof convexTest>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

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

async function seed(t: T, subject: string, over: Partial<Doc<'profiles'>> = {}) {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now() - 400 * DAY,
      ...over,
    });
    await refreshPersonRow(ctx, id);
    return id;
  });
}

const as = (t: T, subject: string) => t.withIdentity({ subject });

async function setup() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await markReady(ctx, 'rows');
    await markReady(ctx, 'flagSubjects');
    await markReady(ctx, 'undoChains');
  });
  const bodyId = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Mascoma Lake',
      searchText: 'Mascoma Lake',
      type: 'lakePond' as const,
      source: 'osm' as const,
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
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  );
  return { t, bodyId };
}

function report(
  t: T,
  authorId: Id<'profiles'>,
  bodyId: Id<'waterBodies'>,
  over: Partial<Doc<'reports'>> = {},
) {
  return t.run((ctx) =>
    ctx.db.insert('reports', {
      authorId,
      waterBodyId: bodyId,
      point: { lat: 0.5, lng: 0.5 },
      skateEndTime: Date.now(),
      reportTime: Date.now(),
      source: 'native' as const,
      iceTypes: [{ type: 'black_ice' as const }],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible' as const,
      hazardIdsCreated: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...over,
    }),
  );
}

describe('people.history', () => {
  test('what was done to them, to their content and its reversal, and decisions on flags about them', async () => {
    const { t, bodyId } = await setup();
    await seed(t, 'matt', { role: 'moderator' });
    await seed(t, 'sarah', { role: 'moderator' });
    await seed(t, 'filer');
    const rob = await seed(t, 'rob');
    const r1 = await report(t, rob, bodyId);
    const matt = as(t, 'matt');
    await matt.mutation(api.moderation.setPostingPermission, {
      userId: rob,
      permission: 'comments',
      allowed: false,
      reason: 'name-calling',
    });
    vi.advanceTimersByTime(60_000);
    await matt.mutation(api.moderation.setModerationStatus, {
      targetType: 'report',
      targetId: r1,
      status: 'hidden',
      reason: 'unsafe claim',
    });
    vi.advanceTimersByTime(60_000);
    await as(t, 'sarah').mutation(api.moderation.setModerationStatus, {
      targetType: 'report',
      targetId: r1,
      status: 'visible',
      reason: 'it was fine',
    });
    vi.advanceTimersByTime(60_000);
    const flagId = await as(t, 'filer').mutation(api.contentFlags.flag, {
      targetType: 'report',
      targetId: r1,
      reason: 'spam',
    });
    await matt.mutation(api.moderation.resolveFlag, {
      flagId,
      resolution: 'dismissed',
      reason: 'no',
    });
    const h = await matt.query(api.people.history, { userId: rob });
    expect(h?.rows.map((r) => r.action)).toEqual([
      'dismiss_flag',
      'restore',
      'hide',
      'set_posting_permission',
    ]);
    expect(h?.capped).toBe(false);
    expect(h?.createdAt).toBe((await t.run((ctx) => ctx.db.get(rob)))?.createdAt);
    expect(h?.rows[1]?.actor?.username).toBe('sarah');
    expect(h?.rows.every((r) => typeof r.id === 'string' && r.undo !== undefined)).toBe(true);
    // A short read says it is capped, and keeps only what is newer than what it couldn't read.
    const short = await matt.query(api.people.history, { userId: rob, limit: 1 });
    expect(short?.rows.map((r) => r.action)).toEqual(['dismiss_flag']);
    expect(short?.capped).toBe(true);
  });

  test('ledger rows reach a holder only — in History and in Decisions', async () => {
    const { t } = await setup();
    await seed(t, 'holder', { role: 'admin', canEditLedger: true });
    await seed(t, 'plain', { role: 'admin' });
    const sarah = await seed(t, 'sarah', { role: 'admin' });
    await as(t, 'holder').mutation(api.ledger.grantEditor, { userId: sarah });
    const seen = await as(t, 'holder').query(api.people.history, { userId: sarah });
    expect(seen?.rows.map((r) => r.action)).toEqual(['grant_ledger_editor']);
    const hidden = await as(t, 'plain').query(api.people.history, { userId: sarah });
    expect(hidden?.rows).toEqual([]);
    const holderId = (await t.run((ctx) => ctx.db.query('profiles').collect())).find(
      (p) => p.username === 'holder',
    )?._id as Id<'profiles'>;
    expect(
      (await as(t, 'holder').query(api.people.decisions, { userId: holderId }))?.rows.map(
        (r) => r.action,
      ),
    ).toEqual(['grant_ledger_editor']);
    expect((await as(t, 'plain').query(api.people.decisions, { userId: holderId }))?.rows).toEqual(
      [],
    );
    const stats = await as(t, 'plain').query(api.people.staffStats, { userId: holderId });
    expect(stats?.decisions.thisWeek.count).toBe(0);
  });
});

describe('people.staffStats and people.decisions', () => {
  test('decisions leave out their own skater actions; undone by others; time to decide; overturned; staff since', async () => {
    const { t, bodyId } = await setup();
    await seed(t, 'adm', { role: 'admin' });
    const matt = await seed(t, 'matt', { role: 'member' });
    await seed(t, 'filer');
    const skater = await seed(t, 'skater');
    // Made a moderator: the grant row is "staff since".
    vi.advanceTimersByTime(1_000);
    const sinceAt = Date.now();
    await as(t, 'adm').mutation(api.admin.grantRole, { userId: matt, role: 'moderator' });
    vi.advanceTimersByTime(DAY);
    // A flag filed an hour before Matt dismisses it.
    const r1 = await report(t, skater, bodyId);
    vi.advanceTimersByTime(1_000);
    const flagId = await as(t, 'filer').mutation(api.contentFlags.flag, {
      targetType: 'report',
      targetId: r1,
      reason: 'spam',
    });
    vi.advanceTimersByTime(60 * 60_000);
    await as(t, 'matt').mutation(api.moderation.resolveFlag, {
      flagId,
      resolution: 'dismissed',
      reason: 'ok',
    });
    // A hide the admin restores: overturned by someone else.
    await as(t, 'matt').mutation(api.moderation.setModerationStatus, {
      targetType: 'report',
      targetId: r1,
      status: 'hidden',
      reason: 'claim',
    });
    await as(t, 'adm').mutation(api.moderation.setModerationStatus, {
      targetType: 'report',
      targetId: r1,
      status: 'visible',
      reason: 'fine',
    });
    // A restriction the admin undoes.
    await as(t, 'matt').mutation(api.moderation.setPostingPermission, {
      userId: skater,
      permission: 'hazards',
      allowed: false,
      reason: 'pins',
    });
    const restriction = (await t.run((ctx) => ctx.db.query('moderationActions').collect())).find(
      (r) => r.action === 'set_posting_permission',
    );
    await as(t, 'adm').mutation(api.undo.run, {
      actionId: restriction?._id as Id<'moderationActions'>,
    });
    // Matt's own skater action: not a decision.
    await t.run((ctx) =>
      writeAudit(ctx, {
        actorId: matt,
        action: 'author_delete',
        targetType: 'report',
        targetId: 'own',
        reason: 'mine',
      }),
    );

    const s = await as(t, 'adm').query(api.people.staffStats, { userId: matt });
    expect(s?.decisions.thisWeek).toEqual({ count: 3, capped: false });
    expect(s?.decisions.undoneByOthers).toMatchObject({ count: 1, capped: false });
    expect(s?.timeToDecide).toEqual({ medianMs: 60 * 60_000, decided: 1, capped: false });
    expect(
      (await as(t, 'adm').query(api.people.staffSeason, { userId: matt }))?.overturned,
    ).toEqual({
      count: 2,
      capped: false,
    });
    expect(s?.staffSince).toEqual({ at: sinceAt, role: 'moderator' });
    expect(s?.roleSince).toEqual({ at: sinceAt, role: 'moderator' });
    expect(s?.weeks).toHaveLength(9);
    expect(s?.weeks[8]?.count).toBe(3);
    expect(await as(t, 'adm').query(api.people.staffSeason, { userId: matt })).toMatchObject({
      season: 2026,
      opensOn: '2026-10-01',
      empty: false,
    });
    const d = await as(t, 'adm').query(api.people.decisions, { userId: matt });
    if (!d) throw new Error('no such person');
    expect(d.rows.map((r) => r.action)).not.toContain('author_delete');
    expect(d.rows).toHaveLength(3);
    // Not staff: no strip. The first admin, with no grant row: not recorded.
    expect(await as(t, 'adm').query(api.people.staffStats, { userId: skater })).toBeNull();
    const admId = (await t.run((ctx) => ctx.db.query('profiles').collect())).find(
      (p) => p.username === 'adm',
    )?._id as Id<'profiles'>;
    const first = await as(t, 'adm').query(api.people.staffStats, { userId: admId });
    expect(first?.staffSince).toBeNull();
    expect(first?.roleSince).toBeNull();
  });

  test('between 1 July and 1 October the season is honestly empty', async () => {
    vi.setSystemTime(Date.UTC(2026, 7, 15, 12));
    const { t } = await setup();
    const mod = await seed(t, 'mod', { role: 'moderator' });
    const s = await as(t, 'mod').query(api.people.staffSeason, { userId: mod });
    expect(s?.overturned).toBeNull();
    expect(s).toMatchObject({ season: 2026, opensOn: '2026-10-01', empty: true });
    // A past season, chosen: read whole, in its own range.
    const past = await as(t, 'mod').query(api.people.staffSeason, { userId: mod, season: 2025 });
    expect(past?.overturned).toEqual({ count: 0, capped: false });
    // A season no one can name — past what a date can hold, or not a whole year — is this season,
    // never a thrown date error or an empty past.
    for (const season of [300_000, 2025.5]) {
      expect(
        await as(t, 'mod').query(api.people.staffSeason, { userId: mod, season }),
      ).toMatchObject({ season: 2026, empty: true });
    }
  });
});

describe('a staffer’s weeks on the reader’s days (the time pass’s leftovers)', () => {
  const NY = 'America/New_York';
  const HOUR = 3_600_000;
  /** A decision `matt` made at `at` (an instant). */
  const decide = (t: T, matt: Id<'profiles'>, at: number) =>
    t.run((ctx) =>
      writeAudit(ctx, {
        actorId: matt,
        action: 'hide',
        targetType: 'report',
        targetId: `r-${at}`,
        reason: 'claim',
        createdAt: at,
      }),
    );

  test('cuts the nine weeks on the reader’s calendar days, the Staff lane’s week the same', async () => {
    const { t } = await setup();
    await seed(t, 'adm', { role: 'admin' });
    const matt = await seed(t, 'matt', { role: 'moderator' });
    // T0 is Saturday 14 Nov, 07:00 in New York. 04:30 UTC on the 14th is the 13th's night there;
    // 03:00 UTC on 8 Nov is 7 Nov's evening there — this UTC week, last week in New York.
    await decide(t, matt, Date.UTC(2026, 10, 14, 4, 30));
    await decide(t, matt, Date.UTC(2026, 10, 8, 3));
    // 04:30 UTC on 8 Nov: 23:30 on the 7th in New York, in the last hour of the week holding the
    // 25-hour 1 Nov — 168 hours from its start would leave it out of every week.
    await decide(t, matt, Date.UTC(2026, 10, 8, 4, 30));
    const stats = (timeZone?: string) =>
      as(t, 'adm').query(api.people.staffStats, {
        userId: matt,
        now: T0,
        ...(timeZone === undefined ? {} : { timeZone }),
      });
    const utc = await stats();
    expect(utc?.decisions.thisWeek).toEqual({ count: 3, capped: false });
    expect(utc?.weeks.at(-1)?.from).toBe(Date.UTC(2026, 10, 8));
    expect(await stats('UTC')).toEqual(utc);
    const ny = await stats(NY);
    expect(ny?.decisions.thisWeek).toEqual({ count: 1, capped: false });
    expect(ny?.weeks.map((w) => w.count).slice(-2)).toEqual([2, 1]);
    // Each week starts at a New York midnight; the week holding 1 Nov (clocks back) is 169 hours.
    const from = (ny?.weeks ?? []).map((w) => w.from);
    expect(from.at(-1)).toBe(Date.UTC(2026, 10, 8, 5));
    expect(from.at(-2)).toBe(Date.UTC(2026, 10, 1, 4));
    expect(from.at(-3)).toBe(Date.UTC(2026, 9, 25, 4));
    expect(((from.at(-1) ?? 0) - (from.at(-2) ?? 0)) / HOUR).toBe(169);
    expect(((from.at(-2) ?? 0) - (from.at(-3) ?? 0)) / HOUR).toBe(168);
    expect(from).toHaveLength(9);
    // UTC+14: it's already Sunday the 15th there, so this week began 9 Nov there (10:00 UTC on the 8th).
    const east = await stats('Etc/GMT-14');
    expect(east?.weeks.at(-1)?.from).toBe(Date.UTC(2026, 10, 8, 10));
    expect(east?.decisions.thisWeek.count).toBe(1);
    // The Staff lane's column counts the same week as the strip, in the same zone.
    const lane = await as(t, 'adm').query(api.people.listPage, {
      lane: 'staff',
      now: T0,
      timeZone: NY,
    });
    expect(lane.rows.find((r) => r.userId === matt)?.staff?.decisionsThisWeek).toEqual(
      ny?.decisions.thisWeek,
    );
    const utcLane = await as(t, 'adm').query(api.people.listPage, { lane: 'staff', now: T0 });
    expect(utcLane.rows.find((r) => r.userId === matt)?.staff?.decisionsThisWeek).toEqual(
      utc?.decisions.thisWeek,
    );
  });

  test('refuses a zone that isn’t a named one, on the strip and on the Staff lane', async () => {
    const { t } = await setup();
    await seed(t, 'adm', { role: 'admin' });
    const matt = await seed(t, 'matt', { role: 'moderator' });
    for (const timeZone of ['+05:00', 'Etc/Unknown', 'Mars/Olympus']) {
      await expect(
        as(t, 'adm').query(api.people.staffStats, { userId: matt, timeZone }),
      ).rejects.toThrow('That time zone isn’t one we know');
      await expect(
        as(t, 'adm').query(api.people.listPage, { lane: 'staff', timeZone }),
      ).rejects.toThrow('That time zone isn’t one we know');
    }
  });
});

describe('people.reportTrend', () => {
  test('kept, hidden and edited; months before the account are absent; an author’s deletion is neither', async () => {
    const { t, bodyId } = await setup();
    await seed(t, 'mod', { role: 'moderator' });
    const rob = await seed(t, 'rob', { createdAt: Date.UTC(2026, 8, 20) });
    await report(t, rob, bodyId, { skateEndTime: Date.UTC(2026, 9, 3) });
    await report(t, rob, bodyId, { skateEndTime: Date.UTC(2026, 10, 2), editedAt: 1 });
    await report(t, rob, bodyId, {
      skateEndTime: Date.UTC(2026, 10, 9),
      moderationStatus: 'hidden',
    });
    await report(t, rob, bodyId, {
      skateEndTime: Date.UTC(2026, 10, 10),
      moderationStatus: 'removed',
      authorDeletedAt: 1,
    });
    const r = await as(t, 'mod').query(api.people.reportTrend, { userId: rob });
    expect(r?.months).toEqual([
      { month: '2026-09', kept: 0, hidden: 0 },
      { month: '2026-10', kept: 1, hidden: 0 },
      { month: '2026-11', kept: 1, hidden: 1 },
    ]);
    expect(r?.total).toEqual({ count: 3, capped: false });
    expect(r?.hidden).toEqual({ count: 1, capped: false });
    expect(r?.edited).toEqual({ count: 1, capped: false });
    expect(r?.monthsCapped).toBe(false);
    const short = await as(t, 'mod').query(api.people.reportTrend, { userId: rob, months: 1 });
    expect(short?.months.map((m) => m.month)).toEqual(['2026-11']);
  });

  test('a month is the reader’s: the evening of 31 October in New York is October, and an unknown zone reads UTC', async () => {
    const { t, bodyId } = await setup();
    await seed(t, 'mod', { role: 'moderator' });
    const rob = await seed(t, 'rob', { createdAt: Date.UTC(2026, 8, 20) });
    // 02:00 UTC on 1 November is 22:00 on 31 October in New York.
    await report(t, rob, bodyId, { skateEndTime: Date.UTC(2026, 10, 1, 2) });
    const now = Date.UTC(2026, 10, 15);
    const months = async (timeZone?: string) =>
      (
        await as(t, 'mod').query(api.people.reportTrend, {
          userId: rob,
          now,
          months: 2,
          ...(timeZone !== undefined && { timeZone }),
        })
      )?.months;
    expect(await months('America/New_York')).toEqual([
      { month: '2026-10', kept: 1, hidden: 0 },
      { month: '2026-11', kept: 0, hidden: 0 },
    ]);
    expect(await months()).toEqual([
      { month: '2026-10', kept: 0, hidden: 0 },
      { month: '2026-11', kept: 1, hidden: 0 },
    ]);
    expect(await months('Not/AZone')).toEqual(await months('UTC'));
    // Far east, the account's own month starts the window (20 Sep is 20 Sep there too) and now is
    // still November.
    expect((await months('Etc/GMT-14'))?.map((m) => m.month)).toEqual(['2026-10', '2026-11']);
  });
});

describe('time to decide on rows from before they recorded the filing', () => {
  test('a flag decision reads its flag; a drawn body’s, unknown, makes the median not recorded', async () => {
    const { t } = await setup();
    await seed(t, 'adm', { role: 'admin' });
    const mod = await seed(t, 'mod', { role: 'moderator' });
    const filer = await seed(t, 'filer');
    const flagId = await t.run((ctx) =>
      ctx.db.insert('contentFlags', {
        flaggerId: filer,
        targetType: 'user',
        targetId: filer,
        reason: 'spam',
        status: 'dismissed',
        createdAt: Date.now() - 30 * 60_000,
      }),
    );
    await t.run((ctx) =>
      writeAudit(ctx, {
        actorId: mod,
        action: 'dismiss_flag',
        targetType: 'contentFlag',
        targetId: flagId,
        reason: 'no',
      }),
    );
    const s = await as(t, 'adm').query(api.people.staffStats, { userId: mod });
    expect(s?.timeToDecide).toEqual({ medianMs: 30 * 60_000, decided: 1, capped: false });
    await t.run((ctx) =>
      writeAudit(ctx, {
        actorId: mod,
        action: 'approve_waterbody',
        targetType: 'waterbody',
        targetId: 'old',
        reason: 'ok',
      }),
    );
    const after = await as(t, 'adm').query(api.people.staffStats, { userId: mod });
    expect(after?.timeToDecide).toEqual({ medianMs: null, decided: 2, capped: false });
  });

  test('staff read a person’s open appeals, a moderator as an admin (B06)', async () => {
    const { t } = await setup();
    await seed(t, 'adm', { role: 'admin' });
    await seed(t, 'mod', { role: 'moderator' });
    const rob = await seed(t, 'rob', { status: 'banned' });
    await t.run(async (ctx) => {
      await ctx.db.insert('supportTickets', {
        userId: rob,
        clerkUserId: 'rob',
        category: 'account',
        status: 'open',
        body: 'Appeal',
        createdAt: Date.now(),
      });
      await ctx.db.insert('supportTickets', {
        userId: rob,
        clerkUserId: 'rob',
        category: 'bug',
        status: 'open',
        body: 'Map',
        createdAt: Date.now(),
      });
    });
    const a = await as(t, 'adm').query(api.people.person, { userId: rob });
    expect(a?.open.appeals).toEqual([expect.objectContaining({ body: 'Appeal', door: 'app' })]);
    expect(
      (await as(t, 'mod').query(api.people.person, { userId: rob }))?.open.appeals,
    ).toHaveLength(1);
  });
});

describe('a person’s appeals follow the Appeals lane’s one rule (B06)', () => {
  const ROB_EMAIL = 'rob@example.test';
  const app = (t: T, rob: Id<'profiles'>, over: Partial<Doc<'supportTickets'>> = {}) =>
    t.run((ctx) =>
      ctx.db.insert('supportTickets', {
        userId: rob,
        clerkUserId: 'rob',
        category: 'account',
        status: 'open',
        body: 'Please lift it',
        createdAt: Date.now(),
        ...over,
      }),
    );
  const emailed = (t: T, over: Partial<Doc<'supportTickets'>> = {}) =>
    t.run((ctx) =>
      ctx.db.insert('supportTickets', {
        category: 'other',
        body: 'Writing from my mail program',
        status: 'open',
        createdAt: Date.now(),
        origin: 'email',
        fromEmail: ROB_EMAIL,
        emailAuth: 'pass',
        threadToken: `tok${Math.random()}`,
        inboundCount: 1,
        ...over,
      }),
    );
  const record = async (t: T, userId: Id<'profiles'>) =>
    (await as(t, 'adm').query(api.people.person, { userId }))?.open;
  const lane = async (t: T) =>
    (await as(t, 'adm').query(api.people.lanes, {})).lanes.find((l) => l.lane === 'appeals')?.count;

  test('an active person’s account ticket is support’s, not an appeal, on the record as in the lane', async () => {
    const { t } = await setup();
    await seed(t, 'adm', { role: 'admin' });
    const rob = await seed(t, 'rob', { email: ROB_EMAIL, emailKey: ROB_EMAIL });
    await app(t, rob);
    await emailed(t);
    expect((await record(t, rob))?.appeals).toEqual([]);
    expect(await lane(t)).toEqual({ count: 0, capped: false });
  });

  test('a suspended person’s app and emailed appeals are both on the record, oldest first, the emailed one marked', async () => {
    const { t } = await setup();
    await seed(t, 'adm', { role: 'admin' });
    const rob = await seed(t, 'rob', {
      email: ROB_EMAIL,
      emailKey: ROB_EMAIL,
      status: 'suspended',
      suspendedUntil: T0 + DAY,
    });
    await emailed(t, { createdAt: T0 - 2 * DAY, body: 'Did my form reach you?' });
    await app(t, rob, { createdAt: T0 - DAY });
    // Not appeals: a resolved one, one whose sender check failed, an emailed one being erased.
    await app(t, rob, { status: 'resolved' });
    await emailed(t, { emailAuth: 'fail' });
    await emailed(t, { erasingAt: T0 });
    const open = await record(t, rob);
    expect(open?.appeals).toEqual([
      expect.objectContaining({ body: 'Did my form reach you?', door: 'email' }),
      expect.objectContaining({ body: 'Please lift it', door: 'app' }),
    ]);
    expect(open?.appealsCapped).toBe(false);
    // The lane counts the same person once, from the same rule.
    expect(await lane(t)).toEqual({ count: 1, capped: false });
    // Lifted: neither screen holds an appeal any more.
    await t.run((ctx) => ctx.db.patch(rob, { status: 'active', suspendedUntil: undefined }));
    expect((await record(t, rob))?.appeals).toEqual([]);
    expect(await lane(t)).toEqual({ count: 0, capped: false });
  });

  test('an address on two accounts names nobody, and a person without one reads no email', async () => {
    const { t } = await setup();
    await seed(t, 'adm', { role: 'admin' });
    const rob = await seed(t, 'rob', { email: ROB_EMAIL, emailKey: ROB_EMAIL, status: 'banned' });
    await seed(t, 'twin', { email: ROB_EMAIL, emailKey: ROB_EMAIL, status: 'banned' });
    const ann = await seed(t, 'ann', { status: 'banned' });
    await emailed(t);
    expect((await record(t, rob))?.appeals).toEqual([]);
    expect((await record(t, ann))?.appeals).toEqual([]);
  });

  test('a read past its cap says the list is a floor', async () => {
    const { t } = await setup();
    await seed(t, 'adm', { role: 'admin' });
    const rob = await seed(t, 'rob', { email: ROB_EMAIL, emailKey: ROB_EMAIL, status: 'banned' });
    for (let i = 0; i <= PERSON_APPEAL_TICKETS; i++) await emailed(t, { createdAt: T0 - i });
    const open = await record(t, rob);
    expect(open?.appeals).toHaveLength(PERSON_APPEAL_TICKETS);
    expect(open?.appealsCapped).toBe(true);
  });

  test('a budget too short for a read, or for the address’s holders, answers a floor, never a throw', async () => {
    const { t } = await setup();
    const rob = await seed(t, 'rob', { email: ROB_EMAIL, emailKey: ROB_EMAIL, status: 'banned' });
    await app(t, rob);
    await emailed(t);
    const read = (bytes: number) =>
      t.run(async (ctx) => {
        const target = (await ctx.db.get(rob)) as Doc<'profiles'>;
        return readPersonAppeals(ctx, target, Date.now(), new ReadBudget(bytes));
      });
    // Nothing affordable: no read is made.
    expect(await read(0)).toEqual({ appeals: [], capped: true });
    // Two tickets' worth: both read, the address's holders not — the app appeal alone, a floor.
    const short = await read(2 * ROW_MAX.supportTicket);
    expect(short.appeals.map((a) => a.door)).toEqual(['app']);
    expect(short.capped).toBe(true);
  });
});

describe('a decision undone and then redone stands', () => {
  test('undone by others counts only an undo that still stands', async () => {
    const { t } = await setup();
    await seed(t, 'adm', { role: 'admin' });
    const matt = await seed(t, 'matt', { role: 'moderator' });
    const skater = await seed(t, 'skater');
    await as(t, 'matt').mutation(api.moderation.setPostingPermission, {
      userId: skater,
      permission: 'hazards',
      allowed: false,
      reason: 'pins',
    });
    const newest = async () =>
      (
        await t.run((ctx) =>
          ctx.db
            .query('moderationActions')
            .withIndex('by_target', (q) => q.eq('targetType', 'user').eq('targetId', skater))
            .order('desc')
            .take(1),
        )
      )[0]?._id as Id<'moderationActions'>;
    await as(t, 'adm').mutation(api.undo.run, { actionId: await newest() });
    let s = await as(t, 'adm').query(api.people.staffStats, { userId: matt });
    expect(s?.decisions.undoneByOthers.count).toBe(1);
    expect(
      (await as(t, 'adm').query(api.people.staffSeason, { userId: matt }))?.overturned?.count,
    ).toBe(1);
    await as(t, 'adm').mutation(api.undo.run, { actionId: await newest(), reason: 'r' });
    s = await as(t, 'adm').query(api.people.staffStats, { userId: matt });
    expect(s?.decisions.undoneByOthers.count).toBe(0);
    expect(
      (await as(t, 'adm').query(api.people.staffSeason, { userId: matt }))?.overturned?.count,
    ).toBe(0);
  });
});
